/**
 * SEO Agent — lõi GEO (Generative Engine Optimization) + chất lượng nội dung, chạy hoàn toàn bằng CODE (0 token).
 *
 * Học lại (không chép) từ bộ SEO-Agent dùng cho blog chuyên gia, viết lại cho website ĐA NGÀNH của TAKI:
 *  - GEO: bài phải được Google AI Overviews / ChatGPT / Perplexity / Gemini TRÍCH DẪN được: câu trả lời thẳng ngay đầu bài,
 *    mỗi H2 mở bằng đoạn trả lời tự đứng được (gọi rõ chủ thể, không "Điều này…"), tiêu đề dạng câu hỏi, định nghĩa "X là…",
 *    tóm tắt nhanh, bảng/danh sách, câu khẳng định có nguồn gắn sát.
 *  - Chất lượng chống "nội dung hàng loạt" (scaled content abuse): tỉ lệ nội dung riêng so với bài đã đăng, tiêu đề/meta không trùng,
 *    meta không lặp khuôn ("… Tìm hiểu ngay!"), không nhồi từ khoá (không có mật độ tối thiểu — Google không công bố mật độ mục tiêu).
 *  - Sổ lỗi: lỗi bản nháp lặp lại thành chỉ dẫn cho bản đầu + quy tắc thay chữ tự vá bằng code (đỡ một vòng AI viết lại).
 *  - Dữ liệu có cấu trúc: microdata FAQPage cho mục "Câu hỏi thường gặp" (an toàn với WordPress: thuộc tính bị lọc thì nội dung vẫn nguyên).
 *  - Quyền truy cập của bot tìm kiếm AI trong robots.txt (OAI-SearchBot, PerplexityBot, Claude-SearchBot…).
 * Mọi ngưỡng là heuristic biên tập, không phải tín hiệu nội bộ của Google.
 */
import { fold, hasPhrase, normKw, wordCount } from "./seo-intel-core.ts";
import type { Article, Check } from "./seo-auto-core.ts";

// ---------------- Chữ & khối ----------------
/** Ký tự vô hình (zero-width, điều hướng hai chiều, soft hyphen…): phá ranh giới từ và là dấu vết văn máy — xoá hẳn, giữ U+00A0. */
const INVISIBLE = /[­᠎​-‏‪-‮⁠-⁤⁦-⁩ㅤ﻿ﾠ]/g;
export const stripInvisible = (s: string) => s.replace(INVISIBLE, "");

const plain = (s: string) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#*_>`|]+/g, " ");
const words = (s: string) => wordCount(plain(s));
const isProse = (block: string) => !/^\s*(#|[-*+]\s|\d+[.)]\s|\||!\[|>|```)/.test(block);
const blocks = (md: string) => md.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
const sentences = (p: string) => plain(p).split(/(?<=[.!?…])\s+(?=[\p{Lu}\d"“])/u).map((s) => s.trim()).filter(Boolean);

export type Section = { heading: string; level: 2 | 3; body: string };
/** Tách thân bài: phần mở (trước H2 đầu) + các mục H2/H3 (body = phần đến tiêu đề kế tiếp). */
export function splitSections(md: string): { intro: string; sections: Section[] } {
  const lines = md.split("\n"), sections: Section[] = [];
  const intro: string[] = [];
  let cur: Section | null = null;
  for (const line of lines) {
    const h = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) { cur = { heading: h[2].trim(), level: h[1].length as 2 | 3, body: "" }; sections.push(cur); continue; }
    if (cur) cur.body += `${line}\n`; else intro.push(line);
  }
  return { intro: intro.join("\n").trim(), sections: sections.map((s) => ({ ...s, body: s.body.trim() })) };
}
const FAQ_RE = /c[âa]u h[ỏo]i th[ưu][ờo]ng g[ặa]p|h[ỏo]i\s*(&|và)\s*đ[áa]p|\bfaq\b/i;
const SUMMARY_RE = /t[óo]m t[ắa]t|đi[ểe]m ch[íi]nh|[ýy] ch[íi]nh|key takeaways|nh[ìi]n nhanh/i;
export const isQuestion = (h: string) => /\?\s*$/.test(h) || /^(vì sao|tại sao|làm sao|làm thế nào|cách nào|khi nào|ở đâu|bao nhiêu|bao lâu|có nên|có phải|có cần|nên chọn|ai nên|what|how|why|when|which)\b/i.test(h.trim()) || /\b(là gì|là ai|thế nào|ra sao|bao nhiêu|bao lâu|ở đâu|khi nào|không)\??$/i.test(h.trim());

/** Câu hỏi + trả lời của mục "Câu hỏi thường gặp" (### câu hỏi → các đoạn sau đó). */
export function faqOf(md: string): { q: string; a: string }[] {
  const { sections } = splitSections(md);
  const i = sections.findIndex((s) => s.level === 2 && FAQ_RE.test(s.heading));
  if (i < 0) return [];
  const out: { q: string; a: string }[] = [];
  for (const s of sections.slice(i + 1)) {
    if (s.level === 2) break;
    const a = plain(s.body).replace(/\s+/g, " ").trim();
    if (a) out.push({ q: s.heading.replace(/^\d+[.)]\s*/, ""), a });
  }
  return out;
}

// ---------------- Câu khẳng định cần nguồn ----------------
/** Câu người đọc (và AI) sẽ hỏi "lấy đâu ra?": số %, số lượng lớn, năm, dẫn nghiên cứu, so sánh định lượng, khẳng định tuyệt đối. */
const CLAIM_RE = /(\d+(?:[.,]\d+)?\s*%|\bphần trăm\b|\b(?:19|20)\d{2}\b|\d[\d.,]*\s*(?:triệu|tỷ|tỉ|nghìn|ngàn)\b|\btheo (?:nghiên cứu|báo cáo|khảo sát|thống kê|số liệu|dữ liệu)|\bnghiên cứu (?:của|cho thấy|chỉ ra)|\bkhảo sát (?:của|cho thấy)|\bgấp (?:đôi|ba|\d+(?:[.,]\d+)?\s*lần)|\b(?:nhanh|cao|nhiều|thấp|rẻ) hơn \d|\bhàng đầu\b|\bduy nhất\b|\bsố (?:1|một) (?:việt nam|thị trường|thế giới)|\btốt nhất (?:việt nam|thị trường|thế giới)|\b100% (?:hiệu quả|thành công|an toàn))/iu;
const HYPO_RE = /^(ví dụ|giả sử|xét một ví dụ)|trong ví dụ (này|trên)/iu;
const NEGATED_RE = /không (?:phải )?(?:là )?(?:\S+\s){0,4}(?:duy nhất|hàng đầu)/iu;
/** "Theo/theo + Tên riêng" (Theo Báo Dân trí, theo Google…), liên kết nguồn, "Nguồn:". "Theo khảo sát…" (chữ thường, không tên) KHÔNG tính. */
const CITE_RE = /\]\(https?:\/\/|\[\d{1,2}\](?!\()|[Nn]gu[ồo]n\s*:|(?:^|[\s(,])[Tt]heo (?:\p{Lu}|\[)|\([Nn]gu[ồo]n|(?:^|\s)do \p{Lu}[\p{L}\d]+ công bố/u;
const NUM_RE = /\d+(?:[.,]\d+)*/g;

export type Claim = { sentence: string; cited: boolean };
/**
 * Câu khẳng định và có nguồn gắn trong khoảng ±200 ký tự (liên kết nguồn, "Theo + Tên tổ chức", "Nguồn:").
 * `known`: dữ kiện đã xác minh của doanh nghiệp (DNA: giá, số liệu công bố) — câu mà mọi con số đều có trong đây coi như có nguồn.
 * Ví dụ giả định có nhãn ("Ví dụ:", "trong ví dụ này") và câu phủ định ("không phải kênh duy nhất") không tính.
 */
export function claimsOf(md: string, known = ""): Claim[] {
  const knownNums = new Set((known.match(NUM_RE) ?? []).map((n) => n.replace(/[.,]/g, "")));
  const out: Claim[] = [];
  // Bỏ mục "Nguồn tham khảo" cuối bài: đó là danh sách nguồn, không phải câu khẳng định.
  const text = md.replace(/^#{2,3}\s*(nguồn|tài liệu tham khảo|nguồn tham khảo|tham khảo|references)\b[^\n]*\n[\s\S]*?(?=^##\s|(?![\s\S]))/gimu, "").replace(/^#{1,6}\s.*$/gm, "");
  for (const para of blocks(text)) {
    for (const s of sentences(para)) {
      if (!CLAIM_RE.test(s) || HYPO_RE.test(s) || NEGATED_RE.test(s)) continue;
      const nums = (s.match(NUM_RE) ?? []).map((n) => n.replace(/[.,]/g, "")).filter((n) => n.length > 1);
      const fromDna = nums.length > 0 && nums.every((n) => knownNums.has(n)) && !/theo (nghiên cứu|báo cáo|khảo sát)/i.test(s);
      const at = para.indexOf(s.slice(0, 24));
      const win = at >= 0 ? para.slice(Math.max(0, at - 200), at + s.length + 200) : para;
      out.push({ sentence: s.slice(0, 220), cited: fromDna || CITE_RE.test(win) });
    }
  }
  return out;
}

// ---------------- Trùng lặp / khuôn ----------------
export const shingles = (s: string, n = 8) => {
  const w = fold(plain(s)).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean), out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
};
/** Tỉ lệ nội dung riêng (0-1): phần chuỗi 8 chữ liền nhau KHÔNG có ở bài nào khác của website. Bài blog kỳ vọng gần 1. */
export function uniqueness(body: string, others: string[], pre?: Set<string>[]): number {
  const mine = shingles(body);
  if (!mine.size || !others.length) return 1;
  const seen = new Set<string>();
  for (const [i, o] of others.entries()) for (const x of pre?.[i] ?? shingles(o)) if (mine.has(x)) seen.add(x);
  return Math.round((1 - seen.size / mine.size) * 100) / 100;
}
const CTA_TAIL = /(tìm hiểu|xem|đọc|khám phá|đăng ký|bắt đầu|liên hệ|click|bấm)\s+(ngay|thêm)\s*(hôm nay)?\s*[!.…]*\s*$/iu;
/** Meta lặp khuôn: mở bằng lại nguyên tiêu đề, hoặc trùng tiêu đề, hoặc chỉ có tiêu đề + câu kêu gọi khuôn. */
export function templatedMeta(title: string, meta: string): string | null {
  const t = fold(title).replace(/[^a-z0-9 ]+/g, " ").trim(), m = fold(meta).replace(/[^a-z0-9 ]+/g, " ").trim();
  if (!t || !m) return null;
  if (m === t) return "meta trùng tiêu đề";
  if (m.startsWith(t.slice(0, Math.min(t.length, 40))) && CTA_TAIL.test(meta)) return "meta = tiêu đề + câu kêu gọi khuôn";
  if (m.startsWith(t.slice(0, Math.min(t.length, 40)))) return "meta mở bằng lại nguyên tiêu đề";
  return null;
}

// ---------------- Kiểm GEO ----------------
export type GeoContext = {
  /** Các bài khác của website (đã đăng / đã duyệt) để chống trùng. */
  others?: { title: string; meta: string; body: string }[];
  /** shingles(others[i].body) tính sẵn (trang kiểm nhiều bài một lúc) — không bắt buộc. */
  otherSets?: Set<string>[];
  /** Dữ kiện đã xác minh (DNA) — con số có trong đây không cần liên kết nguồn. */
  known?: string;
  /** Quy tắc sổ lỗi không tự vá được (cụm phải tránh). */
  avoid?: { pattern: string; message: string }[];
  /** Dạng bài theo content pillar: tin tức bật luật nguồn chặt; hướng dẫn đòi các bước đánh số. */
  mode?: "knowledge" | "news" | "guide";
  /** Brief người viết tự lập trong cùng lượt viết: câu hỏi bài phải trả lời + tài sản riêng hứa có. */
  brief?: { questions?: string[]; asset?: string } | null;
};
const Q_STOP = new Set(["nao", "gi", "sao", "the", "nhu", "khong", "nen", "co", "la", "cua", "cho", "voi", "nhung", "cac", "mot", "bao", "nhieu", "lau", "vi", "tai", "lam", "duoc", "khi", "nay", "do", "hay"]);
const PRONOUN_START = /^(nó|điều này|việc này|cái này|như đã (đề cập|nói|trình bày)|như trên|ở trên|đây là|những điều này|chúng)\b/iu;

/**
 * Kiểm GEO + chất lượng. Mức "hint" KHÔNG hạ trần điểm (không bắt viết lại riêng — đỡ token) nhưng vào danh sách sửa khi bài
 * đằng nào cũng phải viết lại, và vào lượt chấm AI qua tiêu chí GEO.
 */
export function geoChecks(a: Article, ctx: GeoContext = {}): Check[] {
  const checks: Check[] = [];
  const add = (check: string, passed: boolean, severity: Check["severity"], detail?: string) => checks.push({ check, passed, severity, detail });
  const body = a.bodyMarkdown ?? "", kw = normKw(a.keyword ?? "");
  const { intro, sections } = splitSections(body);

  // 1. Answer-first: đoạn mở trước H2 đầu trả lời thẳng, có từ khoá trong 2 câu đầu.
  const introProse = blocks(intro).filter(isProse), lead = introProse[0] ?? "";
  const leadSents = sentences(lead).slice(0, 2).join(" ");
  add("GEO: mở bài trả lời thẳng (đoạn đầu ≥ 40 chữ, từ khoá trong 2 câu đầu)", words(lead) >= 40 && (!kw || hasPhrase(leadSents, kw)), "minor", `${words(lead)} chữ`);
  // 2. Mỗi H2 (trừ FAQ) mở bằng một đoạn văn trả lời thẳng — khối trích dẫn tự đứng được.
  const h2 = sections.filter((s) => s.level === 2 && !FAQ_RE.test(s.heading));
  const opens = h2.map((s) => blocks(s.body)[0] ?? "");
  const proseOpen = opens.filter((b) => isProse(b) && words(b) >= 25).length;
  add("GEO: mỗi mục H2 mở bằng đoạn trả lời trực tiếp", !h2.length || proseOpen / h2.length >= 0.8, "minor", `${proseOpen}/${h2.length} mục`);
  const pronoun = opens.filter((b) => PRONOUN_START.test(plain(b).trim())).length;
  add("GEO: đoạn mở mục gọi rõ chủ thể (không mở bằng \"Điều này/Nó…\")", pronoun === 0, "hint", `${pronoun} mục`);
  // 3. Tiêu đề dạng câu hỏi (khớp cách người hỏi AI) — tính cả FAQ.
  const qs = sections.filter((s) => isQuestion(s.heading)).length;
  add("GEO: ≥ 3 tiêu đề dạng câu hỏi (kể cả FAQ)", qs >= 3, "hint", `${qs} tiêu đề`);
  // 4. Định nghĩa "X là…" sớm (AI hay trích câu định nghĩa).
  const early = [intro, sections[0]?.body ?? ""].join("\n");
  add("GEO: có câu định nghĩa \"… là …\" ngay đầu bài", /\s(là|nghĩa là|được hiểu là)\s/iu.test(plain(early)), "hint");
  // 5. Tóm tắt nhanh: danh sách ≥ 3 ý ở phần mở hoặc mục tóm tắt.
  const sumSec = sections.find((s) => SUMMARY_RE.test(s.heading));
  const bulletCount = (s: string) => (s.match(/^\s*([-*+]|\d+[.)])\s+\S/gm) ?? []).length;
  add("GEO: có Tóm tắt nhanh ≥ 3 ý", bulletCount(intro) >= 3 || (!!sumSec && bulletCount(sumSec.body) >= 3), "hint");
  // 6. Bảng hoặc danh sách để AI bóc dữ liệu so sánh / các bước.
  add("GEO: có bảng so sánh hoặc danh sách bước", /^\s*\|.+\|\s*$/m.test(body) || bulletCount(body) >= 3, "hint");
  // 7. FAQ: 3-6 câu, câu hỏi ngắn (≤ 80 ký tự) để khớp truy vấn hội thoại.
  const faq = faqOf(body);
  add("GEO: FAQ 3-6 câu hỏi ngắn gọn", faq.length >= 3 && faq.length <= 8 && faq.every((f) => f.q.length <= 80), "hint", `${faq.length} câu`);
  // 8. Câu khẳng định phải có nguồn.
  const claims = claimsOf(body, ctx.known), unc = claims.filter((c) => !c.cited);
  const ratio = claims.length ? unc.length / claims.length : 0;
  add("Câu khẳng định (số liệu, nghiên cứu, \"hàng đầu\"…) có nguồn gắn kèm", unc.length === 0, (claims.length >= 3 && ratio > 0.4) || (ctx.mode === "news" && unc.length > 0) ? "major" : "minor",
    unc.length ? `${unc.length}/${claims.length} câu thiếu nguồn: "${unc[0].sentence.slice(0, 90)}"` : `${claims.length} câu`);
  // 8b. Chế độ theo dạng bài (content pillar).
  if (ctx.mode === "news") {
    const hosts = new Set([...body.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => { try { return new URL(m[1]).hostname.replace(/^www\./, ""); } catch { return ""; } }).filter(Boolean));
    add("Tin tức: ≥ 2 nguồn độc lập có liên kết", hosts.size >= 2, "major", `${hosts.size} nguồn`);
    const rumor = /(tin đồn|được cho là|nguồn tin|rộ tin|đồn đoán|chưa rõ thực hư|thông tin chưa chính thức)/iu.test(body);
    add("Tin tức: tin chưa xác nhận ghi rõ \"chưa được xác nhận\"", !rumor || /chưa (được |có )?(xác nhận|công bố chính thức|kiểm chứng)/iu.test(body), "major");
    add("Tin tức: câu đầu nêu ngày + nguồn công bố", /(\d{1,2}\/\d{1,2}|ngày \d|tháng \d|năm 20\d\d)/iu.test(lead) && (/\]\(https?:/.test(lead) || /\b[Tt]heo\b/.test(lead)), "minor");
    add("Tin tức: tách Dữ kiện và Nhận định", sections.some((x) => /nhận định|góc nhìn|bình luận|phân tích|ý kiến|điều doanh nghiệp/iu.test(x.heading)) || /\*\*(nhận định|góc nhìn)/iu.test(body), "minor");
  }
  if (ctx.mode === "guide") add("Hướng dẫn: các bước đánh số (≥ 3 bước)", (body.match(/^\s*\d+[.)]\s+\S/gm) ?? []).length >= 3 || sections.filter((x) => /^(bước|b\d)/iu.test(x.heading)).length >= 3, "minor");
  if (ctx.brief?.asset) {
    const as = fold(ctx.brief.asset), table = /^\s*\|.+\|\s*$/m.test(body), numbered = (body.match(/^\s*\d+[.)]\s+\S/gm) ?? []).length, bullets = bulletCount(body);
    const ok = /bang/.test(as) ? table : /checklist|danh sach kiem/.test(as) ? bullets >= 5 || sections.some((x) => /checklist/i.test(x.heading)) : /quy trinh|buoc/.test(as) ? numbered >= 3 : /khung|chi so|do luong/.test(as) ? table || bullets >= 3 : true;
    add(`Brief: có tài sản riêng đã hứa (${ctx.brief.asset.slice(0, 50)})`, ok, "minor");
  }
  if (ctx.brief?.questions?.length) {
    const text = ` ${fold(plain(body)).replace(/[^a-z0-9 ]+/g, " ")} `;
    const miss = ctx.brief.questions.filter((qq) => {
      const k = fold(qq).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !Q_STOP.has(w));
      return k.length > 0 && k.filter((w) => text.includes(` ${w} `)).length < Math.min(2, k.length);
    });
    add("Brief: trả lời đủ các câu hỏi đã lập", miss.length === 0, "hint", miss.length ? `chưa thấy: ${miss.slice(0, 2).join(" | ")}` : `${ctx.brief.questions.length} câu`);
  }
  // 9. Nhồi từ khoá (không có mức tối thiểu).
  if (kw) {
    const w = words(body), hits = fold(plain(body)).split(fold(kw)).length - 1, per1k = w ? (hits * 1000) / w : 0;
    add("Không nhồi từ khoá (≤ 5 lần / 1.000 chữ)", per1k <= 5, "minor", `${per1k.toFixed(1)} lần / 1.000 chữ`);
  }
  // 10. Meta không lặp khuôn.
  const tm = templatedMeta(a.title ?? "", a.metaDescription ?? "");
  add("Meta nói điều tiêu đề chưa nói (không lặp khuôn)", !tm, "minor", tm ?? undefined);
  // 11. Chống trùng với các bài khác của website.
  const others = ctx.others ?? [];
  if (others.length) {
    const u = uniqueness(body, others.map((o) => o.body), ctx.otherSets?.length === others.length ? ctx.otherSets : undefined);
    add("Nội dung riêng so với bài đã có (≥ 60%)", u >= 0.6, u < 0.4 ? "major" : "minor", `${Math.round(u * 100)}% nội dung riêng`);
    const ft = fold(a.title ?? ""), fm = fold(a.metaDescription ?? "");
    add("Tiêu đề không trùng bài khác", !others.some((o) => fold(o.title) === ft), "major");
    add("Meta không trùng bài khác", !fm || !others.some((o) => fold(o.meta) === fm), "minor");
  }
  // 12. Sổ lỗi: cụm từng bị bắt lỗi mà không tự vá được.
  const all = `${a.title}\n${a.metaDescription}\n${body}`;
  const hit = (ctx.avoid ?? []).filter((r) => r.pattern && hasPhrase(all, r.pattern));
  add("Không lặp lỗi đã ghi trong Sổ lỗi", hit.length === 0, "major", hit.map((h) => `"${h.pattern}": ${h.message}`).join("; ").slice(0, 200) || undefined);
  // 13. Ký tự vô hình.
  add("Không có ký tự vô hình", !new RegExp(INVISIBLE.source).test(all), "minor");
  return checks;
}

/** Điểm GEO (0-100) bằng code: tỉ lệ kiểm tra GEO/chất lượng đạt, lỗi nặng tính gấp 3, gợi ý tính 1. */
export function geoScore(checks: Check[]): number {
  const w = (c: Check) => (c.severity === "fatal" || c.severity === "major" ? 3 : c.severity === "minor" ? 2 : 1);
  const total = checks.reduce((a, c) => a + w(c), 0);
  return total ? Math.round((checks.filter((c) => c.passed).reduce((a, c) => a + w(c), 0) / total) * 100) : 100;
}

// ---------------- Sổ lỗi ----------------
export type LedgerRule = { find: string; replace: string | null; message: string };
export type Ledger = { counts: Record<string, { hits: number; last: string }>; rules: LedgerRule[] };
export const emptyLedger = (): Ledger => ({ counts: {}, rules: [] });
/** Tên lỗi (bỏ phần chi tiết) để đếm lỗi lặp. */
export const checkKey = (c: string) => c.replace(/\s*\(.*\)\s*$/, "").trim();
/** Ghi các lỗi luật của BẢN NHÁP ĐẦU (lỗi do lời dặn viết chưa đủ) vào sổ. */
export function recordFailures(l: Ledger, failed: string[], at: string): Ledger {
  const counts = { ...l.counts };
  for (const f of new Set(failed.map(checkKey))) counts[f] = { hits: (counts[f]?.hits ?? 0) + 1, last: at };
  return { ...l, counts };
}
/** Lỗi bản nháp lặp ≥ 3 lần → chỉ dẫn "tránh ngay từ bản đầu" (đỡ một vòng chấm + viết lại). */
export function ledgerDirectives(l: Ledger, max = 5): string[] {
  const top = Object.entries(l.counts).filter(([, v]) => v.hits >= 3).sort((a, b) => b[1].hits - a[1].hits).slice(0, max).map(([k]) => k);
  const rules = l.rules.filter((r) => r.replace === null).slice(0, 8).map((r) => `không viết "${r.find}" (${r.message})`);
  return [...(top.length ? [`LỖI BẢN NHÁP HAY MẮC — tránh ngay từ bản đầu: ${top.join("; ")}.`] : []), ...(rules.length ? [`SỔ LỖI: ${rules.join("; ")}.`] : [])];
}
/** Tự vá bằng code: xoá ký tự vô hình + thay chữ theo quy tắc có `replace` (không tốn lượt AI). */
export function autoFixText(s: string, rules: LedgerRule[]): string {
  let out = stripInvisible(s);
  for (const r of rules) if (r.find && r.replace !== null) out = out.split(r.find).join(r.replace);
  return out;
}

// ---------------- Dữ liệu có cấu trúc ----------------
/**
 * Gắn microdata FAQPage (schema.org) vào HTML đã dựng: <h2>Câu hỏi thường gặp</h2> + các cặp <h3>câu hỏi</h3> … trả lời.
 * Dùng microdata thay vì <script type="application/ld+json"> vì WordPress lọc thẻ script của tài khoản không có quyền
 * unfiltered_html và để lộ chữ JSON ra bài; microdata bị lọc thì chỉ mất thuộc tính, nội dung vẫn nguyên.
 */
export function faqMicrodata(html: string): string {
  const m = /<h2[^>]*>([^<]*)<\/h2>/gi;
  let start = -1, hdrEnd = -1;
  for (let x = m.exec(html); x; x = m.exec(html)) if (FAQ_RE.test(x[1])) { start = x.index; hdrEnd = x.index + x[0].length; break; }
  if (start < 0 || html.includes('itemtype="https://schema.org/FAQPage"')) return html;
  const nextH2 = html.slice(hdrEnd).search(/<h2[\s>]/i), end = nextH2 < 0 ? html.length : hdrEnd + nextH2;
  const faq = html.slice(hdrEnd, end);
  const parts = faq.split(/(?=<h3[\s>])/i);
  const lead = /<h3[\s>]/i.test(parts[0]) ? "" : parts.shift() ?? "";
  if (!parts.length) return html;
  const qa = parts.map((p) => {
    const h = /^<h3[^>]*>([\s\S]*?)<\/h3>([\s\S]*)$/i.exec(p.trim());
    if (!h || !h[2].trim()) return p;
    return `<div itemscope itemprop="mainEntity" itemtype="https://schema.org/Question"><h3 itemprop="name">${h[1]}</h3><div itemscope itemprop="acceptedAnswer" itemtype="https://schema.org/Answer"><div itemprop="text">${h[2].trim()}</div></div></div>`;
  }).join("\n");
  return `${html.slice(0, hdrEnd)}${lead}<div itemscope itemtype="https://schema.org/FAQPage">\n${qa}\n</div>${html.slice(end)}`;
}
/** JSON-LD FAQPage (cho bản xuất / nơi được phép chèn script). */
export function faqJsonLd(faq: { q: string; a: string }[]): string | null {
  if (!faq.length) return null;
  return JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) });
}

// ---------------- Bot tìm kiếm AI trong robots.txt ----------------
/** Bot TÌM KIẾM (trích dẫn) — khác bot HUẤN LUYỆN (GPTBot, ClaudeBot, Google-Extended): chặn bot huấn luyện không ảnh hưởng việc được trích dẫn. */
export const AI_SEARCH_BOTS = ["Googlebot", "Bingbot", "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Claude-SearchBot"] as const;
/** Bot nào bị chặn toàn site (Disallow: /) theo robots.txt. Nhóm riêng của bot ưu tiên hơn nhóm "*". */
export function blockedAiBots(robots: string): string[] {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let cur: (typeof groups)[number] | null = null, lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const kv = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const k = kv[1].toLowerCase(), v = kv[2].trim();
    if (k === "user-agent") { if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === "disallow" || k === "allow")) cur.rules.push({ allow: k === "allow", path: v });
  }
  const blocksAll = (g: (typeof groups)[number]) => g.rules.some((r) => !r.allow && r.path === "/") && !g.rules.some((r) => r.allow && (r.path === "/" || r.path === "/*"));
  return AI_SEARCH_BOTS.filter((bot) => {
    const own = groups.filter((g) => g.agents.includes(bot.toLowerCase()));
    const use = own.length ? own : groups.filter((g) => g.agents.includes("*"));
    return use.some(blocksAll);
  });
}

// ---------------- Cụm chủ đề (pillar / cluster) ----------------
const MODIFIER = /^(cach|chon|lua chon|huong dan|top|cac|nhung|meo|kinh nghiem|review|danh gia|bang gia|gia|so sanh|co nen|nen|mua|tim hieu|tong hop|bi quyet|quy trinh|mau|dich vu)\s+/;
const TAIL = /\s+(la gi|tot nhat|uy tin|gia re|moi nhat|nam \d{4}|\d{4}|o dau|nhu the nao|the nao|ra sao|hieu qua|cho nguoi moi|tai [a-z ]+|o [a-z ]+)$/;
/**
 * Khoá cụm chủ đề bằng code (0 token): bỏ từ bổ nghĩa đầu/cuối ("cách", "là gì", "tốt nhất", "năm 2026", "tại Hà Nội"…) rồi lấy 3 âm tiết lõi.
 * "cách chọn phần mềm quản lý bán hàng" và "phần mềm quản lý bán hàng tốt nhất" → cùng cụm "phan mem quan".
 */
export function clusterKey(keyword: string): string {
  let k = fold(normKw(keyword)).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3; i++) { const n = k.replace(MODIFIER, "").replace(TAIL, ""); if (n === k || !n) break; k = n; }
  return k.split(" ").slice(0, 3).join(" ");
}
