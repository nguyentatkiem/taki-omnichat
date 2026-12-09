import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));

const { diffIds, vnDayOf, vnDayRange, reconcileDay, RELAYS } = await import('../../src/modules/channels/reconcile-cli.js');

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

describe('reconcileDay — GĐ2: đối soát mọi kênh', () => {
  const accountType = { 'ca-z': 'zalo_personal', 'ca-web': 'webchat', 'ca-fb': 'messenger' };
  const ledger = { 'ca-z': ['z1', 'z2'], 'ca-web': ['w1', 'ext:cw-99'], 'ca-fb': ['f1'] };
  const omni = (ch: string) => ch !== 'zalo_personal';
  const zalo = (ch: string) => ch === 'zalo_personal';

  it('kênh mới: chia theo kênh, bỏ id ext:, chỉ báo tin DB không có trong sổ', () => {
    const rows = [
      { id: 'w1', channelType: 'webchat' }, { id: 'w2', channelType: 'webchat' },
      { id: 'f1', channelType: 'messenger' },
    ];
    expect(reconcileDay(rows, ledger, accountType, omni)).toEqual([
      { channel: 'messenger', db: 1, gateway: 1, missing: [] },
      { channel: 'webchat', db: 2, gateway: 1, missing: ['w2'] },
    ]);
  });

  it('Zalo: hội thoại cũ chưa có channel_type tính là Zalo; không lẫn số kênh mới', () => {
    const rows = [{ id: 'z1', channelType: null }, { id: 'z2', channelType: 'zalo_personal' }];
    expect(reconcileDay(rows, ledger, accountType, zalo)).toEqual([{ channel: 'zalo_personal', db: 2, gateway: 2, missing: [] }]);
  });

  it('ngày không có tin của relay → rỗng; sổ có tài khoản lạ (đã xoá) vẫn khớp được id', () => {
    expect(reconcileDay([], { 'ca-z': ['z1'] }, accountType, omni)).toEqual([]);
    expect(reconcileDay([{ id: 'x1', channelType: 'instagram' }], { 'ca-old': ['x1'] }, accountType, omni))
      .toEqual([{ channel: 'instagram', db: 1, gateway: 0, missing: [] }]);
  });

  it('hai relay đối soát theo hai con trỏ riêng', () => {
    expect(RELAYS.zalo.cursorId).toBe('zalo');
    expect(RELAYS.omni.cursorId).toBe('omni');
  });
});
