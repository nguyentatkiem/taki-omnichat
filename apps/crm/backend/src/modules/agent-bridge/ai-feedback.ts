/**
 * ai-feedback.ts — Lô 6 (09/12/2026): nối dây vòng học.
 *
 * Ba chỗ trước đây bị đứt, nay đều ghi vào bảng ai_feedback:
 *   1. Nhân viên dùng nháp AI rồi gửi (có thể đã sửa) → gắn tin gửi thật với lượt AI, đo mức sửa.
 *      Làm ở phía máy chủ ngay khi tin được gửi: lượt AI "approved" (đã bấm Dùng/Gửi) của chính người đó,
 *      trong cùng hội thoại, trong 30 phút, chưa có finalText → nhận tin này. Không cần giao diện truyền id,
 *      nên chạy đúng cả khi gửi từ điện thoại hay hàng đợi mất mạng.
 *      KHÔNG đổi status (approved giữ nguyên): 'sent' nghĩa là "AI tự gửi", báo cáo đang dựa vào đó.
 *   2. Bỏ nháp có lý do (4 lựa chọn).
 *   3. "Báo AI trả lời sai" — trước chỉ ghi nhật ký hoạt động.
 * Không bao giờ làm hỏng việc gửi tin: lỗi ở đây chỉ ghi log.
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';

type Db = typeof prisma;

export const LINK_WINDOW_MS = 30 * 60 * 1000;
export const DISMISS_REASONS = ['wrong_info', 'wrong_tone', 'no_reply_needed', 'other'] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number];
export const DISMISS_REASON_VI: Record<DismissReason, string> = {
  wrong_info: 'Sai thông tin',
  wrong_tone: 'Sai giọng',
  no_reply_needed: 'Không cần trả lời',
  other: 'Khác',
};
export type SentKind = 'verbatim' | 'edited' | 'rewritten';

const MAX_CMP = 2000; // giới hạn độ dài so sánh: O(n·m) bộ nhớ một hàng, 2000² vẫn nhanh

function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Khoảng cách sửa (Levenshtein) theo ký tự, bộ nhớ O(m). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** 0 = y nguyên (bỏ qua khác biệt khoảng trắng), 1 = khác hoàn toàn. Làm tròn 3 chữ số. */
export function editRatio(before: string, after: string): number {
  const a = norm(before).slice(0, MAX_CMP);
  const b = norm(after).slice(0, MAX_CMP);
  const max = Math.max(a.length, b.length);
  if (max === 0) return 0;
  return Math.round((editDistance(a, b) / max) * 1000) / 1000;
}

export function classifyEdit(ratio: number): SentKind {
  if (ratio === 0) return 'verbatim';
  return ratio <= 0.5 ? 'edited' : 'rewritten';
}

/**
 * Gọi ngay sau khi tin của nhân viên được tạo. Trả kind nếu đã gắn được với một lượt AI, null nếu không.
 */
export async function linkSentToDraft(
  input: { orgId: string; conversationId: string; userId: string; content: string; messageId: string | null },
  deps: { db?: Db; now?: () => Date } = {},
): Promise<SentKind | null> {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  try {
    const run = await db.agentRun.findFirst({
      where: {
        orgId: input.orgId, conversationId: input.conversationId, status: 'approved', shadow: false,
        reviewedBy: input.userId, finalText: null, draftText: { not: null },
        reviewedAt: { gte: new Date(now.getTime() - LINK_WINDOW_MS) },
      },
      orderBy: { reviewedAt: 'desc' },
      select: { id: true, draftText: true },
    });
    if (!run?.draftText) return null;
    // Chỉ một tin nhận lượt này (hai tin gửi sát nhau → tin sau không ghi đè).
    const claimed = await db.agentRun.updateMany({ where: { id: run.id, finalText: null }, data: { finalText: input.content } });
    if (claimed.count === 0) return null;
    const ratio = editRatio(run.draftText, input.content);
    const kind = classifyEdit(ratio);
    // Lô 10: gửi NGUYÊN VĂN nháp AI → gắn tin với lượt AI. Não AI nhận ra đây là câu AI viết (nhân viên chỉ duyệt), không
    // tính là "nhân viên vừa trả lời tay" nên không im 30 phút (human_hold) — khách nhắn tiếp vẫn có nháp.
    if (kind === 'verbatim' && input.messageId) {
      await db.message.updateMany({ where: { id: input.messageId, agentRunId: null }, data: { agentRunId: run.id } });
    }
    await db.aiFeedback.create({
      data: {
        orgId: input.orgId, runId: run.id, conversationId: input.conversationId, kind, editRatio: ratio,
        beforeText: run.draftText, afterText: input.content, messageId: input.messageId, userId: input.userId,
      },
    });
    return kind;
  } catch (err) {
    logger.warn({ err: (err as Error)?.message }, '[ai-feedback] không gắn được tin gửi với nháp AI');
    return null;
  }
}

export function parseDismissReason(body: unknown): { reason: DismissReason | null; note: string } | { error: string } {
  const b = (body ?? {}) as { reason?: unknown; note?: unknown };
  if (b.reason !== undefined && b.reason !== null && !DISMISS_REASONS.includes(b.reason as DismissReason)) {
    return { error: 'Lý do bỏ không hợp lệ' };
  }
  if (b.note !== undefined && typeof b.note !== 'string') return { error: 'Ghi chú phải là chữ' };
  return { reason: (b.reason as DismissReason | undefined) ?? null, note: ((b.note as string | undefined) ?? '').trim().slice(0, 1000) };
}

export async function recordDismiss(
  input: { orgId: string; runId: string; userId: string; reason: DismissReason | null; note: string },
  deps: { db?: Db } = {},
): Promise<void> {
  const db = deps.db ?? prisma;
  try {
    const run = await db.agentRun.findFirst({
      where: { id: input.runId, orgId: input.orgId, shadow: false },
      select: { id: true, conversationId: true, draftText: true },
    });
    if (!run) return; // nháp của bộ AI cũ (không có lượt) → không ghi
    await db.aiFeedback.create({
      data: {
        orgId: input.orgId, runId: run.id, conversationId: run.conversationId, kind: 'dismissed',
        reason: input.reason ?? 'other', note: input.note || null, beforeText: run.draftText, userId: input.userId,
      },
    });
  } catch (err) {
    logger.warn({ err: (err as Error)?.message }, '[ai-feedback] không ghi được lý do bỏ nháp');
  }
}

export async function recordFlag(
  input: { orgId: string; runId: string; conversationId: string; userId: string; note: string; draftText: string | null },
  deps: { db?: Db } = {},
): Promise<void> {
  const db = deps.db ?? prisma;
  await db.aiFeedback.create({
    data: {
      orgId: input.orgId, runId: input.runId, conversationId: input.conversationId, kind: 'flagged',
      note: input.note.slice(0, 1000) || null, beforeText: input.draftText, userId: input.userId,
    },
  });
}

// ── Chỉ số vòng học (GET /api/v1/ai-feedback/summary) ─────────────────────────────────────────

export interface FeedbackRow {
  kind: string; reason: string | null; note: string | null; editRatio: number | null;
  beforeText: string | null; afterText: string | null; createdAt: Date; userName: string | null;
}
export interface RunStatusCount { status: string; count: number }

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const cut = (s: string | null, n = 300) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

/** Hàm thuần: từ phản hồi + số lượt theo trạng thái → chỉ số cho giao diện. */
export function buildFeedbackSummary(rows: FeedbackRow[], runs: RunStatusCount[], range: { from: string; to: string }) {
  const by = (k: string) => rows.filter((r) => r.kind === k).length;
  const verbatim = by('verbatim');
  const edited = by('edited');
  const rewritten = by('rewritten');
  const dismissed = by('dismissed');
  const flagged = by('flagged');
  const sentByStaff = verbatim + edited + rewritten;
  const reviewed = sentByStaff + dismissed;
  const runCount = (s: string) => runs.find((r) => r.status === s)?.count ?? 0;
  const editRatios = rows.filter((r) => (r.kind === 'edited' || r.kind === 'rewritten') && r.editRatio != null).map((r) => r.editRatio as number);
  const reasons = DISMISS_REASONS.map((reason) => ({
    reason, label: DISMISS_REASON_VI[reason], count: rows.filter((r) => r.kind === 'dismissed' && (r.reason ?? 'other') === reason).length,
  }));
  const examples = rows
    .filter((r) => r.kind !== 'verbatim')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 8)
    .map((r) => ({
      kind: r.kind, reason: r.reason, reasonLabel: r.reason ? DISMISS_REASON_VI[r.reason as DismissReason] ?? r.reason : null,
      note: cut(r.note), editRatio: r.editRatio, before: cut(r.beforeText), after: cut(r.afterText),
      at: r.createdAt.toISOString(), by: r.userName,
    }));
  return {
    range,
    counts: {
      verbatim, edited, rewritten, dismissed, flagged, reviewed,
      autoSent: runCount('sent'),
      waiting: runCount('drafted'),
    },
    rates: {
      verbatimPct: pct(verbatim, reviewed),
      editedPct: pct(edited + rewritten, reviewed),
      dismissedPct: pct(dismissed, reviewed),
    },
    avgEditPct: editRatios.length ? Math.round((editRatios.reduce((a, b) => a + b, 0) / editRatios.length) * 1000) / 10 : null,
    dismissReasons: reasons,
    examples,
  };
}

export async function getFeedbackSummary(orgId: string, range: { from: string; to: string }, bounds: { start: Date; end: Date }, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const [fb, runs] = await Promise.all([
    db.aiFeedback.findMany({
      where: { orgId, createdAt: { gte: bounds.start, lt: bounds.end } },
      select: { kind: true, reason: true, note: true, editRatio: true, beforeText: true, afterText: true, createdAt: true, userId: true },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    }),
    db.agentRun.groupBy({
      by: ['status'],
      where: { orgId, shadow: false, NOT: { agent: 'assistant' }, createdAt: { gte: bounds.start, lt: bounds.end } },
      _count: { _all: true },
    }),
  ]);
  const ids = [...new Set(fb.map((r) => r.userId).filter((x): x is string => !!x))];
  const users = ids.length ? await db.user.findMany({ where: { id: { in: ids }, orgId }, select: { id: true, fullName: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.fullName]));
  return buildFeedbackSummary(
    fb.map((r) => ({ ...r, userName: r.userId ? name.get(r.userId) ?? null : null })),
    runs.map((r) => ({ status: r.status, count: r._count._all })),
    range,
  );
}
