/**
 * Nhận webhook Chatwoot (GĐ 2) — docs/adr/0003-chatwoot-contract.md.
 *
 *   POST /hooks/chatwoot   (Chatwoot trong Docker gọi http://host.docker.internal:3210/hooks/chatwoot)
 *
 * 1. Kiểm chữ ký HMAC trên NGUYÊN VĂN body + mốc thời gian (≤ 5 phút) → sai: 401.
 * 2. Xếp vào hàng đợi bền `chatwoot-events` (jobId theo id tin → trùng thì bỏ) → trả 200 ngay.
 *    Chatwoot không tự gửi lại khi lỗi, nên KHÔNG làm việc nặng trước khi trả lời.
 * 3. Worker (processChatwootEvent) chuẩn hoá rồi đưa vào ZL CRM qua route ingest nội bộ.
 */
import type { FastifyInstance } from 'fastify';
import { verifyChatwootSignature, normalizeChatwootEvent } from '@opc/adapter-chatwoot';
import { isActionableInbound, messageJobId, parseNormalizedMessage, type IngestMessage, type NormalizedMessage } from '@opc/channel-sdk';

/** Sự kiện cần đưa vào hàng đợi; còn lại trả 200 và bỏ. */
export const QUEUED_EVENTS = new Set(['message_created', 'message_updated', 'webwidget_triggered']);

export interface ChatwootHookDeps {
  /** CHATWOOT_WEBHOOK_SECRET — trùng secret của webhook tạo trong Chatwoot. Rỗng = tắt route (503). */
  secret: string;
  enqueue(jobId: string, payload: unknown): Promise<void>;
  nowMs?: () => number;
}

/** jobId ổn định (không có ':' — BullMQ cấm). message_updated tách theo trạng thái. */
export function chatwootJobId(payload: Record<string, unknown>): string | null {
  const acc = (payload.account as { id?: unknown } | undefined)?.id;
  const id = payload.id;
  if ((typeof acc !== 'number' && typeof acc !== 'string') || (typeof id !== 'number' && typeof id !== 'string')) return null;
  if (payload.event === 'webwidget_triggered') {
    // Lô 10b: khách mở khung chat. Chỉ xếp hàng khi cần gửi tin chào; mã theo hội thoại trước đó → mở lại nhiều lần
    // trước khi hội thoại mới kịp tạo vẫn chỉ một tin chào.
    const w = welcomeTarget(payload);
    return w ? `cww_${acc}_${id}_${w.previousConversationId ?? 0}` : null;
  }
  if (payload.event === 'message_created') return `cwc_${acc}_${id}`;
  if (payload.event === 'message_updated') {
    // Lô 10: khách bấm nút gợi ý — khác sự kiện "đã xem" cùng trạng thái, nên phải có mã riêng (trước đây bị gộp và mất).
    const attrs = payload.content_attributes as { submitted_values?: unknown } | undefined;
    if (Array.isArray(attrs?.submitted_values) && attrs.submitted_values.length) return `cwu_${acc}_${id}_chon`;
    return `cwu_${acc}_${id}_${String(payload.status ?? 'x').replace(/[^a-z]/g, '')}`;
  }
  return null;
}

export function registerChatwootHook(app: FastifyInstance, deps: ChatwootHookDeps): void {
  app.register(async (sub) => {
    // Giữ body dạng chuỗi trong phạm vi route này — chữ ký tính trên nguyên văn.
    sub.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 2 * 1024 * 1024 }, (_req, body, done) => done(null, body));

    sub.post('/hooks/chatwoot', async (req, reply) => {
      if (!deps.secret) return reply.status(503).send({ error: 'Chưa cấu hình CHATWOOT_WEBHOOK_SECRET' });
      const raw = typeof req.body === 'string' ? req.body : '';
      const header = (name: string) => {
        const v = req.headers[name];
        return typeof v === 'string' ? v : undefined;
      };
      const sig = verifyChatwootSignature({
        secret: deps.secret,
        timestamp: header('x-chatwoot-timestamp'),
        signature: header('x-chatwoot-signature'),
        rawBody: raw,
        ...(deps.nowMs ? { nowMs: deps.nowMs() } : {}),
      });
      if (!sig.ok) {
        req.log.warn({ reason: sig.reason, delivery: header('x-chatwoot-delivery') }, 'webhook Chatwoot bị từ chối');
        return reply.status(401).send({ error: 'Chữ ký không hợp lệ' });
      }
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return reply.status(400).send({ error: 'Body không phải JSON' });
      }
      if (!QUEUED_EVENTS.has(String(payload.event))) return { ok: true, ignored: payload.event };
      const jobId = chatwootJobId(payload);
      if (!jobId && payload.event === 'webwidget_triggered') return { ok: true, ignored: 'webwidget_triggered' };
      if (!jobId) return reply.status(400).send({ error: 'Thiếu id tài khoản hoặc id tin' });
      await deps.enqueue(jobId, payload);
      return { ok: true, queued: jobId };
    });
  });
}

// ── Worker ───────────────────────────────────────────────────────────────────

/** Lỗi không nên thử lại (dữ liệu sai) — main.ts đổi thành UnrecoverableError của BullMQ. */
export class PermanentIngestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentIngestError';
  }
}

export interface ChatwootWorkerDeps {
  ingest(message: IngestMessage): Promise<{ status: string; messageId?: string; conversationId?: string; contactId?: string; orgId?: string; channelAccountId?: string }>;
  /** Lô 10: chuyển tin khách mới cho não AI (hàng đợi agent-inbound). Không đặt = tắt. */
  forwardToAgent?: (m: NormalizedMessage, jobId: string) => Promise<void>;
  updateStatus(input: { externalAccountId: string; externalMessageId: string; status: string; error?: string }): Promise<void>;
  /** Lô 10b: gửi tin chào kèm nút cho khách vừa mở khung chat. Không đặt = tắt. */
  sendWelcome?: (w: WelcomeTarget) => Promise<{ result: string; detail?: string }>;
  now?: () => Date;
}

/** Khách mở khung chat chat web, chưa có hội thoại đang mở → cần tin chào. */
export interface WelcomeTarget {
  accountId: string;
  inboxId: string;
  contactId: string;
  contactInboxId: string;
  sourceId: string;
  previousConversationId: string | null;
}

/**
 * Lô 10b: sự kiện webwidget_triggered → khách cần tin chào không. Cần khi khách chưa có hội thoại nào, hoặc hội thoại
 * gần nhất đã xong (resolved) — tức lần mở này là một cuộc chat mới. Hội thoại đang mở / đang chờ → không chào lại. Thuần.
 */
export function welcomeTarget(payload: Record<string, unknown>): WelcomeTarget | null {
  if (payload.event !== 'webwidget_triggered') return null;
  const idOf = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v !== '') ? String(v) : null);
  const accountId = idOf((payload.account as { id?: unknown } | undefined)?.id);
  const inboxId = idOf((payload.inbox as { id?: unknown } | undefined)?.id);
  const contactId = idOf((payload.contact as { id?: unknown } | undefined)?.id);
  const contactInboxId = idOf(payload.id);
  const sourceId = typeof payload.source_id === 'string' && payload.source_id ? payload.source_id : null;
  if (!accountId || !inboxId || !contactId || !contactInboxId || !sourceId) return null;
  const cur = payload.current_conversation as { id?: unknown; status?: unknown } | null | undefined;
  if (cur && cur.status !== 'resolved') return null;
  return { accountId, inboxId, contactId, contactInboxId, sourceId, previousConversationId: cur ? idOf(cur.id) : null };
}

export async function processChatwootEvent(payload: unknown, deps: ChatwootWorkerDeps): Promise<{ result: string; detail?: string }> {
  if ((payload as { event?: unknown } | null)?.event === 'webwidget_triggered') {
    const w = welcomeTarget(payload as Record<string, unknown>);
    if (!w || !deps.sendWelcome) return { result: 'skipped', detail: 'không cần tin chào' };
    return deps.sendWelcome(w);
  }
  const r = normalizeChatwootEvent(payload, deps.now?.() ?? new Date());
  if (r.kind === 'skip') return { result: 'skipped', detail: r.reason };
  if (r.kind === 'status') {
    await deps.updateStatus({ externalAccountId: r.externalAccountId, externalMessageId: r.externalMessageId, status: r.status, ...(r.error ? { error: r.error } : {}) });
    return { result: 'status', detail: r.status };
  }
  const res = await deps.ingest(r.message);
  // Lô 10 (09/12/2026): trước đây tin Chatwoot chỉ vào CRM, não AI không nhận được → không có nháp. Nay tin khách MỚI
  // (CRM trả created) được dựng thành NormalizedMessage như đường Zalo rồi chuyển sang agent-inbound.
  if (res.status === 'created' && deps.forwardToAgent) {
    const m = toAgentMessage(r.message, res);
    if (m && isActionableInbound(m)) await deps.forwardToAgent(m, messageJobId(m));
  }
  return { result: res.status, ...(res.messageId ? { detail: res.messageId } : {}) };
}

/** IngestMessage + khoá phía CRM → NormalizedMessage cho não AI. Thiếu khoá (CRM cũ) → null, không chuyển. Thuần. */
export function toAgentMessage(
  msg: IngestMessage,
  res: { messageId?: string; conversationId?: string; contactId?: string; orgId?: string; channelAccountId?: string },
): NormalizedMessage | null {
  if (!res.messageId || !res.conversationId || !res.orgId || !res.channelAccountId) return null;
  const { externalAccountId: _acc, outboundKey: _key, senderVerified: _ver, ...rest } = msg;
  const parsed = parseNormalizedMessage({
    ...rest,
    id: res.messageId,
    orgId: res.orgId,
    channelAccountId: res.channelAccountId,
    crm: { conversationId: res.conversationId, messageId: res.messageId, ...(res.contactId ? { contactId: res.contactId } : {}) },
  });
  return parsed.ok ? parsed.value : null;
}
