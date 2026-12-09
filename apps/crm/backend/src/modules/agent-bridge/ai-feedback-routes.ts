/**
 * ai-feedback-routes.ts — Lô 6: chỉ số vòng học. Chỉ chủ và quản trị xem (có câu AI soạn và câu nhân viên gửi).
 */
import type { FastifyInstance } from 'fastify';
import { authMiddleware } from '../auth/auth-middleware.js';
import { requireRole } from '../auth/role-middleware.js';
import { ReportRangeError, resolveRange, vnStart } from '../dashboard/omni-report.js';
import { logger } from '../../shared/utils/logger.js';
import { getFeedbackSummary } from './ai-feedback.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export async function aiFeedbackRoutes(app: FastifyInstance): Promise<void> {
  const admin = { preHandler: [authMiddleware, requireRole('owner', 'admin')] };

  // GET /api/v1/ai-feedback/summary?from=YYYY-MM-DD&to=YYYY-MM-DD (mặc định 7 ngày, tối đa 31, ngày giờ VN)
  app.get('/api/v1/ai-feedback/summary', admin, async (request, reply) => {
    const q = request.query as { from?: string; to?: string };
    try {
      const range = resolveRange({ from: q.from || undefined, to: q.to || undefined }, new Date());
      const bounds = { start: vnStart(range.from), end: new Date(vnStart(range.to).getTime() + DAY_MS) };
      return await getFeedbackSummary(request.user!.orgId, { from: range.from, to: range.to }, bounds);
    } catch (err) {
      if (err instanceof ReportRangeError) return reply.status(400).send({ error: err.message });
      logger.error('[ai-feedback] summary lỗi:', err);
      return reply.status(500).send({ error: 'Không tải được chỉ số vòng học' });
    }
  });
}
