/**
 * ai-settings.test.ts — GĐ3 bước 11: trang "Cài đặt AI" (ADR 0013). DB giả trong bộ nhớ.
 * Trọng tâm: quyết định 5 — bật tự gửi chỉ owner, đủ eval ≥ 85% + chạy bóng ≥ 7 ngày; Zalo cá nhân không bao giờ.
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

const S = await import('../../src/modules/agent-bridge/ai-settings.js');
const { assistantRoutes } = await import('../../src/modules/agent-bridge/assistant-routes.js');

const NOW = new Date('2026-12-08T03:00:00.000Z'); // 10:00 VN
const ORG = 'org-1';
const OWNER = { id: 'u-owner', orgId: ORG, role: 'owner' };
const ADMIN = { id: 'u-admin', orgId: ORG, role: 'admin' };
const DAY = 86_400_000;
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);

interface World { settings: any; accounts: any[]; policies: any[]; logs: any[]; shadow: any[]; runs: any[]; doubleDrafts: number }
let w: World;
const emits: any[] = [];

function world(over: Partial<World> = {}) {
  w = {
    settings: { orgId: ORG, enabled: true, shadowMode: true, activeFrom: '08:00', activeTo: '21:00', humanHoldMinutes: 30, handoffSlaMinutes: 15, handoffOrderVnd: null, dailyBudgetUsd: '5.00', bannedPhrases: ['cam kết 100%'] },
    accounts: [
      { id: 'ca-web', orgId: ORG, type: 'webchat', displayName: 'Website', status: 'active', autonomyLevel: 0 },
      { id: 'ca-fb', orgId: ORG, type: 'messenger', displayName: 'Fanpage', status: 'active', autonomyLevel: 0 },
      { id: 'ca-zalo', orgId: ORG, type: 'zalo_personal', displayName: 'Nick 1', status: 'active', autonomyLevel: 0, config: {} },
    ],
    policies: [],
    logs: [],
    shadow: [{ channelAccountId: 'ca-web', runs: 25n, firstAt: daysAgo(9), lastAt: daysAgo(0), blocked: 2n, handoff: 3n }],
    runs: [],
    doubleDrafts: 0,
    dnaActivatedAt: null as Date | null,
    shadowSince: [] as unknown[],
    ...over,
  };
  activity.length = 0;
  emits.length = 0;
  Object.assign(db, {
    aiDnaVersion: { findFirst: async () => (w.dnaActivatedAt ? { activatedAt: w.dnaActivatedAt } : null) },
    agentSettings: {
      findUnique: async () => w.settings,
      upsert: async ({ create, update }: any) => { w.settings = w.settings ? { ...w.settings, ...update } : { ...create }; return w.settings; },
    },
    channelAccount: {
      findMany: async ({ where }: any) => w.accounts.filter((a) => a.orgId === where.orgId && (!where.id?.in || where.id.in.includes(a.id)) && (!where.status?.not || a.status !== where.status.not)),
      findFirst: async ({ where }: any) => w.accounts.find((a) => a.orgId === where.orgId && a.id === where.id) ?? null,
      update: async ({ where, data }: any) => { const a = w.accounts.find((x) => x.id === where.id); Object.assign(a, data); return a; },
    },
    agentIntentPolicy: {
      findMany: async () => w.policies.map((p) => ({ ...p })),
      upsert: async ({ where, create, update }: any) => {
        const k = where.channelAccountId_intent;
        const p = w.policies.find((x) => x.channelAccountId === k.channelAccountId && x.intent === k.intent);
        if (p) Object.assign(p, update); else w.policies.push({ ...create });
        return {};
      },
      updateMany: async ({ data }: any) => { for (const p of w.policies) Object.assign(p, data); return { count: w.policies.length }; },
      count: async ({ where }: any) => w.policies.filter((p) => p.channelAccountId === where.channelAccountId && p.autoSend === where.autoSend).length,
    },
    activityLog: {
      findFirst: async ({ where }: any) => [...w.logs].filter((l) => l.action === where.action).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null,
      count: async () => 1,
      create: async ({ data }: any) => { const l = { id: `log-${w.logs.length + 1}`, createdAt: NOW, ...data }; w.logs.push(l); return l; },
    },
    // Hai câu SQL thô: chạy bóng theo kênh + đối soát hai AI cùng soạn (bước 13).
    $queryRaw: async (sql: TemplateStringsArray, ...vals: unknown[]) => {
      if (sql.join('?').includes('auto_reply_drafts')) return [{ n: BigInt(w.doubleDrafts) }];
      w.shadowSince.push(vals[1]);
      return w.shadow;
    },
    agentRun: {
      aggregate: async ({ where }: any) => ({ _sum: { costUsd: where.agent === 'assistant' ? '0.05' : where.createdAt.gte.getTime() === new Date('2026-12-08T00:00:00+07:00').getTime() ? '1.25' : '18.40' } }),
      groupBy: async () => [{ status: 'sent', _count: { _all: 4 } }, { status: 'approved', _count: { _all: 10 } }, { status: 'handoff', _count: { _all: 2 } }],
    },
    organization: { findUnique: async ({ where }: any) => (where.id === ORG ? { id: ORG } : null) },
    $transaction: async (fn: any) => fn(db),
  });
}
beforeEach(() => world());

const goodEval = () => w.logs.push({ action: S.EVAL_ACTION, createdAt: daysAgo(1), details: { score: 0.91, total: 412, passed: 375, suite: 'da-kenh', ranAt: daysAgo(1).toISOString() } });
const deps = { now: () => NOW, emit: (o: string, e: string, p: unknown) => emits.push({ o, e, p }) };

describe('hàm thuần', () => {
  it('vnBounds: ngày / tháng theo giờ VN', () => {
    const b = S.vnBounds(new Date('2026-11-30T18:30:00.000Z')); // 01:30 ngày 01/12 VN
    expect(b.day).toBe('2026-12-01');
    expect(b.dayStart.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(b.monthStart.toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });

  it('evalGate: chưa có / dưới 85% / quá 30 ngày / đạt', () => {
    const e = (score: number, d: number) => ({ score, total: 10, passed: 9, suite: null, model: null, ranAt: daysAgo(d).toISOString(), note: null });
    expect(S.evalGate(null, NOW).reason).toContain('Chưa chạy bộ chấm điểm chất lượng AI');
    expect(S.evalGate(e(0.84, 1), NOW).reason).toContain('84%');
    expect(S.evalGate(e(0.9, 31), NOW).reason).toContain('quá 30 ngày');
    expect(S.evalGate(e(0.85, 1), NOW)).toEqual({ ok: true, reason: null });
  });

  it('shadowGate: cần ≥ 7 ngày và ≥ 10 lượt', () => {
    expect(S.shadowGate(undefined).ok).toBe(false);
    expect(S.shadowGate({ runs: 30, days: 6, firstAt: null, lastAt: null, blocked: 0, handoff: 0 }).reason).toBe('Mới chạy bóng 6/7 ngày, 30/10 lượt');
    expect(S.shadowGate({ runs: 9, days: 8, firstAt: null, lastAt: null, blocked: 0, handoff: 0 }).ok).toBe(false);
    expect(S.shadowGate({ runs: 10, days: 7, firstAt: null, lastAt: null, blocked: 0, handoff: 0 }).ok).toBe(true);
  });

  it('validateSettingsPatch: kiểm từng trường, bỏ trùng cụm cấm, 0 = không xét đơn', () => {
    expect(S.validateSettingsPatch({ enabled: false, activeFrom: '07:30', handoffOrderVnd: 0, dailyBudgetUsd: 7.555, bannedPhrases: [' a ', 'a', '', 'b'] }))
      .toEqual({ enabled: false, activeFrom: '07:30', handoffOrderVnd: null, dailyBudgetUsd: 7.56, bannedPhrases: ['a', 'b'] });
    expect(() => S.validateSettingsPatch({ activeTo: '24:00' })).toThrow('HH:MM');
    expect(() => S.validateSettingsPatch({ dailyBudgetUsd: 500 })).toThrow('100 USD');
    expect(() => S.validateSettingsPatch({ handoffSlaMinutes: 0 })).toThrow('từ 1 đến 1440');
    expect(() => S.validateSettingsPatch({ enabled: 'yes' })).toThrow('true/false');
    expect(() => S.validateSettingsPatch({})).toThrow('Không có gì');
    expect(S.validateSettingsPatch({ brandVoice: '  Xưng em,\r\ngọi anh chị  ' })).toEqual({ brandVoice: 'Xưng em,\ngọi anh chị' });
    expect(S.validateSettingsPatch({ brandVoice: '' })).toEqual({ brandVoice: '' });
    expect(() => S.validateSettingsPatch({ brandVoice: 5 })).toThrow('phải là chữ');
    expect(() => S.validateSettingsPatch({ brandVoice: 'a'.repeat(2001) })).toThrow('2000 ký tự');
  });

  it('validateAutonomyPatch: ngưỡng 60–99%, khiếu nại không bật được', () => {
    expect(S.validateAutonomyPatch({ threshold: 0.876 })).toEqual({ threshold: 0.88, cells: [] });
    expect(() => S.validateAutonomyPatch({ threshold: 0.5 })).toThrow('60%');
    expect(() => S.validateAutonomyPatch({ cells: [{ channelAccountId: 'ca-web', intent: 'khieu_nai', autoSend: true }] })).toThrow('Khiếu nại');
    expect(() => S.validateAutonomyPatch({ cells: [{ channelAccountId: 'ca-web', intent: 'hoi_gia' }] })).toThrow('autoSend');
  });

  it('evalOf / validateEvalReport', () => {
    expect(S.evalOf({ score: 1.2, total: 3 }, NOW)).toMatchObject({ score: 1, total: 3, passed: 0, ranAt: NOW.toISOString() });
    expect(S.evalOf({ total: 3 }, NOW)).toBeNull();
    expect(() => S.validateEvalReport({ orgId: ORG, score: 0.9, total: 10, passed: 11 })).toThrow('passed');
    expect(S.validateEvalReport({ orgId: ORG, score: 0.9, total: 10, passed: 9, suite: 'x' }).details).toMatchObject({ score: 0.9, suite: 'x', model: null });
  });
});

describe('getAiSettings', () => {
  it('bảng kênh (không có Zalo cá nhân), ô bật, điều kiện bật, chất lượng, chi tiêu', async () => {
    goodEval();
    w.policies.push({ channelAccountId: 'ca-web', intent: 'hoi_gia', autoSend: true, minConfidence: 0.9 });
    const r = await S.getAiSettings(OWNER, deps);
    expect(r.configured).toBe(true);
    expect(r.settings).toMatchObject({ enabled: true, dailyBudgetUsd: 5, bannedPhrases: ['cam kết 100%'] });
    expect(r.autonomy.threshold).toBe(0.9);
    expect(r.autonomy.channels.map((c) => c.id)).toEqual(['ca-web', 'ca-fb']);
    expect(r.autonomy.zaloPersonal.count).toBe(1);
    const web = r.autonomy.channels[0];
    expect(web).toMatchObject({ label: 'Chat web', canEnable: true, blockers: [], shadow: { runs: 25, days: 9 } });
    expect(web.cells.hoi_gia).toBe(true);
    expect(web.cells.tu_van).toBe(false);
    expect(r.autonomy.channels[1]).toMatchObject({ canEnable: false, blockers: ['Kênh chưa chạy bóng lượt nào'] });
    expect(r.autonomy.locked[0]).toMatchObject({ intent: 'khieu_nai', label: 'Khiếu nại' });
    expect(r.autonomy).toMatchObject({ canEnable: true, canEdit: true });
    expect(r.quality.eval).toMatchObject({ score: 0.91, total: 412, pass: true });
    expect(r.quality.week).toMatchObject({ runs: 16, sent: 4, approved: 10, handoff: 2 });
    expect(r.spend).toMatchObject({ day: '2026-12-08', todayUsd: 1.25, assistantTodayUsd: 0.05, monthUsd: 18.4, capUsd: 5 });
  });

  it('bước 13: từng nick Zalo — đã chọn AI nào, đang có hiệu lực AI nào; đối soát hai AI cùng soạn', async () => {
    let r = await S.getAiSettings(OWNER, deps);
    expect(r.autonomy.zaloPersonal.accounts).toEqual([{ id: 'ca-zalo', displayName: 'Nick 1', status: 'active', omnichat: false, owner: 'legacy' }]);
    expect(r.quality.doubleDrafts7d).toBe(0);
    w.accounts[2].config = { omnichat: { zaloDraft: true } };
    w.doubleDrafts = 3;
    r = await S.getAiSettings(OWNER, deps);
    // Đang chạy bóng → đã chọn AI mới nhưng AI cũ vẫn soạn
    expect(r.autonomy.zaloPersonal.accounts[0]).toMatchObject({ omnichat: true, owner: 'legacy' });
    expect(r.quality.doubleDrafts7d).toBe(3);
    w.settings.shadowMode = false;
    expect((await S.getAiSettings(OWNER, deps)).autonomy.zaloPersonal.accounts[0].owner).toBe('omnichat');
  });

  it('chưa cài: mặc định an toàn (tắt, chạy bóng), ngưỡng 85%, admin không bật được', async () => {
    w.settings = null;
    const r = await S.getAiSettings(ADMIN, deps);
    expect(r.configured).toBe(false);
    expect(r.settings).toMatchObject({ enabled: false, shadowMode: true });
    expect(r.autonomy.threshold).toBe(0.85);
    expect(r.autonomy.canEnable).toBe(false);
    expect(r.autonomy.channels[0].blockers[0]).toContain('Chưa chạy bộ chấm điểm chất lượng AI');
  });
});

describe('updateAiSettings', () => {
  it('lưu, ghi nhật ký những gì đổi (không chép danh sách cấm), phát socket', async () => {
    await S.updateAiSettings(ADMIN, { shadowMode: false, bannedPhrases: ['x', 'y'] }, deps);
    expect(w.settings).toMatchObject({ shadowMode: false, bannedPhrases: ['x', 'y'], updatedBy: 'u-admin' });
    expect(activity[0]).toMatchObject({ action: 'ai_settings_update', details: { changed: ['shadowMode', 'bannedPhrases'], shadowMode: { from: true, to: false }, bannedPhrasesCount: 2 } });
    expect(JSON.stringify(activity[0].details)).not.toContain('"x"');
    expect(emits[0]).toMatchObject({ e: 'agent:settings' });
  });

  it('giọng thương hiệu: lưu, nhật ký chỉ ghi độ dài (không chép nội dung)', async () => {
    await S.updateAiSettings(ADMIN, { brandVoice: 'Giọng bí mật' }, deps);
    expect(w.settings).toMatchObject({ brandVoice: 'Giọng bí mật' });
    expect(activity[0]).toMatchObject({ details: { changed: ['brandVoice'], brandVoiceLength: 12 } });
    expect(JSON.stringify(activity[0].details)).not.toContain('bí mật');
  });

  it('tổ chức chưa có dòng cài đặt → tạo mới', async () => {
    w.settings = null;
    await S.updateAiSettings(OWNER, { enabled: true }, deps);
    expect(w.settings).toMatchObject({ orgId: ORG, enabled: true });
  });

  it('member → 403', async () => {
    await expect(S.updateAiSettings({ id: 'u-x', orgId: ORG, role: 'member' }, { enabled: true }, deps)).rejects.toMatchObject({ status: 403 });
  });
});

describe('updateAutonomy — quyết định 5', () => {
  const on = (ch = 'ca-web', intent = 'hoi_gia') => ({ cells: [{ channelAccountId: ch, intent, autoSend: true }] });

  it('owner, eval đạt, kênh chạy bóng đủ → bật; kênh lên mức 1; ngưỡng áp mọi ô', async () => {
    goodEval();
    await S.updateAutonomy(OWNER, { threshold: 0.9, ...on() }, deps);
    expect(w.policies).toEqual([expect.objectContaining({ channelAccountId: 'ca-web', intent: 'hoi_gia', autoSend: true, minConfidence: 0.9, updatedBy: 'u-owner' })]);
    expect(w.accounts.find((a) => a.id === 'ca-web')!.autonomyLevel).toBe(1);
    expect(activity[0]).toMatchObject({ action: 'ai_autonomy_update', details: { on: ['ca-web:hoi_gia'], off: [], threshold: 0.9 } });
  });

  it('Lô 11: DNA kích hoạt SAU lần eval gần nhất → không bật được; chạy bóng chỉ tính từ mốc kích hoạt', async () => {
    goodEval();
    w.dnaActivatedAt = daysAgo(0);
    await expect(S.updateAutonomy(OWNER, on(), deps)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('DNA doanh nghiệp vừa đổi sau lần eval gần nhất') });
    expect(w.shadowSince.at(-1)).toEqual(w.dnaActivatedAt);
    const view = await S.getAiSettings(OWNER, deps);
    expect(view.autonomy.gates.dnaSince).toBe(w.dnaActivatedAt.toISOString());
    expect(view.autonomy.channels[0]!.blockers).toContain('DNA doanh nghiệp vừa đổi sau lần eval gần nhất — chạy lại eval');
    expect(w.policies).toEqual([]);
  });

  it('admin không bật được (403), nhưng tắt được → kênh về mức 0', async () => {
    goodEval();
    await expect(S.updateAutonomy(ADMIN, on(), deps)).rejects.toMatchObject({ status: 403, message: 'Chỉ chủ tài khoản được bật tự gửi' });
    w.policies.push({ channelAccountId: 'ca-web', intent: 'hoi_gia', autoSend: true, minConfidence: 0.85 });
    w.accounts[0].autonomyLevel = 1;
    await S.updateAutonomy(ADMIN, { cells: [{ channelAccountId: 'ca-web', intent: 'hoi_gia', autoSend: false }] }, deps);
    expect(w.policies[0].autoSend).toBe(false);
    expect(w.accounts[0].autonomyLevel).toBe(0);
    expect(activity.at(-1).details).toMatchObject({ on: [], off: ['ca-web:hoi_gia'] });
  });

  it('chưa có eval / eval dưới ngưỡng / chưa chạy bóng đủ → 422 kèm lý do, không ghi gì', async () => {
    await expect(S.updateAutonomy(OWNER, on(), deps)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('Chưa chạy bộ chấm điểm chất lượng AI') });
    w.logs.push({ action: S.EVAL_ACTION, createdAt: daysAgo(1), details: { score: 0.8, total: 10, passed: 8 } });
    await expect(S.updateAutonomy(OWNER, on(), deps)).rejects.toMatchObject({ message: expect.stringContaining('80%') });
    goodEval();
    await expect(S.updateAutonomy(OWNER, on('ca-fb'), deps)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('Messenger · Fanpage: Kênh chưa chạy bóng') });
    expect(w.policies).toHaveLength(0);
    expect(w.accounts.every((a) => a.autonomyLevel === 0)).toBe(true);
  });

  it('Zalo cá nhân: không bật được kể cả owner, kể cả đủ điều kiện', async () => {
    goodEval();
    w.shadow.push({ channelAccountId: 'ca-zalo', runs: 99n, firstAt: daysAgo(30), lastAt: NOW, blocked: 0n, handoff: 0n });
    await expect(S.updateAutonomy(OWNER, on('ca-zalo'), deps)).rejects.toMatchObject({ status: 422, message: expect.stringContaining('Zalo cá nhân') });
    expect(w.accounts.find((a) => a.id === 'ca-zalo')!.autonomyLevel).toBe(0);
  });

  it('kênh tạm dừng / kênh tổ chức khác → không bật', async () => {
    goodEval();
    w.accounts[0].status = 'paused';
    await expect(S.updateAutonomy(OWNER, on(), deps)).rejects.toMatchObject({ message: expect.stringContaining('không hoạt động') });
    await expect(S.updateAutonomy(OWNER, on('ca-other'), deps)).rejects.toMatchObject({ status: 404 });
  });

  it('tắt ô chưa từng bật → không tạo dòng thừa; chỉ đổi ngưỡng → áp mọi dòng', async () => {
    await S.updateAutonomy(ADMIN, { cells: [{ channelAccountId: 'ca-web', intent: 'tu_van', autoSend: false }] }, deps);
    expect(w.policies).toHaveLength(0);
    w.policies.push({ channelAccountId: 'ca-fb', intent: 'hoi_gia', autoSend: false, minConfidence: 0.8 });
    await S.updateAutonomy(ADMIN, { threshold: 0.95 }, deps);
    expect(w.policies[0].minConfidence).toBe(0.95);
  });
});

describe('recordEval + route', () => {
  it('ghi kết quả eval vào nhật ký hệ thống; trang đọc lại được', async () => {
    const r = await S.recordEval({ orgId: ORG, score: 0.88, total: 50, passed: 44, model: 'claude-opus-5-5' });
    expect(r.eval).toMatchObject({ score: 0.88, total: 50 });
    expect(w.logs[0]).toMatchObject({ actorType: 'system', systemSource: 'omnichat_eval', action: S.EVAL_ACTION });
    expect((await S.getAiSettings(OWNER, deps)).quality.eval).toMatchObject({ score: 0.88, pass: true });
    await expect(S.recordEval({ orgId: 'org-x', score: 0.9, total: 1, passed: 1 })).rejects.toMatchObject({ status: 404 });
  });

  it('route: owner đọc / lưu; dữ liệu sai → 400', async () => {
    const a = Fastify();
    await a.register(assistantRoutes);
    const h = { 'x-test-user': JSON.stringify(OWNER) };
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-settings', headers: h })).json()).toMatchObject({ configured: true });
    expect((await a.inject({ method: 'PUT', url: '/api/v1/ai-settings', headers: h, payload: { activeFrom: 'sáng' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'PUT', url: '/api/v1/ai-settings', headers: h, payload: { handoffSlaMinutes: 20 } })).json().settings.handoffSlaMinutes).toBe(20);
    expect((await a.inject({ method: 'PUT', url: '/api/v1/ai-settings/autonomy', headers: h, payload: { threshold: 2 } })).statusCode).toBe(400);
    // Bước 13: chuyển nháp Zalo của nick sang AI mới → trả lại toàn trang; nhân viên thường không vào được.
    const z = await a.inject({ method: 'PUT', url: '/api/v1/ai-settings/zalo-draft', headers: h, payload: { channelAccountId: 'ca-zalo', omnichat: true } });
    expect(z.statusCode).toBe(200);
    expect(z.json().autonomy.zaloPersonal.accounts[0]).toMatchObject({ id: 'ca-zalo', omnichat: true });
    expect((await a.inject({ method: 'PUT', url: '/api/v1/ai-settings/zalo-draft', headers: h, payload: { channelAccountId: 'ca-web', omnichat: true } })).statusCode).toBe(422);
    expect((await a.inject({ method: 'PUT', url: '/api/v1/ai-settings/zalo-draft', headers: h, payload: { channelAccountId: 'ca-zalo' } })).statusCode).toBe(400);
  });
});
