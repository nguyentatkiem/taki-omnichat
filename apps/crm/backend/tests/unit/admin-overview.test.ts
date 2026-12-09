import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
const { buildAdminOverview, describeBrainLog } = await import('../../src/modules/dashboard/admin-overview.js');
type Raw = Parameters<typeof buildAdminOverview>[0];

const emptyFeedback = {
  range: { from: '2026-12-08', to: '2026-12-09' },
  counts: { verbatim: 0, edited: 0, rewritten: 0, dismissed: 0, flagged: 0, reviewed: 0, autoSent: 0, waiting: 0 },
  rates: { verbatimPct: null, editedPct: null, dismissedPct: null },
  avgEditPct: null,
  dismissReasons: [{ reason: 'wrong_info', label: 'Sai thông tin', count: 0 }],
  examples: [],
};

function raw(o: Partial<Raw> = {}): Raw {
  return {
    range: { from: '2026-12-08', to: '2026-12-09', days: ['2026-12-08', '2026-12-09'] },
    today: '2026-12-09',
    now: new Date('2026-12-09T03:00:00Z'),
    channels: [], msgs: [], runs: [], guardHits: [], openHandoffs: [], handoffsInRange: 0,
    users: [], staffHandled: [], newContacts: [], orders: 0,
    settings: { enabled: true, shadowMode: false, dailyBudgetUsd: 5 },
    todayUsd: 0, feedback: emptyFeedback as any, feedbackByDay: [], brainLog: [], knowledgeChanges: [],
    ...o,
  };
}

describe('buildAdminOverview', () => {
  it('không có gì gấp → một dòng "ok"', () => {
    const r = buildAdminOverview(raw());
    expect(r.alerts).toEqual([{ level: 'ok', text: 'Không có việc gì cần xử lý gấp' }]);
  });

  it('kênh: gộp tin theo tài khoản, bỏ kênh đã lưu trữ, cảnh báo mất kết nối và gửi lỗi', () => {
    const r = buildAdminOverview(raw({
      channels: [
        { id: 'a', type: 'zalo_personal', displayName: 'Lan', status: 'disconnected' },
        { id: 'b', type: 'messenger', displayName: null, status: 'active' },
        { id: 'c', type: 'shopee', displayName: 'Cũ', status: 'archived' },
      ],
      msgs: [
        { accountId: 'b', channelType: 'messenger', inbound: 5, outbound: 4, failed: 2 },
        { accountId: 'b', channelType: 'messenger', inbound: 1, outbound: 0, failed: 0 },
        { accountId: 'a', channelType: 'zalo_personal', inbound: 3, outbound: 3, failed: 0 },
      ],
    }));
    expect(r.channels.map((c) => [c.id, c.inbound, c.failed])).toEqual([['b', 6, 2], ['a', 3, 0]]);
    expect(r.channels[0].name).toBe('Messenger');
    expect(r.alerts[0]).toMatchObject({ level: 'danger', text: 'Kênh Lan mất kết nối' });
    expect(r.alerts.some((a) => a.text === '2 tin gửi lỗi trên Messenger')).toBe(true);
  });

  it('AI: chỉ lượt trả lời khách vào tỉ lệ; chốt chặn chỉ đếm luật nội dung', () => {
    const r = buildAdminOverview(raw({
      runs: [
        { day: '2026-12-09', kind: 'reply', status: 'sent', n: 3, usd: 0.03 },
        { day: '2026-12-09', kind: 'reply', status: 'drafted', n: 1, usd: 0.01 },
        { day: '2026-12-09', kind: 'shadow', status: 'sent', n: 10, usd: 0.1 },
        { day: '2026-12-08', kind: 'assistant', status: 'assist', n: 2, usd: 0.02 },
      ],
      guardHits: [{ rule: 'price_mismatch', n: 2 }, { rule: 'delivery', n: 9 }, { rule: 'banned_phrase', n: 1 }],
    }));
    expect(r.ai).toMatchObject({ runs: 4, autoSent: 3, autoSentPct: 75 });
    expect(r.ai.guardHits).toEqual([
      { rule: 'price_mismatch', label: 'Giá không khớp bảng giá', count: 2 },
      { rule: 'banned_phrase', label: 'Cụm từ cấm', count: 1 },
    ]);
    // chi phí tính cả chạy bóng và trợ lý (đều gọi model)
    expect(r.cost.byKind).toEqual({ reply: 0.04, assistant: 0.02, shadow: 0.1 });
    expect(r.cost.totalUsd).toBe(0.16);
    expect(r.cost.byDay).toEqual([
      { day: '2026-12-08', reply: 0, assistant: 0.02, shadow: 0 },
      { day: '2026-12-09', reply: 0.04, assistant: 0, shadow: 0.1 },
    ]);
    expect(r.cost.perReplyUsd).toBe(0.01);
  });

  it('chi phí hôm nay: 80% cảnh báo vàng, 100% cảnh báo đỏ', () => {
    expect(buildAdminOverview(raw({ todayUsd: 4 })).alerts[0]).toMatchObject({ level: 'warning', text: 'Chi phí AI hôm nay đã dùng 80% trần ngày' });
    const r = buildAdminOverview(raw({ todayUsd: 5.5 }));
    expect(r.cost.todayPct).toBe(110);
    expect(r.alerts[0].level).toBe('danger');
    expect(buildAdminOverview(raw({ settings: null, todayUsd: 99 })).cost.todayPct).toBeNull();
  });

  it('đội ngũ: việc mở, quá hạn theo người; người không có việc và không trả lời ai thì ẩn', () => {
    const r = buildAdminOverview(raw({
      users: [{ id: 'u1', name: 'Lan' }, { id: 'u2', name: 'Hùng' }, { id: 'u3', name: 'Rảnh' }],
      openHandoffs: [
        { reason: 'complaint', toUserId: 'u2', accepted: false, overdue: true },
        { reason: 'customer_request', toUserId: 'u1', accepted: true, overdue: false },
        { reason: 'negative_sentiment', toUserId: null, accepted: false, overdue: true },
      ],
      staffHandled: [{ userId: 'u1', n: 7 }],
    }));
    expect(r.team).toMatchObject({ open: 3, unassigned: 1, overdue: 2 });
    expect(r.team.staff.map((s) => s.name)).toEqual(['Hùng', 'Lan']);
    expect(r.customers.angryOpen).toBe(2);
    expect(r.alerts[0]).toMatchObject({ level: 'danger', text: '2 việc chuyển người quá hạn chưa ai nhận' });
  });

  it('vòng học: xu hướng gửi nguyên văn theo ngày, cảnh báo khi bỏ ≥ 30% trên ≥ 10 nháp', () => {
    const fb = { ...emptyFeedback, counts: { ...emptyFeedback.counts, reviewed: 10, dismissed: 4 }, rates: { verbatimPct: 40, editedPct: 20, dismissedPct: 40 },
      dismissReasons: [{ reason: 'wrong_tone', label: 'Sai giọng', count: 3 }, { reason: 'other', label: 'Khác', count: 1 }] };
    const r = buildAdminOverview(raw({
      feedback: fb as any,
      feedbackByDay: [
        { day: '2026-12-08', kind: 'verbatim', n: 1 }, { day: '2026-12-08', kind: 'dismissed', n: 3 },
        { day: '2026-12-09', kind: 'verbatim', n: 3 }, { day: '2026-12-09', kind: 'edited', n: 1 }, { day: '2026-12-09', kind: 'flagged', n: 5 },
      ],
    }));
    expect(r.learning.trend).toEqual([
      { day: '2026-12-08', reviewed: 4, verbatimPct: 25 },
      { day: '2026-12-09', reviewed: 4, verbatimPct: 75 }, // "báo sai" không tính vào mẫu số
    ]);
    expect(r.learning.topDismissReason?.label).toBe('Sai giọng');
    expect(r.alerts.some((a) => a.text === 'Nhân viên bỏ 40% nháp AI, nhiều nhất vì "Sai giọng"')).toBe(true);
  });

  it('AI tắt / chạy bóng → dòng thông tin', () => {
    expect(buildAdminOverview(raw({ settings: { enabled: false, shadowMode: true, dailyBudgetUsd: 5 } })).alerts.map((a) => a.text)).toContain('Trợ lý AI đang tắt: mọi tin do người trả lời');
    expect(buildAdminOverview(raw({ settings: { enabled: true, shadowMode: true, dailyBudgetUsd: 5 } })).alerts.map((a) => a.text)).toContain('AI đang chạy bóng: chỉ ghi để đo, chưa gửi khách');
  });

  it('nhật ký não: gộp cài đặt + kho tri thức, mới nhất trước, tối đa 15', () => {
    const at = (h: number) => new Date(Date.UTC(2026, 11, 9, h));
    const r = buildAdminOverview(raw({
      brainLog: Array.from({ length: 14 }, (_, i) => ({ at: at(i), action: 'ai_autonomy_update', userName: 'Lan', details: { on: ['a'], off: [] } })),
      knowledgeChanges: [{ at: at(20), title: 'Bảng giá', kind: 'price_list', status: 'active', userName: 'Lan' }, { at: at(0), title: 'Cũ', kind: 'faq', status: 'archived', userName: null }],
    }));
    expect(r.brainLog).toHaveLength(15);
    expect(r.brainLog[0]).toMatchObject({ text: 'Kho tri thức: cập nhật "Bảng giá"', kind: 'knowledge' });
  });
});

describe('describeBrainLog', () => {
  it('đổi cài đặt: tên tiếng Việt, bật/tắt, từ → tới; KHÔNG in nội dung giọng thương hiệu', () => {
    expect(describeBrainLog('ai_settings_update', { changed: ['enabled', 'dailyBudgetUsd', 'brandVoice'], enabled: { from: false, to: true }, dailyBudgetUsd: { from: 5, to: 8 }, brandVoiceLength: 120 }))
      .toBe('Đổi cài đặt AI: Bật AI: bật; Trần chi tiêu ngày: 5 → 8; Giọng thương hiệu');
    expect(describeBrainLog('ai_settings_update', {})).toBe('Đổi cài đặt AI');
    expect(describeBrainLog('ai_autonomy_update', { on: ['x', 'y'], off: ['z'] })).toBe('Đổi mức tự chủ: bật 2, tắt 1 ô kênh × loại câu hỏi');
    expect(describeBrainLog('la_lung', null)).toBe('la_lung');
  });
});
