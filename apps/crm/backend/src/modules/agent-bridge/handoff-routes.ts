/**
 * handoff-routes.ts — TAKI OmniChat GĐ3 bước 7: việc "Cần người" cho nhân viên (giao diện ở bước 10). ADR 0009.
 *
 *   GET  /api/v1/handoffs              việc đang chờ (admin: cả tổ chức; nhân viên: việc giao mình + chưa giao ai)
 *   GET  /api/v1/handoffs/counts       { open, overdue } cho chuông / tab "Cần người"
 *   POST /api/v1/handoffs/:id/accept   Nhận việc
 *   POST /api/v1/handoffs/:id/assign   body { userId } — giao cho người khác (người mới bấm Nhận)
 *   POST /api/v1/handoffs/:id/resolve  body { next: 'ai' | 'done' } — Xong: trả lại cho AI hoặc đóng hội thoại
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Server } from 'socket.io';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../auth/auth-middleware.js';
import { AgentBridgeError } from './agent-bridge.js';
import { acceptHandoff, assignHandoff, handoffCounts, listOpenHandoffs, resolveHandoff } from './agent-handoff.js';

const ID = /^[0-9a-f-]{36}$/i;

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof AgentBridgeError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[handoff] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function handoffRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    (app as unknown as { io?: Server }).io?.to(`org:${orgId}`).emit(event, payload);
  };
  const guard = { preHandler: authMiddleware };

  app.get('/api/v1/handoffs', guard, async (request, reply) => {
    try {
      return { handoffs: await listOpenHandoffs(request.user!) };
    } catch (err) {
      return fail(reply, err, 'tải việc cần người');
    }
  });

  app.get('/api/v1/handoffs/counts', guard, async (request, reply) => {
    try {
      return await handoffCounts(request.user!);
    } catch (err) {
      return fail(reply, err, 'đếm việc cần người');
    }
  });

  app.post<{ Params: { id: string } }>('/api/v1/handoffs/:id/accept', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try {
      return await acceptHandoff(request.params.id.toLowerCase(), request.user!, { emit });
    } catch (err) {
      return fail(reply, err, 'nhận việc');
    }
  });

  app.post<{ Params: { id: string }; Body: { userId?: unknown } }>('/api/v1/handoffs/:id/assign', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    const userId = (request.body as { userId?: unknown } | undefined)?.userId;
    if (typeof userId !== 'string' || !ID.test(userId)) return reply.status(400).send({ error: 'userId không hợp lệ' });
    try {
      return await assignHandoff(request.params.id.toLowerCase(), userId.toLowerCase(), request.user!, { emit });
    } catch (err) {
      return fail(reply, err, 'giao việc');
    }
  });

  app.post<{ Params: { id: string }; Body: { next?: unknown } }>('/api/v1/handoffs/:id/resolve', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    const next = (request.body as { next?: unknown } | undefined)?.next;
    if (next !== 'ai' && next !== 'done') return reply.status(400).send({ error: "next phải là 'ai' (trả lại cho AI) hoặc 'done' (đóng)" });
    try {
      return await resolveHandoff(request.params.id.toLowerCase(), next, request.user!, { emit });
    } catch (err) {
      return fail(reply, err, 'đóng việc');
    }
  });
}
