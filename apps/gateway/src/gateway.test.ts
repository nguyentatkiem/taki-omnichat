import { describe, expect, it, vi } from 'vitest';
import { ChannelSendError, type ChannelAdapter, type NormalizedMessage } from '@opc/channel-sdk';
import { ContractViolation, processInbound } from './inbound.ts';
import { Ledger, ledgerMember, vnDay, type LedgerRedis } from './ledger.ts';
import { buildServer } from './server.ts';

function fakeRedis(): LedgerRedis {
  const sets = new Map<string, Set<string>>();
  return {
    async sadd(key, ...members) {
      const s = sets.get(key) ?? new Set<string>();
      sets.set(key, s);
      let n = 0;
      for (const m of members) if (!s.has(m)) { s.add(m); n++; }
      return n;
    },
    async expire() { return 1; },
    async smembers(key) { return [...(sets.get(key) ?? [])]; },
  };
}

const msg: NormalizedMessage = {
  id: 'm-1', orgId: 'org-1', channelType: 'zalo_personal', channelAccountId: 'ca-1',
  externalThreadId: 't-1', externalMessageId: '7398', direction: 'inbound', origin: 'contact',
  sender: { externalId: 'u-1' }, threadType: 'direct', contentType: 'text', text: 'Chào shop',
  attachments: [], sentAt: '2026-12-06T17:30:00.000Z', historical: false,
  crm: { conversationId: 'c-1', messageId: 'm-1' }, raw: {},
};

describe('ledger', () => {
  it('ngày theo giờ Việt Nam (17:30 UTC = 00:30 hôm sau)', () => {
    expect(vnDay('2026-12-06T17:30:00.000Z')).toBe('2026-12-07');
  });
  it('ghi theo id dòng CRM, lần 2 là trùng', async () => {
    const l = new Ledger(fakeRedis());
    expect(await l.record(msg)).toBe(true);
    expect(await l.record(msg)).toBe(false);
    expect(await l.read('2026-12-07')).toEqual({ 'ca-1': ['m-1'] });
    expect(ledgerMember({ ...msg, crm: undefined })).toBe('ext:7398');
  });
});

describe('processInbound', () => {
  it('tin sai hợp đồng → ContractViolation (không thử lại)', async () => {
    await expect(processInbound({ ...msg, channelType: 'sms' }, { ledger: new Ledger(fakeRedis()) })).rejects.toBeInstanceOf(ContractViolation);
  });

  it('chuyển tin khách cho AI đúng 1 lần, không chuyển tin lịch sử / tin gửi ra', async () => {
    const forward = vi.fn(async () => {});
    const deps = { ledger: new Ledger(fakeRedis()), forwardToAgent: forward };
    expect(await processInbound(msg, deps)).toEqual({ duplicate: false, forwarded: true });
    expect(await processInbound(msg, deps)).toEqual({ duplicate: true, forwarded: false });
    await processInbound({ ...msg, id: 'm-2', externalMessageId: '2', crm: { conversationId: 'c-1', messageId: 'm-2' }, historical: true }, deps);
    await processInbound({ ...msg, id: 'm-3', externalMessageId: '3', crm: { conversationId: 'c-1', messageId: 'm-3' }, direction: 'outbound', origin: 'human' }, deps);
    expect(forward).toHaveBeenCalledTimes(1);
  });

  it('không cấu hình AI → chỉ ghi sổ', async () => {
    expect(await processInbound(msg, { ledger: new Ledger(fakeRedis()) })).toEqual({ duplicate: false, forwarded: false });
  });
});

describe('HTTP', () => {
  const adapter: ChannelAdapter = {
    type: 'zalo_personal',
    capabilities: { groups: true, reactions: true, stickers: true, edit: false, recall: true, readReceipt: true, typing: true },
    start: async () => {}, stop: async () => {},
    send: vi.fn(async () => ({ externalMessageId: '7398', sentAt: '2026-12-07T03:00:00.000Z' })),
    health: async () => 'ok',
  };
  const ledger = new Ledger(fakeRedis());
  const app = buildServer({ adapters: new Map([['zalo_personal', adapter]]), ledger, internalToken: 'tok', busStatus: () => 'ready' });
  const H = { 'x-opc-internal-token': 'tok' };
  const body = { channelType: 'zalo_personal', channelAccountId: 'ca-1', externalThreadId: 't-1', text: 'Chào chị', idempotencyKey: 'idem-0001', origin: 'human' };

  it('/health', async () => {
    const r = await app.inject({ method: 'GET', url: '/health' });
    expect(r.json()).toEqual({ ok: true, bus: 'ready', adapters: { zalo_personal: 'ok' } });
  });

  it('/send cần token', async () => {
    expect((await app.inject({ method: 'POST', url: '/send', payload: body })).statusCode).toBe(401);
  });

  it('/send chuyển đúng adapter', async () => {
    const r = await app.inject({ method: 'POST', url: '/send', payload: body, headers: H });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ externalMessageId: '7398', sentAt: '2026-12-07T03:00:00.000Z' });
  });

  it('/send kênh chưa có adapter → 501, thiếu idempotencyKey → 400', async () => {
    expect((await app.inject({ method: 'POST', url: '/send', payload: { ...body, channelType: 'messenger' }, headers: H })).statusCode).toBe(501);
    expect((await app.inject({ method: 'POST', url: '/send', payload: { ...body, idempotencyKey: undefined }, headers: H })).statusCode).toBe(400);
  });

  it('/send lỗi adapter → mã theo loại lỗi', async () => {
    vi.mocked(adapter.send).mockRejectedValueOnce(new ChannelSendError('Nick Zalo chưa kết nối', 'permanent', 422));
    const r = await app.inject({ method: 'POST', url: '/send', payload: body, headers: H });
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ kind: 'permanent' });
  });

  it('/ledger/:day', async () => {
    await ledger.record(msg);
    const r = await app.inject({ method: 'GET', url: '/ledger/2026-12-07?ids=1', headers: H });
    expect(r.json()).toEqual({ day: '2026-12-07', total: 1, byAccount: { 'ca-1': 1 }, ids: { 'ca-1': ['m-1'] } });
  });
});
