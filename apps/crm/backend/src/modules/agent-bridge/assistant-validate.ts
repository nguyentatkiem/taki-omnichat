/**
 * assistant-validate.ts — TAKI OmniChat GĐ3 bước 11: phần THUẦN của Trợ lý AI (ADR 0013) — kiểm tay yêu cầu của nhân
 * viên và kết quả bộ AI trả trong job `agent-assist`, theo hợp đồng `@opc/channel-sdk/agent`. Không I/O: test hợp đồng ở
 * channel-sdk chạy được (crm-agent-contract.test.ts).
 */
/** Yêu cầu của nhân viên sai → route trả 400. */
export class AssistRequestError extends Error {}

export const ASSIST_TASKS = ['summary', 'next_step', 'translate', 'draft_order', 'draft_appointment'] as const;
export type AssistTask = (typeof ASSIST_TASKS)[number];
export const ASSIST_LANGS = ['vi', 'en', 'zh', 'ko', 'ja', 'th'] as const;
export const ASSIST_FAIL_REASONS = ['budget', 'no_key', 'refusal', 'error', 'bad_output', 'not_found', 'empty'] as const;
export const APPOINTMENT_TYPES = ['call', 'meeting', 'message', 'follow_up'] as const;
/** Bộ AI tự huỷ sau 60 giây (AGENT_ASSIST_TIMEOUT_MS); ZL CRM chờ thêm chút cho đường bus. */
export const ASSIST_WAIT_MS = 75_000;
/** Tên hàng đợi trên bus = QUEUES.agentAssist của @opc/channel-sdk (test hợp đồng so). */
export const ASSIST_QUEUE = 'agent-assist';
export const ASSIST_AGENT = 'assistant';
export const ASSIST_STATUS = 'assist';

export interface AssistJob {
  orgId: string;
  conversationId: string;
  task: AssistTask;
  targetLang?: (typeof ASSIST_LANGS)[number];
  text?: string;
  requestedBy: string;
}
export interface AssistOrder { items: { name: string; quantity: number; unitPriceVnd: number | null }[]; note: string }
export interface AssistAppointment { date: string | null; time: string | null; type: (typeof APPOINTMENT_TYPES)[number]; title: string; note: string }
interface AssistCost { model: string | null; inputTokens: number; outputTokens: number; costUsd: number; latencyMs: number }
export type AssistResult =
  | ({ ok: true; task: AssistTask; text: string; reply: string | null; order: AssistOrder | null; appointment: AssistAppointment | null } & AssistCost)
  | ({ ok: false; task: AssistTask; reason: (typeof ASSIST_FAIL_REASONS)[number]; message: string } & AssistCost);

export const YMD = /^\d{4}-\d{2}-\d{2}$/;
export const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isStr = (v: unknown): v is string => typeof v === 'string';
const isInt = (v: unknown): v is number => Number.isInteger(v);
const nonNegInt = (v: unknown): v is number => isInt(v) && v >= 0;

/** Body nhân viên gửi → job (thiếu orgId / người bấm, route thêm). Sai → AssistRequestError (route trả 400). Thuần. */
export function validateAssistRequest(body: unknown): Pick<AssistJob, 'task' | 'targetLang' | 'text'> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!ASSIST_TASKS.includes(b.task as AssistTask)) throw new AssistRequestError(`task phải là một trong: ${ASSIST_TASKS.join(', ')}`);
  const out: Pick<AssistJob, 'task' | 'targetLang' | 'text'> = { task: b.task as AssistTask };
  if (b.targetLang !== undefined && b.targetLang !== null && b.targetLang !== '') {
    if (!ASSIST_LANGS.includes(b.targetLang as (typeof ASSIST_LANGS)[number])) throw new AssistRequestError('Ngôn ngữ dịch không hỗ trợ');
    out.targetLang = b.targetLang as (typeof ASSIST_LANGS)[number];
  }
  if (b.text !== undefined && b.text !== null) {
    if (!isStr(b.text)) throw new AssistRequestError('text phải là chữ');
    const t = b.text.trim();
    if (t.length > 4000) throw new AssistRequestError('Đoạn cần dịch tối đa 4.000 ký tự');
    if (t) out.text = t;
  }
  if (out.task !== 'translate') { delete out.text; delete out.targetLang; }
  return out;
}

function costOf(r: Record<string, unknown>): AssistCost | null {
  if (!(r.model === null || isStr(r.model))) return null;
  if (!nonNegInt(r.inputTokens) || !nonNegInt(r.outputTokens) || !nonNegInt(r.latencyMs)) return null;
  if (typeof r.costUsd !== 'number' || !Number.isFinite(r.costUsd) || r.costUsd < 0) return null;
  return { model: r.model as string | null, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd, latencyMs: r.latencyMs };
}

export function orderOf(v: unknown): AssistOrder | null | undefined {
  if (v === null) return null;
  const o = v as { items?: unknown; note?: unknown } | undefined;
  if (!o || !Array.isArray(o.items) || o.items.length > 20 || !isStr(o.note) || o.note.length > 1000) return undefined;
  const items: AssistOrder['items'] = [];
  for (const it of o.items) {
    const x = it as Record<string, unknown>;
    if (!isStr(x.name) || !x.name.trim() || x.name.trim().length > 200) return undefined;
    if (!isInt(x.quantity) || x.quantity < 1 || x.quantity > 100) return undefined;
    if (!(x.unitPriceVnd === null || (nonNegInt(x.unitPriceVnd) && x.unitPriceVnd <= 10_000_000_000))) return undefined;
    items.push({ name: x.name.trim(), quantity: x.quantity, unitPriceVnd: x.unitPriceVnd as number | null });
  }
  return { items, note: o.note };
}

function appointmentOf(v: unknown): AssistAppointment | null | undefined {
  if (v === null) return null;
  const a = v as Record<string, unknown> | undefined;
  if (!a) return undefined;
  if (!(a.date === null || (isStr(a.date) && YMD.test(a.date)))) return undefined;
  if (!(a.time === null || (isStr(a.time) && HHMM.test(a.time)))) return undefined;
  if (!APPOINTMENT_TYPES.includes(a.type as AssistAppointment['type'])) return undefined;
  if (!isStr(a.title) || a.title.trim().length > 200 || !isStr(a.note) || a.note.length > 1000) return undefined;
  return { date: a.date as string | null, time: a.time as string | null, type: a.type as AssistAppointment['type'], title: a.title.trim(), note: a.note };
}

/** Kết quả bộ AI trả trong job → kết quả đã kiểm (null = sai hợp đồng). Thuần. */
export function validateAssistResult(v: unknown): AssistResult | null {
  const r = v as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || !ASSIST_TASKS.includes(r.task as AssistTask)) return null;
  const cost = costOf(r);
  if (!cost) return null;
  const task = r.task as AssistTask;
  if (r.ok === false) {
    if (!(ASSIST_FAIL_REASONS as readonly unknown[]).includes(r.reason)) return null;
    if (!isStr(r.message) || r.message.length > 300) return null;
    return { ok: false, task, reason: r.reason as (typeof ASSIST_FAIL_REASONS)[number], message: r.message, ...cost };
  }
  if (r.ok !== true || !isStr(r.text) || r.text.length > 4000) return null;
  if (!(r.reply === null || (isStr(r.reply) && r.reply.length <= 2000))) return null;
  const order = orderOf(r.order);
  const appointment = appointmentOf(r.appointment);
  if (order === undefined || appointment === undefined) return null;
  return { ok: true, task, text: r.text, reply: r.reply as string | null, order, appointment, ...cost };
}
