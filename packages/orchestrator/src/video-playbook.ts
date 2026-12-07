import type { VideoRecipe } from "./video-recipe.ts";

/**
 * Đối chiếu CÔNG THỨC video (video-recipe.ts) với SỐ LIỆU bài đăng để rút ra điều gì thật sự hiệu quả:
 * hook dài hay ngắn, mấy cảnh là vừa, có CTA hay không, đăng giờ nào.
 *
 * Thuần tính toán, không gọi AI. Mọi kết luận đều kèm số mẫu và khoảng cách đo được — learnDaily() biến
 * nó thành lesson + đề xuất chờ Sếp duyệt, không bao giờ tự đổi cách viết kịch bản.
 */

/** Số liệu một bài, các trường video là TUỲ CHỌN — Graph API chưa trả, đọc được từ Business Suite thì tốt hơn. */
export interface PostMetricsLike {
  reach?: number;
  reactions?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  views?: number;
  /** Chỉ số riêng của Reel (giai đoạn 2b): giây xem trung bình và lượt xem ≥ 3 giây. */
  avgWatchSec?: number;
  views3s?: number;
}

export interface RecipeSample { recipe: VideoRecipe; metrics: PostMetricsLike }

/**
 * Điểm so sánh giữa các video, 0–100. Ưu tiên chỉ số giữ chân khi có (xem trung bình / độ dài, giữ 3 giây);
 * chưa có thì rơi về tương tác và chia sẻ trên lượt tiếp cận. Thiếu dữ liệu nền (reach) → null, bỏ bài đó.
 */
export function performanceIndex(s: RecipeSample): number | null {
  const m = s.metrics ?? {};
  const reach = Number(m.reach ?? 0);
  if (!(reach > 0)) return null;
  const eng = (Number(m.reactions ?? 0) + Number(m.comments ?? 0) + Number(m.shares ?? 0) + Number(m.saves ?? 0)) / reach;
  const viral = Number(m.shares ?? 0) / reach;
  const dur = Number(s.recipe?.durationSec ?? 0);

  // Giữ chân: phần thời lượng được xem và tỉ lệ qua 3 giây. Chỉ tính khi nền tảng thật sự trả về.
  const watched = dur > 0 && Number.isFinite(Number(m.avgWatchSec)) ? Math.min(1, Number(m.avgWatchSec) / dur) : null;
  const hold3s = Number.isFinite(Number(m.views3s)) && Number(m.views3s) >= 0 ? Math.min(1, Number(m.views3s) / reach) : null;

  // Thang: tương tác 5% và chia sẻ 1% coi là rất tốt → quy về 0–1 rồi nhân trọng số.
  const engN = Math.min(1, eng / 0.05);
  const viralN = Math.min(1, viral / 0.01);
  const parts: [number, number][] = watched != null || hold3s != null
    ? [[watched ?? 0, 40], [hold3s ?? 0, 25], [engN, 25], [viralN, 10]]
    : [[engN, 65], [viralN, 35]];
  const total = parts.reduce((n, [, w]) => n + w, 0);
  return Math.round(parts.reduce((n, [v, w]) => n + v * w, 0) / total * 100);
}

/** Các chiều của công thức đem ra so. Mỗi chiều quy video về một "nhóm" đọc được bằng tiếng Việt. */
export const DIMENSIONS: { key: string; label: string; of: (r: VideoRecipe) => string | null }[] = [
  { key: "hookWords", label: "độ dài câu mở đầu", of: (r) => r.hookWords ? (r.hookWords <= 6 ? "hook ngắn (≤6 từ)" : r.hookWords <= 12 ? "hook vừa (7–12 từ)" : "hook dài (>12 từ)") : null },
  { key: "scenes", label: "số cảnh", of: (r) => r.scenes ? (r.scenes <= 3 ? "3 cảnh trở xuống" : r.scenes <= 6 ? "4–6 cảnh" : "trên 6 cảnh") : null },
  { key: "duration", label: "thời lượng", of: (r) => r.durationSec ? (r.durationSec <= 20 ? "dưới 20 giây" : r.durationSec <= 45 ? "20–45 giây" : "trên 45 giây") : null },
  { key: "cta", label: "lời kêu gọi", of: (r) => r.hasCta ? "có CTA" : "không CTA" },
  { key: "postHour", label: "giờ đăng", of: (r) => Number.isFinite(r.postHour) ? (r.postHour < 11 ? "sáng (trước 11h)" : r.postHour < 17 ? "chiều (11–17h)" : "tối (sau 17h)") : null },
  { key: "tool", label: "công cụ dựng", of: (r) => r.tool || null },
];

export interface Signal {
  dimension: string;
  label: string;
  best: { group: string; avg: number; n: number };
  worst: { group: string; avg: number; n: number };
  /** Hơn kém bao nhiêu phần trăm (tương đối trên nhóm kém). */
  gapPct: number;
}

/** Tối thiểu bấy nhiêu video mỗi nhóm thì mới dám kết luận — dưới mức này là nhiễu, không phải tín hiệu. */
export const MIN_PER_GROUP = 3;
/** Nhóm tốt phải hơn nhóm kém ít nhất bấy nhiêu phần trăm. */
export const MIN_GAP_PCT = 25;

/**
 * Tìm các chiều mà công thức tạo khác biệt rõ. Trả rỗng khi dữ liệu còn mỏng — thà không kết luận gì
 * còn hơn đề xuất đổi cách viết kịch bản dựa trên 2 video.
 */
export function findSignals(samples: RecipeSample[], opts: { minPerGroup?: number; minGapPct?: number } = {}): Signal[] {
  const minN = opts.minPerGroup ?? MIN_PER_GROUP;
  const minGap = opts.minGapPct ?? MIN_GAP_PCT;
  const scored = samples
    .map((s) => ({ recipe: s.recipe, score: performanceIndex(s) }))
    .filter((x): x is { recipe: VideoRecipe; score: number } => x.score != null && !!x.recipe);
  if (scored.length < minN * 2) return [];

  const out: (Signal & { split: string })[] = [];
  for (const d of DIMENSIONS) {
    const groups = new Map<string, { i: number; score: number }[]>();
    for (const [i, s] of scored.entries()) {
      const g = d.of(s.recipe);
      if (!g) continue;
      groups.set(g, [...(groups.get(g) ?? []), { i, score: s.score }]);
    }
    const eligible = [...groups.entries()]
      .filter(([, v]) => v.length >= minN)
      .map(([group, v]) => ({ group, n: v.length, avg: v.reduce((a, b) => a + b.score, 0) / v.length, idx: v.map((x) => x.i) }));
    if (eligible.length < 2) continue;
    eligible.sort((a, b) => b.avg - a.avg);
    const best = eligible[0];
    const worst = eligible.at(-1)!;
    if (!(worst.avg > 0)) continue;
    const gapPct = Math.round((best.avg / worst.avg - 1) * 100);
    if (gapPct < minGap) continue;
    out.push({
      dimension: d.key, label: d.label,
      best: { group: best.group, avg: Math.round(best.avg), n: best.n },
      worst: { group: worst.group, avg: Math.round(worst.avg), n: worst.n },
      gapPct,
      // Dấu vân tay của phép chia: hai chiều chia đúng cùng một tập video thì chỉ là MỘT nguyên nhân
      // nhìn từ hai góc (vd. video ngắn đồng thời ít cảnh). Giữ cái mạnh nhất, bỏ phần còn lại.
      split: `${[...best.idx].sort((a, b) => a - b).join(",")}|${[...worst.idx].sort((a, b) => a - b).join(",")}`,
    });
  }
  const seen = new Set<string>();
  return out
    .sort((a, b) => b.gapPct - a.gapPct || a.dimension.localeCompare(b.dimension))
    .filter((s) => !seen.has(s.split) && seen.add(s.split))
    .map(({ split: _split, ...s }) => s);
}

/** Câu kết luận cho lesson — mọi con số đều có số mẫu đi kèm. */
export function signalStatement(s: Signal): string {
  return `Video ${s.best.group} chạy tốt hơn ${s.worst.group} ${s.gapPct}% (điểm hiệu quả ${s.best.avg} so với ${s.worst.avg}; ${s.best.n} và ${s.worst.n} video). Ưu tiên ${s.best.group} khi viết kịch bản mới.`;
}
