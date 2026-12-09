import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));
const { reportRoutes } = await import('../../src/modules/dashboard/report-routes.js');
const H = (role: string) => ({ 'x-test-user': JSON.stringify({ id: 'u1', orgId: 'o1', role }) });

describe('GET /api/v1/admin/overview', () => {
  it('cần đăng nhập, chỉ chủ và quản trị; khoảng ngày sai → 400', async () => {
    const a = Fastify(); await a.register(reportRoutes);
    expect((await a.inject({ url: '/api/v1/admin/overview' })).statusCode).toBe(401);
    expect((await a.inject({ url: '/api/v1/admin/overview', headers: H('member') })).statusCode).toBe(403);
    expect((await a.inject({ url: '/api/v1/admin/overview?from=2026-01-01&to=2026-12-09', headers: H('owner') })).statusCode).toBe(400);
    expect((await a.inject({ url: '/api/v1/admin/overview?from=xx', headers: H('admin') })).statusCode).toBe(400);
  });
});
