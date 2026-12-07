/**
 * channel-contract.ts — TAKI OmniChat GĐ1 (12/2026).
 *
 * BẢN SAO KIỂU của hợp đồng trong `opc/packages/channel-sdk` (ZL CRM dùng npm + Docker build
 * riêng nên không phụ thuộc trực tiếp package đó). Bên nhận (Gateway) luôn kiểm tin bằng schema
 * zod gốc; test hợp đồng ở `opc/packages/channel-sdk/src/crm-contract.test.ts` chạy fixture của
 * file này qua schema đó → hai bên lệch nhau là CI đỏ.
 *
 * Sửa file này = sửa `packages/channel-sdk/src/index.ts` cùng lúc.
 */
import { createHash } from 'node:crypto';

export type ChannelType =
  | 'zalo_personal' | 'zalo_oa' | 'messenger' | 'instagram' | 'whatsapp'
  | 'telegram' | 'email' | 'webchat' | 'tiktok_shop' | 'shopee' | 'lazada';

export type MessageOrigin = 'contact' | 'human' | 'ai' | 'automation';

export type NormalizedContentType =
  | 'text' | 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'location' | 'order' | 'system';

export interface NormalizedAttachment {
  kind: string;
  url: string;
  mime?: string;
  size?: number;
  name?: string;
}

export interface NormalizedMessage {
  id: string;
  orgId: string;
  channelType: ChannelType;
  channelAccountId: string;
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
  crm?: { conversationId: string; messageId: string; contactId?: string };
  raw: unknown;
}

/** Tên hàng đợi — trùng `QUEUES.inbound` trong channel-sdk. */
export const CHANNEL_INBOUND_QUEUE = 'channel-inbound';

/** Trùng `messageJobId` trong channel-sdk — BullMQ bỏ qua tin phát trùng. */
export function messageJobId(m: Pick<NormalizedMessage, 'channelType' | 'channelAccountId' | 'externalMessageId'>): string {
  return 'm_' + createHash('sha256').update(`${m.channelType}\u0000${m.channelAccountId}\u0000${m.externalMessageId}`).digest('hex').slice(0, 40);
}
