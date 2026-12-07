/**
 * zalo-normalize.ts — TAKI OmniChat GĐ1 (12/2026).
 * Chuyển 1 dòng `messages` (Zalo) + hội thoại của nó thành NormalizedMessage. Hàm thuần, không I/O.
 */
import type { MessageOrigin, NormalizedAttachment, NormalizedContentType, NormalizedMessage } from './channel-contract.js';

/** Dòng đọc từ DB (join messages + conversations) — chỉ các cột relay cần. */
export interface ZaloMessageRow {
  id: string;
  conversationId: string;
  zaloMsgId: string | null;
  senderType: string; // self | contact
  senderUid: string | null;
  senderName: string | null;
  content: string | null;
  contentType: string;
  attachments: unknown;
  quote: unknown;
  sentAt: Date;
  createdAt: Date;
  sentVia: string; // user | automation | system
  isDeleted: boolean;
  origin: string | null;
  // từ conversations
  orgId: string;
  threadType: string; // user | group
  externalThreadId: string | null;
  contactId: string | null;
}

/** Tin lưu muộn hơn lúc gửi quá ngưỡng này = tin lịch sử (đồng bộ/backfill) → AI bỏ qua. */
export const HISTORICAL_THRESHOLD_MS = 10 * 60 * 1000;

const CONTENT_TYPE_MAP: Record<string, NormalizedContentType> = {
  text: 'text',
  link: 'text',
  rich: 'text',
  image: 'image',
  gif: 'image',
  video: 'video',
  voice: 'audio',
  file: 'file',
  sticker: 'sticker',
  location: 'location',
};

const MEDIA_TYPES = new Set<NormalizedContentType>(['image', 'video', 'audio', 'file', 'sticker']);
const VALID_ORIGINS = new Set<MessageOrigin>(['contact', 'human', 'ai', 'automation']);

export function mapContentType(zaloType: string): NormalizedContentType {
  return CONTENT_TYPE_MAP[zaloType] ?? 'system';
}

export function resolveOrigin(row: Pick<ZaloMessageRow, 'senderType' | 'sentVia' | 'origin'>): MessageOrigin {
  if (row.senderType !== 'self') return 'contact';
  if (row.origin && VALID_ORIGINS.has(row.origin as MessageOrigin) && row.origin !== 'contact') return row.origin as MessageOrigin;
  return row.sentVia === 'automation' ? 'automation' : 'human';
}

function firstUrl(obj: Record<string, unknown>): string | undefined {
  for (const k of ['href', 'hdUrl', 'normalUrl', 'url', 'fileUrl', 'thumb']) {
    const v = obj[k];
    if (typeof v === 'string' && /^https?:\/\//.test(v)) return v;
  }
  return undefined;
}

export function extractAttachments(row: Pick<ZaloMessageRow, 'attachments' | 'content'>, contentType: NormalizedContentType): NormalizedAttachment[] {
  const out: NormalizedAttachment[] = [];
  if (Array.isArray(row.attachments)) {
    for (const a of row.attachments) {
      if (a && typeof a === 'object') {
        const url = firstUrl(a as Record<string, unknown>);
        if (url) {
          const name = (a as Record<string, unknown>).name;
          out.push({ kind: contentType, url, ...(typeof name === 'string' ? { name } : {}) });
        }
      }
    }
  }
  if (out.length === 0 && MEDIA_TYPES.has(contentType) && row.content) {
    const c = row.content.trim();
    if (/^https?:\/\//.test(c)) {
      out.push({ kind: contentType, url: c });
    } else if (c.startsWith('{')) {
      try {
        const url = firstUrl(JSON.parse(c) as Record<string, unknown>);
        if (url) out.push({ kind: contentType, url });
      } catch { /* nội dung không phải JSON — bỏ qua */ }
    }
  }
  return out;
}

function quoteExternalId(quote: unknown): string | undefined {
  if (!quote || typeof quote !== 'object') return undefined;
  const q = quote as Record<string, unknown>;
  for (const k of ['globalMsgId', 'msgId', 'zaloMsgId']) {
    const v = q[k];
    if (typeof v === 'string' && v) return v;
    if (typeof v === 'number') return String(v);
  }
  return undefined;
}

export function zaloRowToNormalized(row: ZaloMessageRow, channelAccountId: string): NormalizedMessage {
  const contentType = mapContentType(row.contentType);
  const isText = contentType === 'text';
  const replyTo = quoteExternalId(row.quote);
  return {
    id: row.id,
    orgId: row.orgId,
    channelType: 'zalo_personal',
    channelAccountId,
    externalThreadId: row.externalThreadId || `conv-${row.conversationId}`,
    externalMessageId: row.zaloMsgId || `crm-${row.id}`,
    direction: row.senderType === 'self' ? 'outbound' : 'inbound',
    origin: resolveOrigin(row),
    sender: {
      externalId: row.senderUid ?? '',
      ...(row.senderName ? { displayName: row.senderName } : {}),
    },
    threadType: row.threadType === 'group' ? 'group' : 'direct',
    contentType,
    ...(isText && row.content ? { text: row.content } : {}),
    attachments: extractAttachments(row, contentType),
    ...(replyTo ? { replyToExternalId: replyTo } : {}),
    sentAt: row.sentAt.toISOString(),
    historical: row.createdAt.getTime() - row.sentAt.getTime() > HISTORICAL_THRESHOLD_MS,
    crm: {
      conversationId: row.conversationId,
      messageId: row.id,
      ...(row.contactId ? { contactId: row.contactId } : {}),
    },
    raw: {
      zaloContentType: row.contentType,
      sentVia: row.sentVia,
      isDeleted: row.isDeleted,
      ...(isText ? {} : { content: row.content }),
    },
  };
}
