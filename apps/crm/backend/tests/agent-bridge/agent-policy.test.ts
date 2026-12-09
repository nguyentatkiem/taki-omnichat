/**
 * agent-policy.test.ts — GĐ3 bước 2: chính sách bộ AI (giờ hoạt động VN, mặc định an toàn) + chuẩn hoá chữ tìm kiếm.
 */
import { describe, expect, it } from 'vitest';
import { buildAgentPolicy, DEFAULT_AGENT_SETTINGS, normalizeSearchText, withinActiveHours } from '../../src/modules/agent-bridge/agent-policy.js';

/** Giờ VN → Date UTC (VN = UTC+7). */
const vn = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, 8, h - 7, m));
};

describe('withinActiveHours (giờ Việt Nam)', () => {
  it.each([
    ['08:00', '21:00', '07:59', false],
    ['08:00', '21:00', '08:00', true],
    ['08:00', '21:00', '20:59', true],
    ['08:00', '21:00', '21:00', false], // [from, to)
    ['20:00', '02:00', '23:30', true], // qua đêm
    ['20:00', '02:00', '01:59', true],
    ['20:00', '02:00', '02:00', false],
    ['20:00', '02:00', '12:00', false],
    ['00:00', '00:00', '03:17', true], // from = to = cả ngày
    ['8:00', '21:00', '10:00', false], // sai định dạng → ngoài giờ (an toàn)
    ['08:00', '24:00', '10:00', false],
  ])('%s–%s lúc %s → %s', (from, to, at, want) => {
    expect(withinActiveHours(from, to, vn(at))).toBe(want);
  });

  it('giờ UTC rạng sáng = buổi sáng VN (không lệch ngày)', () => {
    expect(withinActiveHours('08:00', '21:00', new Date('2026-12-08T01:30:00.000Z'))).toBe(true); // 08:30 VN
    expect(withinActiveHours('08:00', '21:00', new Date('2026-12-08T14:30:00.000Z'))).toBe(false); // 21:30 VN
  });
});

describe('buildAgentPolicy', () => {
  it('chưa có dòng cài đặt → AI TẮT, chạy bóng, 08:00–21:00, giữ 30 phút, trần 5 USD', () => {
    const p = buildAgentPolicy(null, [], vn('10:00'));
    expect(p).toEqual({
      enabled: false, shadowMode: true,
      activeHours: { from: '08:00', to: '21:00', timezone: 'Asia/Ho_Chi_Minh' }, withinActiveHours: true,
      humanHoldMinutes: 30, handoffSlaMinutes: 15, handoffOrderVnd: null, dailyBudgetUsd: 5, bannedPhrases: [], brandVoice: '', intents: [], lessons: { rules: [], examples: [] }, dna: null,
    });
    expect(DEFAULT_AGENT_SETTINGS.enabled).toBe(false);
  });

  it('Decimal → số; cụm từ cấm chỉ giữ chuỗi; ý định sắp xếp, ngưỡng kẹp 0–1', () => {
    const p = buildAgentPolicy(
      { ...DEFAULT_AGENT_SETTINGS, enabled: true, dailyBudgetUsd: { toString: () => '2.50' }, bannedPhrases: [' cam kết ', '', 3, null] },
      [{ intent: 'tu_van', autoSend: false, minConfidence: 1.4 }, { intent: 'hoi_gia', autoSend: true, minConfidence: -1 }],
      vn('22:00'),
    );
    expect(p.dailyBudgetUsd).toBe(2.5);
    expect(p.bannedPhrases).toEqual(['cam kết']);
    expect(p.intents).toEqual([{ intent: 'hoi_gia', autoSend: true, minConfidence: 0 }, { intent: 'tu_van', autoSend: false, minConfidence: 1 }]);
    expect(p.withinActiveHours).toBe(false);
  });

  it('cụm từ cấm không phải mảng → rỗng; ngân sách hỏng → 0', () => {
    const p = buildAgentPolicy({ ...DEFAULT_AGENT_SETTINGS, bannedPhrases: 'x', dailyBudgetUsd: 'abc' }, [], vn('10:00'));
    expect(p.bannedPhrases).toEqual([]);
    expect(p.dailyBudgetUsd).toBe(0);
  });
});

describe('normalizeSearchText (kho tri thức)', () => {
  it.each([
    ['Học phí khoá AI là bao nhiêu?', 'hoc phi khoa ai la bao nhieu'],
    ['ĐĂNG KÝ  đợt  2', 'dang ky dot 2'],
    ['Giá: 5.000.000đ / người', 'gia 5 000 000d nguoi'],
    ['Thứ Bảy, 14/12 — Hà Nội', 'thu bay 14 12 ha noi'],
    ['   ', ''],
  ])('%s', (input, want) => {
    expect(normalizeSearchText(input)).toBe(want);
  });

  it('dạng dựng sẵn (NFC) và tổ hợp (NFD) cho cùng kết quả', () => {
    expect(normalizeSearchText('Tiếng Việt'.normalize('NFD'))).toBe(normalizeSearchText('Tiếng Việt'.normalize('NFC')));
  });
});
