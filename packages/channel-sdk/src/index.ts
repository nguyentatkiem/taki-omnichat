/**
 * @opc/channel-sdk — hợp đồng dữ liệu chung giữa mọi kênh chat và phần còn lại của hệ thống.
 * Đặc tả: prompts/01-MASTER-PROMPT-DAC-TA-GHEP-PHAN-MEM.md mục 5.1.
 *
 * Bên phát (ZL CRM relay, adapter Chatwoot…) có thể giữ bản sao KIỂU của riêng mình,
 * nhưng bên nhận (Gateway) LUÔN kiểm bằng `normalizedMessageSchema` ở file này.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const CHANNEL_TYPES = [
  'zalo_personal', 'zalo_oa', 'messenger', 'instagram', 'whatsapp',
  'telegram', 'email', 'webchat', 'tiktok_shop', 'shopee', 'lazada',
] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const CONTENT_TYPES = ['text', 'image', 'video', 'audio', 'file', 'sticker', 'location', 'order', 'system'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

/** Ai tạo ra tin: khách, nhân viên, AI hay tự động hoá. */
export const MESSAGE_ORIGINS = ['contact', 'human', 'ai', 'automation'] as const;
export type MessageOrigin = (typeof MESSAGE_ORIGINS)[number];

const attachmentSchema = z.object({
  kind: z.string(),
  url: z.string(),
  mime: z.string().optional(),
  size: z.number().optional(),
  name: z.string().optional(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

export const normalizedMessageSchema = z.object({
  /** id nội bộ (uuid). Tin đến từ ZL CRM dùng luôn id dòng `messages`. */
  id: z.string().min(1),
  orgId: z.string().min(1),
  channelType: z.enum(CHANNEL_TYPES),
  channelAccountId: z.string().min(1),
  /** id hội thoại phía nền tảng (Zalo: thread id). */
  externalThreadId: z.string().min(1),
  /** id tin phía nền tảng — KHOÁ CHỐNG TRÙNG. Tin CRM gửi chưa có id Zalo: `crm-<id nội bộ>`. */
  externalMessageId: z.string().min(1),
  direction: z.enum(['inbound', 'outbound']),
  origin: z.enum(MESSAGE_ORIGINS),
  sender: z.object({
    externalId: z.string(),
    displayName: z.string().optional(),
    avatarUrl: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
  }),
  threadType: z.enum(['direct', 'group']),
  contentType: z.enum(CONTENT_TYPES),
  text: z.string().optional(),
  attachments: z.array(attachmentSchema),
  replyToExternalId: z.string().optional(),
  sentAt: z.iso.datetime({ offset: true }),
  /** Tin cũ (đồng bộ lịch sử) — AI KHÔNG được trả lời. */
  historical: z.boolean(),
  /** Liên kết về dòng dữ liệu trong ZL CRM (nếu có). */
  crm: z.object({
    conversationId: z.string(),
    messageId: z.string(),
    contactId: z.string().optional(),
  }).optional(),
  /** Payload gốc để gỡ lỗi. */
  raw: z.unknown(),
});
export type NormalizedMessage = z.infer<typeof normalizedMessageSchema>;

/**
 * Tin từ kênh NGOÀI ZL CRM (Chatwoot…) gửi vào ZL CRM để lưu (route ingest, GĐ 2).
 * Bên gửi chưa biết ChannelAccount/tổ chức phía CRM → dùng `externalAccountId` để CRM tự tra.
 */
export const ingestMessageSchema = normalizedMessageSchema
  .omit({ id: true, crm: true, channelAccountId: true, orgId: true })
  .extend({
    /** Khoá tài khoản kênh phía nền tảng, vd `chatwoot:1:inbox:3` — khớp `ChannelAccount.externalAccountId`. */
    externalAccountId: z.string().min(1),
    /** Khoá gửi kèm tin RA (content_attributes.opc_key) — khớp tin ZL CRM đã tạo trước khi gửi. */
    outboundKey: z.string().optional(),
    /** Nền tảng/website đã xác thực danh tính khách (vd HMAC widget) → được tự gộp hồ sơ. */
    senderVerified: z.boolean(),
  });
export type IngestMessage = z.infer<typeof ingestMessageSchema>;

export const sendRequestSchema = z.object({
  channelAccountId: z.string().min(1),
  externalThreadId: z.string().min(1),
  threadType: z.enum(['direct', 'group']).default('direct'),
  text: z.string().optional(),
  attachments: z.array(attachmentSchema).optional(),
  replyToExternalId: z.string().optional(),
  /** Bắt buộc: gửi lại cùng khoá → không gửi lần hai. */
  idempotencyKey: z.string().min(8),
  origin: z.enum(['human', 'ai', 'automation']),
  agentRunId: z.string().optional(),
}).refine((r) => (r.text && r.text.length > 0) || (r.attachments && r.attachments.length > 0), {
  message: 'Cần text hoặc attachments',
});
export type SendRequest = z.infer<typeof sendRequestSchema>;

export interface SendResult {
  externalMessageId: string;
  sentAt: string;
}

export interface ChannelCapabilities {
  groups: boolean;
  reactions: boolean;
  stickers: boolean;
  edit: boolean;
  recall: boolean;
  readReceipt: boolean;
  typing: boolean;
  /** Cửa sổ được phép trả lời (Messenger: 24h). Không đặt = không giới hạn. */
  messageWindowHours?: number;
}

export interface ChannelAccountConfig {
  id: string;
  orgId: string;
  type: ChannelType;
  externalAccountId?: string;
  config: Record<string, unknown>;
}

export type HealthStatus = 'ok' | 'degraded' | 'down';

export interface ChannelAdapter {
  type: ChannelType;
  capabilities: ChannelCapabilities;
  start(account: ChannelAccountConfig, emit: (m: NormalizedMessage) => Promise<void>): Promise<void>;
  stop(accountId: string): Promise<void>;
  send(account: ChannelAccountConfig, req: SendRequest): Promise<SendResult>;
  health(account: ChannelAccountConfig): Promise<HealthStatus>;
}

/** Lỗi gửi có phân loại — Gateway dùng để quyết định thử lại hay không. */
export class ChannelSendError extends Error {
  constructor(
    message: string,
    /** retryable: lỗi tạm (mạng, rate limit) · permanent: sai dữ liệu, nick mất kết nối · ambiguous: có thể đã gửi một phần — KHÔNG thử lại */
    readonly kind: 'retryable' | 'permanent' | 'ambiguous',
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ChannelSendError';
  }
}

/** Tên hàng đợi BullMQ dùng chung. Không chứa dấu ':' (BullMQ cấm trong tên/ID). */
export const QUEUES = {
  /** Mọi tin (vào + ra) từ mọi kênh, đã chuẩn hoá. */
  inbound: 'channel-inbound',
  /** Tin khách gửi đến, chưa phải tin lịch sử — đầu vào của AI Agent Runtime (GĐ 3). */
  agentInbound: 'agent-inbound',
  /** Sự kiện webhook Chatwoot đã kiểm chữ ký, chờ đưa vào ZL CRM (GĐ 2). */
  chatwootEvents: 'chatwoot-events',
  /** Trợ lý AI cho nhân viên (GĐ3 bước 11): ZL CRM xếp job, bộ AI trả kết quả trong job. */
  agentAssist: 'agent-assist',
} as const;

/** ID job ổn định cho một tin → BullMQ bỏ qua khi phát trùng. */
export function messageJobId(m: Pick<NormalizedMessage, 'channelType' | 'channelAccountId' | 'externalMessageId'>): string {
  return 'm_' + createHash('sha256').update(`${m.channelType}\u0000${m.channelAccountId}\u0000${m.externalMessageId}`).digest('hex').slice(0, 40);
}

export function parseNormalizedMessage(input: unknown): { ok: true; value: NormalizedMessage } | { ok: false; error: string } {
  const r = normalizedMessageSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

/** Tin này AI có nên xem xét không (khách gửi, không phải lịch sử). */
export function isActionableInbound(m: NormalizedMessage): boolean {
  return m.direction === 'inbound' && m.origin === 'contact' && !m.historical;
}
