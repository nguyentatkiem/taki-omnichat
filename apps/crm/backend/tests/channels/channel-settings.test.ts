/**
 * channel-settings.test.ts — GĐ2 bước 10: trang "Kênh kết nối".
 * DB giả trong bộ nhớ + fetch giả (Gateway). Không gọi mạng thật.
 */
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
let role = 'admin';
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any) => { req.user = { id: 'u-1', orgId: 'org-1', role }; },
}));

const { listChannels, syncChatwootInboxes, widgetEmbedCode, safePublicUrl, channelHealth, ChannelSettingsError, createWebChat, SYNC_TIMEOUT_MS, metaConfig, metaPages, metaConnect, updateWebChat, removeChannel, metaReauthorize } =
  await import('../../src/modules/channels/channel-settings.js');
const { channelSettingsRoutes } = await import('../../src/modules/channels/channel-settings-routes.js');

type Row = { id: string; orgId: string; type: string; externalAccountId: string | null; displayName: string | null; status: string; autonomyLevel: number; config: any; createdAt: Date; zaloAccount?: any };

function makeDb(rows: Row[] = []) {
  let n = 0;
  const match = (r: Row, w: any) =>
    (!w.orgId || r.orgId === w.orgId) &&
    (!w.type || (typeof w.type === 'string' ? r.type === w.type : r.type !== w.type.not)) &&
    (w.externalAccountId === undefined ||
      (typeof w.externalAccountId === 'string' ? r.externalAccountId === w.externalAccountId : (r.externalAccountId ?? '').startsWith(w.externalAccountId.startsWith)));
  const db: any = {
    channelAccount: {
      findMany: vi.fn(async ({ where }: any) => rows.filter((r) => match(r, where))),
      findFirst: vi.fn(async ({ where }: any) => rows.find((r) => match(r, where)) ?? null),
      create: vi.fn(async ({ data }: any) => { const r = { id: `new-${++n}`, createdAt: new Date(), ...data }; rows.push(r); return r; }),
      update: vi.fn(async ({ where, data }: any) => { const r = rows.find((x) => x.id === where.id)!; Object.assign(r, data); return r; }),
    },
    conversation: {
      groupBy: vi.fn(async () => [{ channelAccountId: 'ca-web', _count: { _all: 4 }, _max: { lastMessageAt: new Date('2026-12-07T09:00:00Z') } }]),
    },
    agentIntentPolicy: {
      groupBy: vi.fn(async () => [{ channelAccountId: 'ca-web', _count: { _all: 2 } }]),
    },
  };
  return { db, rows };
}

const gw = (routes: Record<string, { status: number; body: unknown } | Error>) =>
  vi.fn(async (url: string) => {
    const key = Object.keys(routes).find((k) => url.endsWith(k))!;
    const r = routes[key]!;
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status });
  });

const widget = { websiteToken: 'wTok123', websiteUrl: 'https://taki.vn', widgetColor: '#4F46E5', welcomeTitle: 'Chào anh chị', welcomeTagline: null, hmacMandatory: false };
const inboxes = [
  { inboxId: 3, externalAccountId: 'chatwoot:1:inbox:3', channelType: 'webchat', chatwootChannel: 'Channel::WebWidget', name: 'taki.vn', reauthorizationRequired: false, widget },
  { inboxId: 4, externalAccountId: 'chatwoot:1:inbox:4', channelType: 'messenger', chatwootChannel: 'Channel::FacebookPage', name: 'TAKI Academy', reauthorizationRequired: true, pageId: '104857600123456' },
  { inboxId: 9, externalAccountId: 'chatwoot:1:inbox:9', channelType: null, chatwootChannel: 'Channel::Line', name: 'LINE', reauthorizationRequired: false },
];
const deps = (db: any, f: any) => ({ db, fetch: f, gatewayUrl: 'http://gw.test', internalToken: 'tok', publicChatUrl: 'https://chat.takiuni.com' });
const row = (p: Partial<Row>): Row => ({ id: 'x', orgId: 'org-1', type: 'webchat', externalAccountId: null, displayName: null, status: 'active', autonomyLevel: 0, config: {}, createdAt: new Date(), ...p });

describe('syncChatwootInboxes', () => {
  it('tạo tài khoản kênh cho inbox mới, bỏ qua loại chưa hỗ trợ, gửi token nội bộ', async () => {
    const { db, rows } = makeDb();
    const f = gw({ '/chatwoot/inboxes': { status: 200, body: { accountId: '1', inboxes } } });
    const r = await syncChatwootInboxes('org-1', deps(db, f));
    expect(r).toMatchObject({ created: 2, updated: 0, missing: 0, unsupported: [{ name: 'LINE', chatwootChannel: 'Channel::Line' }] });
    expect((f.mock.calls[0] as any)[1].headers['x-opc-internal-token']).toBe('tok');
    const web = rows.find((x) => x.type === 'webchat')!;
    expect(web).toMatchObject({ orgId: 'org-1', displayName: 'taki.vn', status: 'active', autonomyLevel: 0 });
    expect(web.config.chatwoot).toMatchObject({ inboxId: 3, widget: { websiteToken: 'wTok123' } });
    // GĐ3 bước 13: page id Trang lưu lại để báo Agentic AI im lặng trên Trang này.
    expect(rows.find((x) => x.type === 'messenger')!.config.chatwoot).toMatchObject({ inboxId: 4, pageId: '104857600123456' });
    expect(web.config.chatwoot.pageId).toBeUndefined();
  });

  it('chạy lại: cập nhật tên + giữ cấu hình khác; inbox biến mất → disconnected (không xoá); xuất hiện lại → active', async () => {
    const { db, rows } = makeDb([
      row({ id: 'ca-web', externalAccountId: 'chatwoot:1:inbox:3', displayName: 'tên cũ', config: { other: 1 } }),
      row({ id: 'ca-ig', type: 'instagram', externalAccountId: 'chatwoot:1:inbox:7' }),
      row({ id: 'ca-zalo', type: 'zalo_personal', externalAccountId: 'zuid' }),
    ]);
    const f1 = gw({ '/chatwoot/inboxes': { status: 200, body: { accountId: '1', inboxes: [inboxes[0]] } } });
    expect(await syncChatwootInboxes('org-1', deps(db, f1))).toMatchObject({ created: 0, updated: 1, missing: 1 });
    expect(rows.find((x) => x.id === 'ca-web')).toMatchObject({ displayName: 'taki.vn', config: { other: 1, chatwoot: { inboxId: 3 } } });
    const ig = rows.find((x) => x.id === 'ca-ig')!;
    expect(ig.status).toBe('disconnected');
    expect(ig.config.chatwoot.missingSince).toBeTruthy();
    expect(rows.find((x) => x.id === 'ca-zalo')!.status).toBe('active');

    // Lần 2 vẫn thiếu → không đếm lại
    expect((await syncChatwootInboxes('org-1', deps(db, f1))).missing).toBe(0);

    const back = { ...inboxes[0], inboxId: 7, externalAccountId: 'chatwoot:1:inbox:7', channelType: 'instagram', name: '@taki.academy' };
    const f2 = gw({ '/chatwoot/inboxes': { status: 200, body: { accountId: '1', inboxes: [inboxes[0], back] } } });
    expect(await syncChatwootInboxes('org-1', deps(db, f2))).toMatchObject({ reconnected: 1 });
    expect(ig.status).toBe('active');
    expect(ig.config.chatwoot.missingSince).toBeUndefined();
  });

  it('kênh tạm dừng biến mất → giữ "tạm dừng" (không tự đổi trạng thái người dùng đặt)', async () => {
    const { db, rows } = makeDb([row({ id: 'ca-p', status: 'paused', externalAccountId: 'chatwoot:1:inbox:5' })]);
    await syncChatwootInboxes('org-1', deps(db, gw({ '/chatwoot/inboxes': { status: 200, body: { accountId: '1', inboxes: [] } } })));
    expect(rows[0]!.status).toBe('paused');
  });

  it.each([
    ['Gateway chưa chạy', Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), 503, 'Gateway chưa chạy'],
    ['Gateway chưa bật Chatwoot', { status: 503, body: { error: 'Gateway chưa bật Chatwoot' } }, 503, 'chưa bật Chatwoot'],
    ['Chatwoot lỗi', { status: 502, body: { error: 'Không đọc được inbox Chatwoot (mã 401)' } }, 502, 'mã 401'],
  ])('%s → lỗi rõ ràng, không đổi DB', async (_n, resp, status, msg) => {
    const { db } = makeDb();
    const p = syncChatwootInboxes('org-1', deps(db, gw({ '/chatwoot/inboxes': resp as any })));
    await expect(p).rejects.toBeInstanceOf(ChannelSettingsError);
    await expect(p).rejects.toMatchObject({ status, message: expect.stringContaining(msg) });
    expect(db.channelAccount.create).not.toHaveBeenCalled();
  });

  it('thiếu token nội bộ → 503, không gọi Gateway', async () => {
    const { db } = makeDb();
    const f = gw({});
    await expect(syncChatwootInboxes('org-1', { ...deps(db, f), internalToken: '' })).rejects.toMatchObject({ status: 503 });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('listChannels', () => {
  it('gộp Zalo thành 1 thẻ, kênh khác kèm số liệu + mã nhúng; sức khoẻ Gateway/Chatwoot', async () => {
    const { db } = makeDb([
      row({ id: 'z1', type: 'zalo_personal', zaloAccount: { status: 'connected', archivedAt: null } }),
      row({ id: 'z2', type: 'zalo_personal', zaloAccount: { status: 'disconnected', archivedAt: null } }),
      row({ id: 'z3', type: 'zalo_personal', status: 'archived', zaloAccount: { status: 'connected', archivedAt: new Date() } }),
      row({ id: 'ca-web', autonomyLevel: 1, externalAccountId: 'chatwoot:1:inbox:3', displayName: 'taki.vn', config: { chatwoot: { inboxId: 3, chatwootChannel: 'Channel::WebWidget', reauthorizationRequired: false, widget, syncedAt: 'x' } } }),
    ]);
    const f = gw({ '/health': { status: 200, body: { ok: true, adapters: { zalo_personal: 'ok', webchat: 'ok' } } } });
    const r = await listChannels('org-1', deps(db, f));
    expect(r.health).toEqual({ gateway: 'up', chatwoot: 'ok' });
    expect(r.zalo).toEqual({ total: 2, connected: 1, autonomyLevel: 0 });
    expect(r.accounts).toHaveLength(1);
    expect(r.accounts[0]).toMatchObject({ id: 'ca-web', label: 'Chat web', source: 'chatwoot', inboxId: 3, conversationCount: 4, autoIntents: 2 });
    expect(r.accounts[0]!.widget!.embedCode).toContain("websiteToken: 'wTok123'");
    expect(r.publicChat).toEqual({ url: 'https://chat.takiuni.com', ready: true });
  });

  it('chưa đặt địa chỉ công khai → vẫn có mã (địa chỉ mặc định) nhưng ready=false', async () => {
    const { db } = makeDb();
    const r = await listChannels('org-1', { ...deps(db, gw({ '/health': new Error('down') })), publicChatUrl: '' });
    expect(r.publicChat.ready).toBe(false);
    expect(r.health).toEqual({ gateway: 'down', chatwoot: 'unknown' });
  });
});

describe('hàm thuần', () => {
  it('safePublicUrl chỉ nhận https, bỏ đường dẫn', () => {
    expect(safePublicUrl('https://chat.takiuni.com/abc')).toBe('https://chat.takiuni.com');
    expect(safePublicUrl('http://chat.takiuni.com')).toBeNull();
    // Lô gộp: http chỉ cho máy local (bản thử widget qua địa chỉ OmniChat)
    expect(safePublicUrl('http://localhost:5310/x')).toBe('http://localhost:5310');
    expect(safePublicUrl('http://127.0.0.1:5310')).toBe('http://127.0.0.1:5310');
    expect(safePublicUrl('http://localhost.evil.com')).toBeNull();
    expect(safePublicUrl("https://x.com';alert(1)//")).toBeNull();
    expect(safePublicUrl('javascript:alert(1)')).toBeNull();
    expect(safePublicUrl('')).toBeNull();
  });
  it('widgetEmbedCode: tiếng Việt, token lọc ký tự lạ', () => {
    const c = widgetEmbedCode('https://chat.takiuni.com', "ab'c</script>");
    expect(c).toContain("locale: 'vi'");
    expect(c).toContain("var BASE_URL = 'https://chat.takiuni.com';");
    expect(c).toContain("websiteToken: 'abcscript'");
    expect(c.match(/<\/script>/g)).toHaveLength(1);
  });
  it('channelHealth: Chatwoot chưa bật ở Gateway → off', async () => {
    const f = gw({ '/health': { status: 200, body: { adapters: { zalo_personal: 'ok' } } } });
    expect(await channelHealth({ fetch: f, gatewayUrl: 'http://gw.test' })).toEqual({ gateway: 'up', chatwoot: 'off' });
  });
});

describe('route', () => {
  it('nhân viên thường → 403; admin → 200', async () => {
    const app = Fastify();
    await app.register(channelSettingsRoutes);
    role = 'member';
    expect((await app.inject({ method: 'GET', url: '/api/v1/channels' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/channels/sync-chatwoot' })).statusCode).toBe(403);
    role = 'admin';
    await app.close();
  });
});

describe('Lô gộp: tạo Chat website ngay trong OmniChat', () => {
  it('gọi Gateway tạo hộp thư, đồng bộ, trả id tài khoản kênh mới; lỗi kiểm dữ liệu → 400 kèm lý do', async () => {
    const { db, rows } = makeDb();
    const created = { inboxId: 3, externalAccountId: 'chatwoot:1:inbox:3', channelType: 'webchat', chatwootChannel: 'Channel::WebWidget', name: 'taki.vn', reauthorizationRequired: false, widget };
    const f = gw({ '/chatwoot/inboxes/web': { status: 200, body: { accountId: '1', inbox: created } }, '/chatwoot/inboxes': { status: 200, body: { accountId: '1', inboxes: [created] } } });
    const r = await createWebChat('org-1', { name: 'taki.vn', websiteUrl: 'https://taki.vn' }, deps(db, f));
    expect(r.channelAccountId).toBe(rows[0]!.id);
    expect(r.sync.created).toBe(1);
    const call = f.mock.calls.find((c) => String(c[0]).endsWith('/chatwoot/inboxes/web'))!;
    expect((call[1] as any).method).toBe('POST');
    expect(JSON.parse((call[1] as any).body)).toEqual({ name: 'taki.vn', websiteUrl: 'https://taki.vn' });

    const bad = gw({ '/chatwoot/inboxes/web': { status: 400, body: { error: 'Địa chỉ website không hợp lệ' } } });
    await expect(createWebChat('org-1', { name: 'x' }, deps(db, bad))).rejects.toMatchObject({ status: 400, message: 'Địa chỉ website không hợp lệ' });
    const down = gw({ '/chatwoot/inboxes/web': Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) });
    await expect(createWebChat('org-1', {}, deps(db, down))).rejects.toMatchObject({ status: 503 });
  });
});

describe('Gộp bước 2: Kết nối Facebook / Instagram', () => {
  it('metaConfig: tắt / giả lập / thật thiếu App ID / Gateway tắt', async () => {
    const { db } = makeDb();
    const st = (mode: string) => gw({ '/chatwoot/meta/status': { status: 200, body: { mode } } });
    expect(await metaConfig({ ...deps(db, st('off')), metaAppId: '' })).toMatchObject({ mode: 'off', reason: expect.stringContaining('chưa bật') });
    expect(await metaConfig({ ...deps(db, st('mock')), metaAppId: '' })).toMatchObject({ mode: 'mock', mockToken: 'mock-facebook-token', appId: null });
    expect(await metaConfig({ ...deps(db, st('live')), metaAppId: '' })).toMatchObject({ mode: 'off', reason: expect.stringContaining('META_APP_ID') });
    expect(await metaConfig({ ...deps(db, st('live')), metaAppId: '1234567890' })).toMatchObject({ mode: 'live', appId: '1234567890', mockToken: null });
    const down = gw({ '/chatwoot/meta/status': Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) });
    expect((await metaConfig({ ...deps(db, down), metaAppId: '1' })).mode).toBe('off');
  });

  it('metaPages gửi kèm tổ chức, chỉ trả id/tên/nhóm; metaConnect đồng bộ và trả id kênh; mã chọn hết hạn → 410', async () => {
    const { db, rows } = makeDb();
    const f = gw({ '/chatwoot/meta/pages': { status: 200, body: { mode: 'mock', selectionId: 'a'.repeat(32), pages: [{ id: '111', name: 'Spa', category: 'x', exists: false, accessToken: 'LO' }] } } });
    await expect(metaPages('org-1', {}, deps(db, f))).rejects.toMatchObject({ status: 400 });
    const r = await metaPages('org-1', { userAccessToken: 'tk' }, deps(db, f));
    expect(JSON.parse((f.mock.calls[0]![1] as any).body)).toEqual({ orgId: 'org-1', userAccessToken: 'tk' });
    expect(r.pages).toEqual([{ id: '111', name: 'Spa', category: 'x', exists: false }]);

    const ib = { inboxId: 4, externalAccountId: 'chatwoot:1:inbox:4', channelType: 'messenger', chatwootChannel: 'Channel::FacebookPage', name: 'Spa', reauthorizationRequired: false, pageId: '104857600123456' };
    const c = gw({ '/chatwoot/meta/connect': { status: 200, body: { accountId: '1', inbox: ib } }, '/chatwoot/inboxes': { status: 200, body: { accountId: '1', inboxes: [ib] } } });
    const done = await metaConnect('org-1', { selectionId: 'a'.repeat(32), pageId: '111' }, deps(db, c));
    expect(done.channelAccountId).toBe(rows[0]!.id);
    expect(rows[0]!.type).toBe('messenger');
    const gone = gw({ '/chatwoot/meta/connect': { status: 410, body: { error: 'Phiên chọn Trang đã hết hạn' } } });
    await expect(metaConnect('org-1', { selectionId: 'b', pageId: '1' }, deps(db, gone))).rejects.toMatchObject({ status: 410 });
  });
});

describe('Gộp 3: sửa khung chat, gỡ kênh, kết nối lại Trang', () => {
  const web = () => row({ id: 'ca-web', type: 'webchat', externalAccountId: 'chatwoot:1:inbox:3', config: { chatwoot: { inboxId: 3, chatwootChannel: 'Channel::WebWidget', reauthorizationRequired: false, syncedAt: 'x' } } });
  const fb = () => row({ id: 'ca-fb', type: 'messenger', externalAccountId: 'chatwoot:1:inbox:4', config: { chatwoot: { inboxId: 4, chatwootChannel: 'Channel::FacebookPage', reauthorizationRequired: true, syncedAt: 'x' } } });
  const other = () => row({ id: 'ca-khac', orgId: 'org-2', type: 'webchat', externalAccountId: 'chatwoot:1:inbox:5', config: { chatwoot: { inboxId: 5, chatwootChannel: 'Channel::WebWidget', reauthorizationRequired: false, syncedAt: 'x' } } });
  const sync = { '/chatwoot/inboxes': { status: 200, body: { accountId: '1', inboxes: [] } } };
  // makeDb giả chỉ lọc orgId/type/externalAccountId → thêm lọc theo id cho findFirst
  const db2 = (rows: Row[]) => {
    const m = makeDb(rows);
    m.db.channelAccount.findFirst = vi.fn(async ({ where }: any) => rows.find((r) => (!where.id || r.id === where.id) && (!where.orgId || r.orgId === where.orgId) && (!where.type || r.type === where.type) && (where.externalAccountId === undefined || r.externalAccountId === where.externalAccountId)) ?? null);
    return m;
  };

  it('updateWebChat: PATCH đúng hộp thư; kênh tổ chức khác → 404; sai loại → 404', async () => {
    const { db } = db2([web(), fb(), other()]);
    const f = gw({ '/chatwoot/inboxes/3/web': { status: 200, body: { accountId: '1', inbox: {} } }, ...sync });
    await updateWebChat('org-1', 'ca-web', { name: 'Web' }, deps(db, f));
    const call = f.mock.calls.find((c) => String(c[0]).endsWith('/chatwoot/inboxes/3/web'))!;
    expect((call[1] as any).method).toBe('PATCH');
    await expect(updateWebChat('org-1', 'ca-khac', {}, deps(db, f))).rejects.toMatchObject({ status: 404 });
    await expect(updateWebChat('org-1', 'ca-fb', {}, deps(db, f))).rejects.toMatchObject({ status: 404 });
    const bad = gw({ '/chatwoot/inboxes/3/web': { status: 400, body: { error: 'Giờ đóng phải sau giờ mở' } } });
    await expect(updateWebChat('org-1', 'ca-web', {}, deps(db, bad))).rejects.toMatchObject({ status: 400, message: 'Giờ đóng phải sau giờ mở' });
  });

  it('removeChannel: DELETE hộp thư rồi chuyển archived; gỡ lần hai → 409; Gateway lỗi → không đổi trạng thái', async () => {
    const { db, rows } = db2([web(), fb()]);
    const fail = gw({ '/chatwoot/inboxes/4': { status: 502, body: { error: 'x' } } });
    await expect(removeChannel('org-1', 'ca-fb', deps(db, fail))).rejects.toMatchObject({ status: 502 });
    expect(rows[1]!.status).toBe('active');
    const f = gw({ '/chatwoot/inboxes/4': { status: 200, body: { ok: true } } });
    expect(await removeChannel('org-1', 'ca-fb', deps(db, f))).toEqual({ type: 'messenger', displayName: null });
    expect((f.mock.calls[0]![1] as any).method).toBe('DELETE');
    expect(rows[1]!.status).toBe('archived');
    expect(rows[1]!.config.chatwoot.removedAt).toBeTruthy();
    await expect(removeChannel('org-1', 'ca-fb', deps(db, f))).rejects.toMatchObject({ status: 409 });
  });

  it('metaReauthorize: chỉ Messenger/Instagram, gửi đúng hộp thư + token', async () => {
    const { db } = db2([web(), fb()]);
    const f = gw({ '/chatwoot/meta/reauthorize': { status: 200, body: { ok: true } }, ...sync });
    await expect(metaReauthorize('org-1', 'ca-fb', {}, deps(db, f))).rejects.toMatchObject({ status: 400 });
    await metaReauthorize('org-1', 'ca-fb', { userAccessToken: ' tk ' }, deps(db, f));
    const call = f.mock.calls.find((c) => String(c[0]).endsWith('/chatwoot/meta/reauthorize'))!;
    expect(JSON.parse((call[1] as any).body)).toEqual({ inboxId: 4, userAccessToken: 'tk' });
    await expect(metaReauthorize('org-1', 'ca-web', { userAccessToken: 'tk' }, deps(db, f))).rejects.toMatchObject({ status: 404 });
  });
});

describe('mốc chờ', () => {
  it('CRM chờ Gateway lâu hơn Gateway chờ hộp thư ẩn (20 giây) và ngắn hơn giao diện (60 giây)', () => {
    expect(SYNC_TIMEOUT_MS).toBeGreaterThan(20_000);
    expect(SYNC_TIMEOUT_MS * 2).toBeLessThan(60_000);
  });
});
