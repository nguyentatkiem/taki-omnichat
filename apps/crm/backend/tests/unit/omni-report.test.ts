import { describe, expect, it, vi } from 'vitest';
import type { ConvDayRow } from '../../src/modules/dashboard/omni-report.js';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
const { buildOmniReport, median, resolveRange, vnDay, vnStart } = await import('../../src/modules/dashboard/omni-report.js');

const NOW = new Date('2026-12-08T18:30:00.000Z'); // 01:30 ngày 09/12 giờ VN

describe('omni-report: ngày giờ VN', () => {
  it('vnDay / vnStart theo giờ Việt Nam', () => {
    expect(vnDay(NOW)).toBe('2026-12-09');
    expect(vnStart('2026-12-09').toISOString()).toBe('2026-12-08T17:00:00.000Z');
  });

  it('resolveRange: mặc định 7 ngày tới hôm nay (giờ VN); kiểm định dạng, thứ tự, tối đa 31 ngày', () => {
    expect(resolveRange({}, NOW)).toMatchObject({ from: '2026-12-03', to: '2026-12-09' });
    expect(resolveRange({}, NOW).days).toHaveLength(7);
    expect(resolveRange({ from: '2026-11-30', to: '2026-12-01' }, NOW).days).toEqual(['2026-11-30', '2026-12-01']);
    expect(() => resolveRange({ from: '2026-12-09', to: '2026-12-01' }, NOW)).toThrow('trước');
    expect(() => resolveRange({ from: '09/12/2026' }, NOW)).toThrow('YYYY-MM-DD');
    expect(() => resolveRange({ from: '2026-10-01', to: '2026-12-09' }, NOW)).toThrow('31');
  });

  it('median: lẻ, chẵn, rỗng', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 10])).toBe(3);
    expect(median([])).toBeNull();
  });
});

describe('buildOmniReport', () => {
  const range = { from: '2026-12-08', to: '2026-12-09', days: ['2026-12-08', '2026-12-09'] };
  const row = (over: Partial<ConvDayRow>): ConvDayRow => ({ day: '2026-12-09', channel: 'messenger', aiSent: false, handoff: false, firstResponseSec: null, firstResponder: null, ...over });
  const rows: ConvDayRow[] = [
    row({ day: '2026-12-08', channel: 'zalo_personal', firstResponseSec: 120, firstResponder: 'u1' }),
    row({ day: '2026-12-08', aiSent: true, firstResponseSec: 10, firstResponder: 'ai' }),
    row({ aiSent: true, firstResponseSec: 8, firstResponder: 'ai' }),
    row({ aiSent: true, handoff: true, firstResponseSec: 9, firstResponder: 'ai' }), // AI trả lời nhưng rồi chuyển người → không tính AI xử lý
    row({ channel: 'zalo_personal', handoff: true, firstResponseSec: 60, firstResponder: 'u1' }),
  ];
  const r = buildOmniReport({
    range, today: '2026-12-09', rows, orders: 2,
    staff: [
      { userId: 'u1', name: 'Mai', handled: 2, fromAi: 1, orders: 2 },
      { userId: 'u2', name: 'Không làm gì', handled: 0, fromAi: 0, orders: 0 },
    ],
    reasons: [{ reason: 'complaint', count: 1 }, { reason: 'la_hoac', count: 2 }, { reason: 'budget', count: 0 }],
  });

  it('KPI: hội thoại hôm nay, tỉ lệ AI tự xử lý (không tính ca có chuyển người), trung vị phản hồi đầu', () => {
    expect(r.kpi).toEqual({ conversationsToday: 3, conversations: 5, aiRate: 40, firstResponseSec: 10, ordersFromChat: 2 });
  });

  it('theo ngày: đủ mọi ngày, đếm theo kênh, tỉ lệ AI mỗi ngày; kênh nhiều nhất đứng trước', () => {
    expect(r.channels.map((c) => c.type)).toEqual(['messenger', 'zalo_personal']);
    expect(r.channels[1].label).toBe('Zalo cá nhân');
    expect(r.byDay).toEqual([
      { day: '2026-12-08', total: 2, byChannel: { messenger: 1, zalo_personal: 1 }, aiHandled: 1, aiRate: 50 },
      { day: '2026-12-09', total: 3, byChannel: { messenger: 2, zalo_personal: 1 }, aiHandled: 1, aiRate: 33 },
    ]);
    expect(r.aiTrend).toEqual({ from: 50, to: 33, days: 2 });
  });

  it('nhân viên: bỏ người không có số; phản hồi đầu chỉ tính ca họ trả lời đầu', () => {
    expect(r.staff).toEqual([{ userId: 'u1', name: 'Mai', handled: 2, fromAi: 1, orders: 2, firstResponseSec: 90 }]);
  });

  it('lý do chuyển người: nhãn tiếng Việt, lý do lạ giữ mã, bỏ số 0, nhiều nhất trước', () => {
    expect(r.handoffReasons).toEqual([
      { reason: 'la_hoac', label: 'la_hoac', count: 2 },
      { reason: 'complaint', label: 'Khiếu nại', count: 1 },
    ]);
    expect(r.handoffTotal).toBe(3);
  });

  it('không có dữ liệu: tỉ lệ null (không phải 0%), không có xu hướng', () => {
    const e = buildOmniReport({ range, today: '2026-12-09', rows: [], orders: 0, staff: [], reasons: [] });
    expect(e.kpi).toEqual({ conversationsToday: 0, conversations: 0, aiRate: null, firstResponseSec: null, ordersFromChat: 0 });
    expect(e.byDay.every((d) => d.aiRate === null && d.total === 0)).toBe(true);
    expect(e.aiTrend).toBeNull();
  });
});
