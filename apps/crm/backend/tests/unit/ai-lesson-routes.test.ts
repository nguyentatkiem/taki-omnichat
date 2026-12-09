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
const { aiLessonRoutes } = await import('../../src/modules/agent-bridge/ai-lesson-routes.js');
const H = (role: string) => ({ 'x-test-user': JSON.stringify({ id: 'u1', orgId: 'o1', role }) });

describe('/api/v1/ai-lessons', () => {
  it('chỉ chủ và quản trị; id sai → 400; chữ sai → 400', async () => {
    const a = Fastify(); await a.register(aiLessonRoutes);
    expect((await a.inject({ url: '/api/v1/ai-lessons' })).statusCode).toBe(401);
    expect((await a.inject({ url: '/api/v1/ai-lessons', headers: H('member') })).statusCode).toBe(403);
    expect((await a.inject({ method: 'POST', url: '/api/v1/ai-lessons', headers: H('member'), payload: { text: 'abcdef' } })).statusCode).toBe(403);
    expect((await a.inject({ method: 'PATCH', url: '/api/v1/ai-lessons/xx', headers: H('owner'), payload: { action: 'approve' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: '/api/v1/ai-lessons', headers: H('admin'), payload: { text: 'ab' } })).statusCode).toBe(400);
  });
});
