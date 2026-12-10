/**
 * ai-dna-text.ts — Lô 11: phần THUẦN của Xưởng DNA (không đụng DB) để test hợp đồng channel-sdk nạp được.
 * Xem ai-dna.ts.
 */
import type { PolicyDna } from './agent-policy.js';

export const DNA_SECTIONS = [
  { key: 'ten', label: 'Tên thương hiệu', hint: 'Tên AI xưng khi nói chuyện với khách, ví dụ "TAKI Academy"', maxChars: 80, required: true },
  { key: 'mo_ta_ngan', label: 'Một câu: bán gì, cho ai', hint: 'Bộ phân loại tin nhắn dùng câu này để hiểu doanh nghiệp', maxChars: 200, required: true },
  { key: 'gioi_thieu', label: 'Giới thiệu doanh nghiệp', hint: 'Là ai, làm gì, khác biệt ở đâu', maxChars: 2000, required: true },
  { key: 'khach_hang', label: 'Khách hàng mục tiêu', hint: 'Ai mua, họ cần gì, họ hay lo điều gì', maxChars: 1500, required: false },
  { key: 'san_pham', label: 'Sản phẩm, dịch vụ chính', hint: 'Tên, công dụng, điểm mạnh. Giá để ở Bảng giá của Kho tri thức', maxChars: 3000, required: true },
  { key: 'giong_noi', label: 'Giọng nói, xưng hô', hint: 'Xưng gì, gọi khách là gì, trang trọng hay thân mật', maxChars: 1500, required: true },
  { key: 'chinh_sach', label: 'Chính sách', hint: 'Đổi trả, bảo hành, giao hàng, thanh toán, hoàn tiền', maxChars: 2000, required: false },
  { key: 'cam_noi', label: 'Điều cấm nói, cấm hứa', hint: 'Câu chữ, cam kết, so sánh AI không bao giờ được viết', maxChars: 1500, required: true },
] as const;
export type DnaKey = (typeof DNA_SECTIONS)[number]['key'];
export const DNA_KEYS = DNA_SECTIONS.map((s) => s.key) as readonly string[];
export const DNA_TEXT_MAX = 16_000;
export const DNA_INTRO_MAX = 20_000;
export const DNA_WAIT_MS = 120_000;
/** AI soạn DNA tốn tiền hơn việc trợ lý: tối đa 5 lần / giờ mỗi tổ chức. */
export const AI_MAX_PER_HOUR = 5;

export interface DnaSection { key: string; text: string; approved: boolean; source: 'ai' | 'manual' }
export class DnaError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const specOf = (key: string) => DNA_SECTIONS.find((s) => s.key === key);
export const cleanDnaText = (s: string, max: number) => s.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

/** JSON trong DB → 8 mục đúng thứ tự (thiếu thì rỗng). Thuần. */
export function sectionsOf(raw: unknown): DnaSection[] {
  const arr = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
  return DNA_SECTIONS.map(({ key, maxChars }) => {
    const r = arr.find((x) => x && x.key === key);
    const text = typeof r?.text === 'string' ? cleanDnaText(r.text, maxChars) : '';
    return { key, text, approved: Boolean(text) && r?.approved === true, source: r?.source === 'ai' ? 'ai' : 'manual' };
  });
}

/** Lý do chưa kích hoạt được (rỗng = được). Thuần. */
export function activationProblems(sections: DnaSection[]): string[] {
  const out: string[] = [];
  for (const s of sections) {
    const spec = specOf(s.key)!;
    if (spec.required && !s.text) out.push(`Mục "${spec.label}" còn trống`);
    else if (s.text && !s.approved) out.push(`Mục "${spec.label}" chưa duyệt`);
  }
  return out;
}

/** Các mục đã duyệt → DNA gửi bộ AI. Thuần. */
export function composeDna(version: number, sections: DnaSection[]): PolicyDna | null {
  const get = (k: string) => sections.find((s) => s.key === k && s.approved)?.text ?? '';
  const brandName = get('ten').replace(/[`<>\n]/g, '').trim().slice(0, 80);
  if (!brandName) return null;
  const parts = sections
    .filter((s) => s.approved && s.text && s.key !== 'ten')
    .map((s) => `## ${specOf(s.key)!.label}\n${s.text}`);
  const text = parts.join('\n\n').slice(0, DNA_TEXT_MAX);
  if (!text) return null;
  return { version, brandName, brief: get('mo_ta_ngan').replace(/\n/g, ' ').slice(0, 200), text };
}

/** Kết quả job 'dna' (như `agentDnaResultSchema`). Sai dạng → null. Thuần. */
export function validateDnaResult(raw: unknown): { ok: true; sections: Record<string, string>; costUsd: number } | { ok: false; message: string; costUsd: number } | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const costUsd = typeof r.costUsd === 'number' && Number.isFinite(r.costUsd) && r.costUsd >= 0 ? r.costUsd : 0;
  if (r.ok === false) return { ok: false, message: typeof r.message === 'string' ? r.message.slice(0, 300) : 'Bộ AI không soạn được', costUsd };
  if (r.ok !== true || !r.sections || typeof r.sections !== 'object' || Array.isArray(r.sections)) return null;
  const sections: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.sections as Record<string, unknown>)) if (DNA_KEYS.includes(k) && typeof v === 'string') sections[k] = v;
  return { ok: true, sections, costUsd };
}

