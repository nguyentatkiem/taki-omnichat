/**
 * Payload webhook Chatwoot v4.20.3 → IngestMessage (đưa vào ZL CRM).
 * Hình dạng payload: docs/adr/0003-chatwoot-contract.md mục 1 (Message#webhook_data,
 * Conversations::EventDataPresenter#webhook_data).
 */
import type { Attachment, ChannelType, ContentType, IngestMessage } from '@opc/channel-sdk';

/** Tin cũ hơn mức này lúc nhận (vd job bù tin) → historical, AI không trả lời. Giống relay Zalo GĐ 1. */
export const HISTORICAL_THRESHOLD_MS = 10 * 60_000;

const CHANNEL_MAP: Record<string, ChannelType> = {
  'Channel::WebWidget': 'webchat',
  'Channel::FacebookPage': 'messenger',
  'Channel::Instagram': 'instagram',
  'Channel::Whatsapp': 'whatsapp',
  'Channel::Telegram': 'telegram',
  'Channel::Email': 'email',
};

export function channelTypeFromChatwoot(channel: unknown): ChannelType | null {
  return typeof channel === 'string' ? CHANNEL_MAP[channel] ?? null : null;
}

/** Khoá ChannelAccount phía Chatwoot: mỗi inbox là một tài khoản kênh. */
export function chatwootAccountKey(accountId: number | string, inboxId: number | string): string {
  return `chatwoot:${accountId}:inbox:${inboxId}`;
}

/** externalThreadId: display_id chỉ duy nhất trong 1 tài khoản Chatwoot → ghép với inbox. */
export function chatwootThreadId(inboxId: number | string, conversationDisplayId: number | string): string {
  return `${inboxId}:${conversationDisplayId}`;
}

export function parseChatwootThreadId(threadId: string): { inboxId: string; conversationId: string } | null {
  const m = /^(\d+):(\d+)$/.exec(threadId);
  return m ? { inboxId: m[1]!, conversationId: m[2]! } : null;
}

const FILE_KIND: Record<string, ContentType> = {
  image: 'image', video: 'video', audio: 'audio', file: 'file', location: 'location',
  ig_reel: 'video', ig_story: 'image', ig_post: 'image', story_mention: 'image',
  share: 'file', embed: 'file', fallback: 'file', contact: 'system',
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : typeof v === 'number' ? String(v) : undefined);

/** Ngày giờ trong payload: chuỗi ISO (Message) hoặc giây unix (Conversation/API). */
export function toIso(v: unknown, fallback: Date): string {
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v * 1000).toISOString();
  if (typeof v === 'string') {
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }
  return fallback.toISOString();
}

/** Bỏ khoá phiên widget của khách (pubsub_token) trước khi lưu payload gốc. */
export function scrubRaw(payload: unknown): unknown {
  return JSON.parse(JSON.stringify(payload ?? null, (k, v) => (k === 'pubsub_token' ? undefined : v)));
}

export type NormalizeResult =
  | { kind: 'message'; message: IngestMessage }
  | { kind: 'status'; externalAccountId: string; externalMessageId: string; status: string; error?: string }
  | { kind: 'skip'; reason: string };

export function normalizeChatwootEvent(payload: unknown, now = new Date()): NormalizeResult {
  const p = obj(payload);
  const event = p.event;
  if (event !== 'message_created' && event !== 'message_updated') return { kind: 'skip', reason: `sự kiện ${String(event)}` };
  if (p.private === true) return { kind: 'skip', reason: 'ghi chú nội bộ' };
  const messageType = p.message_type;
  if (messageType !== 'incoming' && messageType !== 'outgoing' && messageType !== 'template') {
    return { kind: 'skip', reason: `loại tin ${String(messageType)}` };
  }

  const conv = obj(p.conversation);
  const channelType = channelTypeFromChatwoot(conv.channel);
  if (!channelType) return { kind: 'skip', reason: `kênh chưa hỗ trợ ${String(conv.channel)}` };
  const accountId = str(obj(p.account).id);
  const inboxId = str(obj(p.inbox).id) ?? str(conv.inbox_id);
  const convId = str(conv.id);
  const messageId = str(p.id);
  if (!accountId || !inboxId || !convId || !messageId) return { kind: 'skip', reason: 'thiếu id tài khoản/inbox/hội thoại/tin' };
  const externalAccountId = chatwootAccountKey(accountId, inboxId);

  // Lô 10b: tin chào kèm nút do Gateway tự gửi khi khách mở khung chat — không lưu vào CRM (mỗi lượt mở khung chat sẽ
  // thành một hội thoại rỗng). Hội thoại chỉ hiện ở OmniChat khi khách nhắn hoặc bấm nút.
  if (event === 'message_created' && isWelcomeMessage(p)) return { kind: 'skip', reason: 'tin chào' };

  if (event === 'message_updated') {
    // Lô 10: khách bấm nút gợi ý (tin input_select) → Chatwoot KHÔNG tạo tin mới, chỉ cập nhật tin cũ với submitted_values.
    // Đổi thành một tin khách gửi (chữ trên nút), id riêng `<id tin>-chon` để chống trùng, giờ = lúc bấm.
    const choice = submittedChoice(p);
    if (choice) {
      return normalizeChatwootEvent({
        ...p,
        event: 'message_created',
        id: `${messageId}-chon`,
        message_type: 'incoming',
        content_type: 'text',
        content: choice,
        content_attributes: {},
        attachments: [],
        sender: obj(obj(conv.meta).sender),
        created_at: Math.floor(now.getTime() / 1000),
      }, now);
    }
    // Tin chào kèm nút (Lô 10b) không có trong CRM → bỏ trạng thái đã xem/đã gửi của nó.
    if (isWelcomeMessage(p)) return { kind: 'skip', reason: 'tin chào' };
    // Chỉ quan tâm trạng thái gửi ra nền tảng (vd Messenger từ chối vì quá 24h).
    const status = str(p.status) ?? 'sent';
    const error = str(obj(p.content_attributes).external_error);
    return { kind: 'status', externalAccountId, externalMessageId: messageId, status, ...(error ? { error } : {}) };
  }

  const contactInbox = obj(conv.contact_inbox);
  const meta = obj(conv.meta);
  const contact = messageType === 'incoming' ? obj(p.sender) : obj(meta.sender);
  const inbound = messageType === 'incoming';
  const senderObj = obj(p.sender);
  const senderType = str(senderObj.type);

  const attachments: Attachment[] = (Array.isArray(p.attachments) ? p.attachments : []).flatMap((a) => {
    const at = obj(a);
    const url = str(at.data_url);
    if (!url) return [];
    return [{
      kind: str(at.file_type) ?? 'file',
      url,
      ...(str(at.content_type) ? { mime: str(at.content_type)! } : {}),
      ...(typeof at.file_size === 'number' ? { size: at.file_size } : {}),
    }];
  });
  const firstKind = attachments[0]?.kind;
  const text = str(p.content);
  const contentType: ContentType = firstKind ? FILE_KIND[firstKind] ?? 'file' : text ? 'text' : 'system';

  const sentAt = toIso(p.created_at, now);
  const outboundKey = str(obj(p.content_attributes).opc_key);

  const message: IngestMessage = {
    externalAccountId,
    channelType,
    externalThreadId: chatwootThreadId(inboxId, convId),
    externalMessageId: messageId,
    direction: inbound ? 'inbound' : 'outbound',
    // Lô 10: chỉ tin nhân viên thật (sender.type = user) là 'human'. Tin mẫu Chatwoot (template: xin email, chào…), bot,
    // hoặc không rõ người gửi = 'automation' — nếu tính là người, não AI tưởng nhân viên đang trả lời và im (human_hold).
    origin: inbound ? 'contact' : senderType === 'user' && messageType !== 'template' ? 'human' : 'automation',
    sender: inbound
      ? {
          // Danh tính khách theo inbox: PSID (Messenger), IGSID, uuid widget…
          externalId: str(contactInbox.source_id) ?? `cw-contact-${str(contact.id) ?? 'unknown'}`,
          ...(str(contact.name) ? { displayName: str(contact.name)! } : {}),
          ...(str(contact.thumbnail) ? { avatarUrl: str(contact.thumbnail)! } : {}),
          ...(str(contact.phone_number) ? { phone: str(contact.phone_number)! } : {}),
          ...(str(contact.email) ? { email: str(contact.email)! } : {}),
        }
      : { externalId: `cw-${senderType ?? 'user'}-${str(senderObj.id) ?? 'unknown'}`, ...(str(senderObj.name) ? { displayName: str(senderObj.name)! } : {}) },
    threadType: 'direct',
    contentType,
    ...(text ? { text } : {}),
    attachments,
    sentAt,
    historical: now.getTime() - Date.parse(sentAt) > HISTORICAL_THRESHOLD_MS,
    raw: scrubRaw(payload),
    ...(outboundKey ? { outboundKey } : {}),
    senderVerified: inbound && (contactInbox.hmac_verified === true || meta.hmac_verified === true),
  };
  return { kind: 'message', message };
}

/** Chữ trên nút khách đã bấm (tin input_select có submitted_values), hoặc null. Thuần. */
export function submittedChoice(p: Record<string, unknown>): string | null {
  if (p.content_type !== 'input_select') return null;
  const attrs = obj(p.content_attributes);
  const sub = Array.isArray(attrs.submitted_values) ? attrs.submitted_values : [];
  const first = obj(sub[0]);
  const title = str(first.title);
  if (title) return title.slice(0, 200);
  const value = str(first.value);
  if (!value) return null;
  const items = Array.isArray(attrs.items) ? attrs.items : [];
  const hit = items.map(obj).find((it) => str(it.value) === value);
  return (str(hit?.title) ?? value).slice(0, 200);
}

/** Tin chào kèm nút do Gateway gửi (content_attributes.opc_welcome). Thuần. */
export function isWelcomeMessage(p: Record<string, unknown>): boolean {
  return obj(p.content_attributes).opc_welcome === true;
}
