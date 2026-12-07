/**
 * omni-normalize.ts — TAKI OmniChat GĐ2 (12/2026). Dòng `messages` của kênh ngoài Zalo → NormalizedMessage.
 * Hàm thuần, không I/O (test hợp đồng ở opc/packages/channel-sdk gọi trực tiếp).
 */
import type { ChannelType, NormalizedAttachment, NormalizedContentType, NormalizedMessage } from './channel-contract.js';
import { HISTORICAL_THRESHOLD_MS } from './zalo-normalize.js';

export interface OmniRow {
  id: string;
  conversationId: string;
  externalId: string | null;
  senderType: string;
  senderUid: string | null;
  senderName: string | null;
  content: string | null;
  contentType: string;
  attachments: unknown;
  sentAt: Date;
  createdAt: Date;
  origin: string | null;
  sentVia: string;
  raw: unknown;
  orgId: string;
  threadType: string;
  externalThreadId: string | null;
  contactId: string | null;
  channelAccountId: string | null;
  channelType: string | null;
}

const CONTENT: Record<string, NormalizedContentType> = {
  text: 'text', link: 'text', image: 'image', video: 'video', voice: 'audio', file: 'file', sticker: 'sticker',
};

function asAttachments(v: unknown): NormalizedAttachment[] {
  if (!Array.isArray(v)) return [];
  return v.filter((a): a is NormalizedAttachment => !!a && typeof a === 'object' && typeof (a as NormalizedAttachment).url === 'string' && typeof (a as NormalizedAttachment).kind === 'string');
}

/** Văn bản: tin ảnh/tệp lưu JSON { href, title } (xem channel-ingest crmContent) → lấy title. */
function textOf(row: Pick<OmniRow, 'content' | 'contentType'>): string | undefined {
  if (!row.content) return undefined;
  if (row.contentType === 'text' || row.contentType === 'link') return row.content;
  try {
    const t = (JSON.parse(row.content) as { title?: unknown }).title;
    return typeof t === 'string' && t ? t : undefined;
  } catch {
    return row.content;
  }
}

/** Dòng `messages` của kênh ngoài Zalo → NormalizedMessage. Hàm thuần. Thiếu tài khoản kênh → null. */
export function omniRowToNormalized(row: OmniRow): NormalizedMessage | null {
  if (!row.channelAccountId || !row.channelType || !row.externalThreadId) return null;
  const inbound = row.senderType === 'contact';
  const origin = (row.origin as NormalizedMessage['origin'] | null) ?? (inbound ? 'contact' : row.sentVia === 'automation' ? 'automation' : 'human');
  const text = textOf(row);
  return {
    id: row.id,
    orgId: row.orgId,
    channelType: row.channelType as ChannelType,
    channelAccountId: row.channelAccountId,
    externalThreadId: row.externalThreadId,
    // Tin CRM gửi ra chưa có id phía nền tảng: `crm-<id>` (cùng quy ước GĐ1).
    externalMessageId: row.externalId ?? `crm-${row.id}`,
    direction: inbound ? 'inbound' : 'outbound',
    origin,
    sender: { externalId: row.senderUid ?? '', ...(row.senderName ? { displayName: row.senderName } : {}) },
    threadType: row.threadType === 'group' ? 'group' : 'direct',
    contentType: CONTENT[row.contentType] ?? 'text',
    ...(text !== undefined ? { text } : {}),
    attachments: asAttachments(row.attachments),
    sentAt: row.sentAt.toISOString(),
    historical: row.createdAt.getTime() - row.sentAt.getTime() > HISTORICAL_THRESHOLD_MS,
    crm: { conversationId: row.conversationId, messageId: row.id, ...(row.contactId ? { contactId: row.contactId } : {}) },
    raw: row.raw ?? null,
  };
}
