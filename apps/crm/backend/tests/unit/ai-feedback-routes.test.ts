import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  aiFeedback: { findMany: vi.fn(async () => [
    { kind: 'edited', reason: null, note: null, editRatio: 0.25, beforeText: 'AI viết', afterText: 'Người sửa', createdAt: new Date('2026-12-09T02:00:00Z'), userId: 'u1' },
  ]) },
  agentRun: { groupBy: vi.fn(async () => [{ status: 'sent', _count: { _all: 4 } }]) },
  user: { findMany: vi.fn(async () => [{ id: 'u1', fullName: 'Mai Anh' }]) },
}));
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));
const { aiFeedbackRoutes } = await import('../../src/modules/agent-bridge/ai-feedback-routes.js');

const H = (role: string) => ({ 'x-test-user': JSON.stringify({ id: 'u1', orgId: 'o1', role }) });

describe('GET /api/v1/ai-feedback/summary', () => {
  it('chỉ chủ và quản trị xem được', async () => {
    const a = Fastify(); await a.register(aiFeedbackRoutes);
    expect((await a.inject({ url: '/api/v1/ai-feedback/summary' })).statusCode).toBe(401);
    expect((await a.inject({ url: '/api/v1/ai-feedback/summary', headers: H('member') })).statusCode).toBe(403);
    const res = await a.inject({ url: '/api/v1/ai-feedback/summary?from=2026-12-03&to=2026-12-09', headers: H('owner') });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.counts).toMatchObject({ edited: 1, autoSent: 4 });
    expect(body.examples[0]).toMatchObject({ before: 'AI viết', after: 'Người sửa', by: 'Mai Anh' });
    // lọc đúng tổ chức + ranh giới ngày giờ VN
    const where = (db.aiFeedback.findMany.mock.calls[0] as any)[0].where;
    expect(where.orgId).toBe('o1');
    expect(where.createdAt.gte.toISOString()).toBe('2026-12-02T17:00:00.000Z');
    expect(where.createdAt.lt.toISOString()).toBe('2026-12-09T17:00:00.000Z');
  });

  it('khoảng ngày sai → 400', async () => {
    const a = Fastify(); await a.register(aiFeedbackRoutes);
    expect((await a.inject({ url: '/api/v1/ai-feedback/summary?from=2026-01-01&to=2026-12-09', headers: H('admin') })).statusCode).toBe(400);
    expect((await a.inject({ url: '/api/v1/ai-feedback/summary?from=abc', headers: H('admin') })).statusCode).toBe(400);
  });
});
