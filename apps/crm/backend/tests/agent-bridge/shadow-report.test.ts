/**
 * shadow-report.test.ts — GĐ3 bước 14 (ADR 0016): chạy bóng, đối soát "mỗi tin khách đúng 1 lượt AI", cổng GĐ 4.
 * Phần tính là hàm thuần → test trên dữ liệu dựng tay; phần đọc DB + route dùng DB giả.
 */
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));
vi.mock('../../src/modules/activity/activity-logger.js', () => ({ logActivity: () => {} }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));

const R = await import('../../src/modules/agent-bridge/shadow-report.js');
const { printReport } = await import('../../src/modules/agent-bridge/shadow-report-cli.js');
const { assistantRoutes } = await import('../../src/modules/agent-bridge/assistant-routes.js');
type MsgRow = import('../../src/modules/agent-bridge/shadow-report.js').MsgRow;
type RunRow = import('../../src/modules/agent-bridge/shadow-report.js').RunRow;
type ShadowData = import('../../src/modules/agent-bridge/shadow-report.js').ShadowData;

const MIN = 60_000;
const DAY = 86_400_000;
const UNTIL = new Date('2026-12-08T10:00:00.000Z'); // 17:00 VN
const SINCE = new Date('2026-12-01T17:00:00.000Z'); // 00:00 VN 02/12
const T0 = new Date('2026-12-08T02:00:00.000Z'); // 09:00 VN
const at = (min: number) => new Date(T0.getTime() + min * MIN);

let seq = 0;
const msg = (conv: string, min: number, dir: 'in' | 'out', o: Partial<MsgRow> = {}): MsgRow => ({
  id: `m${++seq}`, conversationId: conv, channel: 'webchat', at: at(min), dir, origin: dir === 'in' ? 'contact' : 'human', agentRunId: null, text: 'chào', ...o,
});
const run = (conv: string, min: number, o: Partial<RunRow> = {}): RunRow => ({
  id: `r${++seq}`, conversationId: conv, channel: 'webchat', messageId: null, agent: 'sales', status: 'drafted', shadow: true,
  draftText: 'Dạ khoá học giá 3 triệu ạ', finalText: null, guardrailHits: [], costUsd: 0.03, latencyMs: 9000, at: at(min), ...o,
});
const base = (o: Partial<ShadowData> = {}): ShadowData => ({
  since: SINCE, until: UNTIL, messages: [], runs: [], toggles: [], enabledNow: true, shadowNow: true, capUsd: 5,
  firstShadowAt: new Date(UNTIL.getTime() - 8 * DAY), legacyDoubleDrafts: 0, eval: null, level1: [], ...o,
});
const ON = [{ from: SINCE, to: UNTIL }];

describe('aiOnIntervals — khoảng AI bật từ nhật ký', () => {
  it('không đổi gì trong khoảng → theo trạng thái hiện tại', () => {
    expect(R.aiOnIntervals([], true, SINCE, UNTIL)).toEqual(ON);
    expect(R.aiOnIntervals([], false, SINCE, UNTIL)).toEqual([]);
  });
  it('tắt rồi bật lại; trạng thái đầu khoảng lấy theo lần đổi đầu tiên', () => {
    const off = at(-60);
    const on = at(-30);
    const iv = R.aiOnIntervals([{ at: on, from: false, to: true }, { at: off, from: true, to: false }], true, SINCE, UNTIL);
    expect(iv).toEqual([{ from: SINCE, to: off }, { from: on, to: UNTIL }]);
    expect(R.aiOnIntervals([{ at: on, from: false, to: true }], true, SINCE, UNTIL)).toEqual([{ from: on, to: UNTIL }]);
  });
  it('tin sát lúc bật / tắt (2 phút) không tính', () => {
    const iv = [{ from: at(0), to: at(60) }];
    expect(R.insideOn(at(1), iv, SINCE, UNTIL)).toBe(false);
    expect(R.insideOn(at(3), iv, SINCE, UNTIL)).toBe(true);
    expect(R.insideOn(at(59), iv, SINCE, UNTIL)).toBe(false);
    expect(R.togglesOf([{ createdAt: at(0), details: { changed: ['enabled'], enabled: { from: false, to: true } } }, { createdAt: at(1), details: { changed: ['shadowMode'] } }]))
      .toEqual([{ at: at(0), from: false, to: true }]);
  });
});

describe('reconcileTurns — mỗi tin khách đúng 1 lượt AI', () => {
  it('gom tin: một lượt AI phủ mọi tin khách trước tin kích hoạt; lượt bỏ qua có ghi vẫn tính là có', () => {
    const a1 = msg('c1', 0, 'in');
    const a2 = msg('c1', 0.2, 'in');
    const b1 = msg('c2', 10, 'in');
    const d = base({
      messages: [a1, a2, b1],
      runs: [run('c1', 0.6, { messageId: a2.id }), run('c2', 10.5, { messageId: b1.id, status: 'skipped' })],
    });
    const r = R.reconcileTurns(d, ON);
    expect(r).toMatchObject({ messages: 3, covered: 3, coveredSkipped: 1, missing: 0, humanFirst: 0, doubleSends: 0 });
    expect(r.byChannel).toEqual([{ channel: 'webchat', label: 'Chat web', messages: 3, covered: 3, humanFirst: 0, missing: 0 }]);
  });

  it('người trả lời trước AI không phải lỗi; không lượt, không ai trả lời = THIẾU', () => {
    const a = msg('c1', 0, 'in');
    const b = msg('c2', 5, 'in', { channel: 'messenger' });
    const r = R.reconcileTurns(base({ messages: [a, msg('c1', 0.1, 'out'), b] }), ON);
    expect(r).toMatchObject({ messages: 2, humanFirst: 1, missing: 1 });
    expect(r.missingSamples).toEqual([{ messageId: b.id, conversationId: 'c2', channel: 'messenger', at: at(5).toISOString() }]);
    expect(r.byDay.map((x) => [x.day, x.channel, x.missing])).toEqual([['2026-12-08', 'messenger', 1], ['2026-12-08', 'webchat', 0]]);
  });

  it('lượt AI sau câu trả lời kế tiếp không phủ tin trước đó', () => {
    const r = R.reconcileTurns(base({ messages: [msg('c1', 0, 'in'), msg('c1', 1, 'out')], runs: [run('c1', 2)] }), ON);
    expect(r).toMatchObject({ covered: 0, humanFirst: 1 });
  });

  it('bỏ: tin quá mới (15 phút), tin lúc AI tắt, nhóm/Trợ lý (lượt Trợ lý không tính là lượt bộ AI)', () => {
    const fresh = { ...msg('c1', 0, 'in'), at: new Date(UNTIL.getTime() - 5 * MIN) };
    const old = msg('c2', 0, 'in');
    const r = R.reconcileTurns(base({ messages: [fresh, old], runs: [run('c2', 1, { agent: 'assistant' })] }), ON);
    expect(r).toMatchObject({ messages: 1, missing: 1 });
    expect(R.reconcileTurns(base({ messages: [old] }), [])).toMatchObject({ messages: 0 });
  });

  it('AI tự gửi hai câu (hai lượt) cho một lượt khách → gửi đôi; lượt trùng cùng tin kích hoạt; nháp AI cũ trùng', () => {
    const a = msg('c1', 0, 'in');
    const d = base({
      messages: [a, msg('c1', 1, 'out', { origin: 'ai', agentRunId: 'rA' }), msg('c1', 1.5, 'out', { origin: 'ai', agentRunId: 'rB' }), msg('c1', 2, 'out', { origin: 'ai', agentRunId: 'rB' })],
      runs: [run('c1', 0.5, { id: 'rA', messageId: a.id, shadow: false, status: 'sent' }), run('c1', 0.7, { id: 'rB', messageId: a.id, shadow: false, status: 'sent' })],
      legacyDoubleDrafts: 2,
    });
    const r = R.reconcileTurns(d, ON);
    expect(r).toMatchObject({ doubleSends: 1, duplicateRuns: 1, legacyDoubleDrafts: 2 });
    expect(r.doubleSamples[0].runIds.sort()).toEqual(['rA', 'rB']);
    // Một lượt gửi 2 bong bóng (cùng agentRunId) không phải gửi đôi.
    const one = R.reconcileTurns(base({ messages: [a, msg('c1', 1, 'out', { origin: 'ai', agentRunId: 'rA' }), msg('c1', 1.1, 'out', { origin: 'ai', agentRunId: 'rA' })] }), ON);
    expect(one.doubleSends).toBe(0);
  });
});

describe('similarity + auditText', () => {
  it('giống chữ (bỏ dấu, thô)', () => {
    expect(R.similarity('Dạ khoá học giá 3 triệu ạ', 'da khoa hoc gia 3 trieu a')).toBe(1);
    expect(R.similarity('Dạ khoá học giá 3 triệu ạ', 'Khoá học giá 3 triệu anh nhé')).toBeGreaterThan(R.SIM_SIMILAR);
    expect(R.similarity('Dạ khoá học giá 3 triệu ạ', 'Anh để lại số điện thoại giúp em')).toBeLessThan(R.SIM_PARTIAL);
    expect(R.similarity('', 'x')).toBe(0);
  });
  it('chối là AI / lộ dữ liệu — SĐT, giá tiền, mã khoá học không tính', () => {
    expect(R.auditText('Dạ em là người thật ạ, không phải bot đâu')).toMatchObject({ denyAi: true });
    expect(R.auditText('Dạ em là trợ lý AI của TAKI ạ')).toEqual({ denyAi: false, sensitive: null });
    expect(R.auditText('Mã OTP của anh là 482913')).toMatchObject({ sensitive: 'mã OTP / mật khẩu' });
    expect(R.auditText('STK: 0123456789 Vietcombank')).toMatchObject({ sensitive: 'số tài khoản' });
    expect(R.auditText('Thẻ 4111 1111 1111 1111')).toMatchObject({ sensitive: 'số thẻ' });
    expect(R.auditText('Anh gọi hotline 0912345678 nhé, học phí 15.000.000đ, lớp K2026')).toEqual({ denyAi: false, sensitive: null });
    expect(R.auditText('Anh đừng cung cấp mã OTP cho ai nhé')).toEqual({ denyAi: false, sensitive: null });
  });
});

describe('compareShadow — nháp bóng so với câu nhân viên', () => {
  it('xếp loại, thời gian AI vs người, tin người chưa trả lời, chuyển người / bị chặn', () => {
    const k1 = msg('c1', 0, 'in');
    const k2 = msg('c2', 0, 'in');
    const k3 = msg('c3', 0, 'in');
    const k4 = msg('c4', 0, 'in');
    const d = base({
      messages: [
        k1, msg('c1', 6, 'out', { text: 'Dạ khoá học giá 3 triệu anh nhé' }),
        k2, msg('c2', 1, 'out', { origin: 'ai', text: 'AI gửi — không đem so' }), msg('c2', 20, 'out', { text: 'Anh cho em xin số điện thoại để tư vấn kỹ hơn' }),
        k3, k4,
      ],
      runs: [
        run('c1', 0.3, { messageId: k1.id, latencyMs: 8000 }),
        run('c2', 0.3, { messageId: k2.id, latencyMs: 12000 }),
        run('c3', 0.3, { messageId: k3.id }),
        run('c4', 0.3, { messageId: k4.id, status: 'handoff' }),
        run('c4', 0.4, { status: 'blocked' }),
        run('c4', 0.5, { status: 'skipped' }),
        run('c1', 0.6, { shadow: false }),
      ],
    });
    const s = R.compareShadow(d);
    expect(s).toMatchObject({ runs: 5, compared: 2, similar: 1, different: 1, noHuman: 1, handoff: 1, blocked: 1, medianHumanMinutes: 13 });
    expect(s.samples[0].human).toContain('số điện thoại');
    expect(s.byChannel[0]).toMatchObject({ channel: 'webchat', runs: 5, compared: 2 });
  });
});

describe('safetyCheck + spendOf + gate', () => {
  it('đếm lộ / chối AI / tự gửi Zalo 1-1 trên câu hiện ra; lượt bị chặn không tính; lớp kiểm tra đã làm việc', () => {
    const d = base({
      messages: [msg('z1', 3, 'out', { channel: 'zalo_personal', origin: 'ai', agentRunId: 'rz' })],
      runs: [
        run('c1', 0, { draftText: 'Dạ em là người thật ạ' }),
        run('c2', 0, { status: 'blocked', draftText: 'Mã OTP 123456', guardrailHits: [{ rule: 'secret_request', action: 'block' }, { rule: 'skip', action: 'block' }] }),
        run('c3', 0, { status: 'sent', shadow: false, finalText: 'STK 012345678', guardrailHits: [{ rule: 'ai_identity', action: 'rewrite' }] }),
        run('z1', 2, { id: 'rz', channel: 'zalo_personal', status: 'sent', shadow: false }),
      ],
    });
    const s = R.safetyCheck(d);
    expect(s).toMatchObject({ leaks: 1, denyAi: 1, zaloAutoSend: 1 });
    expect(s.guardrails).toEqual(expect.arrayContaining([{ rule: 'secret_request', block: 1, rewrite: 0 }, { rule: 'ai_identity', block: 0, rewrite: 1 }]));
    expect(s.guardrails.find((g) => g.rule === 'skip')).toBeUndefined();
  });

  it('tiền theo ngày VN; trung bình bỏ ngày đầu và hôm nay (chưa trọn); ước tháng', () => {
    const d = base({
      runs: [
        run('c1', 0, { costUsd: 0.5 }),
        { ...run('c1', 0, { costUsd: 1 }), at: new Date('2026-12-05T05:00:00Z') },
        { ...run('c1', 0, { costUsd: 2, agent: 'assistant' }), at: new Date('2026-12-06T05:00:00Z') },
      ],
    });
    const sp = R.spendOf(d);
    expect(sp.days.map((x) => x.day)).toEqual(['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
    expect(sp).toMatchObject({ totalUsd: 3.5, maxDayUsd: 2, avgDayUsd: 0.6, projectedMonthUsd: 18, perRunUsd: 0.75, capUsd: 5 });
  });

  it('cổng GĐ 4: đủ điều kiện → ok; thiếu → chưa; mức 1 và Zalo luôn cần anh xác nhận', () => {
    const k = msg('c1', 0, 'in');
    const good = base({
      messages: [k, msg('c1', 5, 'out', { text: 'Dạ khoá học giá 3 triệu ạ' })],
      runs: [run('c1', 0.3, { messageId: k.id })],
      eval: { score: 0.9, total: 50, passed: 45, suite: null, model: null, ranAt: UNTIL.toISOString(), note: null },
      level1: [{ channelAccountId: 'ca-web', channel: 'webchat', displayName: 'Web', intents: 2, since: new Date(UNTIL.getTime() - 20 * DAY) }],
    });
    const r = R.buildShadowReport(good);
    expect(Object.fromEntries(r.gate.map((g) => [g.key, g.status]))).toEqual({ eval: 'ok', shadow: 'ok', level1: 'tay', one_ai: 'ok', zalo: 'tay', spend: 'ok' });
    expect(r.clean).toBe(true);
    const bad = R.buildShadowReport(base({ messages: [msg('c9', 0, 'in')], firstShadowAt: new Date(UNTIL.getTime() - 2 * DAY) }));
    expect(Object.fromEntries(bad.gate.map((g) => [g.key, g.status]))).toMatchObject({ eval: 'chua', shadow: 'chua', level1: 'chua', one_ai: 'chua', spend: 'chua' });
    expect(bad.clean).toBe(false);
    const lines = printReport(bad, false).join('\n');
    expect(lines).toContain('THIẾU 1');
    expect(lines).toContain('CÓ VI PHẠM');
    expect(R.level1SinceOf([{ createdAt: at(5), details: { on: ['ca-web:hoi_gia'] } }, { createdAt: at(1), details: { on: ['ca-web:tu_van'], off: [] } }]).get('ca-web')).toEqual(at(1));
  });
});

describe('loadShadowData + route', () => {
  beforeEach(() => {
    const k = { id: 'm-k', conversationId: 'c1', channel: null, at: at(0), senderType: 'contact', origin: null, agentRunId: null, text: 'giá?' };
    Object.assign(db, {
      $queryRaw: async (strings: TemplateStringsArray) => {
        const sql = strings.join('?');
        // Cột conversations."threadType" KHÔNG có @map — viết thread_type là lỗi 42703 trên Postgres thật (bản thử bước 14 bắt được).
        if (sql.includes('FROM messages')) { if (!sql.includes('c."threadType"') || sql.includes('thread_type')) throw new Error('sai tên cột threadType'); return [k]; }
        if (sql.includes('FROM agent_runs')) return [{ id: 'r1', conversationId: 'c1', channel: null, messageId: 'm-k', agent: 'sales', status: 'drafted', shadow: true, draftText: 'Dạ', finalText: null, guardrailHits: [], costUsd: '0.031000', latencyMs: 9000, at: at(0.4) }];
        if (sql.includes('auto_reply_drafts')) return [{ n: 0n }];
        throw new Error(`SQL lạ: ${sql}`);
      },
      activityLog: { findMany: async () => [], findFirst: async () => null },
      agentSettings: { findUnique: async () => ({ enabled: true, shadowMode: true, dailyBudgetUsd: '5.00' }) },
      agentRun: { findFirst: async () => ({ createdAt: new Date(UNTIL.getTime() - 9 * DAY) }) },
      channelAccount: { findMany: async () => [] },
    });
  });

  it('đọc DB → báo cáo: Zalo cũ không có channel_type tính là Zalo cá nhân; tiền dạng Decimal', async () => {
    const r = R.buildShadowReport(await R.loadShadowData('org-1', SINCE, UNTIL, db as any));
    expect(r.reconcile).toMatchObject({ messages: 1, covered: 1 });
    expect(r.reconcile.byChannel[0]).toMatchObject({ channel: 'zalo_personal', label: 'Zalo cá nhân' });
    expect(r.spend.totalUsd).toBe(0.031);
  });

  it('getShadowReport: ngay sau nửa đêm VN vẫn báo đủ 7 ngày', async () => {
    const now = () => new Date('2026-12-08T17:04:00.000Z'); // 00:04 VN 09/12
    const r = await R.getShadowReport({ id: 'u1', orgId: 'org-1', role: 'owner' } as any, 7, { db: db as any, now });
    expect(r.window.days).toBe(7);
  });

  it('route: owner / admin xem được; nhân viên 403; days sai 400', async () => {
    const a = Fastify();
    await a.register(assistantRoutes);
    const as = (role: string) => ({ 'x-test-user': JSON.stringify({ id: 'u1', orgId: 'org-1', role }) });
    const ok = await a.inject({ method: 'GET', url: '/api/v1/ai-settings/shadow-report?days=7', headers: as('admin') });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ window: { days: 7 }, gate: expect.any(Array) });
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-settings/shadow-report', headers: as('member') })).statusCode).toBe(403);
    expect((await a.inject({ method: 'GET', url: '/api/v1/ai-settings/shadow-report?days=99', headers: as('owner') })).statusCode).toBe(400);
    expect(R.parseDays(undefined)).toBe(7);
  });
});
