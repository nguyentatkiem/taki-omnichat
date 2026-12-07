/**
 * internal-send-routes.ts — TAKI OmniChat GĐ1 (12/2026).
 *
 * POST /api/internal/channels/zalo/send — đường gửi tin Zalo CHỈ cho Channel Gateway (cùng máy).
 * Khác /api/public/messages/send: có rate limiter dùng chung, chống gửi trùng (idempotencyKey),
 * trả id tin Zalo, ghi nguồn gửi (human/ai/automation) để relay gắn đúng `origin`.
 *
 * Bảo vệ 3 lớp: token nội bộ (OPC_INTERNAL_TOKEN) · chỉ nhận từ loopback · từ chối mọi request đi qua
 * proxy (có X-Forwarded-For/Forwarded/X-Real-IP) vì Fastify không bật trustProxy nên request từ ngoài
 * qua Caddy → vite vẫn hiện IP 127.0.0.1.
 *
 * GĐ1: chỉ gửi văn bản. Ảnh/tệp: GĐ2.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Redis } from 'ioredis';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { zaloPool } from '../zalo/zalo-pool.js';
import { zaloRateLimiter } from '../zalo/zalo-rate-limiter.js';
import { originKey } from './zalo-relay.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip'];
const IDEM_TTL_S = 86_400;
const ORIGIN_TTL_S = 3_600;
const MAX_TEXT = 4_000;

const idemKey = (k: string) => `opc:idem:zalo-send:${k}`;

export interface ZaloSendBody {
  channelAccountId: string;
  externalThreadId: string;
  threadType: 'direct' | 'group';
  text: string;
  idempotencyKey: string;
  origin: 'human' | 'ai' | 'automation';
  agentRunId?: string;
}

export function validateBody(body: unknown): { ok: true; value: ZaloSendBody } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Thiếu nội dung yêu cầu' };
  const b = body as Record<string, unknown>;
  const str = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : '');
  if (!str('channelAccountId')) return { ok: false, error: 'Thiếu channelAccountId' };
  if (!str('externalThreadId')) return { ok: false, error: 'Thiếu externalThreadId' };
  if (str('idempotencyKey').length < 8) return { ok: false, error: 'idempotencyKey phải từ 8 ký tự' };
  if (Array.isArray(b.attachments) && b.attachments.length) return { ok: false, error: 'GĐ1 chưa hỗ trợ gửi tệp/ảnh qua Gateway' };
  const text = str('text').trim();
  if (!text) return { ok: false, error: 'Thiếu nội dung tin (text)' };
  if (text.length > MAX_TEXT) return { ok: false, error: `Tin quá dài (tối đa ${MAX_TEXT} ký tự)` };
  const origin = str('origin');
  if (!['human', 'ai', 'automation'].includes(origin)) return { ok: false, error: 'origin phải là human | ai | automation' };
  const threadType = b.threadType === 'group' ? 'group' : 'direct';
  return {
    ok: true,
    value: {
      channelAccountId: str('channelAccountId'),
      externalThreadId: str('externalThreadId'),
      threadType,
      text,
      idempotencyKey: str('idempotencyKey'),
      origin: origin as ZaloSendBody['origin'],
      ...(str('agentRunId') ? { agentRunId: str('agentRunId') } : {}),
    },
  };
}

/** So token không lộ thời gian (băm trước để 2 chuỗi cùng độ dài). */
export function tokenMatches(given: string | undefined, expected: string): boolean {
  if (!given || !expected) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function isDirectLoopback(request: Pick<FastifyRequest, 'ip' | 'headers'>): boolean {
  if (!LOOPBACK.has(request.ip)) return false;
  return !PROXY_HEADERS.some((h) => request.headers[h] !== undefined);
}

let redis: Redis | null = null;
function busRedis(url: string): Redis {
  if (!redis) {
    redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
    redis.on('error', (err) => logger.warn('[channels.send] Redis: %s', err.message));
  }
  return redis;
}

export async function channelInternalRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/internal/channels/zalo/send', async (request: FastifyRequest, reply: FastifyReply) => {
    const token = process.env.OPC_INTERNAL_TOKEN ?? '';
    const busUrl = process.env.CHANNEL_BUS_REDIS_URL ?? '';
    if (!token || !busUrl) return reply.status(503).send({ error: 'Tính năng đa kênh chưa bật trên máy chủ này' });
    if (!isDirectLoopback(request)) return reply.status(403).send({ error: 'Chỉ nhận yêu cầu nội bộ' });
    const given = request.headers['x-opc-internal-token'];
    if (!tokenMatches(typeof given === 'string' ? given : undefined, token)) return reply.status(401).send({ error: 'Sai token nội bộ' });

    const parsed = validateBody(request.body);
    if (!parsed.ok) return reply.status(400).send({ error: parsed.error, kind: 'permanent' });
    const req = parsed.value;

    const account = await prisma.channelAccount.findUnique({
      where: { id: req.channelAccountId },
      select: { type: true, zaloAccountId: true, autonomyLevel: true, status: true },
    });
    if (!account || account.type !== 'zalo_personal' || !account.zaloAccountId) {
      return reply.status(404).send({ error: 'Không tìm thấy tài khoản kênh Zalo', kind: 'permanent' });
    }
    // Luật cứng: kênh ở mức tự chủ 0 thì AI chỉ được soạn nháp — người bấm gửi (origin=human).
    if (req.origin === 'ai' && account.autonomyLevel < 1) {
      return reply.status(403).send({ error: 'Kênh này đang ở chế độ AI chỉ soạn nháp', kind: 'permanent' });
    }
    const zaloAccountId = account.zaloAccountId;

    const r = busRedis(busUrl);
    const key = idemKey(req.idempotencyKey);
    const claimed = await r.set(key, 'pending', 'EX', IDEM_TTL_S, 'NX');
    if (claimed !== 'OK') {
      const prev = await r.get(key);
      if (prev && prev !== 'pending') return reply.status(200).send({ ...JSON.parse(prev), duplicate: true });
      return reply.status(409).send({ error: 'Yêu cầu với khoá này đang được gửi', kind: 'ambiguous' });
    }

    const release = () => r.del(key).catch(() => {});
    const limits = await zaloRateLimiter.checkLimits(zaloAccountId, 'message');
    if (!limits.allowed) {
      await release();
      return reply.status(429).send({ error: `Vượt giới hạn gửi của nick: ${limits.reason ?? ''}`.trim(), kind: 'retryable' });
    }
    const api = zaloPool.getApi(zaloAccountId);
    if (!api) {
      await release();
      return reply.status(422).send({ error: 'Nick Zalo chưa kết nối', kind: 'permanent' });
    }

    let msgId = '';
    try {
      const res = await api.sendMessage(req.text, req.externalThreadId, req.threadType === 'group' ? 1 : 0);
      msgId = res?.message?.msgId != null ? String(res.message.msgId) : '';
    } catch (err) {
      await release();
      logger.error('[channels.send] gửi Zalo lỗi:', err);
      return reply.status(502).send({ error: `Không gửi được: ${(err as Error).message}`, kind: 'retryable' });
    }
    await zaloRateLimiter.recordSend(zaloAccountId, 'message');

    const result = { externalMessageId: msgId || `unknown-${req.idempotencyKey}`, sentAt: new Date().toISOString() };
    await r.set(key, JSON.stringify(result), 'EX', IDEM_TTL_S).catch(() => {});
    if (msgId) await r.set(originKey(msgId), req.origin, 'EX', ORIGIN_TTL_S).catch(() => {});
    return reply.status(200).send(result);
  });
}
