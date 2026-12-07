/**
 * @opc/adapter-zalo-personal — Zalo cá nhân (zca-js) qua ZL CRM.
 * Đặc tả: prompts/01-… mục 6.1.
 *
 * - Tin VÀO không đi qua adapter: ZL CRM giữ kết nối Zalo (zalo-pool) và tự phát lên bus
 *   (apps/crm/backend/src/modules/channels/zalo-relay.ts). start/stop vì vậy không làm gì.
 * - Tin RA: gọi route nội bộ của ZL CRM — nơi duy nhất giữ phiên Zalo, rate limiter và proxy theo nick.
 */
import {
  ChannelSendError,
  type ChannelAccountConfig,
  type ChannelAdapter,
  type HealthStatus,
  type SendRequest,
  type SendResult,
} from '@opc/channel-sdk';

export interface ZaloPersonalAdapterOptions {
  /** ZL CRM backend, vd http://127.0.0.1:3000 */
  crmUrl: string;
  /** OPC_INTERNAL_TOKEN dùng chung với ZL CRM */
  internalToken: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Mã HTTP từ route ZL CRM → loại lỗi để Gateway quyết định thử lại. */
export function classifyStatus(status: number, kind?: string): ChannelSendError['kind'] {
  if (kind === 'retryable' || kind === 'permanent' || kind === 'ambiguous') return kind;
  if (status === 409) return 'ambiguous';
  if (status === 429 || status >= 500) return 'retryable';
  return 'permanent';
}

export function createZaloPersonalAdapter(opts: ZaloPersonalAdapterOptions): ChannelAdapter {
  const doFetch = opts.fetch ?? fetch;
  const base = opts.crmUrl.replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? 20_000;

  return {
    type: 'zalo_personal',
    capabilities: {
      groups: true,
      reactions: true,
      stickers: true,
      edit: false, // zca-js không sửa được tin đã gửi
      recall: true,
      readReceipt: true,
      typing: true,
    },

    async start() { /* tin vào do ZL CRM relay phát lên bus */ },
    async stop() { /* không giữ kết nối riêng */ },

    async send(account: ChannelAccountConfig, req: SendRequest): Promise<SendResult> {
      if (req.attachments?.length) throw new ChannelSendError('GĐ1 chưa hỗ trợ gửi tệp/ảnh Zalo qua Gateway', 'permanent', 400);
      let res: Response;
      try {
        res = await doFetch(`${base}/api/internal/channels/zalo/send`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-opc-internal-token': opts.internalToken },
          body: JSON.stringify({
            channelAccountId: account.id,
            externalThreadId: req.externalThreadId,
            threadType: req.threadType,
            text: req.text,
            idempotencyKey: req.idempotencyKey,
            origin: req.origin,
            ...(req.agentRunId ? { agentRunId: req.agentRunId } : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        // Hết thời gian chờ: ZL CRM có thể đã gửi rồi → không tự thử lại.
        const timedOut = (err as Error).name === 'TimeoutError';
        throw new ChannelSendError(`Không gọi được ZL CRM: ${(err as Error).message}`, timedOut ? 'ambiguous' : 'retryable');
      }
      const body = (await res.json().catch(() => ({}))) as { externalMessageId?: string; sentAt?: string; error?: string; kind?: string };
      if (!res.ok) throw new ChannelSendError(body.error ?? `ZL CRM trả mã ${res.status}`, classifyStatus(res.status, body.kind), res.status);
      if (!body.externalMessageId || !body.sentAt) throw new ChannelSendError('ZL CRM trả kết quả thiếu id tin', 'ambiguous', res.status);
      return { externalMessageId: body.externalMessageId, sentAt: body.sentAt };
    },

    async health(): Promise<HealthStatus> {
      try {
        const res = await doFetch(`${base}/health`, { signal: AbortSignal.timeout(5_000) });
        return res.ok ? 'ok' : 'degraded';
      } catch {
        return 'down';
      }
    },
  };
}
