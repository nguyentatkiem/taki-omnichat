/**
 * admin-overview.ts — Lô 9 (09/12/2026): Admin Dashboard tổng kết (/admin, chỉ chủ và quản trị). Ngày giờ VN.
 *
 * Bảy khối + hàng cảnh báo đầu trang:
 *   1. Sức khoẻ kênh   — tài khoản kênh, trạng thái, tin vào / ra / gửi lỗi trong khoảng ngày.
 *   2. Chất lượng AI   — lượt AI trả lời khách (không tính chạy bóng, trợ lý nội bộ), % AI tự gửi, lần bị chốt chặn.
 *   3. Chi phí AI      — tiền model theo ngày (trả lời khách / trợ lý nội bộ / chạy bóng), hôm nay so với trần chi tiêu ngày.
 *   4. Đội ngũ         — việc chuyển người đang mở, quá hạn, theo từng người; hội thoại mỗi người đã trả lời.
 *   5. Khách và đơn    — khách mới theo kênh, đơn chốt từ chat, khách bực chưa xử lý.
 *   6. Vòng học        — từ ai_feedback (Lô 6): tỉ lệ nguyên văn / sửa / bỏ, xu hướng gửi nguyên văn theo ngày.
 *   7. Nhật ký não     — ai đổi cài đặt AI, mức tự chủ, kho tri thức, lúc nào.
 * Số nào cũng lấy thẳng từ CSDL; không ước lượng.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { HANDOFF_REASON_VI } from '../agent-bridge/agent-handoff.js';
import { CHANNEL_LABEL } from '../channels/ingest-validate.js';
import { getFeedbackSummary } from '../agent-bridge/ai-feedback.js';
import { resolveRange, vnDay, vnStart } from './omni-report.js';

type Db = typeof prisma;
const DAY_MS = 86_400_000;

export const SETTING_LABEL: Record<string, string> = {
  enabled: 'Bật AI', shadowMode: 'Chạy bóng', activeFrom: 'Giờ bắt đầu', activeTo: 'Giờ kết thúc',
  humanHoldMinutes: 'Thời gian giữ cho người', handoffSlaMinutes: 'Hạn nhận việc', handoffOrderVnd: 'Ngưỡng đơn lớn',
  dailyBudgetUsd: 'Trần chi tiêu ngày', bannedPhrases: 'Cụm từ cấm', brandVoice: 'Giọng thương hiệu', customerMemory: 'Nhớ khách',
};
/** Chốt chặn nội dung của não AI (apps/brain/src/guardrails.ts). Chỉ đếm các lần CHẶN này; điều phối (delivery, skip,
 *  model, handoff, tools) và sửa định dạng không phải "AI suýt nói sai" nên không tính. */
export const GUARD_RULE_VI: Record<string, string> = {
  price_mismatch: 'Giá không khớp bảng giá', number_not_in_docs: 'Số không có trong tài liệu',
  discount_not_in_docs: 'Khuyến mãi không có trong tài liệu', email_not_in_docs: 'Email không có trong tài liệu',
  link_not_allowed: 'Đường dẫn lạ', banned_phrase: 'Cụm từ cấm', ai_identity: 'Chối là AI',
  prompt_leak: 'Lộ hướng dẫn nội bộ', masked_echo: 'Lặp lại dữ liệu đã che', secret_request: 'Hỏi mật khẩu, OTP',
  repeat: 'Trùng câu vừa gửi', length: 'Quá dài so với kênh', empty: 'Nháp rỗng',
};
const CHANNEL_STATUS_VI: Record<string, string> = { active: 'Đang chạy', paused: 'Tạm dừng', disconnected: 'Mất kết nối', archived: 'Đã lưu trữ' };
const ANGRY = new Set(['complaint', 'negative_sentiment']);

// ── Dữ liệu thô (đọc từ CSDL) ────────────────────────────────────────────────────────────────

export interface AdminRaw {
  range: { from: string; to: string; days: string[] };
  today: string;
  now: Date;
  channels: Array<{ id: string; type: string; displayName: string | null; status: string }>;
  msgs: Array<{ accountId: string | null; channelType: string; inbound: number; outbound: number; failed: number }>;
  /** Lượt AI theo ngày × loại. kind: reply (trả lời khách) | assistant (trợ lý nội bộ) | shadow (chạy bóng). */
  runs: Array<{ day: string; kind: 'reply' | 'assistant' | 'shadow'; status: string; n: number; usd: number }>;
  guardHits: Array<{ rule: string; n: number }>;
  openHandoffs: Array<{ reason: string; toUserId: string | null; accepted: boolean; overdue: boolean }>;
  handoffsInRange: number;
  users: Array<{ id: string; name: string }>;
  staffHandled: Array<{ userId: string; n: number }>;
  newContacts: Array<{ channel: string; n: number }>;
  orders: number;
  settings: { enabled: boolean; shadowMode: boolean; dailyBudgetUsd: number } | null;
  todayUsd: number;
  feedback: Awaited<ReturnType<typeof getFeedbackSummary>>;
  feedbackByDay: Array<{ day: string; kind: string; n: number }>;
  brainLog: Array<{ at: Date; action: string; userName: string | null; details: unknown }>;
  knowledgeChanges: Array<{ at: Date; title: string; kind: string; status: string; userName: string | null }>;
}

export interface Alert { level: 'danger' | 'warning' | 'info' | 'ok'; text: string; to?: string }

const r1 = (x: number) => Math.round(x * 10) / 10;
const usd = (x: number) => Math.round(x * 10000) / 10000;
const pct = (n: number, d: number) => (d > 0 ? r1((n / d) * 100) : null);

/** Một dòng nhật ký → câu tiếng Việt. Không bao giờ in nội dung giọng thương hiệu / cụm từ cấm (chỉ ghi đã đổi). */
export function describeBrainLog(action: string, details: unknown): string {
  const d = (details ?? {}) as Record<string, unknown>;
  if (action === 'ai_settings_update') {
    const changed = Array.isArray(d.changed) ? (d.changed as string[]) : [];
    const parts = changed.map((k) => {
      const label = SETTING_LABEL[k] ?? k;
      const v = d[k] as { from?: unknown; to?: unknown } | undefined;
      if (k === 'enabled' || k === 'shadowMode' || k === 'customerMemory') return `${label}: ${v?.to ? 'bật' : 'tắt'}`;
      if (v && 'to' in v && typeof v.to !== 'object') return `${label}: ${String(v.from ?? '—')} → ${String(v.to)}`;
      return label;
    });
    return parts.length ? `Đổi cài đặt AI: ${parts.join('; ')}` : 'Đổi cài đặt AI';
  }
  if (action === 'ai_autonomy_update') {
    const on = Array.isArray(d.on) ? d.on.length : 0;
    const off = Array.isArray(d.off) ? d.off.length : 0;
    return `Đổi mức tự chủ: bật ${on}, tắt ${off} ô kênh × loại câu hỏi`;
  }
  if (action === 'ai_reply_flagged') return 'Báo AI trả lời sai';
  if (action === 'ai_lesson_update') {
    const what = d.kind === 'example' ? 'câu mẫu' : 'bài học';
    const op: Record<string, string> = { create: `Thêm ${what}`, approve: `Duyệt ${what}`, reject: `Bỏ đề xuất ${what}`, retire: `Gỡ ${what}` };
    return op[String(d.op)] ?? `Đổi ${what}`;
  }
  return action;
}

/** Hàm thuần: dữ liệu thô → số cho giao diện. */
export function buildAdminOverview(raw: AdminRaw) {
  // 1. Kênh
  const channels = raw.channels
    .filter((c) => c.status !== 'archived')
    .map((c) => {
      const m = raw.msgs.filter((x) => x.accountId === c.id);
      const sum = (k: 'inbound' | 'outbound' | 'failed') => m.reduce((a, x) => a + x[k], 0);
      return {
        id: c.id, type: c.type, label: CHANNEL_LABEL[c.type] ?? c.type, name: c.displayName || CHANNEL_LABEL[c.type] || c.type,
        status: c.status, statusLabel: CHANNEL_STATUS_VI[c.status] ?? c.status,
        inbound: sum('inbound'), outbound: sum('outbound'), failed: sum('failed'),
      };
    })
    .sort((a, b) => b.inbound - a.inbound);

  // 2. Chất lượng AI (chỉ lượt trả lời khách, không chạy bóng)
  const reply = raw.runs.filter((r) => r.kind === 'reply');
  const st = (s: string) => reply.filter((r) => r.status === s).reduce((a, r) => a + r.n, 0);
  const replyRuns = reply.reduce((a, r) => a + r.n, 0);
  const ai = {
    runs: replyRuns,
    autoSent: st('sent'),
    autoSentPct: pct(st('sent'), replyRuns),
    staffApproved: st('approved'),
    rejected: st('rejected'),
    blocked: st('blocked'),
    handoff: st('handoff'),
    handoffsInRange: raw.handoffsInRange,
    guardHits: raw.guardHits
      .filter((g) => g.rule in GUARD_RULE_VI)
      .map((g) => ({ rule: g.rule, label: GUARD_RULE_VI[g.rule] ?? g.rule, count: g.n }))
      .sort((a, b) => b.count - a.count),
  };

  // 3. Chi phí
  const costDay = raw.range.days.map((day) => {
    const of = (k: string) => usd(raw.runs.filter((r) => r.day === day && r.kind === k).reduce((a, r) => a + r.usd, 0));
    return { day, reply: of('reply'), assistant: of('assistant'), shadow: of('shadow') };
  });
  const total = (k: 'reply' | 'assistant' | 'shadow') => usd(costDay.reduce((a, d) => a + d[k], 0));
  const budget = raw.settings?.dailyBudgetUsd ?? null;
  const cost = {
    totalUsd: usd(total('reply') + total('assistant') + total('shadow')),
    byKind: { reply: total('reply'), assistant: total('assistant'), shadow: total('shadow') },
    byDay: costDay,
    todayUsd: usd(raw.todayUsd),
    dailyBudgetUsd: budget,
    todayPct: budget && budget > 0 ? r1((raw.todayUsd / budget) * 100) : null,
    perReplyUsd: replyRuns > 0 ? usd(total('reply') / replyRuns) : null,
  };

  // 4. Đội ngũ (việc mở = trạng thái hiện tại, không theo khoảng ngày)
  const team = {
    open: raw.openHandoffs.length,
    unassigned: raw.openHandoffs.filter((h) => !h.toUserId).length,
    overdue: raw.openHandoffs.filter((h) => h.overdue).length,
    staff: raw.users
      .map((u) => ({
        userId: u.id, name: u.name,
        open: raw.openHandoffs.filter((h) => h.toUserId === u.id).length,
        overdue: raw.openHandoffs.filter((h) => h.toUserId === u.id && h.overdue).length,
        handled: raw.staffHandled.find((s) => s.userId === u.id)?.n ?? 0,
      }))
      .filter((s) => s.open > 0 || s.handled > 0)
      .sort((a, b) => b.overdue - a.overdue || b.open - a.open || b.handled - a.handled),
  };

  // 5. Khách và đơn
  const customers = {
    newTotal: raw.newContacts.reduce((a, c) => a + c.n, 0),
    newByChannel: raw.newContacts
      .map((c) => ({ channel: c.channel, label: CHANNEL_LABEL[c.channel] ?? c.channel, count: c.n }))
      .sort((a, b) => b.count - a.count),
    orders: raw.orders,
    angryOpen: raw.openHandoffs.filter((h) => ANGRY.has(h.reason)).length,
  };

  // 6. Vòng học
  const trend = raw.range.days.map((day) => {
    const of = (k: string) => raw.feedbackByDay.filter((f) => f.day === day && f.kind === k).reduce((a, f) => a + f.n, 0);
    const reviewed = of('verbatim') + of('edited') + of('rewritten') + of('dismissed');
    return { day, reviewed, verbatimPct: pct(of('verbatim'), reviewed) };
  });
  const learning = {
    counts: raw.feedback.counts,
    rates: raw.feedback.rates,
    avgEditPct: raw.feedback.avgEditPct,
    topDismissReason: [...raw.feedback.dismissReasons].sort((a, b) => b.count - a.count).find((r) => r.count > 0) ?? null,
    trend,
  };

  // 7. Nhật ký não
  const brainLog = [
    ...raw.brainLog.map((l) => ({ at: l.at, who: l.userName, text: describeBrainLog(l.action, l.details), kind: l.action })),
    ...raw.knowledgeChanges.map((k) => ({
      at: k.at, who: k.userName,
      text: `Kho tri thức: ${k.status === 'archived' ? 'cất' : 'cập nhật'} "${k.title}"`, kind: 'knowledge',
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 15)
    .map((x) => ({ ...x, at: x.at.toISOString() }));

  // Cảnh báo: việc cần chủ để ý ngay, nặng nhất lên đầu
  const alerts: Alert[] = [];
  for (const c of channels) {
    if (c.status === 'disconnected') alerts.push({ level: 'danger', text: `Kênh ${c.name} mất kết nối`, to: '/settings/channels/overview' });
    else if (c.status === 'paused') alerts.push({ level: 'warning', text: `Kênh ${c.name} đang tạm dừng`, to: '/settings/channels/overview' });
    if (c.failed > 0) alerts.push({ level: 'warning', text: `${c.failed} tin gửi lỗi trên ${c.name}`, to: '/chat' });
  }
  if (team.overdue > 0) alerts.push({ level: 'danger', text: `${team.overdue} việc chuyển người quá hạn chưa ai nhận`, to: '/chat' });
  if (customers.angryOpen > 0) alerts.push({ level: 'warning', text: `${customers.angryOpen} khách bực hoặc khiếu nại chưa xử lý xong`, to: '/chat' });
  if (cost.todayPct !== null && cost.todayPct >= 100) alerts.push({ level: 'danger', text: `Chi phí AI hôm nay đã chạm trần (${cost.todayPct}%): AI chuyển hết cho người`, to: '/settings/crm/ai' });
  else if (cost.todayPct !== null && cost.todayPct >= 80) alerts.push({ level: 'warning', text: `Chi phí AI hôm nay đã dùng ${cost.todayPct}% trần ngày`, to: '/settings/crm/ai' });
  if (learning.counts.reviewed >= 10 && (learning.rates.dismissedPct ?? 0) >= 30) {
    alerts.push({ level: 'warning', text: `Nhân viên bỏ ${learning.rates.dismissedPct}% nháp AI${learning.topDismissReason ? `, nhiều nhất vì "${learning.topDismissReason.label}"` : ''}`, to: '/reports' });
  }
  if (learning.counts.flagged > 0) alerts.push({ level: 'info', text: `${learning.counts.flagged} lần nhân viên báo AI trả lời sai`, to: '/reports' });
  if (raw.settings && !raw.settings.enabled) alerts.push({ level: 'info', text: 'Trợ lý AI đang tắt: mọi tin do người trả lời', to: '/settings/crm/ai' });
  else if (raw.settings?.shadowMode) alerts.push({ level: 'info', text: 'AI đang chạy bóng: chỉ ghi để đo, chưa gửi khách', to: '/settings/crm/ai' });
  const order = { danger: 0, warning: 1, info: 2, ok: 3 } as const;
  alerts.sort((a, b) => order[a.level] - order[b.level]);
  if (!alerts.some((a) => a.level === 'danger' || a.level === 'warning')) alerts.unshift({ level: 'ok', text: 'Không có việc gì cần xử lý gấp' });

  return { range: { from: raw.range.from, to: raw.range.to, days: raw.range.days.length }, generatedAt: raw.now.toISOString(), alerts, channels, ai, cost, team, customers, learning, brainLog };
}

export type AdminOverview = ReturnType<typeof buildAdminOverview>;

const VN_DAY = (col: string) => Prisma.raw(`to_char((${col} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')`);

/** Đọc CSDL rồi ghép. Chỉ đọc trong tổ chức của người xem. */
export async function getAdminOverview(orgId: string, q: { from?: string; to?: string }, deps: { db?: Db; now?: () => Date } = {}): Promise<AdminOverview> {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const range = resolveRange(q, now);
  const start = vnStart(range.from);
  const end = new Date(vnStart(range.to).getTime() + DAY_MS);
  const today = vnDay(now);
  const todayStart = vnStart(today);

  const [channels, msgs, runs, guardHits, openHandoffs, handoffsInRange, users, staffHandled, newContacts, orders, settings, todayCost, feedback, feedbackByDay, brainLog, knowledge] = await Promise.all([
    db.channelAccount.findMany({ where: { orgId }, select: { id: true, type: true, displayName: true, status: true } }),
    db.$queryRaw<Array<{ account_id: string | null; channel_type: string; inbound: bigint; outbound: bigint; failed: bigint }>>(Prisma.sql`
      SELECT c.channel_account_id AS account_id, COALESCE(c.channel_type, 'zalo_personal') AS channel_type,
             COUNT(*) FILTER (WHERE m.sender_type = 'contact') AS inbound,
             COUNT(*) FILTER (WHERE m.sender_type = 'self') AS outbound,
             COUNT(*) FILTER (WHERE m.sender_type = 'self' AND m.send_status = 'failed') AS failed
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.org_id = ${orgId} AND m.is_deleted = false AND m.sent_at >= ${start} AND m.sent_at < ${end}
      GROUP BY c.channel_account_id, COALESCE(c.channel_type, 'zalo_personal')`),
    db.$queryRaw<Array<{ day: string; kind: string; status: string; n: bigint; usd: Prisma.Decimal | null }>>(Prisma.sql`
      SELECT ${VN_DAY('r.created_at')} AS day,
             CASE WHEN r.agent = 'assistant' THEN 'assistant' WHEN r.shadow THEN 'shadow' ELSE 'reply' END AS kind,
             r.status, COUNT(*) AS n, SUM(r.cost_usd) AS usd
      FROM agent_runs r
      WHERE r.org_id = ${orgId} AND r.created_at >= ${start} AND r.created_at < ${end}
      GROUP BY 1, 2, 3`),
    db.$queryRaw<Array<{ rule: string; n: bigint }>>(Prisma.sql`
      SELECT h->>'rule' AS rule, COUNT(*) AS n
      FROM agent_runs r, jsonb_array_elements(CASE WHEN jsonb_typeof(r.guardrail_hits) = 'array' THEN r.guardrail_hits ELSE '[]'::jsonb END) h
      WHERE r.org_id = ${orgId} AND r.shadow = false AND r.created_at >= ${start} AND r.created_at < ${end}
        AND h->>'action' = 'block'
      GROUP BY 1`),
    db.handoff.findMany({ where: { orgId, resolvedAt: null }, select: { reason: true, toUserId: true, acceptedAt: true, slaDueAt: true } }),
    db.handoff.count({ where: { orgId, createdAt: { gte: start, lt: end } } }),
    db.user.findMany({ where: { orgId, isActive: true }, select: { id: true, fullName: true } }),
    db.$queryRaw<Array<{ user_id: string; n: bigint }>>(Prisma.sql`
      SELECT m.replied_by_user_id AS user_id, COUNT(DISTINCT m.conversation_id) AS n
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.org_id = ${orgId} AND m.sender_type = 'self' AND m.replied_by_user_id IS NOT NULL AND m.sent_at >= ${start} AND m.sent_at < ${end}
      GROUP BY m.replied_by_user_id`),
    db.$queryRaw<Array<{ channel: string; n: bigint }>>(Prisma.sql`
      SELECT ch.channel, COUNT(*) AS n FROM (
        SELECT DISTINCT ON (k.id) k.id, COALESCE(c.channel_type, 'zalo_personal') AS channel
        FROM contacts k JOIN conversations c ON c.contact_id = k.id
        WHERE k.org_id = ${orgId} AND k.first_contact_date >= ${start} AND k.first_contact_date < ${end}
        ORDER BY k.id, c.created_at ASC
      ) ch GROUP BY ch.channel`),
    db.agentAction.count({ where: { orgId, tool: 'draft_order', status: 'confirmed', decidedAt: { gte: start, lt: end } } }),
    db.agentSettings.findUnique({ where: { orgId }, select: { enabled: true, shadowMode: true, dailyBudgetUsd: true } }),
    db.agentRun.aggregate({ where: { orgId, createdAt: { gte: todayStart } }, _sum: { costUsd: true } }),
    getFeedbackSummary(orgId, { from: range.from, to: range.to }, { start, end }, { db }),
    db.$queryRaw<Array<{ day: string; kind: string; n: bigint }>>(Prisma.sql`
      SELECT ${VN_DAY('f.created_at')} AS day, f.kind, COUNT(*) AS n
      FROM ai_feedback f WHERE f.org_id = ${orgId} AND f.created_at >= ${start} AND f.created_at < ${end}
      GROUP BY 1, 2`),
    db.activityLog.findMany({
      where: { orgId, action: { in: ['ai_settings_update', 'ai_autonomy_update', 'ai_lesson_update'] } },
      orderBy: { createdAt: 'desc' }, take: 15,
      select: { createdAt: true, action: true, details: true, user: { select: { fullName: true } } },
    }),
    db.knowledgeDoc.findMany({
      where: { orgId }, orderBy: { updatedAt: 'desc' }, take: 10,
      select: { updatedAt: true, title: true, kind: true, status: true, createdBy: true },
    }),
  ]);

  const userName = new Map(users.map((u) => [u.id, u.fullName || 'Nhân viên']));
  return buildAdminOverview({
    range, today, now,
    channels,
    msgs: msgs.map((m) => ({ accountId: m.account_id, channelType: m.channel_type, inbound: Number(m.inbound), outbound: Number(m.outbound), failed: Number(m.failed) })),
    runs: runs.map((r) => ({ day: r.day, kind: r.kind as 'reply' | 'assistant' | 'shadow', status: r.status, n: Number(r.n), usd: r.usd ? Number(r.usd) : 0 })),
    guardHits: guardHits.map((g) => ({ rule: g.rule ?? 'khac', n: Number(g.n) })),
    openHandoffs: openHandoffs.map((h) => ({ reason: h.reason, toUserId: h.toUserId, accepted: !!h.acceptedAt, overdue: !h.acceptedAt && h.slaDueAt < now })),
    handoffsInRange,
    users: users.map((u) => ({ id: u.id, name: u.fullName || 'Nhân viên' })),
    staffHandled: staffHandled.map((s) => ({ userId: s.user_id, n: Number(s.n) })),
    newContacts: newContacts.map((c) => ({ channel: c.channel, n: Number(c.n) })),
    orders,
    settings: settings ? { enabled: settings.enabled, shadowMode: settings.shadowMode, dailyBudgetUsd: Number(settings.dailyBudgetUsd) } : null,
    todayUsd: todayCost._sum.costUsd ? Number(todayCost._sum.costUsd) : 0,
    feedback,
    feedbackByDay: feedbackByDay.map((f) => ({ day: f.day, kind: f.kind, n: Number(f.n) })),
    brainLog: brainLog.map((l) => ({ at: l.createdAt, action: l.action, userName: l.user?.fullName ?? null, details: l.details })),
    knowledgeChanges: knowledge.map((k) => ({ at: k.updatedAt, title: k.title, kind: k.kind, status: k.status, userName: k.createdBy ? userName.get(k.createdBy) ?? null : null })),
  });
}
