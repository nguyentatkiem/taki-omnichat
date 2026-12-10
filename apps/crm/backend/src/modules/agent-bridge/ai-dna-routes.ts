/**
 * ai-dna-routes.ts — Lô 11: Xưởng DNA doanh nghiệp (Cài đặt AI → DNA doanh nghiệp). Chủ và quản trị sửa, duyệt; chỉ
 * chủ kích hoạt (route trong ai-dna.ts kiểm). Xem ai-dna.ts.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Server } from 'socket.io';
import { authMiddleware } from '../auth/auth-middleware.js';
import { requireRole } from '../auth/role-middleware.js';
import { logger } from '../../shared/utils/logger.js';
import { activateDna, aiDraftDna, discardDraft, DnaError, getDna, startDraft, updateSection } from './ai-dna.js';

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof DnaError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[ai-dna] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function aiDnaRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    (app as unknown as { io?: Server }).io?.to(`org:${orgId}`).emit(event, payload);
  };
  const admin = { preHandler: [authMiddleware, requireRole('owner', 'admin')] };
  const run = (what: string, fn: (user: NonNullable<import('fastify').FastifyRequest['user']>) => Promise<unknown>) =>
    async (request: import('fastify').FastifyRequest, reply: FastifyReply) => {
      try { return await fn(request.user!); } catch (err) { return fail(reply, err, what); }
    };

  // GET — bản đang dùng, bản nháp, lịch sử phiên bản
  app.get('/api/v1/ai/dna', admin, run('đọc DNA', (u) => getDna(u)));
  // POST — mở bản nháp (chép bản đang dùng)
  app.post('/api/v1/ai/dna/draft', admin, run('mở bản nháp DNA', (u) => startDraft(u)));
  // DELETE — bỏ bản nháp
  app.delete('/api/v1/ai/dna/draft', admin, run('bỏ bản nháp DNA', (u) => discardDraft(u)));
  // PATCH — sửa / duyệt một mục { text?, approved? }
  app.patch<{ Params: { key: string } }>('/api/v1/ai/dna/draft/sections/:key', admin, async (request, reply) => {
    try { return await updateSection(request.user!, request.params.key, request.body); } catch (err) { return fail(reply, err, 'sửa mục DNA'); }
  });
  // POST — AI soạn các mục chưa duyệt { intro }
  app.post('/api/v1/ai/dna/draft/ai', admin, async (request, reply) => {
    try { return await aiDraftDna(request.user!, request.body); } catch (err) { return fail(reply, err, 'AI soạn DNA'); }
  });
  // POST — chủ kích hoạt (tắt mọi ô tự gửi)
  app.post('/api/v1/ai/dna/draft/activate', admin, async (request, reply) => {
    try { return await activateDna(request.user!, { emit }); } catch (err) { return fail(reply, err, 'kích hoạt DNA'); }
  });
}
