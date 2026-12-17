import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
const { buildAdminOverview } = await import('../../src/modules/dashboard/admin-overview.js');
const { buildDigest, dueDigests, periodFor, generateDigest } = await import('../../src/modules/dashboard/digest.js');
type Raw = Parameters<typeof buildAdminOverview>[0];

const feedback = {
  range: { from: '2026-12-08', to: '2026-12-08' },
  counts: { verbatim: 6, edited: 3, rewritten: 0, dismissed: 1, flagged: 0, reviewed: 10, autoSent: 0, waiting: 0 },
  rates: { verbatimPct: 60, editedPct: 30, dismissedPct: 10 },
  avgEditPct: 12,
  dismissReasons: [{ reason: 'wrong_info', label: 'Sai thông tin', count: 1 }],
  examples: [],
};
function ov(o: Partial<Raw> = {}) {
  return buildAdminOverview({
    range: { from: '2026-12-08', to: '2026-12-08', days: ['2026-12-08'] },
    today: '2026-12-09', now: new Date('2026-12-09T01:00:00Z'),
    channels: [{ id: 'm', type: 'messenger', displayName: 'TAKI Academy', status: 'active' }],
    msgs: [{ accountId: 'm', channelType: 'messenger', inbound: 40, outbound: 38, failed: 0 }],
    runs: [{ day: '2026-12-08', kind: 'reply', status: 'sent', n: 6, usd: 0.06 }, { day: '2026-12-08', kind: 'reply', status: 'drafted', n: 4, usd: 0.04 }],
    guardHits: [{ rule: 'price_mismatch', n: 2 }], openHandoffs: [], handoffsInRange: 3,
    users: [], staffHandled: [], newContacts: [], orders: 2,
    settings: { enabled: true, shadowMode: false, dailyBudgetUsd: 5 },
    todayUsd: 0, feedback: feedback as any, feedbackByDay: [], brainLog: [], knowledgeChanges: [],
    ...o,
  });
}

describe('lịch bản tin (giờ VN)', () => {
  it('07:59 chưa có gì; 08:00 có bản sáng (hôm qua); 18:00 thêm bản chiều', () => {
    expect(dueDigests(new Date('2026-12-09T00:59:00Z'))).toEqual([]);
    expect(dueDigests(new Date('2026-12-09T01:00:00Z'))).toEqual([{ kind: 'morning', periodKey: '2026-12-09', from: '2026-12-08', to: '2026-12-08', dueAt: new Date('2026-12-09T01:00:00Z') }]);
    expect(dueDigests(new Date('2026-12-09T11:00:00Z')).map((d) => d.kind)).toEqual(['morning', 'evening']);
  });
  it('thứ Hai 08:00 có thêm bản tuần (7 ngày trước)', () => {
    const d = dueDigests(new Date('2026-12-14T01:30:00Z')); // thứ Hai 14/12
    expect(d.find((x) => x.kind === 'weekly')).toMatchObject({ kind: 'weekly', periodKey: '2026-12-14', from: '2026-12-07', to: '2026-12-13' });
  });
  it('23:30 VN vẫn là ngày VN (không lệch sang UTC)', () => {
    expect(dueDigests(new Date('2026-12-09T16:30:00Z'))[0].periodKey).toBe('2026-12-09');
  });
  it('tạo tay: chiều = hôm nay', () => {
    expect(periodFor('evening', new Date('2026-12-09T05:00:00Z'))).toMatchObject({ from: '2026-12-09', to: '2026-12-09' });
  });
});

describe('buildDigest', () => {
  const period = { kind: 'morning' as const, periodKey: '2026-12-09', from: '2026-12-08', to: '2026-12-08' };
  it('dùng đúng số của Tổng quan quản trị, không thêm số khác', () => {
    const b = buildDigest({ period, cur: ov(), pendingLessons: 0 });
    expect(b.title).toBe('Bản tin sáng 09/12 · hôm qua 08/12');
    expect(b.headline).toBe('Hôm qua: 40 tin khách, 0 khách mới, 2 đơn chốt từ chat. AI tự gửi 60% lượt trả lời.');
    const all = b.sections.flatMap((s) => s.items.map((i) => i.text));
    expect(all).toContain('Không có việc gì cần xử lý gấp');
    expect(all).toContain('Chuyển cho người: 3 lần');
    expect(all.some((t) => t.startsWith('AI suýt nói sai nhưng đã bị chặn'))).toBe(true);
    expect(all).toContain('Lý do bỏ nháp nhiều nhất: Sai thông tin (1 lần)');
  });
  it('bài học chờ duyệt và cảnh báo kênh lên mục Cần để ý', () => {
    const b = buildDigest({
      period,
      cur: ov({ channels: [{ id: 'm', type: 'messenger', displayName: 'TAKI Academy', status: 'disconnected' }] }),
      pendingLessons: 4,
    });
    const att = b.sections[0].items;
    expect(att[0]).toMatchObject({ text: 'Kênh TAKI Academy mất kết nối', tone: 'danger' });
    expect(att.at(-1)).toMatchObject({ text: '4 đề xuất bài học cho AI chờ duyệt' });
  });
  it('bản tin tuần so với tuần trước', () => {
    const prev = ov({ msgs: [{ accountId: 'm', channelType: 'messenger', inbound: 50, outbound: 50, failed: 0 }], orders: 2 });
    const b = buildDigest({ period: { ...period, kind: 'weekly', from: '2026-12-01', to: '2026-12-07' }, cur: ov(), prev, pendingLessons: 0 });
    const all = b.sections.flatMap((s) => s.items.map((i) => i.text));
    expect(all).toContain('Tin khách gửi tới: 40 (↓ 10 so với tuần trước)');
    expect(all).toContain('Đơn chốt từ chat: 2 (bằng tuần trước)');
  });
  it('không có tin nào → nói thẳng, không bịa', () => {
    const b = buildDigest({ period, cur: ov({ msgs: [], runs: [], feedback: { ...feedback, counts: { ...feedback.counts, reviewed: 0 } } as any, guardHits: [], orders: 0 }), pendingLessons: 0 });
    expect(b.headline).toBe('Hôm qua chưa có khách nhắn tin.');
  });
});

describe('generateDigest', () => {
  it('bản có sẵn tạo trước giờ hẹn (bấm tay lúc 11 giờ) → lịch 18 giờ không coi là xong', async () => {
    const due = dueDigests(new Date('2026-12-09T11:00:00Z')).find((d) => d.kind === 'evening')!;
    expect(due.dueAt).toEqual(new Date('2026-12-09T11:00:00Z'));
    const early = { id: 'd1', createdAt: new Date('2026-12-09T04:00:00Z') };
    const db = {
      aiDigest: { findUnique: vi.fn().mockResolvedValue(early), create: vi.fn(), update: vi.fn() },
      // Có aiLesson để generateDigest đi tới Promise.all; nếu thiếu, nó hỏng trước khi Promise.all nhận lời gọi
      // getAdminOverview → lời gọi đó hỏng mà không ai bắt (unhandled rejection) và vitest trả mã lỗi 1.
      aiLesson: { count: vi.fn().mockResolvedValue(0) },
    } as any;
    // getAdminOverview cần CSDL thật → chỉ kiểm: không trả bản cũ ngay mà đi làm lại (gọi tới bước đếm số và hỏng ở db giả).
    await expect(generateDigest('o1', due, { db })).rejects.toThrow();
    expect(db.aiLesson.count).toHaveBeenCalled();
    expect(db.aiDigest.create).not.toHaveBeenCalled();
  });

  it('đã có bản của (tổ chức, loại, ngày) → trả lại, không tạo thêm', async () => {
    const found = { id: 'd1', createdAt: new Date('2026-12-09T01:05:00Z') };
    const db = { aiDigest: { findUnique: vi.fn().mockResolvedValue(found), create: vi.fn() } } as any;
    const r = await generateDigest('o1', { kind: 'morning', periodKey: '2026-12-09', from: '2026-12-08', to: '2026-12-08', dueAt: new Date('2026-12-09T01:00:00Z') }, { db });
    expect(r).toEqual({ digest: found, created: false });
    expect(db.aiDigest.create).not.toHaveBeenCalled();
  });
});
