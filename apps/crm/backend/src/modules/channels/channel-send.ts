// Đã sửa bởi TAKI Academy — 08/12/2026 — GĐ3 bước 6: cho bộ AI tự gửi (origin=ai, agentRunId, id tin cố định); mặc định vẫn là nhân viên.
/**
 * channel-send.ts — TAKI OmniChat GĐ2 bước 7 (12/2026). Xem opc/docs/plans/GD2.md mục 2.2–2.3.
 *
 * Nhân viên trả lời khách kênh ngoài Zalo (chat web, Messenger, Instagram…) ngay trong ZL CRM:
 *   1. Kiểm trước (không tạo tin): có tài khoản kênh, nội dung không quá dài, cửa sổ 24h của Meta còn mở.
 *   2. Lưu tin trạng thái `sending` + phát chat:message (màn chat thấy ngay).
 *   3. Gọi Gateway POST /send — idempotencyKey = id tin CRM (Gateway gửi kèm sang Chatwoot làm opc_key).
 *   4. Kết quả → sent (ghi id tin phía Chatwoot) | failed (kèm lý do) | vẫn sending khi KHÔNG RÕ đã gửi chưa
 *      (hết giờ chờ / Gateway báo ambiguous) — webhook vọng lại có opc_key sẽ tự chuyển sang sent.
 *
 * KHÔNG tự gửi lại: lỗi tạm thì báo "Gửi lỗi", nhân viên bấm gửi lại = tin mới → không bao giờ gửi đôi.
 * Đường Zalo không đi qua đây.
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { CHANNEL_LABEL } from './ingest-validate.js';

type Db = typeof prisma;

/** Kênh có cửa sổ trả lời (chính sách Meta): quá hạn thì nền tảng từ chối tin thường. */
export const WINDOW_HOURS: Record<string, number> = { messenger: 24, instagram: 24, whatsapp: 24 };
/** Giới hạn độ dài tin văn bản của nền tảng (Instagram 1000, Messenger 2000). */
export const MAX_TEXT: Record<string, number> = { instagram: 1000, messenger: 2000 };
const DEFAULT_MAX_TEXT = 4000;
const SEND_TIMEOUT_MS = 20_000;

export class ChannelSendRejected extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = 'ChannelSendRejected';
  }
}

export interface SendToChannelInput {
  conversationId: string;
  orgId: string;
  /** Nhân viên gửi. Bỏ trống khi origin = ai. */
  userId?: string | null;
  content: string;
  /** GĐ3 bước 6: "ai" = bộ AI tự gửi (chỉ gọi từ agent-bridge sau khi đã kiểm đủ). Mặc định "human". */
  origin?: 'human' | 'ai';
  agentRunId?: string;
  /** id tin CRM cố định (bộ AI dùng id lượt) → gọi lại không tạo tin thứ hai; cũng là idempotencyKey gửi Gateway. */
  messageId?: string;
}

export interface ChannelSendDeps {
  db?: Db;
  fetch?: typeof fetch;
  emit?: (orgId: string, event: string, payload: unknown) => void;
  gatewayUrl?: string;
  internalToken?: string;
  now?: () => Date;
}

type Outcome =
  | { kind: 'sent'; externalMessageId: string }
  | { kind: 'failed'; error: string }
  | { kind: 'unknown'; error: string };

/** Cửa sổ còn mở? null = kênh không có cửa sổ. Thuần — dùng chung cho test. */
export function windowOpen(channelType: string, lastInboundAt: Date | null, now: Date): boolean | null {
  const hours = WINDOW_HOURS[channelType];
  if (!hours) return null;
  if (!lastInboundAt) return false;
  return now.getTime() - lastInboundAt.getTime() < hours * 3_600_000;
}

/** Đọc phản hồi Gateway /send → sent | failed | unknown. Thuần. */
export function classifyGatewayResponse(status: number, body: Record<string, unknown> | null): Outcome {
  const msg = typeof body?.error === 'string' ? body.error : '';
  if (status >= 200 && status < 300) {
    const id = body?.externalMessageId;
    if (typeof id === 'string' && id) return { kind: 'sent', externalMessageId: id };
    return { kind: 'unknown', error: 'Gateway trả kết quả thiếu id tin' };
  }
  // Chắc chắn CHƯA gửi: Gateway từ chối trước khi gọi kênh.
  if (status === 503) return { kind: 'failed', error: msg ? `Kênh đang tạm lỗi: ${msg}` : 'Kênh đang tạm lỗi — thử gửi lại sau ít phút' };
  if (status === 501) return { kind: 'failed', error: 'Gateway chưa bật kênh này (thiếu cấu hình Chatwoot)' };
  if (status === 401) return { kind: 'failed', error: 'Gateway từ chối token nội bộ — kiểm OPC_INTERNAL_TOKEN' };
  // Không rõ: có thể đã tới khách → không báo lỗi, đợi webhook xác nhận.
  if (status === 409 || body?.kind === 'ambiguous' || status >= 500) {
    return { kind: 'unknown', error: msg || 'Chưa xác nhận được tin đã tới khách — xem trong Chatwoot trước khi gửi lại' };
  }
  return { kind: 'failed', error: msg || `Gửi lỗi (mã ${status})` };
}

async function callGateway(f: typeof fetch, url: string, token: string, body: unknown): Promise<Outcome> {
  let res: Response;
  try {
    res = await f(`${url.replace(/\/+$/, '')}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-opc-internal-token': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (err) {
    const e = err as { name?: string; cause?: { code?: string } };
    if (e.cause?.code === 'ECONNREFUSED') return { kind: 'failed', error: 'Gateway chưa chạy — tin chưa được gửi' };
    if (e.name === 'TimeoutError' || e.name === 'AbortError') {
      return { kind: 'unknown', error: 'Gateway phản hồi chậm — chưa rõ tin đã tới khách, xem trong Chatwoot trước khi gửi lại' };
    }
    return { kind: 'unknown', error: `Lỗi mạng khi gửi: ${(err as Error).message}` };
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return classifyGatewayResponse(res.status, json);
}

export async function sendToChannel(input: SendToChannelInput, deps: ChannelSendDeps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? (() => new Date());
  const token = deps.internalToken ?? process.env.OPC_INTERNAL_TOKEN ?? '';
  const gatewayUrl = deps.gatewayUrl ?? process.env.GATEWAY_URL ?? 'http://127.0.0.1:3210';
  const text = input.content.trim();

  // ── 1. Kiểm trước — chưa tạo tin nào ──
  const conv = await db.conversation.findFirst({
    where: { id: input.conversationId, orgId: input.orgId, zaloAccountId: null },
    select: {
      id: true, threadType: true, externalThreadId: true, channelType: true,
      channelAccount: { select: { id: true, type: true, externalAccountId: true, status: true } },
    },
  });
  if (!conv) throw new ChannelSendRejected(404, 'NOT_FOUND', 'Không tìm thấy hội thoại');
  const acc = conv.channelAccount;
  const channelType = acc?.type ?? conv.channelType ?? '';
  const label = CHANNEL_LABEL[channelType] ?? channelType;
  if (!acc?.externalAccountId || !conv.externalThreadId) {
    throw new ChannelSendRejected(422, 'NO_CHANNEL', 'Hội thoại chưa gắn tài khoản kênh — không gửi được');
  }
  if (acc.status === 'archived') throw new ChannelSendRejected(422, 'CHANNEL_ARCHIVED', `Kênh ${label} này đã ngừng dùng`);
  if (!token) throw new ChannelSendRejected(503, 'GATEWAY_NOT_CONFIGURED', 'Chưa cấu hình Gateway (OPC_INTERNAL_TOKEN) — không gửi được');
  const max = MAX_TEXT[channelType] ?? DEFAULT_MAX_TEXT;
  if (text.length > max) throw new ChannelSendRejected(422, 'TOO_LONG', `${label} chỉ nhận tin tối đa ${max} ký tự (đang ${text.length})`);
  if (WINDOW_HOURS[channelType]) {
    const lastIn = await db.message.findFirst({
      where: { conversationId: conv.id, senderType: 'contact' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    });
    if (!windowOpen(channelType, lastIn?.sentAt ?? null, now())) {
      throw new ChannelSendRejected(422, 'WINDOW_CLOSED', `Đã quá ${WINDOW_HOURS[channelType]} giờ kể từ tin cuối của khách — ${label} không cho gửi tin thường. Chờ khách nhắn lại.`);
    }
  }

  // ── 2. Lưu tin "đang gửi" ──
  const isAi = input.origin === 'ai';
  if (!isAi && !input.userId) throw new ChannelSendRejected(400, 'NO_SENDER', 'Thiếu người gửi');
  const sender = isAi ? null : await db.user.findUnique({ where: { id: input.userId! }, select: { fullName: true } });
  const message = await db.message.create({
    data: {
      id: input.messageId ?? randomUUID(),
      conversationId: conv.id,
      senderType: 'self',
      senderName: isAi ? 'Trợ lý AI' : (sender?.fullName || 'Nhân viên'),
      content: text,
      contentType: 'text',
      sentAt: now(),
      // 'automation' = tin máy gửi: các bộ học từ câu nhân viên (brain-service) tự bỏ qua.
      sentVia: isAi ? 'automation' : 'user',
      repliedByUserId: isAi ? null : input.userId!,
      channelType,
      origin: isAi ? 'ai' : 'human',
      ...(isAi && input.agentRunId ? { agentRunId: input.agentRunId } : {}),
      sendStatus: 'sending',
    },
  });
  await db.conversation.update({ where: { id: conv.id }, data: { lastMessageAt: message.sentAt, isReplied: true, unreadCount: 0 } });
  deps.emit?.(input.orgId, 'chat:message', { accountId: null, channelAccountId: acc.id, channelType, conversationId: conv.id, message });

  // ── 3. Gửi qua Gateway ──
  const outcome = await callGateway(deps.fetch ?? fetch, gatewayUrl, token, {
    channelType,
    channelAccountId: acc.externalAccountId,
    externalThreadId: conv.externalThreadId,
    threadType: conv.threadType === 'group' ? 'group' : 'direct',
    text,
    idempotencyKey: message.id,
    origin: isAi ? 'ai' : 'human',
    ...(isAi && input.agentRunId ? { agentRunId: input.agentRunId } : {}),
  });

  // ── 4. Ghi kết quả — chỉ đổi khi tin còn "sending" (webhook vọng lại có thể đã kịp đổi sang sent) ──
  if (outcome.kind === 'sent') {
    await db.message.updateMany({ where: { id: message.id, externalId: null }, data: { externalId: outcome.externalMessageId } })
      .catch((err) => { if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err; });
    await db.message.updateMany({ where: { id: message.id, sendStatus: 'sending' }, data: { sendStatus: 'sent', sendError: null } });
  } else {
    if (outcome.kind === 'failed') {
      await db.message.updateMany({ where: { id: message.id, sendStatus: 'sending' }, data: { sendStatus: 'failed', sendError: outcome.error } });
    } else {
      await db.message.updateMany({ where: { id: message.id, sendStatus: 'sending' }, data: { sendError: outcome.error } });
    }
    logger.warn(`[channels.send] ${label} ${outcome.kind}: ${outcome.error} (tin ${message.id})`);
  }
  const final = await db.message.findUnique({ where: { id: message.id } });
  const result = final ?? message;
  deps.emit?.(input.orgId, 'chat:message-status', {
    conversationId: conv.id, messageId: result.id, sendStatus: result.sendStatus, sendError: result.sendError ?? null,
  });
  return result;
}
