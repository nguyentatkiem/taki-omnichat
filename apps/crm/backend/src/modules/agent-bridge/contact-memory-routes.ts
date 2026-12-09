/**
 * contact-memory-routes.ts — Lô 7b: nhân viên xem / xoá trí nhớ AI về một khách (Hồ sơ khách). Xem contact-memory.ts.
 * Cùng cổng phạm vi với hồ sơ khách (policy 'contact.view'): ngoài phạm vi → 404.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authMiddleware } from '../auth/auth-middleware.js';
import { logger } from '../../shared/utils/logger.js';
import { forgetContactMemory, listContactMemory, MemoryError } from './contact-memory.js';

const ID = /^[0-9a-f-]{36}$/i;
type P = { Params: { id: string; memoryId?: string } };

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof MemoryError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[contact-memory] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function contactMemoryRoutes(app: FastifyInstance): Promise<void> {
  const visible = async (request: FastifyRequest<P>, reply: FastifyReply): Promise<boolean> => {
    const { id, memoryId } = request.params;
    if (!ID.test(id) || (memoryId !== undefined && !ID.test(memoryId))) {
      reply.status(400).send({ error: 'id không hợp lệ' });
      return false;
    }
    const user = request.user!;
    const policy = (app as unknown as { policy?: { check: (k: string, c: unknown) => Promise<boolean> } }).policy;
    const ok = policy ? await policy.check('contact.view', { req: request, userId: user.id, orgId: user.orgId, resourceId: id }) : true;
    if (!ok) reply.status(404).send({ error: 'Không tìm thấy khách' });
    return ok;
  };

  app.get<P>('/api/v1/contacts/:id/memory', { preHandler: authMiddleware }, async (request, reply) => {
    if (!(await visible(request, reply))) return;
    try {
      return await listContactMemory(request.user!, request.params.id.toLowerCase());
    } catch (err) {
      return fail(reply, err, 'đọc trí nhớ khách');
    }
  });
  app.delete<P>('/api/v1/contacts/:id/memory', { preHandler: authMiddleware }, async (request, reply) => {
    if (!(await visible(request, reply))) return;
    try {
      return await forgetContactMemory(request.user!, request.params.id.toLowerCase(), null);
    } catch (err) {
      return fail(reply, err, 'xoá trí nhớ khách');
    }
  });
  app.delete<P>('/api/v1/contacts/:id/memory/:memoryId', { preHandler: authMiddleware }, async (request, reply) => {
    if (!(await visible(request, reply))) return;
    try {
      return await forgetContactMemory(request.user!, request.params.id.toLowerCase(), request.params.memoryId!.toLowerCase());
    } catch (err) {
      return fail(reply, err, 'xoá trí nhớ khách');
    }
  });
}
