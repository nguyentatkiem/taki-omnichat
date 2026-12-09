/**
 * Gọi route nội bộ của ZL CRM để LƯU tin từ kênh ngoài (GĐ 2). ZL CRM là nơi giữ dữ liệu gốc:
 * tin lưu xong mới hiện trên màn chat và mới được relay phát lên bus.
 *
 *   POST /api/internal/channels/ingest          body: IngestMessage → { status: created|duplicate|matched_outbound, messageId }
 *   POST /api/internal/channels/message-status  body: { externalAccountId, externalMessageId, status, error? }
 */
import type { IngestMessage } from '@opc/channel-sdk';

/** Kết quả route ingest. Tin mới (created) có đủ khoá để chuyển cho não AI (Lô 10). */
export interface IngestResponse {
  status: string; messageId?: string; conversationId?: string; contactId?: string; orgId?: string; channelAccountId?: string;
}
import { PermanentIngestError } from './chatwoot-hook.ts';

export interface CrmClientOptions {
  crmUrl: string;
  internalToken: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type WelcomeResponse =
  | { send: false; reason?: string }
  | { send: true; text: string; items: Array<{ title: string; value: string }> };

export function createCrmClient(opts: CrmClientOptions) {
  const base = opts.crmUrl.replace(/\/+$/, '');
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 20_000;

  async function post<T>(path: string, body: unknown): Promise<T> {
    const res = await doFetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-opc-internal-token': opts.internalToken },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    }); // lỗi mạng / hết giờ → ném lên → BullMQ thử lại (ingest không tạo trùng nhờ khoá externalId)
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (res.ok) return data;
    const msg = `ZL CRM ${path} trả ${res.status}: ${data.error ?? ''}`.trim();
    // 404: chưa có ChannelAccount cho inbox (chưa đồng bộ) → thử lại sau. 400/422: dữ liệu sai → bỏ.
    if (res.status === 400 || res.status === 422) throw new PermanentIngestError(msg);
    throw new Error(msg);
  }

  return {
    ingest: (message: IngestMessage) => post<IngestResponse>('/api/internal/channels/ingest', message),
    /** Lô 10b: kênh có bật tin chào kèm nút không, nội dung gì. */
    welcome: (externalAccountId: string) => post<WelcomeResponse>('/api/internal/channels/welcome', { externalAccountId }),
    updateStatus: async (input: { externalAccountId: string; externalMessageId: string; status: string; error?: string }) => {
      await post('/api/internal/channels/message-status', input);
    },
  };
}
