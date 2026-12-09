/**
 * internal-ingest-routes.ts — TAKI OmniChat GĐ2 (12/2026).
 *
 *   POST /api/internal/channels/ingest          body: IngestMessage → { status, messageId, conversationId }
 *   POST /api/internal/channels/message-status  body: { externalAccountId, externalMessageId, status, error? }
 *   POST /api/internal/channels/welcome         body: { externalAccountId } → tin chào kèm nút (Lô 10b)
 *
 * CHỈ cho Channel Gateway cùng máy — cùng 3 lớp bảo vệ với route gửi Zalo GĐ1:
 * token nội bộ (OPC_INTERNAL_TOKEN) · chỉ loopback · từ chối request đi qua proxy.
 *
 * Mã trả về để Gateway quyết thử lại hay bỏ: 400/422 = dữ liệu sai (bỏ) · 404/5xx = chưa sẵn sàng (thử lại).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Server } from 'socket.io';
import { logger } from '../../shared/utils/logger.js';
import { IngestError, ingestMessage, updateMessageStatus, validateIngest, validateStatus } from './channel-ingest.js';
import { isDirectLoopback, tokenMatches } from './internal-send-routes.js';
import { welcomeFor } from './welcome.js';

function guard(request: FastifyRequest, reply: FastifyReply): boolean {
  const token = process.env.OPC_INTERNAL_TOKEN ?? '';
  if (!token) { reply.status(503).send({ error: 'Tính năng đa kênh chưa bật trên máy chủ này' }); return false; }
  if (!isDirectLoopback(request)) { reply.status(403).send({ error: 'Chỉ nhận yêu cầu nội bộ' }); return false; }
  const given = request.headers['x-opc-internal-token'];
  if (!tokenMatches(typeof given === 'string' ? given : undefined, token)) { reply.status(401).send({ error: 'Sai token nội bộ' }); return false; }
  return true;
}

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof IngestError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[channels.ingest] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function channelIngestRoutes(app: FastifyInstance): Promise<void> {
  const emit = (orgId: string, event: string, payload: unknown) => {
    const io = (app as unknown as { io?: Server }).io;
    io?.to(`org:${orgId}`).emit(event, payload);
  };

  app.post('/api/internal/channels/ingest', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const parsed = validateIngest(request.body);
    if (!parsed.ok) return reply.status(400).send({ error: parsed.error });
    try {
      return await ingestMessage(parsed.value, { emit });
    } catch (err) {
      return fail(reply, err, 'lưu tin');
    }
  });

  app.post('/api/internal/channels/welcome', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const ext = (request.body as { externalAccountId?: unknown } | null)?.externalAccountId;
    if (typeof ext !== 'string' || !ext || ext.length > 200) return reply.status(400).send({ error: 'Thiếu externalAccountId' });
    try {
      return await welcomeFor(ext);
    } catch (err) {
      return fail(reply, err, 'đọc tin chào');
    }
  });

  app.post('/api/internal/channels/message-status', async (request, reply) => {
    if (!guard(request, reply)) return reply;
    const parsed = validateStatus(request.body);
    if (!parsed.ok) return reply.status(400).send({ error: parsed.error });
    try {
      return await updateMessageStatus(parsed.value, { emit });
    } catch (err) {
      return fail(reply, err, 'cập nhật trạng thái tin');
    }
  });
}
