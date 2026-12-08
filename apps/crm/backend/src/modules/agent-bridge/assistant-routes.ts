/**
 * assistant-routes.ts — TAKI OmniChat GĐ3 bước 11 (ADR 0013).
 *
 * Cột "Trợ lý AI" (mọi nhân viên, theo phạm vi hội thoại của danh sách chat):
 *   POST /api/v1/conversations/:id/assist                   { task, targetLang?, text? } → kết quả bộ AI + runId
 *   POST /api/v1/conversations/:id/assist/order-draft       { runId, items, note } → đơn nháp chờ xác nhận
 *   POST /api/v1/conversations/:id/assist/appointment       { runId, date, time?, type, title, note? } → lịch hẹn
 *   GET  /api/v1/conversations/:id/handoff-candidates       người nhận được (xem được hội thoại)
 *   POST /api/v1/conversations/:id/handoff                  { toUserId, note? } → "Chuyển cho người"
 *
 * Trang "Cài đặt AI" (owner / admin; bật tự gửi chỉ owner):
 *   GET  /api/v1/ai-settings
 *   PUT  /api/v1/ai-settings              cài đặt chung (bật, chạy bóng, giờ, trần chi tiêu, danh sách cấm…)
 *   PUT  /api/v1/ai-settings/autonomy     { threshold?, cells?: [{ channelAccountId, intent, autoSend }] }
 *   PUT  /api/v1/ai-settings/zalo-draft   { channelAccountId, omnichat } — nháp Zalo 1-1 của nick do AI mới / AI cũ soạn (bước 13)
 *   GET  /api/v1/ai-settings/shadow-report?days=7   chạy bóng, đối soát "mỗi tin khách đúng 1 lượt AI", cổng GĐ 4 (bước 14)
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Server } from 'socket.io';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../auth/auth-middleware.js';
import { requireRole } from '../auth/role-middleware.js';
import { AgentBridgeError } from './agent-bridge.js';
import type { StaffUser } from './agent-handoff.js';
import { getAiSettings, updateAiSettings, updateAutonomy } from './ai-settings.js';
import { setZaloDraftOwner } from './ai-ownership.js';
import { getShadowReport } from './shadow-report.js';
import { handoffCandidates, requestAssist, saveAppointmentDraft, saveOrderDraft, staffHandoff } from './assistant.js';

const ID = /^[0-9a-f-]{36}$/i;

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof AgentBridgeError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[assistant] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function assistantRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    (app as unknown as { io?: Server }).io?.to(`org:${orgId}`).emit(event, payload);
  };
  const staff = { preHandler: authMiddleware };
  const admin = { preHandler: [authMiddleware, requireRole('owner', 'admin')] };

  type P = { Params: { id: string }; Body: unknown };
  const conv = (path: string, what: string, run: (id: string, body: unknown, user: StaffUser) => Promise<unknown>) => {
    app.post<P>(path, staff, async (request, reply) => {
      if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
      try {
        return await run(request.params.id.toLowerCase(), request.body, request.user! as StaffUser);
      } catch (err) {
        return fail(reply, err, what);
      }
    });
  };

  conv('/api/v1/conversations/:id/assist', 'chạy Trợ lý AI', (id, body, user) => requestAssist(id, body, user));
  conv('/api/v1/conversations/:id/assist/order-draft', 'lưu đơn nháp', (id, body, user) => saveOrderDraft(id, body, user, { emit }));
  conv('/api/v1/conversations/:id/assist/appointment', 'đặt lịch hẹn', (id, body, user) => saveAppointmentDraft(id, body, user, { emit }));
  conv('/api/v1/conversations/:id/handoff', 'chuyển cho người', (id, body, user) => staffHandoff(id, body, user, { emit }));

  app.get<{ Params: { id: string } }>('/api/v1/conversations/:id/handoff-candidates', staff, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try {
      return { users: await handoffCandidates(request.params.id.toLowerCase(), request.user! as StaffUser) };
    } catch (err) {
      return fail(reply, err, 'tìm người nhận');
    }
  });

  app.get('/api/v1/ai-settings', admin, async (request, reply) => {
    try {
      return await getAiSettings(request.user! as StaffUser);
    } catch (err) {
      return fail(reply, err, 'đọc cài đặt AI');
    }
  });
  app.put('/api/v1/ai-settings', admin, async (request, reply) => {
    try {
      return await updateAiSettings(request.user! as StaffUser, request.body, { emit });
    } catch (err) {
      return fail(reply, err, 'lưu cài đặt AI');
    }
  });
  app.put('/api/v1/ai-settings/autonomy', admin, async (request, reply) => {
    try {
      return await updateAutonomy(request.user! as StaffUser, request.body, { emit });
    } catch (err) {
      return fail(reply, err, 'lưu mức tự chủ');
    }
  });
  app.put('/api/v1/ai-settings/zalo-draft', admin, async (request, reply) => {
    try {
      const user = request.user! as StaffUser;
      await setZaloDraftOwner(user, request.body, { emit });
      return await getAiSettings(user);
    } catch (err) {
      return fail(reply, err, 'đổi AI soạn nháp Zalo');
    }
  });
  app.get<{ Querystring: { days?: string } }>('/api/v1/ai-settings/shadow-report', admin, async (request, reply) => {
    try {
      return await getShadowReport(request.user! as StaffUser, request.query?.days);
    } catch (err) {
      return fail(reply, err, 'lập báo cáo chạy bóng');
    }
  });
}
