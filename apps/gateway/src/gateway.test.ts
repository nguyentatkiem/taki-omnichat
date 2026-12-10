import { describe, expect, it, vi } from 'vitest';
import { ChannelSendError, type ChannelAdapter, type NormalizedMessage } from '@opc/channel-sdk';
import { ContractViolation, processInbound } from './inbound.ts';
import { Ledger, ledgerMember, vnDay, type LedgerRedis } from './ledger.ts';
import { buildServer, parseWebInboxInput, parseWebInboxPatch } from './server.ts';
import { mockMetaConnect } from './meta-connect.ts';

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

  it('GĐ3: AI tự gửi Zalo cá nhân → 403, không tới adapter (agentRunId có hay không đều vậy)', async () => {
    vi.mocked(adapter.send).mockClear();
    for (const extra of [{}, { agentRunId: 'run-1' }]) {
      const r = await app.inject({ method: 'POST', url: '/send', payload: { ...body, origin: 'ai', idempotencyKey: 'idem-ai-0001', ...extra }, headers: H });
      expect(r.statusCode).toBe(403);
      expect(r.json()).toMatchObject({ kind: 'permanent' });
    }
    expect(adapter.send).not.toHaveBeenCalled();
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

describe('HTTP /send — chống gửi trùng kênh ngoài Zalo (GĐ 2)', () => {
  function memIdem() {
    const m = new Map<string, unknown>();
    return {
      m,
      claim: vi.fn(async (k: string) => (m.has(k) ? false : (m.set(k, 'pending'), true))),
      get: vi.fn(async (k: string) => (m.get(k) ?? null) as never),
      done: vi.fn(async (k: string, r: unknown) => { m.set(k, r); }),
      release: vi.fn(async (k: string) => { m.delete(k); }),
    };
  }
  function setup() {
    const send = vi.fn(async () => ({ externalMessageId: '9001', sentAt: '2026-12-07T03:00:00.000Z' }));
    const mk = (type: ChannelAdapter['type']): ChannelAdapter => ({
      type, capabilities: { groups: false, reactions: false, stickers: false, edit: false, recall: false, readReceipt: false, typing: false },
      start: async () => {}, stop: async () => {}, send, health: async () => 'ok',
    });
    const idem = memIdem();
    const app = buildServer({
      adapters: new Map([['webchat', mk('webchat')], ['zalo_personal', mk('zalo_personal')]]),
      ledger: new Ledger(fakeRedis()), internalToken: 'tok', busStatus: () => 'ready', sendIdempotency: idem,
    });
    return { app, send, idem };
  }
  const H = { 'x-opc-internal-token': 'tok' };
  const body = { channelType: 'webchat', channelAccountId: 'chatwoot:1:inbox:3', externalThreadId: '3:11', text: 'Chào chị', idempotencyKey: 'msg-0001-abcd', origin: 'human' };

  it('gửi 2 lần cùng khoá → kênh chỉ nhận 1 lần, lần 2 trả lại kết quả cũ', async () => {
    const { app, send } = setup();
    const a = await app.inject({ method: 'POST', url: '/send', payload: body, headers: H });
    const b = await app.inject({ method: 'POST', url: '/send', payload: body, headers: H });
    expect(send).toHaveBeenCalledTimes(1);
    expect(a.json()).toEqual({ externalMessageId: '9001', sentAt: '2026-12-07T03:00:00.000Z' });
    expect(b.json()).toMatchObject({ externalMessageId: '9001', duplicate: true });
  });

  it('đang gửi dở (chưa rõ) → lần 2 bị chặn 409, không gửi đôi', async () => {
    const { app, send, idem } = setup();
    idem.m.set('webchat:msg-0001-abcd', 'pending');
    const r = await app.inject({ method: 'POST', url: '/send', payload: body, headers: H });
    expect(r.statusCode).toBe(409);
    expect(send).not.toHaveBeenCalled();
  });

  it('lỗi chắc chắn chưa gửi → nhả khoá (gửi lại được); lỗi không rõ → giữ khoá', async () => {
    const { app, send, idem } = setup();
    send.mockRejectedValueOnce(new ChannelSendError('mạng', 'retryable'));
    expect((await app.inject({ method: 'POST', url: '/send', payload: body, headers: H })).statusCode).toBe(503);
    expect(idem.m.has('webchat:msg-0001-abcd')).toBe(false);
    send.mockRejectedValueOnce(new ChannelSendError('có thể đã gửi', 'ambiguous'));
    expect((await app.inject({ method: 'POST', url: '/send', payload: body, headers: H })).statusCode).toBe(409);
    expect(idem.m.get('webchat:msg-0001-abcd')).toBe('pending');
  });

  it('Zalo giữ nguyên hành vi GĐ 1 (chống trùng ở CRM, không dùng sổ của Gateway)', async () => {
    const { app, idem } = setup();
    await app.inject({ method: 'POST', url: '/send', payload: { ...body, channelType: 'zalo_personal' }, headers: H });
    expect(idem.claim).not.toHaveBeenCalled();
  });
});

describe('HTTP POST /chatwoot/inboxes/web — Lô gộp: OmniChat tự tạo Chat website', () => {
  const base = { adapters: new Map(), ledger: new Ledger(fakeRedis()), internalToken: 'tok', busStatus: () => 'ready' };
  const H = { 'x-opc-internal-token': 'tok' };
  const inbox = { inboxId: 5, externalAccountId: 'chatwoot:1:inbox:5', channelType: 'webchat' as const, chatwootChannel: 'Channel::WebWidget', name: 'Web', reauthorizationRequired: false };
  it('sai token → 401; chưa bật → 503; thân sai → 400 kèm lý do; đúng → gọi tạo với dữ liệu đã làm sạch', async () => {
    const create = vi.fn(async () => ({ accountId: '1', inbox }));
    const app = buildServer({ ...base, createWebInbox: create });
    expect((await app.inject({ method: 'POST', url: '/chatwoot/inboxes/web', payload: {} })).statusCode).toBe(401);
    expect((await buildServer(base).inject({ method: 'POST', url: '/chatwoot/inboxes/web', headers: H, payload: {} })).statusCode).toBe(503);
    const bad = await app.inject({ method: 'POST', url: '/chatwoot/inboxes/web', headers: H, payload: { name: 'Web', websiteUrl: 'javascript:alert(1)' } });
    expect(bad.statusCode).toBe(400);
    expect(create).not.toHaveBeenCalled();
    const ok = await app.inject({ method: 'POST', url: '/chatwoot/inboxes/web', headers: H, payload: { name: '  Web  ', websiteUrl: 'https://taki.vn/khoa-hoc?x=1' } });
    expect(ok.json()).toEqual({ accountId: '1', inbox });
    expect(create).toHaveBeenCalledWith({ name: 'Web', websiteUrl: 'https://taki.vn', widgetColor: '#F97316', welcomeTitle: '', welcomeTagline: '' });
  });
  it('kiểm thân: tên ngắn, màu sai', () => {
    expect(parseWebInboxInput({ name: 'A', websiteUrl: 'https://a.vn' })).toBe('Tên hộp thư cần ít nhất 2 ký tự');
    expect(parseWebInboxInput({ name: 'AB', websiteUrl: 'https://a.vn', widgetColor: 'red' })).toBe('Màu dạng #RRGGBB');
    expect(parseWebInboxInput({ name: 'AB', websiteUrl: 'a.vn' })).toBe('Địa chỉ website không hợp lệ');
  });
});

describe('HTTP /chatwoot/inboxes — trang Kênh ZL CRM (GĐ 2 bước 10)', () => {
  const base = { adapters: new Map(), ledger: new Ledger(fakeRedis()), internalToken: 'tok', busStatus: () => 'ready' };
  const H = { 'x-opc-internal-token': 'tok' };
  it('sai token → 401; Chatwoot chưa bật → 503', async () => {
    const off = buildServer(base);
    expect((await off.inject({ method: 'GET', url: '/chatwoot/inboxes' })).statusCode).toBe(401);
    expect((await off.inject({ method: 'GET', url: '/chatwoot/inboxes', headers: H })).statusCode).toBe(503);
  });
  it('trả danh sách; Chatwoot lỗi → 502 kèm lý do', async () => {
    const inboxes = [{ inboxId: 3, externalAccountId: 'chatwoot:1:inbox:3', channelType: 'webchat' as const, chatwootChannel: 'Channel::WebWidget', name: 'taki.vn', reauthorizationRequired: false }];
    const ok = buildServer({ ...base, chatwootInboxes: async () => ({ accountId: '1', inboxes }) });
    expect((await ok.inject({ method: 'GET', url: '/chatwoot/inboxes', headers: H })).json()).toEqual({ accountId: '1', inboxes });
    const bad = buildServer({ ...base, chatwootInboxes: async () => { throw new ChannelSendError('Unauthorized', 'permanent', 401); } });
    const r = await bad.inject({ method: 'GET', url: '/chatwoot/inboxes', headers: H });
    expect(r.statusCode).toBe(502);
    expect(r.json().error).toContain('mã 401');
  });
});

describe('Gộp 3: sửa khung chat, gỡ hộp thư', () => {
  const base = { adapters: new Map(), ledger: new Ledger(fakeRedis()), internalToken: 'tok', busStatus: () => 'ready' };
  const H = { 'x-opc-internal-token': 'tok' };
  const good = { name: 'Web', websiteUrl: 'https://taki.vn', replyTime: 'in_a_day', workingHours: { enabled: true, days: [1, 2, 2, 9], open: '08:00', close: '21:00', outOfOfficeMessage: ' Ngoài giờ ' } };
  it('parseWebInboxPatch: lọc ngày, kiểm giờ, mặc định hợp lý', () => {
    expect(parseWebInboxPatch(good)).toMatchObject({ replyTime: 'in_a_day', workingHours: { enabled: true, days: [1, 2], open: '08:00', close: '21:00', outOfOfficeMessage: 'Ngoài giờ' } });
    expect(parseWebInboxPatch({ name: 'Web', websiteUrl: 'https://a.vn' })).toMatchObject({ replyTime: 'in_a_few_minutes', workingHours: { enabled: false, days: [] } });
    expect(parseWebInboxPatch({ ...good, replyTime: 'now' })).toBe('Thời gian trả lời không hợp lệ');
    expect(parseWebInboxPatch({ ...good, workingHours: { ...good.workingHours, open: '25:00' } })).toBe('Giờ dạng HH:MM');
    expect(parseWebInboxPatch({ ...good, workingHours: { ...good.workingHours, open: '22:00' } })).toBe('Giờ đóng phải sau giờ mở');
    expect(parseWebInboxPatch({ ...good, workingHours: { ...good.workingHours, days: [] } })).toBe('Bật giờ làm việc thì chọn ít nhất một ngày');
  });
  it('PATCH /chatwoot/inboxes/:id/web: token, mã sai, thân sai, đúng', async () => {
    const inbox = { inboxId: 3, externalAccountId: 'chatwoot:1:inbox:3', channelType: 'webchat' as const, chatwootChannel: 'Channel::WebWidget', name: 'Web', reauthorizationRequired: false };
    const upd = vi.fn(async () => ({ accountId: '1', inbox }));
    const app = buildServer({ ...base, updateWebInbox: upd });
    expect((await app.inject({ method: 'PATCH', url: '/chatwoot/inboxes/3/web', payload: good })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PATCH', url: '/chatwoot/inboxes/abc/web', headers: H, payload: good })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/chatwoot/inboxes/3/web', headers: H, payload: { name: 'W' } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'PATCH', url: '/chatwoot/inboxes/3/web', headers: H, payload: good });
    expect(ok.statusCode).toBe(200);
    expect(upd).toHaveBeenCalledWith(3, expect.objectContaining({ replyTime: 'in_a_day' }));
  });
  it('DELETE /chatwoot/inboxes/:id: gỡ thật; hộp thư đã mất (404) coi như xong; hộp thư giả gỡ trong bộ nhớ', async () => {
    const del = vi.fn(async () => {});
    const app = buildServer({ ...base, deleteInbox: del });
    expect((await app.inject({ method: 'DELETE', url: '/chatwoot/inboxes/4', headers: H })).json()).toEqual({ ok: true });
    expect(del).toHaveBeenCalledWith(4);
    const gone = buildServer({ ...base, deleteInbox: async () => { throw new ChannelSendError('Not found', 'permanent', 404); } });
    expect((await gone.inject({ method: 'DELETE', url: '/chatwoot/inboxes/4', headers: H })).json()).toEqual({ ok: true });
    const meta = mockMetaConnect('1');
    const p = await meta.listPages('o', 'mock-facebook-token');
    await meta.connectPage('o', p.selectionId, p.pages[0]!.id);
    const del2 = vi.fn(async () => {});
    const m = buildServer({ ...base, deleteInbox: del2, meta });
    expect((await m.inject({ method: 'DELETE', url: '/chatwoot/inboxes/9001', headers: H })).json()).toEqual({ ok: true });
    expect(del2).not.toHaveBeenCalled();
    expect(meta.extraInboxes()).toHaveLength(0);
  });
});
