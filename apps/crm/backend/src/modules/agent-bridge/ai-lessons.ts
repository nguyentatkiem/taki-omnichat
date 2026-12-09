/**
 * ai-lessons.ts — Lô 7 (09/12/2026): sổ bài học của AI, CÓ DUYỆT (Sếp chốt 09/12: "Có duyệt").
 *
 * Vòng: nhân viên sửa / bỏ / báo sai nháp AI (Lô 6, bảng ai_feedback) → ở đây rút thành ĐỀ XUẤT → chủ hoặc quản trị
 * duyệt (được sửa chữ trước khi duyệt) → chỉ bài ĐÃ DUYỆT vào ngữ cảnh não AI (policy.lessons).
 *
 * Hai loại:
 *  - example (câu mẫu vàng): câu khách hỏi → câu nhân viên đã sửa lại. Rút từ nháp bị SỬA đáng kể (không phải sửa chính tả).
 *  - rule (điều cần nhớ): một câu ngắn. Rút từ GHI CHÚ nhân viên viết khi bỏ nháp / báo sai; hoặc chủ tự viết.
 *    Bỏ nháp mà không ghi chú → không tự bịa thành bài học (không có chữ nào của người để học).
 *
 * An toàn:
 *  - chữ được ẩn danh trước khi lưu (tên khách, tên nhân viên, SĐT, email, dãy số, địa chỉ, link lạ); còn sót → bỏ đề xuất;
 *  - bài học KHÔNG phải nguồn sự thật: não AI vẫn chỉ lấy giá, số, ưu đãi từ kho tri thức (lớp kiểm tra chặn như cũ);
 *  - giới hạn số bài và độ dài để không phình prompt.
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { logActivity } from '../activity/activity-logger.js';
import { anonymizeText, residualPii, type AnonNames } from './eval-export.js';

type Db = typeof prisma;

export const LESSON_LIMITS = {
  /** Số điều cần nhớ đưa vào não (mới duyệt trước). */
  rules: 20,
  ruleChars: 300,
  /** Số câu mẫu vàng đưa vào ngữ cảnh (não chọn tối đa 3 câu hợp ý định mỗi lượt). */
  examples: 30,
  questionChars: 300,
  answerChars: 600,
  /** Sửa dưới mức này (≈ chính tả, dấu câu) → không thành câu mẫu. */
  minEditRatio: 0.15,
  /** Ghi chú ngắn hơn → không đủ ý để thành bài học. */
  minNoteChars: 8,
  /** Quét phản hồi trong bấy nhiêu ngày gần nhất. */
  scanDays: 30,
} as const;

export type LessonKind = 'rule' | 'example';
export type LessonStatus = 'proposed' | 'approved' | 'rejected' | 'retired';
export type LessonSource = 'edit' | 'dismiss' | 'flag' | 'manual';

export interface LessonProposal {
  kind: LessonKind;
  source: LessonSource;
  intent: string | null;
  text: string;
  question: string | null;
  badAnswer: string | null;
  feedbackId: string;
}

export interface FeedbackForLesson {
  id: string;
  kind: string;
  note: string | null;
  editRatio: number | null;
  beforeText: string | null;
  afterText: string | null;
  /** Tin khách mà lượt AI trả lời. */
  question: string | null;
  intent: string | null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const tidy = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Ẩn danh + gọn. Còn sót SĐT / email / dãy số → null (bỏ, không lưu). */
export function safeText(raw: string | null | undefined, names: AnonNames, max: number): string | null {
  const t = tidy(raw);
  if (!t) return null;
  const a = tidy(anonymizeText(t, names));
  if (!a || residualPii(a).length) return null;
  return clip(a, max);
}

/** Hàm thuần: một phản hồi → một đề xuất bài học (hoặc null nếu không có gì đáng học). */
export function proposalFromFeedback(fb: FeedbackForLesson, names: AnonNames): LessonProposal | null {
  const L = LESSON_LIMITS;
  const question = safeText(fb.question, names, L.questionChars);
  const badAnswer = safeText(fb.beforeText, names, L.answerChars);

  if (fb.kind === 'edited' || fb.kind === 'rewritten') {
    if ((fb.editRatio ?? 0) < L.minEditRatio || !question) return null;
    const text = safeText(fb.afterText, names, L.answerChars);
    if (!text || text === badAnswer) return null;
    return { kind: 'example', source: 'edit', intent: fb.intent, text, question, badAnswer, feedbackId: fb.id };
  }
  if (fb.kind === 'dismissed' || fb.kind === 'flagged') {
    if (tidy(fb.note).length < L.minNoteChars) return null;
    const text = safeText(fb.note, names, L.ruleChars);
    if (!text) return null;
    return { kind: 'rule', source: fb.kind === 'flagged' ? 'flag' : 'dismiss', intent: fb.intent, text, question, badAnswer, feedbackId: fb.id };
  }
  return null;
}

export interface PolicyLessons {
  rules: string[];
  examples: Array<{ intent: string | null; question: string; answer: string }>;
}

/** Hàm thuần: bài đã duyệt (mới duyệt trước) → phần đưa vào ngữ cảnh não. */
export function lessonsForPolicy(
  rows: Array<{ kind: string; status: string; text: string; question: string | null; intent: string | null }>,
): PolicyLessons {
  const ok = rows.filter((r) => r.status === 'approved' && tidy(r.text));
  return {
    rules: ok.filter((r) => r.kind === 'rule').slice(0, LESSON_LIMITS.rules).map((r) => clip(tidy(r.text), LESSON_LIMITS.ruleChars)),
    examples: ok
      .filter((r) => r.kind === 'example' && tidy(r.question))
      .slice(0, LESSON_LIMITS.examples)
      .map((r) => ({ intent: r.intent, question: clip(tidy(r.question), LESSON_LIMITS.questionChars), answer: clip(tidy(r.text), LESSON_LIMITS.answerChars) })),
  };
}

/** Bài đã duyệt của tổ chức → policy.lessons. Lỗi đọc → rỗng (não chạy như chưa có bài học). */
export async function loadPolicyLessons(orgId: string, deps: { db?: Db } = {}): Promise<PolicyLessons> {
  const db = deps.db ?? prisma;
  try {
    const rows = await db.aiLesson.findMany({
      where: { orgId, status: 'approved' },
      orderBy: [{ reviewedAt: 'desc' }, { createdAt: 'desc' }],
      take: LESSON_LIMITS.rules + LESSON_LIMITS.examples + 20,
      select: { kind: true, status: true, text: true, question: true, intent: true },
    });
    return lessonsForPolicy(rows);
  } catch (err) {
    logger.warn({ err: (err as Error)?.message }, '[ai-lessons] không đọc được bài học');
    return { rules: [], examples: [] };
  }
}

/**
 * Rút đề xuất mới từ phản hồi chưa xét (trong LESSON_LIMITS.scanDays ngày). Gọi lại bao nhiêu lần cũng được:
 * mỗi phản hồi tối đa một đề xuất (feedback_id duy nhất). Trả số đề xuất mới.
 */
export async function scanProposals(orgId: string, deps: { db?: Db; now?: Date } = {}): Promise<number> {
  const db = deps.db ?? prisma;
  const since = new Date((deps.now ?? new Date()).getTime() - LESSON_LIMITS.scanDays * 86_400_000);
  const done = await db.aiLesson.findMany({ where: { orgId, feedbackId: { not: null }, createdAt: { gte: new Date(since.getTime() - 86_400_000) } }, select: { feedbackId: true } });
  const seen = new Set(done.map((d) => d.feedbackId));
  const fbs = await db.aiFeedback.findMany({
    where: { orgId, createdAt: { gte: since }, kind: { in: ['edited', 'rewritten', 'dismissed', 'flagged'] } },
    orderBy: { createdAt: 'desc' },
    take: 300,
    select: { id: true, kind: true, note: true, editRatio: true, beforeText: true, afterText: true, conversationId: true, run: { select: { intent: true, messageId: true } } },
  });
  const todo = fbs.filter((f) => !seen.has(f.id));
  if (!todo.length) return 0;

  const msgIds = [...new Set(todo.map((f) => f.run.messageId).filter((x): x is string => !!x))];
  const convIds = [...new Set(todo.map((f) => f.conversationId))];
  const [msgs, convs, staff] = await Promise.all([
    db.message.findMany({ where: { id: { in: msgIds } }, select: { id: true, content: true } }),
    db.conversation.findMany({ where: { id: { in: convIds } }, select: { id: true, contact: { select: { fullName: true, crmName: true } } } }),
    db.user.findMany({ where: { orgId }, select: { fullName: true } }),
  ]);
  const text = new Map(msgs.map((m) => [m.id, m.content]));
  const contactNames = new Map(convs.map((c) => [c.id, [c.contact?.fullName, c.contact?.crmName].filter((n): n is string => !!n)]));
  const staffNames = staff.map((u) => u.fullName).filter((n): n is string => !!n);

  const rows = todo
    .map((f) => proposalFromFeedback(
      { id: f.id, kind: f.kind, note: f.note, editRatio: f.editRatio, beforeText: f.beforeText, afterText: f.afterText, intent: f.run.intent, question: f.run.messageId ? (text.get(f.run.messageId) ?? null) : null },
      { contact: contactNames.get(f.conversationId) ?? [], staff: staffNames },
    ))
    .filter((p): p is LessonProposal => p !== null);
  if (!rows.length) return 0;
  // Cùng một chữ (nhiều nhân viên sửa giống nhau, hoặc đã duyệt / đã bỏ trước đó) → chỉ một đề xuất.
  // So cả chữ đang dùng lẫn chữ đề xuất gốc (người duyệt có thể đã sửa chữ).
  const texts = rows.map((p) => p.text);
  const existing = await db.aiLesson.findMany({
    where: { orgId, OR: [{ text: { in: texts } }, { originText: { in: texts } }] },
    select: { kind: true, text: true, originText: true },
  });
  const key = (k: string, t: string) => `${k}\u0000${t.toLocaleLowerCase('vi')}`;
  const known = new Set(existing.flatMap((e) => [key(e.kind, e.text), ...(e.originText ? [key(e.kind, e.originText)] : [])]));
  const fresh = rows.filter((p) => {
    const k = key(p.kind, p.text);
    if (known.has(k)) return false;
    known.add(k);
    return true;
  });
  if (!fresh.length) return 0;
  const r = await db.aiLesson.createMany({ data: fresh.map((p) => ({ ...p, originText: p.text, orgId, status: 'proposed' })), skipDuplicates: true });
  return r.count;
}

export class LessonError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface LessonInput { kind?: unknown; text?: unknown; question?: unknown; intent?: unknown }

/** Kiểm chữ nhập tay (tạo mới hoặc sửa trước khi duyệt). Ném LessonError(400). Thuần. */
export function validateLessonInput(kind: LessonKind, input: LessonInput): { text: string; question: string | null; intent: string | null } {
  const L = LESSON_LIMITS;
  const text = tidy(typeof input.text === 'string' ? input.text : '');
  const question = tidy(typeof input.question === 'string' ? input.question : '') || null;
  const intent = tidy(typeof input.intent === 'string' ? input.intent : '') || null;
  if (text.length < 4) throw new LessonError(400, 'Nội dung bài học quá ngắn');
  const max = kind === 'rule' ? L.ruleChars : L.answerChars;
  if (text.length > max) throw new LessonError(400, `Nội dung tối đa ${max} ký tự`);
  if (kind === 'example' && !question) throw new LessonError(400, 'Câu mẫu cần có câu khách hỏi');
  if (question && question.length > L.questionChars) throw new LessonError(400, `Câu khách hỏi tối đa ${L.questionChars} ký tự`);
  for (const t of [text, question]) if (t && residualPii(t).length) throw new LessonError(400, 'Bỏ số điện thoại, email, số tài khoản ra khỏi bài học');
  return { text, question, intent };
}

const PUBLIC = {
  id: true, kind: true, status: true, source: true, intent: true, text: true, question: true, badAnswer: true,
  createdAt: true, reviewedAt: true,
} as const;

export async function listLessons(orgId: string, deps: { db?: Db; now?: Date } = {}) {
  const db = deps.db ?? prisma;
  let scanned = 0;
  try {
    scanned = await scanProposals(orgId, deps);
  } catch (err) {
    logger.warn({ err: (err as Error)?.message }, '[ai-lessons] quét đề xuất lỗi');
  }
  const [proposed, approved, approvedCount] = await Promise.all([
    db.aiLesson.findMany({ where: { orgId, status: 'proposed' }, orderBy: { createdAt: 'desc' }, take: 100, select: PUBLIC }),
    db.aiLesson.findMany({ where: { orgId, status: 'approved' }, orderBy: [{ reviewedAt: 'desc' }, { createdAt: 'desc' }], take: 200, select: PUBLIC }),
    db.aiLesson.groupBy({ by: ['kind'], where: { orgId, status: 'approved' }, _count: { _all: true } }),
  ]);
  const count = (k: string) => approvedCount.find((c) => c.kind === k)?._count._all ?? 0;
  return {
    scanned,
    proposed,
    approved,
    inUse: { rules: Math.min(count('rule'), LESSON_LIMITS.rules), examples: Math.min(count('example'), LESSON_LIMITS.examples) },
    limits: { rules: LESSON_LIMITS.rules, examples: LESSON_LIMITS.examples, ruleChars: LESSON_LIMITS.ruleChars, answerChars: LESSON_LIMITS.answerChars, questionChars: LESSON_LIMITS.questionChars },
  };
}

export async function createLesson(user: { id: string; orgId: string }, body: LessonInput, deps: { db?: Db; emit?: (orgId: string, ev: string, p: unknown) => void } = {}) {
  const db = deps.db ?? prisma;
  const kind: LessonKind = body.kind === 'example' ? 'example' : 'rule';
  const v = validateLessonInput(kind, body);
  const row = await db.aiLesson.create({
    data: { orgId: user.orgId, kind, source: 'manual', status: 'approved', ...v, createdById: user.id, reviewedById: user.id, reviewedAt: new Date() },
    select: PUBLIC,
  });
  logActivity({ orgId: user.orgId, userId: user.id, action: 'ai_lesson_update', entityType: 'ai_lesson', entityId: row.id, details: { op: 'create', kind } });
  deps.emit?.(user.orgId, 'agent:settings', { changed: ['lessons'] });
  return row;
}

const ACTIONS = ['approve', 'reject', 'retire'] as const;
type LessonAction = (typeof ACTIONS)[number];

/** Duyệt (được sửa chữ cùng lúc) / bỏ đề xuất / gỡ bài đang dùng. */
export async function reviewLesson(
  user: { id: string; orgId: string },
  id: string,
  body: LessonInput & { action?: unknown },
  deps: { db?: Db; emit?: (orgId: string, ev: string, p: unknown) => void } = {},
) {
  const db = deps.db ?? prisma;
  const action = body.action as LessonAction;
  if (!ACTIONS.includes(action)) throw new LessonError(400, 'Thao tác không hợp lệ');
  const cur = await db.aiLesson.findFirst({ where: { id, orgId: user.orgId }, select: { id: true, kind: true, status: true, text: true, question: true, intent: true } });
  if (!cur) throw new LessonError(404, 'Không tìm thấy bài học');
  const from: Record<LessonAction, string> = { approve: 'proposed', reject: 'proposed', retire: 'approved' };
  if (cur.status !== from[action]) throw new LessonError(409, 'Bài học đã được người khác xử lý');

  let data: Record<string, unknown> = { reviewedById: user.id, reviewedAt: new Date() };
  if (action === 'approve') {
    const v = validateLessonInput(cur.kind as LessonKind, {
      text: body.text ?? cur.text, question: body.question ?? cur.question, intent: body.intent ?? cur.intent,
    });
    data = { ...data, ...v, status: 'approved' };
  } else {
    data.status = action === 'reject' ? 'rejected' : 'retired';
  }
  // Cập nhật có điều kiện: hai người bấm cùng lúc → chỉ một người thắng.
  const r = await db.aiLesson.updateMany({ where: { id: cur.id, status: cur.status }, data });
  if (r.count === 0) throw new LessonError(409, 'Bài học đã được người khác xử lý');
  logActivity({ orgId: user.orgId, userId: user.id, action: 'ai_lesson_update', entityType: 'ai_lesson', entityId: cur.id, details: { op: action, kind: cur.kind } });
  if (action !== 'reject') deps.emit?.(user.orgId, 'agent:settings', { changed: ['lessons'] });
  return db.aiLesson.findUnique({ where: { id: cur.id }, select: PUBLIC });
}
