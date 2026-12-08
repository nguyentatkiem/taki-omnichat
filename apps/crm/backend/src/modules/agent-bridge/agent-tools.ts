/**
 * agent-tools.ts — TAKI OmniChat GĐ3 bước 9: công cụ cho bộ AI (ADR 0011).
 *
 * Mọi công cụ chạy trên ĐÚNG khách của hội thoại (conversation.contactId) — model không chọn được khách khác.
 *   Đọc : hồ sơ khách (SĐT / email chỉ dạng che), SĐT để tra đơn (không đưa model).
 *   Ghi : set_status (chỉ tới trạng thái SAU, chưa kết thúc) · add_tags (chỉ tag có sẵn, chỉ thêm) ·
 *         create_appointment (trong 90 ngày tới) · draft_order (CHỈ đề xuất — người bấm xác nhận).
 * Mỗi công cụ ghi tối đa một lần mỗi lượt (unique agent_run_id × tool) → bộ AI chạy lại lượt không ghi hai lần.
 * dryRun: chỉ kiểm (khi model gọi công cụ); thực hiện sau khi nháp qua lớp kiểm tra. shadow: chỉ ghi nhật ký.
 * Nhật ký: agent_actions + activity_logs (người làm "Trợ lý AI") — hiện trên dòng thời gian khách.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { logActivity } from '../activity/activity-logger.js';
import { AgentBridgeError } from './agent-bridge.js';

/** Client trong giao dịch của prisma đã mở rộng (không phải Prisma.TransactionClient gốc). */
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
import { maskEmail, maskPhone, type AgentActionInput, type AgentWriteTool } from './agent-bridge-validate.js';

type Db = typeof prisma;
type Emit = (orgId: string, event: string, payload: unknown) => void;

export const AI_ACTOR = 'Trợ lý AI';
/** Lịch hẹn AI đặt: tối đa bao nhiêu ngày tới. */
export const APPOINTMENT_MAX_DAYS = 90;
const TAG_OPTIONS = 60;
const TYPE_VI: Record<string, string> = { call: 'gọi điện', meeting: 'gặp mặt', message: 'nhắn tin', follow_up: 'chăm sóc lại' };

export interface AgentProfile {
  name: string | null;
  status: string | null;
  statusOptions: string[];
  tags: string[];
  tagOptions: string[];
  assignee: string | null;
  phoneMasked: string | null;
  emailMasked: string | null;
  upcomingAppointments: Array<{ date: string; time: string | null; type: string | null; title: string | null }>;
  pendingOrderDrafts: number;
}

export interface AgentActionResult {
  actionId: string | null;
  status: 'valid' | 'done' | 'proposed' | 'shadow' | 'duplicate';
  summary: string;
}

const norm = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const vnDate = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const tagsOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []);
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

async function target(db: Db, conversationId: string) {
  const conv = await db.conversation.findUnique({ where: { id: conversationId }, select: { id: true, orgId: true, contactId: true } });
  if (!conv) throw new AgentBridgeError(404, 'Không tìm thấy hội thoại');
  if (!conv.contactId) throw new AgentBridgeError(422, 'Hội thoại chưa gắn hồ sơ khách');
  const contact = await db.contact.findFirst({
    where: { id: conv.contactId, orgId: conv.orgId },
    select: { id: true, fullName: true, crmName: true, phone: true, phone2: true, phone3: true, email: true, tags: true, statusId: true, status: true, assignedUserId: true },
  });
  if (!contact) throw new AgentBridgeError(422, 'Không tìm thấy hồ sơ khách của hội thoại');
  return { conv, contact };
}

/** Trạng thái hiện tại + các trạng thái AI được đổi sang (xếp SAU trạng thái hiện tại, chưa kết thúc). Thuần. */
export function statusChoices(
  statuses: Array<{ id: string; name: string; order: number; isTerminal: boolean }>,
  currentId: string | null,
): { current: { id: string; name: string } | null; options: Array<{ id: string; name: string }> } {
  const cur = currentId ? statuses.find((s) => s.id === currentId) ?? null : null;
  if (cur?.isTerminal) return { current: cur, options: [] };
  const options = statuses
    .filter((s) => !s.isTerminal && s.id !== cur?.id && (!cur || s.order > cur.order))
    .sort((a, b) => a.order - b.order);
  return { current: cur, options };
}

async function statusesOf(db: Db, orgId: string) {
  return db.status.findMany({ where: { orgId }, select: { id: true, name: true, order: true, isTerminal: true }, orderBy: { order: 'asc' } });
}

async function tagOptionsOf(db: Db, orgId: string): Promise<string[]> {
  const tags = await db.crmTag.findMany({
    where: { orgId, isActive: true, archivedAt: null, managedBy: null },
    select: { name: true },
    orderBy: [{ order: 'asc' }, { name: 'asc' }],
    take: TAG_OPTIONS,
  });
  return tags.map((t) => t.name);
}

export async function customerProfile(conversationId: string, now = new Date(), db: Db = prisma): Promise<AgentProfile> {
  const { conv, contact } = await target(db, conversationId);
  const [statuses, tagOptions, assignee, appts, drafts] = await Promise.all([
    statusesOf(db, conv.orgId),
    tagOptionsOf(db, conv.orgId),
    contact.assignedUserId ? db.user.findFirst({ where: { id: contact.assignedUserId, orgId: conv.orgId }, select: { fullName: true } }) : null,
    db.appointment.findMany({
      where: { contactId: contact.id, orgId: conv.orgId, status: 'scheduled', appointmentDate: { gte: now } },
      select: { appointmentDate: true, appointmentTime: true, type: true, title: true },
      orderBy: { appointmentDate: 'asc' },
      take: 3,
    }),
    db.agentAction.count({ where: { conversationId: conv.id, tool: 'draft_order', status: 'proposed' } }),
  ]);
  const { current, options } = statusChoices(statuses, contact.statusId);
  return {
    name: contact.crmName ?? contact.fullName ?? null,
    status: current?.name ?? contact.status ?? null,
    statusOptions: options.map((o) => o.name),
    tags: tagsOf(contact.tags).filter((t) => !t.startsWith('auto:')),
    tagOptions,
    assignee: assignee?.fullName ?? null,
    phoneMasked: maskPhone(contact.phone),
    emailMasked: maskEmail(contact.email),
    upcomingAppointments: appts.map((a) => ({ date: vnDate(a.appointmentDate), time: a.appointmentTime ?? null, type: a.type ?? null, title: a.title ?? null })),
    pendingOrderDrafts: drafts,
  };
}

/** SĐT của khách (SĐT chính + phụ, gộp cả hồ sơ con) — CHỈ để bộ AI tra đơn trên Pancake, không đưa vào prompt. */
export async function contactPhones(conversationId: string, db: Db = prisma): Promise<string[]> {
  const { conv, contact } = await target(db, conversationId);
  const kids = await db.contact.findMany({ where: { parentContactId: contact.id, orgId: conv.orgId }, select: { phone: true }, take: 10 });
  const all = [contact.phone, contact.phone2, contact.phone3, ...kids.map((k) => k.phone)].map((p) => (p ?? '').replace(/\D/g, '')).filter((p) => p.length >= 9);
  return [...new Set(all)].slice(0, 5);
}

/** "2026-12-12" + "15:00" (giờ VN) → Date; ngày không có thật → null. Thuần. */
export function appointmentAt(date: string, time?: string): Date | null {
  const d = new Date(`${date}T${time ?? '09:00'}:00+07:00`);
  if (Number.isNaN(d.getTime()) || vnDate(d) !== date) return null;
  return d;
}

interface Plan {
  summary: string;
  contactId: string;
  /** Thực hiện trong transaction → kết quả lưu vào agent_actions.result. Không có = chỉ đề xuất (đơn nháp). */
  apply?: (tx: Tx) => Promise<Record<string, unknown>>;
  /** Nhật ký sau khi ghi xong. */
  log?: (result: Record<string, unknown>) => void;
  result?: Record<string, unknown>;
}

/** Kiểm + lên kế hoạch một việc ghi. Lỗi dữ liệu → AgentBridgeError(422) (đưa lại cho model). */
async function plan(db: Db, input: AgentActionInput, now: Date): Promise<Plan & { orgId: string }> {
  const { conv, contact } = await target(db, input.conversationId);
  const orgId = conv.orgId;
  const base = { orgId, contactId: contact.id };
  const meta = { agentRunId: input.agentRunId, conversationId: conv.id };
  switch (input.tool) {
    case 'set_status': {
      const { current, options } = statusChoices(await statusesOf(db, orgId), contact.statusId);
      const want = options.find((o) => norm(o.name) === norm(input.input.status));
      if (!want) {
        const why = current && !options.length ? `khách đang ở trạng thái kết thúc "${current.name}"` : `chỉ được đổi sang: ${options.map((o) => o.name).join(', ') || '(không có)'}`;
        throw new AgentBridgeError(422, `Không đổi được trạng thái sang "${input.input.status}" — ${why}`);
      }
      return {
        ...base,
        summary: `Đổi trạng thái khách: ${current?.name ?? '(chưa có)'} → ${want.name}`,
        apply: async (tx) => {
          await tx.contact.update({ where: { id: contact.id }, data: { statusId: want.id } });
          return { oldStatusId: contact.statusId, oldStatus: current?.name ?? null, newStatusId: want.id, newStatus: want.name };
        },
        log: () => logActivity({
          orgId, botName: AI_ACTOR, action: 'status_change', entityType: 'contact', entityId: contact.id,
          details: { old: contact.statusId, new: want.id, oldName: current?.name ?? null, newName: want.name, ...meta },
        }),
      };
    }
    case 'add_tags': {
      const options = await tagOptionsOf(db, orgId);
      const have = tagsOf(contact.tags);
      const picked: string[] = [];
      for (const t of input.input.tags) {
        const hit = options.find((o) => norm(o) === norm(t));
        if (!hit) throw new AgentBridgeError(422, `Không có tag "${t}" (AI chỉ gắn tag có sẵn: ${options.slice(0, 30).join(', ') || '(chưa có tag nào)'})`);
        if (!have.some((h) => norm(h) === norm(hit)) && !picked.includes(hit)) picked.push(hit);
      }
      if (!picked.length) return { ...base, summary: `Khách đã có tag: ${input.input.tags.join(', ')} — không cần gắn thêm`, result: { added: [] } };
      return {
        ...base,
        summary: `Gắn tag: ${picked.join(', ')}`,
        apply: async (tx) => {
          // Đọc lại trong transaction: nhân viên có thể vừa sửa tag.
          const fresh = await tx.contact.findUnique({ where: { id: contact.id }, select: { tags: true } });
          const cur = tagsOf(fresh?.tags);
          const add = picked.filter((p) => !cur.some((h) => norm(h) === norm(p)));
          if (add.length) await tx.contact.update({ where: { id: contact.id }, data: { tags: [...cur, ...add] } });
          return { added: add };
        },
        log: (r) => {
          for (const tag of (r.added as string[]) ?? []) {
            logActivity({ orgId, botName: AI_ACTOR, action: 'tag_add_crm', entityType: 'contact', entityId: contact.id, details: { tag, level: 'contact', ...meta } });
          }
        },
      };
    }
    case 'create_appointment': {
      const { date, time, type, title, note } = input.input;
      const at = appointmentAt(date, time);
      if (!at) throw new AgentBridgeError(422, `Ngày giờ hẹn không hợp lệ: ${date} ${time ?? ''}`.trim());
      if (at.getTime() <= now.getTime()) throw new AgentBridgeError(422, 'Giờ hẹn đã qua — hỏi lại khách ngày giờ khác');
      if (at.getTime() > now.getTime() + APPOINTMENT_MAX_DAYS * 86_400_000) throw new AgentBridgeError(422, `Chỉ đặt lịch trong ${APPOINTMENT_MAX_DAYS} ngày tới`);
      const clash = await db.appointment.findFirst({ where: { orgId, contactId: contact.id, appointmentDate: at }, select: { id: true } });
      if (clash) throw new AgentBridgeError(422, 'Khách đã có lịch hẹn đúng giờ này');
      const when = `${time ? `${time} ` : ''}${date.split('-').reverse().join('/')}`;
      return {
        ...base,
        summary: `Đặt lịch ${TYPE_VI[type] ?? type} ${when}: ${title}`,
        apply: async (tx) => {
          const a = await tx.appointment.create({
            data: {
              orgId, contactId: contact.id, assignedUserId: contact.assignedUserId ?? null, appointmentDate: at,
              appointmentTime: time ?? null, type, title, notes: note ?? null, status: 'scheduled', source: 'ai',
            },
            select: { id: true },
          });
          return { appointmentId: a.id, appointmentDate: at.toISOString() };
        },
        log: (r) => logActivity({
          orgId, botName: AI_ACTOR, action: 'appointment_create', entityType: 'contact', entityId: contact.id,
          details: { appointmentId: r.appointmentId, appointmentDate: at, appointmentTime: time ?? null, type, notes: note ?? null, ...meta },
        }),
      };
    }
    case 'draft_order': {
      const { items, note } = input.input;
      const priced = items.every((i) => i.unitPriceVnd !== undefined);
      const total = priced ? items.reduce((n, i) => n + i.quantity * (i.unitPriceVnd ?? 0), 0) : null;
      const lines = items.map((i) => `${i.quantity} × ${i.name}${i.unitPriceVnd !== undefined ? ` (${vnd(i.unitPriceVnd)})` : ''}`).join('; ');
      return {
        ...base,
        summary: `Đề xuất đơn nháp: ${lines}${total !== null ? ` — tổng ${vnd(total)}` : ''}${note ? ` — ${note}` : ''}`.slice(0, 300),
        result: { totalVnd: total },
      };
    }
  }
}

/**
 * Một việc ghi của bộ AI. dryRun → chỉ kiểm. shadow → ghi nhật ký "shadow", không đổi gì. Còn lại: ghi trong một transaction
 * (dòng agent_actions + thay đổi), rồi nhật ký + socket. Cùng lượt gọi lại cùng công cụ → "duplicate" (không làm lại).
 */
export async function runAgentAction(input: AgentActionInput, deps: { emit?: Emit; now?: Date } = {}, db: Db = prisma): Promise<AgentActionResult> {
  const now = deps.now ?? new Date();
  const prior = await db.agentAction.findUnique({
    where: { agentRunId_tool: { agentRunId: input.agentRunId, tool: input.tool } },
    select: { id: true, conversationId: true, summary: true },
  });
  if (prior) {
    if (prior.conversationId !== input.conversationId) throw new AgentBridgeError(422, 'Lượt AI không thuộc hội thoại này');
    return { actionId: prior.id, status: 'duplicate', summary: prior.summary };
  }
  const p = await plan(db, input, now);
  if (input.dryRun) return { actionId: null, status: 'valid', summary: p.summary };

  const status: 'done' | 'proposed' | 'shadow' = input.shadow ? 'shadow' : input.tool === 'draft_order' ? 'proposed' : 'done';
  let row: { id: string; result: Record<string, unknown> };
  try {
    row = await db.$transaction(async (tx) => {
      const a = await tx.agentAction.create({
        data: {
          orgId: p.orgId, conversationId: input.conversationId, contactId: p.contactId, agentRunId: input.agentRunId, tool: input.tool,
          input: input.input as unknown as Prisma.InputJsonValue, status, summary: p.summary.slice(0, 500),
          result: (p.result ?? {}) as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      if (status !== 'done' || !p.apply) return { id: a.id, result: p.result ?? {} };
      const result = await p.apply(tx);
      await tx.agentAction.update({ where: { id: a.id }, data: { result: result as Prisma.InputJsonValue } });
      return { id: a.id, result };
    });
  } catch (err) {
    // Hai lần gọi chạy song song cùng lượt × công cụ: lần sau thua khoá unique → trả kết quả lần trước.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const again = await db.agentAction.findUnique({ where: { agentRunId_tool: { agentRunId: input.agentRunId, tool: input.tool } }, select: { id: true, summary: true } });
      if (again) return { actionId: again.id, status: 'duplicate', summary: again.summary };
    }
    throw err;
  }
  if (status === 'done') p.log?.(row.result);
  if (status === 'proposed') {
    logActivity({
      orgId: p.orgId, botName: AI_ACTOR, action: 'order_draft_propose', category: 'automation', entityType: 'contact', entityId: p.contactId,
      details: { actionId: row.id, summary: p.summary, agentRunId: input.agentRunId, conversationId: input.conversationId },
    });
  }
  if (status !== 'shadow') {
    deps.emit?.(p.orgId, 'agent:action', { conversationId: input.conversationId, actionId: row.id, tool: input.tool, status, summary: p.summary });
  }
  return { actionId: row.id, status, summary: p.summary };
}

// ── Nhân viên: xem việc AI đã làm, xác nhận / bỏ đơn nháp (giao diện ở bước 10–11) ──

export interface StaffUser { id: string; orgId: string; role: string }

export async function listAgentActions(user: StaffUser, q: { conversationId?: string; status?: string; limit?: number }, db: Db = prisma) {
  const take = Math.min(Math.max(1, Math.trunc(q.limit ?? 50)), 200);
  return db.agentAction.findMany({
    where: {
      orgId: user.orgId,
      status: q.status ? q.status : { not: 'shadow' },
      ...(q.conversationId ? { conversationId: q.conversationId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take,
    select: {
      id: true, conversationId: true, contactId: true, agentRunId: true, tool: true, input: true, result: true, status: true,
      summary: true, decidedBy: true, decidedAt: true, createdAt: true,
    },
  });
}

/** Xác nhận / bỏ một đơn nháp AI đề xuất. Chỉ đơn đang "proposed". Bấm lần hai → duplicate. */
export async function decideAgentAction(
  id: string, decision: 'confirm' | 'dismiss', user: StaffUser, deps: { emit?: Emit; now?: Date } = {}, db: Db = prisma,
): Promise<{ id: string; status: 'confirmed' | 'dismissed'; result: 'updated' | 'duplicate' }> {
  const a = await db.agentAction.findFirst({ where: { id, orgId: user.orgId }, select: { id: true, status: true, tool: true, contactId: true, conversationId: true, summary: true } });
  if (!a) throw new AgentBridgeError(404, 'Không tìm thấy việc AI');
  const target = decision === 'confirm' ? 'confirmed' : 'dismissed';
  if (a.status === target) return { id, status: target, result: 'duplicate' };
  if (a.status !== 'proposed') throw new AgentBridgeError(409, `Việc này đang ở trạng thái "${a.status}", không xác nhận / bỏ được`);
  const r = await db.agentAction.updateMany({
    where: { id, status: 'proposed' },
    data: { status: target, decidedBy: user.id, decidedAt: deps.now ?? new Date() },
  });
  if (r.count === 0) return { id, status: target, result: 'duplicate' };
  logActivity({
    orgId: user.orgId, userId: user.id, action: decision === 'confirm' ? 'order_draft_confirm' : 'order_draft_dismiss', category: 'automation',
    entityType: 'contact', entityId: a.contactId, details: { actionId: a.id, summary: a.summary },
  });
  deps.emit?.(user.orgId, 'agent:action', { conversationId: a.conversationId, actionId: a.id, tool: a.tool, status: target, summary: a.summary });
  return { id, status: target, result: 'updated' };
}

export type { AgentWriteTool };
