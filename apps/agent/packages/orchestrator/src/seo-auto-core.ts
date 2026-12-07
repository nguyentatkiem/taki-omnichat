/**
 * SEO Agent tự động — phần thuần (không DB, không mạng, không AI): bộ tiêu chí chấm, kiểm tra bằng luật, trần điểm,
 * rút bài học từ kết quả thứ hạng, dựng báo cáo Telegram, đọc lệnh Telegram. Chạy bằng code nên không tốn token và test chắc.
 */
import { fold, hasPhrase, normKw, wordCount } from "./seo-intel-core.ts";
import { forbiddenHits } from "@dotaka/jev";
import { geoChecks, type GeoContext } from "./seo-geo-core.ts";

// ---------------- Bộ tiêu chí chấm ----------------
export type Criterion = { key: string; label: string; weight: number; description: string };
export type Rubric = { version: number; criteria: Criterion[]; source: "default" | "ai" | "evolved"; rationale?: string; updatedAt: string };

/** Tiêu chí GEO: bài được Google AI Overviews / ChatGPT / Perplexity / Gemini trích dẫn — luôn có trong mọi bộ tiêu chí. */
export const GEO_CRITERION: Criterion = {
  key: "geo", label: "Được AI trích dẫn (GEO)", weight: 15,
  description: "Mở bài và mỗi mục H2 trả lời thẳng trong 40-60 chữ đầu, đoạn tự đứng được (gọi rõ chủ thể, không 'Điều này…'), có câu định nghĩa 'X là…', tiêu đề dạng câu hỏi, bảng/danh sách cho so sánh và các bước, mọi số liệu/khẳng định có nguồn gắn sát, thương hiệu - sản phẩm - địa điểm gọi đúng tên nhất quán. 95 khi một AI có thể trích nguyên một đoạn bất kỳ để trả lời mà không cần đọc phần còn lại.",
};
export const DEFAULT_CRITERIA: Criterion[] = [
  { key: "intent", label: "Đúng ý định tìm kiếm", weight: 20, description: "Trả lời đúng điều người gõ từ khoá này muốn biết/làm, đi thẳng vào vấn đề, không lan man." },
  { key: "depth", label: "Chiều sâu và giá trị riêng", weight: 15, description: "Đủ ý, giải thích cơ chế và điều kiện áp dụng; có ít nhất 1 tài sản riêng đối thủ không có (bảng chọn 'phù hợp khi / đánh đổi', checklist, quy trình có đầu ra từng bước, khung đo lường); không chỉ tổng hợp lại bài đang xếp đầu." },
  GEO_CRITERION,
  { key: "trust", label: "Chính xác và uy tín (E-E-A-T)", weight: 15, description: "Mọi số liệu, nghiên cứu, trích dẫn, tính năng có nguồn đúng loại (tài liệu chính thức, nghiên cứu, văn bản pháp luật) và có năm/phạm vi; dữ kiện doanh nghiệp đúng DNA; ví dụ giả định mở bằng 'Ví dụ:'; không hứa hẹn quá đà." },
  { key: "onpage", label: "Chuẩn SEO on-page", weight: 10, description: "Từ khoá ở title (gần đầu), meta, 100 chữ đầu; H2/H3 rõ thứ bậc; link nội bộ có chữ neo mô tả; FAQ; không nhồi từ khoá." },
  { key: "structure", label: "Cấu trúc và dễ đọc", weight: 10, description: "Đoạn 2-4 câu, mỗi đoạn một ý, danh sách/bảng đúng chỗ, câu hoàn chỉnh, không câu giáo đầu 'Phần này sẽ trình bày…', không lặp ý giữa các mục." },
  { key: "brand_cta", label: "Giọng thương hiệu và CTA", weight: 7, description: "Đúng giọng DNA, CTA tự nhiên gắn sản phẩm phù hợp, không quảng cáo lộ liễu." },
  { key: "original", label: "Độc đáo, không văn máy", weight: 8, description: "Có góc nhìn riêng, không sáo rỗng, không dấu vết văn AI, không trùng bài khác của website." },
];
export const defaultRubric = (now = new Date().toISOString()): Rubric => ({ version: 1, criteria: DEFAULT_CRITERIA, source: "default", updatedAt: now });

const slug = (s: string) => fold(s).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32);
/**
 * Chuẩn hoá bộ tiêu chí do AI đề xuất: 4-10 tiêu chí, khoá duy nhất, trọng số quy về tổng 100. Luôn giữ tiêu chí "đúng ý định tìm kiếm"
 * (AI lỡ bỏ thì thêm lại) để bộ tiêu chí tự phát triển không trôi khỏi mục đích gốc của bài SEO.
 */
export function normalizeCriteria(raw: { key?: string; label?: string; weight?: number; description?: string }[]): Criterion[] | null {
  const seen = new Set<string>();
  let list: Criterion[] = [];
  for (const c of raw) {
    const label = String(c.label ?? "").trim();
    const key = slug(c.key || label);
    const weight = Number(c.weight);
    if (!label || !key || seen.has(key) || !Number.isFinite(weight) || weight <= 0) continue;
    seen.add(key);
    list.push({ key, label: label.slice(0, 80), weight, description: String(c.description ?? "").trim().slice(0, 300) });
  }
  if (list.length < 3) return null;
  list = list.slice(0, 11);
  if (!list.some((c) => c.key === "intent" || /y dinh/.test(fold(c.label)))) list.unshift({ ...DEFAULT_CRITERIA[0], weight: Math.max(10, Math.round(list.reduce((a, c) => a + c.weight, 0) * 0.15)) });
  // GEO luôn có: bộ tiêu chí tự tiến hoá không được rơi mất việc tối ưu để AI trích dẫn.
  if (!list.some((c) => c.key === "geo" || /\bgeo\b|trich dan/.test(fold(c.label)))) list.push({ ...GEO_CRITERION, weight: Math.max(10, Math.round(list.reduce((a, c) => a + c.weight, 0) * 0.15)) });
  const sum = list.reduce((a, c) => a + c.weight, 0);
  const scaled = list.map((c) => ({ ...c, weight: Math.max(2, Math.round((c.weight / sum) * 100)) }));
  const diff = 100 - scaled.reduce((a, c) => a + c.weight, 0);
  scaled.sort((a, b) => b.weight - a.weight)[0].weight += diff; // dồn phần lẻ vào tiêu chí nặng nhất để tổng đúng 100
  return scaled;
}
export type CriterionScore = { key: string; score: number };
/** Điểm tổng 0-100 theo trọng số; tiêu chí AI bỏ sót tính 0 (không để chấm thiếu mà vẫn cao). */
export function weightedTotal(criteria: Criterion[], scores: CriterionScore[]): number {
  const by = new Map(scores.map((s) => [s.key, Math.max(0, Math.min(100, Number(s.score) || 0))]));
  const total = criteria.reduce((a, c) => a + c.weight * (by.get(c.key) ?? 0), 0) / Math.max(1, criteria.reduce((a, c) => a + c.weight, 0));
  return Math.round(total * 10) / 10;
}

// ---------------- Kiểm tra bằng luật (miễn phí) ----------------
export type Article = { keyword: string; title: string; metaDescription: string; bodyMarkdown: string; internalLinks: string[] };
/** "hint": gợi ý GEO — không hạ trần điểm (không ép thêm một vòng viết lại), chỉ vào danh sách sửa khi bài đằng nào cũng viết lại. */
export type Check = { check: string; passed: boolean; severity: "fatal" | "major" | "minor" | "hint"; detail?: string };
export const GATE_MIN_WORDS = 800;
const words = (s: string) => wordCount(s.replace(/[#*_>`|\[\]()!-]+/g, " "));
/**
 * Luật cứng của cổng 95 điểm: bài không thể lên 95 nếu dính lỗi nặng, dù AI chấm cao. Trần: lỗi chí mạng 60 · lỗi nặng 89 · từ 2 lỗi nhẹ 94.
 */
export function seoChecks(a: Article, rules: { bannedChars?: string[]; forbidden?: string[]; minWords?: number; geo?: GeoContext; siteLinks?: number } = {}): { checks: Check[]; cap: number } {
  const checks: Check[] = [];
  const add = (check: string, passed: boolean, severity: Check["severity"], detail?: string) => checks.push({ check, passed, severity, detail });
  const body = a.bodyMarkdown ?? "";
  const w = words(body), min = rules.minWords ?? GATE_MIN_WORDS;
  add(`Bài đủ dài (≥ ${min} chữ)`, w >= min, "major", `${w} chữ`);
  add("Tiêu đề ≤ 65 ký tự", (a.title ?? "").length <= 65, "minor", `${(a.title ?? "").length} ký tự`);
  const ml = (a.metaDescription ?? "").length;
  add("Meta 120-160 ký tự", ml >= 120 && ml <= 160, "minor", `${ml} ký tự`);
  const kw = normKw(a.keyword ?? "");
  if (kw) {
    add("Từ khoá chính có trong tiêu đề", hasPhrase(a.title ?? "", kw), "major");
    add("Từ khoá chính có trong meta", hasPhrase(a.metaDescription ?? "", kw), "minor");
    add("Từ khoá chính ở 150 chữ đầu", hasPhrase(body.split(/\s+/).slice(0, 150).join(" "), kw), "minor");
  }
  const h2 = (body.match(/^##\s+\S/gm) ?? []).length;
  add("Có ít nhất 4 mục H2", h2 >= 4, "major", `${h2} mục`);
  add("Không có tiêu đề H1 trong thân bài", !/^#\s+\S/m.test(body), "major");
  const faq = /^##\s+câu hỏi thường gặp/im.test(body), faqQ = (body.match(/^###\s+\S/gm) ?? []).length;
  add("Có mục Câu hỏi thường gặp (≥ 2 câu)", faq && faqQ >= 2, "minor");
  // Chưa đọc được trang nào của website (chưa nối WordPress, không có sitemap) thì người viết không có địa chỉ thật để chèn → không tính lỗi.
  if (rules.siteLinks === 0) add("Có ≥ 2 liên kết nội bộ", true, "minor", "website chưa có danh sách trang để liên kết");
  else add("Có ≥ 2 liên kết nội bộ", (a.internalLinks ?? []).length >= 2, "minor", `${(a.internalLinks ?? []).length} liên kết`);
  const longPara = body.split(/\n{2,}/).filter((p) => !/^\s*(#|[-*]|\d+\.|\||!\[)/.test(p) && words(p) > 140).length;
  add("Không có đoạn quá dài (> 140 chữ)", longPara === 0, "minor", `${longPara} đoạn`);
  const bad = (rules.bannedChars ?? []).filter((c) => c && `${a.title}${a.metaDescription}${body}`.includes(c));
  add("Không có ký tự cấm theo DNA", bad.length === 0, "major", bad.join(" "));
  // Câu phủ định ("máy KHÔNG chống nước", "không cam kết kết quả") là nói đúng luật, không phải vi phạm — dùng chung bộ dò của bước Duyệt.
  const claims = forbiddenHits(`${a.title} ${a.metaDescription} ${body}`, (rules.forbidden ?? []).filter(Boolean));
  add("Không có tuyên bố bị cấm theo DNA", claims.length === 0, "fatal", claims.join("; "));
  // GEO + chống trùng + sổ lỗi + câu khẳng định có nguồn (seo-geo-core, chạy bằng code). Mật độ từ khoá: chỉ chặn nhồi, không có mức tối thiểu.
  checks.push(...geoChecks(a, rules.geo));
  return { checks, cap: capOf(checks) };
}
/** Trần điểm theo các lỗi luật: chí mạng 60 · nặng 89 · từ 2 lỗi nhẹ 94 · còn lại 100. Gợi ý (hint) không tính. */
export function capOf(checks: Check[]): number {
  const failed = checks.filter((c) => !c.passed && c.severity !== "hint");
  return failed.some((c) => c.severity === "fatal") ? 60 : failed.some((c) => c.severity === "major") ? 89 : failed.filter((c) => c.severity === "minor").length >= 2 ? 94 : 100;

}
export const failedChecks = (checks: Check[], withHints = true) => checks.filter((c) => !c.passed && (withHints || c.severity !== "hint")).map((c) => `${c.check}${c.detail ? ` (${c.detail})` : ""}`);

// ---------------- Bài học từ kết quả thứ hạng ----------------
export type Outcome = { keyword: string; kind: string; intent: string; words: number; score: number | null; rounds: number | null; daysLive: number; position: number | null };
export type LessonDraft = { key: string; statement: string; evidence: Record<string, unknown> };
const bucket = (n: number) => (n < 1200 ? "dưới 1.200 chữ" : n < 1800 ? "1.200-1.800 chữ" : "trên 1.800 chữ");
const KIND_VI: Record<string, string> = { super_broad: "siêu rộng", long_tail: "dài", industry: "ngành", product: "sản phẩm", short: "ngắn", geo: "địa lý", trend: "xu hướng" };
/**
 * So sánh các bài đã lên mạng ≥ 7 ngày theo nhóm (loại từ khoá, ý định, độ dài): nhóm nào lên top 10 nhiều hơn rõ rệt thì thành bài học.
 * Cần ≥ 3 bài/nhóm và chênh ≥ 30 điểm phần trăm so với mức chung — tránh rút kết luận từ 1-2 bài.
 */
export function lessonsFromOutcomes(items: Outcome[]): LessonDraft[] {
  const done = items.filter((i) => i.daysLive >= 7);
  if (done.length < 6) return [];
  const rate = (xs: Outcome[]) => (xs.length ? xs.filter((x) => x.position != null && x.position <= 10).length / xs.length : 0);
  const base = rate(done);
  const out: LessonDraft[] = [];
  const dims: [string, (i: Outcome) => string, (g: string) => string][] = [
    ["kind", (i) => i.kind, (g) => `từ khoá ${KIND_VI[g] ?? g}`], ["intent", (i) => i.intent, (g) => `ý định ${g === "transactional" ? "sắp mua" : g === "commercial" ? "so sánh" : g === "info" ? "tìm hiểu" : g}`], ["length", (i) => bucket(i.words), (g) => `độ dài ${g}`],
  ];
  for (const [dim, pick, label] of dims) {
    const groups = new Map<string, Outcome[]>();
    for (const i of done) groups.set(pick(i), [...(groups.get(pick(i)) ?? []), i]);
    for (const [g, xs] of groups) {
      if (xs.length < 3) continue;
      const r = rate(xs), diff = r - base;
      if (Math.abs(diff) < 0.3) continue;
      const top = xs.filter((x) => x.position != null && x.position <= 10).length;
      out.push({
        key: `outcome:${dim}:${g}:${diff > 0 ? "up" : "down"}`,
        statement: diff > 0
          ? `Bài ${label(g)} đang thắng: ${top}/${xs.length} bài lên top 10 sau ≥ 7 ngày (mức chung ${Math.round(base * 100)}%). Ưu tiên dạng này khi chọn và viết bài.`
          : `Bài ${label(g)} kém hiệu quả: chỉ ${top}/${xs.length} bài lên top 10 sau ≥ 7 ngày (mức chung ${Math.round(base * 100)}%). Giảm ưu tiên hoặc đổi cách viết dạng này.`,
        evidence: { source: "seo_rank + seo_eval", dimension: dim, group: g, n: xs.length, top10: top, baseRatePct: Math.round(base * 100), keywords: xs.slice(0, 5).map((x) => x.keyword) },
      });
    }
  }
  return out;
}
export type CriterionStat = { key: string; label: string; avg: number; n: number; fixes: string[] };
/** Tiêu chí hay mất điểm (TB < 90 qua ≥ 4 lượt chấm) → quy tắc viết kèm cách sửa AI đã nêu nhiều nhất. */
export function lessonsFromWeakCriteria(stats: CriterionStat[]): LessonDraft[] {
  return stats.filter((s) => s.n >= 4 && s.avg < 90).sort((a, b) => a.avg - b.avg).slice(0, 3).map((s) => ({
    key: `weak:${s.key}`,
    statement: `Điểm yếu lặp lại của bài SEO: "${s.label}" chỉ TB ${Math.round(s.avg)}/100 qua ${s.n} lượt chấm. Làm ngay từ bản đầu${s.fixes.length ? `: ${s.fixes.slice(0, 2).join("; ")}` : ""}.`,
    evidence: { source: "seo_eval", criterion: s.key, avg: Math.round(s.avg * 10) / 10, n: s.n },
  }));
}

// ---------------- Báo cáo Telegram ----------------
export type DayReport = {
  date: string; target: number; passScore: number;
  published: { title: string; keyword: string; score: number; rounds: number }[];
  held: { title: string; keyword: string; score: number; why: string }[];
  inProgress: number; refreshed: { title: string; score: number }[];
  avgScore: number | null;
  rank: { tracked: number; measured: number; top3: number; top10: number; up: { keyword: string; from: number | null; to: number }[]; down: { keyword: string; from: number; to: number | null }[]; note?: string };
  gsc?: { clicks: number; impressions: number; avgPosition: number | null; siteUrl: string } | null;
  ga4?: { sessions: number; users: number; organicSessions: number; keyEvents: number } | null;
  sites?: { host: string; primary: boolean; clicks: number | null; impressions: number | null; avgPosition: number | null; sessions: number | null; organicSessions: number | null; error: string | null }[];
  competitor: { name: string; title: string }[];
  tomorrow: string[]; lessons: string[]; warnings: string[]; paused: boolean; directives: string[];
};
const dmy = (iso: string) => iso.slice(8, 10) + "/" + iso.slice(5, 7);
export function buildDailyReport(r: DayReport): string {
  const L: string[] = [`📊 SEO Agent · báo cáo ${dmy(r.date)}${r.paused ? " · ⏸ ĐANG DỪNG" : ""}`];
  L.push(`✍️ Đã đăng ${r.published.length}/${r.target} bài (chỉ đăng bài ≥ ${r.passScore} điểm)${r.avgScore != null ? ` · điểm TB ${r.avgScore}` : ""}`);
  for (const p of r.published.slice(0, 8)) L.push(`  ✅ ${p.score} · ${p.title} (${p.rounds} vòng)`);
  if (r.refreshed.length) { L.push(`🔧 Làm mới ${r.refreshed.length} bài đã đăng:`); for (const p of r.refreshed.slice(0, 5)) L.push(`  ✅ ${p.score} · ${p.title}`); }
  if (r.held.length) { L.push(`⛔ Giữ lại ${r.held.length} bài chưa đủ ${r.passScore} điểm (không đăng):`); for (const h of r.held.slice(0, 5)) L.push(`  • ${h.score} · ${h.title}: ${h.why}`); }
  if (r.inProgress) L.push(`⏳ Còn ${r.inProgress} bài đang viết/chấm`);
  const k = r.rank;
  L.push(k.measured ? `📈 Thứ hạng (${k.measured}/${k.tracked} từ khoá đã đo): top 3 ${k.top3} · top 10 ${k.top10}` : `📈 Thứ hạng: ${k.note ?? "chưa có số đo"}`);
  for (const u of k.up.slice(0, 4)) L.push(`  ↑ ${u.keyword}: ${u.from ?? ">30"} → ${u.to}`);
  for (const d of k.down.slice(0, 4)) L.push(`  ↓ ${d.keyword}: ${d.from} → ${d.to ?? ">30"}`);
  if (r.gsc) L.push(`🔎 Search Console 28 ngày: ${r.gsc.clicks.toLocaleString("vi-VN")} lượt bấm · ${r.gsc.impressions.toLocaleString("vi-VN")} hiển thị${r.gsc.avgPosition != null ? ` · hạng TB ${r.gsc.avgPosition}` : ""}`);
  if (r.ga4) L.push(`📈 Google Analytics 28 ngày: ${r.ga4.sessions.toLocaleString("vi-VN")} phiên · ${r.ga4.users.toLocaleString("vi-VN")} người dùng · ${r.ga4.organicSessions.toLocaleString("vi-VN")} phiên từ Google tìm kiếm${r.ga4.keyEvents ? ` · ${r.ga4.keyEvents.toLocaleString("vi-VN")} sự kiện chính` : ""}`);
  if ((r.sites?.length ?? 0) > 1) {
    const n = (v: number) => v.toLocaleString("vi-VN");
    L.push("🌐 Từng website (28 ngày):");
    for (const x of r.sites!) {
      const parts = [x.clicks != null ? `${n(x.clicks)} bấm · ${n(x.impressions ?? 0)} hiển thị${x.avgPosition != null ? ` · hạng TB ${x.avgPosition}` : ""}` : null, x.sessions != null ? `${n(x.sessions)} phiên (${n(x.organicSessions ?? 0)} từ Google)` : null].filter(Boolean);
      L.push(`• ${x.host}${x.primary ? " (chính)" : ""}: ${parts.length ? parts.join(" · ") : "chưa có số liệu"}${x.error ? ` ⚠️ ${x.error.slice(0, 80)}` : ""}`);
    }
  }
  if (r.competitor.length) { L.push("🕵️ Đối thủ vừa đăng:"); for (const c of r.competitor.slice(0, 3)) L.push(`  • ${c.name}: ${c.title}`); }
  if (r.lessons.length) { L.push("🧠 Vừa tự rút bài học:"); for (const l of r.lessons.slice(0, 3)) L.push(`  • ${l}`); }
  if (r.tomorrow.length) { L.push("🗓 Dự kiến ngày mai:"); for (const t of r.tomorrow.slice(0, 5)) L.push(`  • ${t}`); }
  if (r.directives.length) L.push(`📝 Đang áp dụng ${r.directives.length} chỉ dẫn của Sếp`);
  for (const w of r.warnings) L.push(`⚠️ ${w}`);
  L.push(r.paused ? "Gõ /seo chay để chạy lại." : "Chạy tự động 100%. Gõ /seo dung để dừng, /seo sua <yêu cầu> để chỉnh.");
  return L.join("\n");
}
export function buildPlanNote(i: { date: string; items: { title: string; kind: string }[]; passScore: number }): string {
  return [`🗓 SEO Agent · hôm nay ${dmy(i.date)} sẽ làm ${i.items.length} bài (chỉ đăng bài ≥ ${i.passScore} điểm):`, ...i.items.slice(0, 10).map((x) => `  • ${x.kind}: ${x.title}`)].join("\n");
}

// ---------------- Lệnh Telegram ----------------
export type SeoCommand = { cmd: "status" | "pause" | "resume" | "run" | "report" | "edit" | "remove" | "help"; arg?: string };
/** "/seo", "/seo dừng", "/seo chạy", "/seo sửa <yêu cầu>", "/seo bỏ 2", "/seo báo cáo". Không phải lệnh /seo → null. */
export function parseSeoCommand(text: string): SeoCommand | null {
  const m = /^\/seo(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const rest = (m[1] ?? "").trim();
  if (!rest) return { cmd: "status" };
  const [head, ...tail] = rest.split(/\s+/);
  const f = fold(head), arg = tail.join(" ").trim();
  if (["dung", "stop", "tam dung"].includes(f)) return { cmd: "pause" };
  if (["chay", "tiep", "tiep tuc", "bat", "start", "resume"].includes(f)) return { cmd: "resume" };
  if (["ngay", "lam ngay", "run"].includes(f)) return { cmd: "run" };
  if (["baocao", "bao", "report"].includes(f)) return { cmd: "report" };
  if (["sua", "chinh", "edit", "luu y", "yeu cau"].includes(f)) return arg.length >= 3 ? { cmd: "edit", arg } : { cmd: "help" };
  if (["bo", "xoa", "remove"].includes(f)) return { cmd: "remove", arg };
  return { cmd: "help" };
}
export const SEO_HELP = [
  "SEO Agent chạy tự động 100%. Lệnh:",
  "/seo · xem trạng thái hôm nay",
  "/seo dung · tạm dừng (không viết, không đăng)",
  "/seo chay · chạy lại",
  "/seo ngay · chạy lượt viết ngay bây giờ",
  "/seo sua <yêu cầu> · thêm chỉ dẫn mới, ví dụ: /seo sua giọng văn gần gũi hơn, mỗi bài có 1 ví dụ thực tế",
  "/seo bo <số> · bỏ một chỉ dẫn (xem số ở /seo)",
  "/seo baocao · gửi báo cáo ngay",
].join("\n");
