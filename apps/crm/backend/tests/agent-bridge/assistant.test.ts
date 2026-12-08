/**
 * assistant.test.ts — GĐ3 bước 11: cột "Trợ lý AI" (ADR 0013). DB giả trong bộ nhớ, bus giả (không Redis),
 * công cụ ghi bước 9 và chuyển người bước 7 được thay bằng hàm ghi lại (đã có test riêng).
 */
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
const activity = vi.hoisted(() => [] as any[]);
const calls = vi.hoisted(() => ({ actions: [] as any[], handoffs: [] as any[], handoffStatus: 'created' as string }));
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));
vi.mock('../../src/modules/activity/activity-logger.js', () => ({ logActivity: (x: any) => activity.push(x) }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));
vi.mock('../../src/modules/agent-bridge/agent-tools.js', () => ({
  runAgentAction: async (input: any) => {
    calls.actions.push(input);
    return { actionId: 'act-1', status: input.tool === 'draft_order' ? 'proposed' : 'done', summary: `${input.tool} ok` };
  },
}));
vi.mock('../../src/modules/agent-bridge/agent-handoff.js', () => ({
  HANDOFF_REASON_VI: { manual: 'Chuyển tay' },
  createHandoff: async (input: any, deps: any) => {
    calls.handoffs.push({ input, toUserId: deps.toUserId });
    return { handoffId: 'h-1', status: calls.handoffStatus, toUserId: deps.toUserId, slaDueAt: '2026-12-08T03:15:00.000Z' };
  },
  resolveHandoff: async () => ({}),
}));

const {
  validateAssistRequest, validateAssistResult, requestAssist, saveOrderDraft, saveAppointmentDraft, staffHandoff, handoffCandidates,
  resetAssistSlots, takeAssistSlot, AssistBusTimeout, ASSIST_AGENT, ASSIST_STATUS,
} = await import('../../src/modules/agent-bridge/assistant.js');
const { assistantRoutes } = await import('../../src/modules/agent-bridge/assistant-routes.js');

const NOW = new Date('2026-12-08T03:00:00.000Z');
const ORG = 'org-1';
const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const RUN = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ADMIN = { id: 'u-admin', orgId: ORG, role: 'admin' };
const SALE = { id: 'u-sale', orgId: ORG, role: 'member' };
const COST = { model: 'claude-haiku-5-5', inputTokens: 1500, outputTokens: 90, costUsd: 0.0021, latencyMs: 800 };

interface World { conv: any[]; runs: any[]; settings: any; users: any[]; access: any[]; handoffs: any[] }
let w: World;
const idIn = (where: any): string | null => {
  if (!where || typeof where !== 'object') return null;
  if (typeof where.id === 'string') return where.id;
  for (const x of where.AND ?? []) { const r = idIn(x); if (r) return r; }
  return null;
};
const memberOk = (where: any, c: any): boolean => {
  const walk = (x: any): boolean => {
    if (!x || typeof x !== 'object') return true;
    if (Array.isArray(x.AND)) return x.AND.every(walk);
    if (Array.isArray(x.OR) && x.OR[0]?.zaloAccountId?.in) return x.OR[0].zaloAccountId.in.includes(c.zaloAccountId);
    return true;
  };
  return walk(where);
};

function world(over: Partial<World> = {}) {
  w = {
    conv: [
      { id: C1, orgId: ORG, contactId: 'ct-1', threadType: 'user', zaloAccountId: 'za-1' },
      { id: C2, orgId: ORG, contactId: 'ct-2', threadType: 'user', zaloAccountId: 'za-2' },
    ],
    runs: [],
    settings: { enabled: true },
    users: [
      { id: 'u-admin', orgId: ORG, fullName: 'Anh Kiểm', role: 'admin', isActive: true },
      { id: 'u-sale', orgId: ORG, fullName: 'Chị Lan', role: 'member', isActive: true },
      { id: 'u-sale2', orgId: ORG, fullName: 'Anh Hùng', role: 'member', isActive: true },
    ],
    access: [{ userId: 'u-sale', zaloAccountId: 'za-1' }, { userId: 'u-sale2', zaloAccountId: 'za-2' }],
    handoffs: [],
    ...over,
  };
  activity.length = 0;
  calls.actions.length = 0;
  calls.handoffs.length = 0;
  calls.handoffStatus = 'created';
  resetAssistSlots();
  Object.assign(db, {
    agentSettings: { findUnique: async () => w.settings },
    zaloAccountAccess: { findMany: async ({ where }: any) => w.access.filter((a) => a.userId === where.userId) },
    channelAccountAccess: { findMany: async () => [] },
    conversation: {
      findFirst: async ({ where }: any) => {
        const id = idIn(where);
        return w.conv.find((c) => c.id === id && memberOk(where, c)) ?? null;
      },
    },
    agentRun: {
      create: async ({ data }: any) => { const r = { id: RUN, ...data }; w.runs.push(r); return { id: r.id }; },
      findUnique: async ({ where }: any) => w.runs.find((r) => r.id === where.id) ?? null,
    },
    user: {
      findMany: async ({ where }: any) => w.users.filter((u) => u.orgId === where.orgId && u.isActive),
      findUnique: async ({ where }: any) => w.users.find((u) => u.id === where.id) ?? null,
    },
    handoff: { update: async ({ where, data }: any) => { w.handoffs.push({ id: where.id, ...data }); return {}; } },
  });
}
beforeEach(() => world());

const okResult = (task = 'summary', extra: Record<string, unknown> = {}) => ({ ok: true, task, text: '- Khách hỏi học phí', reply: null, order: null, appointment: null, ...COST, ...extra });
const bus = (result: unknown, workers = 1) => {
  const jobs: any[] = [];
  return { jobs, workers: async () => workers, run: async (job: any) => { jobs.push(job); if (result instanceof Error) throw result; return result; } };
};

describe('validateAssistRequest', () => {
  it('việc hợp lệ; chỉ "Dịch" giữ text / ngôn ngữ; text được cắt khoảng trắng', () => {
    expect(validateAssistRequest({ task: 'summary', text: 'x', targetLang: 'en' })).toEqual({ task: 'summary' });
    expect(validateAssistRequest({ task: 'translate', text: '  Dạ  ', targetLang: 'en' })).toEqual({ task: 'translate', text: 'Dạ', targetLang: 'en' });
    expect(validateAssistRequest({ task: 'translate', text: '   ', targetLang: '' })).toEqual({ task: 'translate' });
  });
  it('sai → lỗi tiếng Việt', () => {
    expect(() => validateAssistRequest({ task: 'poem' })).toThrow('task phải là');
    expect(() => validateAssistRequest({ task: 'translate', targetLang: 'fr' })).toThrow('không hỗ trợ');
    expect(() => validateAssistRequest({ task: 'translate', text: 'a'.repeat(4001) })).toThrow('4.000');
    expect(() => validateAssistRequest(null)).toThrow();
  });
});

describe('requestAssist', () => {
  it('xếp job đúng hợp đồng, ghi tiền vào agent_runs (agent assistant), trả kết quả + runId', async () => {
    const b = bus(okResult());
    const r = await requestAssist(C1, { task: 'summary' }, ADMIN, { bus: b, now: () => NOW });
    expect(b.jobs[0]).toEqual({ orgId: ORG, conversationId: C1, task: 'summary', requestedBy: 'u-admin' });
    expect(r).toMatchObject({ ok: true, runId: RUN, text: '- Khách hỏi học phí' });
    expect(w.runs[0]).toMatchObject({ agent: ASSIST_AGENT, status: ASSIST_STATUS, intent: 'summary', costUsd: 0.0021, promptTokens: 1500, reviewedBy: 'u-admin', shadow: false });
    expect(activity.at(-1)).toMatchObject({ action: 'ai_assist_use', userId: 'u-admin', details: { task: 'summary', ok: true } });
  });

  it('gợi ý: lưu câu nên nhắn khách vào draftText', async () => {
    await requestAssist(C1, { task: 'next_step' }, ADMIN, { bus: bus(okResult('next_step', { text: 'Mời giữ chỗ', reply: 'Dạ em giữ chỗ ạ?' })) });
    expect(w.runs[0].draftText).toBe('Dạ em giữ chỗ ạ?');
  });

  it('lỗi không tốn tiền → không ghi lượt; lỗi đã tốn tiền → vẫn ghi', async () => {
    const r = await requestAssist(C1, { task: 'summary' }, ADMIN, { bus: bus({ ok: false, task: 'summary', reason: 'budget', message: 'Hết ngân sách', ...COST, costUsd: 0 }) });
    expect(r).toMatchObject({ ok: false, reason: 'budget', runId: null });
    expect(w.runs).toHaveLength(0);
    await requestAssist(C1, { task: 'summary' }, ADMIN, { bus: bus({ ok: false, task: 'summary', reason: 'bad_output', message: 'x', ...COST }) });
    expect(w.runs).toHaveLength(1);
  });

  it('AI chưa bật / chưa nối bus / bộ AI tắt / ngoài phạm vi → lỗi rõ, không xếp job', async () => {
    const b = bus(okResult());
    w.settings = null;
    await expect(requestAssist(C1, { task: 'summary' }, ADMIN, { bus: b })).rejects.toMatchObject({ status: 409 });
    w.settings = { enabled: true };
    await expect(requestAssist(C1, { task: 'summary' }, ADMIN, { bus: null })).rejects.toMatchObject({ status: 503 });
    await expect(requestAssist(C1, { task: 'summary' }, ADMIN, { bus: bus(okResult(), 0) })).rejects.toMatchObject({ status: 503, message: 'Bộ AI đang tắt — thử lại sau' });
    await expect(requestAssist(C2, { task: 'summary' }, SALE, { bus: b })).rejects.toMatchObject({ status: 404 });
    await expect(requestAssist(C1, { task: 'nope' }, ADMIN, { bus: b })).rejects.toMatchObject({ status: 400 });
    expect(b.jobs).toHaveLength(0);
  });

  it('bộ AI không trả kịp → 504; lỗi job → 502; kết quả sai hợp đồng → 502', async () => {
    await expect(requestAssist(C1, { task: 'summary' }, ADMIN, { bus: bus(new AssistBusTimeout('x')) })).rejects.toMatchObject({ status: 504 });
    await expect(requestAssist(C1, { task: 'summary' }, ADMIN, { bus: bus(new Error('boom')) })).rejects.toMatchObject({ status: 502 });
    await expect(requestAssist(C1, { task: 'summary' }, ADMIN, { bus: bus({ ok: true, task: 'summary', text: 'x' }) })).rejects.toMatchObject({ status: 502 });
    expect(w.runs).toHaveLength(0);
  });

  it('giới hạn 20 việc / 5 phút mỗi nhân viên', async () => {
    for (let i = 0; i < 20; i++) expect(takeAssistSlot('u-x', NOW.getTime())).toBe(true);
    expect(takeAssistSlot('u-x', NOW.getTime())).toBe(false);
    expect(takeAssistSlot('u-y', NOW.getTime())).toBe(true);
    expect(takeAssistSlot('u-x', NOW.getTime() + 5 * 60_000 + 1)).toBe(true);
  });

  it('validateAssistResult nhận kết quả đơn nháp hợp lệ', () => {
    const v = validateAssistResult(okResult('draft_order', { order: { items: [{ name: 'ABS', quantity: 1, unitPriceVnd: null }], note: '' } }));
    expect(v && v.ok && v.order?.items).toHaveLength(1);
  });
});

describe('lưu đơn / lịch nháp', () => {
  beforeEach(() => {
    w.runs.push({ id: RUN, conversationId: C1, agent: ASSIST_AGENT, intent: 'draft_order' });
  });

  it('đơn nháp → công cụ draft_order bước 9 (giá rỗng bỏ đi), nhật ký người bấm', async () => {
    const r = await saveOrderDraft(C1, { runId: RUN, items: [{ name: ' ABS ', quantity: 2, unitPriceVnd: 15900000 }, { name: 'Sách', quantity: 1, unitPriceVnd: null }], note: ' gấp ' }, ADMIN);
    expect(r).toMatchObject({ status: 'proposed' });
    expect(calls.actions[0]).toEqual({
      conversationId: C1, agentRunId: RUN, dryRun: false, shadow: false, tool: 'draft_order',
      input: { items: [{ name: 'ABS', quantity: 2, unitPriceVnd: 15900000 }, { name: 'Sách', quantity: 1 }], note: 'gấp' },
    });
    expect(activity.at(-1)).toMatchObject({ action: 'ai_assist_order_draft', userId: 'u-admin' });
  });

  it('lượt không khớp (khác hội thoại / khác việc) → 422; đơn rỗng → 400', async () => {
    await expect(saveOrderDraft(C2, { runId: RUN, items: [{ name: 'A', quantity: 1, unitPriceVnd: null }], note: '' }, ADMIN)).rejects.toMatchObject({ status: 422 });
    await expect(saveAppointmentDraft(C1, { runId: RUN, date: '2026-12-09', type: 'call', title: 'Gọi' }, ADMIN)).rejects.toMatchObject({ status: 422 });
    await expect(saveOrderDraft(C1, { runId: RUN, items: [], note: '' }, ADMIN)).rejects.toMatchObject({ status: 400 });
    await expect(saveOrderDraft(C1, { runId: 'x', items: [] }, ADMIN)).rejects.toMatchObject({ status: 400 });
    expect(calls.actions).toHaveLength(0);
  });

  it('lịch nháp → công cụ create_appointment bước 9 (kiểm giờ ở đó)', async () => {
    w.runs[0].intent = 'draft_appointment';
    await saveAppointmentDraft(C1, { runId: RUN, date: '2026-12-09', time: '15:00', type: 'call', title: ' Gọi tư vấn ', note: '' }, ADMIN);
    expect(calls.actions[0]).toMatchObject({ tool: 'create_appointment', input: { date: '2026-12-09', time: '15:00', type: 'call', title: 'Gọi tư vấn' } });
    await expect(saveAppointmentDraft(C1, { runId: RUN, date: '', type: 'call', title: 'x' }, ADMIN)).rejects.toMatchObject({ status: 400 });
    await expect(saveAppointmentDraft(C1, { runId: RUN, date: '2026-12-09', time: '9h', type: 'call', title: 'x' }, ADMIN)).rejects.toMatchObject({ status: 400 });
    await expect(saveAppointmentDraft(C1, { runId: RUN, date: '2026-12-09', type: 'zoom', title: 'x' }, ADMIN)).rejects.toMatchObject({ status: 400 });
  });
});

describe('Chuyển cho người', () => {
  it('người nhận: chỉ ai xem được hội thoại (member cần quyền nick)', async () => {
    const list = await handoffCandidates(C1, ADMIN);
    expect(list.map((u) => u.id)).toEqual(['u-admin', 'u-sale']);
  });

  it('giao đúng người chọn, lý do manual, tóm tắt ghi người chuyển', async () => {
    const r = await staffHandoff(C1, { toUserId: 'u-sale', note: 'Khách VIP' }, ADMIN);
    expect(r).toEqual({ handoffId: 'h-1', status: 'created', toUserId: 'u-sale', toUserName: 'Chị Lan' });
    expect(calls.handoffs[0]).toMatchObject({ toUserId: 'u-sale', input: { conversationId: C1, reason: 'manual', fromAgent: 'staff:u-admin', summary: 'Anh Kiểm chuyển cho Chị Lan: Khách VIP' } });
  });

  it('đang có chuyển người mở → giao lại người mới', async () => {
    calls.handoffStatus = 'already_open';
    const r = await staffHandoff(C1, { toUserId: 'u-sale' }, ADMIN);
    expect(r.status).toBe('reassigned');
    expect(w.handoffs[0]).toMatchObject({ id: 'h-1', toUserId: 'u-sale', acceptedAt: null });
  });

  it('người không xem được hội thoại / thiếu người nhận → lỗi', async () => {
    await expect(staffHandoff(C1, { toUserId: 'u-sale2' }, ADMIN)).rejects.toMatchObject({ status: 422 });
    await expect(staffHandoff(C1, {}, ADMIN)).rejects.toMatchObject({ status: 400 });
    expect(calls.handoffs).toHaveLength(0);
  });
});

describe('route', () => {
  async function app() {
    const a = Fastify();
    await a.register(assistantRoutes);
    return a;
  }
  it('đăng nhập bắt buộc; id sai → 400; Cài đặt AI chỉ owner / admin', async () => {
    const a = await app();
    expect((await a.inject({ method: 'POST', url: `/api/v1/conversations/${C1}/assist`, payload: { task: 'summary' } })).statusCode).toBe(401);
    const h = { 'x-test-user': JSON.stringify(SALE) };
    expect((await a.inject({ method: 'POST', url: '/api/v1/conversations/abc/assist', headers: h, payload: { task: 'summary' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-settings', headers: h })).statusCode).toBe(403);
    const c = await a.inject({ method: 'GET', url: `/api/v1/conversations/${C1}/handoff-candidates`, headers: h });
    expect(c.statusCode).toBe(200);
    expect(c.json().users.map((u: any) => u.id)).toEqual(['u-admin', 'u-sale']);
    expect((await a.inject({ method: 'POST', url: `/api/v1/conversations/${C2}/handoff`, headers: h, payload: { toUserId: 'u-admin' } })).statusCode).toBe(404);
  });
});
