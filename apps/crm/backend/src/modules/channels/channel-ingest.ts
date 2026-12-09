/**
 * channel-ingest.ts — TAKI OmniChat GĐ2 (12/2026). Xem opc/docs/plans/GD2.md mục 2.1–2.4.
 *
 * LƯU tin từ kênh ngoài Zalo (chat web, Messenger, Instagram… qua Chatwoot → Gateway) vào ZL CRM.
 * ZL CRM là nơi giữ dữ liệu gốc: lưu xong mới hiện trên màn chat và relay mới phát lên bus.
 *
 *   tài khoản kênh  : ChannelAccount theo (type, externalAccountId) — chưa có thì tự tạo (1 tổ chức)
 *   hội thoại       : theo (channelAccountId, externalThreadId), zaloAccountId RỖNG
 *   khách           : ContactIdentity (orgId, channelType, sender.externalId) → Contact; chưa có thì tạo mới.
 *                     Trùng SĐT/email chưa xác thực → ContactMergeSuggestion (KHÔNG tự gộp).
 *   tin             : khoá chống trùng (conversationId, externalId) → trùng thì 'duplicate'
 *   tin mình gửi ra : outboundKey = id tin CRM (gửi kèm sang Chatwoot) → chỉ ghi id ngoài, 'matched_outbound'
 *
 * Gateway gọi tuần tự (concurrency 1) và thử lại khi lỗi → mọi bước phải chịu được chạy lại.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { normalizePhone } from '../../shared/utils/phone.js';
import { logger } from '../../shared/utils/logger.js';
import type { NormalizedAttachment } from './channel-contract.js';
import { CHANNEL_LABEL, IngestError, STATUS_RANK, crmContent, crmContentType, fallbackName, sentVia, type IngestInput, type IngestResult, type StatusInput } from './ingest-validate.js';

export * from './ingest-validate.js';

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

// ── Các bước ghi DB ──────────────────────────────────────────────────────────

type Db = typeof prisma;

/** Tài khoản kênh theo khoá ngoài. Chưa có → tự tạo nếu hệ thống chỉ có 1 tổ chức (TAKI), không thì 404. */
export async function resolveChannelAccount(db: Db, input: IngestInput): Promise<{ id: string; orgId: string; status: string }> {
  const found = await db.channelAccount.findFirst({
    where: { type: input.channelType, externalAccountId: input.externalAccountId },
    select: { id: true, orgId: true, status: true },
  });
  if (found) return found;
  const orgs = await db.organization.findMany({ select: { id: true }, take: 2 });
  if (orgs.length !== 1) {
    throw new IngestError(404, `Chưa có tài khoản kênh cho ${input.externalAccountId} — tạo ở trang Kênh trước`);
  }
  const inboxName = (input.raw as { inbox?: { name?: unknown } } | undefined)?.inbox?.name;
  try {
    const created = await db.channelAccount.create({
      data: {
        orgId: orgs[0]!.id,
        type: input.channelType,
        externalAccountId: input.externalAccountId,
        displayName: typeof inboxName === 'string' && inboxName ? inboxName : CHANNEL_LABEL[input.channelType] ?? input.channelType,
        status: 'active',
        autonomyLevel: 0,
      },
      select: { id: true, orgId: true, status: true },
    });
    logger.info(`[channels.ingest] tạo tài khoản kênh ${input.channelType} ${input.externalAccountId}`);
    return created;
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const again = await db.channelAccount.findFirst({
      where: { type: input.channelType, externalAccountId: input.externalAccountId },
      select: { id: true, orgId: true, status: true },
    });
    if (!again) throw err;
    return again;
  }
}

/** Khách theo danh tính kênh. Chưa có → tạo Contact + ContactIdentity, kèm gợi ý gộp nếu trùng SĐT/email. */
export async function resolveContact(db: Db, orgId: string, input: IngestInput): Promise<string> {
  const s = input.sender;
  const key = { orgId, channelType: input.channelType, externalId: s.externalId };
  const identity = await db.contactIdentity.findUnique({ where: { orgId_channelType_externalId: key }, select: { contactId: true } });
  if (identity) return identity.contactId;

  const contactId = await db.$transaction(async (tx) => {
    const contact = await tx.contact.create({
      data: {
        orgId,
        fullName: s.displayName?.trim() || fallbackName(input.channelType, s.externalId),
        ...(s.phone ? { phone: s.phone } : {}),
        ...(s.email ? { email: s.email.trim().toLowerCase() } : {}),
        ...(s.avatarUrl ? { avatarUrl: s.avatarUrl } : {}),
        source: input.channelType,
        sourceDate: new Date(input.sentAt),
        firstContactDate: new Date(input.sentAt),
      },
      select: { id: true },
    });
    await tx.contactIdentity.create({
      data: { ...key, contactId: contact.id, displayName: s.displayName ?? null, verified: input.senderVerified },
    });
    return contact.id;
  }).catch(async (err) => {
    // Hai lần chạy cùng lúc tạo cùng danh tính → lấy cái đã có (Contact thừa bị rollback cùng transaction).
    if (!isUniqueViolation(err)) throw err;
    const again = await db.contactIdentity.findUnique({ where: { orgId_channelType_externalId: key }, select: { contactId: true } });
    if (!again) throw err;
    return again.contactId;
  });

  await suggestMerges(db, orgId, contactId, s).catch((err) => logger.warn(`[channels.ingest] gợi ý gộp lỗi (bỏ qua): ${(err as Error).message}`));
  return contactId;
}

/** Trùng SĐT / email với hồ sơ có sẵn → gợi ý gộp (nhân viên quyết). Không bao giờ tự gộp ở đây. */
export async function suggestMerges(db: Db, orgId: string, contactId: string, s: IngestInput['sender']): Promise<number> {
  const phone = normalizePhone(s.phone);
  const email = s.email?.trim().toLowerCase() || null;
  if (!phone && !email) return 0;
  const or: Prisma.ContactWhereInput[] = [];
  if (phone) or.push({ phoneNormalized: phone });
  if (email) or.push({ email: { equals: email, mode: 'insensitive' } });
  const candidates = await db.contact.findMany({
    where: { orgId, id: { not: contactId }, mergedInto: null, OR: or },
    select: { id: true, phoneNormalized: true },
    take: 5,
  });
  for (const c of candidates) {
    await db.contactMergeSuggestion.upsert({
      where: { contactId_candidateId: { contactId, candidateId: c.id } },
      create: { orgId, contactId, candidateId: c.id, reason: phone && c.phoneNormalized === phone ? 'phone' : 'email' },
      update: {},
    });
  }
  return candidates.length;
}


// ── Ảnh / tệp: chép từ Chatwoot về kho lưu trữ của ZL CRM ───────────────────
// Chatwoot trả link `http://localhost:3100/rails/active_storage/…` — chỉ mở được trên chính máy chủ.
// Chép về kho S3/R2 (cùng chỗ ảnh Zalo) để màn chat mở được từ mọi máy. Lỗi → giữ link gốc, không chặn tin.

const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

/** Chỉ chép link thuộc Chatwoot của mình (CHATWOOT_URL) — không tải link lạ (chống SSRF). */
export function mirrorableUrl(url: string, allowedOrigins: string[]): boolean {
  try {
    const u = new URL(url);
    return allowedOrigins.includes(u.origin);
  } catch {
    return false;
  }
}

export function chatwootOrigins(): string[] {
  const raw = process.env.CHATWOOT_URL || 'http://localhost:3100';
  const out: string[] = [];
  try {
    const u = new URL(raw);
    const port = u.port ? `:${u.port}` : '';
    out.push(u.origin, `${u.protocol}//localhost${port}`, `${u.protocol}//127.0.0.1${port}`);
  } catch { /* CHATWOOT_URL sai → chỉ còn địa chỉ công khai (nếu có) */ }
  // Bước 11: Chatwoot dựng link tệp theo FRONTEND_URL = địa chỉ công khai (https://chat.takiuni.com).
  const pub = publicChatwootOrigin();
  if (pub) out.push(pub);
  return [...new Set(out)];
}

function publicChatwootOrigin(): string | null {
  const raw = process.env.CHATWOOT_PUBLIC_URL;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** Link có địa chỉ công khai → tải qua địa chỉ nội bộ (CHATWOOT_URL), không vòng ra Cloudflare. Thuần. */
export function internalFetchUrl(url: string, publicOrigin: string | null, internalBase: string | undefined): string {
  if (!publicOrigin || !internalBase) return url;
  try {
    const u = new URL(url);
    if (u.origin !== publicOrigin) return url;
    const inner = new URL(internalBase);
    return `${inner.origin}${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

export async function mirrorAttachment(att: NormalizedAttachment, origins = chatwootOrigins()): Promise<NormalizedAttachment> {
  if (process.env.CHANNEL_MEDIA_MIRROR === 'off' || !mirrorableUrl(att.url, origins)) return att;
  try {
    const src = internalFetchUrl(att.url, publicChatwootOrigin(), process.env.CHATWOOT_URL || 'http://localhost:3100');
    const res = await fetch(src, { signal: AbortSignal.timeout(20_000), redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_MEDIA_BYTES) throw new Error('tệp quá lớn');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_MEDIA_BYTES) throw new Error('tệp quá lớn');
    const mime = att.mime || res.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    const { uploadBuffer } = await import('../../shared/storage/r2-client.js');
    const up = await uploadBuffer(buf, mime, att.name);
    return { ...att, url: up.url, mime, size: up.size };
  } catch (err) {
    logger.warn(`[channels.ingest] không chép được tệp đính kèm (giữ link gốc): ${(err as Error).message}`);
    return att;
  }
}

export interface IngestDeps {
  db?: Db;
  emit?: (orgId: string, event: string, payload: unknown) => void;
  /** Chép tệp đính kèm về kho (mặc định mirrorAttachment). Test truyền hàm giả. */
  mirror?: (att: NormalizedAttachment) => Promise<NormalizedAttachment>;
}

export async function ingestMessage(input: IngestInput, deps: IngestDeps = {}): Promise<IngestResult> {
  const db = deps.db ?? prisma;
  const account = await resolveChannelAccount(db, input);
  if (account.status === 'archived') return { status: 'ignored' };

  // 1. Tin OmniChat tự gửi ra quay về qua webhook → chỉ ghi id phía nền tảng.
  if (input.direction === 'outbound' && input.outboundKey) {
    const own = await db.message.findFirst({
      where: { id: input.outboundKey, conversation: { channelAccountId: account.id } },
      select: { id: true, conversationId: true, externalId: true, sendStatus: true },
    });
    if (own) {
      // Chatwoot đã tạo tin mang opc_key của mình = tin ĐÃ ra kênh → chắc chắn 'sent',
      // kể cả khi trước đó ghi 'failed'/'sending' vì Gateway hết giờ chờ (mục 2.3).
      const markSent = !own.sendStatus || own.sendStatus === 'sending' || own.sendStatus === 'failed';
      if (!own.externalId || markSent) {
        await db.message.update({
          where: { id: own.id },
          data: {
            ...(own.externalId ? {} : { externalId: input.externalMessageId }),
            ...(markSent ? { sendStatus: 'sent', sendError: null } : {}),
          },
        }).catch((err) => { if (!isUniqueViolation(err)) throw err; });
        if (markSent) {
          deps.emit?.(account.orgId, 'chat:message-status', { conversationId: own.conversationId, messageId: own.id, sendStatus: 'sent', sendError: null });
        }
      }
      return { status: 'matched_outbound', messageId: own.id, conversationId: own.conversationId };
    }
    logger.warn(`[channels.ingest] tin gửi ra có outboundKey nhưng không thấy tin CRM tương ứng — nhập như tin gõ ở Chatwoot`);
  }

  // 2. Hội thoại.
  const sentAt = new Date(input.sentAt);
  const where = { channelAccountId_externalThreadId: { channelAccountId: account.id, externalThreadId: input.externalThreadId } };
  let conv = await db.conversation.findUnique({ where, select: { id: true, contactId: true, lastMessageAt: true } });
  const inboundDirect = input.direction === 'inbound' && input.threadType === 'direct';
  if (!conv) {
    const contactId = inboundDirect ? await resolveContact(db, account.orgId, input) : null;
    try {
      conv = await db.conversation.create({
        data: {
          orgId: account.orgId,
          channelAccountId: account.id,
          channelType: input.channelType,
          threadType: input.threadType === 'group' ? 'group' : 'user',
          externalThreadId: input.externalThreadId,
          contactId,
          isReplied: true,
        },
        select: { id: true, contactId: true, lastMessageAt: true },
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      conv = await db.conversation.findUnique({ where, select: { id: true, contactId: true, lastMessageAt: true } });
      if (!conv) throw err;
    }
  } else if (!conv.contactId && inboundDirect) {
    const contactId = await resolveContact(db, account.orgId, input);
    await db.conversation.update({ where: { id: conv.id }, data: { contactId } });
    conv = { ...conv, contactId };
  }

  // 3. Tin — khoá (conversationId, externalId) chống trùng khi Gateway gửi lại.
  const inbound = input.direction === 'inbound';
  // Tin đã có (Gateway gửi lại) thì khỏi chép tệp lần nữa.
  const exists = input.attachments.length
    ? await db.message.findFirst({ where: { conversationId: conv.id, externalId: input.externalMessageId }, select: { id: true } })
    : null;
  if (exists) return { status: 'duplicate', messageId: exists.id, conversationId: conv.id, ...(conv.contactId ? { contactId: conv.contactId } : {}) };
  const attachments = input.attachments.length ? await Promise.all(input.attachments.map((a) => (deps.mirror ?? mirrorAttachment)(a))) : [];
  const stored = { ...input, attachments };
  let message;
  try {
    message = await db.message.create({
      data: {
        conversationId: conv.id,
        senderType: inbound ? 'contact' : 'self',
        senderUid: input.sender.externalId || null,
        senderName: input.sender.displayName ?? null,
        content: crmContent(stored),
        contentType: crmContentType(input.contentType),
        attachments: attachments as unknown as Prisma.InputJsonValue,
        sentAt,
        sentVia: sentVia(input.origin),
        externalId: input.externalMessageId,
        channelType: input.channelType,
        origin: input.origin,
        raw: (input.raw ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        ...(inbound ? {} : { sendStatus: 'sent' }),
      },
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const dup = await db.message.findFirst({ where: { conversationId: conv.id, externalId: input.externalMessageId }, select: { id: true } });
    return { status: 'duplicate', messageId: dup?.id, conversationId: conv.id, ...(conv.contactId ? { contactId: conv.contactId } : {}) };
  }

  // 4. Cập nhật hội thoại (tin cũ đồng bộ bù không làm hội thoại nhảy lên / không tính chưa đọc).
  const newer = !conv.lastMessageAt || sentAt > conv.lastMessageAt;
  if (!input.historical || newer) {
    await db.conversation.update({
      where: { id: conv.id },
      data: {
        ...(newer ? { lastMessageAt: sentAt } : {}),
        // Nhân viên trả lời ngay trong Chatwoot cũng tính là đã đọc + đã trả lời.
        ...(input.historical ? {} : inbound ? { unreadCount: { increment: 1 }, isReplied: false } : { isReplied: true, unreadCount: 0 }),
      },
    });
  }

  deps.emit?.(account.orgId, 'chat:message', {
    accountId: null,
    channelAccountId: account.id,
    channelType: input.channelType,
    conversationId: conv.id,
    message,
  });
  return { status: 'created', messageId: message.id, conversationId: conv.id, ...(conv.contactId ? { contactId: conv.contactId } : {}), orgId: account.orgId, channelAccountId: account.id };
}

// ── Trạng thái gửi (message_updated từ Chatwoot) ─────────────────────────────

/** Trạng thái chỉ tiến (sent → delivered → read); failed ghi đè kèm lý do. Không thấy tin → 404 (thử lại sau). */
export async function updateMessageStatus(input: StatusInput, deps: IngestDeps = {}): Promise<{ status: 'updated' | 'unchanged'; messageId: string }> {
  const db = deps.db ?? prisma;
  const msg = await db.message.findFirst({
    where: { externalId: input.externalMessageId, conversation: { channelAccount: { externalAccountId: input.externalAccountId } } },
    select: { id: true, conversationId: true, sendStatus: true, conversation: { select: { orgId: true } } },
  });
  if (!msg) throw new IngestError(404, 'Chưa thấy tin để cập nhật trạng thái');
  const failed = input.status === 'failed';
  const forward = (STATUS_RANK[input.status] ?? -1) > (STATUS_RANK[msg.sendStatus ?? 'sending'] ?? -1);
  if (!failed && (!forward || msg.sendStatus === 'failed')) return { status: 'unchanged', messageId: msg.id };
  const now = new Date();
  await db.message.update({
    where: { id: msg.id },
    data: {
      sendStatus: input.status,
      sendError: failed ? (input.error ?? 'Nền tảng báo gửi thất bại').slice(0, 1000) : null,
      ...(input.status === 'delivered' || input.status === 'read' ? { deliveredAt: now } : {}),
      ...(input.status === 'read' ? { seenAt: now } : {}),
    },
  });
  deps.emit?.(msg.conversation.orgId, 'chat:message-status', {
    conversationId: msg.conversationId, messageId: msg.id, sendStatus: input.status, ...(failed ? { sendError: input.error ?? null } : {}),
  });
  return { status: 'updated', messageId: msg.id };
}
