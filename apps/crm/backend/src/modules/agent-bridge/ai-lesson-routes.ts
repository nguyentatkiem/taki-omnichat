/**
 * ai-lesson-routes.ts — Lô 7: sổ bài học của AI (chỉ chủ và quản trị). Xem ai-lessons.ts.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Server } from 'socket.io';
import { authMiddleware } from '../auth/auth-middleware.js';
import { requireRole } from '../auth/role-middleware.js';
import { logger } from '../../shared/utils/logger.js';
import { createLesson, LessonError, listLessons, reviewLesson } from './ai-lessons.js';

const ID = /^[0-9a-f-]{36}$/i;

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof LessonError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[ai-lessons] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function aiLessonRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    (app as unknown as { io?: Server }).io?.to(`org:${orgId}`).emit(event, payload);
  };
  const admin = { preHandler: [authMiddleware, requireRole('owner', 'admin')] };

  // GET /api/v1/ai-lessons — quét đề xuất mới từ vòng học rồi trả đề xuất chờ duyệt + bài đang dùng
  app.get('/api/v1/ai-lessons', admin, async (request, reply) => {
    try {
      return await listLessons(request.user!.orgId);
    } catch (err) {
      return fail(reply, err, 'đọc bài học');
    }
  });
  // POST /api/v1/ai-lessons — chủ tự viết bài học (đã duyệt luôn)
  app.post('/api/v1/ai-lessons', admin, async (request, reply) => {
    try {
      return await createLesson(request.user!, (request.body ?? {}) as Record<string, unknown>, { emit });
    } catch (err) {
      return fail(reply, err, 'thêm bài học');
    }
  });
  // PATCH /api/v1/ai-lessons/:id { action: approve | reject | retire, text?, question?, intent? }
  app.patch<{ Params: { id: string } }>('/api/v1/ai-lessons/:id', admin, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try {
      return await reviewLesson(request.user!, request.params.id.toLowerCase(), (request.body ?? {}) as Record<string, unknown>, { emit });
    } catch (err) {
      return fail(reply, err, 'duyệt bài học');
    }
  });
}
