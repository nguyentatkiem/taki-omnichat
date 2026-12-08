/**
 * conversation-ai-routes.ts — TAKI OmniChat GĐ3 bước 10: API cho giao diện chat (ADR 0012).
 *
 *   GET  /api/v1/conversations/handling-counts?channel=&accountIds=&threadType=  số đếm 3 tab + chuyển người quá hạn
 *   GET  /api/v1/conversations/:id/customer-360    hồ sơ gọn cột Khách 360 (lô 2c, ảnh B1)
 *   GET  /api/v1/conversations/:id/ai              trạng thái AI của hội thoại đang mở (tab, chuyển người, trạng thái)
 *   POST /api/v1/conversations/:id/handling        body { mode: 'human' | 'ai' | 'done' } — tắt AI · Trả lại cho AI · Xong
 *   GET  /api/v1/agent-runs/:id                    chi tiết lượt AI (ngăn "Vì sao AI trả lời vậy")
 *   POST /api/v1/agent-runs/:id/flag               body { note? } — "Báo AI trả lời sai"
 *
 * Danh sách chat lọc theo tab bằng ?handling=ai|human|done ở GET /api/v1/conversations (chat-routes).
 * Mọi route theo phạm vi hội thoại của danh sách chat: member chỉ nick / kênh được cấp quyền.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Server } from 'socket.io';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../auth/auth-middleware.js';
import { AgentBridgeError } from './agent-bridge.js';
import type { StaffUser } from './agent-handoff.js';
import { customer360 } from './customer-360.js';
import { HANDLING_MODES, agentRunDetail, conversationAi, flagAgentRun, handlingCounts, setHandling, type HandlingMode } from './conversation-ai.js';

const ID = /^[0-9a-f-]{36}$/i;

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof AgentBridgeError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[conversation-ai] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function conversationAiRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    (app as unknown as { io?: Server }).io?.to(`org:${orgId}`).emit(event, payload);
  };
  const guard = { preHandler: authMiddleware };

  app.get<{ Querystring: { channel?: string; accountIds?: string; accountId?: string; threadType?: string } }>(
    '/api/v1/conversations/handling-counts', guard, async (request, reply) => {
      const q = request.query;
      const accountIds = (q.accountIds || q.accountId || '').split(',').map((s) => s.trim()).filter((s) => ID.test(s));
      try {
        return await handlingCounts(request.user! as StaffUser, { channel: q.channel, accountIds, threadType: q.threadType });
      } catch (err) {
        return fail(reply, err, 'đếm hội thoại theo tab');
      }
    },
  );

  app.get<{ Params: { id: string } }>('/api/v1/conversations/:id/customer-360', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try {
      return await customer360(request.params.id.toLowerCase(), request.user! as StaffUser);
    } catch (err) {
      return fail(reply, err, 'đọc hồ sơ khách');
    }
  });

  app.get<{ Params: { id: string } }>('/api/v1/conversations/:id/ai', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try {
      return await conversationAi(request.params.id.toLowerCase(), request.user! as StaffUser);
    } catch (err) {
      return fail(reply, err, 'đọc trạng thái AI của hội thoại');
    }
  });

  app.post<{ Params: { id: string }; Body: { mode?: unknown } }>('/api/v1/conversations/:id/handling', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    const mode = (request.body as { mode?: unknown } | undefined)?.mode;
    if (!HANDLING_MODES.includes(mode as HandlingMode)) {
      return reply.status(400).send({ error: "mode phải là 'human' (tắt AI), 'ai' (trả lại cho AI) hoặc 'done' (xong)" });
    }
    try {
      return await setHandling(request.params.id.toLowerCase(), mode as HandlingMode, request.user! as StaffUser, { emit });
    } catch (err) {
      return fail(reply, err, 'đổi người lo hội thoại');
    }
  });

  app.get<{ Params: { id: string } }>('/api/v1/agent-runs/:id', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try {
      return await agentRunDetail(request.params.id.toLowerCase(), request.user! as StaffUser);
    } catch (err) {
      return fail(reply, err, 'đọc lượt AI');
    }
  });

  app.post<{ Params: { id: string }; Body: { note?: unknown } }>('/api/v1/agent-runs/:id/flag', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    const note = (request.body as { note?: unknown } | undefined)?.note;
    if (note !== undefined && typeof note !== 'string') return reply.status(400).send({ error: 'note phải là chữ' });
    try {
      return await flagAgentRun(request.params.id.toLowerCase(), (note ?? '').trim(), request.user! as StaffUser);
    } catch (err) {
      return fail(reply, err, 'báo AI trả lời sai');
    }
  });
}
