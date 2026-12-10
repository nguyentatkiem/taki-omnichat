/**
 * agent-bridge.test.ts — GĐ3 bước 1–2: cầu nối bộ AI ↔ ZL CRM (+ chính sách AI, chuyển người, cột lượt mới).
 * Phần thuần (ngữ cảnh, kiểm dữ liệu) + đọc/ghi với DB giả + route (token, loopback). Không gọi mạng thật.
 */
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));

const { buildAgentContext, validateRunInput, originOf, textOf, channelOf } =
  await import('../../src/modules/agent-bridge/agent-bridge-validate.js');
const { loadAgentContext, createAgentRun, AgentBridgeError, spentOnDay } = await import('../../src/modules/agent-bridge/agent-bridge.js');
const { agentBridgeRoutes } = await import('../../src/modules/agent-bridge/agent-bridge-routes.js');
const { Prisma } = await import('@prisma/client');

const NOW = new Date('2026-12-08T03:00:00.000Z');
const at = (iso: string) => new Date(iso);

function msg(id: string, over: Partial<Record<string, unknown>> = {}) {
  return {
    id, senderType: 'contact', senderName: 'Khách A', content: `tin ${id}`, contentType: 'text',
    sentAt: at('2026-12-08T02:00:00.000Z'), origin: null, sentVia: 'user', agentRunId: null, isDeleted: false, ...over,
  } as any;
}
const conv = (over: Record<string, unknown> = {}) => ({
  id: 'conv-1', orgId: 'org-1', threadType: 'user', channelType: 'messenger', lastMessageAt: at('2026-12-08T02:00:00.000Z'),
  channelAccount: { id: 'ca-fb', type: 'messenger', status: 'active', autonomyLevel: 1 }, ...over,
}) as any;
const contactRow = (over: Record<string, unknown> = {}) => ({
  id: 'ct-root', fullName: 'Nguyễn Văn A', crmName: null, status: 'new', statusName: 'Quan tâm', tags: ['vip', 3, 'auto:hot'],
  leadScore: 42, assignedUserId: 'u-1', consentStatus: 'implicit', ...over,
}) as any;

describe('buildAgentContext — thuần', () => {
  const limits = { windowHours: 24, maxTextLength: 2000 };

  it('30 tin cũ → mới, bỏ tin thu hồi; tin khách cuối + cửa sổ 24h còn mở', () => {
    const rows = Array.from({ length: 40 }, (_, i) => msg(`m${40 - i}`, {
      sentAt: new Date(NOW.getTime() - (i + 1) * 60_000),
      senderType: i % 2 ? 'self' : 'contact',
      isDeleted: i === 1,
    }));
    const ctx = buildAgentContext(conv(), rows, null, limits, NOW);
    expect(ctx.messages).toHaveLength(30);
    expect(ctx.messages.some((m) => m.id === 'm39')).toBe(false); // đã thu hồi
    expect(ctx.messages.at(-1)!.id).toBe('m40'); // mới nhất ở cuối
    expect(ctx.messages[0].sentAt < ctx.messages.at(-1)!.sentAt).toBe(true);
    expect(ctx.lastInbound).toEqual({ messageId: 'm40', sentAt: rows[0].sentAt.toISOString() });
    expect(ctx.channel).toMatchObject({ windowHours: 24, windowOpen: true, autonomyLevel: 1, draftOnly: false, label: 'Messenger', maxTextLength: 2000 });
    expect(ctx.channel.windowExpiresAt).toBe(new Date(rows[0].sentAt.getTime() + 24 * 3_600_000).toISOString());
  });

  it('cửa sổ 24h đã đóng / chưa có tin khách', () => {
    const old = [msg('m1', { sentAt: at('2026-12-06T00:00:00.000Z') })];
    expect(buildAgentContext(conv(), old, null, limits, NOW).channel.windowOpen).toBe(false);
    expect(buildAgentContext(conv(), [msg('m2', { senderType: 'self' })], null, limits, NOW).channel)
      .toMatchObject({ windowOpen: false, windowExpiresAt: null });
  });

  it('Zalo cũ (chưa có channel_type, chưa có tài khoản kênh): zalo_personal, CHỈ NHÁP, mức 0, không cửa sổ', () => {
    const ctx = buildAgentContext(conv({ channelType: null, channelAccount: null }), [msg('z1')], null, { windowHours: null, maxTextLength: 4000 }, NOW);
    expect(ctx.conversation.channelType).toBe('zalo_personal');
    expect(ctx.channel).toMatchObject({ accountId: null, status: null, autonomyLevel: 0, draftOnly: true, windowHours: null, windowOpen: null, label: 'Zalo' });
  });

  it('Zalo cá nhân có mức tự chủ cao (cấu hình sai) vẫn draftOnly', () => {
    const c = conv({ channelType: 'zalo_personal', channelAccount: { id: 'ca-z', type: 'zalo_personal', status: 'active', autonomyLevel: 2 } });
    expect(buildAgentContext(c, [], null, { windowHours: null, maxTextLength: 4000 }, NOW).channel).toMatchObject({ autonomyLevel: 2, draftOnly: true });
  });

  it('mức tự chủ ngoài 0–2 bị kẹp; nhóm → group; handledBy lạ → null', () => {
    const c = conv({ threadType: 'group', handledBy: 'robot', channelAccount: { id: 'x', type: 'webchat', status: 'active', autonomyLevel: 9 } });
    const ctx = buildAgentContext(c, [], null, limits, NOW);
    expect(ctx.channel.autonomyLevel).toBe(2);
    expect(ctx.conversation.threadType).toBe('group');
    expect(ctx.conversation.handledBy).toBeNull();
    expect(buildAgentContext(conv({ handledBy: 'human' }), [], null, limits, NOW).conversation.handledBy).toBe('human');
  });

  it('hồ sơ gộp: tên CRM ưu tiên, tag chỉ chuỗi, rút đồng ý, bỏ chính hội thoại khỏi danh sách khác, KHÔNG có SĐT/email', () => {
    const ctx = buildAgentContext(conv(), [], {
      root: contactRow({ crmName: 'Anh A (VIP)', consentStatus: 'revoked' }),
      contactId: 'ct-child',
      identities: [{ channelType: 'zalo_personal', displayName: 'A Zalo', verified: true }, { channelType: 'messenger', displayName: null, verified: false }],
      otherConversations: [
        { id: 'conv-1', channelType: 'messenger', accountType: 'messenger', lastMessageAt: null },
        { id: 'conv-z', channelType: null, accountType: null, lastMessageAt: at('2026-12-01T00:00:00.000Z') },
      ],
    }, limits, NOW);
    expect(ctx.contact).toEqual({
      id: 'ct-child', rootId: 'ct-root', displayName: 'Anh A (VIP)', status: 'Quan tâm', tags: ['vip', 'auto:hot'], leadScore: 42,
      assignedUserId: 'u-1', consentRevoked: true,
      identities: [{ channelType: 'zalo_personal', displayName: 'A Zalo', verified: true }, { channelType: 'messenger', displayName: null, verified: false }], memory: [],
      otherConversations: [{ id: 'conv-z', channelType: 'zalo_personal', lastMessageAt: '2026-12-01T00:00:00.000Z' }],
    });
    expect(JSON.stringify(ctx)).not.toMatch(/phone|email/i);
  });

  it('nguồn gốc tin và chữ của tin ảnh/tệp (không lộ đường dẫn)', () => {
    expect(originOf({ origin: 'ai', senderType: 'self', sentVia: 'user' })).toBe('ai');
    expect(originOf({ origin: null, senderType: 'contact', sentVia: 'user' })).toBe('contact');
    expect(originOf({ origin: null, senderType: 'self', sentVia: 'automation' })).toBe('automation');
    expect(originOf({ origin: 'lạ', senderType: 'self', sentVia: 'user' })).toBe('human');
    expect(textOf({ contentType: 'image', content: JSON.stringify({ href: 'https://s3/x.jpg', title: 'Ảnh hoá đơn' }) })).toBe('Ảnh hoá đơn');
    expect(textOf({ contentType: 'image', content: JSON.stringify({ href: 'https://s3/x.jpg' }) })).toBeUndefined();
    expect(textOf({ contentType: 'image', content: 'https://s3/x.jpg' })).toBeUndefined();
    expect(textOf({ contentType: 'link', content: 'https://taki.vn' })).toBe('https://taki.vn');
    expect(channelOf('kênh-lạ', null)).toBe('zalo_personal');
  });
});

describe('validateRunInput — thuần', () => {
  const ok = { id: '0b7f6c1e-3f7a-4c2b-9d1e-2a3b4c5d6e7f', conversationId: 'conv-1', agent: 'sales', status: 'drafted', draftText: 'Dạ chào anh' };

  it('hợp lệ: mặc định mảng rỗng, id về chữ thường', () => {
    const r = validateRunInput({ ...ok, id: ok.id.toUpperCase(), confidence: 0.82, promptTokens: 1200, toolsCalled: [{ name: 'knowledge.search', ok: true }] });
    expect(r).toEqual({ ok: true, value: { ...ok, confidence: 0.82, promptTokens: 1200, toolsCalled: [{ name: 'knowledge.search', ok: true }], guardrailHits: [], sources: [], shadow: false } });
  });

  it('bước 2: nguồn trích dẫn, thời gian, chi phí, chạy bóng', () => {
    const r = validateRunInput({ ...ok, sources: [{ docId: 'd1', chunkId: 'c1', title: 'Bảng giá' }, { docId: 'd2' }], latencyMs: 1830, costUsd: 0.0123, shadow: true });
    expect(r.ok && r.value).toMatchObject({ sources: [{ docId: 'd1', chunkId: 'c1', title: 'Bảng giá' }, { docId: 'd2' }], latencyMs: 1830, costUsd: 0.0123, shadow: true });
  });

  it.each([
    [{ ...ok, id: 'abc' }, 'uuid'],
    [{ ...ok, status: 'sent' }, 'status'],
    [{ ...ok, status: 'drafted', draftText: '   ' }, 'draftText'],
    [{ ...ok, confidence: 1.5 }, 'confidence'],
    [{ ...ok, promptTokens: -1 }, 'promptTokens'],
    [{ ...ok, guardrailHits: [{ rule: 'pii', action: 'nuke' }] }, 'guardrailHits'],
    [{ ...ok, toolsCalled: [{ name: 'x' }] }, 'toolsCalled'],
    [{ ...ok, agent: '' }, 'agent'],
    [{ ...ok, intent: 'x'.repeat(65) }, 'intent'],
    [{ ...ok, sources: [{ title: 'thiếu docId' }] }, 'sources'],
    [{ ...ok, sources: Array.from({ length: 21 }, (_, i) => ({ docId: `d${i}` })) }, 'sources'],
    [{ ...ok, latencyMs: 1.5 }, 'latencyMs'],
    [{ ...ok, costUsd: -0.01 }, 'costUsd'],
    [{ ...ok, shadow: 'yes' }, 'shadow'],
    [null, 'Thiếu'],
  ])('từ chối %#', (body, msgPart) => {
    const r = validateRunInput(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msgPart);
  });

  it('blocked / handoff / skipped không cần draftText', () => {
    for (const status of ['blocked', 'handoff', 'skipped']) {
      expect(validateRunInput({ ...ok, status, draftText: undefined, guardrailHits: [{ rule: 'ai_identity', action: 'block', detail: 'chối là AI' }] }).ok).toBe(true);
    }
  });
});

describe('đọc/ghi DB', () => {
  let runs: Map<string, any>;
  beforeEach(() => {
    runs = new Map();
    Object.assign(db, {
      conversation: {
        findUnique: vi.fn(async ({ where }: any) => (where.id === 'conv-1' ? { ...conv(), contactId: 'ct-child' } : null)),
        findMany: vi.fn(async () => [{ id: 'conv-z', channelType: null, lastMessageAt: null, channelAccount: null }]),
      },
      message: {
        findMany: vi.fn(async () => [msg('m2'), msg('m1', { senderType: 'self', origin: 'human' })]),
        findFirst: vi.fn(async ({ where }: any) => (where.id === 'm2' && where.conversationId === 'conv-1' ? { id: 'm2' } : null)),
      },
      contact: {
        findFirst: vi.fn(async ({ where }: any) => (where.id === 'ct-child'
          ? { ...contactRow({ id: 'ct-child' }), parentContactId: 'ct-root', statusRef: null }
          : where.id === 'ct-root' ? { ...contactRow(), parentContactId: null, statusRef: { name: 'Quan tâm' } } : null)),
        findMany: vi.fn(async () => [{ id: 'ct-child' }]),
      },
      contactIdentity: { findMany: vi.fn(async () => [{ channelType: 'messenger', displayName: 'A', verified: false }]) },
      agentSettings: { findUnique: vi.fn(async () => null) },
      aiDnaVersion: { findFirst: vi.fn(async () => null) },
      agentIntentPolicy: { findMany: vi.fn(async () => []) },
      handoff: { findFirst: vi.fn(async () => null) },
      agentRun: {
        findUnique: vi.fn(async ({ where }: any) => runs.get(where.id) ?? null),
        create: vi.fn(async ({ data }: any) => { runs.set(data.id, data); return data; }),
      },
    });
  });

  it('loadAgentContext: gốc của hồ sơ con, gia đình = gốc + con', async () => {
    const ctx = await loadAgentContext('conv-1', NOW);
    expect(ctx.contact).toMatchObject({ id: 'ct-child', rootId: 'ct-root', status: 'Quan tâm' });
    expect(db.contactIdentity.findMany.mock.calls[0][0].where.contactId.in).toEqual(['ct-root', 'ct-child']);
    expect(ctx.channel.windowHours).toBe(24);
    expect(ctx.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
    await expect(loadAgentContext('nope', NOW)).rejects.toMatchObject({ status: 404 });
  });

  it('loadAgentContext: chưa cài đặt AI → mặc định an toàn (tắt, chạy bóng), không chuyển người đang mở', async () => {
    const ctx = await loadAgentContext('conv-1', NOW);
    expect(ctx.policy).toMatchObject({ enabled: false, shadowMode: true, intents: [], activeHours: { from: '08:00', to: '21:00' } });
    expect(ctx.openHandoff).toBeNull();
    expect(ctx.conversation.handledBy).toBeNull();
  });

  it('loadAgentContext: cài đặt + chính sách ý định của TÀI KHOẢN KÊNH này + chuyển người đang mở + handledBy', async () => {
    db.conversation.findUnique = vi.fn(async () => ({ ...conv(), contactId: null, handledBy: 'human' }));
    db.agentSettings.findUnique = vi.fn(async () => ({
      enabled: true, shadowMode: false, activeFrom: '08:00', activeTo: '21:00', humanHoldMinutes: 45, handoffSlaMinutes: 10,
      handoffOrderVnd: 5_000_000, dailyBudgetUsd: new Prisma.Decimal('5.00'), bannedPhrases: ['cam kết 100%', 7],
    }));
    db.agentIntentPolicy.findMany = vi.fn(async () => [{ intent: 'hoi_gia', autoSend: true, minConfidence: 0.85 }]);
    db.handoff.findFirst = vi.fn(async () => ({ id: 'h1', reason: 'customer_request', createdAt: at('2026-12-08T02:30:00.000Z') }));
    const ctx = await loadAgentContext('conv-1', NOW); // 10:00 giờ VN
    expect(db.agentIntentPolicy.findMany.mock.calls[0][0].where).toEqual({ channelAccountId: 'ca-fb' });
    expect(db.handoff.findFirst.mock.calls[0][0].where).toEqual({ conversationId: 'conv-1', resolvedAt: null });
    expect(ctx.policy).toMatchObject({
      enabled: true, shadowMode: false, withinActiveHours: true, humanHoldMinutes: 45, handoffOrderVnd: 5_000_000,
      dailyBudgetUsd: 5, bannedPhrases: ['cam kết 100%'], intents: [{ intent: 'hoi_gia', autoSend: true, minConfidence: 0.85 }],
    });
    expect(ctx.openHandoff).toEqual({ id: 'h1', reason: 'customer_request', createdAt: '2026-12-08T02:30:00.000Z' });
    expect(ctx.conversation.handledBy).toBe('human');
    expect(ctx.contact).toBeNull();
  });

  it('loadAgentContext: Zalo cũ chưa có tài khoản kênh → không đọc chính sách ý định', async () => {
    db.conversation.findUnique = vi.fn(async () => ({ ...conv({ channelType: null, channelAccount: null }), contactId: null }));
    const ctx = await loadAgentContext('conv-1', NOW);
    expect(db.agentIntentPolicy.findMany).not.toHaveBeenCalled();
    expect(ctx.policy.intents).toEqual([]);
    expect(ctx.channel.draftOnly).toBe(true);
  });

  it('loadAgentContext (bước 13): Zalo cá nhân — nick chưa chuyển sang AI mới → ép chạy bóng; đã chuyển → như cài đặt', async () => {
    db.agentSettings.findUnique = vi.fn(async () => ({
      enabled: true, shadowMode: false, activeFrom: '08:00', activeTo: '21:00', humanHoldMinutes: 30, handoffSlaMinutes: 15,
      handoffOrderVnd: null, dailyBudgetUsd: new Prisma.Decimal('5.00'), bannedPhrases: [],
    }));
    const zalo = (config: unknown) => ({ ...conv({ channelType: 'zalo_personal', channelAccount: { id: 'ca-z', type: 'zalo_personal', status: 'active', autonomyLevel: 0, config } }), contactId: null });
    db.conversation.findUnique = vi.fn(async () => zalo({}));
    expect((await loadAgentContext('conv-1', NOW)).policy).toMatchObject({ enabled: true, shadowMode: true });
    db.conversation.findUnique = vi.fn(async () => zalo({ omnichat: { zaloDraft: true } }));
    const ctx = await loadAgentContext('conv-1', NOW);
    expect(ctx.policy).toMatchObject({ enabled: true, shadowMode: false });
    expect(JSON.stringify(ctx)).not.toContain('zaloDraft'); // cấu hình kênh không lọt vào ngữ cảnh
    // Zalo cũ chưa có tài khoản kênh → AI cũ lo → AI mới chạy bóng
    db.conversation.findUnique = vi.fn(async () => ({ ...conv({ channelType: null, channelAccount: null }), contactId: null }));
    expect((await loadAgentContext('conv-1', NOW)).policy.shadowMode).toBe(true);
    // Kênh khác Zalo: cờ không liên quan
    db.conversation.findUnique = vi.fn(async () => ({ ...conv(), contactId: null }));
    expect((await loadAgentContext('conv-1', NOW)).policy.shadowMode).toBe(false);
  });

  it('loadAgentContext: hội thoại dài, khách im lâu → đọc riêng tin khách cuối cho cửa sổ 24h', async () => {
    db.message.findMany = vi.fn(async () => Array.from({ length: 60 }, (_, i) => msg(`s${i}`, { senderType: 'self' })));
    db.message.findFirst = vi.fn(async () => msg('old-in', { sentAt: at('2026-12-07T10:00:00.000Z') }));
    const ctx = await loadAgentContext('conv-1', NOW);
    expect(ctx.lastInbound?.messageId).toBe('old-in');
    expect(ctx.messages).toHaveLength(30);
    expect(ctx.messages.some((m) => m.id === 'old-in')).toBe(false);
  });

  const input = { id: '0b7f6c1e-3f7a-4c2b-9d1e-2a3b4c5d6e7f', conversationId: 'conv-1', messageId: 'm2', agent: 'sales', status: 'drafted' as const, draftText: 'Dạ', toolsCalled: [], guardrailHits: [], sources: [], shadow: false };

  it('createAgentRun: tạo rồi gửi lại cùng id → duplicate; báo socket 1 lần', async () => {
    const emit = vi.fn();
    expect(await createAgentRun(input, { emit })).toEqual({ id: input.id, status: 'created' });
    expect(runs.get(input.id)).toMatchObject({ orgId: 'org-1', status: 'drafted', draftText: 'Dạ', messageId: 'm2' });
    expect(await createAgentRun(input, { emit })).toEqual({ id: input.id, status: 'duplicate' });
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('org-1', 'agent:run', { conversationId: 'conv-1', runId: input.id, status: 'drafted' });
  });

  it('createAgentRun: lưu cột bước 2; lượt chạy bóng KHÔNG báo màn chat', async () => {
    const emit = vi.fn();
    const shadowRun = { ...input, sources: [{ docId: 'd1', chunkId: 'c1' }], latencyMs: 900, costUsd: 0.004, shadow: true };
    expect(await createAgentRun(shadowRun, { emit })).toEqual({ id: input.id, status: 'created' });
    expect(runs.get(input.id)).toMatchObject({ sources: [{ docId: 'd1', chunkId: 'c1' }], latencyMs: 900, costUsd: 0.004, shadow: true });
    expect(emit).not.toHaveBeenCalled();
  });

  it('createAgentRun: id đã dùng cho hội thoại khác → 409; tin không thuộc hội thoại → 422; không có hội thoại → 404', async () => {
    runs.set(input.id, { conversationId: 'conv-other' });
    await expect(createAgentRun(input)).rejects.toMatchObject({ status: 409 });
    runs.clear();
    await expect(createAgentRun({ ...input, messageId: 'm-khac' })).rejects.toMatchObject({ status: 422 });
    await expect(createAgentRun({ ...input, conversationId: 'nope' })).rejects.toBeInstanceOf(AgentBridgeError);
  });

  it('createAgentRun: hai yêu cầu cùng id chạy song song → bên sau đụng khoá chính = duplicate', async () => {
    db.agentRun.create = vi.fn(async () => { throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }); });
    expect(await createAgentRun(input)).toEqual({ id: input.id, status: 'duplicate' });
  });
});

describe('chi tiêu AI theo ngày VN (bước 4)', () => {
  it('tổng cost_usd trong [00:00, 24:00) giờ VN của tổ chức; Decimal → số; ngày sai → 400', async () => {
    db.agentRun = { aggregate: vi.fn(async () => ({ _sum: { costUsd: new Prisma.Decimal('1.234567') } })) };
    expect(await spentOnDay('org-1', '2026-12-08')).toBe(1.234567);
    expect(db.agentRun.aggregate.mock.calls[0][0].where).toEqual({
      orgId: 'org-1', createdAt: { gte: new Date('2026-12-07T17:00:00.000Z'), lt: new Date('2026-12-08T17:00:00.000Z') },
    });
    db.agentRun.aggregate = vi.fn(async () => ({ _sum: { costUsd: null } }));
    expect(await spentOnDay('org-1', '2026-12-08')).toBe(0);
    await expect(spentOnDay('org-1', '08/12/2026')).rejects.toMatchObject({ status: 400 });
    await expect(spentOnDay('org-1', '2026-13-01')).rejects.toMatchObject({ status: 400 });
  });
});

describe('route nội bộ', () => {
  const TOKEN = 't'.repeat(32);
  const prev = process.env.OPC_INTERNAL_TOKEN;
  afterEach(() => { process.env.OPC_INTERNAL_TOKEN = prev; });

  async function app() {
    const a = Fastify();
    await a.register(agentBridgeRoutes);
    return a;
  }

  it('thiếu token cấu hình → 503; sai token → 401; qua proxy → 403', async () => {
    delete process.env.OPC_INTERNAL_TOKEN;
    const a = await app();
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/context/conv-1' })).statusCode).toBe(503);
    process.env.OPC_INTERNAL_TOKEN = TOKEN;
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/context/conv-1', headers: { 'x-opc-internal-token': 'sai' } })).statusCode).toBe(401);
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/context/conv-1', headers: { 'x-opc-internal-token': TOKEN, 'x-forwarded-for': '1.2.3.4' } })).statusCode).toBe(403);
  });

  it('POST /runs: dữ liệu sai → 400; tạo → 201; trùng → 200', async () => {
    process.env.OPC_INTERNAL_TOKEN = TOKEN;
    const runs = new Map<string, any>();
    Object.assign(db, {
      conversation: { findUnique: vi.fn(async () => ({ id: 'conv-1', orgId: 'org-1' })) },
      message: { findFirst: vi.fn(async () => ({ id: 'm2' })) },
      agentRun: {
        findUnique: vi.fn(async ({ where }: any) => runs.get(where.id) ?? null),
        create: vi.fn(async ({ data }: any) => { runs.set(data.id, data); return data; }),
      },
    });
    const a = await app();
    const headers = { 'x-opc-internal-token': TOKEN };
    const body = { id: '0b7f6c1e-3f7a-4c2b-9d1e-2a3b4c5d6e7f', conversationId: 'conv-1', agent: 'sales', status: 'skipped' };
    expect((await a.inject({ method: 'POST', url: '/api/internal/agent/runs', headers, payload: { ...body, id: 'x' } })).statusCode).toBe(400);
    const r1 = await a.inject({ method: 'POST', url: '/api/internal/agent/runs', headers, payload: body });
    expect(r1.statusCode).toBe(201);
    expect(r1.json()).toEqual({ id: body.id, status: 'created' });
    const r2 = await a.inject({ method: 'POST', url: '/api/internal/agent/runs', headers, payload: body });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().status).toBe('duplicate');
  });

  it('GET /spend: thiếu tham số → 400; đúng → tổng tiền', async () => {
    process.env.OPC_INTERNAL_TOKEN = TOKEN;
    db.agentRun = { aggregate: vi.fn(async () => ({ _sum: { costUsd: new Prisma.Decimal('0.5') } })) };
    const a = await app();
    const headers = { 'x-opc-internal-token': TOKEN };
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/spend?orgId=org-1', headers })).statusCode).toBe(400);
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/spend?orgId=org-1&day=x', headers })).statusCode).toBe(400);
    const r = await a.inject({ method: 'GET', url: '/api/internal/agent/spend?orgId=org-1&day=2026-12-08', headers });
    expect(r.json()).toEqual({ orgId: 'org-1', day: '2026-12-08', costUsd: 0.5 });
    delete process.env.OPC_INTERNAL_TOKEN;
    expect((await a.inject({ method: 'GET', url: '/api/internal/agent/spend?orgId=org-1&day=2026-12-08' })).statusCode).toBe(503);
  });
});
