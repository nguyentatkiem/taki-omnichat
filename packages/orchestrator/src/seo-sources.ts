/**
 * Kiểm chứng MỞ NGUỒN THẬT bằng code (0 token AI): với mỗi câu có số liệu / năm kèm liên kết nguồn, tải trang nguồn và kiểm
 * con số, năm có thật sự xuất hiện trong trang không. Học từ bước fact_checker của bộ SEO-Agent (mở đúng nguồn, đối chiếu từng chi tiết),
 * làm lại bằng so chuỗi để không tốn lượt AI:
 *  - ok: mọi con số của câu có trong trang nguồn;
 *  - mismatch: trang mở được nhưng thiếu con số → nguồn không nói vậy, hoặc dẫn sai trang;
 *  - dead: liên kết hỏng (404, 410, không phân giải được tên miền);
 *  - blocked: trang chặn máy đọc (403, 429, trang chống bot) → không kết luận được, KHÔNG trừ điểm.
 * Chỉ mở http(s) công khai (bỏ localhost / mạng nội bộ), tối đa 8 liên kết mỗi bài, mỗi liên kết 1 lần (có bộ nhớ đệm).
 */
import type { Check } from "./seo-auto-core.ts";
import { fold } from "./seo-intel-core.ts";

export type HttpLike = (url: string) => Promise<{ ok: boolean; status: number; location: string | null; text: () => Promise<string> }>;
export type SourceStatus = "ok" | "mismatch" | "dead" | "blocked";
export type SourceItem = { url: string; sentence: string; numbers: string[]; status: SourceStatus; missing: string[]; detail?: string };

const LINK_RE = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
const NUM_RE = /\d+(?:[.,]\d+)*\s*%?/g;
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?)/i;

/** Các số đáng kiểm của một câu: %, số ≥ 2 chữ số, năm. Bỏ số thứ tự đầu dòng và số trong chính liên kết. */
export function numbersOf(sentence: string): string[] {
  const s = sentence.replace(LINK_RE, "$1").replace(/https?:\/\/\S+/g, "").replace(/^\s*\d+[.)]\s+/, "");
  return [...new Set((s.match(NUM_RE) ?? []).map((n) => n.replace(/\s+/g, "")).filter((n) => n.endsWith("%") || n.replace(/\D/g, "").length >= 2))];
}
/** Các cách viết cùng một số trong trang nguồn: 4.990.000 / 4,990,000 / 4990000; 1,5 / 1.5; 68% / 68 %. */
export function numberVariants(n: string): string[] {
  const core = n.replace(/%$/, "");
  const digits = core.replace(/[.,]/g, "");
  const out = new Set([core, digits, core.replace(/\./g, ","), core.replace(/,/g, ".")]);
  if (/^\d{1,3}([.,]\d{3})+$/.test(core)) { const raw = core.replace(/[.,]/g, ""); out.add(raw.replace(/\B(?=(\d{3})+(?!\d))/g, ",")); out.add(raw.replace(/\B(?=(\d{3})+(?!\d))/g, ".")); }
  return [...out].filter(Boolean);
}
const pageText = (html: string) => fold(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&[a-z]+;/g, " ")).replace(/\s+/g, " ");
const hasNumber = (text: string, n: string) => numberVariants(n).some((v) => new RegExp(`(^|[^0-9])${v.replace(/[.]/g, "\\.")}($|[^0-9])`).test(text));

/** Câu có số kèm liên kết nguồn ngay trong câu (hoặc liên kết duy nhất của đoạn). */
export function sourcedSentences(md: string): { sentence: string; urls: string[]; numbers: string[] }[] {
  const out: { sentence: string; urls: string[]; numbers: string[] }[] = [];
  for (const para of md.split(/\n{2,}/)) {
    if (/^\s*#/.test(para)) continue;
    const paraUrls = [...para.matchAll(LINK_RE)].map((m) => m[2]);
    for (const s of para.split(/(?<=[.!?…])\s+(?=[\p{Lu}\d"“[])/u)) {
      const nums = numbersOf(s);
      if (!nums.length) continue;
      const urls = [...s.matchAll(LINK_RE)].map((m) => m[2]);
      const use = urls.length ? urls : paraUrls.length === 1 ? paraUrls : [];
      if (use.length) out.push({ sentence: s.replace(LINK_RE, "$1").trim().slice(0, 240), urls: use, numbers: nums });
    }
  }
  return out;
}

async function load(http: HttpLike, url: string): Promise<{ status: "ok" | "dead" | "blocked"; text?: string; detail?: string }> {
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    let host = "";
    try { host = new URL(cur).hostname; } catch { return { status: "dead", detail: "liên kết sai định dạng" }; }
    if (PRIVATE.test(host) || !/^https?:$/.test(new URL(cur).protocol)) return { status: "blocked", detail: "không mở địa chỉ nội bộ" };
    let r: Awaited<ReturnType<HttpLike>>;
    try { r = await http(cur); } catch (e) {
      const m = String((e as Error)?.message ?? e);
      return /ENOTFOUND|EAI_AGAIN|getaddrinfo|ECONNREFUSED/i.test(m) ? { status: "dead", detail: "tên miền không tồn tại / không kết nối được" } : { status: "blocked", detail: m.slice(0, 80) };
    }
    if (r.status >= 300 && r.status < 400 && r.location) { cur = new URL(r.location, cur).toString(); continue; }
    if (r.status === 404 || r.status === 410) return { status: "dead", detail: `HTTP ${r.status}` };
    if (!r.ok) return { status: "blocked", detail: `HTTP ${r.status}` };
    const html = await r.text();
    if (/cf-browser-verification|captcha|just a moment|access denied/i.test(html.slice(0, 4000)) && html.length < 30_000) return { status: "blocked", detail: "trang chống bot" };
    return { status: "ok", text: pageText(html) };
  }
  return { status: "blocked", detail: "quá nhiều lần chuyển hướng" };
}

/** Mở tối đa `max` liên kết nguồn (song song 4) và đối chiếu số. `cache` dùng lại giữa các vòng viết lại của cùng một bài. */
export async function verifySources(md: string, opts: { http: HttpLike; max?: number; cache?: Map<string, Promise<Awaited<ReturnType<typeof load>>>> }): Promise<SourceItem[]> {
  const cache = opts.cache ?? new Map();
  const list = sourcedSentences(md);
  const urls = [...new Set(list.flatMap((x) => x.urls))].slice(0, opts.max ?? 8);
  const get = (u: string) => { if (!cache.has(u)) cache.set(u, load(opts.http, u)); return cache.get(u)!; };
  for (let i = 0; i < urls.length; i += 4) await Promise.all(urls.slice(i, i + 4).map(get));
  const out: SourceItem[] = [];
  for (const x of list) {
    const pages = await Promise.all(x.urls.filter((u) => urls.includes(u)).map(async (u) => ({ u, p: await get(u) })));
    if (!pages.length) continue;
    const okPages = pages.filter((p) => p.p.status === "ok");
    const text = okPages.map((p) => p.p.text ?? "").join(" ");
    const missing = okPages.length ? x.numbers.filter((n) => !hasNumber(text, n)) : [];
    const first = okPages[0] ?? pages[0];
    const status: SourceStatus = okPages.length ? (missing.length ? "mismatch" : "ok") : pages.some((p) => p.p.status === "dead") ? "dead" : "blocked";
    out.push({ url: first.u, sentence: x.sentence, numbers: x.numbers, status, missing, detail: okPages.length ? undefined : first.p.detail });
  }
  return out;
}

/** Kết quả mở nguồn → kiểm tra của cổng: liên kết chết, nguồn không chứa con số (≥ 2 câu sai nguồn là lỗi nặng). Trang chặn máy: không trừ. */
export function sourceChecks(items: SourceItem[]): Check[] {
  if (!items.length) return [];
  const dead = items.filter((i) => i.status === "dead"), mis = items.filter((i) => i.status === "mismatch");
  const checked = items.filter((i) => i.status !== "blocked").length;
  return [
    { check: "Liên kết nguồn mở được", passed: !dead.length, severity: "minor", detail: dead.length ? `${dead.length} liên kết hỏng: ${dead[0].url}` : `${checked}/${items.length} nguồn đã mở` },
    { check: "Số liệu khớp trang nguồn (đã mở nguồn đối chiếu)", passed: !mis.length, severity: mis.length >= 2 ? "major" : "minor",
      detail: mis.length ? `${mis.length} câu: "${mis[0].sentence.slice(0, 90)}" — nguồn ${mis[0].url} không có ${mis[0].missing.join(", ")}` : `${items.filter((i) => i.status === "ok").length} câu khớp nguồn` },
  ];
}
