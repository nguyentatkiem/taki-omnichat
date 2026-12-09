/**
 * conversation-ai.test.ts — GĐ3 bước 10: dữ liệu giao diện chat (ADR 0012) — phân tab, trạng thái AI từng dòng,
 * tắt AI / Trả lại cho AI / Xong, ngăn "Vì sao AI trả lời vậy", báo AI trả lời sai, route. DB giả trong bộ nhớ.
 * Điều kiện lọc Prisma thật (AND/OR, đếm, DISTINCT ON) chạy ở bản thử trên Postgres (scratchpad run10.sh).
 */
import Fastify from 'fastify';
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
  aiStateOf, aiRowStates, guardChecklistOf, handlingFilter, tabOf, rowInputOf, runDetailOf, setHandling, conversationAi, agentRunDetail, flagAgentRun,
  COMPOSING_WINDOW_MS,
} = await import('../../src/modules/agent-bridge/conversation-ai.js');
const { conversationAiRoutes } = await import('../../src/modules/agent-bridge/conversation-ai-routes.js');

const NOW = new Date('2026-12-08T03:00:00.000Z');
const ORG = 'org-1';
const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const RUN = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const H1 = '33333333-3333-4333-8333-333333333333';
const ADMIN = { id: 'u-admin', orgId: ORG, role: 'admin' };
const SALE = { id: 'u-sale', orgId: ORG, role: 'member' };
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);

describe('phân tab', () => {
  it('handlingFilter: 3 tab, giá trị lạ → không lọc', () => {
    expect(handlingFilter('human')).toEqual({ handledBy: 'human' });
    expect(handlingFilter('done')).toEqual({ handledBy: 'done', isReplied: true });
    expect(handlingFilter('ai')).toEqual({ OR: [{ handledBy: null }, { handledBy: { notIn: ['human', 'done'] } }, { handledBy: 'done', isReplied: false }] });
    expect(handlingFilter('')).toBeNull();
    expect(handlingFilter('xyz')).toBeNull();
    expect(handlingFilter(undefined)).toBeNull();
  });

  it('tabOf: "Xong" mà khách nhắn lại → về tab AI; hội thoại cũ (rỗng) → AI', () => {
    expect(tabOf({ handledBy: null, isReplied: true })).toBe('ai');
    expect(tabOf({ handledBy: 'ai', isReplied: false })).toBe('ai');
    expect(tabOf({ handledBy: 'human', isReplied: false })).toBe('human');
    expect(tabOf({ handledBy: 'done', isReplied: true })).toBe('done');
    expect(tabOf({ handledBy: 'done', isReplied: false })).toBe('ai');
  });

  it('rowInputOf: tin cuối của khách mới tính là tin đến', () => {
    expect(rowInputOf({ id: C1, handledBy: null, isReplied: false, threadType: 'user', messages: [{ senderType: 'contact', sentAt: ago(1) }] }).lastInboundAt).toEqual(ago(1));
    expect(rowInputOf({ id: C1, isReplied: true, threadType: 'user', messages: [{ senderType: 'self', sentAt: ago(1) }] })).toMatchObject({ handledBy: null, lastInboundAt: null });
  });
});

describe('aiStateOf — trạng thái AI trên từng dòng', () => {
  const row = (o: Partial<Parameters<typeof aiStateOf>[0]> = {}) => ({ id: C1, handledBy: null, isReplied: false, threadType: 'user', lastInboundAt: ago(2), ...o });
  const live = { aiLive: true };

  it('đã chuyển người: lý do, hạn, quá hạn khi chưa ai nhận', () => {
    const s = aiStateOf(row({ handledBy: 'human' }), { ...live, handoff: { id: H1, reason: 'complaint', slaDueAt: ago(5), acceptedAt: null } }, NOW);
    expect(s).toMatchObject({ state: 'handoff', tab: 'human', handoffId: H1, reasonText: 'Khiếu nại', overdue: true, accepted: false });
    const ok = aiStateOf(row({ handledBy: 'human' }), { ...live, handoff: { id: H1, reason: 'complaint', slaDueAt: ago(5), acceptedAt: ago(6) } }, NOW);
    expect(ok).toMatchObject({ overdue: false, accepted: true });
  });

  it('người đang lo (tắt AI, không có chuyển người) · xong', () => {
    expect(aiStateOf(row({ handledBy: 'human' }), live, NOW)).toEqual({ state: 'human', tab: 'human' });
    expect(aiStateOf(row({ handledBy: 'done', isReplied: true }), live, NOW)).toEqual({ state: 'done', tab: 'done' });
  });

  it('chờ duyệt: có nháp AI đang chờ, kèm độ tự tin của đúng lượt đó', () => {
    const s = aiStateOf(row(), { ...live, draft: { id: RUN }, run: { id: RUN, status: 'drafted', confidence: 0.92, createdAt: ago(1) } }, NOW);
    expect(s).toEqual({ state: 'awaiting', tab: 'ai', runId: RUN, confidence: 0.92 });
  });

  it('AI đã trả lời: lượt sent mới hơn tin khách; khách nhắn tiếp → không còn', () => {
    const run = { id: RUN, status: 'sent', confidence: 0.9, createdAt: ago(1) };
    expect(aiStateOf(row({ isReplied: true }), { ...live, run }, NOW)).toMatchObject({ state: 'sent', runId: RUN });
    expect(aiStateOf(row({ lastInboundAt: ago(0.5) }), { ...live, run }, NOW)).toEqual({ state: 'composing', tab: 'ai' });
  });

  it('đang soạn: chỉ khi AI bật thật, tin 1-1 chưa trả lời, chưa có lượt sau tin khách, trong 10 phút', () => {
    expect(aiStateOf(row(), live, NOW)).toEqual({ state: 'composing', tab: 'ai' });
    expect(aiStateOf(row(), { aiLive: false }, NOW)).toBeNull();
    expect(aiStateOf(row({ threadType: 'group' }), live, NOW)).toBeNull();
    expect(aiStateOf(row({ isReplied: true }), live, NOW)).toBeNull();
    expect(aiStateOf(row({ lastInboundAt: new Date(NOW.getTime() - COMPOSING_WINDOW_MS - 1) }), live, NOW)).toBeNull();
    expect(aiStateOf(row(), { ...live, run: { id: RUN, status: 'skipped', confidence: null, createdAt: ago(1) } }, NOW)).toBeNull();
  });
});

// ── DB giả ──

interface World { conv: any[]; handoffs: any[]; drafts: any[]; runs: any[]; settings: any | null; users: any[]; access: any[]; feedback: any[] }
let w: World;
const idIn = (where: any): string[] | null => {
  // Tìm điều kiện id trong cây AND (conversationScope + { id }).
  if (!where || typeof where !== 'object') return null;
  if (typeof where.id === 'string') return [where.id];
  for (const x of where.AND ?? []) { const r = idIn(x); if (r) return r; }
  return null;
};
const memberAllowed = (where: any, c: any): boolean => {
  // memberScope: { OR: [{ zaloAccountId: { in } }, ...] } nằm trong AND của phạm vi.
  const walk = (x: any): boolean => {
    if (!x || typeof x !== 'object') return true;
    if (Array.isArray(x.AND)) return x.AND.every(walk);
    if (Array.isArray(x.OR) && x.OR[0]?.zaloAccountId?.in) return x.OR[0].zaloAccountId.in.includes(c.zaloAccountId);
    return true;
  };
  return walk(where);
};
const pick = (row: any, select: any) => (select ? Object.fromEntries(Object.keys(select).filter((k) => k !== 'messages').map((k) => [k, row[k]])) : row);

function world(over: Partial<World> = {}) {
  w = {
    conv: [
      { id: C1, orgId: ORG, handledBy: null, isReplied: false, threadType: 'user', channelType: 'webchat', zaloAccountId: 'za-1', lastIn: ago(2) },
      { id: C2, orgId: ORG, handledBy: 'human', isReplied: false, threadType: 'user', channelType: 'zalo_personal', zaloAccountId: 'za-2', lastIn: ago(30) },
    ],
    handoffs: [{ id: H1, orgId: ORG, conversationId: C2, reason: 'negative_sentiment', summary: '- Khách bực vì giao chậm', slaDueAt: ago(-10), acceptedAt: null, resolvedAt: null, toUserId: 'u-sale', agentRunId: null, createdAt: ago(5) }],
    drafts: [],
    runs: [],
    feedback: [],
    settings: { enabled: true, shadowMode: false },
    users: [{ id: 'u-sale', orgId: ORG, fullName: 'Chị Lan' }, { id: 'u-admin', orgId: ORG, fullName: 'Anh Kiểm' }],
    access: [{ userId: 'u-sale', zaloAccountId: 'za-2' }],
    ...over,
  };
  activity.length = 0;
  Object.assign(db, {
    agentSettings: { findUnique: async () => w.settings },
    zaloAccountAccess: { findMany: async ({ where }: any) => w.access.filter((a) => a.userId === where.userId) },
    channelAccountAccess: { findMany: async () => [] },
    conversation: {
      findFirst: async ({ where, select }: any) => {
        const ids = idIn(where);
        const c = w.conv.find((x) => ids?.includes(x.id) && memberAllowed(where, x));
        if (!c) return null;
        return { ...pick(c, select), messages: [{ senderType: c.isReplied ? 'self' : 'contact', sentAt: c.lastIn }] };
      },
      update: async ({ where, data }: any) => { const c = w.conv.find((x) => x.id === where.id); Object.assign(c, data); return c; },
    },
    handoff: {
      findFirst: async ({ where, select }: any) => {
        const h = w.handoffs.find((x) => (!where.id || x.id === where.id) && (!where.conversationId || x.conversationId === where.conversationId)
          && (!('resolvedAt' in where) || x.resolvedAt === where.resolvedAt) && (!where.orgId || x.orgId === where.orgId));
        return h ? pick(h, select) : null;
      },
      findMany: async ({ where }: any) => w.handoffs.filter((h) => where.conversationId.in.includes(h.conversationId) && h.resolvedAt === null),
      updateMany: async ({ where, data }: any) => {
        const h = w.handoffs.find((x) => x.id === where.id && x.resolvedAt === null);
        if (!h) return { count: 0 };
        Object.assign(h, data);
        return { count: 1 };
      },
    },
    autoReplyDraft: { findMany: async ({ where }: any) => w.drafts.filter((d) => where.conversationId.in.includes(d.conversationId) && d.state === 'pending' && d.provider === 'omnichat') },
    agentRun: { findFirst: async ({ where }: any) => w.runs.find((r) => r.id === where.id && r.orgId === where.orgId) ?? null },
    aiFeedback: { create: async ({ data }: any) => { w.feedback.push(data); return data; } },
    user: { findFirst: async ({ where }: any) => w.users.find((u) => u.id === where.id) ?? null },
    $transaction: async (ops: any[]) => Promise.all(ops),
  });
}

const latestRuns = async (ids: string[]) => {
  const out = new Map<string, any>();
  for (const r of [...w.runs].filter((x) => !x.shadow).sort((a, b) => b.createdAt - a.createdAt)) if (ids.includes(r.conversationId) && !out.has(r.conversationId)) out.set(r.conversationId, r);
  return [...out.values()];
};

const RUN_ROW = {
  id: RUN, orgId: ORG, conversationId: C1, agent: 'omnichat:sales:tu-van', intent: 'hoi_gia', confidence: 0.92, model: 'claude-opus-5-5',
  promptTokens: 1000, completionTokens: 240, latencyMs: 1800, costUsd: '0.012345', draftText: 'Dạ khoá AI giá 4.990.000đ ạ', finalText: null,
  status: 'drafted', shadow: false, reviewedBy: null, reviewedAt: null, createdAt: ago(1),
  sources: [{ docId: 'd1', chunkId: 'c1', title: 'Bảng giá 2026' }, { docId: 'd1', chunkId: 'c2', title: 'Bảng giá 2026' }],
  toolsCalled: [{ name: 'search_knowledge', ok: true, status: 'read', detail: '2 đoạn' }, { name: 'add_tags', ok: true, status: 'done', detail: 'Gắn tag "khoá AI"' }],
  guardrailHits: [
    { rule: 'knowledge', action: 'allow', detail: 'search:2:hits=2' },
    { rule: 'format', action: 'rewrite', detail: 'bỏ markdown / ngoặc kép' },
    { rule: 'delivery', action: 'block', detail: 'draft:autonomy_0,intent_not_enabled' },
  ],
};

beforeEach(() => world());

describe('aiRowStates', () => {
  it('ghép chuyển người / nháp / lượt mới nhất cho từng dòng', async () => {
    w.drafts.push({ id: RUN, conversationId: C1, state: 'pending', provider: 'omnichat' });
    w.runs.push({ ...RUN_ROW });
    const m = await aiRowStates(ORG, w.conv.map((c) => ({ id: c.id, handledBy: c.handledBy, isReplied: c.isReplied, threadType: c.threadType, lastInboundAt: c.lastIn })), { now: () => NOW, latestRuns });
    expect(m.get(C1)).toMatchObject({ state: 'awaiting', runId: RUN, confidence: 0.92 });
    expect(m.get(C2)).toMatchObject({ state: 'handoff', reasonText: 'Khách bức xúc, cần gấp', overdue: false });
  });

  it('bộ AI chưa từng cài + không dòng nào có handled_by → không truy vấn thêm', async () => {
    w.settings = null;
    const spy = vi.fn(latestRuns);
    const m = await aiRowStates(ORG, [{ id: C1, handledBy: null, isReplied: false, threadType: 'user', lastInboundAt: ago(1) }], { latestRuns: spy });
    expect(m.size).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('AI chạy bóng → không bao giờ "đang soạn"', async () => {
    w.settings = { enabled: true, shadowMode: true };
    const m = await aiRowStates(ORG, [{ id: C1, handledBy: null, isReplied: false, threadType: 'user', lastInboundAt: ago(1) }], { now: () => NOW, latestRuns });
    expect(m.get(C1)).toBeUndefined();
  });
});

describe('setHandling — tắt AI · Trả lại cho AI · Xong', () => {
  const emits: any[] = [];
  const emit = (orgId: string, event: string, payload: any) => emits.push({ event, payload });
  beforeEach(() => { emits.length = 0; });

  it('tắt AI cho hội thoại này: handled_by = human, ghi nhật ký, phát socket', async () => {
    const r = await setHandling(C1, 'human', ADMIN, { emit, now: () => NOW });
    expect(r).toEqual({ conversationId: C1, handledBy: 'human', handoffResolved: false });
    expect(w.conv[0].handledBy).toBe('human');
    expect(activity[0]).toMatchObject({ action: 'ai_handling_change', userId: 'u-admin', details: { from: null, to: 'human' } });
    expect(emits.map((e) => e.event)).toEqual(['conversation:handling']);
  });

  it('bấm lại cùng trạng thái → không ghi gì thêm', async () => {
    await setHandling(C2, 'human', ADMIN, { emit });
    expect(activity).toHaveLength(0);
    expect(emits).toHaveLength(0);
  });

  it('Trả lại cho AI khi đang có chuyển người → đóng chuyển người (bước 7), handled_by = ai', async () => {
    const r = await setHandling(C2, 'ai', SALE, { emit, now: () => NOW });
    expect(r.handoffResolved).toBe(true);
    expect(w.handoffs[0]).toMatchObject({ resolvedAt: NOW, resolvedBy: 'u-sale' });
    expect(w.conv[1].handledBy).toBe('ai');
    expect(emits.map((e) => e.event)).toEqual(['handoff:updated', 'conversation:handling']);
  });

  it('Xong: đóng hội thoại', async () => {
    await setHandling(C1, 'done', ADMIN, { emit });
    expect(w.conv[0].handledBy).toBe('done');
  });

  it('nhân viên không có quyền nick → 404; việc đã giao người khác → 403', async () => {
    await expect(setHandling(C1, 'human', SALE)).rejects.toMatchObject({ status: 404 });
    w.handoffs[0].toUserId = 'u-other';
    await expect(setHandling(C2, 'done', SALE)).rejects.toMatchObject({ status: 403 });
    expect(w.conv[1].handledBy).toBe('human');
  });
});

describe('conversationAi — đầu khung chat', () => {
  it('trả tab, AI bật?, chuyển người (người nhận, của mình?)', async () => {
    const r = await conversationAi(C2, SALE, { now: () => NOW, latestRuns });
    expect(r).toMatchObject({
      tab: 'human', handledBy: 'human', ai: { enabled: true, shadow: false },
      handoff: { id: H1, reasonText: 'Khách bức xúc, cần gấp', toUserName: 'Chị Lan', mine: true, overdue: false, summary: '- Khách bực vì giao chậm' },
      state: { state: 'handoff' },
    });
  });
});

describe('ngăn "Vì sao AI trả lời vậy"', () => {
  it('guardChecklistOf: lượt qua lớp kiểm tra → đủ mục, mục bị chặn = fail, bị sửa = fixed; chưa kiểm tra → rỗng', () => {
    expect(guardChecklistOf([])).toEqual([]);
    expect(guardChecklistOf([{ rule: 'knowledge', action: 'allow', detail: 'auto:2' }])).toEqual([]);
    const ok = guardChecklistOf([{ rule: 'delivery', action: 'allow', detail: 'auto_send' }]);
    expect(ok).toHaveLength(7);
    expect(ok.every((c) => c.state === 'ok')).toBe(true);
    const mixed = guardChecklistOf([
      { rule: 'price_mismatch', action: 'block', detail: 'giá "3tr" không khớp' },
      { rule: 'ai_identity', action: 'rewrite', detail: 'thêm câu nhận là AI' },
    ]);
    expect(mixed.find((c) => c.key === 'price')).toMatchObject({ state: 'fail', detail: 'giá "3tr" không khớp' });
    expect(mixed.find((c) => c.key === 'honest')).toMatchObject({ state: 'fixed' });
    expect(mixed.find((c) => c.key === 'links')).toMatchObject({ state: 'ok', detail: '' });
  });

  it('runDetailOf: bước, nguồn, kiểm duyệt, công cụ, lý do để nháp, tiền chỉ cho admin', () => {
    const d = runDetailOf(RUN_ROW, { showCost: false });
    expect(d).toMatchObject({
      agent: 'omnichat', skills: ['sales', 'tu-van'], intentText: 'hỏi giá', confidence: 0.92, statusText: 'Nháp chờ duyệt', tokens: 1240, latencyMs: 1800, costUsd: null,
      text: 'Dạ khoá AI giá 4.990.000đ ạ',
      sources: [{ docId: 'd1', title: 'Bảng giá 2026' }],
      deliveryReasons: ['kênh ở mức chỉ soạn nháp', 'ý định này chưa bật tự gửi'],
    });
    expect(d.steps).toEqual({
      classify: { done: true, text: 'Ý định: hỏi giá' },
      knowledge: { done: true, text: '2 đoạn liên quan · dùng 1 tài liệu' },
      compose: { done: true, text: 'claude-opus-5-5' },
      guard: { done: true, text: 'Đạt' },
    });
    expect(d.checks).toEqual([{ rule: 'format', action: 'rewrite', label: 'Bỏ định dạng thừa', detail: 'bỏ markdown / ngoặc kép' }]);
    expect(d.tools.map((t) => `${t.label}: ${t.statusText}`)).toEqual(['Tra kho tri thức: đã đọc', 'Gắn tag: đã làm']);
    expect(d.rationale).toContain('để nháp vì: kênh ở mức chỉ soạn nháp');
    expect(runDetailOf(RUN_ROW, { showCost: true }).costUsd).toBeCloseTo(0.012345);
  });

  it('bị chặn → bước kiểm duyệt không đạt; dữ liệu hỏng không vỡ', () => {
    const d = runDetailOf({ ...RUN_ROW, guardrailHits: [{ rule: 'price_mismatch', action: 'block', detail: 'giá "3tr" không khớp' }, 'rác', null], sources: 'x', toolsCalled: null }, { showCost: false });
    expect(d.steps.guard).toEqual({ done: false, text: '1 điểm bị chặn' });
    expect(d.checks[0].label).toBe('Giá không khớp bảng giá');
    expect(d.sources).toEqual([]);
    expect(d.tools).toEqual([]);
    expect(d.steps.knowledge).toEqual({ done: false, text: 'Không tra' });
    expect(runDetailOf({ ...RUN_ROW, status: 'handoff', draftText: null }, { showCost: false }).steps.compose).toEqual({ done: false, text: 'Không soạn — đã chuyển người' });
  });

  it('agentRunDetail: lượt chạy bóng → 404; nhân viên không xem được hội thoại → 404; người duyệt có tên', async () => {
    w.runs.push({ ...RUN_ROW, reviewedBy: 'u-admin', reviewedAt: ago(0) });
    expect((await agentRunDetail(RUN, ADMIN)).reviewedBy).toBe('Anh Kiểm');
    await expect(agentRunDetail(RUN, SALE)).rejects.toMatchObject({ status: 404 });
    w.runs[0].shadow = true;
    await expect(agentRunDetail(RUN, ADMIN)).rejects.toMatchObject({ status: 404 });
  });

  it('flagAgentRun: ghi nhật ký ai_reply_flagged kèm ghi chú (cắt 1000 ký tự)', async () => {
    w.runs.push({ ...RUN_ROW });
    expect(await flagAgentRun(RUN, 'x'.repeat(1200), ADMIN)).toEqual({ runId: RUN, flagged: true });
    expect(activity[0]).toMatchObject({ action: 'ai_reply_flagged', entityId: C1, details: { runId: RUN, intent: 'hoi_gia' } });
    expect(activity[0].details.note).toHaveLength(1000);
    // Lô 6: "Báo sai" cũng vào vòng học
    expect(w.feedback).toHaveLength(1);
    expect(w.feedback[0]).toMatchObject({ kind: 'flagged', runId: RUN, conversationId: C1, userId: ADMIN.id, orgId: ORG });
    expect(w.feedback[0].note).toHaveLength(1000);
  });
});

describe('route nhân viên', () => {
  async function app() {
    const a = Fastify();
    await a.register(conversationAiRoutes);
    return a;
  }
  const H = (u: any) => ({ 'x-test-user': JSON.stringify(u), 'content-type': 'application/json' });

  it('cần đăng nhập; id sai → 400; mode sai → 400', async () => {
    const a = await app();
    expect((await a.inject({ method: 'GET', url: `/api/v1/conversations/${C1}/ai` })).statusCode).toBe(401);
    expect((await a.inject({ method: 'GET', url: '/api/v1/conversations/abc/ai', headers: H(ADMIN) })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: `/api/v1/conversations/${C1}/handling`, headers: H(ADMIN), payload: { mode: 'off' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: `/api/v1/agent-runs/${RUN}/flag`, headers: H(ADMIN), payload: { note: 5 } })).statusCode).toBe(400);
  });

  it('POST handling → đổi + 200; GET agent-runs → chi tiết; lỗi quyền giữ mã', async () => {
    w.runs.push({ ...RUN_ROW });
    const a = await app();
    const r = await a.inject({ method: 'POST', url: `/api/v1/conversations/${C1}/handling`, headers: H(ADMIN), payload: { mode: 'human' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ conversationId: C1, handledBy: 'human', handoffResolved: false });
    const d = await a.inject({ method: 'GET', url: `/api/v1/agent-runs/${RUN}`, headers: H(ADMIN) });
    expect(d.json()).toMatchObject({ id: RUN, intentText: 'hỏi giá', costUsd: 0.012345 });
    expect((await a.inject({ method: 'GET', url: `/api/v1/agent-runs/${RUN}`, headers: H(SALE) })).statusCode).toBe(404);
  });
});

describe('handlingCounts', () => {
  it('đếm 3 tab + chuyển người + quá hạn; configured theo cài đặt bộ AI', async () => {
    const { handlingCounts } = await import('../../src/modules/agent-bridge/conversation-ai.js');
    const seen: any[] = [];
    const fake: any = {
      conversation: { count: async ({ where }: any) => { seen.push(where); return seen.length; } },
      handoff: { count: async ({ where }: any) => (where.slaDueAt ? 1 : 2) },
      agentSettings: { findUnique: async () => null },
    };
    const r = await handlingCounts(ADMIN, { channel: 'webchat', threadType: 'user' }, { db: fake, scope: { orgId: ORG }, now: () => NOW });
    expect(r).toEqual({ ai: 1, human: 2, done: 3, handoffs: 2, overdue: 1, configured: false, aiEnabled: false });
    expect(seen[1].AND).toEqual([{ orgId: ORG }, { zaloAccountId: null, channelType: 'webchat' }, { threadType: 'user' }, { handledBy: 'human' }]);
  });
});
