/**
 * agent-action-routes.ts — TAKI OmniChat GĐ3 bước 9: việc bộ AI đã làm qua công cụ (ADR 0011). Giao diện ở bước 10–11.
 *
 *   GET  /api/v1/agent-actions?conversationId=&status=   việc AI đã làm / đề xuất (không gồm chạy bóng)
 *   POST /api/v1/agent-actions/:id/confirm               xác nhận đơn nháp AI đề xuất
 *   POST /api/v1/agent-actions/:id/dismiss               bỏ đơn nháp
 *
 * Owner / admin: cả tổ chức. Nhân viên: phải kèm conversationId và xem được khách của hội thoại (luật contact.view sẵn có).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Server } from 'socket.io';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../auth/auth-middleware.js';
import { AgentBridgeError } from './agent-bridge.js';
import { decideAgentAction, listAgentActions, type StaffUser } from './agent-tools.js';

const ID = /^[0-9a-f-]{36}$/i;
const STATUSES = ['done', 'proposed', 'confirmed', 'dismissed'];

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof AgentBridgeError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[agent-actions] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

const isAdmin = (u: StaffUser) => u.role === 'owner' || u.role === 'admin';

/** Nhân viên thường: chỉ việc của hội thoại có khách mình xem được. */
async function canSeeConversation(app: FastifyInstance, request: FastifyRequest, user: StaffUser, conversationId: string): Promise<boolean> {
  if (isAdmin(user)) return true;
  const conv = await prisma.conversation.findFirst({ where: { id: conversationId, orgId: user.orgId }, select: { contactId: true } });
  if (!conv?.contactId) return false;
  const policy = (app as unknown as { policy?: { check(action: string, ctx: Record<string, unknown>): Promise<boolean> } }).policy;
  if (!policy) return false;
  return policy.check('contact.view', { req: request, userId: user.id, orgId: user.orgId, resourceId: conv.contactId });
}

export async function agentActionRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    (app as unknown as { io?: Server }).io?.to(`org:${orgId}`).emit(event, payload);
  };
  const guard = { preHandler: authMiddleware };

  app.get<{ Querystring: { conversationId?: string; status?: string; limit?: string } }>('/api/v1/agent-actions', guard, async (request, reply) => {
    const user = request.user! as StaffUser;
    const { conversationId, status } = request.query;
    if (conversationId !== undefined && !ID.test(conversationId)) return reply.status(400).send({ error: 'conversationId không hợp lệ' });
    if (status !== undefined && !STATUSES.includes(status)) return reply.status(400).send({ error: `status phải là ${STATUSES.join(' | ')}` });
    if (!isAdmin(user) && !conversationId) return reply.status(403).send({ error: 'Cần chọn hội thoại' });
    try {
      if (conversationId && !(await canSeeConversation(app, request, user, conversationId))) return reply.status(404).send({ error: 'Không tìm thấy hội thoại' });
      const limit = request.query.limit ? Number(request.query.limit) : undefined;
      return { actions: await listAgentActions(user, { conversationId, status, ...(limit && Number.isFinite(limit) ? { limit } : {}) }) };
    } catch (err) {
      return fail(reply, err, 'tải việc AI');
    }
  });

  for (const decision of ['confirm', 'dismiss'] as const) {
    app.post<{ Params: { id: string } }>(`/api/v1/agent-actions/:id/${decision}`, guard, async (request, reply) => {
      const user = request.user! as StaffUser;
      if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
      try {
        const id = request.params.id.toLowerCase();
        const a = await prisma.agentAction.findFirst({ where: { id, orgId: user.orgId }, select: { conversationId: true } });
        if (!a || !(await canSeeConversation(app, request, user, a.conversationId))) return reply.status(404).send({ error: 'Không tìm thấy việc AI' });
        return await decideAgentAction(id, decision, user, { emit });
      } catch (err) {
        return fail(reply, err, decision === 'confirm' ? 'xác nhận đơn nháp' : 'bỏ đơn nháp');
      }
    });
  }
}
