import { describe, expect, it, vi } from 'vitest';
import { ChannelSendError, type SendRequest } from '@opc/channel-sdk';
import { classifyStatus, createZaloPersonalAdapter } from './index.ts';

const account = { id: 'ca-1', orgId: 'org-1', type: 'zalo_personal' as const, config: {} };
const req: SendRequest = { channelAccountId: 'ca-1', externalThreadId: 't-1', threadType: 'direct', text: 'Chào chị', idempotencyKey: 'idem-0001', origin: 'human' };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('zalo-personal adapter', () => {
  it('gửi qua route nội bộ ZL CRM với token, trả id tin', async () => {
    const fetchMock = vi.fn(async () => json(200, { externalMessageId: '7398', sentAt: '2026-12-07T03:00:00.000Z' }));
    const a = createZaloPersonalAdapter({ crmUrl: 'http://127.0.0.1:3000/', internalToken: 'tok', fetch: fetchMock as unknown as typeof fetch });
    expect(await a.send(account, req)).toEqual({ externalMessageId: '7398', sentAt: '2026-12-07T03:00:00.000Z' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:3000/api/internal/channels/zalo/send');
    expect((init.headers as Record<string, string>)['x-opc-internal-token']).toBe('tok');
    expect(JSON.parse(init.body as string)).toMatchObject({ channelAccountId: 'ca-1', externalThreadId: 't-1', text: 'Chào chị', origin: 'human' });
  });

  it('phân loại lỗi theo mã/kind', async () => {
    const a = createZaloPersonalAdapter({ crmUrl: 'http://x', internalToken: 't', fetch: (async () => json(429, { error: 'quá giới hạn' })) as unknown as typeof fetch });
    await expect(a.send(account, req)).rejects.toMatchObject({ kind: 'retryable', status: 429 });
    expect(classifyStatus(422)).toBe('permanent');
    expect(classifyStatus(409)).toBe('ambiguous');
    expect(classifyStatus(503)).toBe('retryable');
    expect(classifyStatus(400, 'ambiguous')).toBe('ambiguous');
  });

  it('hết thời gian chờ → ambiguous (có thể đã gửi, không tự thử lại)', async () => {
    const err = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const a = createZaloPersonalAdapter({ crmUrl: 'http://x', internalToken: 't', fetch: (async () => { throw err; }) as unknown as typeof fetch });
    await expect(a.send(account, req)).rejects.toMatchObject({ kind: 'ambiguous' });
  });

  it('không gửi tệp ở GĐ1', async () => {
    const a = createZaloPersonalAdapter({ crmUrl: 'http://x', internalToken: 't', fetch: vi.fn() as unknown as typeof fetch });
    await expect(a.send(account, { ...req, attachments: [{ kind: 'image', url: 'https://x/y.jpg' }] })).rejects.toBeInstanceOf(ChannelSendError);
  });

  it('health theo /health của ZL CRM', async () => {
    const ok = createZaloPersonalAdapter({ crmUrl: 'http://x', internalToken: 't', fetch: (async () => json(200, {})) as unknown as typeof fetch });
    const down = createZaloPersonalAdapter({ crmUrl: 'http://x', internalToken: 't', fetch: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch });
    expect(await ok.health(account)).toBe('ok');
    expect(await down.health(account)).toBe('down');
  });
});
