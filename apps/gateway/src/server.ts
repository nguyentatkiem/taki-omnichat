/**
 * HTTP của Channel Gateway — chỉ nghe 127.0.0.1.
 *   GET  /health          tình trạng Gateway + từng adapter
 *   POST /send            gửi tin ra kênh (token nội bộ) — body: { channelType, ...SendRequest }
 *   GET  /ledger/:day     sổ đối soát của một ngày (token nội bộ) — ?ids=1 để lấy danh sách id
 *   POST /hooks/chatwoot  webhook Chatwoot có chữ ký (GĐ 2) — xem chatwoot-hook.ts
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { CHANNEL_TYPES, ChannelSendError, sendRequestSchema, type ChannelAdapter, type ChannelType } from '@opc/channel-sdk';
import { z } from 'zod';
import { registerChatwootHook, type ChatwootHookDeps } from './chatwoot-hook.ts';
import type { Ledger } from './ledger.ts';

export interface ServerDeps {
  adapters: Map<ChannelType, ChannelAdapter>;
  ledger: Pick<Ledger, 'read'>;
  internalToken: string;
  /** Tình trạng bus (Redis) cho /health. */
  busStatus: () => string;
  logger?: boolean;
  /** GĐ 2: nhận webhook Chatwoot. Không đặt = không có route. */
  chatwootHook?: ChatwootHookDeps;
}

const STATUS_BY_KIND: Record<ChannelSendError['kind'], number> = { retryable: 503, permanent: 422, ambiguous: 409 };

function tokenOk(req: FastifyRequest, expected: string): boolean {
  const given = req.headers['x-opc-internal-token'];
  if (typeof given !== 'string' || !expected) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

const sendBodySchema = z.object({ channelType: z.enum(CHANNEL_TYPES) }).passthrough();

export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  if (deps.chatwootHook) registerChatwootHook(app, deps.chatwootHook);

  app.get('/health', async () => {
    const adapters: Record<string, string> = {};
    for (const [type, a] of deps.adapters) {
      adapters[type] = await a.health({ id: '-', orgId: '-', type, config: {} }).catch(() => 'down');
    }
    return { ok: true, bus: deps.busStatus(), adapters };
  });

  app.post('/send', async (req, reply) => {
    if (!tokenOk(req, deps.internalToken)) return reply.status(401).send({ error: 'Sai token nội bộ' });
    const head = sendBodySchema.safeParse(req.body);
    if (!head.success) return reply.status(400).send({ error: 'Thiếu hoặc sai channelType' });
    const body = sendRequestSchema.safeParse(req.body);
    if (!body.success) return reply.status(400).send({ error: z.prettifyError(body.error) });
    const adapter = deps.adapters.get(head.data.channelType);
    if (!adapter) return reply.status(501).send({ error: `Chưa có adapter cho kênh ${head.data.channelType}` });
    try {
      const result = await adapter.send({ id: body.data.channelAccountId, orgId: '', type: head.data.channelType, config: {} }, body.data);
      return result;
    } catch (err) {
      if (err instanceof ChannelSendError) {
        return reply.status(STATUS_BY_KIND[err.kind]).send({ error: err.message, kind: err.kind, upstreamStatus: err.status });
      }
      req.log.error(err);
      return reply.status(500).send({ error: 'Lỗi không xác định khi gửi', kind: 'ambiguous' });
    }
  });

  app.get<{ Params: { day: string }; Querystring: { ids?: string } }>('/ledger/:day', async (req, reply) => {
    if (!tokenOk(req, deps.internalToken)) return reply.status(401).send({ error: 'Sai token nội bộ' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.params.day)) return reply.status(400).send({ error: 'Ngày dạng YYYY-MM-DD' });
    const data = await deps.ledger.read(req.params.day);
    const byAccount = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
    const total = Object.values(byAccount).reduce((s, n) => s + n, 0);
    return { day: req.params.day, total, byAccount, ...(req.query.ids === '1' ? { ids: data } : {}) };
  });

  return app;
}
