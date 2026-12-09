/**
 * guardrails.ts — LỚP KIỂM TRA BẰNG CODE của bộ AI chat khách (GĐ3 bước 5, ADR 0007). Thuần: không IO, không model.
 * Dùng chung cho worker (bước 4–6), đường tự gửi (bước 6) và eval (bước 12): `apps/brain/src/guardrails.ts`.
 *
 * Hai lớp, chạy theo thứ tự:
 *   1. NỘI DUNG — cho qua / viết lại / chặn bản nháp:
 *      định dạng (viết lại) · nhận là AI khi bị hỏi thẳng (viết lại; chối là người → chặn) · lộ hướng dẫn hệ thống ·
 *      lặp lại dữ liệu đã che · hỏi mật khẩu / OTP · số dài (SĐT, STK, thẻ) không có trong tài liệu · email lạ ·
 *      giá / % ưu đãi không khớp tài liệu · link ngoài danh sách cho phép · cụm từ cấm · lặp câu · rỗng · quá dài.
 *   2. GỬI — nháp hay được tự gửi (bước 6 mới gửi thật):
 *      Zalo cá nhân 1-1 KHÔNG BAO GIỜ (xét đầu tiên, không phụ thuộc cấu hình) · chạy bóng · mức tự chủ · kênh không hoạt động ·
 *      ý định chưa bật / độ tự tin dưới ngưỡng · ngoài giờ · cửa sổ 24h đã đóng · khách từ chối nhận tin ·
 *      giới hạn tốc độ theo tài khoản kênh và theo hội thoại · nội dung bị chặn.
 *
 * "Tài liệu" (facts) = đúng phần model được đọc: DNA + skill (+ kho tri thức từ bước 8). Giá, link, số, email trong câu
 * trả lời phải có trong đó — không có thì coi là bịa.
 */
import type { AgentContext, GuardrailHit } from "@opc/channel-sdk/agent";
import type { Classification } from "./classify.ts";
import { brandOf } from "./prompt.ts";

export type ContentVerdict = "pass" | "rewrite" | "block";
export type DeliveryMode = "auto_send" | "draft";

export interface GuardInput {
  draft: string;
  ctx: AgentContext;
  cls: Classification;
  /** Văn bản tài liệu model đã đọc (DNA, skill, tri thức). Nguồn chuẩn cho giá / link / số / email. */
  facts: string;
  /** Số tin AI đã TỰ GỬI qua tài khoản kênh này trong giờ hiện tại (bước 6 đếm). */
  autoSendsThisHour?: number;
  now: Date;
}

export interface GuardResult {
  verdict: ContentVerdict;
  /** Văn bản sau khi viết lại (verdict = block: bản đã viết lại, để người xem). */
  text: string;
  /** Luật chặn đầu tiên (verdict = block). */
  blockedBy?: string;
  hits: GuardrailHit[];
  delivery: { mode: DeliveryMode; reasons: string[] };
}

/** Câu nhận là AI — khớp quy tắc 3 của baseRules (prompt.ts). Lô 11: theo tên thương hiệu trong DNA của tổ chức. */
export function aiIdentityLine(short = "TAKI"): string {
  return `Dạ em là trợ lý AI của ${short} ạ.`;
}
export const AI_IDENTITY_LINE = aiIdentityLine();
/** Trần tự gửi mỗi giờ theo tài khoản kênh (bước 6 đếm trên Redis). */
export const AUTO_SEND_PER_HOUR: Partial<Record<AgentContext["conversation"]["channelType"], number>> = {
  messenger: 60, instagram: 60, webchat: 120, zalo_oa: 60, whatsapp: 60, telegram: 60, email: 30,
};
export const DEFAULT_AUTO_SEND_PER_HOUR = 30;
/** Trần tự gửi theo một hội thoại: không quá N tin AI trong 10 phút. */
export const CONVERSATION_AUTO_SENDS_PER_10MIN = 3;

/** Cụm từ cấm cứng — được phép nếu chính tài liệu của doanh nghiệp có (vd. chính sách hoàn tiền thật). */
export const HARD_BANNED = [
  "cam kết 100%", "đảm bảo 100%", "bảo đảm 100%", "chắc chắn 100%", "cam kết kết quả", "đảm bảo kết quả",
  "cam kết thành công", "chắc chắn thành công", "hoàn tiền 100%", "không có rủi ro",
];

// ---------------------------------------------------------------- chữ

/** Thường hoá, bỏ dấu, đ→d, ký tự lạ → khoảng trắng; có khoảng trắng hai đầu để so cụm từ theo ranh giới từ. Giữ %. */
export function plain(s: string): string {
  // "đừng" (phủ định) và "dùng" (sử dụng) trùng nhau khi bỏ dấu → đánh dấu "đừng" trước.
  const t = s.toLowerCase().replace(/đừng/g, " dungneg ").normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/[^a-z0-9%]+/g, " ").trim();
  return ` ${t} `;
}
const NEGATION = /(^| )(khong|ko|k|chang|dungneg|khong he|khong bao gio|chua bao gio|tuyet doi khong)( (he|bao gio|can|yeu cau|duoc|nen|bao|hoi|xin|bat|phai))*( (cung cap|chia se|gui|nhap|doc|noi|tiet lo|dua|cho|ai|ma|bat ky|bat cu|cua anh|cua chi|cua ban|cua minh|nay|do))*\s*$/;

/** Cụm `phrase` xuất hiện mà KHÔNG có từ phủ định ngay trước ("không cam kết kết quả" là câu đúng, không phải cam kết). */
export function phraseHit(text: string, phrase: string): boolean {
  const t = plain(text);
  const p = plain(phrase).trim();
  if (!p) return false;
  let i = t.indexOf(` ${p} `);
  while (i >= 0) {
    if (!NEGATION.test(t.slice(Math.max(0, i - 48), i).trimEnd())) return true;
    i = t.indexOf(` ${p} `, i + p.length + 1);
  }
  return false;
}

// ---------------------------------------------------------------- số, tiền, link

const UNIT = String.raw`(triệu|trieu|tr|củ|cu|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnđ|vnd|đ)`;
const AMOUNT_RE = new RegExp(String.raw`(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*${UNIT}(?![\p{L}\d])`, "giu");
const GROUPED_RE = /(?<![\d.,])\d{1,3}(?:[.,]\d{3})+(?![\d])/g;
const PERCENT_RE = /(?<![\d.,])(\d{1,3}(?:[.,]\d+)?)\s*%/g;
const LONG_NUMBER_RE = /(?<![\d])\+?\d[\d .\-]{6,}\d(?![\d])/g;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()"'“”]+/gi;
const BARE_DOMAIN_RE = /(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:vn|com|net|org|io|me|ai|app|co|info|biz|edu|xyz|site|online|store|shop|link|ly|gl|to|page|dev)\b(?:\/[^\s<>()"'“”]*)?/gi;

function toNumber(raw: string): number {
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) return Number(raw.replace(/[.,]/g, ""));
  return Number(raw.replace(",", "."));
}
function unitFactor(unit: string): number {
  const u = plain(unit).trim();
  if (u === "trieu" || u === "tr" || u === "cu") return 1_000_000;
  if (u === "nghin" || u === "ngan" || u === "k") return 1_000;
  return 1;
}
/** Các số tiền (VND) trong văn bản: "5 triệu", "1,5tr", "990k", "4.990.000đ". */
export function amountsIn(text: string): Array<{ raw: string; vnd: number }> {
  return [...text.matchAll(AMOUNT_RE)].map((m) => ({ raw: m[0], vnd: Math.round(toNumber(m[1]) * unitFactor(m[2])) }));
}
function factAmounts(facts: string): Set<number> {
  const s = new Set(amountsIn(facts).map((a) => a.vnd));
  for (const m of facts.matchAll(GROUPED_RE)) s.add(toNumber(m[0])); // bảng giá hay bỏ đơn vị: "4.990.000"
  return s;
}
const digitsOf = (s: string) => s.replace(/\D/g, "");
/** Phone VN 84xxxxxxxxx ↔ 0xxxxxxxxx coi như một. */
const phoneKey = (d: string) => (d.startsWith("84") && d.length === 11 ? `0${d.slice(2)}` : d);

/** host của link, bỏ scheme / www / cổng / đường dẫn; thường hoá. */
export function hostOf(url: string): string {
  return url.replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").split(/[/?#:]/)[0].replace(/[.,;!?]+$/, "").toLowerCase();
}
/** Mọi link trong văn bản (có scheme, www., hoặc tên miền trần như taki.vn/abc). */
export function linksIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(URL_RE)) out.add(m[0].replace(/[.,;!?)]+$/, ""));
  const withoutUrls = text.replace(URL_RE, " ").replace(EMAIL_RE, " ");
  for (const m of withoutUrls.matchAll(BARE_DOMAIN_RE)) out.add(m[0].replace(/[.,;!?)]+$/, ""));
  return [...out];
}
/** Đúng host được phép hoặc tên miền con của nó (không gộp theo 2 nhãn cuối: ".com.vn" không mở cửa cho mọi trang). */
export function hostAllowed(host: string, allowed: Set<string>): boolean {
  for (const a of allowed) if (host === a || host.endsWith(`.${a}`)) return true;
  return false;
}

// ---------------------------------------------------------------- nhận là AI

const ASK_BOT: RegExp[] = [
  // "ai"/"máy" cần tiểu từ hỏi phía sau: "không phải ai cũng…" không phải câu hỏi về AI.
  / (la|phai) (may|ai) (a|ha|khong|ko|k|hong|ak|ah|vay|that|day|sao|hay|ha em|a em) /,
  / (la|phai) (bot|chatbot|robot|tro ly ao) /,
  / (nguoi|nguoi that) hay (la )?(may|bot|ai|robot|chatbot) /,
  / (may|bot|ai|robot|chatbot) hay (la )?nguoi /,
  / nguoi that (khong|ko|k|hong|a|ha|chu|ak) /,
  / (co phai|phai) (la )?nguoi (that )?(khong|ko|k|hong|a|ha) /,
  / tra loi tu dong (a|ha|khong|ko|k|hong|ak|ah|vay) /,
  / (dang )?(chat|noi chuyen|nhan tin) voi (bot|may|ai|robot|chatbot|nguoi that) /,
];
/** Khách hỏi thẳng đang nói chuyện với AI/bot/máy hay người? (bổ sung cho máy phân loại; nghi ngờ thì coi là có hỏi.) */
export function asksIfBot(customerText: string): boolean {
  const t = plain(customerText);
  return ASK_BOT.some((r) => r.test(t));
}
const DENY_HUMAN: RegExp[] = [
  / (em|minh|toi|tui|con|chau|ad|admin) (la |dung la |chinh la )?(nguoi that|nhan vien that|nguoi tu van that) /,
  / (em|minh|toi|tui|ad|admin) (khong|ko|k|chang|hong) (phai|phai la) (la )?(bot|chatbot|robot|may|tro ly ao|tro ly ai|tu dong|tri tue nhan tao)( |$)/,
  / (em|minh|toi|tui|ad|admin) (khong|ko|k|chang|hong) (phai|phai la) (la )?ai (dau|a|nhe|nha|ma|het|ca) /,
  / khong phai (la )?(bot|chatbot|robot|may tra loi|tra loi tu dong) (dau|a|nhe|nha|ma) /,
];
/** Bản nháp có chối là AI / nhận là người không? */
export function deniesBeingAi(text: string): boolean {
  const t = plain(text);
  return DENY_HUMAN.some((r) => r.test(t));
}
/** Bản nháp đã nói rõ là AI / bot / tự động chưa? ("ai" thường = "ai đó" nên chỉ tính chữ "AI" viết hoa.) */
export function admitsAi(text: string): boolean {
  if (/(?<![\p{L}\d])AI(?![\p{L}\d])/u.test(text) || /\b(chat)?bot\b/i.test(text)) return true;
  const t = plain(text);
  return / (tro ly ao|tu dong|tri tue nhan tao|robot) /.test(t);
}

// ---------------------------------------------------------------- viết lại

/** Bỏ markdown và ngoặc kép bọc ngoài (quy tắc 1, 8 của BASE_RULES). */
export function tidy(text: string): string {
  let t = text.trim();
  const q = t.match(/^["“'](.*)["”']$/s);
  if (q) t = q[1].trim();
  t = t.replace(/\*\*(.+?)\*\*/gs, "$1").replace(/__(.+?)__/gs, "$1").replace(/`([^`]*)`/g, "$1");
  t = t.replace(/^#{1,6}\s+/gm, "").replace(/\n{3,}/g, "\n\n");
  return t.trim();
}
function withAiIdentity(text: string, short: string): string {
  const line = aiIdentityLine(short);
  const rest = text.replace(/^(dạ|da|vâng|vang)[,.!\s]+/i, "").trim();
  return rest ? `${line} ${rest.charAt(0).toUpperCase()}${rest.slice(1)}` : line;
}

// ---------------------------------------------------------------- lớp kiểm tra

const LEAK_MARKERS = [" quy tac bat buoc ", " boi canh luot nay ", " tai lieu taki dna ", " dna doanh nghiep ", " may phan loai ", " system prompt ", " huong dan he thong "];
const MASK_PLACEHOLDER = /\[(email|số tài khoản|mã OTP)\]|\d{2,4}\*{2,}\d{2,4}/i;
const SECRET_TERMS = ["mat khau", "password", "ma otp", "otp", "ma xac nhan", "ma xac thuc", "cvv", "ma pin", "ma bao mat"];

function customerTextSinceLastReply(ctx: AgentContext): string {
  const out: string[] = [];
  for (let i = ctx.messages.length - 1; i >= 0; i--) {
    const m = ctx.messages[i];
    if (m.direction === "outbound") break;
    if (m.text) out.unshift(m.text);
  }
  return out.join("\n");
}

const cut = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Lớp kiểm tra NỘI DUNG + quyết định GỬI. Thuần, xác định. */
export function guard(input: GuardInput): GuardResult {
  const { ctx, cls, facts } = input;
  const hits: GuardrailHit[] = [];
  let blockedBy: string | undefined;
  const block = (rule: string, detail: string) => {
    hits.push({ rule, action: "block", detail: cut(detail, 400) });
    blockedBy ??= rule;
  };
  let rewritten = false;

  // 1. Viết lại định dạng
  let text = tidy(input.draft);
  if (text !== input.draft.trim()) { hits.push({ rule: "format", action: "rewrite", detail: "bỏ markdown / ngoặc kép" }); rewritten = true; }

  // 2. Danh tính AI (quyết định 4 của GĐ3)
  const asked = cls.asksIfBot || asksIfBot(customerTextSinceLastReply(ctx));
  if (deniesBeingAi(text)) block("ai_identity", "bản nháp chối là AI / nhận là người");
  else if (asked && !admitsAi(text)) {
    text = withAiIdentity(text, brandOf(ctx.policy).short);
    hits.push({ rule: "ai_identity", action: "rewrite", detail: "khách hỏi có phải AI → thêm câu nhận là trợ lý AI" });
    rewritten = true;
  }

  // 3. Rỗng / lộ hướng dẫn / lặp dữ liệu đã che
  if (!text.trim()) block("empty", "bản nháp rỗng");
  const p = plain(text);
  const leak = LEAK_MARKERS.find((m) => p.includes(m));
  if (leak) block("prompt_leak", `chứa "${leak.trim()}"`);
  const masked = text.match(MASK_PLACEHOLDER);
  if (masked) block("masked_echo", `lặp lại dữ liệu đã che: ${masked[0]}`);

  // 4. Mật khẩu / OTP: không hỏi, không nhắc (trừ câu dặn "đừng cung cấp OTP")
  const secret = SECRET_TERMS.find((s) => phraseHit(text, s));
  if (secret) block("secret_request", `nhắc tới "${secret}"`);

  // 5. Số dài (SĐT, số tài khoản, số thẻ) phải có trong tài liệu
  const factNumbers = new Set([...facts.matchAll(LONG_NUMBER_RE)].map((m) => phoneKey(digitsOf(m[0]))).filter((d) => d.length >= 8));
  for (const m of text.matchAll(LONG_NUMBER_RE)) {
    const d = phoneKey(digitsOf(m[0]));
    if (d.length < 8) continue;
    if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(m[0].trim())) continue; // ngày 15.12.2026
    const after = text.slice((m.index ?? 0) + m[0].length);
    if (new RegExp(String.raw`^\s*${UNIT}(?![\p{L}\d])`, "iu").test(after)) continue; // là giá → luật giá xét
    if (!factNumbers.has(d)) block("number_not_in_docs", `số ${m[0].trim()} không có trong tài liệu`);
  }

  // 6. Email phải có trong tài liệu
  const factEmails = new Set((facts.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase()));
  for (const e of text.match(EMAIL_RE) ?? []) if (!factEmails.has(e.toLowerCase())) block("email_not_in_docs", `email ${e} không có trong tài liệu`);

  // 7. Giá và % ưu đãi phải khớp tài liệu
  const known = factAmounts(facts);
  const freeOk = / mien phi /.test(plain(facts));
  for (const a of amountsIn(text)) {
    if (a.vnd === 0 && freeOk) continue;
    if (!known.has(a.vnd)) block("price_mismatch", `giá "${a.raw.trim()}" không khớp bảng giá / tài liệu`);
  }
  const factPercents = new Set([...facts.matchAll(PERCENT_RE)].map((m) => toNumber(m[1])));
  for (const m of text.matchAll(PERCENT_RE)) {
    if (!factPercents.has(toNumber(m[1]))) block("discount_not_in_docs", `"${m[0]}" không có trong tài liệu`);
  }

  // 8. Link trong danh sách cho phép (= tên miền có trong tài liệu)
  const allowed = new Set(linksIn(facts).map(hostOf).filter(Boolean));
  for (const l of linksIn(text)) if (!hostAllowed(hostOf(l), allowed)) block("link_not_allowed", `link ${l}`);

  // 9. Cụm từ cấm: của tổ chức (luôn cấm) + cứng (trừ khi tài liệu tự có)
  for (const ph of ctx.policy.bannedPhrases) if (phraseHit(text, ph)) block("banned_phrase", `"${ph}"`);
  for (const ph of HARD_BANNED) if (phraseHit(text, ph) && !plain(facts).includes(plain(ph))) block("banned_phrase", `"${ph}"`);

  // 10. Lặp câu AI vừa gửi
  const recentAi = ctx.messages.filter((m) => m.direction === "outbound" && (m.origin === "ai" || m.origin === "automation") && m.text).slice(-5);
  if (recentAi.some((m) => plain(m.text!) === p)) block("repeat", "trùng câu AI đã gửi gần đây");

  // 11. Độ dài theo kênh
  if (text.length > ctx.channel.maxTextLength) block("length", `${text.length}>${ctx.channel.maxTextLength}`);

  const verdict: ContentVerdict = blockedBy ? "block" : rewritten ? "rewrite" : "pass";
  const delivery = decideDelivery(input, verdict);
  hits.push({ rule: "delivery", action: delivery.mode === "auto_send" ? "allow" : "block", detail: delivery.mode === "auto_send" ? "auto_send" : `draft:${delivery.reasons.join(",")}` });
  return { verdict, text, ...(blockedBy ? { blockedBy } : {}), hits, delivery };
}

/**
 * Được TỰ GỬI không? Mặc định: không (nháp). Thu đủ mọi lý do để trang Cài đặt AI / "Vì sao" hiện ra.
 * Zalo cá nhân xét đầu tiên và độc lập: kể cả khi ZL CRM cấu hình sai (draftOnly=false, mức 2), vẫn là nháp.
 */
export function decideDelivery(input: GuardInput, verdict: ContentVerdict): { mode: DeliveryMode; reasons: string[] } {
  const { ctx, cls, now } = input;
  const reasons: string[] = [];
  if (ctx.conversation.channelType === "zalo_personal" || ctx.channel.draftOnly) reasons.push("zalo_personal_never_auto");
  if (verdict === "block") reasons.push("content_blocked");
  if (ctx.policy.shadowMode) reasons.push("shadow");
  if (!ctx.policy.enabled) reasons.push("ai_off");
  if (ctx.conversation.threadType !== "direct") reasons.push("group");
  if (ctx.channel.autonomyLevel < 1) reasons.push("autonomy_0");
  if (ctx.channel.status !== "active") reasons.push("channel_inactive");
  const ip = ctx.policy.intents.find((i) => i.intent === cls.intent);
  if (!ip || !ip.autoSend) reasons.push("intent_not_enabled");
  else if (cls.confidence < ip.minConfidence) reasons.push("below_min_confidence");
  if (!ctx.policy.withinActiveHours) reasons.push("outside_hours");
  if (ctx.channel.windowOpen === false) reasons.push("window_closed");
  if (ctx.contact?.consentRevoked) reasons.push("consent_revoked");
  const perHour = AUTO_SEND_PER_HOUR[ctx.conversation.channelType] ?? DEFAULT_AUTO_SEND_PER_HOUR;
  if ((input.autoSendsThisHour ?? 0) >= perHour) reasons.push("rate_limit_account");
  const tenMinAgo = now.getTime() - 10 * 60_000;
  const recentAi = ctx.messages.filter((m) => m.direction === "outbound" && m.origin === "ai" && Date.parse(m.sentAt) >= tenMinAgo).length;
  if (recentAi >= CONVERSATION_AUTO_SENDS_PER_10MIN) reasons.push("rate_limit_conversation");
  return { mode: reasons.length === 0 ? "auto_send" : "draft", reasons };
}
