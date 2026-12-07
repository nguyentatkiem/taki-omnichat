import { z } from "zod";
import { defaultVideoSkill } from "./video-default.ts";
import { activeDna, audit, bizSettings, byId, emit, isKilled, q, update, type Row } from "@dotaka/db";
import { AppError, logger, nowIso } from "@dotaka/shared";
import { linkCommentSettings } from "./link-product.ts";
import { channelPositioning, mainChannelFor, positioningBrief, takeNextTopic } from "./channel-positioning.ts";
import { createGoal } from "./runtime.ts";
import { decideApproval } from "./approvals.ts";
import { makeVideoFromScript, planVideoFromScript } from "./script-video.ts";
import { notifyTelegramChats } from "./telegram-assistant.ts";
import { spokespersonOf } from "./dna-intake.ts";
import { videoSpec } from "./video-spec.ts";
import { engineOf } from "./creative.ts";
import { fetchAiNews, type NewsItem } from "./ai-news.ts";
import { reschedulePublishJob } from "./publishing.ts";
import { flowBrowserStatus } from "./flow-browser.ts";
import { MAX_VIDEO_ATTEMPTS, exhaustedScripts, isClaudeLimitError, isFlowEnvError, scriptVideoFailures, videoAttemptsExhausted } from "./video-attempts.ts";
import { VIRAL_DEFAULTS, ViralLoopCfg, nextViralSeries, splitSeries, syncViralViews, viralBrief, viralPending, viralSourceDetail, viralStatus } from "./viral-loop.ts";

/**
 * LÁI TỰ ĐỘNG (theo mẫu Affiliate Agentic AI, chỉnh cho doanh nghiệp đào tạo / dịch vụ):
 * Sếp cấu hình 1 lần → hệ thống tự giữ đủ "đường ống" nội dung cho từng nền tảng:
 *   khóa học / sản phẩm trong DNA (chia bài theo kết quả thật: đơn → lead → điểm bài)
 *   → chiến dịch "weekly_content" (brief → kế hoạch nội dung → bài / kịch bản) + khuôn hay từ Trinh sát nội dung
 *   → video (Video tự động miễn phí nếu chọn; Flow tốn tín dụng luôn chờ Sếp bấm) → SẾP DUYỆT ĐĂNG → đăng kênh chính
 *   → chấm điểm bài → đề xuất chạy ads bài thắng (chờ Sếp) → chăm khách / chat.
 * Chỉ NỐI các phần có sẵn (createGoal, schedulePublish, makeVideoFromScript, nurture) — không có đường tắt.
 * Không bao giờ vượt cổng ĐỎ: đăng công khai, chạy quảng cáo, sửa DNA/giá luôn chờ Sếp.
 */

export const AUTOPILOT_PLATFORMS = ["facebook", "instagram", "tiktok"] as const;
export type AutopilotPlatform = (typeof AUTOPILOT_PLATFORMS)[number];
/** Mỗi chiến dịch tự động lên kế hoạch 3 nội dung cho 1 nền tảng. */
export const CONTENT_PER_GOAL = 3;
/** Chiến dịch "đang làm" quá số ngày này mà chưa ra bài → coi là kẹt (không tính vào độ phủ, báo Sếp). */
const STALE_GOAL_DAYS = 3;
const DAY = 86400_000;
export const PLATFORM_NAME: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok" };

/** Website nhận bài SEO tự động: tên miền, số bài mỗi tuần, skill SEO agent phải theo cho đúng website đó. */
const SeoSiteCfg = z.object({
  site: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/, "Tên miền dạng taki.vn (không có https://)"),
  perWeek: z.number().int().min(0, "Ít nhất 0 bài/tuần").max(35, "Tối đa 35 bài/tuần (5 bài/ngày)"),
  skills: z.array(z.string().trim().min(1).max(80)).max(5).default([]),
  /** Tỉ lệ bài TIN TỨC AI (0 đến 1); phần còn lại là bài KIẾN THỨC. Tin tức cần có tin thật trong brief, thiếu thì làm bài kiến thức. */
  newsShare: z.number().min(0).max(1).default(0.5),
});
const PlatformCfg = z.object({ platform: z.enum(AUTOPILOT_PLATFORMS), postsPerDay: z.number().int().min(1, "Ít nhất 1 bài/ngày").max(5, "Tối đa 5 bài/ngày") });
export const AutopilotSettingsSchema = z.object({
  enabled: z.boolean(),
  platforms: z.array(PlatformCfg).max(3)
    .refine((a) => new Set(a.map((p) => p.platform)).size === a.length, "Mỗi nền tảng chỉ chọn 1 lần"),
  /** Key khóa học / sản phẩm (DNA) xoay vòng; rỗng = mọi sản phẩm trong DNA. */
  products: z.array(z.string().trim().min(1).max(64)).max(50),
  /** Giữ sẵn nội dung cho bao nhiêu ngày tới. */
  cadence: z.number().int().min(1).max(7),
  /**
   * free_auto = kịch bản đạt + đã duyệt → Video tự động (miễn phí) tự làm; Flow (tốn tín dụng) luôn chờ Sếp bấm.
   * flow_auto = như free_auto và CẢ video Flow cũng tự làm (tốn tín dụng Flow của Sếp) — Sếp chọn khi muốn chạy hoàn toàn tự động.
   */
  videoMode: z.enum(["flow_auto", "free_auto", "suggest", "none"]),
  /** video = mọi nội dung của chiến dịch tự động là kịch bản video (không bài viết, không bài SEO); mixed = bài viết + video như trước. */
  contentFormat: z.enum(["video", "mixed"]),
  /** Lấy khuôn nội dung đang thắng của kênh đối thủ (Trinh sát nội dung, đã Decode) làm gợi ý cho chiến dịch. */
  useScout: z.boolean(),
  /** Kế hoạch nội dung (không có ngân sách ads) đạt chấm điểm → tự chạy tiếp, không chờ Sếp. */
  autoStrategy: z.boolean(),
  /** Bài / kịch bản của chiến dịch tự động LUÔN chờ Sếp duyệt (bỏ qua mức tự chủ của agent). */
  approvalGate: z.boolean(),
  postWhenApproved: z.enum(["next_slot", "now"]),
  /** Trần số chiến dịch tự tạo trong 24 giờ (cả mọi nền tảng). */
  maxGoalsPerDay: z.number().int().min(1).max(20),
  /** Báo Ngân Nguyệt trên Telegram khi mở chiến dịch mới / có việc cần Sếp. */
  notifyTelegram: z.boolean(),
  /** Tỉ trọng Sếp ghim cho từng khóa học (%, 0 = tạm không đăng); không ghim → chia tự động theo kết quả. */
  productWeights: z.record(z.string().trim().min(1).max(64), z.number().int().min(0).max(100)),
  /**
   * Kênh vệ tinh chạy LUỒNG RIÊNG (id kênh): mỗi kênh có chiến dịch, đủ postsPerDay của nền tảng, viết theo định vị + hàng đợi
   * chủ đề của chính kênh đó (DNA vẫn là sự thật về sản phẩm, giá, cam kết) và chỉ đăng lên kênh đó. Rỗng = như trước.
   */
  satellites: z.array(z.string().trim().min(1).max(64)).max(20),
  /** Khi đã có kênh vệ tinh: false = KHÔNG chạy luồng chính (các kênh còn lại như AI Scale Up không nhận video tự động). */
  mainLane: z.boolean().default(true),
  /** Bài SEO website: mỗi website tối đa 1 bài mới mỗi ngày đến đủ perWeek trong 7 ngày; bài đăng lên kênh website trùng tên miền. */
  seoSites: z.array(SeoSiteCfg).max(5).refine((a) => new Set(a.map((x) => x.site)).size === a.length, "Mỗi website chỉ chọn 1 lần"),
  /**
   * Bài SEO làm DƯ trước: số bài đã viết mà chưa đăng của mỗi website còn dưới `min` ngày đăng → mỗi ngày viết thêm perWeek/7 bài
   * (không mở một lèo) cho tới đủ `max` ngày; bài dư
   * đăng đều theo nhịp perWeek của website (không dồn). max = 0 → tắt (1 bài/ngày/website như cũ).
   */
  seoAhead: z.object({ min: z.number().int().min(0).max(14), max: z.number().int().min(0).max(14) })
    .refine((a) => a.max === 0 || a.min <= a.max, "Số ngày tối thiểu phải ≤ tối đa").default({ min: 0, max: 0 }),
  /**
   * Feedback loop viral theo tầng (viral-loop.ts): video của kênh có lượt xem vượt trội so với cả lứa → mở ngay chuỗi video nối tiếp
   * đúng chủ đề + công thức của video đó, ưu tiên làm và đăng trước; trong chuỗi lại chọn video vượt trội để mở tầng kế. Áp dụng mọi kênh.
   */
  viralLoop: ViralLoopCfg.default(VIRAL_DEFAULTS),
});
export type AutopilotSettings = z.infer<typeof AutopilotSettingsSchema>;
export const AutopilotSettingsPatch = AutopilotSettingsSchema.omit({ enabled: true }).partial();

export const AUTOPILOT_DEFAULTS: AutopilotSettings = {
  enabled: false,
  platforms: [{ platform: "facebook", postsPerDay: 1 }],
  products: [],
  cadence: 3,
  videoMode: "suggest",
  contentFormat: "video",
  useScout: true,
  autoStrategy: true,
  approvalGate: true,
  postWhenApproved: "next_slot",
  maxGoalsPerDay: 3,
  notifyTelegram: true,
  productWeights: {},
  satellites: [],
  mainLane: true,
  seoSites: [],
  seoAhead: { min: 0, max: 0 },
  viralLoop: VIRAL_DEFAULTS,
};

export type Coverage = {
  target: number; scheduled: number; publishedToday: number; awaiting: number; inProduction: number; waitingVideo: number; total: number;
  /** Chế độ 100% video: target / total đếm theo NGÀY (video làm hôm nay), không theo đường ống `cadence` ngày. */
  daily?: boolean;
};
export type AutopilotRun = {
  at: string; ran: boolean; reason?: "disabled" | "killed" | "quiet" | "no_products" | "no_platforms";
  message: string; created: { goalId: string; title: string; platform: string; product: string; reason?: string; scout?: string; channel?: string; viral?: boolean }[];
  autoApproved: number; videosStarted: number; coverage: Record<string, Coverage>; capReached?: boolean;
};

const settingsRow = (bizId: string): Row => (q.get<Row>("SELECT settings FROM biz WHERE id = ?", bizId)?.settings ?? {}) as Row;
function writeSettings(bizId: string, patch: Row) {
  update("biz", bizId, { settings: { ...settingsRow(bizId), ...patch } });
}

export function autopilotSettings(bizId: string): AutopilotSettings {
  const saved = (settingsRow(bizId).autopilot ?? {}) as Partial<AutopilotSettings>;
  const ok = AutopilotSettingsSchema.safeParse({ ...AUTOPILOT_DEFAULTS, ...saved });
  return ok.success ? ok.data : { ...AUTOPILOT_DEFAULTS, enabled: Boolean(saved.enabled) };
}
export function autopilotState(bizId: string): { lastRun: AutopilotRun | null } {
  return { lastRun: (settingsRow(bizId).autopilotState?.lastRun ?? null) as AutopilotRun | null };
}

/** Lưu cấu hình (KHÔNG đổi bật/tắt — dùng setAutopilotEnabled). */
export function saveAutopilotSettings(bizId: string, patch: unknown, actor: string): AutopilotSettings {
  const parsed = AutopilotSettingsPatch.parse(patch);
  // Zod 4 vẫn điền `.default()` cho trường vắng mặt kể cả sau `.partial()` (mainLane → true, seoAhead → 0/0): gửi mỗi `products`
  // từng ghi đè mainLane và seoAhead đã lưu. Chỉ giữ các khoá người gọi thực sự gửi.
  const given = new Set(patch && typeof patch === "object" ? Object.keys(patch) : []);
  const p = Object.fromEntries(Object.entries(parsed).filter(([k]) => given.has(k))) as typeof parsed;
  const next = AutopilotSettingsSchema.parse({ ...autopilotSettings(bizId), ...p });
  writeSettings(bizId, { autopilot: next });
  audit(bizId, actor, "autopilot.settings_changed", { type: "biz", id: bizId }, { changed: Object.keys(p) });
  emit(bizId, "autopilot.settings_changed", {});
  return next;
}

/** Bật / tạm dừng. Điều kiện trước khi bật kiểm ở API (autopilotPrerequisites) — hàm này chỉ ghi trạng thái. */
export function setAutopilotEnabled(bizId: string, enabled: boolean, actor: string): AutopilotSettings {
  const next = { ...autopilotSettings(bizId), enabled };
  writeSettings(bizId, { autopilot: next });
  audit(bizId, actor, enabled ? "autopilot.enabled" : "autopilot.paused", { type: "biz", id: bizId }, { platforms: next.platforms, cadence: next.cadence });
  emit(bizId, "autopilot.settings_changed", { enabled });
  return next;
}

// ---------------- Khóa học / sản phẩm xoay vòng ----------------
export function dnaProducts(bizId: string): Row[] {
  return ((activeDna(bizId)?.data?.products ?? []) as Row[])
    .map((p, i): Row => ({ ...p, key: String(p.key || p.name || `sp-${i + 1}`) }))
    .filter((p) => String(p.name ?? "").trim());
}
/** Khóa học Sếp chọn (theo thứ tự chọn); rỗng = mọi khóa học trong DNA. */
export function rotationProducts(bizId: string, s = autopilotSettings(bizId)): Row[] {
  const all = dnaProducts(bizId);
  if (!s.products.length) return all;
  return s.products.map((k) => all.find((p) => p.key === k)).filter(Boolean) as Row[];
}

// ---------------- Giờ VN ----------------
const vnDate = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const vnDayStart = (d: Date) => new Date(`${vnDate(d)}T00:00:00+07:00`);
export function inQuiet(bizId: string, d: Date) {
  const [start, end] = bizSettings(bizId).quietHours ?? [22, 7];
  const h = (d.getUTCHours() + 7) % 24;
  return start > end ? h >= start || h < end : h >= start && h < end;
}
/** Số tuần ISO (theo ngày VN) — dùng trong tên chiến dịch "tuần n". */
function isoWeek(d: Date): number {
  const t = new Date(`${vnDate(d)}T00:00:00Z`);
  const day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((t.getTime() - firstThu.getTime()) / DAY - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
}

// ---------------- Chia bài theo kết quả ----------------
/**
 * Khóa học nào được nhiều bài hơn: điểm = đơn (doanh thu) mỗi bài → lead mỗi bài → điểm chấm bài trung bình → chia đều,
 * tính trên bài đã đăng THẬT (bỏ bài mô phỏng) của chiến dịch tự động trong 14 ngày (ít bài → 30 ngày).
 * Làm mượt (thêm 2 "bài ảo" ở mức trung bình) để 1 lead may mắn không nuốt hết bài; mỗi khóa học giữ sàn thăm dò ≥ 20%
 * (nhiều khóa thì ≥ 1/n); khóa mới được tăng; Sếp ghim tỉ trọng thì dùng đúng số đó (0% = tạm không đăng).
 */
export const ALLOC_WINDOW_DAYS = 14;
export const ALLOC_FALLBACK_DAYS = 30;
export const EXPLORE_FLOOR = 0.2;
export const STALE_PRODUCT_DAYS = 9;
const PRIOR_POSTS = 2;
const NEW_PRODUCT_DAYS = 7;

export type AllocMetric = "money" | "leads" | "score" | "none";
export interface ProductStat { key: string; name: string; posts: number; money: number; orders: number; leads: number; scoreSum: number; scored: number }
export interface Allocation extends ProductStat { share: number; mode: "manual" | "exploit" | "explore" | "new" | "even"; reason: string }
export interface AllocationPlan { window: number; metric: AllocMetric; products: Allocation[]; notes: string[] }

export function productStats(bizId: string, products: Row[], days: number, now = new Date()): ProductStat[] {
  const since = new Date(now.getTime() - days * DAY).toISOString();
  const minConf = bizSettings(bizId).attributionMinConfidence;
  const out = new Map<string, ProductStat>(products.map((p) => [String(p.key), { key: String(p.key), name: String(p.name ?? p.key), posts: 0, money: 0, orders: 0, leads: 0, scoreSum: 0, scored: 0 }]));
  const posts = q.all<Row>(`SELECT p.id, json_extract(g.params, '$.autopilot.product') product FROM post p
    JOIN content_item ci ON ci.id = p.content_item_id JOIN goal g ON g.id = ci.goal_id
    WHERE p.biz_id = ? AND p.published_at >= ? AND p.published_at <= ? AND COALESCE(p.simulated, 0) = 0
      AND json_extract(g.params, '$.autopilot.product') IS NOT NULL`, bizId, since, now.toISOString());
  for (const p of posts) {
    const st = out.get(String(p.product));
    if (!st) continue;
    st.posts++;
    const convs = q.all<Row>("SELECT DISTINCT conversation_id FROM attribution_link WHERE post_id = ? AND confidence >= ?", p.id, minConf).map((r) => r.conversation_id);
    if (convs.length) {
      const ph = convs.map(() => "?").join(",");
      st.leads += q.scalar<number>(`SELECT COUNT(*) FROM lead WHERE biz_id = ? AND conversation_id IN (${ph})`, bizId, ...convs) ?? 0;
      const o = q.get<Row>(`SELECT COUNT(*) n, COALESCE(SUM(total), 0) s FROM orders WHERE biz_id = ? AND conversation_id IN (${ph}) AND status NOT IN ('cancelled','refunded','returned')`, bizId, ...convs);
      st.orders += Number(o?.n ?? 0); st.money += Number(o?.s ?? 0);
    }
    const sc = q.get<Row>("SELECT score FROM post_score WHERE post_id = ? AND low_data = 0 ORDER BY computed_at DESC LIMIT 1", p.id);
    if (sc) { st.scoreSum += Number(sc.score); st.scored++; }
  }
  return [...out.values()];
}

const valueOf = (s: ProductStat, m: AllocMetric) => (m === "money" ? s.money : m === "leads" ? s.leads : m === "score" ? s.scoreSum : 0);
const unitsOf = (s: ProductStat, m: AllocMetric) => (m === "score" ? s.scored : s.posts);
const pctText = (x: number) => `${Math.round(x * 100)}%`;
const fmt = (x: number) => (Math.round(x * 10) / 10).toLocaleString("vi-VN");
const vndText = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

/** Chia tỉ trọng theo điểm, có sàn thăm dò (floor[i]) — bên chạm sàn được giữ ở sàn, phần còn lại chia theo điểm. */
export function sharesWithFloor(scores: number[], floors: number[]): { share: number[]; floored: boolean[] } {
  const n = scores.length;
  const share = new Array<number>(n).fill(0);
  const floored = new Array<boolean>(n).fill(false);
  if (!n) return { share, floored };
  const sumFloors = floors.reduce((a, b) => a + b, 0);
  if (sumFloors >= 1) return { share: floors.map((f) => f / sumFloors), floored: floored.fill(true) };
  for (let iter = 0; iter <= n; iter++) {
    const free = scores.map((_, i) => i).filter((i) => !floored[i]);
    const mass = 1 - floors.reduce((a, f, i) => a + (floored[i] ? f : 0), 0);
    const tot = free.reduce((a, i) => a + scores[i], 0);
    for (const i of free) share[i] = tot > 0 ? (mass * scores[i]) / tot : mass / free.length;
    for (let i = 0; i < n; i++) if (floored[i]) share[i] = floors[i];
    const below = free.filter((i) => share[i] < floors[i] - 1e-9);
    if (!below.length) break;
    for (const i of below) floored[i] = true;
  }
  return { share, floored };
}

/** Bức tranh chia bài (chỉ đọc): tỉ trọng + lý do từng khóa học. */
export function allocationPlan(bizId: string, products: Row[], weights: Record<string, number> = {}, now = new Date()): AllocationPlan {
  let window = ALLOC_WINDOW_DAYS;
  let stats = productStats(bizId, products, window, now);
  if (stats.reduce((a, s) => a + s.posts, 0) < 2 * Math.max(3, products.length)) {
    window = ALLOC_FALLBACK_DAYS;
    stats = productStats(bizId, products, window, now);
  }
  const tot = (f: (s: ProductStat) => number) => stats.reduce((a, s) => a + f(s), 0);
  const metric: AllocMetric = tot((s) => s.orders) >= 2 && tot((s) => s.money) > 0 ? "money"
    : tot((s) => s.leads) >= 3 ? "leads" : tot((s) => s.scored) >= 3 ? "score" : "none";
  const notes: string[] = [];

  const manual = stats.filter((s) => Number.isFinite(weights[s.key]));
  const auto = stats.filter((s) => !Number.isFinite(weights[s.key]));
  let manualSum = manual.reduce((a, s) => a + weights[s.key] / 100, 0);
  const manualScale = manualSum > 1 ? 1 / manualSum : 1;
  manualSum = Math.min(1, manualSum);
  const autoMass = auto.length ? 1 - manualSum : 0;
  if (!auto.length && manualSum < 1 && manualSum > 0) notes.push("Tổng tỉ trọng ghim chưa đủ 100% — chia lại theo tỉ lệ đã ghim");

  const totUnits = stats.reduce((a, s) => a + unitsOf(s, metric), 0);
  const mean = totUnits ? tot((s) => valueOf(s, metric)) / totUnits : 0;
  const firstGoal = (key: string) => q.get<Row>("SELECT MIN(created_at) at FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.product') = ?", bizId, key)?.at as string | null;
  const isNew = (s: ProductStat) => {
    if (s.posts > 0) return false;
    const at = firstGoal(s.key);
    return !at || now.getTime() - Date.parse(at) < NEW_PRODUCT_DAYS * DAY;
  };
  const rates = auto.map((s) => (metric === "none" ? 1 : (valueOf(s, metric) + PRIOR_POSTS * mean) / (unitsOf(s, metric) + PRIOR_POSTS)));
  const n = auto.length;
  const baseFloor = n ? Math.min(EXPLORE_FLOOR, 1 / n) : 0;
  const newFlags = auto.map(isNew);
  const floors = auto.map((_, i) => (newFlags[i] ? Math.max(baseFloor, Math.min(0.5, 1 / n)) : baseFloor));
  const { share, floored } = sharesWithFloor(rates, floors);
  const best = Math.max(0, ...auto.map((s, i) => (s.posts ? rates[i] : 0)));

  const perPost = (s: ProductStat) => {
    if (!s.posts) return "chưa có bài đăng";
    if (metric === "money") return `${vndText(s.money / s.posts)} doanh thu/bài`;
    if (metric === "leads") return `${fmt(s.leads / s.posts)} lead/bài`;
    if (metric === "score") return s.scored ? `điểm bài TB ${Math.round(s.scoreSum / s.scored)}` : "chưa có điểm bài";
    return `${s.posts} bài`;
  };
  const rows: Allocation[] = [];
  for (const s of manual) {
    const w = (weights[s.key] / 100) * manualScale;
    rows.push({ ...s, share: !auto.length && manualSum > 0 ? w / manualSum : w, mode: "manual",
      reason: weights[s.key] === 0 ? "Sếp ghim 0% — tạm không đăng" : `Sếp ghim ${weights[s.key]}%${metric !== "none" ? ` · ${perPost(s)}` : ""}` });
  }
  auto.forEach((s, i) => {
    let mode: Allocation["mode"]; let reason: string;
    if (newFlags[i] && floored[i]) { mode = "new"; reason = "Khóa học mới — đang thăm dò"; }
    else if (metric === "none") { mode = "even"; reason = `Chưa đủ số liệu ${window} ngày — chia đều`; }
    else if (floored[i]) { mode = "explore"; reason = `Đang thăm dò (giữ tối thiểu ${pctText(floors[i] * autoMass)}) · ${perPost(s)}`; }
    else if (s.posts && rates[i] >= best - 1e-9) { mode = "exploit"; reason = `Hiệu quả nhất ${window} ngày (${perPost(s)})`; }
    else { mode = "exploit"; reason = `${perPost(s)} trong ${window} ngày`; }
    rows.push({ ...s, share: share[i] * autoMass, mode, reason });
  });
  rows.sort((a, b) => products.findIndex((p) => p.key === a.key) - products.findIndex((p) => p.key === b.key));
  return { window, metric, products: rows, notes };
}

/**
 * Khóa học cho chiến dịch kế tiếp trên 1 nền tảng:
 *  1. Khóa (tỉ trọng > 0) lâu nhất chưa có chiến dịch tự động nào ≥ STALE_PRODUCT_DAYS (hoặc chưa từng) → chọn ngay.
 *  2. Còn lại: bên "thiếu phần" nhất so với tỉ trọng (tỉ trọng × tổng chiến dịch 14 ngày trên nền tảng − số đã có).
 */
export function pickProduct(bizId: string, platform: string, products: Row[], plan: AllocationPlan, now = new Date()): Row | undefined {
  const live = plan.products.filter((a) => a.share > 1e-9);
  if (!live.length) return undefined;
  const byKey = (k: string) => products.find((p) => p.key === k);
  const lastAt = (k: string) => q.get<Row>("SELECT MAX(created_at) at FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.product') = ?", bizId, k)?.at as string | null;
  const stale = live.map((a) => ({ a, at: lastAt(a.key) }))
    .filter((x) => !x.at || now.getTime() - Date.parse(x.at) >= STALE_PRODUCT_DAYS * DAY)
    .sort((x, y) => (x.at ? Date.parse(x.at) : 0) - (y.at ? Date.parse(y.at) : 0));
  if (stale.length) return byKey(stale[0].a.key);
  const since = new Date(now.getTime() - ALLOC_WINDOW_DAYS * DAY).toISOString();
  const counts = new Map(q.all<Row>(`SELECT json_extract(params, '$.autopilot.product') k, COUNT(*) n FROM goal WHERE biz_id = ?
    AND json_extract(params, '$.autopilot.platform') = ? AND created_at >= ? GROUP BY k`, bizId, platform, since).map((r) => [String(r.k), Number(r.n)]));
  const total = live.reduce((a, x) => a + (counts.get(x.key) ?? 0), 0) + 1;
  let best: Allocation | undefined; let bestGap = -Infinity;
  for (const a of live) {
    const gap = a.share * total - (counts.get(a.key) ?? 0);
    if (gap > bestGap + 1e-9) { best = a; bestGap = gap; }
  }
  return best ? byKey(best.key) : undefined;
}
export function autopilotAllocation(bizId: string, s = autopilotSettings(bizId), now = new Date()) {
  return allocationPlan(bizId, rotationProducts(bizId, s), s.productWeights, now);
}

// ---------------- Kênh vệ tinh: mỗi kênh một luồng ----------------
/**
 * Luồng nội dung của 1 nền tảng: luồng chính (channelId = null — kênh đăng chính như trước) hoặc 1 kênh vệ tinh Sếp chọn.
 * `exclude` = kênh vệ tinh của nền tảng — luồng chính không đếm, không đăng sang chúng. `split` = nền tảng có kênh vệ tinh.
 */
export type Lane = { key: string; platform: AutopilotPlatform; channelId: string | null; name: string; exclude: string[]; split: boolean };

/** Kênh đang bật (chưa gỡ) của nền tảng — cùng thứ tự với kênh đăng mặc định. */
function liveChannels(bizId: string, platform: string): Row[] {
  return q.all<Row>(`SELECT * FROM channel WHERE biz_id = ? AND platform = ? AND enabled = 1 AND json_extract(meta, '$.removedAt') IS NULL
    ORDER BY COALESCE(json_extract(meta, '$.isDefault'), 0) DESC, created_at`, bizId, platform);
}

export function autopilotLanes(bizId: string, s = autopilotSettings(bizId)): Lane[] {
  const pick = new Set(s.satellites);
  const out: Lane[] = [];
  for (const { platform } of s.platforms) {
    const live = liveChannels(bizId, platform);
    const sats = live.filter((c) => pick.has(c.id));
    const exclude = sats.map((c) => String(c.id));
    const split = sats.length > 0;
    // Mọi kênh của nền tảng đều là vệ tinh → không còn luồng chính.
    // Sếp tắt luồng chính → chỉ các kênh vệ tinh nhận video (chưa có vệ tinh thì vẫn chạy luồng chính, kẻo không kênh nào chạy).
    if (!split || (live.length > sats.length && s.mainLane)) out.push({ key: platform, platform, channelId: null, name: PLATFORM_NAME[platform], exclude, split });
    for (const c of sats) out.push({ key: `${platform}#${c.id}`, platform, channelId: String(c.id), name: String(c.name), exclude: [], split });
  }
  return out;
}

/** Luồng của 1 nền tảng khi không truyền luồng cụ thể — luồng chính (hoặc như trước khi nền tảng chưa có kênh vệ tinh). */
const mainLane = (bizId: string, platform: string, s: AutopilotSettings): Lane =>
  autopilotLanes(bizId, s).find((l) => l.platform === platform && !l.channelId)
  ?? { key: platform, platform: platform as AutopilotPlatform, channelId: null, name: PLATFORM_NAME[platform] ?? platform, exclude: [], split: false };

/** Điều kiện SQL "nội dung thuộc luồng này" theo goal của nó (`goalExpr` = biểu thức ra goal_id). Nền tảng chưa tách luồng → không lọc. */
function laneGoalSql(lane: Lane, goalExpr: string): [string, unknown[]] {
  if (!lane.split) return ["", []];
  return [` AND COALESCE((SELECT json_extract(g.params, '$.autopilot.channelId') FROM goal g WHERE g.id = ${goalExpr}), '') = ?`, [lane.channelId ?? ""]];
}
/** Điều kiện SQL "kênh thuộc luồng này" (alias bảng channel = ch). */
function laneChannelSql(lane: Lane): [string, unknown[]] {
  if (lane.channelId) return [" AND ch.id = ?", [lane.channelId]];
  if (lane.exclude.length) return [` AND ch.id NOT IN (${lane.exclude.map(() => "?").join(",")})`, lane.exclude];
  return ["", []];
}

// ---------------- Độ phủ đường ống ----------------
const DEAD = "('rejected','blocked','failed','cancelled','expired')";
/**
 * Nội dung đã/đang có cho 1 nền tảng trong `cadence` ngày tới: đã lên lịch + đã đăng hôm nay + chờ duyệt
 * + đang được agent viết + video đang dựng + kịch bản đã duyệt chờ làm video.
 */
export function pipelineCoverage(bizId: string, platform: string, s = autopilotSettings(bizId), now = new Date(), lane: Lane = mainLane(bizId, platform, s)): Coverage {
  if (s.contentFormat === "video" && s.videoMode !== "none") return dailyVideoCoverage(bizId, platform, s, now, lane);
  const cfg = s.platforms.find((p) => p.platform === platform);
  const [chSql, chArgs] = laneChannelSql(lane);
  const [ciSql, ciArgs] = laneGoalSql(lane, "ci.goal_id");
  const target = (cfg?.postsPerDay ?? 0) * s.cadence;
  const until = new Date(now.getTime() + s.cadence * DAY).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString();
  const scheduled = q.scalar<number>(`SELECT COUNT(*) FROM publish_job pj JOIN channel ch ON ch.id = pj.channel_id
    WHERE pj.biz_id = ? AND ch.platform = ? AND pj.mode != 'draft' AND pj.status IN ('scheduled','posting','verifying') AND pj.scheduled_at <= ?${chSql}`, bizId, platform, until, ...chArgs) ?? 0;
  const publishedToday = q.scalar<number>(`SELECT COUNT(*) FROM post p JOIN channel ch ON ch.id = p.channel_id
    WHERE p.biz_id = ? AND ch.platform = ? AND p.published_at >= ? AND COALESCE(p.simulated, 0) = 0${chSql}`, bizId, platform, vnDayStart(now).toISOString(), ...chArgs) ?? 0;
  // Bài/video đã viết xong nhưng chưa lên lịch (đang chấm, chờ Sếp duyệt, vừa duyệt) + kịch bản chưa duyệt — 7 ngày gần đây.
  const awaiting = q.scalar<number>(`SELECT COUNT(*) FROM content_item ci WHERE ci.biz_id = ? AND ci.channel = ? AND ci.created_at >= ?
    AND ((ci.kind != 'video_script' AND ci.status IN ('in_review','awaiting_approval','approved','draft_on_channel'))
      OR (ci.kind = 'video_script' AND ci.status IN ('in_review','awaiting_approval')))
    AND NOT EXISTS (SELECT 1 FROM publish_job pj WHERE pj.content_item_id = ci.id AND pj.mode != 'draft')${ciSql}`, bizId, platform, weekAgo, ...ciArgs) ?? 0;
  // Chiến dịch tự động đang chạy (chưa kẹt): số nội dung dự kiến chưa viết ra.
  let inProduction = 0;
  const goals = q.all<Row>(`SELECT id, params FROM goal WHERE biz_id = ? AND status = 'active' AND json_extract(params, '$.autopilot.platform') = ? AND created_at >= ?
    ${lane.split ? "AND COALESCE(json_extract(params, '$.autopilot.channelId'), '') = ?" : ""}`,
    bizId, platform, new Date(now.getTime() - STALE_GOAL_DAYS * DAY).toISOString(), ...(lane.split ? [lane.channelId ?? ""] : []));
  for (const g of goals) {
    // Khâu nền (brief/kế hoạch) chết → chiến dịch không ra bài nữa: không tính "đang làm" (kẻo dừng tạo nội dung).
    if (q.scalar<number>(`SELECT COUNT(*) FROM task WHERE goal_id = ? AND agent_key IN ('brief','market_research','strategy') AND status IN ${DEAD}`, g.id)) continue;
    const strategy = q.get<Row>("SELECT status, output FROM task WHERE goal_id = ? AND agent_key = 'strategy'", g.id);
    const per = Number(g.params?.autopilot?.contentCount) || CONTENT_PER_GOAL; // chiến dịch cuối khối định dạng có thể < 3
    const planned = strategy?.status === "done" ? Math.min(per, ((strategy.output?.contentPlan ?? []) as unknown[]).length) : per;
    const produced = q.scalar<number>("SELECT COUNT(DISTINCT task_id) FROM content_item WHERE goal_id = ? AND task_id IS NOT NULL", g.id) ?? 0;
    const dead = q.scalar<number>(`SELECT COUNT(*) FROM task t WHERE t.goal_id = ? AND t.agent_key IN ('content','video_script') AND t.status IN ${DEAD}
      AND NOT EXISTS (SELECT 1 FROM content_item ci WHERE ci.task_id = t.id)`, g.id) ?? 0;
    inProduction += Math.max(0, planned - produced - dead);
  }
  const [cjSql, cjArgs] = laneGoalSql(lane, "(SELECT src.goal_id FROM content_item src WHERE src.id = cj.source_content_id)");
  inProduction += q.scalar<number>(`SELECT COUNT(*) FROM creative_job cj WHERE cj.biz_id = ? AND cj.status IN ('queued','running') AND json_extract(cj.input, '$.channels[0]') = ?${cjSql}`, bizId, platform, ...cjArgs) ?? 0;
  const waitingVideo = scriptsWaitingVideo(bizId, platform, now, lane);
  const total = scheduled + publishedToday + awaiting + inProduction + waitingVideo;
  return { target, scheduled, publishedToday, awaiting, inProduction, waitingVideo, total };
}
/**
 * Chế độ 100% video: video lên NHÁP trên Page (Sếp tự đăng trong Business Suite) nên hệ thống không thấy bài nào "đã đăng".
 * Đo theo đường ống thì nháp còn tính là "đang có" suốt 7 ngày → kênh đặt 1 video/ngày thực ra chỉ ra ~4 video/tuần.
 * Ở chế độ này đo theo NGÀY (giờ VN): mỗi kênh làm đúng `postsPerDay` video/ngày; kịch bản / video bị từ chối, lỗi được bù.
 * Còn ≥ 2 ngày việc đang chờ Sếp duyệt thì dừng tạo thêm (không chất đống khi không ai duyệt).
 */
function dailyVideoCoverage(bizId: string, platform: string, s: AutopilotSettings, now: Date, lane: Lane): Coverage {
  const target = s.platforms.find((p) => p.platform === platform)?.postsPerDay ?? 0;
  const since = new Date(Math.max(vnDayStart(now).getTime(), resetAt(bizId))).toISOString();
  const goals = q.all<Row>(`SELECT id, params FROM goal WHERE biz_id = ? AND status != 'cancelled' AND json_extract(params, '$.autopilot.key') IS NOT NULL
    AND json_extract(params, '$.autopilot.platform') = ? AND created_at >= ?${lane.split ? " AND COALESCE(json_extract(params, '$.autopilot.channelId'), '') = ?" : ""}`,
    bizId, platform, since, ...(lane.split ? [lane.channelId ?? ""] : []));
  let made = 0;
  for (const g of goals) {
    // Khâu nền (brief/kế hoạch) chết → chiến dịch không ra video nào: không tính, lượt sau mở chiến dịch khác bù.
    if (q.scalar<number>(`SELECT COUNT(*) FROM task WHERE goal_id = ? AND agent_key IN ('brief','market_research','strategy') AND status IN ${DEAD}`, g.id)) continue;
    const strategy = q.get<Row>("SELECT status, output FROM task WHERE goal_id = ? AND agent_key = 'strategy'", g.id);
    const per = Number(g.params?.autopilot?.contentCount) || CONTENT_PER_GOAL; // chiến dịch cuối khối định dạng có thể < 3
    const planned = strategy?.status === "done" ? Math.min(per, ((strategy.output?.contentPlan ?? []) as unknown[]).length) : per;
    const deadTasks = q.scalar<number>(`SELECT COUNT(*) FROM task t WHERE t.goal_id = ? AND t.agent_key IN ('content','video_script') AND t.status IN ${DEAD}
      AND NOT EXISTS (SELECT 1 FROM content_item ci WHERE ci.task_id = t.id)`, g.id) ?? 0;
    // Kịch bản bị từ chối / hết hạn, video bị từ chối (video mang goal_id của kịch bản gốc) → bù.
    const deadContent = q.scalar<number>(`SELECT COUNT(*) FROM content_item WHERE goal_id = ? AND status IN ${DEAD}`, g.id) ?? 0;
    // Kịch bản đã làm video lỗi đủ số lần (không tự thử lại nữa) cũng là chết → bù.
    made += Math.max(0, planned - deadTasks - deadContent - exhaustedScripts(g.id));
  }
  const [ciSql, ciArgs] = laneGoalSql(lane, "ci.goal_id");
  const awaiting = q.scalar<number>(`SELECT COUNT(*) FROM content_item ci WHERE ci.biz_id = ? AND ci.channel = ? AND ci.created_at >= ?
    AND ci.status IN ('in_review','awaiting_approval')${ciSql}`, bizId, platform, new Date(now.getTime() - 7 * DAY).toISOString(), ...ciArgs) ?? 0;
  const waitingVideo = scriptsWaitingVideo(bizId, platform, now, lane);
  const backlog = target > 0 && awaiting >= 2 * target;
  return { target, scheduled: 0, publishedToday: 0, awaiting, inProduction: made, waitingVideo, total: backlog ? Math.max(made, target) : made, daily: true };
}

/** Kịch bản video đã duyệt (14 ngày) chưa có video nào đang/đã làm từ nó — trừ kịch bản đã lỗi đủ số lần (không bao giờ tự ra video nữa). */
function scriptsWaitingVideo(bizId: string, platform: string | null, now = new Date(), lane?: Lane): number {
  const [ciSql, ciArgs] = lane ? laneGoalSql(lane, "ci.goal_id") : ["", []];
  return q.all<Row>(`SELECT ci.id FROM content_item ci WHERE ci.biz_id = ? AND ci.kind = 'video_script' AND ci.status = 'approved'
    ${platform ? "AND ci.channel = ?" : ""} AND ci.created_at >= ?
    AND NOT EXISTS (SELECT 1 FROM creative_job cj WHERE cj.source_content_id = ci.id AND cj.status NOT IN ('failed','cancelled','blocked'))${ciSql}`,
    ...[bizId, ...(platform ? [platform] : []), new Date(now.getTime() - 14 * DAY).toISOString(), ...ciArgs])
    .filter((r) => !videoAttemptsExhausted(String(r.id))).length;
}

// ---------------- Ý tưởng từ Trinh sát nội dung ----------------
/** Video đối thủ đã Decode, vượt trung vị kênh ≥ 2×, chưa chiến dịch tự động nào dùng — mới nhất trước. */
export function scoutIdea(bizId: string, platform: string): Row | null {
  const used = new Set(q.all<Row>("SELECT json_extract(params, '$.autopilot.scoutVideoId') v FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.scoutVideoId') IS NOT NULL", bizId).map((r) => String(r.v)));
  const rows = q.all<Row>(`SELECT * FROM research_video WHERE biz_id = ? AND decode IS NOT NULL AND COALESCE(multiple, 0) >= 2
    ORDER BY CASE WHEN platform = ? THEN 0 ELSE 1 END, COALESCE(decode_at, updated_at) DESC LIMIT 30`, bizId, platform);
  return rows.find((r) => !used.has(r.id)) ?? null;
}

// ---------------- Lưới an toàn: kế hoạch nội dung đạt chấm điểm ----------------
/**
 * Mục duyệt "Kế hoạch nội dung" (strategy) còn treo của chiến dịch tự động mà Review đã chấm "pass" → duyệt qua đúng
 * luồng decideApproval (lưới an toàn khi bật autoStrategy sau khi chiến dịch đã tạo). Không đụng bài/kịch bản/ads/đăng.
 */
export async function autoApproveStrategies(bizId: string): Promise<number> {
  if (!autopilotSettings(bizId).autoStrategy) return 0;
  const rows = q.all<Row>(`SELECT a.* FROM approval a JOIN task t ON t.id = a.subject_id JOIN goal g ON g.id = t.goal_id
    WHERE a.biz_id = ? AND a.status = 'pending' AND a.subject_type = 'task' AND t.agent_key = 'strategy' AND t.status = 'awaiting_approval'
      AND json_extract(g.params, '$.autopilot.key') IS NOT NULL AND g.budget_ads = 0`, bizId);
  let n = 0;
  for (const a of rows) {
    if (a.preview?.notPassed || a.preview?.escalated) continue;
    const review = a.review_score_id ? byId<Row>("review_score", a.review_score_id) : undefined;
    if (review?.verdict !== "pass") continue;
    try {
      await decideApproval(bizId, a.id, "approve", "Lái tự động: kế hoạch nội dung đã đạt chấm điểm Review", undefined, "autopilot");
      n++;
    } catch (e) {
      logger.warn("autopilot.auto_approve_failed", { approvalId: a.id, error: String(e) });
    }
  }
  return n;
}

// ---------------- Video tự động (miễn phí) ----------------
/** Kịch bản đã duyệt của chiến dịch tự động → Video tự động nếu không tốn tín dụng và đủ đầu vào. Flow chờ Sếp, trừ khi Sếp chọn flow_auto. */
const RETRY_COOLDOWN_MS = 3 * 3600_000;
/** Lỗi Flow lặp lại với MỌI kịch bản (hết tín dụng, bị chặn tự động hoá, chưa đăng nhập, chưa kết nối): thử tiếp chỉ tốn thêm lượt Claude. */
const FLOW_HALT_RE = /tín dụng|credit|PLATFORM_RISK|unusual activity|chặn|chưa đăng nhập|FLOW_NOT_LOGGED_IN|chưa kết nối|hết lượt|quota/i;

// Lỗi hết lượt Claude / lỗi máy Chrome Flow không tính vào số lần lỗi của kịch bản (video-attempts.ts).
export { isClaudeLimitError, isFlowEnvError };
/** Báo giờ mở lại nhưng không đọc được (vd. giới hạn tuần ghi cả ngày) → nghỉ ngắn rồi thử lại. */
const LIMIT_FALLBACK_MS = 3600_000;
/** Thời điểm (ms) Claude mở lại lượt, đọc từ "resets 6pm (Asia/Saigon)" — lần xuất hiện kế tiếp của giờ đó sau `endedMs`. */
export function claudeLimitResetMs(error: string, endedMs: number): number {
  const fallback = endedMs + LIMIT_FALLBACK_MS;
  const m = /resets?\s+(\d{1,2})(?::(\d{2}))?\s*([ap]m)\b\s*(?:\(([^)]+)\))?/i.exec(error);
  if (!m) return fallback;
  const hour = (Number(m[1]) % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0), minute = Number(m[2] ?? 0);
  if (Number(m[1]) > 12 || minute > 59) return fallback;
  try {
    const tz = m[4]?.trim() || "Asia/Ho_Chi_Minh";
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(endedMs)).map((x) => [x.type, Number(x.value)]));
    const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(endedMs / 1000) * 1000; // lệch múi giờ của tz tại lúc lỗi
    const dayStart = Math.floor((endedMs + offset) / 86_400_000) * 86_400_000; // 00:00 ngày địa phương (tính như UTC)
    let at = dayStart + (hour * 60 + minute) * 60_000 - offset;
    if (at <= endedMs) at += 86_400_000;
    return Number.isFinite(at) ? at : fallback;
  } catch { return fallback; }
}

/** Dừng làm video tự động khi lần làm Flow gần nhất bị chặn vì lý do dùng chung cho mọi video. Trả lý do, hoặc null nếu được chạy. */
export function videoStartHalt(bizId: string, now = Date.now()): string | null {
  const jobs = q.all<Row>("SELECT tool, status, error, ended_at FROM creative_job WHERE biz_id = ? AND status IN ('done','approved','rejected','drafted','failed','blocked') ORDER BY COALESCE(ended_at, created_at) DESC LIMIT 12", bizId);
  const last = jobs.find((j) => engineOf(String(j.tool)) === "flow");
  if (!last || !["failed", "blocked"].includes(String(last.status))) return null;
  const error = String(last.error ?? ""), endedMs = Date.parse(String(last.ended_at ?? ""));
  // Hết lượt Claude: dừng tới đúng giờ Claude báo mở lại.
  if (isClaudeLimitError(error)) return now < claudeLimitResetMs(error, endedMs) ? error.slice(0, 200) : null;
  if (now - endedMs > RETRY_COOLDOWN_MS) return null;
  return FLOW_HALT_RE.test(error) ? error.slice(0, 200) : null;
}
/** Kịch bản này đã làm video lỗi đủ số lần, hoặc vừa lỗi và đang nghỉ: không tạo việc mới để khỏi lặp vô ích. (Lần bị chặn vì hết lượt Claude không tính.) */
export function videoRetryBlocked(bizId: string, contentId: string, now = Date.now()): string | null {
  const jobs = scriptVideoFailures(contentId);
  if (jobs.length >= MAX_VIDEO_ATTEMPTS) return `đã lỗi ${jobs.length} lần`;
  if (jobs.length && now - Date.parse(String(jobs[0].ended_at ?? "")) < RETRY_COOLDOWN_MS) return "vừa lỗi, đang nghỉ trước khi thử lại";
  return null;
}

/**
 * Đang nghỉ 3 giờ vì Chrome Flow bị đăng xuất, mà Chrome Flow nay đã đăng nhập lại đúng hồ sơ của doanh nghiệp → làm video tiếp ngay
 * lượt này (không bắt Sếp chờ hết 3 giờ hay bấm "Chạy ngay").
 */
async function flowBackOnline(bizId: string): Promise<boolean> {
  const halt = videoStartHalt(bizId);
  if (!halt || !isFlowEnvError(halt)) return false;
  try {
    const st = await flowBrowserStatus();
    const dir = (bizSettings(bizId) as Row).flow?.chromeProfileDir;
    return st.accounts.length > 0 && (!dir || st.source?.dir === dir);
  } catch { return false; }
}

/** `force` (Sếp bấm "Chạy ngay"): thử lại luôn dù đang trong 3 giờ nghỉ — vd Sếp vừa đăng nhập lại Chrome Flow; còn lỗi thì việc bị chặn ngay ở bước kiểm tra, không tốn lượt. */
export function startFreeVideos(bizId: string, limit = 2, paid = false, force = false): number {
  const halt = paid && !force ? videoStartHalt(bizId) : null;
  if (halt) {
    // Báo 1 lần mỗi 3 giờ (lượt chạy 15 phút/lần, không để báo liên tục).
    const since = new Date(Date.now() - RETRY_COOLDOWN_MS).toISOString();
    if (!q.get("SELECT id FROM audit_log WHERE biz_id = ? AND event = 'autopilot.video_halted' AND at >= ?", bizId, since)) {
      audit(bizId, "autopilot", "autopilot.video_halted", { type: "biz", id: bizId }, { reason: halt });
      emit(bizId, "alert.raised", { level: "warning", text: `Lái tự động tạm dừng làm video Flow${isClaudeLimitError(halt) ? " tới khi Claude mở lại lượt" : " 3 giờ"}: ${halt}`, category: "video", key: "autopilot-video-halted", href: "/video-flow" });
    }
    return 0;
  }
  const rows = q.all<Row>(`SELECT ci.id, json_extract(g.params, '$.autopilot.contentFormat') fmt FROM content_item ci JOIN goal g ON g.id = ci.goal_id
    WHERE ci.biz_id = ? AND ci.kind = 'video_script' AND ci.status = 'approved' AND json_extract(g.params, '$.autopilot.key') IS NOT NULL AND g.status != 'cancelled'
      AND NOT EXISTS (SELECT 1 FROM creative_job cj WHERE cj.source_content_id = ci.id AND cj.status NOT IN ('failed','cancelled','blocked'))
    ORDER BY (json_extract(g.params, '$.autopilot.viral.seriesId') IS NOT NULL) DESC, COALESCE(json_extract(g.params, '$.autopilot.viral.sourceViews'), 0) DESC, ci.updated_at LIMIT 200`, bizId)
    // Bỏ kịch bản đã hết lượt thử TRƯỚC khi lấy: trước đây LIMIT 10 toàn kịch bản hết lượt → không video nào được khởi động suốt nhiều ngày.
    .filter((r) => !videoAttemptsExhausted(String(r.id)));
  let n = 0;
  for (const r of rows) {
    if (n >= limit) break;
    try {
      if (videoRetryBlocked(bizId, r.id)) continue;
      const plan = planVideoFromScript(bizId, r.id);
      // Flow (tốn tín dụng) chỉ tự làm cho kịch bản của chiến dịch "100% video" — kịch bản cũ theo chuẩn trước vẫn chờ Sếp bấm.
      if ((plan.paidCredits && (!paid || r.fmt !== "video")) || plan.missing.length || plan.job) continue;
      const res = makeVideoFromScript(bizId, r.id, "autopilot");
      if (!res.already) { n++; audit(bizId, "autopilot", "autopilot.video_started", { type: "content_item", id: r.id }, { jobId: res.jobId, tool: plan.tool }); }
    } catch (e) {
      logger.warn("autopilot.video_skip", { contentId: r.id, error: String(e) });
    }
  }
  return n;
}

// ---------------- Vòng chạy ----------------
const goalsCreatedSince = (bizId: string, since: Date, platform?: string, channelId?: string | null) => q.scalar<number>(
  `SELECT COUNT(*) FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.key') IS NOT NULL AND created_at >= ?${platform ? " AND json_extract(params, '$.autopilot.platform') = ?" : ""}${channelId !== undefined ? " AND COALESCE(json_extract(params, '$.autopilot.channelId'), '') = ?" : ""}`,
  ...[bizId, since.toISOString(), ...(platform ? [platform] : []), ...(channelId !== undefined ? [channelId ?? ""] : [])]) ?? 0;

/**
 * Chiến dịch VIDEO tính vào trần "chiến dịch/ngày": không tính bài SEO (website có nhịp riêng 1 bài/ngày) và không tính khối Sếp
 * bấm "Làm khối này ngay" — trước đây 8 bài SEO mở một lèo đã ăn hết trần 10, các kênh video còn lại bị khoá cả ngày.
 */
const videoGoalsCreatedSince = (bizId: string, since: Date) => q.scalar<number>(
  `SELECT COUNT(*) FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.key') IS NOT NULL AND created_at >= ?
    AND json_extract(params, '$.autopilot.seoSite') IS NULL AND COALESCE(json_extract(params, '$.autopilot.blockNow'), 0) = 0`,
  bizId, since.toISOString()) ?? 0;

/** Mốc "Đặt lại chiến dịch" gần nhất (ms): trần chiến dịch/ngày và chỉ tiêu video hôm nay đếm lại từ mốc này. */
const resetAt = (bizId: string) => Date.parse(String(settingsRow(bizId).autopilotResetAt ?? "")) || 0;

/**
 * Đặt lại chiến dịch tự động (Sếp đổi cấu hình và muốn chạy lại ngay, không chờ trần 24 giờ): huỷ mọi chiến dịch tự động
 * chưa xong cùng các việc CHƯA ra nội dung của chúng, rồi đếm trần "chiến dịch/ngày" và chỉ tiêu video hôm nay lại từ 0.
 * Không đụng nội dung đã viết, mục đang chờ duyệt, video, bài đã lên lịch / đã đăng.
 */
export function resetAutopilotCampaigns(bizId: string, actor: string, now = new Date()): { cancelled: number; tasks: number } {
  const goals = q.all<Row>("SELECT id FROM goal WHERE biz_id = ? AND status NOT IN ('done','cancelled') AND json_extract(params, '$.autopilot.key') IS NOT NULL", bizId);
  let tasks = 0;
  for (const g of goals) {
    for (const t of q.all<Row>("SELECT id FROM task WHERE goal_id = ? AND status IN ('pending','ready','running','revising')", g.id)) {
      update("task", t.id, { status: "cancelled", step: null });
      tasks++;
    }
    update("goal", g.id, { status: "cancelled" });
  }
  writeSettings(bizId, { autopilotResetAt: now.toISOString() });
  audit(bizId, actor, "autopilot.reset", { type: "biz", id: bizId }, { cancelled: goals.length, tasks });
  emit(bizId, "autopilot.ran", { ran: false, reason: "reset", created: 0 });
  return { cancelled: goals.length, tasks };
}

function recordRun(bizId: string, run: AutopilotRun) {
  writeSettings(bizId, { autopilotState: { lastRun: run } });
  emit(bizId, "autopilot.ran", { ran: run.ran, reason: run.reason ?? null, created: run.created.length });
  return run;
}

/**
 * 1 lượt lái tự động (lịch 15 phút + nút "Chạy ngay"): đo độ phủ từng nền tảng, thiếu thì tạo chiến dịch cho khóa học kế
 * tiếp. Không trùng: mỗi chiến dịch có khóa nền tảng+ngày+thứ tự; phần tạo chạy liền một mạch (không await giữa chừng).
 */
export async function autopilotTick(bizId: string, opts: { now?: Date; manual?: boolean; actor?: string; news?: NewsItem[] } = {}): Promise<AutopilotRun> {
  const now = opts.now ?? new Date();
  const s = autopilotSettings(bizId);
  const base = { at: now.toISOString(), created: [] as AutopilotRun["created"], autoApproved: 0, videosStarted: 0, coverage: {} as Record<string, Coverage> };
  if (!s.enabled) return { ...base, ran: false, reason: "disabled", message: "Lái tự động đang tạm dừng" };
  if (isKilled(bizId, "publish")) {
    audit(bizId, "autopilot", "autopilot.skipped", { type: "biz", id: bizId }, { reason: "killed" });
    return recordRun(bizId, { ...base, ran: false, reason: "killed", message: "Đang bật Dừng khẩn cấp đăng bài — lái tự động không tạo thêm nội dung" });
  }
  if (!s.platforms.length) return recordRun(bizId, { ...base, ran: false, reason: "no_platforms", message: "Chưa chọn nền tảng đăng" });
  if (!opts.manual && inQuiet(bizId, now)) return recordRun(bizId, { ...base, ran: false, reason: "quiet", message: "Giờ yên lặng — lượt sau sẽ chạy tiếp" });
  const products = rotationProducts(bizId, s);
  if (!products.length) {
    emit(bizId, "alert.raised", { level: "warning", text: "Lái tự động: DNA chưa có khóa học / sản phẩm nào — thêm ở Mục tiêu & DNA.", href: "/dna" });
    return recordRun(bizId, { ...base, ran: false, reason: "no_products", message: "DNA chưa có khóa học / sản phẩm để xoay vòng" });
  }

  const autoApproved = await autoApproveStrategies(bizId);
  const retryNow = Boolean(opts.manual) || (s.videoMode === "flow_auto" && await flowBackOnline(bizId));
  const videosStarted = s.videoMode === "free_auto" || s.videoMode === "flow_auto" ? startFreeVideos(bizId, 2, s.videoMode === "flow_auto", retryNow) : 0;

  // Tin AI thật cho bài blog dạng TIN TỨC: lấy TRƯỚC phần tạo (phần tạo không được await). Lỗi mạng → rỗng → bài chuyển sang dạng KIẾN THỨC.
  const news = s.seoSites.some((x) => x.perWeek > 0 && x.newsShare > 0) ? (opts.news ?? await fetchAiNews()) : [];

  // Từ đây đến hết phần tạo: đồng bộ (không await) → 2 lượt chạy cùng lúc không thể tạo trùng.
  const created: AutopilotRun["created"] = [];
  const coverage: Record<string, Coverage> = {};
  const dayStart = vnDayStart(now);
  // Trần "chiến dịch/ngày" đếm theo NGÀY giờ VN (như chỉ tiêu video/ngày), không theo 24 giờ trượt: chiến dịch mở chiều hôm qua
  // không được chặn chiến dịch của sáng nay.
  let today = videoGoalsCreatedSince(bizId, new Date(Math.max(dayStart.getTime(), resetAt(bizId))));
  let capReached = false;
  const plan = allocationPlan(bizId, products, s.productWeights, now);
  const lanes = autopilotLanes(bizId, s);
  // Trần không bao giờ thấp hơn số chiến dịch cần để MỖI kênh đủ chỉ tiêu video/ngày (3 video = 1 chiến dịch).
  const daily = s.contentFormat === "video" && s.videoMode !== "none";
  const need = daily ? lanes.reduce((a, l) => a + Math.ceil((s.platforms.find((p) => p.platform === l.platform)?.postsPerDay ?? 0) / CONTENT_PER_GOAL), 0) : 0;
  const cap = Math.max(s.maxGoalsPerDay, need);
  for (const lane of lanes) {
    const { platform } = lane;
    // Feedback loop viral: kênh có video vượt trội → mở NGAY chuỗi nối tiếp (không tính trần chiến dịch/ngày, không chờ chỉ tiêu ngày).
    created.push(...openViralSeries(bizId, lane, s, now, products, plan));
    let cov = pipelineCoverage(bizId, platform, s, now, lane);
    // Chuỗi viral còn đủ video cho hôm nay → luồng thường nhường (ưu tiên làm + đăng chuỗi viral trước).
    const viralCh = daily && s.viralLoop.enabled ? laneChannelId(bizId, lane) : null;
    const yieldToViral = Boolean(viralCh) && cov.target > 0 && viralPending(bizId, viralCh!, now) >= cov.target;
    while (!yieldToViral && cov.total < cov.target) {
      if (today >= cap) { capReached = true; break; }
      // Luồng chính giữ khoá cũ "<nền tảng>:<ngày>:<n>"; kênh vệ tinh thêm "#<id kênh>".
      const seq = goalsCreatedSince(bizId, dayStart, platform, lane.split ? lane.channelId : undefined) + 1;
      const key = `${lane.key}:${vnDate(now)}:${seq}`;
      if (q.get("SELECT id FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.key') = ?", bizId, key)) break; // đã có (idempotent)
      const product = pickProduct(bizId, platform, products, plan, now);
      if (!product) break; // Sếp ghim 0% cho mọi khóa học
      const idea = s.useScout ? scoutIdea(bizId, platform) : null;
      const goal = createAutopilotGoal(bizId, product, platform, key, s, now, idea, lane);
      const why = plan.products.find((a) => a.key === product.key);
      created.push({ goalId: goal.id, title: goal.title, platform, product: String(product.name), ...(lane.channelId ? { channel: lane.name } : {}), ...(why ? { reason: why.reason } : {}), ...(idea ? { scout: String(idea.decode?.cloneTitle || idea.title || "") } : {}) });
      today++;
      cov = pipelineCoverage(bizId, platform, s, now, lane);
    }
    coverage[lane.key] = cov;
  }
  // Bài SEO: nhịp riêng của từng website (không dùng chung trần chiến dịch video). Mỗi ngày mở tối đa perWeek/7 bài (7 bài/tuần = 1 bài/ngày).
  const ahead = s.seoAhead.max > 0;
  for (const site of s.seoSites) {
    if (!site.perWeek) continue;
    const perDay = Math.max(1, Math.ceil(site.perWeek / 7));
    if (ahead) {
      // Làm dư trước: kho bài chờ đăng dưới `min` ngày → viết thêm, nhưng mỗi ngày chỉ perDay bài (không mở một lèo 5 bài).
      const low = Math.ceil(s.seoAhead.min * site.perWeek / 7), high = Math.max(1, Math.ceil(s.seoAhead.max * site.perWeek / 7));
      let have = seoAheadCount(bizId, site.site, now);
      if (have >= low && have > 0) continue;
      let n = goalsCreatedSinceSeo(bizId, site.site, dayStart);
      while (have < high && n < perDay) {
        const key = `website#${site.site}:${vnDate(now)}:${n + 1}`;
        if (q.get("SELECT id FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.key') = ?", bizId, key)) break;
        const goal = createSeoGoal(bizId, site, key, s, now, news);
        created.push({ goalId: goal.id, title: goal.title, platform: "website", product: "Blog AI", channel: site.site });
        have++; n++;
      }
      continue;
    }
    const week = seoWeek(bizId, site.site, now);
    if (week.planned >= site.perWeek || week.today) continue; // đủ bài tuần này, hoặc hôm nay đã mở bài cho website này
    const key = `website#${site.site}:${vnDate(now)}:1`;
    if (q.get("SELECT id FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.key') = ?", bizId, key)) continue;
    const goal = createSeoGoal(bizId, site, key, s, now, news);
    created.push({ goalId: goal.id, title: goal.title, platform: "website", product: "Blog AI", channel: site.site });
  }
  const message = created.length
    ? `Đã mở ${created.length} chiến dịch: ${created.map((c) => c.title).join(" · ")}`
    : capReached ? `Đã chạm trần ${cap} chiến dịch video/ngày — chờ ngày mai` : "Đường ống đủ nội dung — không cần tạo thêm";
  audit(bizId, opts.actor ?? "autopilot", "autopilot.tick", { type: "biz", id: bizId }, { created: created.length, autoApproved, videosStarted, capReached, manual: Boolean(opts.manual) });
  const run = recordRun(bizId, { at: now.toISOString(), ran: true, message, created, autoApproved, videosStarted, coverage, capReached });
  if (s.notifyTelegram && created.length) void notifyCreated(bizId, run);
  return run;
}

async function notifyCreated(bizId: string, run: AutopilotRun) {
  const pending = q.scalar<number>("SELECT COUNT(*) FROM approval WHERE biz_id = ? AND status = 'pending'", bizId) ?? 0;
  const lines = [
    `🛫 **Lái tự động** vừa mở ${run.created.length} chiến dịch nội dung:`,
    ...run.created.map((c) => `• ${c.title}${c.reason ? ` — ${c.reason}` : ""}${c.scout ? `\n   khuôn tham khảo: ${c.scout}` : ""}`),
    "",
    pending ? `Hiện có ${pending} mục chờ Sếp duyệt (bài/kịch bản chỉ đăng sau khi Sếp duyệt).` : "Bài/kịch bản làm xong sẽ chờ Sếp duyệt trước khi đăng.",
  ];
  await notifyTelegramChats(bizId, lines.join("\n")).catch((e) => logger.warn("autopilot.notify_failed", { error: String(e) }));
}

/**
 * Sếp bấm "Làm khối này ngay": mở luôn các chiến dịch còn lại của khối định dạng hiện tại cho 1 kênh (vd 10 video lái xe = 3+3+3+1),
 * không chờ chỉ tiêu ngày. Khối hiện tại đã đủ → mở trọn khối kế tiếp. Trả danh sách chiến dịch đã mở.
 */
export function openRotationBlockNow(bizId: string, channelId: string, actor: string, now = new Date()) {
  const s = autopilotSettings(bizId);
  const lane = autopilotLanes(bizId, s).find((l) => l.channelId === channelId);
  if (!lane) throw new AppError("NOT_A_LANE", "Kênh này chưa chạy luồng riêng trong lái tự động (Kênh vệ tinh)", 400);
  const rotation = channelPositioning(channelId).videoRotation;
  const first = rotationPick(bizId, channelId, rotation);
  if (!first) throw new AppError("NO_ROTATION", "Kênh này chưa đặt xoay vòng định dạng video theo khối", 400);
  const products = rotationProducts(bizId, s);
  if (!products.length) throw new AppError("NO_PRODUCTS", "DNA chưa có khóa học / sản phẩm để xoay vòng", 400);
  const plan = allocationPlan(bizId, products, s.productWeights, now);
  const dayStart = vnDayStart(now);
  const created: { goalId: string; title: string; videos: number; skills: string[] }[] = [];
  for (let i = 0; i < 10; i++) {
    const r = rotationPick(bizId, channelId, rotation)!;
    if (r.seq !== first.seq) break; // khối đã đủ
    const seq = goalsCreatedSince(bizId, dayStart, lane.platform, channelId) + 1;
    const product = pickProduct(bizId, lane.platform, products, plan, now);
    if (!product) break;
    const goal = createAutopilotGoal(bizId, product, lane.platform, `${lane.key}:${vnDate(now)}:${seq}`, s, now, s.useScout ? scoutIdea(bizId, lane.platform) : null, lane, { blockNow: true });
    created.push({ goalId: goal.id, title: goal.title, videos: r.count, skills: r.skills });
  }
  audit(bizId, actor, "autopilot.rotation_block_opened", { type: "channel", id: channelId }, { seq: first.seq, campaigns: created.length, videos: created.reduce((a, c) => a + c.videos, 0) });
  return { seq: first.seq, skills: first.skills, created };
}

/**
 * Khối định dạng của chiến dịch sắp mở trên kênh có videoRotation: khối hiện tại (rotationSeq lớn nhất) chưa đủ blockSize video → làm
 * tiếp khối đó, đủ rồi → sang khối kế (nhóm skill kế). Kịch bản / video bị từ chối không tính (được làm bù trong cùng khối).
 * Chiến dịch cuối khối chỉ làm phần còn thiếu (vd 1 video) để mỗi khối đúng blockSize.
 */
export function rotationPick(bizId: string, channelId: string, rot: { blockSize: number; groups: string[][]; startGroup: number } | undefined): { seq: number; skills: string[]; count: number } | null {
  if (!rot || rot.groups.length < 2) return null;
  const goals = q.all<Row>(`SELECT id, params FROM goal WHERE biz_id = ? AND status != 'cancelled' AND json_extract(params, '$.autopilot.channelId') = ?
    AND json_extract(params, '$.autopilot.rotationSeq') IS NOT NULL`, bizId, channelId);
  const seqOf = (g: Row) => Number(g.params?.autopilot?.rotationSeq);
  let seq = goals.length ? Math.max(...goals.map(seqOf)) : rot.startGroup;
  const filled = goals.filter((g) => seqOf(g) === seq).reduce((sum, g) => {
    const want = Number(g.params?.autopilot?.contentCount) || CONTENT_PER_GOAL;
    const dead = q.scalar<number>(`SELECT COUNT(*) FROM content_item WHERE goal_id = ? AND status IN ${DEAD}`, g.id) ?? 0;
    return sum + Math.max(0, want - dead);
  }, 0);
  let left = rot.blockSize - filled;
  if (left <= 0) { seq++; left = rot.blockSize; }
  return { seq, skills: rot.groups[seq % rot.groups.length], count: Math.min(CONTENT_PER_GOAL, left) };
}

/** `over` = chiến dịch của chuỗi viral: số video, skill (của video gốc), brief và nhãn tiêu đề do feedback loop quyết, không theo khối xoay vòng / hàng đợi chủ đề. */
function createAutopilotGoal(bizId: string, product: Row, platform: AutopilotPlatform, key: string, s: AutopilotSettings, now: Date, idea: Row | null, lane: Lane = mainLane(bizId, platform, s), extra: Row = {},
  over?: { count: number; skills: string[]; brief: string; label: string }) {
  const name = PLATFORM_NAME[platform];
  const week = isoWeek(now);
  const sat = lane.channelId ? byId<Row>("channel", lane.channelId) : undefined;
  const title = `Tự động · ${over ? over.label : product.name} · ${sat ? `${name} · ${sat.name}` : name} · tuần ${week}`;
  const dna = activeDna(bizId)?.data ?? {};
  const videoOnly = s.contentFormat === "video" && s.videoMode !== "none";
  // Kênh xoay vòng định dạng theo khối (vd Taki Life: 10 video đi bộ ↔ 10 video lái xe) → nhóm skill + số video của chiến dịch này.
  const rot = videoOnly && lane.channelId && !over ? rotationPick(bizId, lane.channelId, channelPositioning(lane.channelId).videoRotation) : null;
  const goalCount = over?.count ?? rot?.count ?? CONTENT_PER_GOAL;
  // Kênh có nhiều skill chuẩn (vd Taki Life: 2 công thức đạo lý hôn nhân): mỗi chiến dịch dùng 1 skill, xoay vòng theo số chiến dịch đã mở.
  const skillPool = over?.skills.length ? over.skills : rot ? rot.skills : lane.channelId ? channelPositioning(lane.channelId).videoSkills : [];
  const opened = lane.channelId ? q.scalar<number>("SELECT COUNT(*) FROM goal WHERE biz_id = ? AND COALESCE(json_extract(params, '$.autopilot.channelId'), '') = ?", bizId, lane.channelId) ?? 0 : 0;
  // Kênh không có skill chuẩn → skill video mặc định riêng của doanh nghiệp (vd REMIN.AI: phim bán hàng) quyết định thể loại.
  const bizSkill = videoOnly && !skillPool.length ? defaultVideoSkill(bizId) : undefined;
  const channelSkills = bizSkill ? [bizSkill] : over?.skills.length ? over.skills : skillPool.length > 1 ? [skillPool[opened % skillPool.length]] : skillPool;
  const videoHint = platform === "tiktok" ? "TikTok: mọi nội dung là video ngắn (kịch bản)."
    : bizSkill ? `100% là KỊCH BẢN VIDEO NGẮN dọc 9:16 (${goalCount} kịch bản), KHÔNG làm bài viết, KHÔNG làm bài SEO. Thể loại, công thức kịch bản, nhân vật, số cảnh, thời lượng, bối cảnh, caption theo ĐÚNG skill video của doanh nghiệp ${bizSkill}.${(() => { const sp = videoSpec(bizId); return sp ? ` Mỗi kịch bản ${sp.totalSec.min}–${sp.totalSec.max} giây (durationSec trong khoảng này), cảnh ${sp.sceneSec} giây${sp.product ? `, chỉ 1 sản phẩm: ${sp.product} (không làm nội dung cho gói / combo đi kèm)` : ""}.` : ""; })()}`
    : videoOnly ? `100% là KỊCH BẢN VIDEO NGẮN dọc 9:16 (${goalCount} kịch bản), KHÔNG làm bài viết, KHÔNG làm bài SEO. Thể loại: video NÓI ĐẠO LÝ, ${spokespersonOf(bizId).name || "người đại diện thương hiệu"} nói trực tiếp với camera. ${channelSkills.length
      ? `Công thức kịch bản, số cảnh, thời lượng, bối cảnh, trang phục, caption theo ĐÚNG skill chuẩn kênh ${channelSkills.join(", ")}.`
      : "Vừa đi bộ vừa nói, góc selfie, 4–5 cảnh, tổng 30–45 giây, mỗi cảnh ≤ 35 âm tiết lời thoại."}`
    : s.videoMode === "none" ? "Chỉ làm bài viết + ảnh (không làm video)." : "Kết hợp bài viết và 1 video ngắn (reel).";
  const d = idea?.decode as Row | undefined;
  const scout = d ? [
    `KHUÔN THAM KHẢO từ Trinh sát nội dung (video đối thủ vượt ${Math.round(Number(idea!.multiple) * 10) / 10}× trung vị kênh — CHỈ học khuôn, không chép nội dung):`,
    `hook dạng "${d.hookType}" (${d.hookText}); định dạng ${d.format}; cấu trúc: ${(d.structure ?? []).join(" → ")};`,
    `vì sao thắng: ${d.whyItWorks}; ý tưởng phiên bản của mình: ${d.cloneTitle} — ${d.cloneIdea}. Lưu ý: ${d.cautions}`,
  ].join(" ") : "";
  // Kênh vệ tinh: định vị của chính nó. Luồng chính: kênh đăng chính, bỏ qua các kênh vệ tinh.
  const chan = sat ?? (lane.exclude.length ? liveChannels(bizId, platform).find((c) => !lane.exclude.includes(c.id)) : mainChannelFor(bizId, platform));
  const pos = chan ? channelPositioning(chan.id) : null;
  // Lấy chủ đề đầu hàng đợi của kênh (nếu Sếp đã xếp). Hết hàng đợi → null, agent tự nghĩ theo định vị như trước.
  const topic = !over && chan && pos?.topics.length ? takeNextTopic(bizId, chan.id) : null; // chuỗi viral: chủ đề là video gốc, không rút hàng đợi
  // Khối định dạng (vd lái xe) → brief ghi đúng skill của khối, không phải danh sách skill cố định của kênh.
  const channelBrief = pos ? positioningBrief(over?.skills.length ? { ...pos, videoSkills: over.skills } : rot ? { ...pos, videoSkills: rot.skills } : pos, topic) : [];
  // Sản phẩm "không nhắc": nội dung thuần giá trị, sản phẩm chỉ nằm ở bình luận đầu tiên (hệ thống tự gắn sau khi đăng).
  const silent = Boolean(product.noMention);
  const what = silent ? "nội dung thuần giá trị" : `nội dung giới thiệu "${product.name}"`;
  const description = [
    sat ? `Lái tự động: ${goalCount} ${what} cho KÊNH VỆ TINH "${sat.name}" trên ${name}, không chạy quảng cáo.`
      : `Lái tự động: ${goalCount} ${what} trên ${name} (kênh đăng chính), không chạy quảng cáo.`,
    over?.brief ?? "",
    silent ? `KHÔNG nhắc "${product.name}", khóa học, sản phẩm, giá, link hay lời mời đăng ký ở BẤT KỲ đâu: lời thoại, chữ trên video, caption, thân bài. Sản phẩm chỉ nằm ở bình luận đầu tiên do hệ thống tự gắn sau khi đăng.` : "",
    // Kênh vệ tinh: định vị kênh quyết định góc nhìn, giọng, chủ đề; DNA chỉ là sự thật về sản phẩm / giá / cam kết.
    sat ? (channelBrief.length
      ? "Bài và kịch bản viết theo ĐỊNH VỊ KÊNH bên dưới (góc nhìn, khán giả, giọng, chủ đề, điều tránh); khi khác giọng chung của DNA thì theo định vị kênh. DNA chỉ dùng cho sự thật về sản phẩm, giá, cam kết — không viết lại y như kênh chính."
      : "Kênh vệ tinh này chưa có định vị — viết theo DNA nhưng đổi góc nhìn so với kênh chính, không lặp lại bài của kênh chính.") : "",
    !silent && product.summary ? `Điểm chính: ${product.summary}.` : "",
    // Kênh đã có khán giả riêng (định vị kênh) thì khán giả của sản phẩm không được chen vào: video đạo lý nói với chị em, không phải CEO / freelancer.
    product.audience && !pos?.audience ? `${silent ? "Khán giả nên nhắm tới" : "Đối tượng"}: ${product.audience}.` : "",
    !silent && product.price ? `Học phí/giá: ${Number(product.price).toLocaleString("vi-VN")}đ (chỉ dùng nếu DNA đã xác nhận).` : "",
    !silent && dna.leadMagnet ? `Cửa vào cho khách: ${dna.leadMagnet}.` : "",
    silent ? "" :
    // Facebook + tự gắn link: link nằm ở bình luận đầu tiên (hệ thống tự gắn sau khi đăng) → trong bài chỉ nhắc, không dán link.
    platform === "facebook" && (product.shortLink || product.link) && linkCommentSettings(bizId).auto
      ? "Chốt bằng: link sản phẩm đặt ở BÌNH LUẬN ĐẦU TIÊN (hệ thống tự gắn sau khi đăng) — trong bài chỉ nhắc \"link ở bình luận\", KHÔNG dán link vào bài."
      : `Chốt bằng: ${product.link ? `link ${product.link}` : dna.cta?.text ? dna.cta.text : "mời khách nhắn tin / để lại SĐT để được tư vấn"}.`,
    videoHint,
    scout,
    // Định vị của chính kênh này (ngoài DNA doanh nghiệp): mỗi Page một vai, giọng, điều cấm riêng.
    // Kênh chưa đặt định vị → mảng rỗng → brief giữ nguyên hệt như trước.
    ...channelBrief,
  ].filter(Boolean).join(" ");
  const params = {
    autopilot: {
      key, platform, ...(sat ? { channelId: sat.id } : {}), product: product.key, week, videoMode: s.videoMode, contentFormat: videoOnly ? "video" : "mixed", contentCount: goalCount, ...(rot ? { rotationSeq: rot.seq } : {}),
      ...(videoOnly && channelSkills.length ? { videoSkills: channelSkills } : pos?.videoSkills.length && videoOnly ? { videoSkills: pos.videoSkills } : {}),
      autoStrategy: s.autoStrategy, gate: s.approvalGate, scoutVideoId: idea?.id ?? null, createdAt: nowIso(), ...extra,
    },
  };
  const goal = createGoal(bizId, { title, description, template: "weekly_content", budgetAds: 0, contentCount: goalCount, ...(videoOnly ? { contentKind: "video" as const } : {}), params }, "autopilot");
  audit(bizId, "autopilot", "autopilot.goal_created", { type: "goal", id: goal.id }, { key, platform, channel: sat?.id ?? null, product: product.key, scout: idea?.id ?? null });
  emit(bizId, "autopilot.goal_created", { goalId: goal.id, title, platform });
  return { ...goal, title };
}

// ---------------- Feedback loop viral theo tầng ----------------
/** Kênh mà feedback loop viral theo dõi cho 1 luồng: kênh vệ tinh, hoặc kênh đăng chính của luồng chính. */
function laneChannelId(bizId: string, lane: Lane): string | null {
  if (lane.channelId) return lane.channelId;
  const ch = lane.exclude.length ? liveChannels(bizId, lane.platform).find((c) => !lane.exclude.includes(c.id)) : mainChannelFor(bizId, lane.platform);
  return ch ? String(ch.id) : null;
}
/** Mọi kênh đang chạy lái tự động (mỗi luồng 1 kênh) — feedback loop viral áp dụng cho tất cả. */
export function viralChannelIds(bizId: string, s = autopilotSettings(bizId)): string[] {
  return [...new Set(autopilotLanes(bizId, s).map((l) => laneChannelId(bizId, l)).filter((x): x is string => Boolean(x)))];
}
export const autopilotViralStatus = (bizId: string, s = autopilotSettings(bizId), now = new Date()) => viralStatus(bizId, viralChannelIds(bizId, s), s.viralLoop, now);

/**
 * Kênh của luồng có video vượt trội (viral-loop.ts nextViralSeries) → mở trọn chuỗi nối tiếp: `seriesSize` video chia cho các video
 * thắng, mỗi chiến dịch ≤ 3 video theo 1 video gốc, dùng đúng skill của video gốc. Không tính trần chiến dịch/ngày (blockNow).
 */
function openViralSeries(bizId: string, lane: Lane, s: AutopilotSettings, now: Date, products: Row[], plan: AllocationPlan): AutopilotRun["created"] {
  const cfg = s.viralLoop;
  if (!cfg.enabled || s.contentFormat !== "video" || s.videoMode === "none") return [];
  const channelId = laneChannelId(bizId, lane);
  if (!channelId) return [];
  const next = nextViralSeries(bizId, channelId, cfg, now);
  if (!next) return [];
  const seriesId = `t${next.tier}-${vnDate(now)}-${next.sources[0].id.slice(-6)}`;
  const sources = next.sources.map((p) => ({ postId: p.id, title: p.title, views: Number(p.views) }));
  const fallback = pickProduct(bizId, lane.platform, products, plan, now) ?? products[0];
  // Giữ đúng sản phẩm của video gốc (vd sản phẩm "không nhắc" → chuỗi nối tiếp cũng thuần giá trị như video đã thắng).
  const productOf = (postId: string) => {
    const key = q.scalar<string>(`SELECT json_extract(g.params, '$.autopilot.product') FROM post p JOIN content_item ci ON ci.id = p.content_item_id JOIN goal g ON g.id = ci.goal_id WHERE p.id = ?`, postId);
    return (key && dnaProducts(bizId).find((x) => x.key === key)) || fallback;
  };
  const out: AutopilotRun["created"] = [];
  splitSeries(cfg.seriesSize, next.sources.length, CONTENT_PER_GOAL, sources.map((x) => x.views)).forEach((part, i) => {
    const key = `${lane.key}:viral:${seriesId}:${i + 1}`;
    if (q.get("SELECT id FROM goal WHERE biz_id = ? AND status != 'cancelled' AND json_extract(params, '$.autopilot.key') = ?", bizId, key)) return;
    const src = next.sources[part.source];
    const product = productOf(src.id);
    const detail = viralSourceDetail(src.id);
    const goal = createAutopilotGoal(bizId, product, lane.platform, key, s, now, null, lane,
      { blockNow: true, viral: { seriesId, tier: next.tier, parent: next.parent, channelId, source: src.id, sourceViews: Number(src.views), sources, size: cfg.seriesSize, median: next.median, baseCutoff: next.baseCutoff } },
      { count: part.count, skills: detail.skills, label: `Chuỗi viral tầng ${next.tier}`,
        brief: viralBrief({ ...detail, title: src.title, views: Number(src.views) }, { tier: next.tier, median: next.median, count: part.count, slot: part.slot }) });
    out.push({ goalId: goal.id, title: goal.title, platform: lane.platform, product: String(product.name), channel: lane.name, viral: true,
      reason: `Feedback loop tầng ${next.tier}: nối tiếp video "${src.title}" (${Number(src.views).toLocaleString("vi-VN")} lượt xem, mức thường ${Math.round(next.median).toLocaleString("vi-VN")})` });
  });
  if (out.length) {
    audit(bizId, "autopilot", "autopilot.viral_series_opened", { type: "channel", id: channelId }, { seriesId, tier: next.tier, parent: next.parent, sources, median: next.median, threshold: next.threshold, campaigns: out.length });
    emit(bizId, "alert.raised", { level: "info", text: `Feedback loop viral: kênh ${lane.name} có ${sources.length} video vượt trội (${sources.map((x) => `${x.views.toLocaleString("vi-VN")} lượt xem`).join(", ")}) → mở chuỗi ${cfg.seriesSize} video tầng ${next.tier}`, category: "video", key: `viral:${seriesId}`, href: "/autopilot" });
  }
  return out;
}

/**
 * Video của chuỗi viral vừa lên lịch → lấy khung giờ SỚM NHẤT của kênh: đổi chỗ với bài thường đang chờ ở khung sớm hơn
 * (bài thường lùi về khung của video viral). Chỉ đổi giữa các lượt "đã lên lịch" còn ≥ 10 phút nữa mới tới giờ.
 */
export function viralJumpQueue(bizId: string, contentItemId: string, now = new Date()): number {
  const isViral = (ciId: unknown) => Boolean(q.scalar(`SELECT json_extract(g.params, '$.autopilot.viral.seriesId') FROM content_item ci JOIN goal g ON g.id = ci.goal_id WHERE ci.id = ?`, ciId));
  if (!isViral(contentItemId)) return 0;
  let swapped = 0;
  const soon = new Date(now.getTime() + 10 * 60_000).toISOString();
  for (const mine of q.all<Row>("SELECT * FROM publish_job WHERE biz_id = ? AND content_item_id = ? AND status = 'scheduled' AND COALESCE(mode, 'publish') != 'draft' AND scheduled_at > ?", bizId, contentItemId, soon)) {
    const other = q.all<Row>("SELECT * FROM publish_job WHERE biz_id = ? AND channel_id = ? AND status = 'scheduled' AND COALESCE(mode, 'publish') != 'draft' AND scheduled_at > ? AND scheduled_at < ? ORDER BY scheduled_at",
      bizId, mine.channel_id, soon, mine.scheduled_at).find((j) => !isViral(j.content_item_id));
    if (!other) continue;
    try {
      reschedulePublishJob(bizId, mine.id, String(other.scheduled_at), "autopilot");
      reschedulePublishJob(bizId, other.id, String(mine.scheduled_at), "autopilot");
      audit(bizId, "autopilot", "autopilot.viral_slot_swapped", { type: "publish_job", id: mine.id }, { with: other.id, at: other.scheduled_at });
      swapped++;
    } catch (e) {
      logger.warn("autopilot.viral_swap_failed", { jobId: mine.id, error: String(e).slice(0, 200) });
    }
  }
  return swapped;
}

/** Đọc lượt xem video đã đăng của mọi kênh đang chạy lái tự động (lịch nền "viral.sync"; lượt lái tự động kế tiếp sẽ mở chuỗi nếu có tín hiệu). */
export async function syncAutopilotViews(bizId: string) {
  const s = autopilotSettings(bizId);
  if (!s.enabled || !s.viralLoop.enabled) return {};
  return syncViralViews(bizId, viralChannelIds(bizId, s));
}

// ---------------- Bài SEO website ----------------
export type SeoSite = AutopilotSettings["seoSites"][number];
/** Số bài SEO đã lên kế hoạch cho website trong 7 ngày (trừ bài Sếp từ chối) + đã mở bài hôm nay chưa. */
export function seoWeek(bizId: string, site: string, now = new Date()): { planned: number; today: boolean } {
  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  const goals = `SELECT id FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.seoSite') = ? AND created_at >= ? AND status != 'cancelled'`;
  const sum = q.scalar<number>(`SELECT COALESCE(SUM(COALESCE(json_extract(params, '$.contentCount'), 1)), 0) FROM goal WHERE id IN (${goals})`, bizId, site, since) ?? 0;
  const rejected = q.scalar<number>(`SELECT COUNT(*) FROM content_item WHERE goal_id IN (${goals}) AND status = 'rejected'`, bizId, site, since) ?? 0;
  const today = Boolean(q.get(`${goals} LIMIT 1`, bizId, site, vnDayStart(now).toISOString()));
  return { planned: Math.max(0, sum - rejected), today };
}
/** Bài SEO của website đã / đang viết mà CHƯA đăng (chờ duyệt, đã duyệt, chờ giờ đăng) + chiến dịch chưa ra bài — "kho bài dư". */
export function seoAheadCount(bizId: string, site: string, now = new Date()): number {
  const goals = `SELECT id FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.seoSite') = ? AND status != 'cancelled'`;
  const items = q.scalar<number>(`SELECT COUNT(*) FROM content_item WHERE goal_id IN (${goals}) AND kind = 'seo_article'
    AND status NOT IN ('published', 'rejected', 'manual_publish', 'draft_on_channel')`, bizId, site) ?? 0;
  const pending = q.scalar<number>(`SELECT COALESCE(SUM(COALESCE(json_extract(g.params, '$.contentCount'), 1)), 0) FROM goal g
    WHERE g.biz_id = ? AND json_extract(g.params, '$.autopilot.seoSite') = ? AND g.status = 'active' AND g.created_at >= ?
    AND NOT EXISTS (SELECT 1 FROM content_item ci WHERE ci.goal_id = g.id AND ci.kind = 'seo_article')`, bizId, site, new Date(now.getTime() - STALE_GOAL_DAYS * DAY).toISOString()) ?? 0;
  return items + pending;
}
function goalsCreatedSinceSeo(bizId: string, site: string, since: Date): number {
  return q.scalar<number>("SELECT COUNT(*) FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.seoSite') = ? AND created_at >= ?", bizId, site, since.toISOString()) ?? 0;
}
/** Kênh website (WordPress) đã nối có tên miền này. */
export function seoSiteChannels(bizId: string, site: string): Row[] {
  const host = (u: unknown) => String(u ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  return liveChannels(bizId, "website").filter((c) => host(c.external_id) === site || host(c.meta?.siteUrl) === site);
}
/** Không có kênh website trùng tên miền → không đăng nhầm sang website khác; bài về "đăng thủ công" (gói .zip). */
const NO_CHANNEL = "__no_website_channel__";

const SEO_KIND_LABEL = { news: "tin tức AI", knowledge: "kiến thức ứng dụng AI" } as const;

/** Tiêu đề các bài blog gần đây của website (không tính bài bị từ chối): đưa vào brief để agent không lặp chủ đề. */
export function recentSeoTitles(bizId: string, site: string, limit = 20): string[] {
  return q.all<Row>(`SELECT ci.title FROM content_item ci JOIN goal g ON g.id = ci.goal_id
    WHERE ci.biz_id = ? AND ci.kind = 'seo_article' AND json_extract(g.params, '$.autopilot.seoSite') = ? AND ci.status != 'rejected'
    ORDER BY ci.created_at DESC LIMIT ?`, bizId, site, limit).map((r) => String(r.title));
}

/**
 * Bài kế tiếp của website là TIN TỨC hay KIẾN THỨC: rải đều theo `newsShare` (Bresenham, không dồn cục). Tin tức cần 1 tin thật chưa
 * dùng; hết tin thì làm bài kiến thức.
 */
export function seoKindFor(bizId: string, site: SeoSite, news: NewsItem[]): { kind: "news" | "knowledge"; pick: NewsItem | null } {
  const n = q.scalar<number>("SELECT COUNT(*) FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.seoSite') = ?", bizId, site.site) ?? 0;
  const share = Math.round(site.newsShare * 10);
  const wantNews = Math.floor(((n + 1) * share) / 10) > Math.floor((n * share) / 10);
  if (!wantNews) return { kind: "knowledge", pick: null };
  // Một tin chỉ dùng cho MỘT website (mọi website, mọi ngày): hai website cùng viết một tin là nội dung trùng lặp và hại SEO cả hai.
  const used = new Set(q.all<Row>("SELECT json_extract(params, '$.autopilot.newsTitle') t FROM goal WHERE biz_id = ? AND json_extract(params, '$.autopilot.newsTitle') IS NOT NULL", bizId).map((r) => String(r.t)));
  const pick = news.find((x) => !used.has(x.title)) ?? null;
  return pick ? { kind: "news", pick } : { kind: "knowledge", pick: null };
}

/**
 * Bài SEO của website = blog KIẾN THỨC + TIN TỨC về AI (chuẩn taki.vn/tin-tuc-su-kien, nguyentatkiem.com/tin-tuc), không bán khoá học:
 * chủ đề không lấy từ sản phẩm nào, CTA chỉ là 1 đoạn kết mềm do skill của website quyết định.
 */
function createSeoGoal(bizId: string, site: SeoSite, key: string, s: AutopilotSettings, now: Date, news: NewsItem[]) {
  const week = isoWeek(now);
  const { kind, pick } = seoKindFor(bizId, site, news);
  const title = `Tự động · Blog ${site.site} · ${SEO_KIND_LABEL[kind]} · tuần ${week}`;
  const recent = recentSeoTitles(bizId, site.site);
  const related = pick ? news.filter((x) => x.title !== pick.title).slice(0, 2).map((x) => `"${x.title}" (${x.source}, ${x.date})`) : [];
  const description = [
    `Lái tự động: 1 bài blog ${SEO_KIND_LABEL[kind]} cho website ${site.site}. Đây là blog kiến thức và tin tức về AI, KHÔNG phải bài quảng cáo: không chọn chủ đề theo khoá học hay sản phẩm nào.`,
    site.skills.length ? `Viết ĐÚNG skill ${site.skills.join(", ")}: dạng bài, dàn bài, giọng văn, kỷ luật dữ kiện, CTA mềm cuối bài, liên kết nội bộ được phép.` : "",
    `DẠNG BÀI: ${kind === "news" ? "TIN TỨC" : "KIẾN THỨC"}.`,
    pick
      ? `TIN ĐƯỢC PHÉP DÙNG: "${pick.title}" (nguồn ${pick.source}, ngày ${pick.date}). Chỉ dùng sự kiện có trong tiêu đề và nguồn này, không thêm chi tiết, số liệu hay lời trích ngoài tiêu đề; phần còn lại là nhận định, ghi rõ là nhận định.${related.length ? ` Tin liên quan có thể nhắc kèm (cũng chỉ theo tiêu đề): ${related.join("; ")}.` : ""}`
      : "Chọn 1 chủ đề kiến thức về ứng dụng AI cho doanh nghiệp, có từ khoá người dùng tìm thật, chưa có trong các bài gần đây.",
    recent.length ? `KHÔNG trùng chủ đề với các bài gần đây của website này: ${recent.join("; ")}.` : "",
    "Ảnh minh hoạ do hệ thống tự tạo sau khi viết, theo phong cách ảnh Nguyễn Tất Kiểm (skill ntk-blog-image), 4 ảnh / 1.000 chữ: trong bài chỉ cần đặt đúng vị trí ảnh, không mô tả ảnh khác phong cách đó.",
  ].filter(Boolean).join(" ");
  const params = {
    autopilot: {
      key, platform: "website", seoSite: site.site, seoKind: kind, ...(pick ? { newsTitle: pick.title } : {}), week, contentFormat: "seo", contentCount: 1,
      ...(site.skills.length ? { seoSkills: site.skills } : {}), autoStrategy: s.autoStrategy, gate: s.approvalGate, createdAt: nowIso(),
    },
  };
  const goal = createGoal(bizId, { title, description, template: "weekly_content", budgetAds: 0, contentCount: 1, contentKind: "seo", params }, "autopilot");
  audit(bizId, "autopilot", "autopilot.goal_created", { type: "goal", id: goal.id }, { key, platform: "website", site: site.site, kind, news: pick?.title ?? null });
  emit(bizId, "autopilot.goal_created", { goalId: goal.id, title, platform: "website" });
  return { ...goal, title };
}

// ---------------- Đăng khi Sếp duyệt ----------------
/**
 * Tuỳ chọn cho schedulePublish khi bài vừa được duyệt (cổng ĐỎ đã qua): bài của chiến dịch tự động + chế độ "đăng ngay"
 * → đăng luôn, trừ giờ yên lặng hoặc kênh đã đủ trần bài/ngày (khi đó về khung giờ kế tiếp như thường).
 */
export function autopilotPublishOpts(bizId: string, contentItemId: string, now = new Date()): { now?: boolean; channelIds?: string[]; capPerDay?: number } {
  const s = autopilotSettings(bizId);
  const ci = byId<Row>("content_item", contentItemId);
  const goal = ci?.goal_id ? byId<Row>("goal", ci.goal_id) : undefined;
  if (!ci || !goal?.params?.autopilot) return {};
  const target = autopilotChannelIds(bizId, contentItemId, s);
  const lane = target ? { channelIds: target } : {};
  // Bài SEO làm dư trước: đăng đều theo nhịp của website (perWeek/7 bài/ngày, khung giờ trống kế tiếp), không đăng ngay.
  const seoSite = goal.params.autopilot.seoSite as string | undefined;
  const site = seoSite ? s.seoSites.find((x) => x.site === seoSite) : undefined;
  if (site && s.seoAhead.max > 0 && site.perWeek > 0) return { ...lane, capPerDay: Math.max(1, Math.ceil(site.perWeek / 7)) };
  if (!s.enabled || s.postWhenApproved !== "now") return lane;
  if (inQuiet(bizId, now)) return lane;
  const cap = bizSettings(bizId).caps.maxPostsPerDayPerChannel;
  const sent = q.scalar<number>(`SELECT COUNT(*) FROM publish_job pj JOIN channel ch ON ch.id = pj.channel_id
    WHERE pj.biz_id = ? AND ch.platform = ? AND pj.mode != 'draft' AND pj.scheduled_at >= ?${target ? ` AND ch.id IN (${target.map(() => "?").join(",")})` : ""}`,
    bizId, ci.channel, new Date(now.getTime() - DAY).toISOString(), ...(target ?? [])) ?? 0;
  return sent < cap ? { ...lane, now: true } : lane;
}

/**
 * Kênh đăng của bài chiến dịch tự động. Kênh vệ tinh → chỉ kênh đó (kể cả khi Sếp đã bỏ chọn nó sau này, miễn kênh còn bật).
 * Luồng chính khi nền tảng có kênh vệ tinh → kênh mặc định trừ các kênh vệ tinh. Còn lại → undefined, đăng như trước.
 */
export function autopilotChannelIds(bizId: string, contentItemId: string, s = autopilotSettings(bizId)): string[] | undefined {
  const ci = byId<Row>("content_item", contentItemId);
  const ap = (ci?.goal_id ? byId<Row>("goal", ci.goal_id) : undefined)?.params?.autopilot;
  if (ci && ap?.seoSite) { const ids = seoSiteChannels(bizId, String(ap.seoSite)).map((c) => String(c.id)); return ids.length ? ids : [NO_CHANNEL]; }
  return ci && ap ? laneTarget(bizId, String(ap.platform ?? ci.channel), ap.channelId, s) : undefined;
}
function laneTarget(bizId: string, platform: string, channelId: unknown, s: AutopilotSettings): string[] | undefined {
  if (channelId) {
    const ch = byId<Row>("channel", String(channelId));
    return ch?.enabled && !ch.meta?.removedAt ? [ch.id] : undefined;
  }
  const sats = new Set(s.satellites);
  const live = liveChannels(bizId, platform);
  if (!live.some((c) => sats.has(c.id))) return undefined;
  const rest = live.filter((c) => !sats.has(c.id));
  const multi = rest.filter((c) => Boolean(c.meta?.autoPublish || c.meta?.isDefault));
  const out = (multi.length ? multi : rest.slice(0, 1)).map((c) => String(c.id));
  return out.length ? out : undefined;
}

// ---------------- Bức tranh toàn chuỗi (trang Lái tự động) ----------------
export type StageNeed = { text: string; href: string } | null;
export type Stage = { key: string; title: string; href: string; count: number; label: string; detail: string; need: StageNeed };

/** Đếm sống từng khâu của chuỗi + "cần Sếp làm gì" khi khâu bị chặn. Chỉ đọc. */
export function autopilotPipeline(bizId: string, now = new Date()): Stage[] {
  const s = autopilotSettings(bizId);
  const dayStart = vnDayStart(now).toISOString();
  const n = (sql: string, ...a: unknown[]) => q.scalar<number>(sql, bizId, ...a) ?? 0;
  const stages: Stage[] = [];

  // 1. Khóa học
  const all = dnaProducts(bizId);
  const rot = rotationProducts(bizId, s);
  stages.push({ key: "products", title: "Khóa học / sản phẩm", href: "/dna", count: rot.length, label: "đang xoay vòng",
    detail: `${all.length} trong DNA${s.products.length ? ` · Sếp chọn ${s.products.length}` : " · dùng tất cả"}`,
    need: !rot.length ? { text: "Thêm khóa học / sản phẩm vào DNA", href: "/dna" } : null });

  // 2. Kế hoạch
  const auto = n("SELECT COUNT(*) FROM goal WHERE biz_id = ? AND status = 'active' AND json_extract(params, '$.autopilot.key') IS NOT NULL");
  const active = n("SELECT COUNT(*) FROM goal WHERE biz_id = ? AND status = 'active'");
  const stuck = n("SELECT COUNT(*) FROM task t JOIN goal g ON g.id = t.goal_id WHERE t.biz_id = ? AND g.status = 'active' AND t.status IN ('failed','blocked')");
  const planWait = n(`SELECT COUNT(*) FROM approval a JOIN task t ON t.id = a.subject_id WHERE a.biz_id = ? AND a.status = 'pending' AND a.subject_type = 'task' AND t.agent_key = 'strategy'`);
  stages.push({ key: "plan", title: "Kế hoạch", href: "/plan", count: active, label: "chiến dịch đang chạy", detail: `${auto} do lái tự động mở${planWait ? ` · ${planWait} kế hoạch chờ duyệt` : ""}`,
    need: stuck ? { text: `${stuck} khâu bị lỗi/chặn — mở Kế hoạch bấm Chạy lại`, href: "/plan" }
      : planWait ? { text: `Duyệt ${planWait} kế hoạch nội dung`, href: "/approvals" } : null });

  // 3. Nội dung
  const writing = n("SELECT COUNT(*) FROM task WHERE biz_id = ? AND agent_key IN ('content','video_script') AND status IN ('ready','running','in_review','revising')");
  const contentWait = n(`SELECT COUNT(*) FROM approval a JOIN task t ON t.id = a.subject_id WHERE a.biz_id = ? AND a.status = 'pending' AND a.subject_type = 'task' AND t.agent_key IN ('content','video_script')`);
  stages.push({ key: "content", title: "Bài & kịch bản", href: "/content", count: writing, label: "đang viết", detail: contentWait ? `${contentWait} bản chờ Sếp duyệt` : "Không có bản chờ duyệt",
    need: contentWait ? { text: `Duyệt ${contentWait} bài / kịch bản (duyệt = cho phép đăng)`, href: "/approvals" } : null });

  // 4. Sản xuất video
  const making = n("SELECT COUNT(*) FROM creative_job WHERE biz_id = ? AND status IN ('queued','running')");
  const waiting = scriptsWaitingVideo(bizId, null, now);
  const mode = s.videoMode === "free_auto" ? "Video tự động miễn phí tự chạy · Flow chờ Sếp" : s.videoMode === "suggest" ? "Kịch bản chờ Sếp bấm Tạo video" : "Không làm video";
  stages.push({ key: "video", title: "Sản xuất video", href: "/video-flow", count: making, label: "video đang làm", detail: `${waiting} kịch bản chờ làm video · ${mode}`,
    need: waiting && s.videoMode !== "none" ? { text: `${waiting} kịch bản đã duyệt chờ làm video`, href: "/video-flow" } : null });

  // 5. Duyệt đăng video (cổng ĐỎ — luôn là Sếp)
  const videoWait = n("SELECT COUNT(*) FROM approval WHERE biz_id = ? AND subject_type = 'creative_job' AND status = 'pending'");
  const allWait = n("SELECT COUNT(*) FROM approval WHERE biz_id = ? AND status = 'pending'");
  stages.push({ key: "approvals", title: "Duyệt video", href: "/approvals", count: videoWait, label: "video chờ Sếp duyệt", detail: `${allWait} mục chờ duyệt tất cả`,
    need: videoWait ? { text: `Xem & duyệt ${videoWait} video`, href: "/approvals" } : null });

  // 6. Đăng bài
  const scheduled = n("SELECT COUNT(*) FROM publish_job WHERE biz_id = ? AND mode != 'draft' AND status = 'scheduled'");
  const pubToday = n("SELECT COUNT(*) FROM post WHERE biz_id = ? AND published_at >= ? AND COALESCE(simulated, 0) = 0", dayStart);
  const broken = n("SELECT COUNT(*) FROM publish_job WHERE biz_id = ? AND status IN ('needs_check','failed','needs_setup') AND updated_at >= ?", new Date(now.getTime() - 3 * DAY).toISOString());
  stages.push({ key: "publish", title: "Đăng bài", href: "/publish", count: scheduled, label: "bài đã lên lịch", detail: `${pubToday} bài đăng thật hôm nay`,
    need: broken ? { text: `${broken} lượt đăng lỗi / cần kiểm tra`, href: "/publish" } : null });

  // 7. Quảng cáo bài thắng (đề xuất — Sếp quyết)
  const adWait = n("SELECT COUNT(*) FROM approval WHERE biz_id = ? AND subject_type = 'ad_candidate' AND status = 'pending'");
  const boosted = n("SELECT COUNT(*) FROM ad_candidate WHERE biz_id = ? AND status IN ('published','publishing') AND updated_at >= ?", new Date(now.getTime() - 7 * DAY).toISOString());
  stages.push({ key: "ads", title: "Ads bài thắng", href: "/approvals", count: adWait, label: "đề xuất chạy ads", detail: `${boosted} bài đã đẩy ads 7 ngày · bài điểm ≥ ${bizSettings(bizId).postScoreThreshold} được đề xuất`,
    need: adWait ? { text: `Xem ${adWait} đề xuất chạy ads bài thắng`, href: "/approvals" } : null });

  // 8. Chăm khách & chat
  const comments = n("SELECT COUNT(*) FROM post_comment WHERE biz_id = ? AND created_at >= ? AND COALESCE(label_source, '') != 'system'", dayStart);
  const leads = n("SELECT COUNT(*) FROM lead WHERE biz_id = ? AND created_at >= ?", dayStart);
  const handoff = n("SELECT COUNT(*) FROM conversation WHERE biz_id = ? AND state = 'handoff_pending'");
  stages.push({ key: "nurture", title: "Chăm khách & lead", href: "/chat", count: leads, label: "lead mới hôm nay", detail: `${comments} bình luận hôm nay`,
    need: handoff ? { text: `${handoff} khách cần tư vấn viên`, href: "/chat" } : null });
  return stages;
}

/** Lượt chạy kế tiếp theo lịch nền "autopilot.tick". */
export function autopilotNextTick(bizId: string): string | null {
  const sch = q.get<Row>("SELECT * FROM schedule WHERE biz_id = ? AND name = 'autopilot.tick'", bizId);
  if (!sch || !sch.enabled) return null;
  const last = sch.last_run_at ? Date.parse(sch.last_run_at) : Date.now();
  return new Date(Math.max(Date.now(), last + sch.every_minutes * 60_000)).toISOString();
}

export function assertAutopilotEnabled(bizId: string) {
  if (!autopilotSettings(bizId).enabled) throw new AppError("AUTOPILOT_OFF", "Lái tự động đang tạm dừng — bấm Bật lái tự động trước");
}

export const AUTOPILOT_HANDLERS = {
  "autopilot.tick": async (p: Row) => void (await autopilotTick(p.bizId)),
  "viral.sync": async (p: Row) => void (await syncAutopilotViews(p.bizId)),
};
