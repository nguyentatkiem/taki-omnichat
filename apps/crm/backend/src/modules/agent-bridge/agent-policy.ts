/**
 * agent-policy.ts — TAKI OmniChat GĐ3 bước 2. Phần THUẦN về cài đặt bộ AI + chuẩn hoá chữ cho kho tri thức.
 * Không I/O — test được, và test hợp đồng ở channel-sdk chạy được.
 */

/** Mặc định khi tổ chức chưa có dòng agent_settings: bộ AI TẮT, chạy bóng — an toàn nhất. */
export const DEFAULT_AGENT_SETTINGS = {
  enabled: false,
  shadowMode: true,
  activeFrom: '08:00',
  activeTo: '21:00',
  humanHoldMinutes: 30,
  handoffSlaMinutes: 15,
  handoffOrderVnd: null as number | null,
  dailyBudgetUsd: 5,
  bannedPhrases: [] as string[],
  brandVoice: '',
  customerMemory: true,
};

/** Giọng thương hiệu tối đa bấy nhiêu ký tự (đủ cho 1 đoạn mô tả văn phong, không thành tài liệu). */
export const BRAND_VOICE_MAX = 2000;

export const AGENT_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MIN = 7 * 60; // Việt Nam không đổi giờ mùa hè
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface SettingsRow {
  enabled: boolean;
  shadowMode: boolean;
  activeFrom: string;
  activeTo: string;
  humanHoldMinutes: number;
  handoffSlaMinutes: number;
  handoffOrderVnd: number | null;
  dailyBudgetUsd: number | string | { toString(): string };
  bannedPhrases: unknown;
  brandVoice?: string | null;
}

export interface IntentPolicyRow {
  intent: string;
  autoSend: boolean;
  minConfidence: number;
}

export interface AgentPolicy {
  enabled: boolean;
  shadowMode: boolean;
  activeHours: { from: string; to: string; timezone: typeof AGENT_TIMEZONE };
  withinActiveHours: boolean;
  humanHoldMinutes: number;
  handoffSlaMinutes: number;
  handoffOrderVnd: number | null;
  dailyBudgetUsd: number;
  bannedPhrases: string[];
  /** Giọng thương hiệu (văn phong) chủ doanh nghiệp đặt. Rỗng = dùng giọng mặc định. */
  brandVoice: string;
  intents: IntentPolicyRow[];
  /** Lô 7: bài học ĐÃ DUYỆT (ai-lessons.ts). Chỉ là cách viết, không phải nguồn sự thật. */
  lessons: PolicyLessonsShape;
  /** Lô 11: DNA doanh nghiệp đang dùng (ai-dna.ts). null = bộ AI dùng DNA mặc định của bản cài. */
  dna: PolicyDna | null;
}

/** Như `AgentDna` của channel-sdk. */
export interface PolicyDna { version: number; brandName: string; brief: string; text: string }

export interface PolicyLessonsShape {
  rules: string[];
  examples: Array<{ intent: string | null; question: string; answer: string }>;
}
export const NO_LESSONS: PolicyLessonsShape = { rules: [], examples: [] };

function minutesOf(hhmm: string): number | null {
  const m = HHMM.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * Giờ VN của `now` có nằm trong [from, to) không. to < from = qua đêm (vd 20:00 → 02:00).
 * from = to = cả ngày. Giờ sai định dạng → false (an toàn: ngoài giờ = chỉ nháp).
 */
export function withinActiveHours(from: string, to: string, now: Date): boolean {
  const f = minutesOf(from);
  const t = minutesOf(to);
  if (f === null || t === null) return false;
  if (f === t) return true;
  const vn = (now.getUTCHours() * 60 + now.getUTCMinutes() + VN_OFFSET_MIN) % 1440;
  return f < t ? vn >= f && vn < t : vn >= f || vn < t;
}

function phrasesOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).map((p) => p.trim()).slice(0, 200);
}

/** Cài đặt + chính sách ý định của tài khoản kênh → chính sách đưa vào ngữ cảnh. */
export function buildAgentPolicy(
  settings: SettingsRow | null, intents: IntentPolicyRow[], now: Date, lessons: PolicyLessonsShape = NO_LESSONS, dna: PolicyDna | null = null,
): AgentPolicy {
  const s = settings ?? DEFAULT_AGENT_SETTINGS;
  const budget = Number(String(s.dailyBudgetUsd));
  return {
    enabled: s.enabled,
    shadowMode: s.shadowMode,
    activeHours: { from: s.activeFrom, to: s.activeTo, timezone: AGENT_TIMEZONE },
    withinActiveHours: withinActiveHours(s.activeFrom, s.activeTo, now),
    humanHoldMinutes: Math.max(0, Math.trunc(s.humanHoldMinutes)),
    handoffSlaMinutes: Math.max(1, Math.trunc(s.handoffSlaMinutes)),
    handoffOrderVnd: s.handoffOrderVnd ?? null,
    dailyBudgetUsd: Number.isFinite(budget) && budget >= 0 ? budget : 0,
    bannedPhrases: phrasesOf(s.bannedPhrases),
    brandVoice: (s.brandVoice ?? '').trim().slice(0, BRAND_VOICE_MAX),
    intents: intents
      .map((i) => ({ intent: i.intent, autoSend: i.autoSend, minConfidence: Math.min(1, Math.max(0, i.minConfidence)) }))
      .sort((a, b) => a.intent.localeCompare(b.intent)),
    lessons: { rules: [...lessons.rules], examples: lessons.examples.map((e) => ({ ...e })) },
    dna: dna ? { ...dna } : null,
  };
}

/**
 * Chữ để tìm trong kho tri thức: chữ thường, BỎ DẤU tiếng Việt (đ → d), gộp khoảng trắng.
 * Dùng cho cả lúc lưu (knowledge_chunks.search_text) lẫn lúc tìm → "học phí" khớp "hoc phi".
 */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
