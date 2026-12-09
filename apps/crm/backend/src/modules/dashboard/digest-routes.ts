/**
 * digest-routes.ts — Lô 8: bản tin tổng kết trong app (chỉ chủ và quản trị). Xem digest.ts.
 */
import type { FastifyInstance } from 'fastify';
import type { Server } from 'socket.io';
import { authMiddleware } from '../auth/auth-middleware.js';
import { requireRole } from '../auth/role-middleware.js';
import { logger } from '../../shared/utils/logger.js';
import { DIGEST_KINDS, digestView, generateDigest, listDigests, periodFor, readDigest, type DigestKind } from './digest.js';

const ID = /^[0-9a-f-]{36}$/i;

export async function digestRoutes(app: FastifyInstance): Promise<void> {
  const admin = { preHandler: [authMiddleware, requireRole('owner', 'admin')] };
  const emit = (orgId: string, event: string, payload: unknown) => {
    (app as unknown as { io?: Server }).io?.to(`org:${orgId}`).emit(event, payload);
  };

  app.get('/api/v1/digests', admin, async (request, reply) => {
    try {
      return await listDigests(request.user!);
    } catch (err) {
      logger.error('[digest] list lỗi:', err);
      return reply.status(500).send({ error: 'Không tải được bản tin' });
    }
  });

  app.get<{ Params: { id: string } }>('/api/v1/digests/:id', admin, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try {
      const d = await readDigest(request.user!, request.params.id.toLowerCase());
      return d ?? reply.status(404).send({ error: 'Không tìm thấy bản tin' });
    } catch (err) {
      logger.error('[digest] read lỗi:', err);
      return reply.status(500).send({ error: 'Không tải được bản tin' });
    }
  });

  // POST /api/v1/digests { kind } — tạo ngay bản tin của hôm nay (đã có thì làm lại với số mới nhất)
  app.post('/api/v1/digests', admin, async (request, reply) => {
    const kind = (request.body as { kind?: string } | null)?.kind;
    if (!DIGEST_KINDS.includes(kind as DigestKind)) return reply.status(400).send({ error: 'kind phải là morning | evening | weekly' });
    try {
      const user = request.user!;
      const r = await generateDigest(user.orgId, periodFor(kind as DigestKind, new Date()), { refresh: true });
      if (r.created) emit(user.orgId, 'digest:new', { id: r.digest.id, kind, title: r.digest.title });
      return { created: r.created, digest: digestView(r.digest, user.id) };
    } catch (err) {
      logger.error('[digest] tạo lỗi:', err);
      return reply.status(500).send({ error: 'Không tạo được bản tin' });
    }
  });
}
