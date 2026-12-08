/**
 * agent-handoff.test.ts — GĐ3 bước 7: chuyển người (Handoff), giao người nhận, Nhận / Xong, quá hạn, route.
 * DB giả trong bộ nhớ. Không gọi mạng.
 */
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));
// Đăng nhập giả: header x-test-user = JSON người dùng
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));

const {
  createHandoff, acceptHandoff, assignHandoff, resolveHandoff, listOpenHandoffs, handoffCounts, pickAssignee, slaMinutesOf, startHandoffOverdueSweep,
} = await import('../../src/modules/agent-bridge/agent-handoff.js');
const { agentBridgeRoutes } = await import('../../src/modules/agent-bridge/agent-bridge-routes.js');
const { handoffRoutes } = await import('../../src/modules/agent-bridge/handoff-routes.js');

const NOW = new Date('2026-12-08T03:00:00.000Z');
const RUN = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ORG = 'org-1';

interface World {
  conv: any; contacts: any[]; access: any[]; users: any[]; settings: any; runs: any[]; handoffs: any[]; locks: string[];
}

const match = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
  if (k === 'OR') return (v as any[]).some((w) => match(row, w));
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('in' in v) return v.in.includes(row[k]);
    if ('lt' in v) return row[k] < v.lt;
    if ('gt' in v && 'lte' in v) return row[k] > v.gt && row[k] <= v.lte;
    return true;
  }
  return row[k] === v;
});

function world(over: Partial<World> = {}): World {
  const w: World = {
    conv: { id: 'conv-1', orgId: ORG, contactId: 'ct-1', zaloAccount: null, handledBy: null },
    contacts: [{ id: 'ct-1', orgId: ORG, assignedUserId: null, parentContactId: null }],
    access: [],
    users: [
      { id: 'u-owner', orgId: ORG, role: 'owner', isActive: true, createdAt: new Date('2026-01-01') },
      { id: 'u-admin', orgId: ORG, role: 'admin', isActive: true, createdAt: new Date('2025-01-01') },
      { id: 'u-sale', orgId: ORG, role: 'member', isActive: true, createdAt: new Date('2026-02-01') },
      { id: 'u-off', orgId: ORG, role: 'member', isActive: false, createdAt: new Date('2026-02-01') },
    ],
    settings: { handoffSlaMinutes: 15 },
    runs: [{ id: RUN, conversationId: 'conv-1', shadow: false }],
    handoffs: [],
    locks: [],
    ...over,
  };
  const pick = (row: any, select: any) => (select ? Object.fromEntries(Object.keys(select).filter((k) => typeof select[k] !== 'object').map((k) => [k, row[k]])) : { ...row });
  const sortBy = (rows: any[], orderBy: any) => {
    const o = Array.isArray(orderBy) ? orderBy[0] : orderBy;
    if (!o) return rows;
    const [k, dir] = Object.entries(o)[0] as [string, string];
    return [...rows].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (dir === 'desc' ? -1 : 1));
  };
  Object.assign(db, {
    conversation: {
      findUnique: vi.fn(async ({ where }: any) => (where.id === w.conv.id ? { ...w.conv } : null)),
      update: vi.fn(async ({ where, data }: any) => { if (where.id === w.conv.id) Object.assign(w.conv, data); return w.conv; }),
    },
    contact: { findFirst: vi.fn(async ({ where }: any) => w.contacts.find((c) => match(c, where)) ?? null) },
    contactAccess: { findMany: vi.fn(async ({ where, orderBy }: any) => sortBy(w.access.filter((a) => match(a, where)), orderBy)) },
    user: { findMany: vi.fn(async ({ where, orderBy }: any) => sortBy(w.users.filter((u) => match(u, where)), orderBy)) },
    agentSettings: { findUnique: vi.fn(async () => w.settings) },
    agentRun: { findUnique: vi.fn(async ({ where }: any) => w.runs.find((r) => r.id === where.id) ?? null) },
    handoff: {
      findFirst: vi.fn(async ({ where, orderBy, select }: any) => { const r = sortBy(w.handoffs.filter((h) => match(h, where)), orderBy)[0]; return r ? pick(r, select) : null; }),
      findMany: vi.fn(async ({ where, orderBy }: any) => sortBy(w.handoffs.filter((h) => match(h, where)), orderBy).map((h) => ({ ...h, conversation: { channelType: 'messenger', contact: { fullName: 'Khách A', crmName: null } } }))),
      count: vi.fn(async ({ where }: any) => w.handoffs.filter((h) => match(h, where)).length),
      create: vi.fn(async ({ data, select }: any) => { const h = { id: `h-${w.handoffs.length + 1}`, acceptedAt: null, resolvedAt: null, resolvedBy: null, ...data }; w.handoffs.push(h); return pick(h, select); }),
      updateMany: vi.fn(async ({ where, data }: any) => { const rows = w.handoffs.filter((h) => match(h, where)); rows.forEach((h) => Object.assign(h, data)); return { count: rows.length }; }),
    },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => { w.locks.push(String(vals[0])); return []; }),
    $transaction: vi.fn(async (arg: any) => (typeof arg === 'function' ? arg(db) : Promise.all(arg))),
  });
  return w;
}

const input = (over: Record<string, unknown> = {}) => ({ conversationId: 'conv-1', agentRunId: RUN, reason: 'customer_request' as const, summary: 'Khách muốn gặp người.', fromAgent: 'router', ...over });
const deps = (emit = vi.fn()) => ({ now: () => NOW, emit });

beforeEach(() => { for (const k of Object.keys(db)) delete db[k]; });

describe('phần thuần', () => {
  it('SLA: mặc định 15 phút, kẹp 1–1440', () => {
    expect([slaMinutesOf(null), slaMinutesOf(0), slaMinutesOf(-3), slaMinutesOf(30), slaMinutesOf(99999), slaMinutesOf(2.4)]).toEqual([15, 15, 15, 30, 1440, 2]);
  });
  it('người nhận: người đầu tiên còn hoạt động', () => {
    expect(pickAssignee([null, 'u-off', 'u-sale', 'u-owner'], new Set(['u-sale', 'u-owner']))).toBe('u-sale');
    expect(pickAssignee([undefined, null], new Set(['u-x']))).toBeNull();
  });
});

describe('createHandoff — tạo chuyển người', () => {
  it('tạo Handoff (hạn SLA, tóm tắt, lượt AI), hội thoại → handledBy human, phát handoff:new; khoá theo hội thoại', async () => {
    const w = world({ settings: { handoffSlaMinutes: 20 } });
    w.contacts[0].assignedUserId = 'u-sale';
    const emit = vi.fn();
    const r = await createHandoff(input(), deps(emit));
    expect(r).toEqual({ handoffId: 'h-1', status: 'created', toUserId: 'u-sale', slaDueAt: '2026-12-08T03:20:00.000Z' });
    expect(w.handoffs[0]).toMatchObject({ orgId: ORG, conversationId: 'conv-1', agentRunId: RUN, reason: 'customer_request', fromAgent: 'router', summary: 'Khách muốn gặp người.' });
    expect(w.conv.handledBy).toBe('human');
    expect(w.locks).toEqual(['handoff:conv-1']);
    expect(emit).toHaveBeenCalledWith(ORG, 'handoff:new', expect.objectContaining({ handoffId: 'h-1', conversationId: 'conv-1', reasonText: 'Khách muốn gặp người', toUserId: 'u-sale' }));
  });

  it.each<[string, (w: World) => void, string | null]>([
    ['người phụ trách khách', (w) => { w.contacts[0].assignedUserId = 'u-sale'; }, 'u-sale'],
    ['phụ trách đã nghỉ → người chính trong contact_access', (w) => { w.contacts[0].assignedUserId = 'u-off'; w.access.push({ orgId: ORG, contactId: 'ct-1', userId: 'u-sale', role: 'primary', createdAt: NOW }); }, 'u-sale'],
    ['cộng tác viên không tính → admin (owner trước)', (w) => { w.access.push({ orgId: ORG, contactId: 'ct-1', userId: 'u-sale', role: 'collaborator', createdAt: NOW }); }, 'u-owner'],
    ['khách con → người phụ trách khách cha (hồ sơ gộp)', (w) => { w.contacts[0].parentContactId = 'ct-root'; w.contacts.push({ id: 'ct-root', orgId: ORG, assignedUserId: 'u-sale', parentContactId: null }); }, 'u-sale'],
    ['hội thoại Zalo → chủ nick', (w) => { w.conv.zaloAccount = { ownerUserId: 'u-sale' }; }, 'u-sale'],
    ['không có ai phụ trách → owner', () => {}, 'u-owner'],
    ['không owner → admin', (w) => { w.users = w.users.filter((u) => u.role !== 'owner'); }, 'u-admin'],
    ['tổ chức không còn ai hoạt động → chưa giao (null)', (w) => { w.users = []; }, null],
    ['người phụ trách thuộc tổ chức khác → bỏ qua', (w) => { w.contacts[0].assignedUserId = 'u-other'; w.users.push({ id: 'u-other', orgId: 'org-2', role: 'member', isActive: true, createdAt: NOW }); }, 'u-owner'],
  ])('giao: %s', async (_n, setup, want) => {
    const w = world();
    setup(w);
    expect((await createHandoff(input(), deps())).toUserId).toBe(want);
  });

  it('gọi lại cùng lượt → duplicate (không tạo, không báo); hội thoại đang có chuyển người mở → already_open', async () => {
    const w = world();
    const emit = vi.fn();
    await createHandoff(input(), deps(emit));
    expect(await createHandoff(input(), deps(emit))).toMatchObject({ status: 'duplicate', handoffId: 'h-1' });
    expect(await createHandoff(input({ agentRunId: undefined, reason: 'manual' }), deps(emit))).toMatchObject({ status: 'already_open', handoffId: 'h-1' });
    expect(w.handoffs).toHaveLength(1);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('chuyển người cũ đã xong → tạo mới', async () => {
    const w = world();
    w.handoffs.push({ id: 'h-old', conversationId: 'conv-1', orgId: ORG, resolvedAt: new Date('2026-12-07'), createdAt: new Date('2026-12-07') });
    expect(await createHandoff(input(), deps())).toMatchObject({ status: 'created' });
  });

  it('không có hội thoại → 404; lượt AI của hội thoại khác → 422; lượt chạy bóng → 409', async () => {
    world();
    await expect(createHandoff(input({ conversationId: 'conv-x' }), deps())).rejects.toMatchObject({ status: 404 });
    world({ runs: [{ id: RUN, conversationId: 'conv-2', shadow: false }] });
    await expect(createHandoff(input(), deps())).rejects.toMatchObject({ status: 422 });
    world({ runs: [{ id: RUN, conversationId: 'conv-1', shadow: true }] });
    await expect(createHandoff(input(), deps())).rejects.toMatchObject({ status: 409 });
  });
});

describe('nhân viên: danh sách, Nhận, Xong, đếm', () => {
  const admin = { id: 'u-admin', orgId: ORG, role: 'admin' };
  const sale = { id: 'u-sale', orgId: ORG, role: 'member' };
  const other = { id: 'u-x', orgId: ORG, role: 'member' };
  const seed = (w: World) => {
    w.handoffs.push(
      { id: 'h-1', orgId: ORG, conversationId: 'conv-1', reason: 'complaint', summary: 's', toUserId: 'u-sale', slaDueAt: new Date('2026-12-08T02:50:00Z'), acceptedAt: null, resolvedAt: null, createdAt: NOW },
      { id: 'h-2', orgId: ORG, conversationId: 'conv-2', reason: 'budget', summary: 's', toUserId: null, slaDueAt: new Date('2026-12-08T03:10:00Z'), acceptedAt: null, resolvedAt: null, createdAt: NOW },
      { id: 'h-3', orgId: ORG, conversationId: 'conv-3', reason: 'manual', summary: 's', toUserId: 'u-admin', slaDueAt: new Date('2026-12-08T02:00:00Z'), acceptedAt: null, resolvedAt: null, createdAt: NOW },
      { id: 'h-9', orgId: 'org-2', conversationId: 'conv-9', reason: 'manual', summary: 's', toUserId: null, slaDueAt: NOW, acceptedAt: null, resolvedAt: null, createdAt: NOW },
    );
  };

  it('admin thấy cả tổ chức; nhân viên thấy việc của mình + chưa giao; có cờ quá hạn + lý do tiếng Việt', async () => {
    const w = world();
    seed(w);
    const all = await listOpenHandoffs(admin, { now: () => NOW });
    expect(all.map((h) => h.id)).toEqual(['h-3', 'h-1', 'h-2']);
    expect(all.find((h) => h.id === 'h-1')).toMatchObject({ overdue: true, reasonText: 'Khiếu nại' });
    expect(all.find((h) => h.id === 'h-2')).toMatchObject({ overdue: false });
    expect((await listOpenHandoffs(sale, { now: () => NOW })).map((h) => h.id)).toEqual(['h-1', 'h-2']);
    expect(await handoffCounts(admin, { now: () => NOW })).toEqual({ open: 3, overdue: 2 });
    expect(await handoffCounts(sale, { now: () => NOW })).toEqual({ open: 2, overdue: 1 });
  });

  it('Nhận: người bấm thành người nhận; việc giao người khác → 403 (admin thì được); việc tổ chức khác → 404', async () => {
    const w = world();
    seed(w);
    const emit = vi.fn();
    await expect(acceptHandoff('h-1', other, { now: () => NOW, emit })).rejects.toMatchObject({ status: 403 });
    expect(await acceptHandoff('h-2', other, { now: () => NOW, emit })).toMatchObject({ toUserId: 'u-x' });
    expect(w.handoffs[1]).toMatchObject({ toUserId: 'u-x', acceptedAt: NOW });
    expect(await acceptHandoff('h-1', admin, { now: () => NOW, emit })).toMatchObject({ toUserId: 'u-admin' });
    await expect(acceptHandoff('h-9', admin, { now: () => NOW })).rejects.toMatchObject({ status: 404 });
    expect(emit).toHaveBeenCalledWith(ORG, 'handoff:updated', expect.objectContaining({ handoffId: 'h-2', state: 'accepted' }));
  });

  it('Giao cho người khác: đổi người nhận, xoá giờ nhận, giữ hạn; người nghỉ / tổ chức khác → 400; việc người khác → 403', async () => {
    const w = world();
    seed(w);
    w.handoffs[0].acceptedAt = NOW;
    const emit = vi.fn();
    const due = w.handoffs[0].slaDueAt;
    expect(await assignHandoff('h-1', 'u-admin', sale, { emit })).toEqual({ id: 'h-1', toUserId: 'u-admin', acceptedAt: null });
    expect(w.handoffs[0]).toMatchObject({ toUserId: 'u-admin', acceptedAt: null, slaDueAt: due });
    expect(emit).toHaveBeenCalledWith(ORG, 'handoff:updated', expect.objectContaining({ handoffId: 'h-1', state: 'assigned', toUserId: 'u-admin' }));
    await expect(assignHandoff('h-2', 'u-off', sale, { emit })).rejects.toMatchObject({ status: 400 });
    await expect(assignHandoff('h-2', 'u-nope', sale, { emit })).rejects.toMatchObject({ status: 400 });
    await expect(assignHandoff('h-3', 'u-sale', sale, { emit })).rejects.toMatchObject({ status: 403 });
    // giao cho chính mình = Nhận
    expect(await assignHandoff('h-2', 'u-sale', sale, { now: () => NOW, emit })).toMatchObject({ toUserId: 'u-sale' });
    expect(w.handoffs[1]).toMatchObject({ toUserId: 'u-sale', acceptedAt: NOW });
    w.handoffs[2].resolvedAt = NOW;
    await expect(assignHandoff('h-3', 'u-sale', admin, { emit })).rejects.toMatchObject({ status: 409 });
  });

  it('Xong → trả lại cho AI (handledBy ai) hoặc đóng (done); bấm lần hai → duplicate; đã xong không Nhận được', async () => {
    const w = world();
    seed(w);
    const emit = vi.fn();
    expect(await resolveHandoff('h-1', 'ai', sale, { now: () => NOW, emit })).toMatchObject({ handledBy: 'ai', duplicate: false });
    expect(w.handoffs[0]).toMatchObject({ resolvedAt: NOW, resolvedBy: 'u-sale', acceptedAt: NOW });
    expect(w.conv.handledBy).toBe('ai');
    expect(await resolveHandoff('h-1', 'done', sale, { now: () => NOW })).toMatchObject({ duplicate: true });
    await expect(acceptHandoff('h-1', sale, { now: () => NOW })).rejects.toMatchObject({ status: 409 });
    expect(emit).toHaveBeenCalledWith(ORG, 'handoff:updated', expect.objectContaining({ handoffId: 'h-1', state: 'resolved', handledBy: 'ai' }));
  });
});

describe('quá hạn chưa ai nhận → báo lên', () => {
  it('mỗi lượt quét chỉ báo các chuyển người vừa quá hạn, chưa nhận, chưa xong — không báo lặp', async () => {
    vi.useFakeTimers();
    try {
      const w = world();
      let t = new Date('2026-12-08T03:00:00Z');
      const h = (id: string, due: string, extra: Record<string, unknown> = {}) => ({ id, orgId: ORG, conversationId: `c-${id}`, reason: 'complaint', summary: 's', toUserId: null, slaDueAt: new Date(due), acceptedAt: null, resolvedAt: null, ...extra });
      w.handoffs.push(
        h('a', '2026-12-08T03:00:30Z'),
        h('b', '2026-12-08T03:00:40Z', { acceptedAt: new Date() }),
        h('c', '2026-12-08T03:00:50Z', { resolvedAt: new Date() }),
        h('d', '2026-12-08T03:01:30Z'),
        h('e', '2026-12-08T02:00:00Z'), // quá hạn từ trước khi máy chạy → chuông đếm, không phát lại
      );
      const emit = vi.fn();
      const stop = startHandoffOverdueSweep(emit, { intervalMs: 60_000, now: () => t });
      t = new Date('2026-12-08T03:01:00Z');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(emit.mock.calls.map((c) => c[2].handoffId)).toEqual(['a']);
      t = new Date('2026-12-08T03:02:00Z');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(emit.mock.calls.map((c) => c[2].handoffId)).toEqual(['a', 'd']);
      expect(emit).toHaveBeenCalledWith(ORG, 'handoff:overdue', expect.objectContaining({ reasonText: 'Khiếu nại' }));
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('route', () => {
  const TOKEN = 'test-token';
  const H = { 'x-opc-internal-token': TOKEN, 'content-type': 'application/json' };
  async function app() {
    process.env.OPC_INTERNAL_TOKEN = TOKEN;
    const a = Fastify();
    await a.register(agentBridgeRoutes);
    await a.register(handoffRoutes);
    return a;
  }

  it('POST /api/internal/agent/handoff: token; dữ liệu sai → 400; tạo → 201; gọi lại → 200 duplicate; hội thoại không có → 404', async () => {
    world();
    const a = await app();
    const post = (body: unknown, headers: Record<string, string> = H, ip = '127.0.0.1') =>
      a.inject({ method: 'POST', url: '/api/internal/agent/handoff', headers, payload: JSON.stringify(body), remoteAddress: ip });
    expect((await post(input(), { 'content-type': 'application/json' })).statusCode).toBe(401);
    expect((await post(input(), H, '10.0.0.5')).statusCode).toBe(403);
    expect((await post(input({ reason: 'bored' }))).statusCode).toBe(400);
    const r = await post(input());
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ status: 'created', toUserId: 'u-owner' });
    expect((await post(input())).json()).toMatchObject({ status: 'duplicate' });
    expect((await post(input({ conversationId: 'conv-x', agentRunId: undefined }))).statusCode).toBe(404);
    await a.close();
  });

  it('route nhân viên: cần đăng nhập; resolve thiếu next → 400; đếm', async () => {
    const w = world();
    w.handoffs.push({ id: '00000000-0000-4000-8000-0000000000f1', orgId: ORG, conversationId: 'conv-1', reason: 'manual', summary: 's', toUserId: null, slaDueAt: new Date(Date.now() + 3_600_000), acceptedAt: null, resolvedAt: null, createdAt: NOW });
    const a = await app();
    const U = { 'x-test-user': JSON.stringify({ id: 'u-sale', orgId: ORG, role: 'member' }), 'content-type': 'application/json' };
    expect((await a.inject({ method: 'GET', url: '/api/v1/handoffs' })).statusCode).toBe(401);
    expect((await a.inject({ method: 'GET', url: '/api/v1/handoffs/counts', headers: U })).json()).toEqual({ open: 1, overdue: 0 });
    const url = '/api/v1/handoffs/00000000-0000-4000-8000-0000000000f1/resolve';
    expect((await a.inject({ method: 'POST', url, headers: U, payload: '{}' })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: '/api/v1/handoffs/abc/accept', headers: U, payload: '{}' })).statusCode).toBe(400);
    const ok = await a.inject({ method: 'POST', url, headers: U, payload: JSON.stringify({ next: 'done' }) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ handledBy: 'done' });
    await a.close();
  });
});
