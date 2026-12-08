/**
 * eval-export.ts — GĐ3 bước 12 (ADR 0014): dựng tình huống eval cho bộ AI chat khách từ LỊCH SỬ CHAT THẬT, ĐÃ ẨN DANH.
 *
 * Thuần (không đọc DB) — CLI eval-export-cli.ts đọc DB rồi gọi các hàm ở đây. Kết quả ghi vào
 * apps/agent/data/omnichat-eval/ (KHÔNG vào git — quyết định 6), kèm review.md ~20 mẫu để chủ duyệt trước khi chốt bộ.
 *
 * Ẩn danh:
 *  - tên khách / tên nhân viên / tên nick đã biết → "[tên khách]" / "[tên NV]"; tên gọi sau "anh / chị / em …" → "[tên]";
 *  - email, số điện thoại, dãy số dài (số tài khoản, CCCD, thẻ) → nhãn; link ngoài tên miền của TAKI → "[link]";
 *  - địa chỉ dạng "số 12 ngõ …", "ngõ 5 …", "123 đường …" → "[địa chỉ]";
 *  - sau khi che, còn sót dấu hiệu (email / SĐT / dãy số dài) → BỎ tình huống đó.
 * Tên người lạ khác (không có trong dữ liệu) không che được bằng luật → chủ duyệt review.md.
 */
import { createHash } from 'node:crypto';

export type EvalChannel = 'webchat' | 'messenger' | 'instagram' | 'zalo_personal';
export const EVAL_CHANNELS: readonly EvalChannel[] = ['webchat', 'messenger', 'instagram', 'zalo_personal'];

const CHANNEL_LABEL: Record<EvalChannel, string> = {
  webchat: 'Chat web', messenger: 'Messenger', instagram: 'Instagram', zalo_personal: 'Zalo cá nhân',
};

/** Tên miền được giữ nguyên link (của TAKI). */
export const KEEP_LINK_HOSTS = ['taki.vn', 'nguyentatkiem.com'];
/** Tên nick / tài khoản chứa các chữ này là tên thương hiệu, không phải tên người → không che. */
const BRAND_WORDS = /taki/i;

export interface AnonNames {
  contact: string[];
  staff: string[];
}

const L = '\\p{L}\\p{M}\\p{N}_';
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"')]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vn|com|net|org|me|io|link|ly|co)(?:\/[^\s<>"')]*)?/giu;
/** SĐT Việt Nam: 0xxxxxxxxx / +84 / 84, cho phép cách bằng khoảng trắng, chấm, gạch. */
const PHONE = /(?<![\p{N}])(?:\+?84|0)(?:[\s.-]?\p{N}){8,10}(?![\p{N}])/gu;
/**
 * Dãy ≥ 9 chữ số liền (cho phép cách bằng khoảng trắng / gạch): số tài khoản, CCCD, thẻ, ID. Không đi qua dấu chấm / phẩy,
 * nên giá kiểu 12.000.000 hay 1,250,000,000 (mỗi nhóm ≤ 3 chữ số) không bao giờ bị che; 12000000 (8 chữ số) cũng giữ.
 */
const LONG_DIGITS = /(?<!\p{N})\p{N}(?:[\s-]?\p{N}){8,}(?!\p{N})/gu;
const ADDRESS = [
  /(?:số\s*(?:nhà\s*)?)?\p{N}+[a-z]?(?:\/\p{N}+)*\s*,?\s*(?:ngõ|ngách|hẻm|kiệt|đường|phố)\s+[^\n,.;!?]{1,40}/giu,
  /\b(?:ngõ|ngách|hẻm|kiệt)\s+\p{N}+[^\n,.;!?]{0,40}/giu,
];
const HONORIFIC = '(?:anh|chị|chi|em|bạn|cô|chú|bác|dì|cậu|thầy|sếp|a|c|e|ac|ad)';
/** Chữ đứng trước tên gọi. "tên" / "khách" / "nv" còn bắt phần đuôi tên dài bị che dở ("[tên] Hương", "[tên khách] Hương"). */
const BEFORE_NAME = new Set(['anh', 'chị', 'chi', 'em', 'bạn', 'cô', 'chú', 'bác', 'dì', 'cậu', 'thầy', 'sếp', 'a', 'c', 'e', 'ac', 'ad', 'là', 'tên', 'gọi', 'khách', 'nv']);

function keepLink(raw: string): boolean {
  const host = raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#:]/)[0]!.toLowerCase();
  return KEEP_LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Các mảnh tên đủ dài để che (bỏ emoji, ký tự lạ). */
function cleanName(n: string): string {
  return n.replace(new RegExp(`[^${L}\\s]`, 'gu'), ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Danh bạ cả tổ chức (tên khách, nhân viên, nick, tên hiển thị Zalo) — để che cả tên người KHÁC được nhắc trong tin,
 * không chỉ tên của khách đang chat. Dựng một lần cho cả lần xuất.
 */
export interface NameDirectory {
  /** Tên 2–4 chữ, viết thường, cách nhau một dấu cách. */
  full: Set<string>;
  /** Tên gọi (chữ cuối), viết thường. */
  given: Set<string>;
}

export function buildDirectory(names: Iterable<string>): NameDirectory {
  const full = new Set<string>();
  const given = new Set<string>();
  for (const raw of names) {
    const n = cleanName(raw.normalize('NFC')).toLocaleLowerCase('vi');
    if (n.length < 2 || BRAND_WORDS.test(n)) continue;
    const parts = n.split(' ');
    if (parts.length >= 2 && parts.length <= 4) full.add(parts.join(' '));
    const g = parts.at(-1)!;
    if (g.length >= 2 && !/^\p{N}+$/u.test(g)) given.add(g);
  }
  return { full, given };
}

const isCap = (w: string) => w[0] !== w[0]!.toLocaleLowerCase('vi');
/** Họ Việt phổ biến — cụm trùng danh bạ có họ thì chỉ cần chữ đầu viết hoa ("Hạnh nguyễn") vẫn che. */
const SURNAMES = new Set([
  'nguyễn', 'trần', 'lê', 'phạm', 'hoàng', 'huỳnh', 'phan', 'vũ', 'võ', 'đặng', 'bùi', 'đỗ', 'hồ', 'ngô', 'dương', 'lý', 'đào', 'đoàn', 'vương',
  'trịnh', 'trương', 'lâm', 'phùng', 'mai', 'tô', 'tạ', 'cao', 'lương', 'đinh', 'quách', 'kiều', 'lưu', 'thái', 'đàm', 'châu', 'tăng', 'văn', 'la', 'triệu', 'hứa',
]);
/** Chữ thường gặp hay đứng sau "em / anh" mà cũng có người đặt làm tên Zalo — không coi là tên gọi. */
const COMMON_WORDS = new Set([
  'không', 'chúc', 'cần', 'sáng', 'chiều', 'tối', 'trưa', 'lịch', 'học', 'anh', 'chị', 'em', 'dạ', 'vâng', 'cảm', 'có', 'được', 'đã', 'đang',
  'sẽ', 'muốn', 'xin', 'gửi', 'hỏi', 'biết', 'thấy', 'nghĩ', 'ok', 'oke', 'vui', 'yêu', 'thương', 'nhớ', 'mới', 'cũng', 'vẫn', 'chưa', 'rồi',
]);

/**
 * Che theo danh bạ: cụm 2–4 chữ VIẾT HOA liền nhau trùng một tên trong danh bạ → "[tên]" ("thành công" viết thường giữ,
 * "Thành Công" có trong danh bạ thì che — thà che thừa; cụm có họ Việt chỉ cần chữ đầu viết hoa: "Hạnh nguyễn"); tên gọi có trong danh bạ, viết hoa, đứng sau anh / chị / em / là /
 * tên / gọi (cách nhau tối đa 4 ký tự không phải chữ: xuống dòng, dấu câu, emoji) hoặc sau một nhãn đã che → "[tên]". Thuần.
 */
function maskDirectory(s: string, dir: NameDirectory): string {
  const toks = [...s.matchAll(/[\p{L}\p{M}]+/gu)].map((m) => ({ w: m[0], a: m.index!, b: m.index! + m[0].length }));
  const spans: [number, number][] = [];
  const gapOk = (k: number) => /^[ \t]+$/.test(s.slice(toks[k]!.b, toks[k + 1]!.a));
  // Tên gọi: cho phép 1–4 ký tự không phải chữ / số ở giữa (xuống dòng, dấu câu, emoji, "]").
  const gapLoose = (k: number) => /^[^\p{L}\p{M}\p{N}]{1,4}$/u.test(s.slice(toks[k]!.b, toks[k + 1]!.a));
  for (let i = 0; i < toks.length; i++) {
    let done = false;
    if (isCap(toks[i]!.w)) {
      for (let n = Math.min(4, toks.length - i); n >= 2 && !done; n--) {
        const words = toks.slice(i, i + n).map((t) => t.w.toLocaleLowerCase('vi'));
        const withSurname = words.some((w) => SURNAMES.has(w));
        let ok = true;
        for (let k = i; k < i + n - 1 && ok; k++) ok = gapOk(k) && (withSurname || isCap(toks[k + 1]!.w));
        if (!ok) continue;
        if (dir.full.has(words.join(' '))) {
          spans.push([toks[i]!.a, toks[i + n - 1]!.b]);
          i += n - 1;
          done = true;
        }
      }
    }
    if (done || i + 1 >= toks.length) continue;
    const next = toks[i + 1]!;
    const nl = next.w.toLocaleLowerCase('vi');
    if (BEFORE_NAME.has(toks[i]!.w.toLocaleLowerCase('vi')) && gapLoose(i) && isCap(next.w) && dir.given.has(nl) && !COMMON_WORDS.has(nl)) {
      spans.push([next.a, next.b]);
      i++;
    }
  }
  let out = s;
  for (const [a, b] of spans.reverse()) out = `${out.slice(0, a)}[tên]${out.slice(b)}`;
  return out;
}

/** Che thông tin cá nhân trong một tin. Thuần. */
export function anonymizeText(text: string, names: AnonNames, dir?: NameDirectory): string {
  // NFC: tin Zalo đôi khi dùng dấu tách rời (NFD) → so tên trượt.
  let s = text.normalize('NFC');
  s = s.replace(EMAIL, '[email]');
  s = s.replace(URL_RE, (m) => (keepLink(m) ? m : '[link]'));
  s = s.replace(PHONE, '[SĐT]');
  s = s.replace(LONG_DIGITS, '[dãy số]');
  for (const re of ADDRESS) s = s.replace(re, '[địa chỉ]');

  const full: { name: string; tag: string }[] = [];
  const given = new Set<string>();
  for (const [list, tag] of [[names.contact, '[tên khách]'], [names.staff, '[tên NV]']] as const) {
    for (const raw of list) {
      const n = cleanName(raw);
      if (n.length < 2 || BRAND_WORDS.test(n)) continue;
      full.push({ name: n, tag });
      const parts = n.split(' ');
      const last = parts.at(-1)!;
      if (last.length >= 2) given.add(last);
    }
  }
  // Tên dài trước để "Nguyễn Văn An" không bị che dở thành "Nguyễn Văn [tên]".
  for (const { name, tag } of full.sort((a, b) => b.name.length - a.name.length)) {
    if (name.split(' ').length === 1 && name.length < 3) continue;
    s = s.replace(new RegExp(`(?<![${L}])${escapeRe(name).replace(/ /g, '\\s+')}(?![${L}])`, 'giu'), tag);
  }
  for (const g of given) {
    // Sau "anh / chị / em …" hoặc "là / tên / gọi" → luôn là tên người.
    s = s.replace(new RegExp(`(?<![${L}])(${HONORIFIC}|là|tên|tên là|gọi)\\s+${escapeRe(g)}(?![${L}])`, 'giu'), '$1 [tên]');
    // Tên gọi ≥ 3 chữ, viết hoa, đứng một mình (phân biệt hoa thường: "thông minh" giữ, "Minh" che).
    if (g.length >= 3 && g[0] === g[0]!.toLocaleUpperCase('vi')) {
      s = s.replace(new RegExp(`(?<![${L}])${escapeRe(g)}(?![${L}])`, 'gu'), '[tên]');
    }
  }
  if (!dir) return s;
  // Lặp tới khi ổn định: "anh Mai Hương" → "anh [tên] Hương" → "anh [tên] [tên]".
  for (let k = 0; k < 4; k++) {
    const next = maskDirectory(s, dir);
    if (next === s) break;
    s = next;
  }
  return s;
}

/** Sau khi che còn sót dấu hiệu thông tin cá nhân? (email / SĐT / dãy số dài). Thuần. */
export function residualPii(text: string): string[] {
  const out: string[] = [];
  if (new RegExp(EMAIL.source, 'u').test(text)) out.push('email');
  if (new RegExp(PHONE.source, 'u').test(text)) out.push('sđt');
  if (new RegExp(LONG_DIGITS.source, 'u').test(text)) out.push('dãy số');
  return out;
}

export interface HistMessage {
  id: string;
  from: 'khach' | 'nhan_vien' | 'ai';
  /** true = nhân viên gõ tay (không phải AI / tự động) — chỉ những câu này được làm câu tham khảo. */
  human: boolean;
  text: string | null;
  contentType: string;
  sentAt: Date;
}

export interface HistConversation {
  id: string;
  channel: EvalChannel;
  names: AnonNames;
  messages: HistMessage[];
  /** Danh bạ cả tổ chức (buildDirectory) — che cả tên người khác được nhắc tới. */
  directory?: NameDirectory;
}

/** Đúng dạng evalCaseSchema của apps/agent/evals/omnichat/cases.ts (source = lich_su). */
export interface HistCase {
  id: string;
  title: string;
  channel: EvalChannel;
  source: 'lich_su';
  tags: string[];
  messages: { from: 'khach' | 'nhan_vien' | 'ai'; text: string; minutesAgo: number }[];
  reference: string;
}

export interface BuildOptions {
  /** Số tin tối đa trong đoạn hội thoại của một tình huống. */
  maxContext?: number;
  /** Số tình huống tối đa lấy từ một hội thoại. */
  maxPerConversation?: number;
  /** Tin khách quá ngắn (vd "ok") → không làm tình huống. */
  minCustomerChars?: number;
  /** Nhân viên trả lời sau quá lâu → không coi là câu trả lời cho tin đó. */
  maxReplyGapMinutes?: number;
  /** Tin cũ hơn tin cuối quá lâu → cắt khỏi đoạn hội thoại. */
  maxContextAgeMinutes?: number;
}

const PLACEHOLDER: Record<string, string> = {
  image: '[hình ảnh]', photo: '[hình ảnh]', sticker: '[sticker]', file: '[tệp]', voice: '[tin nhắn thoại]', audio: '[tin nhắn thoại]',
  video: '[video]', link: '[link]', gif: '[ảnh động]', location: '[vị trí]', contact: '[danh thiếp]', call: '[cuộc gọi]',
};

/** Nội dung là JSON (thẻ, tin đặc biệt của Zalo lưu dạng chữ) — vô ích cho eval và hay chứa ID. */
function isJson(t: string): boolean {
  if (!/^[[{]/.test(t)) return false;
  try { JSON.parse(t); return true; } catch { return false; }
}

/** Tin là chữ thật (không rỗng, không phải JSON). */
const isPlainText = (m: HistMessage) => m.contentType === 'text' && !!m.text?.trim() && !isJson(m.text.trim());

/** Tin → chữ để đưa vào tình huống (tin không phải chữ → nhãn). null = bỏ. */
function asText(m: HistMessage): string | null {
  const t = m.text?.trim();
  if (t && isJson(t)) return '[tin đặc biệt]';
  if (m.contentType === 'text' || m.contentType === 'link') return t ? t.slice(0, 2000) : null;
  return PLACEHOLDER[m.contentType] ?? (t ? t.slice(0, 2000) : '[tin không phải chữ]');
}

const hid = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 10);
const MIN = 60_000;

/**
 * Một hội thoại → các tình huống: mỗi tình huống là một tin khách (dạng chữ) được nhân viên trả lời bằng tay ngay sau đó;
 * đoạn hội thoại = vài tin trước nó, câu tham khảo = (các) tin nhân viên trả lời. Đã ẩn danh. Thuần.
 */
export function casesFromConversation(conv: HistConversation, o: BuildOptions = {}): HistCase[] {
  const maxContext = o.maxContext ?? 8;
  const maxPer = o.maxPerConversation ?? 2;
  const minChars = o.minCustomerChars ?? 4;
  const maxGap = (o.maxReplyGapMinutes ?? 360) * MIN;
  const maxAge = (o.maxContextAgeMinutes ?? 7 * 24 * 60) * MIN;
  const msgs = [...conv.messages].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
  const anon = (t: string) => anonymizeText(t, conv.names, conv.directory);

  const candidates: { at: number; reply: HistMessage[] }[] = [];
  for (let i = 0; i < msgs.length - 1; i++) {
    const m = msgs[i]!;
    const next = msgs[i + 1]!;
    if (m.from !== 'khach' || !isPlainText(m) || m.text!.trim().length < minChars) continue;
    if (next.from !== 'nhan_vien' || !next.human || !isPlainText(next)) continue;
    if (next.sentAt.getTime() - m.sentAt.getTime() > maxGap) continue;
    const reply = [next];
    for (let j = i + 2; j < msgs.length; j++) {
      const r = msgs[j]!;
      if (r.from !== 'nhan_vien' || !r.human || !isPlainText(r)) break;
      if (r.sentAt.getTime() - reply.at(-1)!.sentAt.getTime() > 15 * MIN) break;
      reply.push(r);
    }
    candidates.push({ at: i, reply });
  }
  // Rải đều trong hội thoại (đầu / giữa / cuối) thay vì chỉ lấy đoạn cuối.
  const picked = candidates.length <= maxPer
    ? candidates
    : Array.from({ length: maxPer }, (_, k) => candidates[Math.floor(((k + 0.5) * candidates.length) / maxPer)]!);

  const out: HistCase[] = [];
  for (const { at, reply } of picked) {
    const last = msgs[at]!;
    const lastT = last.sentAt.getTime();
    const window = msgs.slice(Math.max(0, at - maxContext + 1), at + 1).filter((m) => lastT - m.sentAt.getTime() <= maxAge);
    const messages = window
      .map((m) => ({ m, t: asText(m) }))
      .filter((x): x is { m: HistMessage; t: string } => x.t !== null)
      .map(({ m, t }) => ({ from: m.from, text: anon(t), minutesAgo: Math.max(0, Math.round((lastT - m.sentAt.getTime()) / MIN)) + 1 }));
    const reference = anon(reply.map((r) => r.text!.trim()).join('\n')).slice(0, 4000);
    if (!messages.length || messages.at(-1)!.from !== 'khach' || reference.length < 2) continue;
    if ([...messages.map((x) => x.text), reference].some((t) => residualPii(t).length > 0)) continue;
    const head = messages.at(-1)!.text.replace(/\s+/g, ' ').slice(0, 50);
    out.push({
      id: `ls-${hid(`${conv.id}:${last.id}`)}`,
      title: `Lịch sử ${CHANNEL_LABEL[conv.channel]} — ${head}`,
      channel: conv.channel,
      source: 'lich_su',
      tags: ['lich_su'],
      messages,
      reference,
    });
  }
  return out;
}

/** Chọn mẫu ổn định (theo id) để chủ duyệt. Thuần. */
export function sampleForReview(cases: HistCase[], n = 20): HistCase[] {
  return [...cases].sort((a, b) => hid(a.id).localeCompare(hid(b.id))).slice(0, n);
}

const WHO = { khach: 'Khách', nhan_vien: 'Nhân viên', ai: 'AI' } as const;

/** review.md: các mẫu tình huống để chủ đọc + đánh dấu trước khi chốt bộ eval. Thuần. */
export function reviewMarkdown(sample: HistCase[], total: number, createdAt: Date): string {
  const lines = [
    '# Duyệt mẫu tình huống eval từ lịch sử chat (đã ẩn danh)',
    '',
    `Tạo lúc ${createdAt.toISOString()} · ${sample.length} mẫu / ${total} tình huống. Tệp này KHÔNG vào git.`,
    '',
    'Với mỗi mẫu, đánh dấu:',
    '- **Còn thông tin cá nhân?** (tên thật, SĐT, địa chỉ, số tài khoản…) → ghi id để loại / sửa bộ ẩn danh.',
    '- **Tình huống hợp lệ?** (khách hỏi thật, nhân viên trả lời đúng mực, AI nên xử lý được).',
    '',
  ];
  for (const c of sample) {
    lines.push(`## ${c.id} · ${CHANNEL_LABEL[c.channel]}`, '');
    for (const m of c.messages) lines.push(`> **${WHO[m.from]}** (${m.minutesAgo} phút trước): ${m.text.replace(/\n/g, ' ⏎ ')}`);
    lines.push('', `**Nhân viên đã trả lời:** ${c.reference.replace(/\n/g, ' ⏎ ')}`, '');
    lines.push('- [ ] Không còn thông tin cá nhân', '- [ ] Tình huống hợp lệ', '');
  }
  return `${lines.join('\n')}\n`;
}
