import { logger } from "@dotaka/shared";

/**
 * Tin AI mới (3 ngày gần nhất) từ Google News RSS, làm nguồn SỰ THẬT cho bài blog dạng TIN TỨC.
 *
 * Agent viết bài chạy bằng Claude CLI không có công cụ duyệt web nên không tự biết tin nào là thật. Hệ thống đưa vào brief đúng
 * một tin (tiêu đề + tên báo + ngày) và bắt agent chỉ viết trên tin đó, ghi nguồn. Không lấy được tin (mất mạng, nguồn đổi
 * định dạng) thì trả mảng rỗng: bài sẽ chuyển sang dạng KIẾN THỨC, không bao giờ viết "tin" không có nguồn.
 */
export type NewsItem = { title: string; source: string; date: string; link: string };

const QUERY = '(OpenAI OR Anthropic OR Claude OR Gemini OR ChatGPT OR Nvidia OR "AI Agent" OR "mô hình AI") when:3d';
const FEED = (q: string) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=vi&gl=VN&ceid=VN:vi`;
const TTL_MS = 3 * 3600_000;
let cache: { at: number; items: NewsItem[] } | null = null;

const decode = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ")
  .replace(/\s+/g, " ").trim();
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tag = (xml: string, name: string) => decode(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? "");

/** "d/m/yyyy" theo giờ Việt Nam từ pubDate RFC 822. */
function vnDate(pub: string): string {
  const t = Date.parse(pub);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + 7 * 3600_000);
  return `${d.getUTCDate()}/${d.getUTCMonth() + 1}/${d.getUTCFullYear()}`;
}

/** Đọc RSS thành danh sách tin, mới nhất trước, bỏ trùng tiêu đề, bỏ tin thiếu tên báo. */
export function parseNewsRss(xml: string, limit = 12): NewsItem[] {
  const out: NewsItem[] = [];
  const seen = new Set<string>();
  const rows = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  rows.sort((a, b) => Date.parse(tag(b, "pubDate")) - Date.parse(tag(a, "pubDate")));
  for (const row of rows) {
    const raw = tag(row, "title");
    let source = tag(row, "source");
    let title = raw;
    // Tiêu đề Google News có dạng "Tiêu đề - Tên báo".
    const cut = raw.lastIndexOf(" - ");
    if (cut > 0) { if (!source) source = raw.slice(cut + 3).trim(); title = raw.slice(0, cut).trim(); }
    const key = norm(title);
    if (title.length < 20 || !source || seen.has(key)) continue;
    seen.add(key);
    out.push({ title, source, date: vnDate(tag(row, "pubDate")), link: tag(row, "link") });
    if (out.length >= limit) break;
  }
  return out;
}

export async function fetchAiNews(opts: { now?: number; fetchImpl?: typeof fetch; force?: boolean } = {}): Promise<NewsItem[]> {
  const now = opts.now ?? Date.now();
  if (!opts.force && cache && now - cache.at < TTL_MS) return cache.items;
  try {
    const res = await (opts.fetchImpl ?? fetch)(FEED(QUERY), { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = parseNewsRss(await res.text());
    cache = { at: now, items };
    return items;
  } catch (e) {
    logger.warn("ai_news.fetch_failed", { error: e instanceof Error ? e.message : String(e) });
    return cache?.items ?? [];
  }
}

/** Chỉ dùng cho test. */
export const resetNewsCache = () => { cache = null; };
