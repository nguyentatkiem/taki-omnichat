import { describe, expect, it, vi } from 'vitest';
import { ChatwootClient, toSafeInbox } from '@opc/adapter-chatwoot';
import { Ledger } from './ledger.ts';
import { buildServer } from './server.ts';
import { liveMetaConnect, metaModeFromEnv, mockMetaConnect, MOCK_USER_TOKEN, parseFacebookPages, SelectionStore } from './meta-connect.ts';

const fbPages = {
  data: {
    user_access_token: 'LONG-LIVED-USER',
    page_details: [
      { id: '111111', name: 'Spa Hoa Mai', category: 'Beauty', access_token: 'PAGE-TOKEN-1', exists: false },
      { id: '222222', name: 'TAKI Shop', category: 'Education', access_token: 'PAGE-TOKEN-2', exists: true },
      { id: 'xx', name: 'Rác', access_token: 't' },
      { id: '333333', name: 'Thiếu token' },
    ],
  },
};

describe('Gộp bước 2: kết nối Facebook', () => {
  it('parseFacebookPages: bỏ Trang thiếu id/token, đọc token dài hạn', () => {
    const r = parseFacebookPages(fbPages);
    expect(r.userAccessToken).toBe('LONG-LIVED-USER');
    expect(r.pages.map((p) => p.id)).toEqual(['111111', '222222']);
    expect(parseFacebookPages({ data: { page_details: [] } }).userAccessToken).toBeNull();
    expect(parseFacebookPages(null).pages).toEqual([]);
  });

  it('metaModeFromEnv: mặc định tắt; giả lập bị chặn ở production', () => {
    expect(metaModeFromEnv({})).toBe('off');
    expect(metaModeFromEnv({ META_CONNECT: 'live' })).toBe('live');
    expect(metaModeFromEnv({ META_CONNECT: 'mock' })).toBe('mock');
    expect(metaModeFromEnv({ META_CONNECT: 'mock', NODE_ENV: 'production' })).toBe('off');
  });

  it('SelectionStore: gắn tổ chức, hết hạn sau 10 phút', () => {
    let t = 0;
    const st = new SelectionStore(() => t);
    const id = st.put({ orgId: 'o1', userAccessToken: 'u', pages: [] });
    expect(() => st.take(id, 'o2')).toThrow('hết hạn');
    expect(st.take(id, 'o1').userAccessToken).toBe('u');
    t = 11 * 60_000;
    expect(() => st.take(id, 'o1')).toThrow('hết hạn');
  });

  it('live: trình duyệt không thấy token; nối đúng page token; Trang đã nối → 409; mã chọn dùng một lần', async () => {
    const calls: Array<{ url: string; body: any }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url: String(url), body });
      const out = String(url).endsWith('/callbacks/facebook_pages')
        ? fbPages
        : { id: 12, name: 'Spa Hoa Mai', channel_type: 'Channel::FacebookPage', page_id: '111111' };
      return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const client = new ChatwootClient({ baseUrl: 'http://cw.test', accountId: 1, apiToken: 'tok', fetch: fetchMock as typeof fetch });
    const meta = liveMetaConnect(client, toSafeInbox);
    const list = await meta.listPages('o1', 'SHORT-USER');
    expect(calls[0]!.body).toEqual({ omniauth_token: 'SHORT-USER' });
    expect(JSON.stringify(list)).not.toMatch(/TOKEN|LONG-LIVED/);
    await expect(meta.connectPage('o1', list.selectionId, '222222')).rejects.toMatchObject({ status: 409 });
    const inbox = await meta.connectPage('o1', list.selectionId, '111111');
    expect(calls.at(-1)!.url).toBe('http://cw.test/api/v1/accounts/1/callbacks/register_facebook_page');
    expect(calls.at(-1)!.body).toEqual({ user_access_token: 'LONG-LIVED-USER', page_access_token: 'PAGE-TOKEN-1', page_id: '111111', inbox_name: 'Spa Hoa Mai' });
    expect(inbox).toMatchObject({ inboxId: 12, channelType: 'messenger', externalAccountId: 'chatwoot:1:inbox:12', pageId: '111111' });
    await expect(meta.connectPage('o1', list.selectionId, '111111')).rejects.toMatchObject({ status: 410 });
  });

  it('mock: chỉ nhận token giả; Trang đã nối hiện "exists" và nằm trong danh sách hộp thư', async () => {
    const meta = mockMetaConnect('1');
    await expect(meta.listPages('o1', 'real-token')).rejects.toMatchObject({ status: 400 });
    const a = await meta.listPages('o1', MOCK_USER_TOKEN);
    const inbox = await meta.connectPage('o1', a.selectionId, a.pages[0]!.id);
    expect(inbox).toMatchObject({ inboxId: 9001, channelType: 'messenger', externalAccountId: 'chatwoot:1:inbox:9001' });
    expect(meta.extraInboxes()).toHaveLength(1);
    expect((await meta.listPages('o1', MOCK_USER_TOKEN)).pages[0]!.exists).toBe(true);
  });

  it('Gộp 3: Trang giả thứ hai cần kết nối lại; đăng nhập lại xoá cờ; live gọi reauthorize_page', async () => {
    const meta = mockMetaConnect('1');
    const a = await meta.listPages('o1', MOCK_USER_TOKEN);
    const ib = await meta.connectPage('o1', a.selectionId, a.pages[1]!.id);
    expect(meta.extraInboxes()[0]!.reauthorizationRequired).toBe(true);
    await expect(meta.reauthorize(ib.inboxId, 'x')).rejects.toMatchObject({ status: 400 });
    await meta.reauthorize(ib.inboxId, MOCK_USER_TOKEN);
    expect(meta.extraInboxes()[0]!.reauthorizationRequired).toBe(false);
    await expect(meta.reauthorize(1234, MOCK_USER_TOKEN)).rejects.toMatchObject({ status: 404 });

    const fetchMock = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    const live = liveMetaConnect(new ChatwootClient({ baseUrl: 'http://cw.test', accountId: 1, apiToken: 'tok', fetch: fetchMock as typeof fetch }), toSafeInbox);
    await live.reauthorize(4, 'USER');
    expect(String(fetchMock.mock.calls[0]![0])).toBe('http://cw.test/api/v1/accounts/1/callbacks/reauthorize_page');
    expect(live.removeMock(4)).toBe(false);
  });

  it('HTTP: tắt → 503; sai token nội bộ → 401; thân sai → 400; luồng giả lập chạy trọn', async () => {
    const fakeRedis = () => ({ status: 'ready' }) as any;
    const base = { adapters: new Map(), ledger: new Ledger(fakeRedis()), internalToken: 'tok', busStatus: () => 'ready' };
    const H = { 'x-opc-internal-token': 'tok' };
    const off = buildServer(base);
    expect((await off.inject({ method: 'GET', url: '/chatwoot/meta/status', headers: H })).json()).toEqual({ mode: 'off' });
    expect((await off.inject({ method: 'POST', url: '/chatwoot/meta/pages', headers: H, payload: { orgId: 'o', userAccessToken: 'x' } })).statusCode).toBe(503);
    const app = buildServer({ ...base, meta: mockMetaConnect('1'), chatwootAccountId: '1' });
    expect((await app.inject({ method: 'POST', url: '/chatwoot/meta/pages', payload: {} })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/chatwoot/meta/pages', headers: H, payload: { orgId: 'o' } })).statusCode).toBe(400);
    const pages = (await app.inject({ method: 'POST', url: '/chatwoot/meta/pages', headers: H, payload: { orgId: 'o', userAccessToken: MOCK_USER_TOKEN } })).json();
    expect(pages.mode).toBe('mock');
    expect((await app.inject({ method: 'POST', url: '/chatwoot/meta/connect', headers: H, payload: { orgId: 'o', selectionId: 'bad', pageId: '1' } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/chatwoot/meta/connect', headers: H, payload: { orgId: 'o', selectionId: pages.selectionId, pageId: pages.pages[0].id } });
    expect(ok.json()).toMatchObject({ accountId: '1', inbox: { channelType: 'messenger' } });
    const other = await app.inject({ method: 'POST', url: '/chatwoot/meta/connect', headers: H, payload: { orgId: 'khac', selectionId: pages.selectionId, pageId: pages.pages[1].id } });
    expect(other.statusCode).toBe(410);
  });
});
