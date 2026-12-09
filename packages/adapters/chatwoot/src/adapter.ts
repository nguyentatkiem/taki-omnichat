/**
 * ChannelAdapter cho các kênh đi qua Chatwoot ẩn (đặc tả mục 6.3): chat web, Messenger, Instagram (GĐ 2),
 * WhatsApp/Telegram/Email (GĐ 4). Một adapter cho mỗi ChannelType, dùng chung một ChatwootClient.
 *
 * Tin VÀO không đi qua adapter.start(): Chatwoot gọi webhook về Gateway (apps/gateway/src/chatwoot-hook.ts).
 */
import {
  ChannelSendError,
  type ChannelAccountConfig,
  type ChannelAdapter,
  type ChannelCapabilities,
  type ChannelType,
  type HealthStatus,
  type SendRequest,
  type SendResult,
} from '@opc/channel-sdk';
import type { ChatwootClient } from './client.ts';
import { parseChatwootThreadId, toIso } from './normalize.ts';

export const CHATWOOT_CHANNELS = ['webchat', 'messenger', 'instagram'] as const satisfies readonly ChannelType[];

export function chatwootCapabilities(type: ChannelType): ChannelCapabilities {
  const base: ChannelCapabilities = { groups: false, reactions: false, stickers: false, edit: false, recall: false, readReceipt: true, typing: true };
  // Messenger/Instagram: chỉ được trả lời trong 24h kể từ tin cuối của khách (chính sách Meta).
  if (type === 'messenger' || type === 'instagram') return { ...base, reactions: true, messageWindowHours: 24 };
  return base;
}

export interface ChatwootAdapterOptions {
  type: ChannelType;
  client: ChatwootClient;
  /** Tải tệp đính kèm (URL MinIO của ZL CRM) để gửi multipart. */
  fetch?: typeof fetch;
  maxFileBytes?: number;
}

export function createChatwootAdapter(opts: ChatwootAdapterOptions): ChannelAdapter {
  const doFetch = opts.fetch ?? fetch;
  const maxFileBytes = opts.maxFileBytes ?? 25 * 1024 * 1024;

  async function loadFiles(req: SendRequest): Promise<Array<{ name: string; blob: Blob }>> {
    const out: Array<{ name: string; blob: Blob }> = [];
    for (const [i, a] of (req.attachments ?? []).entries()) {
      const res = await doFetch(a.url, { signal: AbortSignal.timeout(30_000) }).catch((err: Error) => {
        throw new ChannelSendError(`Không tải được tệp đính kèm: ${err.message}`, 'retryable');
      });
      if (!res.ok) throw new ChannelSendError(`Không tải được tệp đính kèm (mã ${res.status})`, 'permanent', res.status);
      const blob = await res.blob();
      if (blob.size > maxFileBytes) throw new ChannelSendError('Tệp đính kèm quá lớn', 'permanent', 413);
      out.push({ name: a.name ?? `tep-${i + 1}`, blob: a.mime ? new Blob([blob], { type: a.mime }) : blob });
    }
    return out;
  }

  return {
    type: opts.type,
    capabilities: chatwootCapabilities(opts.type),
    async start() { /* tin vào qua webhook Gateway */ },
    async stop() { /* không giữ kết nối */ },

    async send(_account: ChannelAccountConfig, req: SendRequest): Promise<SendResult> {
      const thread = parseChatwootThreadId(req.externalThreadId);
      if (!thread) throw new ChannelSendError(`externalThreadId không đúng dạng <inbox>:<hội thoại>: ${req.externalThreadId}`, 'permanent', 400);
      const files = await loadFiles(req);
      const created = await opts.client.createOutgoingMessage(thread.conversationId, {
        ...(req.text ? { text: req.text } : {}),
        ...(files.length ? { files } : {}),
        opcKey: req.idempotencyKey,
        origin: req.origin,
      });
      if (typeof created.id !== 'number') throw new ChannelSendError('Chatwoot trả kết quả thiếu id tin', 'ambiguous');
      return { externalMessageId: String(created.id), sentAt: toIso(created.created_at, new Date()) };
    },

    async health(): Promise<HealthStatus> {
      return (await opts.client.ping()) ? 'ok' : 'down';
    },
  };
}
