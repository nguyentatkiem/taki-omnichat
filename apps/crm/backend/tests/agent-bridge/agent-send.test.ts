/**
 * agent-send.test.ts — GĐ3 bước 6: nháp AI lên thanh nháp + tự gửi (chốt chặn thứ hai ở ZL CRM).
 * DB giả, ngữ cảnh dựng bằng hàm thật, đường gửi giả. Không gọi mạng, không gửi gì thật.
 */
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));

const { buildAgentContext } = await import('../../src/modules/agent-bridge/agent-bridge-validate.js');
const { buildAgentPolicy } = await import('../../src/modules/agent-bridge/agent-policy.js');
const { sendAgentRun, sendBlockers, draftRunToBar, deliveryReasonsOf, draftRationale } = await import('../../src/modules/agent-bridge/agent-send.js');
const { agentBridgeRoutes } = await import('../../src/modules/agent-bridge/agent-bridge-routes.js');
const { ChannelSendRejected } = await import('../../src/modules/channels/channel-send.js');
const { AgentBridgeError } = await import('../../src/modules/agent-bridge/agent-bridge.js');

const NOW = new Date('2026-12-08T03:00:00.000Z'); // 10:00 VN
const RUN_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const settingsOn = { enabled: true, shadowMode: false, activeFrom: '08:00', activeTo: '21:00', humanHoldMinutes: 30, handoffSlaMinutes: 15, handoffOrderVnd: null, dailyBudgetUsd: 5, bannedPhrases: [] };
const intentsOn = [{ intent: 'chao_hoi', autoSend: true, minConfidence: 0.8 }];

function context(over: {
  conv?: Record<string, unknown>; account?: Record<string, unknown> | null; settings?: Record<string, unknown> | null;
  intents?: typeof intentsOn; msgs?: any[]; handoff?: unknown; consent?: string; now?: Date;
} = {}) {
  const conv = {
    id: 'conv-1', orgId: 'org-1', threadType: 'user', channelType: 'messenger', lastMessageAt: NOW, contactId: 'ct-1', handledBy: null,
    channelAccount: over.account === null ? null : { id: 'ca-fb', type: 'messenger', status: 'active', autonomyLevel: 1, ...over.account },
    ...over.conv,
  } as any;
  const msgs = over.msgs ?? [
    { id: 'm1', senderType: 'self', senderName: 'NV', content: 'Chào anh', contentType: 'text', sentAt: new Date('2026-12-07T09:00:00Z'), origin: 'human', sentVia: 'user', agentRunId: null, isDeleted: false },
    { id: 'm2', senderType: 'contact', senderName: 'A', content: 'Chào em', contentType: 'text', sentAt: new Date('2026-12-08T02:59:00Z'), origin: 'contact', sentVia: 'user', agentRunId: null, isDeleted: false },
  ];
  const family = { root: { id: 'ct-1', fullName: 'A', crmName: null, status: 'new', statusName: null, tags: [], leadScore: 0, assignedUserId: null, consentStatus: over.consent ?? 'implicit' }, contactId: 'ct-1', identities: [], otherConversations: [] } as any;
  const settings = over.settings === undefined ? settingsOn : over.settings;
  return buildAgentContext(conv, [...msgs].reverse(), family, { windowHours: 24, maxTextLength: 2000 }, over.now ?? NOW, {
    policy: buildAgentPolicy(settings as any, over.intents ?? intentsOn, over.now ?? NOW),
    openHandoff: (over.handoff as any) ?? null,
  });
}

const runRow = (over: Record<string, unknown> = {}) => ({
  id: RUN_ID, orgId: 'org-1', conversationId: 'conv-1', messageId: 'm2', agent: 'sales:lead-qualifier-taki', intent: 'chao_hoi',
  confidence: 0.9, model: 'claude-opus-5-5', draftText: 'Dạ em chào anh, anh cần em hỗ trợ gì ạ?', status: 'drafted', shadow: false,
  guardrailHits: [{ rule: 'delivery', action: 'allow', detail: 'auto_send' }], latencyMs: 1200, ...over,
});

/** DB giả: một lượt AI, thanh nháp, trạng thái đổi thật trong bộ nhớ. */
function fakeDb(run: Record<string, unknown> | null) {
  const state = { run: run ? { ...run } : null as any, drafts: [] as any[] };
  Object.assign(db, {
    agentRun: {
      findUnique: vi.fn(async () => (state.run ? { ...state.run } : null)),
      updateMany: vi.fn(async ({ where, data }: any) => {
        if (state.run && state.run.id === where.id && (!where.status || state.run.status === where.status)
          && (where.shadow === undefined || state.run.shadow === where.shadow)) { Object.assign(state.run, data); return { count: 1 }; }
        return { count: 0 };
      }),
      update: vi.fn(async ({ data }: any) => Object.assign(state.run, data)),
    },
    autoReplyDraft: {
      findUnique: vi.fn(async ({ where }: any) => state.drafts.find((d) => d.id === where.id) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const d of state.drafts) if (d.conversationId === where.conversationId && d.state === where.state) { Object.assign(d, data); count++; }
        return { count };
      }),
      create: vi.fn(async ({ data }: any) => { const d = { state: 'pending', createdAt: NOW, ...data }; state.drafts.push(d); return d; }),
    },
    conversation: { findUnique: vi.fn(async () => ({ contactId: 'ct-1' })) },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  });
  return state;
}

const sentMsg = (sendStatus = 'sent', extra: Record<string, unknown> = {}) => ({ id: RUN_ID, sendStatus, sendError: null, ...extra });

describe('thuần', () => {
  it('lý do nháp đọc từ guardrailHits; dòng "vì sao" tiếng Việt', () => {
    expect(deliveryReasonsOf([{ rule: 'pii_mask' }, { rule: 'delivery', action: 'block', detail: 'draft:shadow,autonomy_0' }])).toEqual(['shadow', 'autonomy_0']);
    expect(deliveryReasonsOf([{ rule: 'delivery', action: 'allow', detail: 'auto_send' }])).toEqual([]);
    expect(deliveryReasonsOf(null)).toEqual([]);
    expect(draftRationale({ intent: 'hoi_gia', confidence: 0.86, agent: 'sales:abs-sales-agent' }, ['autonomy_0', 'outside_hours', 'autonomy_0']))
      .toBe('Trợ lý AI (OmniChat) · ý định: hỏi giá · tự tin 86% · để nháp vì: kênh ở mức chỉ soạn nháp, ngoài giờ AI tự gửi');
    // GĐ3 bước 8: nguồn tri thức (không trùng)
    expect(draftRationale({ intent: 'hoi_gia', confidence: 0.9, agent: 'sales', sources: [{ docId: 'd1', title: 'Bảng giá' }, { docId: 'd1', chunkId: 'c2', title: 'Bảng giá' }, { docId: 'd2', title: 'FAQ' }, { docId: 'd3' }] }, []))
      .toBe('Trợ lý AI (OmniChat) · ý định: hỏi giá · tự tin 90% · nguồn: Bảng giá, FAQ');
  });

  it('đủ điều kiện → không có lý do chặn', () => {
    expect(sendBlockers(context(), runRow(), NOW)).toEqual([]);
  });

  it.each<[string, Parameters<typeof context>[0], Record<string, unknown>, string]>([
    ['Zalo cá nhân cấu hình sai (mức 2, ý định bật)', { conv: { channelType: 'zalo_personal' }, account: { type: 'zalo_personal', autonomyLevel: 2 } }, {}, 'zalo_personal_never_auto'],
    ['AI tắt', { settings: { ...settingsOn, enabled: false } }, {}, 'ai_off'],
    ['chưa có agent_settings (mặc định an toàn)', { settings: null }, {}, 'ai_off'],
    ['chạy bóng', { settings: { ...settingsOn, shadowMode: true } }, {}, 'shadow'],
    ['mức 0', { account: { autonomyLevel: 0 } }, {}, 'autonomy_0'],
    ['kênh tạm dừng', { account: { status: 'paused' } }, {}, 'channel_inactive'],
    ['ý định chưa bật', { intents: [] }, {}, 'intent_not_enabled'],
    ['dưới ngưỡng tự tin', {}, { confidence: 0.5 }, 'below_min_confidence'],
    ['ngoài giờ (22:00 VN)', { now: new Date('2026-12-08T15:00:00Z'), msgs: [{ id: 'm2', senderType: 'contact', senderName: 'A', content: 'x', contentType: 'text', sentAt: new Date('2026-12-08T14:59:00Z'), origin: 'contact', sentVia: 'user', agentRunId: null, isDeleted: false }] }, {}, 'outside_hours'],
    ['khách từ chối nhận tin', { consent: 'revoked' }, {}, 'consent_revoked'],
    ['nhân viên đang lo', { conv: { handledBy: 'human' } }, {}, 'human_handling'],
    ['đang chờ người', { handoff: { id: 'h', reason: 'complaint', createdAt: NOW } }, {}, 'open_handoff'],
  ])('%s → chặn tự gửi', (_n, over, run, reason) => {
    const now = over?.now ?? NOW;
    expect(sendBlockers(context(over), runRow(run), now)).toContain(reason);
  });
});

describe('sendAgentRun — chốt chặn thứ hai', () => {
  const emit = vi.fn();
  beforeEach(() => emit.mockClear());

  it('đủ điều kiện → giành quyền (approved) → gửi với origin=ai, agentRunId, id tin = id lượt → sent + finalText', async () => {
    const st = fakeDb(runRow());
    const send = vi.fn(async () => sentMsg('sent') as any);
    const r = await sendAgentRun(RUN_ID, { emit, send, loadContext: async () => context(), now: () => NOW });
    expect(r).toEqual({ runId: RUN_ID, status: 'sent', messageId: RUN_ID });
    expect(send).toHaveBeenCalledWith(
      { conversationId: 'conv-1', orgId: 'org-1', content: runRow().draftText, origin: 'ai', agentRunId: RUN_ID, messageId: RUN_ID },
      expect.objectContaining({ emit }),
    );
    expect(st.run).toMatchObject({ status: 'sent', finalText: runRow().draftText, reviewedBy: 'ai:auto' });
    expect(st.drafts).toHaveLength(0);
    expect(emit).toHaveBeenCalledWith('org-1', 'agent:run', { conversationId: 'conv-1', runId: RUN_ID, status: 'sent' });
  });

  it('gọi lần hai → duplicate, không gửi lại', async () => {
    fakeDb(runRow({ status: 'sent' }));
    const send = vi.fn();
    expect(await sendAgentRun(RUN_ID, { send, loadContext: async () => context() })).toMatchObject({ status: 'duplicate' });
    expect(send).not.toHaveBeenCalled();
  });

  it('hai yêu cầu song song: chỉ một bên gửi', async () => {
    fakeDb(runRow());
    const send = vi.fn(async () => { await new Promise((r) => setTimeout(r, 5)); return sentMsg() as any; });
    const deps = { send, loadContext: async () => context(), now: () => NOW };
    const [a, b] = await Promise.all([sendAgentRun(RUN_ID, deps), sendAgentRun(RUN_ID, deps)]);
    expect([a.status, b.status].sort()).toEqual(['duplicate', 'sent']);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('không đủ điều kiện (vd. Zalo cá nhân cấu hình sai) → KHÔNG gửi, đưa lên thanh nháp kèm lý do', async () => {
    const st = fakeDb(runRow());
    const send = vi.fn();
    const ctx = context({ conv: { channelType: 'zalo_personal' }, account: { type: 'zalo_personal', autonomyLevel: 2 } });
    const r = await sendAgentRun(RUN_ID, { emit, send, loadContext: async () => ctx, now: () => NOW });
    expect(r).toMatchObject({ status: 'drafted', reason: 'zalo_personal_never_auto' });
    expect(send).not.toHaveBeenCalled();
    expect(st.run.status).toBe('drafted');
    expect(st.drafts).toEqual([expect.objectContaining({ id: RUN_ID, provider: 'omnichat', state: 'pending', content: runRow().draftText, playbookUsed: ['lead-qualifier-taki'] })]);
    expect(st.drafts[0].rationale).toContain('Zalo cá nhân luôn để người duyệt');
    expect(emit).toHaveBeenCalledWith('org-1', 'autoreply:draft', expect.objectContaining({ draftId: RUN_ID, conversationId: 'conv-1' }));
  });

  it('hội thoại đã đi tiếp (khách nhắn thêm / người trả lời) → stale, không gửi, không nháp', async () => {
    const st = fakeDb(runRow());
    const send = vi.fn();
    const newer = context({ msgs: [
      { id: 'm2', senderType: 'contact', senderName: 'A', content: 'Chào em', contentType: 'text', sentAt: new Date('2026-12-08T02:59:00Z'), origin: 'contact', sentVia: 'user', agentRunId: null, isDeleted: false },
      { id: 'm3', senderType: 'contact', senderName: 'A', content: 'Có ai không', contentType: 'text', sentAt: new Date('2026-12-08T02:59:30Z'), origin: 'contact', sentVia: 'user', agentRunId: null, isDeleted: false },
    ] });
    expect(await sendAgentRun(RUN_ID, { send, loadContext: async () => newer })).toMatchObject({ status: 'stale', reason: 'newer_message' });
    const answered = context({ msgs: [
      { id: 'm2', senderType: 'contact', senderName: 'A', content: 'Chào em', contentType: 'text', sentAt: new Date('2026-12-08T02:59:00Z'), origin: 'contact', sentVia: 'user', agentRunId: null, isDeleted: false },
      { id: 'm4', senderType: 'self', senderName: 'NV', content: 'Dạ', contentType: 'text', sentAt: new Date('2026-12-08T02:59:40Z'), origin: 'human', sentVia: 'user', agentRunId: null, isDeleted: false },
    ] });
    expect(await sendAgentRun(RUN_ID, { send, loadContext: async () => answered })).toMatchObject({ status: 'stale', reason: 'answered' });
    expect(send).not.toHaveBeenCalled();
    expect(st.drafts).toHaveLength(0);
    expect(st.run.status).toBe('drafted');
  });

  it('kênh từ chối trước khi gửi (cửa sổ đóng) → trả về drafted, lượt về drafted, lên thanh nháp', async () => {
    const st = fakeDb(runRow());
    const send = vi.fn(async () => { throw new ChannelSendRejected(422, 'WINDOW_CLOSED', 'quá 24h'); });
    expect(await sendAgentRun(RUN_ID, { send, loadContext: async () => context(), now: () => NOW })).toMatchObject({ status: 'drafted', reason: 'WINDOW_CLOSED' });
    expect(st.run).toMatchObject({ status: 'drafted', reviewedBy: null });
    expect(st.drafts[0].rationale).toContain('quá 24 giờ');
  });

  it('Gateway báo lỗi (tin "Gửi lỗi") → failed + thanh nháp; chưa rõ → unknown, lượt approved, không nháp', async () => {
    const a = fakeDb(runRow());
    expect(await sendAgentRun(RUN_ID, { send: async () => sentMsg('failed', { sendError: 'Chatwoot từ chối' }) as any, loadContext: async () => context(), now: () => NOW }))
      .toMatchObject({ status: 'failed', reason: 'Chatwoot từ chối' });
    expect(a.run.status).toBe('drafted');
    expect(a.drafts).toHaveLength(1);
    const b = fakeDb(runRow());
    expect(await sendAgentRun(RUN_ID, { send: async () => sentMsg('sending') as any, loadContext: async () => context(), now: () => NOW })).toMatchObject({ status: 'unknown' });
    expect(b.run).toMatchObject({ status: 'approved', finalText: runRow().draftText });
    expect(b.drafts).toHaveLength(0);
  });

  it('lượt chạy bóng / không có nháp / không tồn tại → lỗi rõ, không gửi', async () => {
    fakeDb(runRow({ shadow: true }));
    await expect(sendAgentRun(RUN_ID, { loadContext: async () => context() })).rejects.toMatchObject({ status: 409 });
    fakeDb(runRow({ status: 'blocked' }));
    await expect(sendAgentRun(RUN_ID, { loadContext: async () => context() })).rejects.toBeInstanceOf(AgentBridgeError);
    fakeDb(null);
    await expect(sendAgentRun(RUN_ID, { loadContext: async () => context() })).rejects.toMatchObject({ status: 404 });
  });
});

describe('draftRunToBar', () => {
  it('lượt drafted không chạy bóng → một nháp (id = id lượt), nháp cũ của hội thoại → superseded; gọi lại không thêm', async () => {
    const st = fakeDb(runRow({ guardrailHits: [{ rule: 'delivery', action: 'block', detail: 'draft:autonomy_0' }] }));
    st.drafts.push({ id: 'old', conversationId: 'conv-1', state: 'pending' });
    const emit = vi.fn();
    expect(await draftRunToBar(RUN_ID, emit)).toBe(true);
    expect(await draftRunToBar(RUN_ID, emit)).toBe(false);
    expect(st.drafts.map((d) => [d.id, d.state])).toEqual([['old', 'superseded'], [RUN_ID, 'pending']]);
    expect(st.drafts[1].rationale).toContain('kênh ở mức chỉ soạn nháp');
    expect(emit).toHaveBeenCalledTimes(1);
  });
  it('chạy bóng / bị chặn → không lên thanh nháp', async () => {
    const a = fakeDb(runRow({ shadow: true }));
    expect(await draftRunToBar(RUN_ID)).toBe(false);
    expect(a.drafts).toHaveLength(0);
    const b = fakeDb(runRow({ status: 'blocked' }));
    expect(await draftRunToBar(RUN_ID)).toBe(false);
    expect(b.drafts).toHaveLength(0);
  });
});

describe('route POST /api/internal/agent/runs/:id/send', () => {
  const TOKEN = 'test-token';
  async function app() {
    process.env.OPC_INTERNAL_TOKEN = TOKEN;
    const a = Fastify();
    await a.register(agentBridgeRoutes);
    return a;
  }
  it('cần token nội bộ; id sai → 400; lượt không có → 404', async () => {
    fakeDb(null);
    const a = await app();
    expect((await a.inject({ method: 'POST', url: `/api/internal/agent/runs/${RUN_ID}/send`, remoteAddress: '127.0.0.1' })).statusCode).toBe(401);
    const H = { 'x-opc-internal-token': TOKEN };
    expect((await a.inject({ method: 'POST', url: '/api/internal/agent/runs/abc/send', headers: H, remoteAddress: '127.0.0.1' })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: `/api/internal/agent/runs/${RUN_ID}/send`, headers: H, remoteAddress: '127.0.0.1' })).statusCode).toBe(404);
    expect((await a.inject({ method: 'POST', url: `/api/internal/agent/runs/${RUN_ID}/send`, headers: H, remoteAddress: '10.0.0.5' })).statusCode).toBe(403);
    await a.close();
  });
});
