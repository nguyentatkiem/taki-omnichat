/**
 * agent-bridge-routes.ts — TAKI OmniChat GĐ3 bước 1: API nội bộ cho bộ AI (Agent Runtime).
 *
 *   GET  /api/internal/agent/context/:conversationId  → ngữ cảnh (30 tin, hồ sơ gộp, mức tự chủ, cửa sổ 24h)
 *   POST /api/internal/agent/runs                     body: lượt AI → { id, status: created | duplicate }
 *   GET  /api/internal/agent/spend?orgId=&day=        → { orgId, day, costUsd } tiền đã tiêu trong ngày VN (bước 4)
 *
 * CHỈ cho bộ AI cùng máy — cùng 3 lớp bảo vệ với route nội bộ GĐ1–2:
 * token nội bộ (OPC_INTERNAL_TOKEN) · chỉ loopback · từ chối request đi qua proxy.
 * Mã trả về: 400/409/422 = dữ liệu sai (bộ AI bỏ) · 404/5xx = thử lại sau.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Server } from 'socket.io';
import { logger } from '../../shared/utils/logger.js';
import { isDirectLoopback, tokenMatches } from '../channels/internal-send-routes.js';
import { AgentBridgeError, createAgentRun, loadAgentContext, spentOnDay } from './agent-bridge.js';
import { validateRunInput } from './agent-bridge-validate.js';

function guard(request: FastifyRequest, reply: FastifyReply): boolean {
  const token = process.env.OPC_INTERNAL_TOKEN ?? '';
  if (!token) { reply.status(503).send({ error: 'Bộ AI chưa bật trên máy chủ này (thiếu OPC_INTERNAL_TOKEN)' }); return false; }
  if (!isDirectLoopback(request)) { reply.status(403).send({ error: 'Chỉ nhận yêu cầu nội bộ' }); return false; }
  const given = request.headers['x-opc-internal-token'];
  if (!tokenMatches(typeof given === 'string' ? given : undefined, token)) { reply.status(401).send({ error: 'Sai token nội bộ' }); return false; }
  return true;
}

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof AgentBridgeError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[agent-bridge] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function agentBridgeRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    const io = (app as unknown as { io?: Server }).io;
    io?.to(`org:${orgId}`).emit(event, payload);
  };

  app.get<{ Params: { conversationId: string } }>('/api/internal/agent/context/:conversationId', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const id = request.params.conversationId;
    if (!id || id.length > 100) return reply.status(400).send({ error: 'conversationId không hợp lệ' });
    try {
      return await loadAgentContext(id);
    } catch (err) {
      return fail(reply, err, 'lấy ngữ cảnh');
    }
  });

  app.post('/api/internal/agent/runs', { bodyLimit: 256 * 1024 }, async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const parsed = validateRunInput(request.body);
    if (!parsed.ok) return reply.status(400).send({ error: parsed.error });
    try {
      const result = await createAgentRun(parsed.value, { emit });
      return reply.status(result.status === 'created' ? 201 : 200).send(result);
    } catch (err) {
      return fail(reply, err, 'ghi lượt AI');
    }
  });

  app.get<{ Querystring: { orgId?: string; day?: string } }>('/api/internal/agent/spend', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const { orgId, day } = request.query;
    if (!orgId || orgId.length > 100 || !day) return reply.status(400).send({ error: 'Cần orgId và day (YYYY-MM-DD)' });
    try {
      return { orgId, day, costUsd: await spentOnDay(orgId, day) };
    } catch (err) {
      return fail(reply, err, 'đọc chi tiêu AI');
    }
  });
}
