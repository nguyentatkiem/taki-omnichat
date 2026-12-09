/**
 * HTTP của Channel Gateway — chỉ nghe 127.0.0.1.
 *   GET  /health          tình trạng Gateway + từng adapter
 *   POST /send            gửi tin ra kênh (token nội bộ) — body: { channelType, ...SendRequest }
 *                         GĐ 2: kênh ngoài Zalo chống gửi trùng theo idempotencyKey (Zalo đã chống ở CRM)
 *   GET  /ledger/:day     sổ đối soát của một ngày (token nội bộ) — ?ids=1 để lấy danh sách id
 *   POST /hooks/chatwoot  webhook Chatwoot có chữ ký (GĐ 2) — xem chatwoot-hook.ts
 *   GET  /chatwoot/inboxes danh sách inbox Chatwoot ĐÃ LỌC khoá bí mật (token nội bộ) — trang Kênh ZL CRM (GĐ 2 bước 10)
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { MetaConnectError, type MetaConnect } from './meta-connect.ts';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { CHANNEL_TYPES, ChannelSendError, sendRequestSchema, type ChannelAdapter, type ChannelType, type SendResult } from '@opc/channel-sdk';
import { z } from 'zod';
import type { SafeInbox } from '@opc/adapter-chatwoot';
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
  /** GĐ 2: chống gửi trùng cho kênh ngoài Zalo. Không đặt = không chống (chỉ dùng trong test cũ). */
  sendIdempotency?: SendIdempotency;
  /** GĐ 2 bước 10: liệt kê inbox Chatwoot (đã lọc bí mật). Không đặt = Chatwoot chưa bật → 503. */
  chatwootInboxes?: () => Promise<{ accountId: string; inboxes: SafeInbox[] }>;
  /** Tạo hộp thư Chat website (OmniChat tự tạo, không cần mở Chatwoot). */
  createWebInbox?: (input: WebInboxInput) => Promise<{ accountId: string; inbox: SafeInbox }>;
  /** Gộp bước 2: kết nối Facebook/Instagram. Không có = tắt (META_CONNECT=off). */
  meta?: MetaConnect;
  chatwootAccountId?: string;
}

/**
 * Sổ chống gửi trùng: giữ chỗ khoá trước khi gửi, ghi kết quả khi xong.
 * Lỗi CHẮC CHẮN chưa gửi (retryable/permanent) → nhả khoá cho gửi lại; lỗi KHÔNG RÕ → giữ khoá (không gửi đôi).
 */
export interface SendIdempotency {
  claim(key: string): Promise<boolean>;
  get(key: string): Promise<SendResult | 'pending' | null>;
  done(key: string, result: SendResult): Promise<void>;
  release(key: string): Promise<void>;
}

/** Kênh đã có chống trùng riêng ở phía CRM (GĐ 1) — giữ nguyên hành vi. */
const IDEMPOTENT_ELSEWHERE = new Set<ChannelType>(['zalo_personal']);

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
    // GĐ3 bước 6 — chốt chặn thứ ba: AI không bao giờ tự gửi Zalo cá nhân (quyết định 5), dù phía trước cấu hình sai.
    if (body.data.origin === 'ai' && head.data.channelType === 'zalo_personal') {
      return reply.status(403).send({ error: 'AI không được tự gửi tin Zalo cá nhân — chỉ soạn nháp', kind: 'permanent' });
    }
    const adapter = deps.adapters.get(head.data.channelType);
    if (!adapter) return reply.status(501).send({ error: `Chưa có adapter cho kênh ${head.data.channelType}` });
    const idem = IDEMPOTENT_ELSEWHERE.has(head.data.channelType) ? undefined : deps.sendIdempotency;
    const key = `${head.data.channelType}:${body.data.idempotencyKey}`;
    if (idem && !(await idem.claim(key))) {
      const prev = await idem.get(key);
      if (prev && prev !== 'pending') return { ...prev, duplicate: true };
      return reply.status(409).send({ error: 'Tin này đã được gửi trước đó nhưng chưa rõ kết quả — không gửi lại', kind: 'ambiguous' });
    }
    try {
      const result = await adapter.send({ id: body.data.channelAccountId, orgId: '', type: head.data.channelType, config: {} }, body.data);
      await idem?.done(key, result);
      return result;
    } catch (err) {
      if (err instanceof ChannelSendError) {
        if (err.kind !== 'ambiguous') await idem?.release(key);
        return reply.status(STATUS_BY_KIND[err.kind]).send({ error: err.message, kind: err.kind, upstreamStatus: err.status });
      }
      req.log.error(err);
      return reply.status(500).send({ error: 'Lỗi không xác định khi gửi', kind: 'ambiguous' });
    }
  });

  app.get('/chatwoot/inboxes', async (req, reply) => {
    if (!tokenOk(req, deps.internalToken)) return reply.status(401).send({ error: 'Sai token nội bộ' });
    if (!deps.chatwootInboxes) return reply.status(503).send({ error: 'Gateway chưa bật Chatwoot (thiếu CHATWOOT_* trong .env)' });
    try {
      return await deps.chatwootInboxes();
    } catch (err) {
      req.log.warn(err);
      const status = err instanceof ChannelSendError ? err.status : undefined;
      return reply.status(502).send({ error: `Không đọc được inbox Chatwoot${status ? ` (mã ${status})` : ''}: ${(err as Error).message}` });
    }
  });

  app.post('/chatwoot/inboxes/web', async (req, reply) => {
    if (!tokenOk(req, deps.internalToken)) return reply.status(401).send({ error: 'Sai token nội bộ' });
    if (!deps.createWebInbox) return reply.status(503).send({ error: 'Gateway chưa bật hộp thư web (thiếu CHATWOOT_* trong .env)' });
    const input = parseWebInboxInput(req.body);
    if (typeof input === 'string') return reply.status(400).send({ error: input });
    try {
      return await deps.createWebInbox(input);
    } catch (err) {
      req.log.warn(err);
      const status = err instanceof ChannelSendError ? err.status : undefined;
      return reply.status(status === 422 ? 422 : 502).send({ error: `Không tạo được hộp thư${status ? ` (mã ${status})` : ''}: ${(err as Error).message}` });
    }
  });

  // ── Gộp bước 2: Kết nối Facebook / Instagram ──
  app.get('/chatwoot/meta/status', async (req, reply) => {
    if (!tokenOk(req, deps.internalToken)) return reply.status(401).send({ error: 'Sai token nội bộ' });
    return { mode: deps.meta?.mode ?? 'off' };
  });

  const metaFail = (req: { log: { warn: (e: unknown) => void } }, reply: { status: (n: number) => { send: (b: unknown) => unknown } }, err: unknown) => {
    if (err instanceof MetaConnectError) return reply.status(err.status).send({ error: err.message });
    req.log.warn(err);
    const status = err instanceof ChannelSendError ? err.status : undefined;
    return reply.status(502).send({ error: `Facebook hoặc hộp thư ẩn báo lỗi${status ? ` (mã ${status})` : ''}: ${(err as Error).message}` });
  };

  app.post('/chatwoot/meta/pages', async (req, reply) => {
    if (!tokenOk(req, deps.internalToken)) return reply.status(401).send({ error: 'Sai token nội bộ' });
    if (!deps.meta) return reply.status(503).send({ error: 'Chưa bật kết nối Facebook (META_CONNECT)' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const orgId = typeof b.orgId === 'string' ? b.orgId.slice(0, 64) : '';
    const token = typeof b.userAccessToken === 'string' ? b.userAccessToken.trim() : '';
    if (!orgId || !token || token.length > 1000) return reply.status(400).send({ error: 'Thiếu tổ chức hoặc token Facebook' });
    try {
      return { mode: deps.meta.mode, ...(await deps.meta.listPages(orgId, token)) };
    } catch (err) {
      return metaFail(req, reply, err);
    }
  });

  app.post('/chatwoot/meta/connect', async (req, reply) => {
    if (!tokenOk(req, deps.internalToken)) return reply.status(401).send({ error: 'Sai token nội bộ' });
    if (!deps.meta) return reply.status(503).send({ error: 'Chưa bật kết nối Facebook (META_CONNECT)' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const orgId = typeof b.orgId === 'string' ? b.orgId.slice(0, 64) : '';
    const selectionId = typeof b.selectionId === 'string' && /^[0-9a-f]{32}$/.test(b.selectionId) ? b.selectionId : '';
    const pageId = typeof b.pageId === 'string' && /^\d{1,30}$/.test(b.pageId) ? b.pageId : '';
    if (!orgId || !selectionId || !pageId) return reply.status(400).send({ error: 'Thiếu tổ chức, mã chọn hoặc Trang' });
    try {
      const inbox = await deps.meta.connectPage(orgId, selectionId, pageId);
      return { accountId: deps.chatwootAccountId ?? '', inbox };
    } catch (err) {
      return metaFail(req, reply, err);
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

export interface WebInboxInput { name: string; websiteUrl: string; widgetColor: string; welcomeTitle: string; welcomeTagline: string }

/** Kiểm thân tạo hộp thư web. Sai → câu báo lỗi. Thuần. */
export function parseWebInboxInput(body: unknown): WebInboxInput | string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const name = str(b.name, 60);
  if (name.length < 2) return 'Tên hộp thư cần ít nhất 2 ký tự';
  let websiteUrl: string;
  try {
    const u = new URL(str(b.websiteUrl, 300));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'Địa chỉ website phải bắt đầu bằng https://';
    websiteUrl = u.origin;
  } catch {
    return 'Địa chỉ website không hợp lệ';
  }
  const widgetColor = str(b.widgetColor, 7) || '#F97316';
  if (!/^#[0-9a-f]{6}$/i.test(widgetColor)) return 'Màu dạng #RRGGBB';
  return { name, websiteUrl, widgetColor, welcomeTitle: str(b.welcomeTitle, 100), welcomeTagline: str(b.welcomeTagline, 255) };
}
