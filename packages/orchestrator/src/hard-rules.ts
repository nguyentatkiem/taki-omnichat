/**
 * Luật cứng DNA (PLAN-TOI-UU-TOKEN.md, mục 1.1 / 1.2): những lỗi máy tự bắt được, không cần Review AI phát hiện rồi bắt agent viết lại cả bài.
 *
 * Nguồn luật:
 *  - Tự suy ra từ DNA đang dùng: hotline (company.hotline), SĐT trong câu CTA, tên miền website / CTA / link sản phẩm.
 *  - Sếp bổ sung trong `biz.settings.hardRules`: SĐT/tên miền được phép thêm, bảng đổi link sai → link đúng, danh sách cấm theo sản phẩm
 *    (vd. REMIN: không nêu giá máy, không nêu thông số phần cứng), số hashtag tối đa.
 *
 * Chỉ TỰ SỬA loại thay thế chắc chắn đúng (SĐT lạ → hotline chuẩn, link sai → link đúng theo bảng của Sếp, hashtag thừa).
 * Lỗi cần diễn đạt lại vẫn trả về agent như cũ. Review AI vẫn chạy đủ.
 */
import { bizSettings, type Row } from "@dotaka/db";
import { forbiddenHits, vn } from "@dotaka/jev";
import type { Dna } from "@dotaka/agents";

export interface HardRuleBan {
  /** Tên luật hiện cho Sếp và ghi vào lỗi, vd "REMIN: không nêu thông số phần cứng". */
  label: string;
  /** Cụm cấm (không phân biệt hoa thường / dấu). */
  terms: string[];
  /** Chỉ áp khi bài nhắc tới 1 trong các sản phẩm này (key hoặc tên trong DNA); trống = mọi bài. */
  products?: string[];
  /** Chỉ áp cho các loại bài này (content_social, video_script, seo_article, video_final); trống = mọi loại. */
  rubrics?: string[];
}
export interface HardRulesSettings {
  phones?: string[];
  primaryPhone?: string;
  domains?: string[];
  /** Link sai → link đúng (so theo tiền tố, không phân biệt http/https/www). */
  linkMap?: Record<string, string>;
  bans?: HardRuleBan[];
  maxHashtags?: number;
}
export interface HardRules {
  phones: string[];
  primaryPhone: string | null;
  domains: string[];
  linkMap: Record<string, string>;
  bans: HardRuleBan[];
  maxHashtags: number;
}
export interface HardRuleIssue {
  kind: "phone" | "link" | "ban" | "hashtags";
  detail: string;
  fixable: boolean;
}

const digits = (s: string) => {
  const d = s.replace(/\D/g, "");
  return d.startsWith("84") && d.length >= 11 ? `0${d.slice(2)}` : d;
};
const PHONE_RE = /(?<![\d.])(?:\+?84|0)(?:[\s.-]?\d){8,10}(?![\d])/g;
const URL_RE = /\b(?:https?:\/\/)?(?:www\.)?((?:[a-z0-9-]+\.)+(?:com\.vn|vn|com|net|ai|io|org|me|co|info|app))(\/[^\s)"'<>\]]*)?/gi;
const hostOf = (h: string) => h.toLowerCase().replace(/^www\./, "");
const normUrl = (u: string) => u.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");

function urlHost(u: string | null | undefined): string | null {
  if (!u) return null;
  const m = /^(?:https?:\/\/)?(?:www\.)?([^/\s?#]+)/i.exec(String(u).trim());
  return m ? hostOf(m[1]) : null;
}

/** Luật cứng = suy ra từ DNA + phần Sếp bổ sung. */
export function hardRulesFor(bizId: string, dna: Dna): HardRules {
  const s = ((bizSettings(bizId) as unknown as { hardRules?: HardRulesSettings }).hardRules ?? {}) as HardRulesSettings;
  const d = dna as unknown as Row;
  const hotline = typeof d.company?.hotline === "string" ? d.company.hotline : null;
  const ctaText = typeof d.cta?.text === "string" ? d.cta.text : "";
  const phones = new Set<string>([
    ...(hotline ? [digits(hotline)] : []),
    ...[...ctaText.matchAll(PHONE_RE)].map((m) => digits(m[0])),
    ...(s.phones ?? []).map(digits),
  ].filter((x) => x.length >= 9));
  const domains = new Set<string>([
    urlHost(d.company?.website), urlHost(d.cta?.link),
    ...((d.products ?? []) as Row[]).flatMap((p) => [urlHost(p.link), urlHost(p.serviceLink), urlHost(p.shortLink)]),
    ...(s.domains ?? []).map(urlHost),
  ].filter((x): x is string => Boolean(x)));
  return {
    phones: [...phones],
    primaryPhone: s.primaryPhone ?? hotline ?? (ctaText.match(PHONE_RE)?.[0] ?? null),
    domains: [...domains],
    linkMap: s.linkMap ?? {},
    bans: s.bans ?? [],
    maxHashtags: s.maxHashtags ?? 5,
  };
}

/** Tên miền gốc (vd aibusiness.nguyentatkiem.com → nguyentatkiem.com; x.taki.com.vn → taki.com.vn). */
function rootDomain(host: string): string {
  const p = host.split(".");
  const n = /\.(com|net|org|edu|gov)\.vn$/.test(host) ? 3 : 2;
  return p.slice(-n).join(".");
}
/** Tên miền được phép: cùng tên miền gốc với 1 tên miền trong luật (trang con của thương hiệu, vd quatang.nguyentatkiem.com). */
function domainAllowed(host: string, domains: string[]): boolean {
  return domains.some((d) => host === d || host.endsWith(`.${d}`) || rootDomain(host) === rootDomain(d));
}
/** Mã dẫn nguồn trong dữ kiện (dna:products.ai-solo, kb:offers.x) không phải link. */
const DNA_REF = /^(products|offers|company|cta|audience|channels|voice|positioning|goals|leadmagnet|spokesperson)\./i;

const PUBLIC_HOSTS = ["facebook.com", "fb.com", "zalo.me", "youtube.com", "youtu.be", "tiktok.com", "instagram.com", "m.me", "google.com"];

/** Lỗi luật cứng trong chữ khách thấy. `rubricKey` quyết định có soát link hay không (bài SEO dẫn nguồn ngoài là bình thường). */
export function hardRuleIssues(text: string, rubricKey: string, rules: HardRules, dna: Dna): HardRuleIssue[] {
  const out: HardRuleIssue[] = [];
  if (rules.phones.length) {
    const seen = new Set<string>();
    for (const m of text.matchAll(PHONE_RE)) {
      const p = digits(m[0]);
      if (p.length < 9 || seen.has(p) || rules.phones.includes(p)) continue;
      seen.add(p);
      out.push({ kind: "phone", detail: `Số ${m[0].trim()} không có trong DNA${rules.primaryPhone ? ` (số chuẩn ${rules.primaryPhone})` : ""}`, fixable: Boolean(rules.primaryPhone) });
    }
  }
  const lower = text.toLowerCase();
  for (const [from, to] of Object.entries(rules.linkMap)) {
    if (lower.includes(normUrl(from))) out.push({ kind: "link", detail: `Link ${from} sai, phải là ${to}`, fixable: true });
  }
  if (rubricKey !== "seo_article" && rules.domains.length) {
    const seen = new Set<string>();
    for (const m of text.matchAll(URL_RE)) {
      const host = hostOf(m[1]);
      if (DNA_REF.test(host) || /(?:dna|kb):$/i.test(text.slice(Math.max(0, (m.index ?? 0) - 4), m.index ?? 0))) continue;
      if (seen.has(host) || domainAllowed(host, rules.domains) || domainAllowed(host, PUBLIC_HOSTS)) continue;
      if (Object.keys(rules.linkMap).some((k) => normUrl(m[0]).startsWith(normUrl(k)))) continue; // đã báo ở bảng đổi link
      seen.add(host);
      out.push({ kind: "link", detail: `Link ${m[0]} không thuộc tên miền trong DNA`, fixable: false });
    }
  }
  const products = ((dna as unknown as Row).products ?? []) as Row[];
  for (const b of rules.bans) {
    if (b.rubrics?.length && !b.rubrics.includes(rubricKey)) continue;
    if (b.products?.length) {
      const names = products.filter((p) => b.products!.includes(String(p.key)) || b.products!.includes(String(p.name))).flatMap((p) => [String(p.name ?? ""), String(p.key ?? "").replace(/-/g, " ")]);
      const words = [...names, ...b.products];
      const vt = vn(text);
      if (!words.some((w) => w && vt.includes(vn(w)))) continue;
    }
    const hits = forbiddenHits(text, b.terms);
    if (hits.length) out.push({ kind: "ban", detail: `${b.label}: ${hits.join(", ")}`, fixable: false });
  }
  return out;
}

/** Hashtag thừa trong bài mạng xã hội (lỗi tự sửa được). */
export function hashtagIssues(output: Row, rubricKey: string, rules: HardRules): HardRuleIssue[] {
  if (rubricKey !== "content_social") return [];
  const over = ((output?.variants ?? []) as Row[]).filter((v) => Array.isArray(v.hashtags) && v.hashtags.length > rules.maxHashtags).length;
  return over ? [{ kind: "hashtags", detail: `${over} biến thể quá ${rules.maxHashtags} hashtag`, fixable: true }] : [];
}

/**
 * Tự sửa trong đầu ra của agent (sửa tại chỗ), chỉ loại chắc chắn đúng. Trả danh sách đã sửa để ghi vào kết quả chấm.
 * Không tự điền CTA: bài kênh "không nhắc sản phẩm" và bài của sản phẩm khác sẽ bị gắn sai lời mời — để agent / Review lo.
 */
export function applyHardRuleFixes(output: Row, rubricKey: string, rules: HardRules): string[] {
  const fixes: string[] = [];
  const fixString = (v: string): string => {
    let out = v;
    if (rules.primaryPhone) {
      out = out.replace(PHONE_RE, (m) => {
        const p = digits(m);
        if (p.length < 9 || rules.phones.includes(p)) return m;
        fixes.push(`SĐT ${m.trim()} → ${rules.primaryPhone}`);
        return rules.primaryPhone!;
      });
    }
    for (const [from, to] of Object.entries(rules.linkMap)) {
      const re = new RegExp(`(?:https?://)?(?:www\\.)?${normUrl(from).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}/?`, "gi");
      out = out.replace(re, () => {
        fixes.push(`link ${from} → ${to}`);
        return to;
      });
    }
    return out;
  };
  const walk = (o: Row) => {
    for (const k of Object.keys(o)) {
      if (typeof o[k] === "string") o[k] = fixString(o[k]);
      else if (o[k] && typeof o[k] === "object") walk(o[k]);
    }
  };
  if (output && typeof output === "object") walk(output);
  if (rubricKey === "content_social") {
    for (const v of (output?.variants ?? []) as Row[]) {
      if (Array.isArray(v.hashtags) && v.hashtags.length > rules.maxHashtags) {
        fixes.push(`bớt hashtag ${v.hashtags.length} → ${rules.maxHashtags}`);
        v.hashtags = v.hashtags.slice(0, rules.maxHashtags);
      }
    }
  }
  return [...new Set(fixes)];
}

/** Khối LUẬT CỨNG ngắn đưa vào prompt agent viết (mục 1.2) — phòng lỗi ngay từ lúc viết. */
/**
 * Liên hệ + link chính thức theo DNA của doanh nghiệp, đưa cho Kiểm duyệt MKT. Lớp skill nền (taki-dna, abs-sales-agent) ghi hotline / link
 * của TAKI và được nạp cho mọi doanh nghiệp, nên Kiểm duyệt từng báo "vi phạm DNA" khi bài dùng đúng số / link trong DNA của chính doanh nghiệp.
 */
export function officialContactsBlock(rules: HardRules, dna: Dna): string {
  const links = (((dna as unknown as Row).products ?? []) as Row[])
    .filter((p) => typeof p.link === "string" && p.link)
    .slice(0, 20)
    .map((p) => `${p.name ?? p.key}: ${String(p.link).replace(/[?#].*$/, "")}`);
  const lines = [
    rules.phones.length ? `- SĐT / Zalo đúng: ${rules.phones.join(", ")}${rules.primaryPhone ? ` (số chính ${rules.primaryPhone})` : ""}.` : "",
    links.length ? `- Link sản phẩm đúng: ${links.join("; ")}.` : "",
    ...Object.entries(rules.linkMap).map(([from, to]) => `- Không dùng link ${from}; link đúng là ${to}.`),
  ].filter(Boolean);
  return lines.length
    ? `LIÊN HỆ VÀ LINK CHÍNH THỨC CỦA DOANH NGHIỆP NÀY (theo DNA, ưu tiên hơn mọi skill, ví dụ hay tài liệu khác):\n${lines.join("\n")}\nSĐT / link khớp danh sách này là ĐÚNG: không ghi là vi phạm DNA dù skill ghi số hay link khác.`
    : "";
}

export function hardRulesBlock(rules: HardRules): string {
  const lines = [
    rules.phones.length ? `- Số điện thoại / Zalo CHỈ được dùng: ${rules.phones.join(", ")}. Không tự thêm số khác.` : "",
    rules.domains.length ? `- Link CHỈ thuộc các tên miền: ${rules.domains.join(", ")}. Không tự tạo link.` : "",
    ...Object.entries(rules.linkMap).map(([from, to]) => `- Không dùng link ${from}; dùng ${to}.`),
    ...rules.bans.map((b) => `- ${b.label}${b.products?.length ? ` (khi nhắc ${b.products.join(", ")})` : ""}: không viết ${b.terms.slice(0, 12).join(", ")}.`),
    `- Mỗi biến thể tối đa ${rules.maxHashtags} hashtag.`,
  ].filter(Boolean);
  return lines.length ? `# LUẬT CỨNG (máy sẽ kiểm tra, vi phạm là phải viết lại)\n${lines.join("\n")}` : "";
}
