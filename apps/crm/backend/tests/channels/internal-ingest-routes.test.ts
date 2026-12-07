/**
 * internal-ingest-routes.test.ts — GĐ2: bảo vệ nội bộ + mã trả về của route ingest / message-status.
 */
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ingestMock = vi.fn();
const statusMock = vi.fn();
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
vi.mock('../../src/shared/utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../src/modules/channels/internal-send-routes.js', async () => {
  const real = await vi.importActual<Record<string, unknown>>('../../src/modules/channels/internal-send-routes.js');
  return { isDirectLoopback: real.isDirectLoopback, tokenMatches: real.tokenMatches };
});
vi.mock('../../src/modules/channels/channel-ingest.js', async () => {
  const pure = await vi.importActual<Record<string, unknown>>('../../src/modules/channels/ingest-validate.js');
  return { ...pure, ingestMessage: ingestMock, updateMessageStatus: statusMock };
});
vi.mock('ioredis', () => ({ Redis: vi.fn() }));
vi.mock('../../src/modules/zalo/zalo-pool.js', () => ({ zaloPool: {} }));
vi.mock('../../src/modules/zalo/zalo-rate-limiter.js', () => ({ zaloRateLimiter: {} }));
vi.mock('../../src/modules/channels/zalo-relay.js', () => ({ originKey: (id: string) => id }));

const TOKEN = 'token-noi-bo-test-1234567890';
process.env.OPC_INTERNAL_TOKEN = TOKEN;

const { channelIngestRoutes } = await import('../../src/modules/channels/internal-ingest-routes.js');
const { IngestError } = await import('../../src/modules/channels/ingest-validate.js');

const app = Fastify();
await app.register(channelIngestRoutes);
afterAll(() => app.close());

const body = {
  externalAccountId: 'chatwoot:1:inbox:3', channelType: 'webchat', externalThreadId: '3:42', externalMessageId: '1001',
  direction: 'inbound', origin: 'contact', sender: { externalId: 'w-1' }, threadType: 'direct', contentType: 'text',
  text: 'chào', attachments: [], sentAt: '2026-12-07T05:00:00.000Z', historical: false, senderVerified: false,
};
const post = (url: string, payload: unknown, headers: Record<string, string> = { 'x-opc-internal-token': TOKEN }) =>
  app.inject({ method: 'POST', url, payload: payload as object, headers });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.OPC_INTERNAL_TOKEN = TOKEN;
});

describe('POST /api/internal/channels/ingest', () => {
  it('đúng token + loopback → gọi ingest, trả kết quả', async () => {
    ingestMock.mockResolvedValue({ status: 'created', messageId: 'm-1' });
    const r = await post('/api/internal/channels/ingest', body);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: 'created', messageId: 'm-1' });
    expect(ingestMock).toHaveBeenCalledWith(expect.objectContaining({ externalMessageId: '1001' }), expect.objectContaining({ emit: expect.any(Function) }));
  });

  it('sai token → 401; qua proxy → 403; chưa đặt token → 503; không gọi ingest', async () => {
    expect((await post('/api/internal/channels/ingest', body, { 'x-opc-internal-token': 'sai' })).statusCode).toBe(401);
    expect((await post('/api/internal/channels/ingest', body, { 'x-opc-internal-token': TOKEN, 'x-forwarded-for': '1.2.3.4' })).statusCode).toBe(403);
    process.env.OPC_INTERNAL_TOKEN = '';
    expect((await post('/api/internal/channels/ingest', body)).statusCode).toBe(503);
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it('dữ liệu sai → 400 (Gateway bỏ, không thử lại)', async () => {
    expect((await post('/api/internal/channels/ingest', { ...body, channelType: 'zalo_personal' })).statusCode).toBe(400);
  });

  it('chưa có tài khoản kênh → 404 (Gateway thử lại); lỗi lạ → 500', async () => {
    ingestMock.mockRejectedValueOnce(new IngestError(404, 'chưa có'));
    expect((await post('/api/internal/channels/ingest', body)).statusCode).toBe(404);
    ingestMock.mockRejectedValueOnce(new Error('DB chết'));
    const r = await post('/api/internal/channels/ingest', body);
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain('DB chết');
  });
});

describe('POST /api/internal/channels/message-status', () => {
  it('hợp lệ → cập nhật; sai trạng thái → 400', async () => {
    statusMock.mockResolvedValue({ status: 'updated', messageId: 'm-2' });
    const ok = await post('/api/internal/channels/message-status', { externalAccountId: 'a', externalMessageId: '2', status: 'failed', error: 'x' });
    expect(ok.statusCode).toBe(200);
    expect((await post('/api/internal/channels/message-status', { externalAccountId: 'a', externalMessageId: '2', status: 'bay' })).statusCode).toBe(400);
  });
});
