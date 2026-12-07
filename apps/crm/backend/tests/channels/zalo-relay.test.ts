/**
 * zalo-relay.test.ts — relayTick / relaySweep với prisma giả: khoá, con trỏ, thứ tự, lỗi phát, origin.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inboundText, outboundAutomation, crmSentPending } from './__fixtures__/zalo-rows.js';

type Row = Record<string, unknown>;
let rowsToReturn: Row[] = [];
let lockGranted = true;
let cursor: { id: string; lastCreatedAt: Date; lastId: string } | null = null;

const rawSql = (strings: TemplateStringsArray) => strings.join('?');
const tx = {
  $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
    if (rawSql(strings).includes('pg_try_advisory_xact_lock')) return [{ locked: lockGranted }];
    return rowsToReturn;
  }),
  $executeRaw: vi.fn(async () => 1),
  channelRelayCursor: {
    findUnique: vi.fn(async () => cursor),
    create: vi.fn(async ({ data }: { data: { id: string; lastCreatedAt: Date; lastId: string } }) => (cursor = { ...data })),
    update: vi.fn(async ({ data }: { data: { lastCreatedAt: Date; lastId: string } }) => (cursor = { ...cursor!, ...data })),
  },
};
const prismaMock = {
  $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  $queryRaw: vi.fn(async () => rowsToReturn),
  channelRelayCursor: { findUnique: vi.fn(async () => cursor) },
};

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: prismaMock }));
vi.mock('../../src/shared/utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../src/modules/channels/channel-sync.js', () => ({ channelAccountIdForZalo: vi.fn() }));

const { relayTick, relaySweep, SETTLE_MS } = await import('../../src/modules/channels/zalo-relay.js');

const withConv = (r: Row, channelAccountId: string | null = 'ca-1') => ({ ...r, channelAccountId, zaloAccountId: 'zalo-1' });

function makeDeps() {
  return {
    publish: vi.fn(async () => {}),
    lookupOrigins: vi.fn(async () => new Map<string, string>()),
    resolveChannelAccount: vi.fn(async () => 'ca-resolved'),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  rowsToReturn = [];
  lockGranted = true;
  cursor = null;
});

describe('relayTick', () => {
  it('tiến trình khác đang giữ khoá → không làm gì', async () => {
    lockGranted = false;
    const deps = makeDeps();
    expect(await relayTick(deps)).toEqual({ published: 0, scanned: 0, skipped: 'locked' });
    expect(tx.channelRelayCursor.findUnique).not.toHaveBeenCalled();
    expect(deps.publish).not.toHaveBeenCalled();
  });

  it('lần đầu tạo con trỏ ở thời điểm hiện tại (mặc định không dồn lịch sử)', async () => {
    const now = new Date('2026-12-07T03:00:00.000Z');
    await relayTick(makeDeps(), now);
    expect(tx.channelRelayCursor.create).toHaveBeenCalledWith({ data: { id: 'zalo', lastCreatedAt: now, lastId: '' } });
  });

  it('startFrom=all → con trỏ từ đầu', async () => {
    await relayTick(makeDeps(), new Date(), 'all');
    expect(tx.channelRelayCursor.create.mock.calls[0]![0].data.lastCreatedAt.getTime()).toBe(0);
  });

  it('chỉ đọc tin đã lưu quá SETTLE_MS', async () => {
    cursor = { id: 'zalo', lastCreatedAt: new Date('2026-12-07T00:00:00Z'), lastId: '' };
    const now = new Date('2026-12-07T03:00:00.000Z');
    await relayTick(makeDeps(), now);
    const selectCall = tx.$queryRaw.mock.calls.find((c) => !rawSql(c[0]).includes('pg_try_advisory'))!;
    expect(selectCall).toContain(new Date(now.getTime() - SETTLE_MS).toISOString());
  });

  it('phát đúng thứ tự rồi tiến con trỏ tới dòng cuối', async () => {
    cursor = { id: 'zalo', lastCreatedAt: new Date('2026-12-07T00:00:00Z'), lastId: '' };
    rowsToReturn = [withConv(inboundText), withConv(outboundAutomation)];
    const deps = makeDeps();
    const r = await relayTick(deps, new Date('2026-12-07T03:00:00Z'));
    expect(r).toEqual({ published: 2, scanned: 2 });
    const batch = deps.publish.mock.calls[0]![0] as Array<{ id: string }>;
    expect(batch.map((m) => m.id)).toEqual([inboundText.id, outboundAutomation.id]);
    expect(tx.channelRelayCursor.update).toHaveBeenCalledWith({
      where: { id: 'zalo' },
      data: { lastCreatedAt: outboundAutomation.createdAt, lastId: outboundAutomation.id, published: { increment: 2 } },
    });
  });

  it('phát lỗi → ném lỗi, con trỏ KHÔNG tiến (transaction huỷ)', async () => {
    cursor = { id: 'zalo', lastCreatedAt: new Date('2026-12-07T00:00:00Z'), lastId: '' };
    rowsToReturn = [withConv(inboundText)];
    const deps = makeDeps();
    deps.publish.mockRejectedValueOnce(new Error('Redis mất kết nối'));
    await expect(relayTick(deps)).rejects.toThrow('Redis mất kết nối');
    expect(tx.channelRelayCursor.update).not.toHaveBeenCalled();
  });

  it('hội thoại chưa gắn kênh → tự tìm ChannelAccount theo nick (cache trong lô)', async () => {
    cursor = { id: 'zalo', lastCreatedAt: new Date(0), lastId: '' };
    rowsToReturn = [withConv(inboundText, null), withConv(outboundAutomation, null)];
    const deps = makeDeps();
    await relayTick(deps);
    expect(deps.resolveChannelAccount).toHaveBeenCalledTimes(1);
    const batch = deps.publish.mock.calls[0]![0] as Array<{ channelAccountId: string }>;
    expect(batch.every((m) => m.channelAccountId === 'ca-resolved')).toBe(true);
  });

  it('không xác định được kênh → bỏ tin đó nhưng con trỏ vẫn tiến', async () => {
    cursor = { id: 'zalo', lastCreatedAt: new Date(0), lastId: '' };
    rowsToReturn = [withConv(inboundText, null)];
    const deps = makeDeps();
    deps.resolveChannelAccount.mockResolvedValueOnce(null as unknown as string);
    const r = await relayTick(deps);
    expect(r).toEqual({ published: 0, scanned: 1 });
    expect(deps.publish).not.toHaveBeenCalled();
    expect(tx.channelRelayCursor.update).toHaveBeenCalled();
  });

  it('origin do Gateway ghi (vd ai) được gắn vào tin và lưu vào cột messages.origin', async () => {
    cursor = { id: 'zalo', lastCreatedAt: new Date(0), lastId: '' };
    const sent = { ...outboundAutomation, sentVia: 'user' };
    rowsToReturn = [withConv(sent), withConv(crmSentPending)];
    const deps = makeDeps();
    deps.lookupOrigins.mockResolvedValueOnce(new Map([[sent.zaloMsgId!, 'ai']]));
    await relayTick(deps);
    expect(deps.lookupOrigins).toHaveBeenCalledWith([sent.zaloMsgId]); // tin chưa có id Zalo không tra
    const batch = deps.publish.mock.calls[0]![0] as Array<{ origin: string }>;
    expect(batch.map((m) => m.origin)).toEqual(['ai', 'human']);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });
});

describe('relaySweep', () => {
  it('chưa có con trỏ → không quét', async () => {
    expect(await relaySweep(makeDeps())).toBe(0);
  });

  it('phát lại tin trong cửa sổ, không đụng con trỏ', async () => {
    cursor = { id: 'zalo', lastCreatedAt: new Date('2026-12-07T03:00:00Z'), lastId: 'x' };
    rowsToReturn = [withConv(inboundText)];
    const deps = makeDeps();
    expect(await relaySweep(deps, new Date('2026-12-07T03:05:00Z'))).toBe(1);
    expect(deps.publish).toHaveBeenCalledTimes(1);
    expect(tx.channelRelayCursor.update).not.toHaveBeenCalled();
  });
});
