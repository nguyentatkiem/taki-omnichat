/**
 * ingest-validate.ts — TAKI OmniChat GĐ2 (12/2026). Phần THUẦN của route ingest (không I/O, không Prisma):
 * kiểm dữ liệu vào + chuyển sang dạng dòng `messages`. Tách riêng để test hợp đồng ở
 * opc/packages/channel-sdk chạy được: tin Gateway chuẩn hoá từ Chatwoot phải qua được validateIngest.
 */
import type { MessageOrigin, NormalizedAttachment, NormalizedContentType } from './channel-contract.js';

/** Kênh nhận qua route này. Zalo đi đường cũ của ZL CRM, không qua đây. */
export const INGEST_CHANNELS = ['webchat', 'messenger', 'instagram', 'whatsapp', 'telegram', 'email'] as const;
const ORIGINS: MessageOrigin[] = ['contact', 'human', 'ai', 'automation'];
const CONTENT_TYPES: NormalizedContentType[] = ['text', 'image', 'video', 'audio', 'file', 'sticker', 'location', 'order', 'system'];
const MAX_TEXT = 20_000;

export const CHANNEL_LABEL: Record<string, string> = {
  webchat: 'Chat web', messenger: 'Messenger', instagram: 'Instagram', whatsapp: 'WhatsApp', telegram: 'Telegram', email: 'Email',
  tiktok_shop: 'TikTok Shop', shopee: 'Shopee', lazada: 'Lazada', zalo_oa: 'Zalo OA', zalo_personal: 'Zalo cá nhân',
};

export interface IngestInput {
  externalAccountId: string;
  channelType: (typeof INGEST_CHANNELS)[number];
  externalThreadId: string;
  externalMessageId: string;
  direction: 'inbound' | 'outbound';
  origin: MessageOrigin;
  sender: { externalId: string; displayName?: string; avatarUrl?: string; phone?: string; email?: string };
  threadType: 'direct' | 'group';
  contentType: NormalizedContentType;
  text?: string;
  attachments: NormalizedAttachment[];
  replyToExternalId?: string;
  sentAt: string;
  historical: boolean;
  outboundKey?: string;
  senderVerified: boolean;
  raw?: unknown;
}

export type IngestStatus = 'created' | 'duplicate' | 'matched_outbound' | 'ignored';
export interface IngestResult {
  status: IngestStatus; messageId?: string; conversationId?: string; contactId?: string;
  /** Lô 10: tin mới → Gateway cần để dựng NormalizedMessage chuyển cho não AI (đường Chatwoot). */
  orgId?: string; channelAccountId?: string;
}

/** Lỗi có mã HTTP: 4xx dữ liệu sai (Gateway bỏ), 404 chưa sẵn sàng (Gateway thử lại). */
export class IngestError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'IngestError';
  }
}

// ── Kiểm dữ liệu vào (ZL CRM không dùng zod — kiểm tay, khớp ingestMessageSchema của channel-sdk) ──

const isStr = (v: unknown): v is string => typeof v === 'string';
const optStr = (v: unknown) => v === undefined || v === null || typeof v === 'string';

export function validateIngest(body: unknown): { ok: true; value: IngestInput } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Thiếu nội dung yêu cầu' };
  const b = body as Record<string, unknown>;
  for (const k of ['externalAccountId', 'externalThreadId', 'externalMessageId'] as const) {
    if (!isStr(b[k]) || !b[k]) return { ok: false, error: `Thiếu ${k}` };
  }
  if (!INGEST_CHANNELS.includes(b.channelType as IngestInput['channelType'])) return { ok: false, error: `channelType không nhận qua ingest: ${String(b.channelType)}` };
  if (b.direction !== 'inbound' && b.direction !== 'outbound') return { ok: false, error: 'direction phải là inbound | outbound' };
  if (!ORIGINS.includes(b.origin as MessageOrigin)) return { ok: false, error: 'origin không hợp lệ' };
  if (b.threadType !== 'direct' && b.threadType !== 'group') return { ok: false, error: 'threadType phải là direct | group' };
  if (!CONTENT_TYPES.includes(b.contentType as NormalizedContentType)) return { ok: false, error: 'contentType không hợp lệ' };
  const s = b.sender as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object' || !isStr(s.externalId)) return { ok: false, error: 'Thiếu sender.externalId' };
  if (!['displayName', 'avatarUrl', 'phone', 'email'].every((k) => optStr(s[k]))) return { ok: false, error: 'sender sai kiểu' };
  if (!optStr(b.text) || (isStr(b.text) && b.text.length > MAX_TEXT)) return { ok: false, error: 'text sai kiểu hoặc quá dài' };
  if (!Array.isArray(b.attachments) || !b.attachments.every((a) => a && typeof a === 'object' && isStr((a as { kind?: unknown }).kind) && isStr((a as { url?: unknown }).url))) {
    return { ok: false, error: 'attachments sai kiểu' };
  }
  if (!isStr(b.sentAt) || Number.isNaN(Date.parse(b.sentAt))) return { ok: false, error: 'sentAt không phải thời điểm hợp lệ' };
  if (typeof b.historical !== 'boolean' || typeof b.senderVerified !== 'boolean') return { ok: false, error: 'historical / senderVerified phải là boolean' };
  if (!optStr(b.outboundKey) || !optStr(b.replyToExternalId)) return { ok: false, error: 'outboundKey / replyToExternalId sai kiểu' };
  return { ok: true, value: b as unknown as IngestInput };
}

// ── Chuyển sang dạng dòng `messages` của ZL CRM ───────────────────────────────

/** Loại nội dung ZL CRM: text, image, file, sticker, voice, video, link. */
export function crmContentType(t: NormalizedContentType): string {
  if (t === 'audio') return 'voice';
  if (t === 'image' || t === 'video' || t === 'file' || t === 'sticker') return t;
  return 'text';
}

/**
 * Nội dung lưu vào `messages.content`: văn bản giữ nguyên; tin ảnh/tệp lưu JSON giống tin Zalo
 * ({ href, title, … }) để màn chat hiện được ngay không cần sửa giao diện.
 */
export function crmContent(input: Pick<IngestInput, 'contentType' | 'text' | 'attachments'>): string | null {
  const first = input.attachments[0];
  if (first && ['image', 'video', 'audio', 'file', 'sticker'].includes(input.contentType)) {
    return JSON.stringify({
      href: first.url,
      title: input.text ?? '',
      ...(first.name ? { fileName: first.name } : {}),
      ...(first.size ? { fileSize: first.size } : {}),
      ...(first.mime ? { mime: first.mime } : {}),
    });
  }
  return input.text ?? null;
}

export function sentVia(origin: MessageOrigin): string {
  return origin === 'automation' || origin === 'ai' ? 'automation' : 'user';
}

/** Tên hiển thị cho khách chưa xưng tên. */
export function fallbackName(channelType: string, externalId: string): string {
  return `Khách ${CHANNEL_LABEL[channelType] ?? channelType} ${externalId.slice(-4)}`;
}


export const STATUS_RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3 };

export interface StatusInput { externalAccountId: string; externalMessageId: string; status: string; error?: string }

export function validateStatus(body: unknown): { ok: true; value: StatusInput } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!isStr(b.externalAccountId) || !b.externalAccountId) return { ok: false, error: 'Thiếu externalAccountId' };
  if (!isStr(b.externalMessageId) || !b.externalMessageId) return { ok: false, error: 'Thiếu externalMessageId' };
  if (!isStr(b.status) || !['sent', 'delivered', 'read', 'failed'].includes(b.status)) return { ok: false, error: 'status phải là sent | delivered | read | failed' };
  if (!optStr(b.error)) return { ok: false, error: 'error sai kiểu' };
  return { ok: true, value: b as unknown as StatusInput };
}
