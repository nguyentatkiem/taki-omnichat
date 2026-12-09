/**
 * knowledge-text.ts — TAKI OmniChat GĐ3 bước 8: phần THUẦN của kho tri thức (ADR 0010).
 *   - đọc chữ từ tệp (txt, md, docx, pdf);
 *   - chia đoạn tài liệu; dựng đoạn cho bảng giá và câu hỏi thường gặp;
 *   - dựng truy vấn tìm toàn văn (bỏ dấu, gần đúng) cho Postgres.
 * Không chạm DB. Xem knowledge-service.ts.
 */
import { normalizeSearchText } from '../agent-bridge/agent-policy.js';

export const KNOWLEDGE_KINDS = ['price_list', 'faq', 'document'] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

/** Một đoạn tối đa ~1.200 ký tự (đủ một ý, model đọc nhanh, tìm trúng). */
export const MAX_CHUNK_CHARS = 1200;
/** Tệp tải lên tối đa 10 MB; chữ đọc được tối đa 500.000 ký tự / tài liệu. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_DOC_CHARS = 500_000;
export const MAX_ROWS = 500;

export class KnowledgeError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'KnowledgeError';
  }
}

// ── Đọc tệp ──

const EXT_TYPES: Record<string, 'text' | 'docx' | 'pdf'> = { txt: 'text', md: 'text', markdown: 'text', docx: 'docx', pdf: 'pdf' };

export function fileTypeOf(fileName: string): 'text' | 'docx' | 'pdf' | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  return EXT_TYPES[ext] ?? null;
}

/** Chữ thô → gọn: bỏ ký tự điều khiển, gộp dòng trống, NFC (tiếng Việt dựng sẵn). */
export function cleanText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Đọc chữ từ tệp. docx: mammoth; pdf: pdfjs (bản legacy cho Node), chỉ lấy lớp chữ — PDF ảnh quét thì rỗng. */
export async function extractText(buf: Buffer, fileName: string): Promise<string> {
  const type = fileTypeOf(fileName);
  if (!type) throw new KnowledgeError(415, 'Chỉ nhận tệp .txt, .md, .docx, .pdf');
  if (buf.length > MAX_UPLOAD_BYTES) throw new KnowledgeError(413, 'Tệp quá 10 MB');
  let text = '';
  try {
    if (type === 'text') {
      text = new TextDecoder('utf-8', { fatal: false }).decode(buf).replace(/^﻿/, '');
    } else if (type === 'docx') {
      const mammoth = await import('mammoth');
      text = (await mammoth.extractRawText({ buffer: buf })).value;
    } else {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true, verbosity: 0 });
      const doc = await task.promise;
      const pages: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const tc = await page.getTextContent();
        let line = '';
        const lines: string[] = [];
        for (const it of tc.items as Array<{ str?: string; hasEOL?: boolean }>) {
          line += it.str ?? '';
          if (it.hasEOL) { lines.push(line); line = ''; }
        }
        if (line) lines.push(line);
        pages.push(lines.join('\n'));
      }
      await task.destroy();
      text = pages.join('\n\n');
    }
  } catch (err) {
    if (err instanceof KnowledgeError) throw err;
    throw new KnowledgeError(422, `Không đọc được tệp (${type}) — tệp hỏng hoặc có mật khẩu`);
  }
  const clean = cleanText(text);
  if (!clean) throw new KnowledgeError(422, type === 'pdf' ? 'PDF không có lớp chữ (ảnh quét?) — hãy dùng bản có chữ hoặc .docx' : 'Tệp không có chữ');
  if (clean.length > MAX_DOC_CHARS) throw new KnowledgeError(413, `Tài liệu quá dài (${clean.length.toLocaleString('vi-VN')} ký tự, tối đa ${MAX_DOC_CHARS.toLocaleString('vi-VN')})`);
  return clean;
}

// ── Chia đoạn ──

/** Cắt một khối dài theo câu (rồi theo khoảng trắng) để mỗi phần ≤ max. */
function splitLong(block: string, max: number): string[] {
  if (block.length <= max) return [block];
  const sentences = block.match(/[^.!?…\n]+[.!?…]*\s*|\n/g) ?? [block];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + s).length > max && cur) { out.push(cur.trim()); cur = ''; }
    if (s.length > max) {
      for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max).trim());
      continue;
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/**
 * Tài liệu → đoạn ≤ max ký tự, theo đoạn văn (dòng trống). Tiêu đề markdown (#…) mở đoạn mới để mỗi đoạn gọn một mục.
 * Thuần, ổn định: cùng chữ → cùng đoạn.
 */
export function chunkText(text: string, max = MAX_CHUNK_CHARS): string[] {
  const blocks = cleanText(text).split(/\n\s*\n|\n(?=#{1,6}\s)/).map((b) => b.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const b of blocks) {
    for (const part of splitLong(b, max)) {
      const heading = /^#{1,6}\s/.test(part);
      if (cur && (heading || cur.length + part.length + 2 > max)) { out.push(cur); cur = ''; }
      cur = cur ? `${cur}\n\n${part}` : part;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// ── Bảng giá, câu hỏi thường gặp ──

export interface PriceRow { name: string; priceVnd: number; note?: string }
export interface FaqRow { q: string; a: string }

export const formatVnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export function validatePriceRows(input: unknown): PriceRow[] {
  if (!Array.isArray(input) || input.length === 0) throw new KnowledgeError(400, 'Bảng giá cần ít nhất một dòng');
  if (input.length > MAX_ROWS) throw new KnowledgeError(400, `Tối đa ${MAX_ROWS} dòng`);
  return input.map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const name = typeof o.name === 'string' ? cleanText(o.name).replace(/\n/g, ' ') : '';
    const price = o.priceVnd;
    const note = typeof o.note === 'string' ? cleanText(o.note).replace(/\n/g, ' ') : '';
    if (!name || name.length > 200) throw new KnowledgeError(400, `Dòng ${i + 1}: tên sản phẩm 1–200 ký tự`);
    if (typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > 1e12) throw new KnowledgeError(400, `Dòng ${i + 1}: giá phải là số đồng (nguyên, ≥ 0)`);
    if (note.length > 500) throw new KnowledgeError(400, `Dòng ${i + 1}: ghi chú tối đa 500 ký tự`);
    return { name, priceVnd: price, ...(note ? { note } : {}) };
  });
}

export function validateFaqRows(input: unknown): FaqRow[] {
  if (!Array.isArray(input) || input.length === 0) throw new KnowledgeError(400, 'Cần ít nhất một câu hỏi');
  if (input.length > MAX_ROWS) throw new KnowledgeError(400, `Tối đa ${MAX_ROWS} câu`);
  return input.map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const q = typeof o.q === 'string' ? cleanText(o.q) : '';
    const a = typeof o.a === 'string' ? cleanText(o.a) : '';
    if (!q || q.length > 500) throw new KnowledgeError(400, `Câu ${i + 1}: câu hỏi 1–500 ký tự`);
    if (!a || a.length > 4000) throw new KnowledgeError(400, `Câu ${i + 1}: câu trả lời 1–4.000 ký tự`);
    return { q, a };
  });
}

/** Một dòng giá → câu đọc được, giá viết dạng 15.900.000đ (lớp kiểm tra đọc được). */
export function priceLine(r: PriceRow): string {
  return `- ${r.name}: ${r.priceVnd === 0 ? 'miễn phí (0đ)' : formatVnd(r.priceVnd)}${r.note ? ` — ${r.note}` : ''}`;
}

/** Bảng giá → đoạn: mỗi đoạn mở đầu bằng tiêu đề (để tìm "học phí", "giá" trúng) rồi các dòng giá. */
export function priceListChunks(title: string, rows: PriceRow[], max = MAX_CHUNK_CHARS): string[] {
  const head = `${title} (bảng giá, học phí, chi phí):`;
  const out: string[] = [];
  let cur = head;
  for (const line of rows.map(priceLine)) {
    if (cur !== head && cur.length + line.length + 1 > max) { out.push(cur); cur = head; }
    cur += `\n${line}`;
  }
  out.push(cur);
  return out;
}

/** Câu hỏi thường gặp → mỗi cặp hỏi–đáp một đoạn. */
export function faqChunks(rows: FaqRow[], max = MAX_CHUNK_CHARS): string[] {
  return rows.flatMap((r) => {
    const text = `Hỏi: ${r.q}\nĐáp: ${r.a}`;
    return text.length <= max ? [text] : splitLong(r.a, max - r.q.length - 20).map((part, i) => `Hỏi: ${r.q}${i ? ' (tiếp)' : ''}\nĐáp: ${part}`);
  });
}

// ── Tìm ──

/** Từ (đã bỏ dấu) không mang nghĩa khi tìm. Không bỏ "gia", "khoa", "hoc", "phi"… */
const STOP = new Set([
  'a', 'ah', 'ak', 'ha', 'oi', 'nhe', 'nha', 'nhi', 'voi', 'va', 'la', 'cua', 'cho', 'em', 'anh', 'chi', 'ban', 'minh', 'toi',
  'co', 'khong', 'ko', 'k', 'duoc', 'thi', 'ma', 'nay', 'do', 'day', 'vay', 'the', 'gi', 'nao', 'ra', 'sao', 'hoi', 'xin',
  'cam', 'on', 'ok', 'oke', 'vang', 'da', 'roi', 'se', 'dang', 'can', 'muon', 'biet', 'cai', 'mot', 'nhung', 'cac', 'o', 'tu',
  've', 'den', 'trong', 'neu', 'thoi', 'luon', 'giup', 'shop', 'ad', 'admin', 'alo', 'hello', 'hi', 'chao',
]);

/** Câu hỏi → các từ để tìm (bỏ dấu, bỏ từ đệm, tối đa 12). Thuần. */
export function queryTerms(q: string): string[] {
  const words = normalizeSearchText(q).split(' ').filter((w) => /^[a-z0-9]+$/.test(w) && !STOP.has(w));
  return [...new Set(words)].slice(0, 12);
}

/**
 * Từ → tsquery 'simple' (gần đúng): mỗi từ khớp tiền tố (≥ 3 ký tự), cụm 2 từ liền nhau được cộng thêm điểm.
 * HOẶC giữa các từ — ts_rank xếp đoạn khớp nhiều từ / đúng cụm lên trên. Rỗng → null (không tìm). Thuần.
 */
export function buildTsQuery(terms: string[]): string | null {
  if (!terms.length) return null;
  const one = terms.map((t) => (t.length >= 3 ? `${t}:*` : t));
  const pairs = terms.slice(0, -1).map((t, i) => `(${t} <-> ${terms[i + 1]})`);
  return [...one, ...pairs].join(' | ');
}

/** Chữ để tìm của một đoạn = tiêu đề + nội dung, bỏ dấu (khớp chỉ mục GIN trên search_text). */
export function searchTextOf(title: string, content: string): string {
  return normalizeSearchText(`${title} ${content}`);
}

// ── Phần kho cho một lượt của bộ AI (khớp agentKnowledgeSchema — test hợp đồng) ──

/** Kho có tổng chữ (đoạn active) tới mức này thì đưa nguyên vào prompt (~15–20 nghìn token, cache được). */
export const FULL_KB_CHARS = 40_000;
/** Số đoạn đưa model khi kho lớn. */
export const SEARCH_LIMIT = 8;
/** Số đoạn ghi làm nguồn trích dẫn. */
export const HIT_LIMIT = 5;

const KIND_ORDER: Record<string, number> = { price_list: 0, faq: 1, document: 2 };
export const kindOrder = (k: string) => KIND_ORDER[k] ?? 9;

export interface KnowledgeChunkOut { chunkId: string; docId: string; title: string; kind: string; content: string }
export interface AgentKnowledge { mode: 'full' | 'search' | 'empty'; chunks: KnowledgeChunkOut[]; hits: string[]; totalChars: number }
export interface KbRow { id: string; docId: string; position: number; content: string; title: string; kind: string; docCreatedAt: Date }

/** Thứ tự cố định cho prompt được cache: bảng giá → FAQ → tài liệu (cũ trước), đoạn theo vị trí. Thuần. */
export function orderForPrompt<T extends { kind: string; docCreatedAt: Date; docId: string; position: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) =>
    kindOrder(a.kind) - kindOrder(b.kind)
    || a.docCreatedAt.getTime() - b.docCreatedAt.getTime()
    || a.docId.localeCompare(b.docId)
    || a.position - b.position);
}

/** Mọi đoạn active + đoạn tìm thấy (xếp theo độ khớp) → phần kho cho lượt. Thuần. */
export function assembleKnowledge(all: KbRow[], found: KnowledgeChunkOut[]): AgentKnowledge {
  if (!all.length) return { mode: 'empty', chunks: [], hits: [], totalChars: 0 };
  const totalChars = all.reduce((n, c) => n + c.content.length, 0);
  const hits = found.slice(0, HIT_LIMIT).map((h) => h.chunkId);
  if (totalChars <= FULL_KB_CHARS) {
    return {
      mode: 'full',
      chunks: orderForPrompt(all).map((c) => ({ chunkId: c.id, docId: c.docId, title: c.title, kind: c.kind, content: c.content })),
      hits,
      totalChars,
    };
  }
  return { mode: 'search', chunks: found.slice(0, SEARCH_LIMIT).map(({ chunkId, docId, title, kind, content }) => ({ chunkId, docId, title, kind, content })), hits, totalChars };
}
