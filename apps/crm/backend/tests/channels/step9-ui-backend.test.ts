/**
 * step9-ui-backend.test.ts — GĐ2 bước 9: phần backend phục vụ màn chat đa kênh.
 *   - conversation-scope: lọc danh sách (nick lưu trữ, chip kênh, phạm vi nhân viên)
 *   - redact: hội thoại kênh ngoài Zalo (không có nick) không làm sập danh sách
 *   - mirrorableUrl: chỉ chép ảnh từ Chatwoot của mình (chống SSRF)
 *   - merge-suggestion-routes: xem / Gộp / Không phải
 */
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockPrisma, mockUser } from '../test-helpers.js';

const prismaMock: any = mockPrisma();
prismaMock.contactMergeSuggestion = { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() };
prismaMock.activityLog = { create: vi.fn() };
prismaMock.$transaction = vi.fn(async (ops: unknown[]) => ops);

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: prismaMock }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({ authMiddleware: async (req: any) => { req.user = mockUser(); } }));

const { visibleConversations, channelFilter, memberScope } = await import('../../src/modules/channels/conversation-scope.js');
const { canSeeConversationContent, redactConversationRow, redactMessage } = await import('../../src/modules/privacy/redact.js');
const { mirrorableUrl, chatwootOrigins, internalFetchUrl } = await import('../../src/modules/channels/channel-ingest.js');
const { mergeSuggestionRoutes, maskPhone } = await import('../../src/modules/channels/merge-suggestion-routes.js');

describe('conversation-scope', () => {
  it('hội thoại kênh mới luôn hiện; Zalo chỉ hiện khi nick chưa lưu trữ', () => {
    expect(visibleConversations()).toEqual({
      OR: [{ zaloAccountId: null, channelAccountId: { not: null } }, { zaloAccount: { archivedAt: null } }],
    });
  });
  it('chip kênh: zalo / kênh mới / tất cả / giá trị lạ', () => {
    expect(channelFilter('zalo')).toEqual({ zaloAccountId: { not: null } });
    expect(channelFilter('messenger')).toEqual({ zaloAccountId: null, channelType: 'messenger' });
    expect(channelFilter('shopee')).toEqual({ zaloAccountId: null, channelType: 'shopee' });
    expect(channelFilter('tiktok_shop')).toEqual({ zaloAccountId: null, channelType: 'tiktok_shop' });
    expect(channelFilter('all')).toBeNull();
    expect(channelFilter(undefined)).toBeNull();
    expect(channelFilter("x' OR 1=1")).toBeNull();
  });
  it('nhân viên: nick được cấp + tài khoản kênh được cấp (không lẫn nhau)', () => {
    expect(memberScope(['z1'], ['c1'])).toEqual({
      OR: [{ zaloAccountId: { in: ['z1'] } }, { zaloAccountId: null, channelAccountId: { in: ['c1'] } }],
    });
  });
});

describe('redact với hội thoại không có nick Zalo', () => {
  const ctx = { viewerUserId: 'u-2', orgId: 'org-1', privacyUnlocked: false };
  it('không sập, không che (quyền đã kiểm theo kênh)', () => {
    expect(canSeeConversationContent({ zaloAccount: null }, ctx)).toBe(true);
    const row = { lastMessageContent: 'chào', zaloAccount: null };
    expect(redactConversationRow(row, ctx)).toBe(row);
    const msg = { id: 'm1', content: 'chào' };
    expect(redactMessage(msg, { zaloAccount: undefined }, ctx)).toBe(msg);
  });
  it('nick Riêng tư vẫn che như cũ', () => {
    const conv = { lastMessageContent: 'bí mật', zaloAccount: { privacyMode: 'main', ownerUserId: 'u-1' } };
    expect(redactConversationRow(conv, ctx).redacted).toBe(true);
  });
});

describe('mirrorableUrl', () => {
  const origins = ['http://localhost:3100', 'http://127.0.0.1:3100'];
  it('chỉ nhận link đúng origin Chatwoot', () => {
    expect(mirrorableUrl('http://localhost:3100/rails/active_storage/blobs/x.jpg', origins)).toBe(true);
    expect(mirrorableUrl('http://169.254.169.254/latest/meta-data', origins)).toBe(false);
    expect(mirrorableUrl('http://localhost:3100.evil.com/x', origins)).toBe(false);
    expect(mirrorableUrl('http://localhost:5432/x', origins)).toBe(false);
    expect(mirrorableUrl('không phải link', origins)).toBe(false);
  });
  it('bước 11: nhận link địa chỉ công khai (https) nhưng tải qua địa chỉ nội bộ', () => {
    vi.stubEnv('CHATWOOT_URL', 'http://127.0.0.1:3100');
    vi.stubEnv('CHATWOOT_PUBLIC_URL', 'https://chat.takiuni.com');
    expect(chatwootOrigins()).toEqual(['http://127.0.0.1:3100', 'http://localhost:3100', 'https://chat.takiuni.com']);
    vi.stubEnv('CHATWOOT_PUBLIC_URL', 'http://chat.takiuni.com');
    expect(chatwootOrigins()).not.toContain('http://chat.takiuni.com');
    vi.unstubAllEnvs();
    const pub = 'https://chat.takiuni.com';
    expect(internalFetchUrl(`${pub}/rails/active_storage/blobs/redirect/a/x.jpg?v=1`, pub, 'http://127.0.0.1:3100'))
      .toBe('http://127.0.0.1:3100/rails/active_storage/blobs/redirect/a/x.jpg?v=1');
    expect(internalFetchUrl('http://localhost:3100/x.jpg', pub, 'http://127.0.0.1:3100')).toBe('http://localhost:3100/x.jpg');
    expect(internalFetchUrl(`${pub}/x.jpg`, null, 'http://127.0.0.1:3100')).toBe(`${pub}/x.jpg`);
  });
});

describe('merge-suggestion-routes', () => {
  beforeEach(() => vi.clearAllMocks());

  async function app() {
    const a = Fastify();
    await a.register(mergeSuggestionRoutes);
    return a;
  }

  it('maskPhone che giữa số', () => {
    expect(maskPhone('0912 345 678')).toBe('0912•••678');
    expect(maskPhone('12345')).toBe('•••');
    expect(maskPhone(null)).toBeNull();
  });

  it('GET trả hồ sơ bên kia, SĐT đã che, kênh gồm Zalo', async () => {
    prismaMock.contactMergeSuggestion.findMany.mockResolvedValue([{ id: 's1', contactId: 'new', candidateId: 'old', reason: 'phone', createdAt: new Date() }]);
    prismaMock.contact.findMany.mockResolvedValue([{ id: 'old', fullName: 'Trần Thu Hà', crmName: null, avatarUrl: null, phone: '0912345678', email: null, zaloUid: 'z', identities: [] }]);
    const a = await app();
    const r = await a.inject({ method: 'GET', url: '/api/v1/contacts/new/merge-suggestions' });
    expect(r.statusCode).toBe(200);
    const s = r.json().suggestions[0];
    expect(s.other).toMatchObject({ id: 'old', name: 'Trần Thu Hà', phone: '0912•••678', channels: ['zalo_personal'] });
    expect(prismaMock.contactMergeSuggestion.findMany.mock.calls[0][0].where).toMatchObject({ orgId: 'org-1', status: 'pending' });
    await a.close();
  });

  it('Gộp: hồ sơ mới thành con của GỐC hồ sơ có sẵn, ghi nhật ký', async () => {
    prismaMock.contactMergeSuggestion.findFirst.mockResolvedValue({ id: 's1', contactId: 'new', candidateId: 'old', status: 'pending', reason: 'phone' });
    prismaMock.contact.findFirst
      .mockResolvedValueOnce({ id: 'new', mergedInto: null, parentContactId: null, children: [] })
      .mockResolvedValueOnce({ id: 'old', mergedInto: null, parentContactId: 'root' });
    const a = await app();
    const r = await a.inject({ method: 'POST', url: '/api/v1/merge-suggestions/s1/accept' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ contactId: 'new', parentContactId: 'root' });
    expect(prismaMock.contact.update).toHaveBeenCalledWith({ where: { id: 'new' }, data: { parentContactId: 'root' } });
    expect(prismaMock.activityLog.create.mock.calls[0][0].data).toMatchObject({ action: 'contact_link_parent', entityId: 'new' });
    await a.close();
  });

  it('Gộp: gợi ý đã xử lý → 409; hồ sơ mới đang có con → 400; không đổi dữ liệu', async () => {
    const a = await app();
    prismaMock.contactMergeSuggestion.findFirst.mockResolvedValueOnce({ id: 's1', contactId: 'new', candidateId: 'old', status: 'merged' });
    expect((await a.inject({ method: 'POST', url: '/api/v1/merge-suggestions/s1/accept' })).statusCode).toBe(409);
    prismaMock.contactMergeSuggestion.findFirst.mockResolvedValueOnce({ id: 's1', contactId: 'new', candidateId: 'old', status: 'pending' });
    prismaMock.contact.findFirst
      .mockResolvedValueOnce({ id: 'new', mergedInto: null, parentContactId: null, children: [{ id: 'c' }] })
      .mockResolvedValueOnce({ id: 'old', mergedInto: null, parentContactId: null });
    expect((await a.inject({ method: 'POST', url: '/api/v1/merge-suggestions/s1/accept' })).statusCode).toBe(400);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    await a.close();
  });

  it('Không phải: chỉ đổi gợi ý đang chờ của đúng tổ chức', async () => {
    prismaMock.contactMergeSuggestion.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const a = await app();
    expect((await a.inject({ method: 'POST', url: '/api/v1/merge-suggestions/s1/reject' })).statusCode).toBe(200);
    expect(prismaMock.contactMergeSuggestion.updateMany.mock.calls[0][0].where).toEqual({ id: 's1', orgId: 'org-1', status: 'pending' });
    expect((await a.inject({ method: 'POST', url: '/api/v1/merge-suggestions/s2/reject' })).statusCode).toBe(404);
    await a.close();
  });
});
