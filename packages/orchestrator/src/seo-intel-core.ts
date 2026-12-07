/**
 * SEO Agent — phần thuần (không DB, không mạng): đọc dữ liệu nguồn, phân loại ý định, chấm điểm ưu tiên,
 * chọn bài mỗi ngày, gợi ý tối ưu theo thứ hạng, kiểm tra tên miền đối thủ. Tách riêng để test chắc, và để
 * phần việc lặp lại này chạy bằng code, KHÔNG tốn token AI.
 */

// ---------------- Nhóm từ khoá ----------------
export const KEYWORD_KINDS = ["super_broad", "long_tail", "industry", "product", "short", "geo", "trend"] as const;
export type KeywordKind = (typeof KEYWORD_KINDS)[number];
export const KIND_LABEL: Record<KeywordKind, string> = {
  super_broad: "Siêu rộng", long_tail: "Từ khoá dài", industry: "Từ khoá ngành", product: "Từ khoá sản phẩm",
  short: "Từ khoá ngắn", geo: "Từ khoá địa lý", trend: "Xu hướng 24-72h",
};
export type Intent = "transactional" | "commercial" | "info" | "navigational";

// ---------------- Chuẩn hoá chữ ----------------
/** Chữ thường, bỏ dấu tiếng Việt: dùng để so khớp. */
export const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
/** Từ khoá chuẩn: chữ thường, gọn khoảng trắng, bỏ dấu câu thừa hai đầu (giữ dấu tiếng Việt). */
export const normKw = (s: string) => s.toLowerCase().replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").replace(/^[\s"'“”.,;:!?-]+|[\s"'“”.,;:!?-]+$/g, "").trim();
export const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const tokens = (s: string) => ` ${fold(s).replace(/[^a-z0-9%]+/g, " ").trim()} `;
/** Có chứa nguyên cụm (ranh giới từ, không phân biệt dấu). */
export const hasPhrase = (text: string, phrase: string) => { const p = tokens(phrase).trim(); return p.length > 0 && tokens(text).includes(` ${p} `); };

// ---------------- Ý định tìm kiếm ----------------
const TRANSACTIONAL = ["gia", "hoc phi", "bao gia", "mua", "dang ky", "dat lich", "khuyen mai", "uu dai", "khai giang", "lien he", "tu van", "lich hoc", "dat hang", "thanh toan", "tra gop", "mien phi", "voucher", "coupon"];
const COMMERCIAL = ["review", "danh gia", "so sanh", "tot nhat", "top", "nen chon", "co tot khong", "co nen", "uy tin", "dia chi", "o dau", "kinh nghiem", "vs", "hay nhat", "chat luong", "co hieu qua khong", "lua dao"];
export function classifyIntent(keyword: string, brandTerms: string[] = []): Intent {
  const f = ` ${fold(keyword)} `;
  if (brandTerms.some((b) => b && f.includes(` ${fold(b)} `)) && wordCount(keyword) <= 3) return "navigational";
  if (TRANSACTIONAL.some((w) => f.includes(` ${w} `))) return "transactional";
  if (COMMERCIAL.some((w) => f.includes(` ${w} `))) return "commercial";
  return "info";
}

// ---------------- Điểm ưu tiên ----------------
/**
 * Điểm ưu tiên 0-100 (KHÔNG phải lượng tìm kiếm — nguồn miễn phí không có số này). Xếp theo khả năng ra khách:
 * nhóm từ khoá, ý định mua, độ phổ biến (thứ tự gợi ý của Google), độ liên quan DNA, và độ nóng của xu hướng.
 */
const KIND_BASE: Record<KeywordKind, number> = { product: 62, geo: 62, long_tail: 55, industry: 52, trend: 50, short: 48, super_broad: 40 };
const INTENT_BONUS: Record<Intent, number> = { transactional: 18, commercial: 12, info: 0, navigational: -10 };
export function scoreKeyword(i: { kind: KeywordKind; intent: Intent; rank?: number | null; relevance?: number; trendTraffic?: number | null; ageHours?: number | null }): number {
  let s = KIND_BASE[i.kind] + INTENT_BONUS[i.intent];
  if (i.rank != null) s += Math.max(0, 10 - i.rank);
  s += Math.round(Math.max(0, Math.min(1, i.relevance ?? 0)) * 15);
  if (i.kind === "trend") {
    s += Math.min(25, Math.round(Math.log10(Math.max(1, i.trendTraffic ?? 0) + 1) * 6));
    if (i.ageHours != null) s -= Math.min(20, Math.floor(Math.max(0, i.ageHours - 24) / 6));
  }
  return Math.max(0, Math.min(100, s));
}

// ---------------- Google Autocomplete ----------------
export const autocompleteUrl = (term: string, hl = "vi", gl = "vn") => `https://suggestqueries.google.com/complete/search?client=firefox&hl=${hl}&gl=${gl}&q=${encodeURIComponent(term)}`;
/** Phản hồi dạng ["từ khoá", ["gợi ý 1", …]] → danh sách gợi ý đã chuẩn hoá, không trùng. */
export function parseAutocomplete(text: string): string[] {
  try {
    const j = JSON.parse(text);
    const list = Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
    return [...new Set(list.filter((x: unknown): x is string => typeof x === "string").map(normKw).filter(Boolean))];
  } catch { return []; }
}

// ---------------- Google Trends (RSS tìm kiếm đang lên) ----------------
export type TrendItem = { title: string; traffic: number; publishedAt: string | null; news: string[] };
const xmlText = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();
/** "2000+" / "1M+" → số. */
export function parseTraffic(raw: string | undefined): number {
  const m = /([\d.,]+)\s*([KMB])?/i.exec(raw ?? "");
  if (!m) return 0;
  const suffix = (m[2] ?? "").toUpperCase() as "" | "K" | "M" | "B";
  // Có K/M/B: dấu chấm/phẩy là phần thập phân ("1,5M"); không có: là dấu phân cách hàng nghìn ("2,000+").
  const n = Number(suffix ? m[1].replace(",", ".") : m[1].replace(/[.,]/g, ""));
  const mult = suffix ? { K: 1e3, M: 1e6, B: 1e9 }[suffix] : 1;
  return Number.isFinite(n) ? Math.round(n * mult) : 0;
}
export function parseTrendsRss(xml: string): TrendItem[] {
  const out: TrendItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const body = m[1];
    const title = /<title>([\s\S]*?)<\/title>/.exec(body)?.[1];
    if (!title) continue;
    const pub = /<pubDate>([\s\S]*?)<\/pubDate>/.exec(body)?.[1];
    const t = pub ? Date.parse(xmlText(pub)) : NaN;
    out.push({
      title: normKw(xmlText(title)),
      traffic: parseTraffic(/<ht:approx_traffic>([\s\S]*?)<\/ht:approx_traffic>/.exec(body)?.[1]),
      publishedAt: Number.isFinite(t) ? new Date(t).toISOString() : null,
      news: [...body.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)].map((x) => xmlText(x[1])).slice(0, 4),
    });
  }
  return out;
}

const STOP = new Set(["va", "la", "cua", "cho", "voi", "mot", "cac", "nhung", "the", "nao", "khong", "co", "duoc", "de", "trong", "tren", "nguoi", "viec", "nam", "ngay", "vn", "tai"]);
/**
 * Từ điển ngành rút từ DNA: nguyên cụm 2-5 chữ (tên ngành, tên sản phẩm, tên nhóm khách…) + từ đơn có nghĩa (≥ 5 chữ cái).
 * KHÔNG tách mọi cặp từ liền nhau: làm vậy "hôm nay", "ngày nay"… lọt vào từ điển và xu hướng không liên quan cũng khớp.
 */
export function lexiconFrom(texts: string[], extra: string[] = []): string[] {
  const set = new Set<string>();
  for (const t of texts) {
    for (const part of t.replace(/\([^)]*\)/g, " ").split(/[\n,;:/|&•·.!?]+|\svà\s/i)) {
      const words = fold(part).replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
      if (words.length >= 2 && words.length <= 5 && !words.every((w) => STOP.has(w))) set.add(words.join(" "));
      for (const w of words) if (!STOP.has(w) && (w.length >= 5 || ["ceo", "seo", "crm", "kpi", "okr"].includes(w))) set.add(w);
    }
  }
  for (const e of extra) set.add(fold(e));
  return [...set];
}
/** Cặp từ liền nhau (từ ghép 2 âm tiết: "doanh nghiệp", "bán hàng") trong các đoạn văn: bối cảnh khách mục tiêu. Dùng cặp thay vì từ đơn vì từ đơn tiếng Việt rất dễ khớp nhầm ("kinh" trong "kinh nghiệm"). */
export function contextPhrases(texts: string[]): string[] {
  const set = new Set<string>();
  for (const t of texts) {
    for (const part of fold(t).split(/[\n,;:.!?()]+/)) {
      const w = part.replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
      for (let i = 0; i + 2 <= w.length; i++) if (!STOP.has(w[i]) && !STOP.has(w[i + 1]) && w[i].length >= 2 && w[i + 1].length >= 2) set.add(`${w[i]} ${w[i + 1]}`);
    }
  }
  return [...set];
}
/** Từ đơn có nghĩa (≥ 4 chữ cái) trong các đoạn văn: "bối cảnh" của khách mục tiêu, dùng để biết gợi ý Google có lạc sang đối tượng khác không. */
export function contentWords(texts: string[]): string[] {
  const set = new Set<string>();
  for (const t of texts) for (const w of fold(t).replace(/[^a-z0-9\s]+/g, " ").split(/\s+/)) if (w.length >= 4 && !STOP.has(w)) set.add(w);
  return [...set];
}
/** Bối cảnh chung của khách là chủ/quản lý doanh nghiệp (dùng để biết từ khoá có lạc sang đối tượng khác như học sinh, giáo viên không). */
export const AUDIENCE_CONTEXT = ["doanh nghiep", "chu doanh nghiep", "ceo", "startup", "giam doc", "ban hang", "doanh thu", "marketing", "quan ly", "van hanh", "nhan su", "khach hang", "quang cao", "sme", "cua hang", "chu shop"];
/** Phần chung của kinh doanh/SME: xu hướng chạm các chủ đề này gần như luôn đáng viết cho ngành đào tạo / dịch vụ doanh nghiệp. */
export const BUSINESS_LEXICON = ["kinh doanh", "doanh nghiep", "khoi nghiep", "startup", "ceo", "giam doc", "chu doanh nghiep", "marketing", "quang cao", "ban hang", "doanh thu", "loi nhuan", "thue", "ke toan", "tuyen dung", "nhan su", "luong", "luat lao dong", "chatgpt", "tri tue nhan tao", "cong cu ai", "ai agent", "ung dung ai", "chuyen doi so", "thuong mai dien tu", "tmdt", "livestream", "tiktok shop", "shopee", "lai suat", "ngan hang", "xuat khau", "dau tu", "quan ly", "dao tao", "hoc vien", "khoa hoc"];
/**
 * Độ liên quan 0-1 của một xu hướng với từ điển ngành: cụm từ ≥ 2 chữ khớp mới tính mạnh (≥ 0.5); một chữ lẻ chỉ 0.35
 * (dễ khớp nhầm); nhiều chỗ khớp cộng thêm. Dưới 0.5 chỉ nên giữ khi có AI chấm lại.
 */
export function trendRelevance(text: string, lexicon: string[]): number {
  let best = 0, hits = 0;
  for (const w of lexicon) {
    if (!w || !hasPhrase(text, w)) continue;
    hits++;
    const n = w.split(" ").length;
    best = Math.max(best, n >= 2 ? 0.5 + 0.1 * Math.min(3, n - 1) : 0.35);
  }
  return Math.min(1, best + Math.min(0.3, 0.1 * Math.max(0, hits - 1)));
}
/** Ngưỡng giữ xu hướng khi KHÔNG có AI chấm lại (chỉ cụm từ ngành rõ ràng). */
export const TREND_RULE_MIN = 0.5;
/**
 * Từ khoá ngắn (1-2 chữ): cụm ngành đã ngắn sẵn + hai nửa của cụm ngành 4 chữ ("đào tạo kinh doanh" → "đào tạo", "kinh doanh"),
 * chỉ giữ nửa nào được Google gợi ý lặp lại ≥ 2 lần. Cụm 3 hoặc ≥ 5 chữ không tách (không biết ranh giới từ ghép → dễ ra cặp vô nghĩa như "tạo kinh").
 */
export function shortHeadsFrom(heads: string[], suggestions: string[]): string[] {
  const out = new Set<string>();
  const sug = suggestions.map(fold);
  for (const h of heads) {
    const w = h.split(" ").filter(Boolean);
    if (w.length <= 2) { out.add(h); continue; }
    if (w.length !== 4) continue;
    for (const half of [w.slice(0, 2), w.slice(2)]) {
      const f = fold(half.join(" "));
      if (!half.some((x) => STOP.has(fold(x))) && sug.filter((x) => hasPhrase(x, f)).length >= 2) out.add(half.join(" "));
    }
  }
  return [...out];
}

// ---------------- Sitemap + trang đối thủ ----------------
export type SitemapEntry = { loc: string; lastmod: string | null };
export function parseSitemap(xml: string): { kind: "index" | "urlset"; entries: SitemapEntry[] } {
  const kind = /<sitemapindex[\s>]/i.test(xml) ? "index" : "urlset";
  const tag = kind === "index" ? "sitemap" : "url";
  const entries: SitemapEntry[] = [];
  for (const m of xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "gi"))) {
    const loc = /<loc>([\s\S]*?)<\/loc>/i.exec(m[1])?.[1];
    if (!loc) continue;
    const lm = /<lastmod>([\s\S]*?)<\/lastmod>/i.exec(m[1])?.[1];
    const t = lm ? Date.parse(xmlText(lm)) : NaN;
    entries.push({ loc: xmlText(loc), lastmod: Number.isFinite(t) ? new Date(t).toISOString() : null });
  }
  return { kind, entries };
}
/** Sitemap con nào đáng đọc: bài viết/tin/blog; bỏ trang, danh mục, thẻ, sản phẩm, ảnh. */
export function pickPostSitemaps(urls: string[], max = 4): string[] {
  const score = (u: string) => (/post|blog|bai-viet|article|news|tin-tuc|bai_viet|kien-thuc|chuyen-muc/i.test(u) ? 2 : 0) - (/page|category|tag|product|image|author|attachment|taxonomy|danh-muc|san-pham/i.test(u) ? 3 : 0);
  return [...urls].sort((a, b) => score(b) - score(a)).filter((u) => score(u) >= 0).slice(0, max);
}
/** Dòng `Sitemap:` trong robots.txt. */
export const sitemapsFromRobots = (txt: string) => [...txt.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
export const looksLikeArticleUrl = (u: string) => { try { const p = new URL(u).pathname; return p.length > 12 && !/\.(jpe?g|png|webp|gif|pdf|zip|css|js)$/i.test(p) && !/\/(tag|category|danh-muc|author|page)\//i.test(p); } catch { return false; } };

export type PageOutline = { title: string; description: string; h1: string; h2: string[]; words: number };
const strip = (s: string) => xmlText(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
/** Rút tiêu đề, meta, H1/H2 và số chữ thân bài từ HTML (regex, không cần thư viện). */
export function htmlOutline(html: string): PageOutline {
  const h = html.replace(/<(script|style|noscript|svg|nav|footer|header|aside|form)[\s\S]*?<\/\1>/gi, " ");
  const title = strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const description = xmlText(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i.exec(html)?.[1] ?? /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i.exec(html)?.[1] ?? "");
  const h1 = strip(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(h)?.[1] ?? "");
  const h2 = [...h.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => strip(m[1])).filter(Boolean).slice(0, 25);
  const main = /<article[\s\S]*?<\/article>/i.exec(h)?.[0] ?? /<main[\s\S]*?<\/main>/i.exec(h)?.[0] ?? h;
  return { title, description, h1, h2, words: wordCount(strip(main)) };
}
/** Tiêu đề bài đối thủ → từ khoá chủ đề: bỏ đuôi thương hiệu ("… | Tên"), ngoặc, số thứ tự đầu câu. */
export function topicOfTitle(title: string): string {
  const t = title.split(/\s[|–—-]\s/)[0].replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/^\s*(top\s*)?\d+\s*(cách|bước|mẹo|lý do|bí quyết)?\s*/i, "$2 ").replace(/[“”"']/g, "");
  return normKw(t).split(" ").slice(0, 12).join(" ");
}
/** Cụm 2 chữ xuất hiện nhiều nhất trong tiêu đề: đối thủ đang đẩy chủ đề nào. */
export function topPhrases(titles: string[], limit = 8): { phrase: string; count: number }[] {
  const c = new Map<string, number>();
  for (const t of titles) {
    const w = fold(topicOfTitle(t)).replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter((x) => x && !STOP.has(x));
    const seen = new Set<string>();
    for (let i = 0; i + 2 <= w.length; i++) { const p = `${w[i]} ${w[i + 1]}`; if (!seen.has(p)) { seen.add(p); c.set(p, (c.get(p) ?? 0) + 1); } }
  }
  return [...c.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([phrase, count]) => ({ phrase, count }));
}

// ---------------- An toàn tên miền (chống gọi nhầm mạng nội bộ) ----------------
/** Chuẩn hoá ô nhập → tên miền công khai (không www, không đường dẫn). Ném lỗi nếu là IP / localhost / tên miền nội bộ. */
export function parseDomain(raw: string): string {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { throw new Error("Tên miền chưa đúng"); }
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (!isPublicHost(host)) throw new Error("Chỉ nhận tên miền website công khai (không phải IP / localhost / địa chỉ nội bộ)");
  return host;
}
export function isPublicHost(host: string): boolean {
  const h = host.toLowerCase();
  if (!h.includes(".") || /^\[/.test(h) || h.includes(":")) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return false;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|test|invalid|example)$/.test(h)) return false;
  return /^[a-z0-9.-]+$/.test(h) && !h.startsWith(".") && !h.includes("..");
}
/** Link thuộc tên miền (hoặc tên miền con) này không. */
export function urlOnDomain(url: string, domain: string): boolean {
  try { const h = new URL(url).hostname.toLowerCase().replace(/^www\./, ""); return h === domain || h.endsWith(`.${domain}`); } catch { return false; }
}
export const hostOf = (url: string) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };

// ---------------- Thứ hạng → đề xuất tối ưu ----------------
export type RankAdvice = { kind: "write" | "optimize" | "update"; title: string; reason: string; priority: number };
/**
 * Luật tối ưu theo thứ hạng (không cần AI). position null = ngoài vùng đo (top 50).
 * previous = lần đo trước (null nếu chưa có).
 */
export function rankAdvice(i: { keyword: string; position: number | null; previous: number | null; hasArticle: boolean; score: number }): RankAdvice | null {
  const { keyword: k, position: p, previous: prev, hasArticle } = i;
  const bonus = Math.round(i.score / 10);
  if (!hasArticle && (p == null || p > 20)) return { kind: "write", title: `Viết bài cho "${k}"`, reason: p == null ? "Đang theo dõi nhưng chưa có bài nào lọt top 50." : `Chưa có bài riêng, đang đứng hạng ${p}.`, priority: 60 + bonus };
  if (p != null && prev != null && p - prev >= 3) return { kind: "optimize", title: `Tụt hạng "${k}": ${prev} → ${p}`, reason: `Tụt ${p - prev} bậc so với lần đo trước. Kiểm tra bài còn đúng ý định tìm kiếm, bổ sung nội dung mới, thêm link nội bộ trỏ về bài.`, priority: 85 + bonus };
  if (p != null && p >= 4 && p <= 10) return { kind: "optimize", title: `"${k}" đang hạng ${p}: đẩy vào top 3`, reason: "Gần top 3 (nhận phần lớn lượt bấm). Làm mới bài: thêm mục FAQ, ví dụ thực tế, link nội bộ, cập nhật tiêu đề/meta.", priority: 75 + bonus };
  if (p != null && p >= 11 && p <= 30) return { kind: "optimize", title: `"${k}" đang hạng ${p}: tăng lực lên trang 1`, reason: "Đã có chỗ đứng nhưng chưa lên trang 1. Bổ sung độ sâu so với bài đang top, thêm link nội bộ và dẫn nguồn.", priority: 65 + bonus };
  if (p != null && p > 30) return { kind: "update", title: `"${k}" hạng ${p}: bài chưa đủ sức`, reason: "Hạng thấp dù đã có bài: viết lại gọn theo ý định tìm kiếm hoặc gộp với bài gần chủ đề.", priority: 50 + bonus };
  return null;
}

// ---------------- Chọn bài mỗi ngày ----------------
export type Candidate = { id: string; keyword: string; kind: KeywordKind; intent: Intent; score: number; freshTrend?: boolean };
/**
 * Chọn n từ khoá (2-5) để viết hôm nay: luôn cố giữ 1 xu hướng nóng (nếu có) và 1 từ khoá ý định mua (nếu có),
 * phần còn lại rải đều theo nhóm (nhóm nào ít bài nhất được chọn trước), trong nhóm lấy điểm cao nhất.
 */
export function pickDaily(cands: Candidate[], n: number): Candidate[] {
  const pool = [...cands].sort((a, b) => b.score - a.score);
  const out: Candidate[] = [];
  const take = (c?: Candidate) => { if (c && !out.includes(c) && out.length < n) out.push(c); };
  take(pool.find((c) => c.kind === "trend" && c.freshTrend));
  take(pool.find((c) => c.intent === "transactional" || c.intent === "commercial" || c.kind === "product"));
  const perKind = (k: KeywordKind) => out.filter((c) => c.kind === k).length;
  // Phần còn lại: luôn lấy từ nhóm đang có ít bài nhất, trong nhóm đó lấy điểm cao nhất → mỗi ngày đủ nhiều nhóm thay vì dồn một loại.
  while (out.length < n) {
    const rest = pool.filter((c) => !out.includes(c)).sort((a, b) => perKind(a.kind) - perKind(b.kind) || b.score - a.score);
    if (!rest.length) break;
    out.push(rest[0]);
  }
  return out;
}
const CITY_FOLDS = ["ha noi", "ho chi minh", "tphcm", "tp hcm", "sai gon", "da nang", "hai phong", "can tho", "hue", "nha trang", "binh duong", "dong nai", "vung tau", "quang ninh", "bac ninh", "thanh hoa", "nghe an", "lam dong", "da lat"];
/**
 * Hai từ khoá cùng chủ đề (gom về một bài): trùng từ, trùng ≥ 80% chữ, hoặc cái này chứa cái kia và chỉ thêm tối đa 1 chữ
 * ("x" và "x online", "x giá"). Thêm tên thành phố ("x hà nội") là trang riêng nên KHÔNG tính là cùng chủ đề.
 */
export function sameTopic(a: string, b: string): boolean {
  const fa = fold(a), fb = fold(b);
  if (fa === fb) return true;
  const [s, l] = fa.length <= fb.length ? [fa, fb] : [fb, fa];
  if (` ${l} `.includes(` ${s} `)) {
    const extra = l.split(" ").length - s.split(" ").length;
    const extraText = l.replace(s, " ").trim();
    if (extra <= 1 && !CITY_FOLDS.some((c) => extraText.includes(c))) return true;
  }
  const wa = new Set(fa.split(" ")), wb = new Set(fb.split(" "));
  const inter = [...wa].filter((w) => wb.has(w)).length;
  return inter / Math.max(wa.size, wb.size) >= 0.8;
}

// ---------------- Xu hướng nhạy cảm ----------------
/** Tin tai nạn, thiên tai, án hình sự, đời tư…: không viết bài SEO bám theo (rủi ro uy tín, dễ bị coi là câu view). */
const SENSITIVE = ["tu vong", "qua doi", "dam tang", "tai nan", "chet", "thiet mang", "chay no", "dong dat", "lu lut", "bao so", "khoi to", "bat giam", "bat tam giam", "truy na", "tu tu", "ly hon", "scandal", "lo clip", "hiep dam", "giet", "tham sat", "ung thu", "benh nhan", "dich benh", "tang le"];
export const isSensitiveTrend = (text: string) => SENSITIVE.some((w) => hasPhrase(text, w));

const TRAILING = new Set(["cho", "va", "cua", "voi", "trong", "de", "tai", "o", "tren", "duoc", "bang", "nhu", "ma"]);
/** Cụm ngành dài (> 5 âm tiết) → lấy 4 âm tiết đầu (danh từ chính), bỏ giới từ thừa ở cuối: "hệ thống agentic ai cho doanh nghiệp" → "hệ thống agentic ai". */
export function trimHead(phrase: string): string {
  let w = normKw(phrase).split(" ").filter(Boolean);
  if (w.length > 5) w = w.slice(0, 4);
  while (w.length > 1 && TRAILING.has(fold(w[w.length - 1]))) w.pop();
  return w.join(" ");
}
