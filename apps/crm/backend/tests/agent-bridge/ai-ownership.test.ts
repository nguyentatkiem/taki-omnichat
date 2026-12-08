/**
 * ai-ownership.test.ts — GĐ3 bước 13 (ADR 0015): mỗi tin khách chỉ một AI lo.
 *  - cờ theo nick Zalo: AI mới chỉ nhận khi bật thật (không chạy bóng) + nick có cờ; AI cũ (draft-service) im đúng lúc đó;
 *  - route nội bộ /ownership cho Agentic AI: nick Zalo do AI mới lo + Fanpage đã nối qua Chatwoot;
 *  - đổi cờ: chỉ owner/admin, chỉ nick Zalo cá nhân, giữ cấu hình khác, ghi nhật ký.
 * DB giả trong bộ nhớ, không gọi AI thật.
 */
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
const activity = vi.hoisted(() => [] as any[]);
const ai = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));
vi.mock('../../src/modules/activity/activity-logger.js', () => ({ logActivity: (x: any) => activity.push(x) }));
vi.mock('../../src/modules/zalo/zalo-pool.js', () => ({ zaloPool: { getIO: () => null } }));
vi.mock('../../src/modules/ai/auto-reply/group-service.js', () => ({ cleanStyle: (t: string) => t }));
vi.mock('../../src/modules/ai/auto-reply/config-service.js', () => ({
  getAutoReplyConfig: async () => ({
    enabled: true, accountIds: [], hourStart: 0, hourEnd: 23, maxDraftsPerDay: 100, minGapSeconds: 0,
    skipIfStaffRepliedWithinMin: 0, draftTtlMinutes: 60, blockedKeywords: [], extraInstruction: null, groupEnabled: false,
  }),
}));
vi.mock('../../src/modules/ai/auto-reply/context-builder.js', () => ({
  buildAutoReplyContext: async () => ({}), renderContextForPrompt: () => '', matchesAnyKeyword: () => null,
}));
vi.mock('../../src/modules/ai/ai-service.js', () => ({
  getAiConfig: async () => ({ enabled: true, provider: 'anthropic', model: 'm' }),
  getProviderApiKey: async () => 'k',
  generateText: async () => { ai.calls++; return '{"reply":"Dạ em chào anh"}'; },
}));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));

const O = await import('../../src/modules/agent-bridge/ai-ownership.js');
const { generateDraftForMessage } = await import('../../src/modules/ai/auto-reply/draft-service.js');
const { agentBridgeRoutes } = await import('../../src/modules/agent-bridge/agent-bridge-routes.js');

const NOW = new Date('2026-12-08T03:00:00.000Z');
const ORG = 'org-1';
const OWNER = { id: 'u-owner', orgId: ORG, role: 'owner' };
const STAFF = { id: 'u-sale', orgId: ORG, role: 'member' };
const LIVE = { enabled: true, shadowMode: false };

interface World { settings: Record<string, any>; accounts: any[] }
let w: World;
const drafts: any[] = [];

function world(over: Partial<World> = {}) {
  w = {
    settings: { [ORG]: { orgId: ORG, ...LIVE } },
    accounts: [
      { id: 'ca-z1', orgId: ORG, type: 'zalo_personal', zaloAccountId: 'za-1', displayName: 'Nick 1', status: 'active', externalAccountId: '111', config: { omnichat: { zaloDraft: true }, other: 1 } },
      { id: 'ca-z2', orgId: ORG, type: 'zalo_personal', zaloAccountId: 'za-2', displayName: 'Nick 2', status: 'active', externalAccountId: '222', config: {} },
      { id: 'ca-z3', orgId: ORG, type: 'zalo_personal', zaloAccountId: 'za-3', displayName: 'Nick lưu trữ', status: 'archived', externalAccountId: '333', config: { omnichat: { zaloDraft: true } } },
      { id: 'ca-fb', orgId: ORG, type: 'messenger', zaloAccountId: null, status: 'active', externalAccountId: 'chatwoot:1:inbox:4', config: { chatwoot: { inboxId: 4, pageId: '104857600123456' } } },
      { id: 'ca-fb2', orgId: ORG, type: 'messenger', zaloAccountId: null, status: 'disconnected', externalAccountId: 'chatwoot:1:inbox:5', config: { chatwoot: { inboxId: 5, pageId: '999999999999' } } },
      { id: 'ca-fb3', orgId: ORG, type: 'messenger', zaloAccountId: null, status: 'active', externalAccountId: 'chatwoot:1:inbox:6', config: { chatwoot: { inboxId: 6 } } },
      { id: 'ca-web', orgId: ORG, type: 'webchat', zaloAccountId: null, status: 'active', externalAccountId: 'chatwoot:1:inbox:3', config: {} },
    ],
    ...over,
  };
  activity.length = 0;
  drafts.length = 0;
  ai.calls = 0;
  const match = (a: any, where: any) =>
    (!where.orgId || a.orgId === where.orgId) && (!where.id || a.id === where.id) && (!where.type || a.type === where.type)
    && (where.zaloAccountId === undefined || (where.zaloAccountId?.not === null ? a.zaloAccountId !== null : a.zaloAccountId === where.zaloAccountId))
    && (!where.status || (typeof where.status === 'string' ? a.status === where.status : a.status !== where.status.not))
    && (!where.externalAccountId?.startsWith || String(a.externalAccountId).startsWith(where.externalAccountId.startsWith));
  Object.assign(db, {
    agentSettings: {
      findUnique: async ({ where }: any) => w.settings[where.orgId] ?? null,
      findMany: async () => Object.values(w.settings),
    },
    channelAccount: {
      findFirst: async ({ where }: any) => w.accounts.find((a) => match(a, where)) ?? null,
      findMany: async ({ where }: any) => w.accounts.filter((a) => match(a, where)),
      update: async ({ where, data }: any) => { const a = w.accounts.find((x) => x.id === where.id); Object.assign(a, data); return a; },
    },
    conversation: {
      findFirst: async ({ where }: any) => ({ id: where.id, threadType: 'user', zaloAccountId: where.id === 'conv-z1' ? 'za-1' : 'za-2', zaloAccount: { privacyMode: 'normal' } }),
    },
    autoReplyDraft: {
      findFirst: async () => null,
      count: async () => 0,
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: any) => { drafts.push(data); return { id: data.id, content: data.content, rationale: null, playbookUsed: [], createdAt: NOW }; },
    },
    message: { findFirst: async () => null },
  });
}
beforeEach(() => world());

describe('hàm thuần', () => {
  it('zaloDraftOwner: AI mới chỉ khi bật + không chạy bóng + nick có cờ', () => {
    expect(O.zaloDraftOwner(LIVE, true)).toBe('omnichat');
    expect(O.zaloDraftOwner(LIVE, false)).toBe('legacy');
    expect(O.zaloDraftOwner({ enabled: true, shadowMode: true }, true)).toBe('legacy');
    expect(O.zaloDraftOwner({ enabled: false, shadowMode: false }, true)).toBe('legacy');
    expect(O.zaloDraftOwner(null, true)).toBe('legacy');
  });

  it('readZaloDraftFlag / withZaloDraftFlag: chỉ true thật mới tính; giữ mọi khoá khác', () => {
    expect(O.readZaloDraftFlag({ omnichat: { zaloDraft: true } })).toBe(true);
    for (const c of [null, {}, [], 'x', { omnichat: { zaloDraft: 'true' } }, { omnichat: true }]) expect(O.readZaloDraftFlag(c)).toBe(false);
    const c = O.withZaloDraftFlag({ chatwoot: { inboxId: 1 }, omnichat: { note: 'giữ' } }, true, 'u1', NOW);
    expect(c).toEqual({ chatwoot: { inboxId: 1 }, omnichat: { note: 'giữ', zaloDraft: true, updatedBy: 'u1', updatedAt: NOW.toISOString() } });
  });

  it('policyForOwner: AI cũ lo → ép chạy bóng (không đổi gì khác); AI mới lo → giữ nguyên', () => {
    const p = { enabled: true, shadowMode: false, intents: [] } as any;
    expect(O.policyForOwner(p, 'legacy')).toEqual({ enabled: true, shadowMode: true, intents: [] });
    expect(O.policyForOwner(p, 'omnichat')).toBe(p);
    expect(p.shadowMode).toBe(false); // không sửa đối tượng gốc
  });

  it('pageIdOf: chỉ page id dạng số', () => {
    expect(O.pageIdOf({ chatwoot: { pageId: '104857600123456' } })).toBe('104857600123456');
    for (const c of [{}, { chatwoot: {} }, { chatwoot: { pageId: '12' } }, { chatwoot: { pageId: '1 OR 1=1' } }, { chatwoot: { pageId: 104857600123456 } }]) {
      expect(O.pageIdOf(c)).toBeNull();
    }
  });

  it('validateZaloDraftPatch', () => {
    expect(O.validateZaloDraftPatch({ channelAccountId: 'ca-z2', omnichat: true })).toEqual({ channelAccountId: 'ca-z2', omnichat: true });
    expect(() => O.validateZaloDraftPatch({ omnichat: true })).toThrow('channelAccountId');
    expect(() => O.validateZaloDraftPatch({ channelAccountId: 'ca-z2', omnichat: 'có' })).toThrow('true/false');
  });
});

describe('AI cũ (draft-service) nhường AI mới đúng nick', () => {
  // Cố định 10:00 giờ VN: AI cũ chỉ soạn trong giờ làm việc, chạy test buổi tối không được đỏ.
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-08T03:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });
  const input = (conversationId: string) => ({ orgId: ORG, conversationId, messageId: 'm1', contactId: null, content: 'Khoá học bao nhiêu tiền?', contentType: 'text' });

  it('nick đã chuyển + AI mới bật thật → AI cũ không soạn, không gọi AI (kể cả bấm "AI viết lại")', async () => {
    expect(await generateDraftForMessage(input('conv-z1'))).toEqual({ created: false, reason: 'omnichat' });
    expect(await generateDraftForMessage({ ...input('conv-z1'), ignoreTimingGates: true })).toEqual({ created: false, reason: 'omnichat' });
    expect(ai.calls).toBe(0);
    expect(drafts).toHaveLength(0);
  });

  it('nick chưa chuyển → AI cũ soạn như trước', async () => {
    const r = await generateDraftForMessage(input('conv-z2'));
    expect(r).toMatchObject({ created: true, content: 'Dạ em chào anh' });
    expect(ai.calls).toBe(1);
  });

  it('nick đã chuyển nhưng AI mới đang chạy bóng / tắt → AI cũ vẫn soạn (không để khách không có nháp)', async () => {
    w.settings[ORG] = { orgId: ORG, enabled: true, shadowMode: true };
    expect(await generateDraftForMessage(input('conv-z1'))).toMatchObject({ created: true });
    w.settings[ORG] = { orgId: ORG, enabled: false, shadowMode: false };
    expect(await generateDraftForMessage(input('conv-z1'))).toMatchObject({ created: true });
    expect(ai.calls).toBe(2);
  });
});

describe('đối soát hai AI cùng soạn', () => {
  it('chỉ đếm nháp AI CŨ (nháp AI mới cũng nằm ở auto_reply_drafts, provider omnichat) trùng lượt AI mới hiện ra', async () => {
    let sql = '';
    const fake = { $queryRaw: async (parts: TemplateStringsArray, ...vals: unknown[]) => { sql = parts.join('$'); expect(vals[0]).toBe(ORG); return [{ n: 2n }]; } };
    expect(await O.countDoubleDrafts(ORG, NOW, fake as any)).toBe(2);
    expect(sql).toContain("d.provider IS DISTINCT FROM 'omnichat'");
    expect(sql).toContain('r.shadow = false');
    expect(sql).toContain("r.agent <> 'assistant'");
  });
});

describe('loadOwnership + route nội bộ /ownership', () => {
  it('nick Zalo do AI mới lo (bỏ nick lưu trữ) + Fanpage Chatwoot đang hoạt động có page id', async () => {
    expect(await O.loadOwnership(db as any, NOW)).toEqual({
      generatedAt: NOW.toISOString(), zaloAccountIds: ['za-1'], messengerPageIds: ['104857600123456'],
    });
  });

  it('AI mới chạy bóng → không nick Zalo nào; Fanpage vẫn tính (Trang ở Chatwoot thì người làm ở ZL CRM)', async () => {
    w.settings[ORG] = { orgId: ORG, enabled: true, shadowMode: true };
    expect(await O.loadOwnership(db as any, NOW)).toMatchObject({ zaloAccountIds: [], messengerPageIds: ['104857600123456'] });
  });

  it('route: token nội bộ + loopback; sai token → 401', async () => {
    const prev = process.env.OPC_INTERNAL_TOKEN;
    process.env.OPC_INTERNAL_TOKEN = 'tok-test';
    const app = Fastify();
    await agentBridgeRoutes(app);
    const bad = await app.inject({ method: 'GET', url: '/api/internal/agent/ownership', headers: { 'x-opc-internal-token': 'sai' }, remoteAddress: '127.0.0.1' });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({ method: 'GET', url: '/api/internal/agent/ownership', headers: { 'x-opc-internal-token': 'tok-test' }, remoteAddress: '127.0.0.1' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ zaloAccountIds: ['za-1'], messengerPageIds: ['104857600123456'] });
    await app.close();
    process.env.OPC_INTERNAL_TOKEN = prev;
  });
});

describe('đổi AI soạn nháp cho một nick', () => {
  const emits: any[] = [];
  const deps = { now: () => NOW, emit: (o: string, e: string, p: unknown) => emits.push({ o, e, p }) };

  it('owner chuyển nick 2 sang AI mới: giữ cấu hình khác, ghi nhật ký, báo màn hình; lặp lại → không ghi thêm', async () => {
    emits.length = 0;
    expect(await O.setZaloDraftOwner(OWNER, { channelAccountId: 'ca-z2', omnichat: true }, deps)).toEqual({ channelAccountId: 'ca-z2', omnichat: true });
    expect(w.accounts.find((a) => a.id === 'ca-z2')!.config).toMatchObject({ omnichat: { zaloDraft: true, updatedBy: 'u-owner' } });
    expect(activity).toEqual([expect.objectContaining({ action: 'ai_zalo_draft_owner', entityId: 'ca-z2', details: { from: 'legacy', to: 'omnichat' } })]);
    expect(emits).toHaveLength(1);
    await O.setZaloDraftOwner(OWNER, { channelAccountId: 'ca-z2', omnichat: true }, deps);
    expect(activity).toHaveLength(1);
    // Trả về AI cũ: giữ khoá "other" của nick 1
    await O.setZaloDraftOwner(OWNER, { channelAccountId: 'ca-z1', omnichat: false }, deps);
    expect(w.accounts.find((a) => a.id === 'ca-z1')!.config).toMatchObject({ other: 1, omnichat: { zaloDraft: false } });
  });

  it('nhân viên thường → 403; kênh không phải Zalo → 422; tổ chức khác → 404', async () => {
    await expect(O.setZaloDraftOwner(STAFF, { channelAccountId: 'ca-z2', omnichat: true }, deps)).rejects.toMatchObject({ status: 403 });
    await expect(O.setZaloDraftOwner(OWNER, { channelAccountId: 'ca-fb', omnichat: true }, deps)).rejects.toMatchObject({ status: 422 });
    await expect(O.setZaloDraftOwner({ ...OWNER, orgId: 'org-khac' }, { channelAccountId: 'ca-z2', omnichat: true }, deps)).rejects.toMatchObject({ status: 404 });
    expect(activity).toHaveLength(0);
  });
});
