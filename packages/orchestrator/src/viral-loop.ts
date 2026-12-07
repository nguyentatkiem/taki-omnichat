import { z } from "zod";
import { audit, byId, q, update, type Row } from "@dotaka/db";
import { logger, nowIso } from "@dotaka/shared";
import { fbChromeSource } from "./channel-positioning.ts";
import { scrapePagePostsInBox, type ScrapedPagePost } from "./fb-browser.ts";
import { parseVideoBody } from "./video-recipe.ts";
import { exhaustedScripts } from "./video-attempts.ts";

/**
 * FEEDBACK LOOP VIRAL THEO TẦNG (sơ đồ của Sếp):
 *   Tầng 1 = video thường của kênh. Video nào có lượt xem VƯỢT TRỘI so với cả lứa (≥ `multiple` × trung vị, tối đa `winners` video)
 *   → mở CHUỖI `seriesSize` video nối tiếp đúng chủ đề + công thức của các video thắng đó = tầng 2.
 *   Trong chuỗi tầng 2 lại chọn video vượt trội → chuỗi tầng 3, cứ thế lên tầng 4, 5…
 *
 * Không có bảng riêng: mỗi chuỗi là các chiến dịch tự động mang `params.autopilot.viral` (seriesId, tier, nguồn). Lượt xem lấy từ
 * `post.meta.views` (đọc bảng Nội dung › Đã đăng của Business Suite qua hộp Chrome Facebook) hoặc số liệu đo qua API.
 * Chuỗi viral được ƯU TIÊN: mở ngay không chờ chỉ tiêu ngày, làm video trước, lấy khung giờ đăng sớm nhất; luồng thường tạm nhường.
 */

export const ViralLoopCfg = z.object({
  enabled: z.boolean(),
  /** Vượt trội = lượt xem ≥ bấy nhiêu lần trung vị của lứa video. */
  multiple: z.number().min(1.2).max(20),
  /** Sàn tuyệt đối: dưới mức này thì dù gấp mấy lần trung vị cũng chưa coi là tín hiệu. */
  minViews: z.number().int().min(0).max(10_000_000),
  /** Mỗi lứa chọn tối đa mấy video thắng. */
  winners: z.number().int().min(1).max(5),
  /** Mỗi chuỗi nối tiếp gồm mấy video. */
  seriesSize: z.number().int().min(2).max(30),
  /** Lứa cần ít nhất mấy video đã đủ tuổi (minAgeHours) mới so sánh. */
  minCohort: z.number().int().min(3).max(30),
  minAgeHours: z.number().min(0).max(168),
});
export type ViralLoopCfg = z.infer<typeof ViralLoopCfg>;
export const VIRAL_DEFAULTS: ViralLoopCfg = { enabled: true, multiple: 2, minViews: 500, winners: 2, seriesSize: 10, minCohort: 5, minAgeHours: 24 };

const DAY = 86400_000;
const DEAD = "('rejected','blocked','failed','cancelled','expired')";
/** Chỉ xét video đăng trong bấy nhiêu ngày. */
const LOOKBACK_DAYS = 60;
/** Chuỗi mở quá số ngày này mà chưa đủ video để so → so với ít video hơn (kẻo chuỗi đứt vì vài kịch bản bị từ chối). */
const SERIES_RELAX_DAYS = 7;
/** Mức thường của kênh tính trên bấy nhiêu video thường gần nhất đã đủ tuổi. */
const BASELINE_POSTS = 20;

export type ViralPost = { id: string; contentItemId: string | null; title: string; views: number | null; publishedAt: string; ageHours: number; seriesId: string | null; tier: number };
export type ViralSource = { postId: string; title: string; views: number };
export type ViralSeries = { seriesId: string; tier: number; parent: string | null; channelId: string; sources: ViralSource[]; createdAt: string; baseCutoff: string | null; size: number; goalIds: string[] };
export type ViralPick = { winners: ViralPost[]; median: number; threshold: number; mature: number };
export type ViralNext = { tier: number; parent: string | null; sources: ViralPost[]; median: number; threshold: number; baseCutoff: string | null };

// ---------------- Lượt xem ----------------
/** Lượt xem của bài: số đọc từ Business Suite (meta.views) → số đo qua API (views, không có thì reach). Chưa đo được → null. */
export function viewsOf(post: Row): number | null {
  const meta = (post.meta ?? {}) as Row;
  if (meta.viewsAt && Number.isFinite(Number(meta.views))) return Number(meta.views);
  const snap = q.get<Row>("SELECT metrics FROM post_metric_snapshot WHERE post_id = ? ORDER BY captured_at DESC LIMIT 1", post.id);
  const v = Number(snap?.metrics?.views ?? snap?.metrics?.reach);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Video thật đã đăng của kênh (60 ngày) kèm lượt xem và tầng viral của nó (video thường = tầng 1). */
export function channelViralPosts(bizId: string, channelId: string, now = new Date()): ViralPost[] {
  const rows = q.all<Row>(`SELECT p.id, p.title, p.published_at, p.meta, p.content_item_id,
      json_extract(g.params, '$.autopilot.viral.seriesId') sid, json_extract(g.params, '$.autopilot.viral.tier') tier
    FROM post p LEFT JOIN content_item ci ON ci.id = p.content_item_id LEFT JOIN goal g ON g.id = ci.goal_id
    WHERE p.biz_id = ? AND p.channel_id = ? AND p.kind = 'reel' AND COALESCE(p.simulated, 0) = 0 AND p.published_at >= ?
    ORDER BY p.published_at`, bizId, channelId, new Date(now.getTime() - LOOKBACK_DAYS * DAY).toISOString());
  return rows.map((r) => ({
    id: String(r.id), contentItemId: r.content_item_id ? String(r.content_item_id) : null, title: String(r.title ?? ""), views: viewsOf(r),
    publishedAt: String(r.published_at), ageHours: (now.getTime() - Date.parse(String(r.published_at))) / 3600_000,
    seriesId: r.sid ? String(r.sid) : null, tier: r.sid ? Number(r.tier) || 2 : 1,
  }));
}

// ---------------- Chọn video vượt trội ----------------
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Video thắng của 1 lứa: trung vị tính trên video đã đủ tuổi (số liệu đã ổn); video nào (kể cả còn mới mà đã vọt) có lượt xem
 * ≥ max(minViews, multiple × trung vị) thì thắng, lấy tối đa `winners` video cao nhất. Lứa chưa đủ `minCohort` video đủ tuổi → chưa kết luận.
 * `baseline` = các video dùng để tính mức thường (mặc định chính là lứa đang xét); `posts` = các video được phép thắng.
 */
export function pickWinners(posts: Pick<ViralPost, "id" | "views" | "ageHours">[], cfg: ViralLoopCfg, baseline: Pick<ViralPost, "id" | "views" | "ageHours">[] = posts): { ids: string[]; median: number; threshold: number; mature: number } {
  const mature = baseline.filter((p) => p.views != null && p.ageHours >= cfg.minAgeHours);
  if (mature.length < cfg.minCohort) return { ids: [], median: 0, threshold: 0, mature: mature.length };
  const med = median(mature.map((p) => Number(p.views)));
  const threshold = Math.max(cfg.minViews, cfg.multiple * med);
  const ids = posts.filter((p) => p.views != null && Number(p.views) >= threshold && Number(p.views) > 0)
    .sort((a, b) => Number(b.views) - Number(a.views)).slice(0, cfg.winners).map((p) => p.id);
  return { ids, median: med, threshold, mature: mature.length };
}

// ---------------- Chuỗi đã mở ----------------
export function viralSeries(bizId: string, channelId: string): ViralSeries[] {
  const goals = q.all<Row>(`SELECT id, params, created_at FROM goal WHERE biz_id = ? AND status != 'cancelled'
    AND json_extract(params, '$.autopilot.viral.channelId') = ? ORDER BY created_at`, bizId, channelId);
  const out = new Map<string, ViralSeries>();
  for (const g of goals) {
    const v = (g.params?.autopilot?.viral ?? {}) as Row;
    const id = String(v.seriesId ?? "");
    if (!id) continue;
    const s = out.get(id) ?? { seriesId: id, tier: Number(v.tier) || 2, parent: v.parent ? String(v.parent) : null, channelId, sources: (v.sources ?? []) as ViralSource[],
      createdAt: String(g.created_at), baseCutoff: v.baseCutoff ? String(v.baseCutoff) : null, size: Number(v.size) || 0, goalIds: [] };
    s.goalIds.push(String(g.id));
    out.set(id, s);
  }
  return [...out.values()];
}

/** Số video của 1 chiến dịch: dự kiến, đã đăng thật, còn phải làm/đăng. Khâu nền (brief/kế hoạch) chết → không còn gì để chờ. */
export function viralGoalProgress(goalId: string): { planned: number; published: number; pending: number } {
  const g = byId<Row>("goal", goalId);
  const planned = Number(g?.params?.autopilot?.contentCount) || 0;
  const published = q.scalar<number>(`SELECT COUNT(DISTINCT p.id) FROM post p JOIN content_item ci ON ci.id = p.content_item_id
    WHERE ci.goal_id = ? AND COALESCE(p.simulated, 0) = 0`, goalId) ?? 0;
  if (!g || g.status === "cancelled") return { planned, published, pending: 0 };
  if (q.scalar<number>(`SELECT COUNT(*) FROM task WHERE goal_id = ? AND agent_key IN ('brief','market_research','strategy') AND status IN ${DEAD}`, goalId)) return { planned, published, pending: 0 };
  const deadTasks = q.scalar<number>(`SELECT COUNT(*) FROM task t WHERE t.goal_id = ? AND t.agent_key IN ('content','video_script') AND t.status IN ${DEAD}
    AND NOT EXISTS (SELECT 1 FROM content_item ci WHERE ci.task_id = t.id)`, goalId) ?? 0;
  // Kịch bản bị từ chối (video mang goal_id của kịch bản gốc; kịch bản đã ra video thì chỉ tính video).
  const deadScripts = q.scalar<number>(`SELECT COUNT(*) FROM content_item WHERE goal_id = ? AND kind = 'video_script' AND status IN ${DEAD}`, goalId) ?? 0;
  // Kịch bản đã làm video lỗi đủ số lần: không bao giờ tự ra video nữa → không tính "còn chờ" (kẻo luồng thường nhường mãi, kênh cạn video).
  return { planned, published, pending: Math.max(0, planned - deadTasks - deadScripts - exhaustedScripts(goalId) - published) };
}

/** Video viral của kênh còn đang làm / chờ đăng (chuỗi mở trong 14 ngày). Luồng thường nhường khi số này còn ≥ chỉ tiêu ngày. */
export function viralPending(bizId: string, channelId: string, now = new Date()): number {
  const since = now.getTime() - 14 * DAY;
  return viralSeries(bizId, channelId).filter((s) => Date.parse(s.createdAt) >= since)
    .reduce((a, s) => a + s.goalIds.reduce((b, id) => b + viralGoalProgress(id).pending, 0), 0);
}

// ---------------- Chuỗi kế tiếp cần mở ----------------
/**
 * Chuỗi cần mở tiếp cho kênh (null = chưa có tín hiệu): xét chuỗi sâu nhất chưa có chuỗi con trước (tầng 3 → 4 trước tầng 1 → 2),
 * cuối cùng mới tới lứa video thường (tầng 1). Chuỗi viral trước còn dở quá nửa thì chưa mở chuỗi mới (không chất đống), trừ tín hiệu bứt phá.
 */
export function nextViralSeries(bizId: string, channelId: string, cfg: ViralLoopCfg, now = new Date()): ViralNext | null {
  if (!cfg.enabled) return null;
  const posts = channelViralPosts(bizId, channelId, now);
  const series = viralSeries(bizId, channelId);
  const used = new Set(series.flatMap((s) => s.sources.map((x) => x.postId)));
  const byIdMap = new Map(posts.map((p) => [p.id, p]));
  // Chuỗi trước còn dở quá nửa → chỉ mở chuỗi mới khi tín hiệu mới BỨT PHÁ: video thắng mới ≥ `multiple` × video gốc mạnh nhất của các
  // chuỗi còn dở (vd chuỗi đang làm theo video 3K thì video 156K không phải chờ). Chuỗi mạnh hơn được làm video trước.
  const since = now.getTime() - 14 * DAY;
  const open = series.filter((s) => Date.parse(s.createdAt) >= since)
    .map((s) => ({ s, pending: s.goalIds.reduce((a, id) => a + viralGoalProgress(id).pending, 0) })).filter((x) => x.pending > 0);
  const crowded = open.reduce((a, x) => a + x.pending, 0) > Math.floor(cfg.seriesSize / 2);
  const bar = crowded ? cfg.multiple * Math.max(0, ...open.flatMap((x) => x.s.sources.map((y) => Number(y.views) || 0))) : 0;
  const toNext = (pick: ReturnType<typeof pickWinners>, tier: number, parent: string | null, baseCutoff: string | null): ViralNext | null => {
    const sources = pick.ids.map((id) => byIdMap.get(id)!);
    if (!sources.length || (crowded && Number(sources[0].views) < bar)) return null;
    return { tier, parent, sources, median: pick.median, threshold: pick.threshold, baseCutoff };
  };

  for (const s of [...series].sort((a, b) => b.tier - a.tier || b.createdAt.localeCompare(a.createdAt))) {
    if (series.some((x) => x.parent === s.seriesId)) continue; // chuỗi này đã sinh chuỗi con
    const cohort = posts.filter((p) => p.seriesId === s.seriesId && !used.has(p.id));
    const relaxed = now.getTime() - Date.parse(s.createdAt) > SERIES_RELAX_DAYS * DAY;
    const need = relaxed ? 3 : Math.max(cfg.minCohort, Math.ceil(0.6 * (s.size || cfg.seriesSize)));
    const next = toNext(pickWinners(cohort, { ...cfg, minCohort: need }), s.tier + 1, s.seriesId, null);
    if (next) return next;
  }
  // Lứa video thường. Mức thường = trung vị của BASELINE_POSTS video thường gần nhất đã đủ tuổi (kể cả lứa đã xét) — video vừa vọt không phải
  // chờ đủ 5 video mới cùng lứa. Chỉ video đăng SAU lứa đã xét lần trước mới được thắng (lứa cũ đã cho ra chuỗi của nó rồi).
  const cutoff = series.filter((s) => !s.parent && s.baseCutoff).map((s) => s.baseCutoff!).sort().at(-1) ?? "";
  const base = posts.filter((p) => !p.seriesId);
  const baseline = base.filter((p) => p.views != null && p.ageHours >= cfg.minAgeHours).slice(-BASELINE_POSTS);
  const fresh = base.filter((p) => !used.has(p.id) && p.publishedAt > cutoff);
  const matureFresh = fresh.filter((p) => p.views != null && p.ageHours >= cfg.minAgeHours).map((p) => p.publishedAt).sort().at(-1);
  return toNext(pickWinners(fresh, cfg, baseline), 2, null, matureFresh ?? (cutoff || null));
}

/**
 * Chia `size` video cho `n` video nguồn, mỗi chiến dịch tối đa `per` video, xen kẽ nguồn. Có `weights` (lượt xem từng nguồn) → mỗi nguồn
 * giữ tối thiểu 2 video, phần còn lại chia theo lượt xem (video 156K nhận 8, video 6K nhận 2). Không có → chia đều.
 */
export function splitSeries(size: number, n: number, per = 3, weights?: number[]): { source: number; count: number; slot: number }[] {
  if (n < 1) return [];
  let quota = Array.from({ length: n }, (_, i) => Math.floor(size / n) + (i < size % n ? 1 : 0));
  const total = (weights ?? []).reduce((a, w) => a + Math.max(0, w), 0);
  if (weights?.length === n && total > 0 && n > 1) {
    const floor = Math.min(2, Math.floor(size / n));
    const rest = size - floor * n;
    const exact = weights.map((w) => (Math.max(0, w) / total) * rest);
    quota = exact.map((x) => floor + Math.floor(x));
    // Phần dư: nguồn có phần lẻ lớn nhất nhận trước.
    const order = exact.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
    for (let k = 0, left = size - quota.reduce((a, b) => a + b, 0); left > 0; k++, left--) quota[order[k % n].i]++;
  }
  const chunks: { source: number; count: number; slot: number }[][] = [];
  for (let i = 0; i < n; i++) {
    let left = quota[i], slot = 0;
    const mine: { source: number; count: number; slot: number }[] = [];
    while (left > 0) { const c = Math.min(per, left); mine.push({ source: i, count: c, slot }); slot += c; left -= c; }
    chunks.push(mine);
  }
  const out: { source: number; count: number; slot: number }[] = [];
  for (let k = 0; chunks.some((c) => c[k]); k++) for (const c of chunks) if (c[k]) out.push(c[k]);
  return out;
}

// ---------------- Brief cho agent ----------------
/** 10 góc khai thác (dùng cho mọi ngành): mỗi video của chuỗi nhận 1 góc để không trùng nhau dù các chiến dịch viết song song. */
export const VIRAL_ANGLES = [
  "đúng tình huống của video gốc nhưng đổi người gây chuyện (một nhân vật khác trong cùng bối cảnh)",
  "đẩy mâu thuẫn của video gốc lên một nấc nặng hơn (cùng vấn đề, mức độ cao hơn)",
  "chuyện xảy ra NGAY SAU tình huống gốc (phần tiếp theo, hậu quả)",
  "cùng chủ đề nhưng đặt vào một bối cảnh / dịp khác hẳn",
  "góc ngược lại: người làm đúng thì cư xử thế nào trong đúng tình huống đó",
  "một chi tiết đời thường khác nhưng cùng nỗi niềm / cùng insight với video gốc",
  "câu nói quen tai khán giả hay nghe trong tình huống đó, bóc ra sự thật phía sau",
  "ba dấu hiệu nhận biết đúng vấn đề mà video gốc nêu",
  "trả lời thẳng câu hỏi chốt của video gốc (điều khán giả muốn bình luận nhất)",
  "so sánh trước và sau / ngày xưa và bây giờ quanh đúng chủ đề gốc",
];

/** Video nguồn kèm kịch bản thật của nó (để agent học đúng công thức, không đoán). */
export function viralSourceDetail(postId: string): { title: string; hook: string; script: string; caption: string; skills: string[] } {
  const post = byId<Row>("post", postId);
  const ci = post?.content_item_id ? byId<Row>("content_item", post.content_item_id) : undefined;
  const goal = ci?.goal_id ? byId<Row>("goal", ci.goal_id) : undefined;
  const { caption, script } = parseVideoBody(String(ci?.body ?? post?.body ?? ""));
  const lines = script.map((s) => s.loi_thoai);
  return {
    title: String(post?.title ?? ""), hook: String((post?.meta as Row | undefined)?.recipe?.hook ?? lines[0] ?? ""),
    script: lines.map((l, i) => `[Cảnh ${i + 1}] ${l}`).join(" "), caption: caption.replace(/\s+/g, " ").slice(0, 300),
    skills: ((goal?.params?.autopilot?.videoSkills ?? []) as string[]).map(String),
  };
}

const num = (n: number) => Math.round(n).toLocaleString("vi-VN");

export function viralBrief(src: { title: string; views: number; hook: string; script: string; caption: string }, o: { tier: number; median: number; count: number; slot: number }): string {
  const times = o.median > 0 ? `, gấp ${Math.round((src.views / o.median) * 10) / 10} lần mức thường của kênh (${num(o.median)})` : "";
  const angles = Array.from({ length: o.count }, (_, i) => `(${i + 1}) ${VIRAL_ANGLES[(o.slot + i) % VIRAL_ANGLES.length]}`).join("; ");
  return [
    `CHUỖI VIRAL TẦNG ${o.tier} (feedback loop): video "${src.title}" của CHÍNH KÊNH NÀY đạt ${num(src.views)} lượt xem${times}. Đây là tín hiệu khán giả muốn xem tiếp chủ đề này.`,
    `Làm ${o.count} kịch bản NỐI TIẾP đúng CHỦ ĐỀ và đúng CÔNG THỨC của video gốc. GIỮ NGUYÊN: dạng câu hook mở đầu, nhịp nói, số cảnh, độ dài, kiểu hình ảnh ẩn dụ, kiểu câu chốt / câu hỏi cuối, khán giả. ĐỔI: tình huống cụ thể và câu chữ (không chép lại lời thoại gốc, không lặp tiêu đề).`,
    `Mỗi kịch bản khai thác 1 góc, theo đúng thứ tự: ${angles}.`,
    `KHÔNG lấy chủ đề khác, KHÔNG lấy chủ đề từ hàng đợi của kênh cho đợt này.`,
    `VIDEO GỐC để học công thức: hook "${src.hook}".${src.script ? ` Lời thoại đầy đủ: ${src.script}` : ""}${src.caption ? ` Caption: ${src.caption}` : ""}`,
  ].join(" ");
}

// ---------------- Đọc lượt xem từ Business Suite ----------------
const norm = (t: string) => t.normalize("NFC").toLowerCase().replace(/#[\p{L}\p{N}_]+/gu, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const firstLine = (t: string) => String(t ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";

/** Ghép dòng bảng "Đã đăng" với bài trong hệ thống theo dòng đầu caption (bảng không có mã bài). Mỗi dòng chỉ ghép 1 bài. */
export function matchScraped(posts: { id: string; body: string; title: string }[], scraped: ScrapedPagePost[]): Map<string, ScrapedPagePost> {
  const out = new Map<string, ScrapedPagePost>();
  const taken = new Set<number>();
  for (const p of posts) {
    const keys = [norm(firstLine(p.body)), norm(p.title)].filter((k) => k.length >= 12);
    const i = scraped.findIndex((s, idx) => {
      if (taken.has(idx)) return false;
      const t = norm(s.text);
      return keys.some((k) => { const n = Math.min(40, k.length, t.length); return n >= 12 && k.slice(0, n) === t.slice(0, n); });
    });
    if (i >= 0) { taken.add(i); out.set(p.id, scraped[i]); }
  }
  return out;
}

/** Ghi lượt xem đọc được vào post.meta (views, viewsAt). Bảng không có cột lượt xem (mọi dòng = 0) → không ghi gì. */
export function applyScrapedViews(bizId: string, channelId: string, scraped: ScrapedPagePost[], now = new Date()): { matched: number; posts: number; scraped: number } {
  const posts = q.all<Row>(`SELECT id, title, body, meta FROM post WHERE biz_id = ? AND channel_id = ? AND kind = 'reel' AND COALESCE(simulated, 0) = 0 AND published_at >= ?`,
    bizId, channelId, new Date(now.getTime() - LOOKBACK_DAYS * DAY).toISOString());
  const res = { matched: 0, posts: posts.length, scraped: scraped.length };
  if (!scraped.some((s) => s.views > 0 || s.reach > 0)) return res;
  const hit = matchScraped(posts.map((p) => ({ id: String(p.id), body: String(p.body ?? ""), title: String(p.title ?? "") })), scraped);
  for (const p of posts) {
    const s = hit.get(String(p.id));
    if (!s) continue;
    update("post", p.id, { meta: { ...((p.meta ?? {}) as Row), views: s.views || s.reach, viewsAt: nowIso(), viewsReach: s.reach, viewsEngagement: s.engagement || s.reactions + s.comments + s.shares } });
    res.matched++;
  }
  return res;
}

/** Đọc lượt xem video đã đăng của 1 kênh (Page nối qua hộp Chrome Facebook, có mã tài sản Business Suite). CHỈ ĐỌC. Kênh khác → null. */
export async function syncChannelViews(bizId: string, channelId: string): Promise<{ matched: number; posts: number; scraped: number } | null> {
  const ch = byId<Row>("channel", channelId);
  if (!ch || ch.biz_id !== bizId) return null;
  const src = fbChromeSource(ch);
  if (!src?.assetId) return null;
  if (!q.get("SELECT id FROM post WHERE channel_id = ? AND kind = 'reel' AND COALESCE(simulated, 0) = 0 LIMIT 1", channelId)) return null;
  const scraped = await scrapePagePostsInBox(src.boxId, { assetId: src.assetId, limit: 40 });
  const res = applyScrapedViews(bizId, channelId, scraped);
  audit(bizId, "viral_loop", "viral.views_synced", { type: "channel", id: channelId }, res);
  return res;
}

export async function syncViralViews(bizId: string, channelIds: string[]): Promise<Record<string, { matched: number; posts: number; scraped: number } | { error: string } | null>> {
  const out: Record<string, { matched: number; posts: number; scraped: number } | { error: string } | null> = {};
  for (const id of [...new Set(channelIds)]) {
    try { out[id] = await syncChannelViews(bizId, id); }
    catch (e) {
      logger.warn("viral.sync_failed", { channelId: id, error: String(e).slice(0, 300) });
      out[id] = { error: String((e as Error)?.message ?? e).slice(0, 200) };
    }
  }
  return out;
}

// ---------------- Bức tranh cho trang Lái tự động ----------------
export function viralStatus(bizId: string, channelIds: string[], cfg: ViralLoopCfg, now = new Date()) {
  return [...new Set(channelIds)].map((channelId) => {
    const posts = channelViralPosts(bizId, channelId, now);
    const series = viralSeries(bizId, channelId);
    const sources = new Set(series.flatMap((s) => s.sources.map((x) => x.postId)));
    const next = nextViralSeries(bizId, channelId, cfg, now);
    const viewsAt = q.scalar<string>("SELECT MAX(json_extract(meta, '$.viewsAt')) FROM post WHERE channel_id = ?", channelId) ?? null;
    return {
      channelId, name: String(byId<Row>("channel", channelId)?.name ?? ""), viewsAt, measured: posts.filter((p) => p.views != null).length,
      pending: viralPending(bizId, channelId, now),
      posts: posts.slice(-30).reverse().map((p) => ({ id: p.id, title: p.title, views: p.views, tier: p.tier, publishedAt: p.publishedAt, winner: sources.has(p.id) })),
      series: series.map((s) => {
        const prog = s.goalIds.map(viralGoalProgress);
        return { seriesId: s.seriesId, tier: s.tier, createdAt: s.createdAt, sources: s.sources, planned: prog.reduce((a, x) => a + x.planned, 0),
          published: prog.reduce((a, x) => a + x.published, 0), pending: prog.reduce((a, x) => a + x.pending, 0) };
      }),
      next: next ? { tier: next.tier, median: next.median, threshold: next.threshold, sources: next.sources.map((p) => ({ postId: p.id, title: p.title, views: p.views })) } : null,
    };
  });
}
