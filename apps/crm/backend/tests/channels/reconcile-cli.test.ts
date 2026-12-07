import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));

const { diffIds, vnDayOf, vnDayRange } = await import('../../src/modules/channels/reconcile-cli.js');

describe('reconcile-cli helpers', () => {
  it('ngày VN: 00:00 VN = 17:00 UTC hôm trước', () => {
    const [from, to] = vnDayRange('2026-12-07');
    expect(from.toISOString()).toBe('2026-12-06T17:00:00.000Z');
    expect(to.toISOString()).toBe('2026-12-07T17:00:00.000Z');
  });

  it('vnDayOf đổi giờ UTC sang ngày VN', () => {
    expect(vnDayOf(new Date('2026-12-06T16:59:59.999Z'))).toBe('2026-12-06');
    expect(vnDayOf(new Date('2026-12-06T17:00:00.000Z'))).toBe('2026-12-07');
  });

  it('diffIds: thiếu = có trong DB mà không có trong sổ; thừa = ngược lại', () => {
    expect(diffIds(['a', 'b', 'c'], ['b', 'c', 'd'])).toEqual({ missing: ['a'], extra: ['d'] });
    expect(diffIds([], [])).toEqual({ missing: [], extra: [] });
  });
});
