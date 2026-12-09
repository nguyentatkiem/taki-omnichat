/**
 * ai-settings.ts — TAKI OmniChat GĐ3 bước 11: trang "Cài đặt AI" (ảnh B5, ADR 0013).
 *
 *   - Cài đặt chung (agent_settings): bật / tắt, chạy bóng, giờ hoạt động, giữ im khi người vừa trả lời, hạn xử lý
 *     chuyển người, đơn từ bao nhiêu phải chuyển người, trần chi tiêu ngày, danh sách cụm từ cấm.
 *   - Mức tự chủ theo kênh × ý định (agent_intent_policies + channel_accounts.autonomy_level) và ngưỡng độ tự tin.
 *   - Chất lượng: lần chạy eval gần nhất (bước 12 ghi), chạy bóng theo kênh, lượt AI 7 ngày, số lần "Báo AI trả lời sai".
 *   - Chi tiêu hôm nay / tháng này (agent_runs.cost_usd, gồm cả chạy bóng và Trợ lý AI).
 *
 * Quyết định 5 của GĐ3 — "Tự gửi có điều kiện" (mức 1) cho một ô kênh × ý định chỉ bật được khi ĐỦ:
 *   1. kênh không phải Zalo cá nhân (Zalo cá nhân luôn chỉ nháp — không hiện trong bảng, không đụng tới);
 *   2. lần eval gần nhất ≥ 85% và chưa quá 30 ngày;
 *   3. kênh đã chạy bóng ≥ 7 ngày, ≥ 10 lượt;
 *   4. CHỦ TÀI KHOẢN (owner) tự bấm. Admin chỉ được tắt.
 * Không có mức 2 trong GĐ3. Khiếu nại luôn chuyển người (không có ô bật).
 *
 * Bước 13 (ADR 0015): mỗi nick Zalo cá nhân chọn AI soạn nháp 1-1 (AI cũ của ZL CRM / bộ AI mới) — ai-ownership.ts;
 * "Chất lượng" có thêm số lần hai AI cùng soạn cho một tin (đối soát, phải bằng 0).
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logActivity } from '../activity/activity-logger.js';
import { CHANNEL_LABEL } from '../channels/ingest-validate.js';
import { AgentBridgeError } from './agent-bridge.js';
import { BRAND_VOICE_MAX, DEFAULT_AGENT_SETTINGS } from './agent-policy.js';
import { countDoubleDrafts, readZaloDraftFlag, zaloDraftOwner } from './ai-ownership.js';
import type { StaffUser } from './agent-handoff.js';
import { dnaActivatedAt } from './ai-dna.js';

type Db = typeof prisma;
type Emit = (orgId: string, event: string, payload: unknown) => void;

/** Ý định có ô bật tự gửi (bộ AI soạn trả lời cho các ý định này — routes.ts COMPOSE), theo thứ tự cột. */
export const AUTO_SEND_INTENTS = ['hoi_gia', 'tu_van', 'dat_lich', 'mua', 'chot_don', 'phan_doi', 'sau_ban', 'chao_hoi', 'khac'] as const;
export const INTENT_LABEL: Record<string, string> = {
  hoi_gia: 'Hỏi giá', tu_van: 'Tư vấn', dat_lich: 'Đặt lịch', mua: 'Muốn đăng ký', chot_don: 'Chốt đơn', phan_doi: 'Do dự',
  sau_ban: 'Sau bán', chao_hoi: 'Chào hỏi', khac: 'Khác', khieu_nai: 'Khiếu nại',
};
/** Cột khoá (hiện cho rõ, không bật được). */
export const LOCKED_INTENTS = [{ intent: 'khieu_nai', reason: 'Khiếu nại luôn chuyển người' }] as const;

export const EVAL_PASS = 0.85;
export const EVAL_MAX_AGE_DAYS = 30;
export const SHADOW_MIN_DAYS = 7;
export const SHADOW_MIN_RUNS = 10;
export const THRESHOLD_MIN = 0.6;
export const THRESHOLD_MAX = 0.99;
export const DEFAULT_THRESHOLD = 0.85;
export const BUDGET_MAX_USD = 100;
export const EVAL_ACTION = 'ai_eval_run';

const DAY = 86_400_000;
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const isOwner = (u: StaffUser) => u.role === 'owner';
const isAdmin = (u: StaffUser) => u.role === 'owner' || u.role === 'admin';

/** Ngày VN (YYYY-MM-DD) và mốc đầu ngày / đầu tháng VN. Thuần. */
export function vnBounds(now: Date): { day: string; dayStart: Date; monthStart: Date } {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const day = vn.toISOString().slice(0, 10);
  return { day, dayStart: new Date(`${day}T00:00:00+07:00`), monthStart: new Date(`${day.slice(0, 7)}-01T00:00:00+07:00`) };
}

export interface EvalSummary { score: number; total: number; passed: number; suite: string | null; model: string | null; ranAt: string; note: string | null }
export interface ShadowStat { runs: number; firstAt: string | null; lastAt: string | null; days: number; blocked: number; handoff: number }

/** Lần eval còn hiệu lực để bật tự gửi? Thuần. */
export function evalGate(e: EvalSummary | null, now: Date, dnaSince: Date | null = null): { ok: boolean; reason: string | null } {
  if (!e) return { ok: false, reason: 'Chưa chạy bộ chấm điểm chất lượng AI lần nào' };
  // Lô 11: DNA đổi → câu trả lời đổi → eval cũ hết giá trị.
  if (dnaSince && Date.parse(e.ranAt) < dnaSince.getTime()) return { ok: false, reason: 'DNA doanh nghiệp vừa đổi sau lần eval gần nhất — chạy lại eval' };
  if (e.score < EVAL_PASS) return { ok: false, reason: `Eval gần nhất ${Math.round(e.score * 100)}% — cần ≥ ${EVAL_PASS * 100}%` };
  if (now.getTime() - Date.parse(e.ranAt) > EVAL_MAX_AGE_DAYS * DAY) return { ok: false, reason: `Eval gần nhất đã quá ${EVAL_MAX_AGE_DAYS} ngày — chạy lại` };
  return { ok: true, reason: null };
}

/** Kênh đã chạy bóng đủ chưa? Thuần. */
export function shadowGate(s: ShadowStat | undefined): { ok: boolean; reason: string | null } {
  if (!s || !s.runs) return { ok: false, reason: 'Kênh chưa chạy bóng lượt nào' };
  if (s.days < SHADOW_MIN_DAYS || s.runs < SHADOW_MIN_RUNS) {
    return { ok: false, reason: `Mới chạy bóng ${s.days}/${SHADOW_MIN_DAYS} ngày, ${s.runs}/${SHADOW_MIN_RUNS} lượt` };
  }
  return { ok: true, reason: null };
}

/** Chi tiết eval ghi trong nhật ký → tóm tắt (sai dạng → null). Thuần. */
export function evalOf(details: unknown, createdAt: Date): EvalSummary | null {
  const d = details as Record<string, unknown> | null;
  if (!d || typeof d.score !== 'number' || !Number.isFinite(d.score)) return null;
  const str = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  return {
    score: Math.min(1, Math.max(0, d.score)),
    total: Number.isInteger(d.total) ? (d.total as number) : 0,
    passed: Number.isInteger(d.passed) ? (d.passed as number) : 0,
    suite: str(d.suite, 100),
    model: str(d.model, 100),
    ranAt: typeof d.ranAt === 'string' && !Number.isNaN(Date.parse(d.ranAt)) ? new Date(d.ranAt).toISOString() : createdAt.toISOString(),
    note: str(d.note, 300),
  };
}

export async function latestEval(db: Db, orgId: string): Promise<EvalSummary | null> {
  const row = await db.activityLog.findFirst({ where: { orgId, action: EVAL_ACTION }, orderBy: { createdAt: 'desc' }, select: { details: true, createdAt: true } });
  return row ? evalOf(row.details, row.createdAt) : null;
}

type ShadowRow = { channelAccountId: string; runs: bigint | number; firstAt: Date | null; lastAt: Date | null; blocked: bigint | number; handoff: bigint | number };

/** Chạy bóng theo tài khoản kênh, tính từ lần kích hoạt DNA gần nhất (Lô 11; chưa có DNA riêng → mọi thời gian). */
async function shadowStats(db: Db, orgId: string, now: Date, since: Date | null = null): Promise<Map<string, ShadowStat>> {
  const from = since ?? new Date(0);
  const rows = await db.$queryRaw<ShadowRow[]>`
    SELECT c.channel_account_id AS "channelAccountId", COUNT(*) AS runs, MIN(r.created_at) AS "firstAt", MAX(r.created_at) AS "lastAt",
           COUNT(*) FILTER (WHERE r.status = 'blocked') AS blocked, COUNT(*) FILTER (WHERE r.status = 'handoff') AS handoff
    FROM agent_runs r JOIN conversations c ON c.id = r.conversation_id
    WHERE r.org_id = ${orgId} AND r.created_at >= ${from} AND r.shadow = true AND r.agent <> 'assistant' AND c.channel_account_id IS NOT NULL
    GROUP BY c.channel_account_id`;
  return new Map(rows.map((r) => [r.channelAccountId, {
    runs: Number(r.runs),
    firstAt: r.firstAt?.toISOString() ?? null,
    lastAt: r.lastAt?.toISOString() ?? null,
    days: r.firstAt ? Math.floor((now.getTime() - r.firstAt.getTime()) / DAY) : 0,
    blocked: Number(r.blocked),
    handoff: Number(r.handoff),
  }]));
}

function settingsView(s: typeof DEFAULT_AGENT_SETTINGS | {
  enabled: boolean; shadowMode: boolean; activeFrom: string; activeTo: string; humanHoldMinutes: number; handoffSlaMinutes: number;
  handoffOrderVnd: number | null; dailyBudgetUsd: unknown; bannedPhrases: unknown; brandVoice?: string | null; customerMemory?: boolean;
}) {
  return {
    enabled: s.enabled,
    shadowMode: s.shadowMode,
    activeFrom: s.activeFrom,
    activeTo: s.activeTo,
    humanHoldMinutes: s.humanHoldMinutes,
    handoffSlaMinutes: s.handoffSlaMinutes,
    handoffOrderVnd: s.handoffOrderVnd,
    dailyBudgetUsd: Number(String(s.dailyBudgetUsd)),
    bannedPhrases: Array.isArray(s.bannedPhrases) ? (s.bannedPhrases as unknown[]).filter((p): p is string => typeof p === 'string') : [],
    brandVoice: s.brandVoice ?? '',
    customerMemory: s.customerMemory ?? true,
  };
}

export interface AiSettingsDeps { db?: Db; now?: () => Date; emit?: Emit }

/** Toàn bộ dữ liệu trang Cài đặt AI. Chỉ owner / admin (route kiểm). */
export async function getAiSettings(user: StaffUser, deps: AiSettingsDeps = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const orgId = user.orgId;
  const { day, dayStart, monthStart } = vnBounds(now);
  const weekAgo = new Date(now.getTime() - 7 * DAY);

  const dnaSince = await dnaActivatedAt(db, orgId);
  const [row, accounts, policies, evalLast, shadow, today, month, assistToday, week, flagged, doubleDrafts] = await Promise.all([
    db.agentSettings.findUnique({ where: { orgId } }),
    db.channelAccount.findMany({
      where: { orgId, status: { not: 'archived' } },
      orderBy: [{ type: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, type: true, displayName: true, status: true, autonomyLevel: true, config: true },
    }),
    db.agentIntentPolicy.findMany({ where: { orgId }, select: { channelAccountId: true, intent: true, autoSend: true, minConfidence: true } }),
    latestEval(db, orgId),
    shadowStats(db, orgId, now, dnaSince),
    db.agentRun.aggregate({ where: { orgId, createdAt: { gte: dayStart } }, _sum: { costUsd: true } }),
    db.agentRun.aggregate({ where: { orgId, createdAt: { gte: monthStart } }, _sum: { costUsd: true } }),
    db.agentRun.aggregate({ where: { orgId, createdAt: { gte: dayStart }, agent: 'assistant' }, _sum: { costUsd: true } }),
    db.agentRun.groupBy({ by: ['status'], where: { orgId, createdAt: { gte: weekAgo }, shadow: false, NOT: { agent: 'assistant' } }, _count: { _all: true } }),
    db.activityLog.count({ where: { orgId, action: 'ai_reply_flagged', createdAt: { gte: weekAgo } } }),
    countDoubleDrafts(orgId, weekAgo, db),
  ]);

  const settings = settingsView(row ?? DEFAULT_AGENT_SETTINGS);
  const thresholds = [...new Set(policies.map((p) => Math.round(p.minConfidence * 100) / 100))];
  const threshold = thresholds.length === 1 ? thresholds[0] : thresholds.length ? Math.max(...thresholds) : DEFAULT_THRESHOLD;
  const ev = evalGate(evalLast, now, dnaSince);

  const zalo = accounts.filter((a) => a.type === 'zalo_personal');
  const channels = accounts.filter((a) => a.type !== 'zalo_personal').map((a) => {
    const st = shadow.get(a.id);
    const sg = shadowGate(st);
    const cells: Record<string, boolean> = {};
    for (const i of AUTO_SEND_INTENTS) cells[i] = policies.some((p) => p.channelAccountId === a.id && p.intent === i && p.autoSend);
    const blockers = [
      ...(a.status !== 'active' ? ['Kênh đang không hoạt động'] : []),
      ...(ev.ok ? [] : [ev.reason!]),
      ...(sg.ok ? [] : [sg.reason!]),
    ];
    return {
      id: a.id, type: a.type, label: CHANNEL_LABEL[a.type] ?? a.type, displayName: a.displayName, status: a.status,
      autonomyLevel: Math.min(1, a.autonomyLevel), shadow: st ?? { runs: 0, firstAt: null, lastAt: null, days: 0, blocked: 0, handoff: 0 },
      cells, canEnable: blockers.length === 0, blockers,
    };
  });

  const count = (s: string) => week.find((w) => w.status === s)?._count._all ?? 0;
  const weekRuns = week.reduce((n, w) => n + w._count._all, 0);
  return {
    configured: !!row,
    settings,
    autonomy: {
      threshold,
      thresholdMin: THRESHOLD_MIN,
      thresholdMax: THRESHOLD_MAX,
      intents: AUTO_SEND_INTENTS.map((i) => ({ intent: i, label: INTENT_LABEL[i] })),
      locked: LOCKED_INTENTS.map((l) => ({ ...l, label: INTENT_LABEL[l.intent] })),
      channels,
      zaloPersonal: {
        count: zalo.length,
        note: 'Zalo cá nhân luôn chỉ soạn nháp, không bao giờ tự gửi',
        // Bước 13: AI nào soạn nháp 1-1 cho từng nick. `owner` = đang có hiệu lực (AI mới chỉ nhận khi bật thật, không chạy bóng).
        accounts: zalo.map((z) => {
          const omnichat = readZaloDraftFlag(z.config);
          return { id: z.id, displayName: z.displayName, status: z.status, omnichat, owner: zaloDraftOwner(row, omnichat) };
        }),
      },
      gates: { dnaSince: dnaSince?.toISOString() ?? null, evalPass: EVAL_PASS, evalMaxAgeDays: EVAL_MAX_AGE_DAYS, shadowMinDays: SHADOW_MIN_DAYS, shadowMinRuns: SHADOW_MIN_RUNS },
      canEnable: isOwner(user),
      canEdit: isAdmin(user),
    },
    quality: {
      eval: evalLast ? { ...evalLast, pass: evalLast.score >= EVAL_PASS } : null,
      week: {
        runs: weekRuns, sent: count('sent'), approved: count('approved'), rejected: count('rejected'),
        drafted: count('drafted'), handoff: count('handoff'), blocked: count('blocked'),
      },
      flagged7d: flagged,
      doubleDrafts7d: doubleDrafts,
    },
    spend: {
      day,
      todayUsd: Number(today._sum.costUsd ?? 0),
      assistantTodayUsd: Number(assistToday._sum.costUsd ?? 0),
      monthUsd: Number(month._sum.costUsd ?? 0),
      capUsd: settings.dailyBudgetUsd,
    },
  };
}

/** Body cài đặt chung → dữ liệu ghi (chỉ trường có gửi). Sai → AgentBridgeError(400). Thuần. */
export function validateSettingsPatch(body: unknown): Record<string, unknown> {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const bad = (m: string) => { throw new AgentBridgeError(400, m); };
  for (const k of ['enabled', 'shadowMode', 'customerMemory'] as const) {
    if (b[k] !== undefined) { if (typeof b[k] !== 'boolean') bad(`${k} phải là true/false`); out[k] = b[k]; }
  }
  for (const k of ['activeFrom', 'activeTo'] as const) {
    if (b[k] !== undefined) { if (typeof b[k] !== 'string' || !HHMM.test(b[k] as string)) bad('Giờ hoạt động dạng HH:MM'); out[k] = b[k]; }
  }
  const intIn = (k: string, min: number, max: number, label: string) => {
    if (b[k] === undefined) return;
    if (!Number.isInteger(b[k]) || (b[k] as number) < min || (b[k] as number) > max) bad(`${label} phải từ ${min} đến ${max}`);
    out[k] = b[k];
  };
  intIn('humanHoldMinutes', 0, 1440, 'Số phút AI im sau khi người trả lời');
  intIn('handoffSlaMinutes', 1, 1440, 'Hạn xử lý chuyển người (phút)');
  if (b.handoffOrderVnd !== undefined) {
    if (b.handoffOrderVnd === null || b.handoffOrderVnd === 0) out.handoffOrderVnd = null;
    else if (!Number.isInteger(b.handoffOrderVnd) || (b.handoffOrderVnd as number) < 0 || (b.handoffOrderVnd as number) > 10_000_000_000) bad('Ngưỡng đơn hàng không hợp lệ');
    else out.handoffOrderVnd = b.handoffOrderVnd;
  }
  if (b.dailyBudgetUsd !== undefined) {
    const v = b.dailyBudgetUsd;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > BUDGET_MAX_USD) bad(`Trần chi tiêu ngày từ 0 đến ${BUDGET_MAX_USD} USD`);
    out.dailyBudgetUsd = Math.round((v as number) * 100) / 100;
  }
  if (b.bannedPhrases !== undefined) {
    if (!Array.isArray(b.bannedPhrases)) bad('Danh sách cấm phải là danh sách cụm từ');
    const list = [...new Set((b.bannedPhrases as unknown[]).map((p) => (typeof p === 'string' ? p.trim() : '')).filter(Boolean))];
    if (list.length > 200) bad('Tối đa 200 cụm từ cấm');
    if (list.some((p) => p.length > 200)) bad('Mỗi cụm từ cấm tối đa 200 ký tự');
    out.bannedPhrases = list;
  }
  if (b.brandVoice !== undefined) {
    if (typeof b.brandVoice !== 'string') bad('Giọng thương hiệu phải là chữ');
    const v = (b.brandVoice as string).replace(/\r\n/g, '\n').trim();
    if (v.length > BRAND_VOICE_MAX) bad(`Giọng thương hiệu tối đa ${BRAND_VOICE_MAX} ký tự`);
    out.brandVoice = v;
  }
  if (!Object.keys(out).length) bad('Không có gì để lưu');
  return out;
}

/** Lưu cài đặt chung (owner / admin). Bật bộ AI lần đầu → dòng agent_settings mới (mặc định: chạy bóng). */
export async function updateAiSettings(user: StaffUser, body: unknown, deps: AiSettingsDeps = {}) {
  if (!isAdmin(user)) throw new AgentBridgeError(403, 'Chỉ chủ tài khoản hoặc quản trị được đổi cài đặt AI');
  const db = deps.db ?? prisma;
  const patch = validateSettingsPatch(body);
  const before = await db.agentSettings.findUnique({ where: { orgId: user.orgId } });
  const from = settingsView(before ?? DEFAULT_AGENT_SETTINGS) as Record<string, unknown>;
  await db.agentSettings.upsert({
    where: { orgId: user.orgId },
    create: { orgId: user.orgId, ...(patch as object), updatedBy: user.id },
    update: { ...(patch as object), updatedBy: user.id },
  });
  const changed = Object.keys(patch).filter((k) => JSON.stringify(from[k]) !== JSON.stringify(patch[k]));
  logActivity({
    orgId: user.orgId, userId: user.id, action: 'ai_settings_update', entityType: 'agent_settings', entityId: user.orgId,
    details: { changed, ...Object.fromEntries(changed.filter((k) => k !== 'bannedPhrases' && k !== 'brandVoice').map((k) => [k, { from: from[k], to: patch[k] }])), ...(changed.includes('bannedPhrases') ? { bannedPhrasesCount: (patch.bannedPhrases as string[]).length } : {}), ...(changed.includes('brandVoice') ? { brandVoiceLength: (patch.brandVoice as string).length } : {}) },
  });
  deps.emit?.(user.orgId, 'agent:settings', { changed });
  return getAiSettings(user, deps);
}

export interface AutonomyCell { channelAccountId: string; intent: string; autoSend: boolean }

/** Body bảng mức tự chủ → { threshold, cells }. Sai → 400. Thuần. */
export function validateAutonomyPatch(body: unknown): { threshold: number | null; cells: AutonomyCell[] } {
  const b = (body ?? {}) as Record<string, unknown>;
  let threshold: number | null = null;
  if (b.threshold !== undefined) {
    if (typeof b.threshold !== 'number' || !Number.isFinite(b.threshold) || b.threshold < THRESHOLD_MIN || b.threshold > THRESHOLD_MAX) {
      throw new AgentBridgeError(400, `Ngưỡng độ tự tin từ ${THRESHOLD_MIN * 100}% đến ${THRESHOLD_MAX * 100}%`);
    }
    threshold = Math.round(b.threshold * 100) / 100;
  }
  const cells: AutonomyCell[] = [];
  if (b.cells !== undefined) {
    if (!Array.isArray(b.cells) || b.cells.length > 500) throw new AgentBridgeError(400, 'cells phải là danh sách (tối đa 500 ô)');
    for (const c of b.cells as Record<string, unknown>[]) {
      if (!c || typeof c.channelAccountId !== 'string' || typeof c.intent !== 'string' || typeof c.autoSend !== 'boolean') {
        throw new AgentBridgeError(400, 'Mỗi ô cần channelAccountId, intent, autoSend');
      }
      if (!(AUTO_SEND_INTENTS as readonly string[]).includes(c.intent)) {
        throw new AgentBridgeError(400, `Ý định "${INTENT_LABEL[c.intent] ?? c.intent}" không bật tự gửi được`);
      }
      cells.push({ channelAccountId: c.channelAccountId, intent: c.intent, autoSend: c.autoSend });
    }
  }
  if (threshold === null && !cells.length) throw new AgentBridgeError(400, 'Không có gì để lưu');
  return { threshold, cells };
}

/**
 * Lưu bảng mức tự chủ. Bật ô mới → chỉ owner, và kênh phải qua đủ điều kiện (eval, chạy bóng, kênh hoạt động, không
 * phải Zalo cá nhân). Tắt → owner / admin. Ngưỡng áp cho mọi ô. Mức của kênh = 1 nếu còn ít nhất một ô bật, không thì 0.
 */
export async function updateAutonomy(user: StaffUser, body: unknown, deps: AiSettingsDeps = {}) {
  if (!isAdmin(user)) throw new AgentBridgeError(403, 'Chỉ chủ tài khoản hoặc quản trị được đổi mức tự chủ');
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const { threshold, cells } = validateAutonomyPatch(body);
  const orgId = user.orgId;

  const ids = [...new Set(cells.map((c) => c.channelAccountId))];
  const [accounts, current] = await Promise.all([
    ids.length ? db.channelAccount.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, type: true, status: true, displayName: true } }) : Promise.resolve([]),
    db.agentIntentPolicy.findMany({ where: { orgId }, select: { channelAccountId: true, intent: true, autoSend: true, minConfidence: true } }),
  ]);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const isOn = (ch: string, i: string) => current.some((p) => p.channelAccountId === ch && p.intent === i && p.autoSend);

  const turningOn = cells.filter((c) => c.autoSend && !isOn(c.channelAccountId, c.intent));
  const problems: string[] = [];
  for (const c of cells) {
    const a = accById.get(c.channelAccountId);
    if (!a) throw new AgentBridgeError(404, 'Không tìm thấy kênh');
    if (a.type === 'zalo_personal') throw new AgentBridgeError(422, 'Zalo cá nhân luôn chỉ soạn nháp — không bật tự gửi được');
  }
  if (turningOn.length) {
    if (!isOwner(user)) throw new AgentBridgeError(403, 'Chỉ chủ tài khoản được bật tự gửi');
    const dnaSince = await dnaActivatedAt(db, orgId);
    const ev = evalGate(await latestEval(db, orgId), now, dnaSince);
    if (!ev.ok) problems.push(ev.reason!);
    const shadow = await shadowStats(db, orgId, now, dnaSince);
    for (const id of new Set(turningOn.map((c) => c.channelAccountId))) {
      const a = accById.get(id)!;
      const name = `${CHANNEL_LABEL[a.type] ?? a.type}${a.displayName ? ` · ${a.displayName}` : ''}`;
      if (a.status !== 'active') problems.push(`${name}: kênh đang không hoạt động`);
      const sg = shadowGate(shadow.get(id));
      if (!sg.ok) problems.push(`${name}: ${sg.reason}`);
    }
    if (problems.length) throw new AgentBridgeError(422, `Chưa bật tự gửi được — ${[...new Set(problems)].join('; ')}`);
  }

  const touched = new Set<string>();
  await db.$transaction(async (tx) => {
    for (const c of cells) {
      const old = current.find((p) => p.channelAccountId === c.channelAccountId && p.intent === c.intent);
      if (!old && !c.autoSend) continue; // không có dòng = không tự gửi — khỏi tạo dòng tắt
      await tx.agentIntentPolicy.upsert({
        where: { channelAccountId_intent: { channelAccountId: c.channelAccountId, intent: c.intent } },
        create: { orgId, channelAccountId: c.channelAccountId, intent: c.intent, autoSend: c.autoSend, minConfidence: threshold ?? old?.minConfidence ?? DEFAULT_THRESHOLD, updatedBy: user.id },
        update: { autoSend: c.autoSend, ...(threshold !== null ? { minConfidence: threshold } : {}), updatedBy: user.id },
      });
      touched.add(c.channelAccountId);
    }
    if (threshold !== null) await tx.agentIntentPolicy.updateMany({ where: { orgId }, data: { minConfidence: threshold } });
    for (const id of touched) {
      const anyOn = await tx.agentIntentPolicy.count({ where: { channelAccountId: id, autoSend: true } });
      await tx.channelAccount.update({ where: { id }, data: { autonomyLevel: anyOn ? 1 : 0 } });
    }
  });

  const on = turningOn.map((c) => `${c.channelAccountId}:${c.intent}`);
  const off = cells.filter((c) => !c.autoSend && isOn(c.channelAccountId, c.intent)).map((c) => `${c.channelAccountId}:${c.intent}`);
  logActivity({
    orgId, userId: user.id, action: 'ai_autonomy_update', entityType: 'agent_settings', entityId: orgId,
    details: { on, off, ...(threshold !== null ? { threshold } : {}) },
  });
  deps.emit?.(orgId, 'agent:settings', { changed: ['autonomy'] });
  return getAiSettings(user, deps);
}

/** Bộ AI ghi kết quả một lần chạy eval (bước 12) — route nội bộ. Ghi vào nhật ký hệ thống, không thêm bảng. */
export function validateEvalReport(body: unknown): { orgId: string; details: Record<string, unknown> } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.orgId !== 'string' || !b.orgId || b.orgId.length > 100) throw new AgentBridgeError(400, 'Thiếu orgId');
  if (typeof b.score !== 'number' || !Number.isFinite(b.score) || b.score < 0 || b.score > 1) throw new AgentBridgeError(400, 'score từ 0 đến 1');
  if (!Number.isInteger(b.total) || (b.total as number) < 1 || (b.total as number) > 100_000) throw new AgentBridgeError(400, 'total phải là số tình huống ≥ 1');
  if (!Number.isInteger(b.passed) || (b.passed as number) < 0 || (b.passed as number) > (b.total as number)) throw new AgentBridgeError(400, 'passed từ 0 đến total');
  const str = (k: string, n: number) => (b[k] === undefined || b[k] === null ? null : typeof b[k] === 'string' ? (b[k] as string).slice(0, n) : (() => { throw new AgentBridgeError(400, `${k} phải là chữ`); })());
  const ranAt = b.ranAt === undefined ? null : typeof b.ranAt === 'string' && !Number.isNaN(Date.parse(b.ranAt)) ? new Date(b.ranAt).toISOString() : (() => { throw new AgentBridgeError(400, 'ranAt phải là thời điểm ISO'); })();
  return {
    orgId: b.orgId,
    details: { score: b.score, total: b.total, passed: b.passed, suite: str('suite', 100), model: str('model', 100), note: str('note', 300), ...(ranAt ? { ranAt } : {}) },
  };
}

export async function recordEval(body: unknown, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const { orgId, details } = validateEvalReport(body);
  const org = await db.organization.findUnique({ where: { id: orgId }, select: { id: true } });
  if (!org) throw new AgentBridgeError(404, 'Không tìm thấy tổ chức');
  const row = await db.activityLog.create({
    data: { orgId, actorType: 'system', systemSource: 'omnichat_eval', category: 'automation', action: EVAL_ACTION, entityType: 'agent_settings', entityId: orgId, details: details as object },
    select: { id: true, createdAt: true },
  });
  return { id: row.id, eval: evalOf(details, row.createdAt) };
}
