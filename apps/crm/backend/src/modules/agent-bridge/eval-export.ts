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
/** Dãy ≥ 9 chữ số (số tài khoản, CCCD, thẻ) — giá kiểu 12.000.000 / 12000000 vẫn giữ. */
const LONG_DIGITS = /(?<![\p{N}.,])\p{N}(?:[\s-]?\p{N}){8,}(?![\p{N}.,])/gu;
const ADDRESS = [
  /(?:số\s*(?:nhà\s*)?)?\p{N}+[a-z]?(?:\/\p{N}+)*\s*,?\s*(?:ngõ|ngách|hẻm|kiệt|đường|phố)\s+[^\n,.;!?]{1,40}/giu,
  /\b(?:ngõ|ngách|hẻm|kiệt)\s+\p{N}+[^\n,.;!?]{0,40}/giu,
];
const HONORIFIC = '(?:anh|chị|chi|em|bạn|cô|chú|bác|dì|cậu|thầy|sếp|a|c|e|ac|ad)';

function keepLink(raw: string): boolean {
  const host = raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#:]/)[0]!.toLowerCase();
  return KEEP_LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Các mảnh tên đủ dài để che (bỏ emoji, ký tự lạ). */
function cleanName(n: string): string {
  return n.replace(new RegExp(`[^${L}\\s]`, 'gu'), ' ').replace(/\s+/g, ' ').trim();
}

/** Che thông tin cá nhân trong một tin. Thuần. */
export function anonymizeText(text: string, names: AnonNames): string {
  let s = text;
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

/** Tin → chữ để đưa vào tình huống (tin không phải chữ → nhãn). null = bỏ. */
function asText(m: HistMessage): string | null {
  const t = m.text?.trim();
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
  const anon = (t: string) => anonymizeText(t, conv.names);

  const candidates: { at: number; reply: HistMessage[] }[] = [];
  for (let i = 0; i < msgs.length - 1; i++) {
    const m = msgs[i]!;
    const next = msgs[i + 1]!;
    if (m.from !== 'khach' || m.contentType !== 'text' || (m.text?.trim().length ?? 0) < minChars) continue;
    if (next.from !== 'nhan_vien' || !next.human || next.contentType !== 'text' || !next.text?.trim()) continue;
    if (next.sentAt.getTime() - m.sentAt.getTime() > maxGap) continue;
    const reply = [next];
    for (let j = i + 2; j < msgs.length; j++) {
      const r = msgs[j]!;
      if (r.from !== 'nhan_vien' || !r.human || r.contentType !== 'text' || !r.text?.trim()) break;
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
