/**
 * agent-handoff.ts — TAKI OmniChat GĐ3 bước 7: chuyển hội thoại cho người. ADR 0009.
 *
 * Bộ AI gọi POST /api/internal/agent/handoff (khách đòi gặp người, bức xúc, không chắc ý, hỏi lại, đơn lớn, khiếu nại,
 * lớp kiểm tra chặn, hết ngân sách, model lỗi). Ở đây:
 *   - tạo Handoff (tóm tắt, hạn SLA = handoffSlaMinutes), giao người phụ trách khách — không có thì admin;
 *   - đặt conversations.handled_by = human → bộ AI im cho tới khi người trả lại;
 *   - phát Socket.IO handoff:new; thông báo (notification-routes) đếm việc đang chờ + quá hạn.
 * Một hội thoại chỉ có MỘT chuyển người đang mở (khoá advisory theo hội thoại). Gọi lại cùng lượt AI → duplicate.
 * Nhân viên: Nhận (accept) · Xong (resolve → trả lại AI hoặc đóng). Quá hạn chưa ai nhận → báo lên admin (handoff:overdue).
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { AgentBridgeError } from './agent-bridge.js';
import type { AgentHandoffInput, HandoffReason } from './agent-bridge-validate.js';

type Emit = (orgId: string, event: string, payload: unknown) => void;
type Db = typeof prisma;

export const DEFAULT_SLA_MINUTES = 15;
const ADMIN_ROLES = ['owner', 'admin'];

export const HANDOFF_REASON_VI: Record<HandoffReason, string> = {
  customer_request: 'Khách muốn gặp người',
  negative_sentiment: 'Khách bức xúc, cần gấp',
  low_confidence: 'AI không chắc khách muốn gì',
  repeated_question: 'Khách hỏi lại điều AI đã trả lời',
  high_value_order: 'Đơn giá trị lớn',
  complaint: 'Khiếu nại',
  guardrail: 'Câu trả lời của AI bị chặn',
  budget: 'AI hết ngân sách hôm nay',
  ai_error: 'AI gặp lỗi',
  manual: 'Chuyển tay',
};

export interface AgentHandoffResult {
  handoffId: string;
  status: 'created' | 'duplicate' | 'already_open';
  toUserId: string | null;
  slaDueAt: string;
}

/** SLA phút từ cài đặt → kẹp 1 phút – 1 ngày. Thuần. */
export function slaMinutesOf(v: number | null | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return DEFAULT_SLA_MINUTES;
  return Math.min(1440, Math.max(1, Math.round(v)));
}

/** Người nhận đầu tiên còn hoạt động trong danh sách ưu tiên. Thuần. */
export function pickAssignee(candidates: Array<string | null | undefined>, active: ReadonlySet<string>): string | null {
  for (const c of candidates) if (c && active.has(c)) return c;
  return null;
}

/**
 * Người nhận: người phụ trách khách (contacts.assigned_user_id) → người chính trong contact_access → khách cha (hồ sơ gộp)
 * → chủ nick Zalo của hội thoại → admin (owner trước, rồi admin, người tạo sớm nhất). Chỉ người còn hoạt động, cùng tổ chức.
 */
export async function resolveAssignee(
  db: Db,
  conv: { orgId: string; contactId: string | null; zaloAccount: { ownerUserId: string } | null },
): Promise<string | null> {
  const candidates: Array<string | null> = [];
  if (conv.contactId) {
    const c = await db.contact.findFirst({ where: { id: conv.contactId, orgId: conv.orgId }, select: { assignedUserId: true, parentContactId: true } });
    const ids = [conv.contactId, ...(c?.parentContactId ? [c.parentContactId] : [])];
    const [primaries, parent] = await Promise.all([
      db.contactAccess.findMany({ where: { orgId: conv.orgId, contactId: { in: ids }, role: 'primary' }, select: { contactId: true, userId: true }, orderBy: { createdAt: 'asc' } }),
      c?.parentContactId ? db.contact.findFirst({ where: { id: c.parentContactId, orgId: conv.orgId }, select: { assignedUserId: true } }) : Promise.resolve(null),
    ]);
    candidates.push(c?.assignedUserId ?? null);
    candidates.push(...primaries.filter((p) => p.contactId === conv.contactId).map((p) => p.userId));
    candidates.push(parent?.assignedUserId ?? null);
    candidates.push(...primaries.filter((p) => p.contactId !== conv.contactId).map((p) => p.userId));
  }
  candidates.push(conv.zaloAccount?.ownerUserId ?? null);
  const admins = await db.user.findMany({
    where: { orgId: conv.orgId, isActive: true, role: { in: ADMIN_ROLES } },
    select: { id: true, role: true },
    orderBy: { createdAt: 'asc' },
  });
  candidates.push(...admins.filter((a) => a.role === 'owner').map((a) => a.id), ...admins.filter((a) => a.role !== 'owner').map((a) => a.id));
  const ids = [...new Set(candidates.filter((x): x is string => Boolean(x)))];
  if (!ids.length) return null;
  const active = await db.user.findMany({ where: { id: { in: ids }, orgId: conv.orgId, isActive: true }, select: { id: true } });
  return pickAssignee(candidates, new Set(active.map((u) => u.id)));
}

const HANDOFF_SELECT = { id: true, toUserId: true, slaDueAt: true } as const;
const asResult = (h: { id: string; toUserId: string | null; slaDueAt: Date }, status: AgentHandoffResult['status']): AgentHandoffResult => ({
  handoffId: h.id, status, toUserId: h.toUserId, slaDueAt: h.slaDueAt.toISOString(),
});

/** Bộ AI chuyển hội thoại cho người (route nội bộ). */
export async function createHandoff(
  input: AgentHandoffInput,
  deps: { db?: Db; now?: () => Date; emit?: Emit; toUserId?: string } = {},
): Promise<AgentHandoffResult> {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const conv = await db.conversation.findUnique({
    where: { id: input.conversationId },
    select: { id: true, orgId: true, contactId: true, zaloAccount: { select: { ownerUserId: true } } },
  });
  if (!conv) throw new AgentBridgeError(404, 'Không tìm thấy hội thoại');
  if (input.agentRunId) {
    const run = await db.agentRun.findUnique({ where: { id: input.agentRunId }, select: { conversationId: true, shadow: true } });
    if (!run || run.conversationId !== conv.id) throw new AgentBridgeError(422, 'Lượt AI không thuộc hội thoại này');
    if (run.shadow) throw new AgentBridgeError(409, 'Lượt chạy bóng không chuyển người');
  }

  const [toUserId, settings] = await Promise.all([
    // Bước 11: nhân viên "Chuyển cho người" chọn sẵn người nhận (đã kiểm người đó xem được hội thoại).
    deps.toUserId ? Promise.resolve(deps.toUserId) : resolveAssignee(db, conv),
    db.agentSettings.findUnique({ where: { orgId: conv.orgId }, select: { handoffSlaMinutes: true } }),
  ]);
  const slaDueAt = new Date(now.getTime() + slaMinutesOf(settings?.handoffSlaMinutes) * 60_000);

  const out = await db.$transaction(async (tx) => {
    // Một chuyển người mở mỗi hội thoại: khoá theo hội thoại tới hết transaction.
    // ::text — Prisma không đọc được cột kiểu void.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`handoff:${conv.id}`}))::text AS locked`;
    if (input.agentRunId) {
      const same = await tx.handoff.findFirst({ where: { agentRunId: input.agentRunId }, select: HANDOFF_SELECT });
      if (same) return asResult(same, 'duplicate');
    }
    const open = await tx.handoff.findFirst({ where: { conversationId: conv.id, resolvedAt: null }, orderBy: { createdAt: 'desc' }, select: HANDOFF_SELECT });
    if (open) {
      await tx.conversation.update({ where: { id: conv.id }, data: { handledBy: 'human' } });
      return asResult(open, 'already_open');
    }
    const h = await tx.handoff.create({
      data: {
        orgId: conv.orgId,
        conversationId: conv.id,
        agentRunId: input.agentRunId ?? null,
        reason: input.reason,
        fromAgent: input.fromAgent,
        toUserId,
        summary: input.summary,
        slaDueAt,
        createdAt: now,
      },
      select: HANDOFF_SELECT,
    });
    await tx.conversation.update({ where: { id: conv.id }, data: { handledBy: 'human' } });
    return asResult(h, 'created');
  });

  if (out.status === 'created') {
    deps.emit?.(conv.orgId, 'handoff:new', {
      handoffId: out.handoffId, conversationId: conv.id, reason: input.reason, reasonText: HANDOFF_REASON_VI[input.reason],
      summary: input.summary, toUserId: out.toUserId, slaDueAt: out.slaDueAt,
    });
    logger.info(`[handoff] hội thoại ${conv.id} → người (${input.reason}), giao ${out.toUserId ?? 'chưa có người nhận'}, hạn ${out.slaDueAt}`);
  }
  return out;
}

// ── Nhân viên: danh sách, Nhận, Xong ──

export interface StaffUser { id: string; orgId: string; role: string }
const isAdmin = (u: StaffUser) => ADMIN_ROLES.includes(u.role);

/** Việc chờ người: admin thấy cả tổ chức, nhân viên thấy việc giao mình + việc chưa giao ai. */
export function openHandoffScope(user: StaffUser) {
  return {
    orgId: user.orgId,
    resolvedAt: null,
    ...(isAdmin(user) ? {} : { OR: [{ toUserId: user.id }, { toUserId: null }] }),
  };
}

export async function listOpenHandoffs(user: StaffUser, deps: { db?: Db; now?: () => Date } = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const rows = await db.handoff.findMany({
    where: openHandoffScope(user),
    orderBy: [{ slaDueAt: 'asc' }],
    take: 200,
    select: {
      id: true, conversationId: true, reason: true, summary: true, toUserId: true, slaDueAt: true, acceptedAt: true, createdAt: true,
      conversation: { select: { channelType: true, contact: { select: { fullName: true, crmName: true } } } },
    },
  });
  return rows.map((r) => ({
    ...r,
    reasonText: HANDOFF_REASON_VI[r.reason as HandoffReason] ?? r.reason,
    overdue: !r.acceptedAt && r.slaDueAt.getTime() < now.getTime(),
  }));
}

async function loadForStaff(db: Db, id: string, user: StaffUser) {
  const h = await db.handoff.findFirst({ where: { id, orgId: user.orgId }, select: { id: true, conversationId: true, toUserId: true, acceptedAt: true, resolvedAt: true } });
  if (!h) throw new AgentBridgeError(404, 'Không tìm thấy lượt chuyển người');
  if (!isAdmin(user) && h.toUserId && h.toUserId !== user.id) throw new AgentBridgeError(403, 'Việc này đã giao cho người khác');
  return h;
}

/** Nhận việc: ghi giờ nhận (tính SLA), người bấm thành người nhận. */
export async function acceptHandoff(id: string, user: StaffUser, deps: { db?: Db; now?: () => Date; emit?: Emit } = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const h = await loadForStaff(db, id, user);
  if (h.resolvedAt) throw new AgentBridgeError(409, 'Việc này đã xong');
  if (h.acceptedAt && h.toUserId === user.id) return { id, acceptedAt: h.acceptedAt.toISOString(), toUserId: user.id };
  const r = await db.handoff.updateMany({ where: { id, resolvedAt: null }, data: { acceptedAt: h.acceptedAt ?? now, toUserId: user.id } });
  if (r.count === 0) throw new AgentBridgeError(409, 'Việc này đã xong');
  deps.emit?.(user.orgId, 'handoff:updated', { handoffId: id, conversationId: h.conversationId, state: 'accepted', toUserId: user.id });
  return { id, acceptedAt: (h.acceptedAt ?? now).toISOString(), toUserId: user.id };
}

/**
 * Giao cho người khác (ảnh B3 "Giao cho Hùng (CSKH)"): đổi người nhận, xoá giờ nhận để người mới bấm Nhận
 * (hạn SLA giữ nguyên, không reset). Ai đang được xem việc này (loadForStaff) thì được giao. Người nhận phải
 * cùng tổ chức và còn hoạt động. Giao cho chính mình = Nhận xử lý.
 */
export async function assignHandoff(id: string, toUserId: string, user: StaffUser, deps: { db?: Db; emit?: Emit; now?: () => Date } = {}) {
  const db = deps.db ?? prisma;
  const h = await loadForStaff(db, id, user);
  if (h.resolvedAt) throw new AgentBridgeError(409, 'Việc này đã xong');
  if (toUserId === user.id) return acceptHandoff(id, user, deps);
  const [target] = await db.user.findMany({ where: { id: toUserId, orgId: user.orgId, isActive: true }, select: { id: true } });
  if (!target) throw new AgentBridgeError(400, 'Người nhận không thuộc tổ chức hoặc đã nghỉ');
  const r = await db.handoff.updateMany({ where: { id, resolvedAt: null }, data: { toUserId, acceptedAt: null } });
  if (r.count === 0) throw new AgentBridgeError(409, 'Việc này đã xong');
  deps.emit?.(user.orgId, 'handoff:updated', { handoffId: id, conversationId: h.conversationId, state: 'assigned', toUserId, byUserId: user.id });
  return { id, toUserId, acceptedAt: null };
}

/** Xong: next = 'ai' (trả lại cho AI) | 'done' (đóng hội thoại). */
export async function resolveHandoff(id: string, next: 'ai' | 'done', user: StaffUser, deps: { db?: Db; now?: () => Date; emit?: Emit } = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const h = await loadForStaff(db, id, user);
  if (h.resolvedAt) return { id, resolvedAt: h.resolvedAt.toISOString(), handledBy: null, duplicate: true };
  const [r] = await db.$transaction([
    db.handoff.updateMany({ where: { id, resolvedAt: null }, data: { resolvedAt: now, resolvedBy: user.id, acceptedAt: h.acceptedAt ?? now } }),
    db.conversation.update({ where: { id: h.conversationId }, data: { handledBy: next } }),
  ]);
  if (r.count === 0) return { id, resolvedAt: now.toISOString(), handledBy: next, duplicate: true };
  deps.emit?.(user.orgId, 'handoff:updated', { handoffId: id, conversationId: h.conversationId, state: 'resolved', handledBy: next });
  return { id, resolvedAt: now.toISOString(), handledBy: next, duplicate: false };
}

/** Đếm cho chuông thông báo: việc chờ của mình (admin: cả tổ chức) + số quá hạn chưa ai nhận. */
export async function handoffCounts(user: StaffUser, deps: { db?: Db; now?: () => Date } = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const scope = openHandoffScope(user);
  const [open, overdue] = await Promise.all([
    db.handoff.count({ where: scope }),
    db.handoff.count({ where: { ...scope, acceptedAt: null, slaDueAt: { lt: now } } }),
  ]);
  return { open, overdue };
}

/**
 * Báo lên khi quá hạn: mỗi phút tìm chuyển người vừa quá hạn (hạn nằm trong khoảng từ lần quét trước tới nay) mà chưa
 * ai nhận → phát handoff:overdue (admin xem). Khởi động lại thì bỏ sót các lượt quá hạn lúc máy tắt — chuông thông báo
 * vẫn đếm đủ (handoffCounts), không mất việc.
 */
export function startHandoffOverdueSweep(emit: Emit, opts: { intervalMs?: number; db?: Db; now?: () => Date } = {}): () => void {
  const db = opts.db ?? prisma;
  const now = opts.now ?? (() => new Date());
  let last = new Date(now().getTime() - (opts.intervalMs ?? 60_000));
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    const until = now();
    try {
      const due = await db.handoff.findMany({
        where: { resolvedAt: null, acceptedAt: null, slaDueAt: { gt: last, lte: until } },
        select: { id: true, orgId: true, conversationId: true, reason: true, toUserId: true, slaDueAt: true, summary: true },
        take: 500,
      });
      for (const h of due) {
        emit(h.orgId, 'handoff:overdue', {
          handoffId: h.id, conversationId: h.conversationId, reason: h.reason, reasonText: HANDOFF_REASON_VI[h.reason as HandoffReason] ?? h.reason,
          toUserId: h.toUserId, slaDueAt: h.slaDueAt.toISOString(), summary: h.summary,
        });
      }
      if (due.length) logger.warn(`[handoff] ${due.length} lượt chuyển người quá hạn chưa ai nhận`);
      last = until;
    } catch (err) {
      logger.error('[handoff] quét quá hạn lỗi:', err);
    } finally {
      busy = false;
    }
  };
  const t = setInterval(() => void tick(), opts.intervalMs ?? 60_000);
  t.unref?.();
  return () => clearInterval(t);
}
