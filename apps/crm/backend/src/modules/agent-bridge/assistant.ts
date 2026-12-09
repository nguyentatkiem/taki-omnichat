/**
 * assistant.ts — TAKI OmniChat GĐ3 bước 11: cột "Trợ lý AI" bên phải màn chat (ADR 0013).
 *
 *   Tóm tắt · Gợi ý bước tiếp · Dịch · Tạo đơn nháp · Đặt lịch nháp → xếp job `agent-assist` lên bus, CHỜ bộ AI trả
 *   (ZL CRM không gọi model). Kết quả chỉ nhân viên thấy. Tiền ghi vào agent_runs (agent 'assistant', status 'assist')
 *   để trần chi tiêu ngày tính cả việc này; lượt trợ lý không bao giờ hiện như lượt trả lời khách.
 *   Đơn / lịch: nhân viên sửa bản nháp rồi tự bấm lưu → đi đúng đường kiểm của công cụ bước 9 (runAgentAction):
 *   đơn thành "đơn nháp chờ xác nhận", lịch được kiểm giờ tương lai, ≤ 90 ngày, không trùng.
 *   Chuyển cho người: nhân viên chọn người nhận → Handoff lý do 'manual' (đường bước 7).
 *
 * ZL CRM không dùng zod: kiểm tay theo hợp đồng `@opc/channel-sdk/agent` (agentAssistJobSchema / agentAssistResultSchema),
 * test hợp đồng ở channel-sdk so hai bên.
 */
import { randomUUID } from 'node:crypto';
import { prisma } from '../../shared/database/prisma-client.js';
import { logActivity } from '../activity/activity-logger.js';
import { AgentBridgeError } from './agent-bridge.js';
import { HANDOFF_REASON_VI, createHandoff, type StaffUser } from './agent-handoff.js';
import { runAgentAction } from './agent-tools.js';
import { conversationScope } from './conversation-ai.js';
import {
  APPOINTMENT_TYPES, ASSIST_AGENT, ASSIST_QUEUE, ASSIST_STATUS, ASSIST_WAIT_MS, AssistRequestError, YMD, HHMM, isStr, orderOf, validateAssistRequest, validateAssistResult,
  type AssistAppointment, type AssistJob, type AssistTask,
} from './assistant-validate.js';

export * from './assistant-validate.js';

type Db = typeof prisma;
type Emit = (orgId: string, event: string, payload: unknown) => void;

/** Hàng đợi `agent-assist`: xếp job + chờ kết quả. Thay được trong test. */
export interface AssistBus {
  /** Số worker bộ AI đang nghe hàng đợi (0 = bộ AI đang tắt → báo ngay, không chờ). */
  workers(): Promise<number>;
  /** name: 'assist' (việc trợ lý, mặc định) | 'dna' (Lô 11: AI soạn DNA) — bộ AI chia việc theo tên job. */
  run(job: AssistJob | Record<string, unknown>, waitMs: number, name?: 'assist' | 'dna'): Promise<unknown>;
}

export class AssistBusTimeout extends Error {}

let busSingleton: AssistBus | null | undefined;
/** Bus thật (BullMQ trên CHANNEL_BUS_REDIS_URL). Không đặt URL → null (bộ AI chưa nối). */
export async function defaultAssistBus(): Promise<AssistBus | null> {
  if (busSingleton !== undefined) return busSingleton;
  const url = process.env.CHANNEL_BUS_REDIS_URL;
  if (!url) { busSingleton = null; return null; }
  const [{ Queue, QueueEvents }, { Redis: IORedis }] = await Promise.all([import('bullmq'), import('ioredis')]);
  const conn = () => new IORedis(url, { maxRetriesPerRequest: null, lazyConnect: false });
  const queue = new Queue(ASSIST_QUEUE, { connection: conn() });
  const events = new QueueEvents(ASSIST_QUEUE, { connection: conn() });
  busSingleton = {
    async workers() { return (await queue.getWorkers()).length; },
    async run(job, waitMs, name = 'assist') {
      const j = await queue.add(name, job, { jobId: `a_${randomUUID()}`, attempts: 1, removeOnComplete: { age: 3_600 }, removeOnFail: { age: 86_400 } });
      try {
        return await j.waitUntilFinished(events, waitMs);
      } catch (err) {
        if (/timed out/i.test((err as Error).message)) {
          await j.remove().catch(() => {});
          throw new AssistBusTimeout('Bộ AI không trả lời kịp');
        }
        throw err;
      }
    },
  };
  return busSingleton;
}

/** Giới hạn mỗi nhân viên: 20 việc / 5 phút (bấm liên tục tốn tiền). Bộ nhớ trong process — đủ cho một máy. */
const RATE_MAX = 20;
const RATE_WINDOW_MS = 5 * 60_000;
const recent = new Map<string, number[]>();
export function takeAssistSlot(userId: string, now: number): boolean {
  const list = (recent.get(userId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX) { recent.set(userId, list); return false; }
  list.push(now);
  recent.set(userId, list);
  return true;
}
export function resetAssistSlots() { recent.clear(); }

export interface AssistDeps {
  db?: Db;
  now?: () => Date;
  bus?: AssistBus | null;
  waitMs?: number;
}

async function scopedConversation(db: Db, id: string, user: StaffUser) {
  const scope = await conversationScope(user);
  const conv = await db.conversation.findFirst({ where: { AND: [scope, { id }] }, select: { id: true, orgId: true, contactId: true, threadType: true } });
  if (!conv) throw new AgentBridgeError(404, 'Không tìm thấy hội thoại');
  return conv;
}

/** Nhân viên bấm một việc của Trợ lý AI. Trả kết quả + id lượt (để lưu đơn / lịch nháp). */
export async function requestAssist(conversationId: string, body: unknown, user: StaffUser, deps: AssistDeps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? (() => new Date());
  let req: ReturnType<typeof validateAssistRequest>;
  try {
    req = validateAssistRequest(body);
  } catch (err) {
    if (err instanceof AssistRequestError) throw new AgentBridgeError(400, err.message);
    throw err;
  }
  const conv = await scopedConversation(db, conversationId, user);
  const settings = await db.agentSettings.findUnique({ where: { orgId: user.orgId }, select: { enabled: true } });
  if (!settings?.enabled) throw new AgentBridgeError(409, 'Trợ lý AI chưa bật (Cài đặt → Cài đặt AI)');
  const bus = deps.bus !== undefined ? deps.bus : await defaultAssistBus();
  if (!bus) throw new AgentBridgeError(503, 'Bộ AI chưa được nối (chưa cấu hình bus)');
  if ((await bus.workers().catch(() => 0)) === 0) throw new AgentBridgeError(503, 'Bộ AI đang tắt — thử lại sau');
  if (!takeAssistSlot(user.id, now().getTime())) throw new AgentBridgeError(429, 'Bấm hơi nhiều — đợi vài phút rồi thử lại');

  const job: AssistJob = { orgId: conv.orgId, conversationId: conv.id, ...req, requestedBy: user.id };
  let raw: unknown;
  try {
    raw = await bus.run(job, deps.waitMs ?? ASSIST_WAIT_MS);
  } catch (err) {
    if (err instanceof AssistBusTimeout) throw new AgentBridgeError(504, 'Bộ AI không trả lời kịp — thử lại sau');
    throw new AgentBridgeError(502, 'Bộ AI gặp lỗi khi làm việc này — thử lại sau');
  }
  const result = validateAssistResult(raw);
  if (!result) throw new AgentBridgeError(502, 'Bộ AI trả kết quả sai định dạng');

  // Ghi tiền (cả khi lỗi mà đã tốn tiền) — trần chi tiêu ngày đọc agent_runs.
  let runId: string | null = null;
  if (result.ok || result.costUsd > 0) {
    const run = await db.agentRun.create({
      data: {
        orgId: conv.orgId, conversationId: conv.id, agent: ASSIST_AGENT, intent: req.task, status: ASSIST_STATUS,
        model: result.model, promptTokens: result.inputTokens, completionTokens: result.outputTokens,
        costUsd: result.costUsd, latencyMs: result.latencyMs,
        draftText: result.ok ? (result.reply ?? result.text).slice(0, 4000) : null,
        reviewedBy: user.id, reviewedAt: now(), shadow: false,
      },
      select: { id: true },
    });
    runId = run.id;
  }
  logActivity({
    orgId: conv.orgId, userId: user.id, action: 'ai_assist_use', entityType: 'conversation', entityId: conv.id,
    details: { task: req.task, ok: result.ok, runId, costUsd: result.costUsd },
  });
  return { runId, ...result };
}

async function assistRun(db: Db, runId: unknown, conversationId: string, task: AssistTask) {
  if (!isStr(runId) || !/^[0-9a-f-]{36}$/i.test(runId)) throw new AgentBridgeError(400, 'Thiếu id lượt Trợ lý AI');
  const run = await db.agentRun.findUnique({ where: { id: runId }, select: { conversationId: true, agent: true, intent: true } });
  if (!run || run.conversationId !== conversationId || run.agent !== ASSIST_AGENT || run.intent !== task) {
    throw new AgentBridgeError(422, 'Lượt Trợ lý AI không khớp hội thoại này');
  }
  return runId;
}

/** Nhân viên lưu đơn nháp (đã sửa) → "đơn nháp chờ xác nhận" (agent_actions proposed, như bước 9). */
export async function saveOrderDraft(conversationId: string, body: unknown, user: StaffUser, deps: { db?: Db; emit?: Emit; now?: () => Date } = {}) {
  const db = deps.db ?? prisma;
  const b = (body ?? {}) as Record<string, unknown>;
  const conv = await scopedConversation(db, conversationId, user);
  const runId = await assistRun(db, b.runId, conv.id, 'draft_order');
  const order = orderOf({ items: b.items, note: isStr(b.note) ? b.note : '' });
  if (!order || !order.items.length) throw new AgentBridgeError(400, 'Đơn cần ít nhất một dòng (tên, số lượng 1–100, giá ≥ 0)');
  const input = {
    items: order.items.map((i) => ({ name: i.name, quantity: i.quantity, ...(i.unitPriceVnd !== null ? { unitPriceVnd: i.unitPriceVnd } : {}) })),
    ...(order.note.trim() ? { note: order.note.trim() } : {}),
  };
  const r = await runAgentAction({ conversationId: conv.id, agentRunId: runId, dryRun: false, shadow: false, tool: 'draft_order', input }, { emit: deps.emit, now: deps.now?.() }, db);
  logActivity({ orgId: conv.orgId, userId: user.id, action: 'ai_assist_order_draft', entityType: 'conversation', entityId: conv.id, details: { actionId: r.actionId, runId } });
  return r;
}

/** Nhân viên đặt lịch từ lịch nháp (đã sửa) — kiểm như công cụ bước 9 (tương lai, ≤ 90 ngày, không trùng giờ). */
export async function saveAppointmentDraft(conversationId: string, body: unknown, user: StaffUser, deps: { db?: Db; emit?: Emit; now?: () => Date } = {}) {
  const db = deps.db ?? prisma;
  const b = (body ?? {}) as Record<string, unknown>;
  const conv = await scopedConversation(db, conversationId, user);
  const runId = await assistRun(db, b.runId, conv.id, 'draft_appointment');
  if (!isStr(b.date) || !YMD.test(b.date)) throw new AgentBridgeError(400, 'Chọn ngày hẹn');
  if (b.time !== undefined && b.time !== null && b.time !== '' && !(isStr(b.time) && HHMM.test(b.time))) throw new AgentBridgeError(400, 'Giờ hẹn dạng HH:MM');
  if (!APPOINTMENT_TYPES.includes(b.type as AssistAppointment['type'])) throw new AgentBridgeError(400, 'Loại lịch hẹn không hợp lệ');
  const title = isStr(b.title) ? b.title.trim() : '';
  if (!title || title.length > 200) throw new AgentBridgeError(400, 'Tiêu đề lịch hẹn 1–200 ký tự');
  const note = isStr(b.note) ? b.note.trim().slice(0, 1000) : '';
  const input = { date: b.date, type: b.type as AssistAppointment['type'], title, ...(isStr(b.time) && b.time ? { time: b.time } : {}), ...(note ? { note } : {}) };
  const r = await runAgentAction({ conversationId: conv.id, agentRunId: runId, dryRun: false, shadow: false, tool: 'create_appointment', input }, { emit: deps.emit, now: deps.now?.() }, db);
  logActivity({ orgId: conv.orgId, userId: user.id, action: 'ai_assist_appointment', entityType: 'conversation', entityId: conv.id, details: { actionId: r.actionId, runId } });
  return r;
}

/** Người nhận được: còn hoạt động, cùng tổ chức, và XEM ĐƯỢC hội thoại này (member phải có quyền nick / kênh). */
export async function handoffCandidates(conversationId: string, user: StaffUser, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  await scopedConversation(db, conversationId, user);
  const users = await db.user.findMany({
    where: { orgId: user.orgId, isActive: true },
    select: { id: true, fullName: true, role: true },
    orderBy: { fullName: 'asc' },
    take: 200,
  });
  const out: { id: string; name: string; role: string; me: boolean }[] = [];
  for (const u of users) {
    const sees = u.role !== 'member' || !!(await db.conversation.findFirst({ where: { AND: [await conversationScope({ id: u.id, orgId: user.orgId, role: u.role }), { id: conversationId }] }, select: { id: true } }));
    if (sees) out.push({ id: u.id, name: u.fullName, role: u.role, me: u.id === user.id });
  }
  return out;
}

/** "Chuyển cho người": Handoff lý do 'manual' giao đúng người được chọn. Đang có chuyển người mở → giao lại người đó. */
export async function staffHandoff(conversationId: string, body: unknown, user: StaffUser, deps: { db?: Db; emit?: Emit; now?: () => Date } = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? (() => new Date());
  const b = (body ?? {}) as Record<string, unknown>;
  const conv = await scopedConversation(db, conversationId, user);
  if (!isStr(b.toUserId)) throw new AgentBridgeError(400, 'Chọn người nhận');
  const note = isStr(b.note) ? b.note.trim().slice(0, 1000) : '';
  const allowed = await handoffCandidates(conv.id, user, { db });
  const to = allowed.find((u) => u.id === b.toUserId);
  if (!to) throw new AgentBridgeError(422, 'Người này không xem được hội thoại (chưa được cấp nick / kênh)');
  const me = await db.user.findUnique({ where: { id: user.id }, select: { fullName: true } });
  const summary = `${me?.fullName ?? 'Nhân viên'} chuyển cho ${to.name}${note ? `: ${note}` : ''}`.slice(0, 1000);

  const r = await createHandoff({ conversationId: conv.id, reason: 'manual', fromAgent: `staff:${user.id}`, summary }, { db, emit: deps.emit, now, toUserId: to.id });
  if (r.status === 'already_open') {
    await db.handoff.update({ where: { id: r.handoffId }, data: { toUserId: to.id, acceptedAt: null, summary } });
    deps.emit?.(conv.orgId, 'handoff:updated', { handoffId: r.handoffId, conversationId: conv.id, toUserId: to.id, reason: 'manual', reasonText: HANDOFF_REASON_VI.manual });
  }
  logActivity({ orgId: conv.orgId, userId: user.id, action: 'ai_handoff_manual', entityType: 'conversation', entityId: conv.id, details: { handoffId: r.handoffId, toUserId: to.id, reassigned: r.status === 'already_open' } });
  return { handoffId: r.handoffId, status: r.status === 'already_open' ? 'reassigned' : 'created', toUserId: to.id, toUserName: to.name };
}
