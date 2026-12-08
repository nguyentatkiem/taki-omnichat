/**
 * agent-bridge-routes.ts — TAKI OmniChat GĐ3 bước 1: API nội bộ cho bộ AI (Agent Runtime).
 *
 *   GET  /api/internal/agent/context/:conversationId  → ngữ cảnh (30 tin, hồ sơ gộp, mức tự chủ, cửa sổ 24h)
 *   POST /api/internal/agent/runs                     body: lượt AI → { id, status: created | duplicate }
 *   GET  /api/internal/agent/spend?orgId=&day=        → { orgId, day, costUsd } tiền đã tiêu trong ngày VN (bước 4)
 *   POST /api/internal/agent/runs/:id/send            → tự gửi lượt AI (bước 6; kiểm lại mọi điều kiện, không đủ → thanh nháp)
 *   POST /api/internal/agent/handoff                  → chuyển người (bước 7): Handoff + giao người + handledBy=human
 *   GET  /api/internal/agent/knowledge?orgId=&q=      → kho tri thức cho một lượt (bước 8): nguyên kho nếu nhỏ, không thì đoạn tìm thấy
 *   GET  /api/internal/agent/knowledge/search?orgId=&q= → công cụ "tìm tri thức" (bước 9): tối đa 5 đoạn
 *   GET  /api/internal/agent/tools/profile/:conversationId → công cụ "xem hồ sơ khách" (SĐT / email dạng che)
 *   GET  /api/internal/agent/tools/phones/:conversationId  → SĐT khách để tra đơn (không đưa model)
 *   POST /api/internal/agent/actions                    → công cụ ghi: đổi trạng thái, gắn tag, đặt lịch, đơn nháp (ADR 0011)
 *   POST /api/internal/agent/evals                      → kết quả một lần chạy eval (bước 12 gọi; trang Cài đặt AI đọc, ADR 0013)
 *   GET  /api/internal/agent/ownership                  → kênh nào bộ AI mới đang lo (bước 13; Agentic AI hỏi để im lặng đúng chỗ, ADR 0015)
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
import { validateActionInput, validateHandoffInput, validateRunInput } from './agent-bridge-validate.js';
import { createHandoff } from './agent-handoff.js';
import { agentKnowledge, searchKnowledge } from '../knowledge/knowledge-service.js';
import { contactPhones, customerProfile, runAgentAction } from './agent-tools.js';
import { draftRunToBar, sendAgentRun } from './agent-send.js';
import { recordEval } from './ai-settings.js';
import { loadOwnership } from './ai-ownership.js';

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
      const input = parsed.value;
      const result = await createAgentRun(input, { emit });
      // Bước 6: nháp không xin tự gửi → lên thanh nháp (lỗi ở đây không làm hỏng việc ghi lượt; ghi lại cùng id → không tạo thêm).
      if (input.status === 'drafted' && !input.shadow && input.delivery !== 'auto_send') {
        await draftRunToBar(input.id, emit).catch((err) => logger.error('[agent-bridge] đưa nháp lên thanh nháp lỗi:', err));
      }
      return reply.status(result.status === 'created' ? 201 : 200).send(result);
    } catch (err) {
      return fail(reply, err, 'ghi lượt AI');
    }
  });

  app.post<{ Params: { id: string } }>('/api/internal/agent/runs/:id/send', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const id = request.params.id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply.status(400).send({ error: 'id lượt không hợp lệ' });
    try {
      return await sendAgentRun(id.toLowerCase(), { emit });
    } catch (err) {
      return fail(reply, err, 'tự gửi lượt AI');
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

  app.post('/api/internal/agent/handoff', { bodyLimit: 32 * 1024 }, async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const parsed = validateHandoffInput(request.body);
    if (!parsed.ok) return reply.status(400).send({ error: parsed.error });
    try {
      const result = await createHandoff(parsed.value, { emit });
      return reply.status(result.status === 'created' ? 201 : 200).send(result);
    } catch (err) {
      return fail(reply, err, 'chuyển người');
    }
  });

  app.get<{ Querystring: { orgId?: string; q?: string } }>('/api/internal/agent/knowledge', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const orgId = String(request.query.orgId ?? '');
    if (!orgId || orgId.length > 100) return reply.status(400).send({ error: 'Thiếu orgId' });
    try {
      return await agentKnowledge(orgId, String(request.query.q ?? '').slice(0, 1000));
    } catch (err) {
      return fail(reply, err, 'đọc kho tri thức');
    }
  });

  // ── Bước 9: công cụ cho AI ──
  app.get<{ Querystring: { orgId?: string; q?: string } }>('/api/internal/agent/knowledge/search', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const orgId = String(request.query.orgId ?? '');
    if (!orgId || orgId.length > 100) return reply.status(400).send({ error: 'Thiếu orgId' });
    try {
      const found = await searchKnowledge(orgId, String(request.query.q ?? '').slice(0, 500), 5);
      return { results: found.map(({ chunkId, docId, title, kind, content }) => ({ chunkId, docId, title, kind, content })) };
    } catch (err) {
      return fail(reply, err, 'tìm tri thức');
    }
  });

  app.get<{ Params: { conversationId: string } }>('/api/internal/agent/tools/profile/:conversationId', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const id = request.params.conversationId;
    if (!id || id.length > 100) return reply.status(400).send({ error: 'conversationId không hợp lệ' });
    try {
      return await customerProfile(id);
    } catch (err) {
      return fail(reply, err, 'xem hồ sơ khách');
    }
  });

  app.get<{ Params: { conversationId: string } }>('/api/internal/agent/tools/phones/:conversationId', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const id = request.params.conversationId;
    if (!id || id.length > 100) return reply.status(400).send({ error: 'conversationId không hợp lệ' });
    try {
      return { phones: await contactPhones(id) };
    } catch (err) {
      return fail(reply, err, 'lấy SĐT khách');
    }
  });

  app.post('/api/internal/agent/actions', { bodyLimit: 32 * 1024 }, async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const parsed = validateActionInput(request.body);
    if (!parsed.ok) return reply.status(400).send({ error: parsed.error });
    try {
      const r = await runAgentAction(parsed.value, { emit });
      return reply.status(r.status === 'done' || r.status === 'proposed' || r.status === 'shadow' ? 201 : 200).send(r);
    } catch (err) {
      return fail(reply, err, 'thực hiện việc của AI');
    }
  });

  // Bước 11: kết quả eval (bước 12 ghi) — điều kiện để chủ tài khoản bật tự gửi trên trang Cài đặt AI.
  app.post('/api/internal/agent/evals', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    try {
      const r = await recordEval(request.body);
      return reply.status(201).send(r);
    } catch (err) {
      return fail(reply, err, 'ghi kết quả eval');
    }
  });

  // Bước 13: Agentic AI hỏi 2 phút/lần — nick Zalo do AI mới soạn nháp + Fanpage đã nối qua Chatwoot → Agentic AI im ở đó.
  app.get('/api/internal/agent/ownership', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    try {
      return await loadOwnership();
    } catch (err) {
      return fail(reply, err, 'đọc kênh bộ AI đang lo');
    }
  });
}
