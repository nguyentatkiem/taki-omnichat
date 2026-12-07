/**
 * internal-send-routes.test.ts — POST /api/internal/channels/zalo/send:
 * bảo vệ nội bộ, kiểm dữ liệu, mức tự chủ, chống gửi trùng, rate limit, ghi origin.
 */
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const redisMock = {
  on: vi.fn(),
  set: vi.fn(async (key: string, value: string, ...args: string[]) => {
    if (args.includes('NX') && store.has(key)) return null;
    store.set(key, value);
    return 'OK';
  }),
  get: vi.fn(async (key: string) => store.get(key) ?? null),
  del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
};
const prismaMock = { channelAccount: { findUnique: vi.fn() } };
const apiMock = { sendMessage: vi.fn() };
const poolMock = { getApi: vi.fn(() => apiMock) };
const limiterMock = { checkLimits: vi.fn(async () => ({ allowed: true })), recordSend: vi.fn(async () => {}) };

// Vitest 4: mock dùng với `new` phải là function thường (arrow không khởi tạo được)
vi.mock('ioredis', () => ({ Redis: vi.fn(function () { return redisMock; }) }));
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: prismaMock }));
vi.mock('../../src/shared/utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../src/modules/zalo/zalo-pool.js', () => ({ zaloPool: poolMock }));
vi.mock('../../src/modules/zalo/zalo-rate-limiter.js', () => ({ zaloRateLimiter: limiterMock }));
vi.mock('../../src/modules/channels/zalo-relay.js', () => ({ originKey: (id: string) => `opc:origin:zalo:${id}` }));

process.env.OPC_INTERNAL_TOKEN = 'token-noi-bo-test-1234567890';
process.env.CHANNEL_BUS_REDIS_URL = 'redis://127.0.0.1:6380';

const { channelInternalRoutes, validateBody, isDirectLoopback, tokenMatches } = await import('../../src/modules/channels/internal-send-routes.js');

const app = Fastify();
await app.register(channelInternalRoutes);
afterAll(() => app.close());

const URL_ = '/api/internal/channels/zalo/send';
const HEADERS = { 'x-opc-internal-token': process.env.OPC_INTERNAL_TOKEN! };
const body = (over: Record<string, unknown> = {}) => ({
  channelAccountId: 'ca-1', externalThreadId: '1000000000000000001', text: 'Dạ em chào chị', idempotencyKey: 'idem-0001', origin: 'human', ...over,
});
const send = (payload: Record<string, unknown>, headers: Record<string, string> = HEADERS) =>
  app.inject({ method: 'POST', url: URL_, payload, headers, remoteAddress: '127.0.0.1' });

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  prismaMock.channelAccount.findUnique.mockResolvedValue({ type: 'zalo_personal', zaloAccountId: 'zalo-1', autonomyLevel: 0, status: 'active' });
  apiMock.sendMessage.mockResolvedValue({ message: { msgId: 7398100000000099 }, attachment: [] });
  limiterMock.checkLimits.mockResolvedValue({ allowed: true });
  poolMock.getApi.mockReturnValue(apiMock);
});

describe('bảo vệ nội bộ', () => {
  it('sai/thiếu token → 401', async () => {
    expect((await send(body(), {})).statusCode).toBe(401);
    expect((await send(body(), { 'x-opc-internal-token': 'sai' })).statusCode).toBe(401);
  });
  it('đi qua proxy (X-Forwarded-For) → 403 dù IP là 127.0.0.1', async () => {
    const r = await send(body(), { ...HEADERS, 'x-forwarded-for': '203.0.113.9' });
    expect(r.statusCode).toBe(403);
  });
  it('IP ngoài → 403', async () => {
    const r = await app.inject({ method: 'POST', url: URL_, payload: body(), headers: HEADERS, remoteAddress: '203.0.113.9' });
    expect(r.statusCode).toBe(403);
  });
  it('helper', () => {
    expect(tokenMatches('a', 'a')).toBe(true);
    expect(tokenMatches(undefined, 'a')).toBe(false);
    expect(isDirectLoopback({ ip: '::1', headers: {} })).toBe(true);
    expect(isDirectLoopback({ ip: '127.0.0.1', headers: { forwarded: 'for=1.2.3.4' } })).toBe(false);
  });
});

describe('gửi tin', () => {
  it('gửi thành công: trả id tin Zalo, ghi rate limit + origin', async () => {
    const r = await send(body());
    expect(r.statusCode).toBe(200);
    expect(r.json().externalMessageId).toBe('7398100000000099');
    expect(apiMock.sendMessage).toHaveBeenCalledWith('Dạ em chào chị', '1000000000000000001', 0);
    expect(limiterMock.recordSend).toHaveBeenCalledWith('zalo-1', 'message');
    expect(store.get('opc:origin:zalo:7398100000000099')).toBe('human');
  });

  it('cùng idempotencyKey lần 2 → không gửi lại, trả kết quả cũ', async () => {
    await send(body());
    const r2 = await send(body());
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toMatchObject({ externalMessageId: '7398100000000099', duplicate: true });
    expect(apiMock.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('nhóm → ThreadType 1', async () => {
    await send(body({ threadType: 'group' }));
    expect(apiMock.sendMessage).toHaveBeenCalledWith('Dạ em chào chị', '1000000000000000001', 1);
  });

  it('AI tự gửi khi kênh ở mức 0 → 403, không gửi', async () => {
    const r = await send(body({ origin: 'ai' }));
    expect(r.statusCode).toBe(403);
    expect(apiMock.sendMessage).not.toHaveBeenCalled();
  });

  it('AI gửi khi kênh mức 1 → được', async () => {
    prismaMock.channelAccount.findUnique.mockResolvedValue({ type: 'zalo_personal', zaloAccountId: 'zalo-1', autonomyLevel: 1, status: 'active' });
    expect((await send(body({ origin: 'ai' }))).statusCode).toBe(200);
  });

  it('vượt rate limit → 429 và nhả khoá để thử lại sau', async () => {
    limiterMock.checkLimits.mockResolvedValueOnce({ allowed: false, reason: 'quá 300 tin/ngày' } as never);
    const r = await send(body());
    expect(r.statusCode).toBe(429);
    expect(r.json().kind).toBe('retryable');
    expect(store.has('opc:idem:zalo-send:idem-0001')).toBe(false);
  });

  it('nick chưa kết nối → 422', async () => {
    poolMock.getApi.mockReturnValueOnce(null as never);
    expect((await send(body())).statusCode).toBe(422);
  });

  it('zca-js lỗi → 502 retryable, nhả khoá', async () => {
    apiMock.sendMessage.mockRejectedValueOnce(new Error('ECONNRESET'));
    const r = await send(body());
    expect(r.statusCode).toBe(502);
    expect(store.has('opc:idem:zalo-send:idem-0001')).toBe(false);
  });

  it('kênh không phải Zalo → 404', async () => {
    prismaMock.channelAccount.findUnique.mockResolvedValue({ type: 'messenger', zaloAccountId: null, autonomyLevel: 0, status: 'active' });
    expect((await send(body())).statusCode).toBe(404);
  });
});

describe('validateBody', () => {
  it('từ chối thiếu text, khoá ngắn, origin lạ, có tệp', () => {
    expect(validateBody(body({ text: '  ' })).ok).toBe(false);
    expect(validateBody(body({ idempotencyKey: 'ngan' })).ok).toBe(false);
    expect(validateBody(body({ origin: 'contact' })).ok).toBe(false);
    expect(validateBody(body({ attachments: [{ url: 'x' }] })).ok).toBe(false);
    expect(validateBody(body()).ok).toBe(true);
  });
});
