/**
 * channel-send.test.ts — GĐ2 bước 7: nhân viên trả lời khách kênh mới từ ZL CRM → Gateway → Chatwoot.
 * Không gọi mạng thật: fetch giả, DB giả (vi.fn).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));

const { sendToChannel, ChannelSendRejected, classifyGatewayResponse, windowOpen } = await import('../../src/modules/channels/channel-send.js');

const NOW = new Date('2026-12-07T10:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

function makeDb(opts: { channelType?: string; lastInboundAt?: Date | null; account?: Record<string, unknown> | null } = {}) {
  const type = opts.channelType ?? 'webchat';
  const rows = new Map<string, any>();
  const db: any = {
    conversation: {
      findFirst: vi.fn(async () => ({
        id: 'conv-1', threadType: 'user', externalThreadId: '3:11', channelType: type,
        channelAccount: opts.account === null ? null : { id: 'ca-1', type, externalAccountId: 'chatwoot:1:inbox:3', status: 'active', ...(opts.account ?? {}) },
      })),
      update: vi.fn(async () => ({})),
    },
    user: { findUnique: vi.fn(async () => ({ fullName: 'Mai' })) },
    message: {
      findFirst: vi.fn(async () => (opts.lastInboundAt === null ? null : { sentAt: opts.lastInboundAt ?? hoursAgo(1) })),
      create: vi.fn(async ({ data }: any) => { const m = { externalId: null, sendError: null, ...data }; rows.set(m.id, m); return m; }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const m = rows.get(where.id);
        if (!m) return { count: 0 };
        if ('sendStatus' in where && m.sendStatus !== where.sendStatus) return { count: 0 };
        if ('externalId' in where && m.externalId !== where.externalId) return { count: 0 };
        Object.assign(m, data);
        return { count: 1 };
      }),
      findUnique: vi.fn(async ({ where }: any) => rows.get(where.id) ?? null),
    },
  };
  return { db, rows };
}

function gateway(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
}

const base = { conversationId: 'conv-1', orgId: 'org-1', userId: 'u-1', content: '  Dạ em gửi chị lịch học ạ  ' };
const deps = (db: any, f: any, emit = vi.fn()) => ({ db, fetch: f, emit, gatewayUrl: 'http://gw.test', internalToken: 'tok-test-123', now: () => NOW });

beforeEach(() => vi.clearAllMocks());

describe('sendToChannel — gửi thành công', () => {
  it('lưu "đang gửi" → gọi Gateway đúng hợp đồng → "đã gửi" + id Chatwoot, báo màn chat 2 lần', async () => {
    const { db } = makeDb();
    const f = gateway(200, { externalMessageId: '9001', sentAt: NOW.toISOString() });
    const emit = vi.fn();
    const m = await sendToChannel(base, deps(db, f, emit));

    expect(m).toMatchObject({ sendStatus: 'sent', externalId: '9001', content: 'Dạ em gửi chị lịch học ạ', senderName: 'Mai', origin: 'human', senderType: 'self' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://gw.test/send');
    expect((init.headers as Record<string, string>)['x-opc-internal-token']).toBe('tok-test-123');
    expect(JSON.parse(init.body as string)).toEqual({
      channelType: 'webchat', channelAccountId: 'chatwoot:1:inbox:3', externalThreadId: '3:11', threadType: 'direct',
      text: 'Dạ em gửi chị lịch học ạ', idempotencyKey: m.id, origin: 'human',
    });
    expect(db.message.create.mock.calls[0][0].data.sendStatus).toBe('sending');
    expect(db.conversation.update).toHaveBeenCalledWith({ where: { id: 'conv-1' }, data: expect.objectContaining({ unreadCount: 0, isReplied: true }) });
    expect(emit.mock.calls.map((c) => c[1])).toEqual(['chat:message', 'chat:message-status']);
    expect(emit.mock.calls[1][2]).toMatchObject({ messageId: m.id, sendStatus: 'sent' });
  });

  it('webhook vọng lại đã kịp đổi "đã gửi" trước → không ghi đè', async () => {
    const { db, rows } = makeDb();
    const f = vi.fn(async () => {
      const m = [...rows.values()][0];
      Object.assign(m, { sendStatus: 'sent', externalId: '9001' });
      return new Response(JSON.stringify({ externalMessageId: '9001' }), { status: 200 });
    });
    const m = await sendToChannel(base, deps(db, f));
    expect(m.sendStatus).toBe('sent');
    expect(m.externalId).toBe('9001');
  });
});

describe('sendToChannel — GĐ3 bước 6: bộ AI tự gửi', () => {
  it('origin=ai: tin "Trợ lý AI", sentVia automation, gắn agentRunId, id tin = id lượt; Gateway nhận origin ai + agentRunId', async () => {
    const { db } = makeDb();
    const f = gateway(200, { externalMessageId: '9002' });
    const runId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const m = await sendToChannel({ conversationId: 'conv-1', orgId: 'org-1', content: 'Dạ em chào anh', origin: 'ai', agentRunId: runId, messageId: runId }, deps(db, f));
    expect(m).toMatchObject({ id: runId, origin: 'ai', sentVia: 'automation', senderName: 'Trợ lý AI', repliedByUserId: null, agentRunId: runId, sendStatus: 'sent' });
    expect(db.user.findUnique).not.toHaveBeenCalled();
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ idempotencyKey: runId, origin: 'ai', agentRunId: runId });
  });
  it('nhân viên gửi mà thiếu userId → từ chối, không tạo tin', async () => {
    const { db } = makeDb();
    const f = gateway(200, { externalMessageId: '1' });
    await expect(sendToChannel({ conversationId: 'conv-1', orgId: 'org-1', content: 'x' }, deps(db, f))).rejects.toMatchObject({ code: 'NO_SENDER' });
    expect(db.message.create).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });
});

describe('sendToChannel — từ chối trước khi tạo tin (không gửi gì)', () => {
  it.each([
    ['messenger quá 24h', { channelType: 'messenger', lastInboundAt: hoursAgo(25) }, 'WINDOW_CLOSED'],
    ['messenger khách chưa từng nhắn', { channelType: 'messenger', lastInboundAt: null }, 'WINDOW_CLOSED'],
    ['chưa gắn tài khoản kênh', { account: null }, 'NO_CHANNEL'],
    ['kênh đã ngừng dùng', { account: { status: 'archived' } }, 'CHANNEL_ARCHIVED'],
  ])('%s → %s', async (_n, opts, code) => {
    const { db } = makeDb(opts as any);
    const f = gateway(200, { externalMessageId: 'x' });
    await expect(sendToChannel(base, deps(db, f))).rejects.toMatchObject({ code });
    expect(db.message.create).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it('Instagram quá 1000 ký tự → TOO_LONG; thiếu token nội bộ → 503', async () => {
    const { db } = makeDb({ channelType: 'instagram' });
    const f = gateway(200, {});
    await expect(sendToChannel({ ...base, content: 'a'.repeat(1001) }, deps(db, f))).rejects.toMatchObject({ code: 'TOO_LONG', status: 422 });
    await expect(sendToChannel(base, { ...deps(db, f), internalToken: '' })).rejects.toBeInstanceOf(ChannelSendRejected);
    expect(f).not.toHaveBeenCalled();
  });

  it('messenger còn trong 24h → gửi được', async () => {
    const { db } = makeDb({ channelType: 'messenger', lastInboundAt: hoursAgo(23.5) });
    const m = await sendToChannel(base, deps(db, gateway(200, { externalMessageId: '1' })));
    expect(m.sendStatus).toBe('sent');
  });
});

describe('sendToChannel — lỗi khi gửi', () => {
  it('Gateway báo lỗi hẳn (422) → "Gửi lỗi" kèm lý do', async () => {
    const { db } = makeDb();
    const m = await sendToChannel(base, deps(db, gateway(422, { error: 'Chatwoot từ chối', kind: 'permanent' })));
    expect(m).toMatchObject({ sendStatus: 'failed', sendError: 'Chatwoot từ chối' });
  });
  it('Gateway không rõ đã gửi chưa (409) → giữ "đang gửi" (đợi webhook xác nhận), có ghi chú', async () => {
    const { db } = makeDb();
    const m = await sendToChannel(base, deps(db, gateway(409, { error: 'có thể đã gửi', kind: 'ambiguous' })));
    expect(m.sendStatus).toBe('sending');
    expect(m.sendError).toBe('có thể đã gửi');
  });
  it('Gateway chưa chạy (ECONNREFUSED) → "Gửi lỗi", chắc chắn chưa gửi', async () => {
    const { db } = makeDb();
    const f = vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
    const m = await sendToChannel(base, deps(db, f));
    expect(m).toMatchObject({ sendStatus: 'failed', sendError: 'Gateway chưa chạy — tin chưa được gửi' });
  });
  it('hết giờ chờ → giữ "đang gửi" (có thể đã tới khách)', async () => {
    const { db } = makeDb();
    const f = vi.fn(async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); });
    expect((await sendToChannel(base, deps(db, f))).sendStatus).toBe('sending');
  });
});

describe('hàm thuần', () => {
  it('windowOpen', () => {
    expect(windowOpen('webchat', null, NOW)).toBeNull();
    expect(windowOpen('messenger', hoursAgo(23), NOW)).toBe(true);
    expect(windowOpen('instagram', hoursAgo(24), NOW)).toBe(false);
  });
  it('classifyGatewayResponse', () => {
    expect(classifyGatewayResponse(200, { externalMessageId: '5' })).toEqual({ kind: 'sent', externalMessageId: '5' });
    expect(classifyGatewayResponse(200, {}).kind).toBe('unknown');
    expect(classifyGatewayResponse(503, { error: 'mạng' }).kind).toBe('failed');
    expect(classifyGatewayResponse(500, null).kind).toBe('unknown');
    expect(classifyGatewayResponse(501, null).kind).toBe('failed');
    expect(classifyGatewayResponse(400, { error: 'sai' })).toEqual({ kind: 'failed', error: 'sai' });
  });
});
