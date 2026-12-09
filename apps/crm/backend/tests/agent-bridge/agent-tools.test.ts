/**
 * agent-tools.test.ts — GĐ3 bước 9: công cụ cho bộ AI (ADR 0011) — hồ sơ khách, SĐT, việc ghi (đổi trạng thái, gắn tag,
 * đặt lịch, đơn nháp), chạy bóng, chạy lại, route nội bộ + route nhân viên. DB giả trong bộ nhớ, không gọi mạng.
 */
import Fastify from 'fastify';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
const activity = vi.hoisted(() => [] as any[]);
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));
vi.mock('../../src/modules/activity/activity-logger.js', () => ({ logActivity: (x: any) => activity.push(x) }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));

const {
  appointmentAt, contactPhones, customerProfile, decideAgentAction, listAgentActions, runAgentAction, statusChoices, AI_ACTOR,
} = await import('../../src/modules/agent-bridge/agent-tools.js');
const { validateActionInput, maskEmail, maskPhone } = await import('../../src/modules/agent-bridge/agent-bridge-validate.js');
const { agentBridgeRoutes } = await import('../../src/modules/agent-bridge/agent-bridge-routes.js');
const { agentActionRoutes } = await import('../../src/modules/agent-bridge/agent-action-routes.js');
const { draftRationale, actionNotesOf } = await import('../../src/modules/agent-bridge/agent-send.js');

const NOW = new Date('2026-12-08T03:00:00.000Z'); // 10:00 giờ VN
const ORG = 'org-1';
const RUN = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const RUN2 = '7c9e6679-7425-40de-944b-e07fc1f90ae8';

const same = (a: any, b: any) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);
const match = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
  if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
    if ('gte' in v) return row[k] >= v.gte;
    if ('not' in v) return row[k] !== v.not;
    return true;
  }
  return same(row[k] ?? null, v);
});
const pick = (row: any, select: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : row);

interface World { conv: any[]; contacts: any[]; statuses: any[]; tags: any[]; users: any[]; appts: any[]; actions: any[] }
let w: World;
let seq = 0;

function world(over: Partial<World> = {}): World {
  w = {
    conv: [{ id: 'conv-1', orgId: ORG, contactId: 'ct-1' }, { id: 'conv-2', orgId: ORG, contactId: null }],
    contacts: [
      { id: 'ct-1', orgId: ORG, fullName: 'Nguyễn Minh', crmName: null, phone: '0912 345 678', phone2: '0912345678', phone3: '0903 111 222', email: 'minh@abc.vn', tags: ['vip', 'auto:lead'], statusId: 's-new', status: null, assignedUserId: 'u-sale', parentContactId: null },
      { id: 'ct-kid', orgId: ORG, phone: '+84 988 777 666', parentContactId: 'ct-1' },
    ],
    statuses: [
      { id: 's-new', orgId: ORG, name: 'Mới', order: 1, isTerminal: false },
      { id: 's-care', orgId: ORG, name: 'Quan tâm', order: 2, isTerminal: false },
      { id: 's-appt', orgId: ORG, name: 'Hẹn tư vấn', order: 3, isTerminal: false },
      { id: 's-won', orgId: ORG, name: 'Đã chốt', order: 4, isTerminal: true },
    ],
    tags: [
      { orgId: ORG, name: 'ceo', isActive: true, archivedAt: null, managedBy: null, order: 1 },
      { orgId: ORG, name: 'khoá AI', isActive: true, archivedAt: null, managedBy: null, order: 2 },
      { orgId: ORG, name: 'cũ', isActive: true, archivedAt: new Date(), managedBy: null, order: 3 },
      { orgId: ORG, name: 'zalo-tag', isActive: true, archivedAt: null, managedBy: 'zalo', order: 4 },
    ],
    users: [{ id: 'u-sale', orgId: ORG, fullName: 'Chị Lan' }],
    appts: [],
    actions: [],
    ...over,
  };
  activity.length = 0;
  Object.assign(db, {
    conversation: {
      findUnique: async ({ where, select }: any) => { const r = w.conv.find((c) => c.id === where.id); return r ? pick(r, select) : null; },
      findFirst: async ({ where, select }: any) => { const r = w.conv.find((c) => match(c, where)); return r ? pick(r, select) : null; },
    },
    contact: {
      findFirst: async ({ where, select }: any) => { const r = w.contacts.find((c) => match(c, where)); return r ? pick(r, select) : null; },
      findUnique: async ({ where, select }: any) => { const r = w.contacts.find((c) => c.id === where.id); return r ? pick(r, select) : null; },
      findMany: async ({ where, select }: any) => w.contacts.filter((c) => match(c, where)).map((c) => pick(c, select)),
      update: async ({ where, data }: any) => Object.assign(w.contacts.find((c) => c.id === where.id), data),
    },
    status: { findMany: async ({ where }: any) => w.statuses.filter((s) => match(s, where)).sort((a, b) => a.order - b.order) },
    crmTag: { findMany: async ({ where, take }: any) => w.tags.filter((t) => match(t, where)).sort((a, b) => a.order - b.order).slice(0, take) },
    user: { findFirst: async ({ where, select }: any) => { const r = w.users.find((u) => match(u, where)); return r ? pick(r, select) : null; } },
    appointment: {
      findMany: async ({ where, take }: any) => w.appts.filter((a) => match(a, where)).slice(0, take),
      findFirst: async ({ where, select }: any) => { const r = w.appts.find((a) => match(a, where)); return r ? pick(r, select) : null; },
      create: async ({ data }: any) => { const a = { id: `ap-${++seq}`, ...data }; w.appts.push(a); return a; },
    },
    agentAction: {
      count: async ({ where }: any) => w.actions.filter((a) => match(a, where)).length,
      findUnique: async ({ where, select }: any) => {
        const k = where.agentRunId_tool;
        const r = w.actions.find((a) => a.agentRunId === k.agentRunId && a.tool === k.tool);
        return r ? pick(r, select) : null;
      },
      findFirst: async ({ where, select }: any) => { const r = w.actions.find((a) => match(a, where)); return r ? pick(r, select) : null; },
      findMany: async ({ where, take }: any) => w.actions.filter((a) => match(a, where)).slice(0, take),
      create: async ({ data }: any) => {
        if (w.actions.some((a) => a.agentRunId === data.agentRunId && a.tool === data.tool)) {
          throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
        }
        const a = { id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, createdAt: NOW, decidedBy: null, decidedAt: null, ...data };
        w.actions.push(a);
        return { id: a.id };
      },
      update: async ({ where, data }: any) => Object.assign(w.actions.find((a) => a.id === where.id), data),
      updateMany: async ({ where, data }: any) => {
        const rows = w.actions.filter((a) => match(a, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
    },
    $transaction: async (fn: any) => fn(db),
  });
  return w;
}

beforeEach(() => { world(); });

const act = (tool: string, input: unknown, over: Record<string, unknown> = {}) =>
  ({ conversationId: 'conv-1', agentRunId: RUN, dryRun: false, shadow: false, tool, input, ...over }) as any;
const APPT = { date: '2026-12-09', time: '15:00', type: 'call', title: 'Gọi lại tư vấn khoá AI' };

describe('phần thuần', () => {
  it('trạng thái: chỉ tới bước SAU, không kết thúc; đang kết thúc → không đổi được', () => {
    expect(statusChoices(w.statuses, 's-care').options.map((o) => o.name)).toEqual(['Hẹn tư vấn']);
    expect(statusChoices(w.statuses, null).options.map((o) => o.name)).toEqual(['Mới', 'Quan tâm', 'Hẹn tư vấn']);
    expect(statusChoices(w.statuses, 's-won')).toEqual({ current: w.statuses[3], options: [] });
  });

  it('giờ hẹn theo giờ VN; ngày không có thật → null; che SĐT / email', () => {
    expect(appointmentAt('2026-12-09', '15:00')!.toISOString()).toBe('2026-12-09T08:00:00.000Z');
    expect(appointmentAt('2026-12-09')!.toISOString()).toBe('2026-12-09T02:00:00.000Z');
    expect(appointmentAt('2026-02-30', '10:00')).toBeNull();
    expect(maskPhone('0912 345 678')).toBe('0912***678');
    expect(maskEmail('minh@abc.vn')).toBe('mi***@abc.vn');
    expect(maskPhone(null)).toBeNull();
  });

  it('lý do nháp: kèm "AI đã làm: …" từ toolsCalled (chỉ done / proposed)', () => {
    const toolsCalled = [
      { name: 'customer_profile', ok: true, status: 'read' },
      { name: 'create_appointment', ok: true, status: 'done', detail: 'Đặt lịch gọi điện 15:00 09/12/2026: Gọi lại' },
      { name: 'draft_order', ok: true, status: 'proposed', detail: 'Đề xuất đơn nháp: 1 × ABS' },
      { name: 'add_tags', ok: false, status: 'skipped', detail: 'bị chặn' },
    ];
    expect(actionNotesOf(toolsCalled)).toEqual(['Đặt lịch gọi điện 15:00 09/12/2026: Gọi lại', 'Đề xuất đơn nháp: 1 × ABS']);
    expect(actionNotesOf('x')).toEqual([]);
    const r = draftRationale({ intent: 'dat_lich', confidence: 0.9, agent: 'sales', toolsCalled }, ['autonomy_0']);
    expect(r).toContain('AI đã làm: Đặt lịch gọi điện 15:00 09/12/2026: Gọi lại; Đề xuất đơn nháp: 1 × ABS');
    expect(r.indexOf('AI đã làm')).toBeLessThan(r.indexOf('để nháp vì'));
  });
});

describe('đọc: hồ sơ khách + SĐT', () => {
  it('hồ sơ: SĐT / email dạng che, bỏ tag tự động, trạng thái được đổi, tag được gắn (không lưu trữ / không Zalo quản)', async () => {
    w.appts.push({ orgId: ORG, contactId: 'ct-1', status: 'scheduled', appointmentDate: new Date('2026-12-10T02:00:00Z'), appointmentTime: '09:00', type: 'call', title: 'Gọi' });
    w.appts.push({ orgId: ORG, contactId: 'ct-1', status: 'scheduled', appointmentDate: new Date('2026-12-01T02:00:00Z'), appointmentTime: null, type: 'call', title: 'Cũ' });
    w.actions.push({ id: 'x', conversationId: 'conv-1', tool: 'draft_order', status: 'proposed', agentRunId: RUN2 });
    const p = await customerProfile('conv-1', NOW);
    expect(p).toEqual({
      name: 'Nguyễn Minh', status: 'Mới', statusOptions: ['Quan tâm', 'Hẹn tư vấn'], tags: ['vip'], tagOptions: ['ceo', 'khoá AI'],
      assignee: 'Chị Lan', phoneMasked: '0912***678', emailMasked: 'mi***@abc.vn',
      upcomingAppointments: [{ date: '2026-12-10', time: '09:00', type: 'call', title: 'Gọi' }], pendingOrderDrafts: 1,
    });
    expect(JSON.stringify(p)).not.toContain('345 678');
  });

  it('SĐT để tra đơn: chỉ số, gồm hồ sơ con; hội thoại không có → 404, chưa gắn khách → 422', async () => {
    expect(await contactPhones('conv-1')).toEqual(['0912345678', '0903111222', '84988777666']);
    await expect(contactPhones('conv-x')).rejects.toMatchObject({ status: 404 });
    await expect(contactPhones('conv-2')).rejects.toMatchObject({ status: 422 });
  });
});

describe('ghi: việc của AI', () => {
  it('đặt lịch: dryRun chỉ kiểm; làm thật → lịch (source ai, giao người phụ trách) + agent_actions + nhật ký "Trợ lý AI" + socket', async () => {
    const emit = vi.fn();
    expect(await runAgentAction(act('create_appointment', APPT, { dryRun: true }), { now: NOW, emit })).toEqual({ actionId: null, status: 'valid', summary: 'Đặt lịch gọi điện 15:00 09/12/2026: Gọi lại tư vấn khoá AI' });
    expect(w.appts).toEqual([]);
    expect(w.actions).toEqual([]);

    const r = await runAgentAction(act('create_appointment', APPT), { now: NOW, emit });
    expect(r.status).toBe('done');
    expect(w.appts).toEqual([expect.objectContaining({ contactId: 'ct-1', assignedUserId: 'u-sale', source: 'ai', status: 'scheduled', appointmentTime: '15:00', appointmentDate: new Date('2026-12-09T08:00:00Z') })]);
    expect(w.actions[0]).toMatchObject({ tool: 'create_appointment', status: 'done', contactId: 'ct-1', agentRunId: RUN, result: { appointmentId: w.appts[0].id } });
    expect(activity).toEqual([expect.objectContaining({ botName: AI_ACTOR, action: 'appointment_create', entityId: 'ct-1', details: expect.objectContaining({ agentRunId: RUN }) })]);
    expect(emit).toHaveBeenCalledWith(ORG, 'agent:action', expect.objectContaining({ actionId: r.actionId, status: 'done' }));

    // Cùng lượt gọi lại (bộ AI chạy lại) → duplicate, không tạo thêm. Lượt khác cùng giờ → trùng lịch.
    expect(await runAgentAction(act('create_appointment', APPT), { now: NOW })).toMatchObject({ status: 'duplicate', actionId: r.actionId });
    await expect(runAgentAction(act('create_appointment', APPT, { agentRunId: RUN2 }), { now: NOW })).rejects.toMatchObject({ status: 422, message: expect.stringContaining('đúng giờ này') });
    expect(w.appts).toHaveLength(1);
    // Lượt của hội thoại khác dùng lại id lượt → từ chối.
    await expect(runAgentAction(act('create_appointment', APPT, { conversationId: 'conv-9' }), { now: NOW })).rejects.toMatchObject({ status: 422 });
  });

  it('đặt lịch: giờ đã qua / quá 90 ngày / ngày không có thật → 422', async () => {
    for (const input of [{ ...APPT, date: '2026-12-08', time: '09:00' }, { ...APPT, date: '2027-04-01' }, { ...APPT, date: '2026-02-30' }]) {
      await expect(runAgentAction(act('create_appointment', input, { dryRun: true }), { now: NOW })).rejects.toMatchObject({ status: 422 });
    }
  });

  it('đổi trạng thái: chỉ tiến lên; lùi / kết thúc / không có → 422 kèm danh sách được phép; tên không phân biệt hoa thường', async () => {
    w.contacts[0].statusId = 's-care';
    await expect(runAgentAction(act('set_status', { status: 'Mới' }), { now: NOW })).rejects.toMatchObject({ status: 422, message: expect.stringContaining('Hẹn tư vấn') });
    await expect(runAgentAction(act('set_status', { status: 'Đã chốt' }), { now: NOW })).rejects.toMatchObject({ status: 422 });
    const r = await runAgentAction(act('set_status', { status: '  hẹn TƯ VẤN ' }), { now: NOW });
    expect(r).toMatchObject({ status: 'done', summary: 'Đổi trạng thái khách: Quan tâm → Hẹn tư vấn' });
    expect(w.contacts[0].statusId).toBe('s-appt');
    expect(activity[0]).toMatchObject({ action: 'status_change', botName: AI_ACTOR, details: expect.objectContaining({ old: 's-care', new: 's-appt' }) });
    w.contacts[0].statusId = 's-won';
    await expect(runAgentAction(act('set_status', { status: 'Hẹn tư vấn' }, { agentRunId: RUN2 }), { now: NOW })).rejects.toMatchObject({ message: expect.stringContaining('kết thúc') });
  });

  it('gắn tag: chỉ tag có sẵn (không lưu trữ, không Zalo quản), chỉ thêm, không trùng', async () => {
    await expect(runAgentAction(act('add_tags', { tags: ['tag mới'] }), { now: NOW })).rejects.toMatchObject({ status: 422 });
    await expect(runAgentAction(act('add_tags', { tags: ['cũ'] }), { now: NOW })).rejects.toMatchObject({ status: 422 });
    await expect(runAgentAction(act('add_tags', { tags: ['zalo-tag'] }), { now: NOW })).rejects.toMatchObject({ status: 422 });
    const r = await runAgentAction(act('add_tags', { tags: ['CEO', 'khoá AI'] }), { now: NOW });
    expect(r).toMatchObject({ status: 'done', summary: 'Gắn tag: ceo, khoá AI' });
    expect(w.contacts[0].tags).toEqual(['vip', 'auto:lead', 'ceo', 'khoá AI']);
    expect(activity.map((a) => a.details.tag)).toEqual(['ceo', 'khoá AI']);
  });

  it('đơn nháp: chỉ ĐỀ XUẤT (proposed), không đổi gì; nhân viên xác nhận / bỏ; bấm lại → duplicate; đã quyết → 409', async () => {
    const emit = vi.fn();
    const r = await runAgentAction(act('draft_order', { items: [{ name: 'AI Business System', quantity: 2, unitPriceVnd: 15_900_000 }], note: 'khách lấy 2 vé' }), { now: NOW, emit });
    expect(r).toMatchObject({ status: 'proposed', summary: 'Đề xuất đơn nháp: 2 × AI Business System (15.900.000đ) — tổng 31.800.000đ — khách lấy 2 vé' });
    expect(w.actions[0]).toMatchObject({ status: 'proposed', result: { totalVnd: 31_800_000 } });
    expect(activity).toEqual([expect.objectContaining({ action: 'order_draft_propose', category: 'automation', botName: AI_ACTOR })]);
    expect(emit).toHaveBeenCalledWith(ORG, 'agent:action', expect.objectContaining({ status: 'proposed' }));

    const user = { id: 'u-sale', orgId: ORG, role: 'member' };
    expect(await decideAgentAction(r.actionId!, 'confirm', user, { now: NOW })).toEqual({ id: r.actionId, status: 'confirmed', result: 'updated' });
    expect(w.actions[0]).toMatchObject({ status: 'confirmed', decidedBy: 'u-sale', decidedAt: NOW });
    expect(await decideAgentAction(r.actionId!, 'confirm', user)).toMatchObject({ result: 'duplicate' });
    await expect(decideAgentAction(r.actionId!, 'dismiss', user)).rejects.toMatchObject({ status: 409 });
    await expect(decideAgentAction(r.actionId!, 'dismiss', { ...user, orgId: 'org-2' })).rejects.toMatchObject({ status: 404 });
  });

  it('chạy bóng: chỉ ghi agent_actions "shadow", KHÔNG đổi gì, không nhật ký / socket; danh sách mặc định không có bóng', async () => {
    const emit = vi.fn();
    const r = await runAgentAction(act('create_appointment', APPT, { shadow: true }), { now: NOW, emit });
    expect(r.status).toBe('shadow');
    expect(w.appts).toEqual([]);
    expect(activity).toEqual([]);
    expect(emit).not.toHaveBeenCalled();
    await runAgentAction(act('add_tags', { tags: ['ceo'] }), { now: NOW });
    const user = { id: 'u-admin', orgId: ORG, role: 'admin' };
    expect((await listAgentActions(user, {})).map((a: any) => a.tool)).toEqual(['add_tags']);
    expect((await listAgentActions(user, { status: 'shadow' })).map((a: any) => a.tool)).toEqual(['create_appointment']);
  });

  it('hai lần làm thật chạy song song cùng lượt × công cụ → lần sau thua khoá unique → duplicate', async () => {
    const realFind = db.agentAction.findUnique;
    let first = true;
    db.agentAction.findUnique = async (q: any) => (first ? ((first = false), null) : realFind(q));
    w.actions.push({ id: 'a-prev', agentRunId: RUN, tool: 'add_tags', conversationId: 'conv-1', summary: 'Gắn tag: ceo', status: 'done' });
    expect(await runAgentAction(act('add_tags', { tags: ['ceo'] }), { now: NOW })).toEqual({ actionId: 'a-prev', status: 'duplicate', summary: 'Gắn tag: ceo' });
  });
});

describe('kiểm dữ liệu vào (route nội bộ)', () => {
  it('nhận đúng; sai công cụ / thiếu trường / quá giới hạn → lỗi; agentRunId viết thường', () => {
    const ok = validateActionInput({ conversationId: 'conv-1', agentRunId: RUN.toUpperCase(), tool: 'add_tags', input: { tags: ['a'] } });
    expect(ok).toMatchObject({ ok: true, value: { agentRunId: RUN, dryRun: false, shadow: false } });
    for (const bad of [
      { conversationId: 'conv-1', agentRunId: RUN, tool: 'delete_contact', input: {} },
      { conversationId: 'conv-1', agentRunId: 'x', tool: 'add_tags', input: { tags: ['a'] } },
      { conversationId: 'conv-1', agentRunId: RUN, tool: 'add_tags', input: { tags: ['a', 'b', 'c', 'd'] } },
      { conversationId: 'conv-1', agentRunId: RUN, tool: 'create_appointment', input: { date: '9/12', type: 'call', title: 'x' } },
      { conversationId: 'conv-1', agentRunId: RUN, tool: 'draft_order', input: { items: [] } },
    ]) expect(validateActionInput(bad).ok).toBe(false);
  });
});

describe('route', () => {
  const TOKEN = 'test-token';
  const H = { 'x-opc-internal-token': TOKEN, 'content-type': 'application/json' };
  const perm = { allow: false };
  async function app() {
    process.env.OPC_INTERNAL_TOKEN = TOKEN;
    const a = Fastify();
    perm.allow = false;
    // Luật quyền giả (app.policy của ZL CRM): nhân viên u-sale xem được khách ct-1 khi bật.
    a.decorate('policy', { check: async (action: string, c: any) => perm.allow && action === 'contact.view' && c.resourceId === 'ct-1' && c.userId === 'u-sale' });
    await a.register(agentBridgeRoutes);
    await a.register(agentActionRoutes);
    return a;
  }

  it('nội bộ: token + loopback; hồ sơ / SĐT; việc ghi 400 / 201 / 200 duplicate / 422 / 404', async () => {
    const a = await app();
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/tools/profile/conv-1' })).statusCode).toBe(401);
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/tools/phones/conv-1', headers: H, remoteAddress: '10.0.0.5' })).statusCode).toBe(403);
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/tools/profile/conv-1', headers: H })).json()).toMatchObject({ phoneMasked: '0912***678' });
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/tools/phones/conv-1', headers: H })).json()).toEqual({ phones: ['0912345678', '0903111222', '84988777666'] });
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/tools/profile/conv-x', headers: H })).statusCode).toBe(404);

    const post = (body: unknown) => a.inject({ method: 'POST', url: '/api/internal/agent/actions', headers: H, payload: JSON.stringify(body) });
    expect((await post({ conversationId: 'conv-1', agentRunId: RUN, tool: 'x', input: {} })).statusCode).toBe(400);
    expect((await post(act('add_tags', { tags: ['ceo'] }, { dryRun: true }))).json()).toMatchObject({ status: 'valid' });
    const made = await post(act('add_tags', { tags: ['ceo'] }));
    expect(made.statusCode).toBe(201);
    expect((await post(act('add_tags', { tags: ['ceo'] }))).statusCode).toBe(200);
    expect((await post(act('add_tags', { tags: ['không có'] }, { agentRunId: RUN2 }))).statusCode).toBe(422);
    expect((await post(act('add_tags', { tags: ['ceo'] }, { conversationId: 'conv-x', agentRunId: RUN2 }))).statusCode).toBe(404);
    await a.close();
  });

  it('nhân viên: cần đăng nhập; nhân viên thường phải chọn hội thoại + xem được khách; admin xem cả tổ chức; xác nhận đơn nháp', async () => {
    const a = await app();
    const r = await runAgentAction(act('draft_order', { items: [{ name: 'ABS', quantity: 1 }] }), { now: NOW });
    const admin = { 'x-test-user': JSON.stringify({ id: 'u-admin', orgId: ORG, role: 'admin' }) };
    const member = { 'x-test-user': JSON.stringify({ id: 'u-sale', orgId: ORG, role: 'member' }), 'content-type': 'application/json' };
    w.conv[0].id = '11111111-1111-4111-8111-111111111111';
    w.actions[0].conversationId = w.conv[0].id;
    const cid = w.conv[0].id;
    expect((await a.inject({ method: 'GET', url: '/api/v1/agent-actions' })).statusCode).toBe(401);
    expect((await a.inject({ method: 'GET', url: '/api/v1/agent-actions', headers: admin })).json().actions).toHaveLength(1);
    expect((await a.inject({ method: 'GET', url: '/api/v1/agent-actions', headers: member })).statusCode).toBe(403);
    expect((await a.inject({ method: 'GET', url: '/api/v1/agent-actions?status=shadow', headers: admin })).statusCode).toBe(400);
    // Luật quyền không cho xem khách → như không có hội thoại.
    expect((await a.inject({ method: 'GET', url: `/api/v1/agent-actions?conversationId=${cid}`, headers: member })).statusCode).toBe(404);
    perm.allow = true;
    expect((await a.inject({ method: 'GET', url: `/api/v1/agent-actions?conversationId=${cid}`, headers: member })).json().actions).toHaveLength(1);
    const ok = await a.inject({ method: 'POST', url: `/api/v1/agent-actions/${r.actionId}/confirm`, headers: member, payload: '{}' });
    expect(ok.json()).toMatchObject({ status: 'confirmed', result: 'updated' });
    expect((await a.inject({ method: 'POST', url: `/api/v1/agent-actions/${r.actionId}/dismiss`, headers: member, payload: '{}' })).statusCode).toBe(409);
    expect((await a.inject({ method: 'POST', url: '/api/v1/agent-actions/abc/confirm', headers: member, payload: '{}' })).statusCode).toBe(400);
    await a.close();
  });
});
