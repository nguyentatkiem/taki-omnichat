/**
 * non-zalo-guards.test.ts — GĐ2: hội thoại kênh ngoài Zalo (zaloAccountId rỗng) không lọt vào đường Zalo,
 * và quyền xem/gửi theo ChannelAccountAccess.
 */
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockIO, mockPrisma, mockUser } from '../test-helpers.js';

const prismaMock: any = mockPrisma();
prismaMock.channelAccountAccess = { findUnique: vi.fn(), findMany: vi.fn() };
const zaloPoolMock = { getInstance: vi.fn(), getApi: vi.fn() };

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: prismaMock }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({ authMiddleware: async (req: any) => { req.user = mockUser(); } }));
vi.mock('../../src/modules/zalo/zalo-pool.js', () => ({ zaloPool: zaloPoolMock }));
vi.mock('../../src/modules/zalo/zalo-rate-limiter.js', () => ({ zaloRateLimiter: { checkLimits: vi.fn(), recordSend: vi.fn() } }));

const { requireZaloAccess } = await import('../../src/modules/zalo/zalo-access-middleware.js');
const { permissionSatisfies } = await import('../../src/modules/channels/channel-access.js');

const WEB_CONV = { id: 'conv-web', orgId: 'org-1', threadType: 'user', externalThreadId: '3:42', zaloAccountId: null, zaloAccount: null, channelAccountId: 'ca-web' };

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.conversation.findFirst.mockResolvedValue(WEB_CONV);
});

describe('gửi tin vào hội thoại kênh mới rẽ sang Gateway, không vào đường Zalo', () => {
  it('POST /conversations/:id/messages → nhánh kênh mới (chưa gắn tài khoản kênh → 422 NO_CHANNEL), không chạm nick Zalo nào', async () => {
    vi.doMock('../../src/modules/zalo/zalo-access-middleware.js', () => ({ requireZaloAccess: () => async () => {} }));
    const { chatRoutes } = await import('../../src/modules/chat/chat-routes.js');
    const app = Fastify();
    app.decorate('io', mockIO());
    await app.register(chatRoutes);
    const r = await app.inject({ method: 'POST', url: '/api/v1/conversations/conv-web/messages', payload: { content: 'chào' } });
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('NO_CHANNEL');
    expect(zaloPoolMock.getApi).not.toHaveBeenCalled();
    expect(zaloPoolMock.getInstance).not.toHaveBeenCalled();
    await app.close();
    vi.doUnmock('../../src/modules/zalo/zalo-access-middleware.js');
  });
});

describe('requireZaloAccess với hội thoại kênh mới', () => {
  function run(role: string, access: { permission: string } | null, min: 'read' | 'chat' = 'chat') {
    prismaMock.channelAccountAccess.findUnique.mockResolvedValue(access);
    const reply: any = { status: vi.fn(() => reply), send: vi.fn(() => reply) };
    const request: any = { user: { id: 'u-1', orgId: 'org-1', role }, params: { id: 'conv-web' } };
    return requireZaloAccess(min)(request, reply).then(() => reply);
  }
  it('nhân viên có quyền chat trên kênh → qua; KHÔNG tra bảng quyền Zalo', async () => {
    const reply = await run('member', { permission: 'chat' });
    expect(reply.status).not.toHaveBeenCalled();
    expect(prismaMock.zaloAccountAccess.findFirst).not.toHaveBeenCalled();
  });
  it('chỉ có quyền xem mà đòi gửi → 403; không có dòng quyền → 403', async () => {
    expect((await run('member', { permission: 'read' })).status).toHaveBeenCalledWith(403);
    expect((await run('member', null)).status).toHaveBeenCalledWith(403);
  });
  it('owner/admin không cần dòng quyền', async () => {
    expect((await run('owner', null)).status).not.toHaveBeenCalled();
  });
  it('thang bậc read < chat < admin', () => {
    expect(permissionSatisfies('admin', 'chat')).toBe(true);
    expect(permissionSatisfies('read', 'chat')).toBe(false);
    expect(permissionSatisfies('la', 'read')).toBe(false);
  });
});
