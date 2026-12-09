import { describe, expect, it, vi } from 'vitest';
import { signChatwootPayload } from '@opc/adapter-chatwoot';
import * as fx from '../../../packages/adapters/chatwoot/src/__fixtures__/payloads.ts';
import { chatwootJobId, PermanentIngestError, processChatwootEvent, welcomeTarget } from './chatwoot-hook.ts';
import { createCrmClient } from './crm-client.ts';
import { Ledger, type LedgerRedis } from './ledger.ts';
import { buildServer } from './server.ts';

const NOW_MS = Date.parse('2026-12-07T05:01:00.000Z');
const SECRET = 'bi-mat-webhook';

function server(enqueue = vi.fn(async () => {}), secret = SECRET) {
  const redis: LedgerRedis = { sadd: async () => 1, expire: async () => 1, smembers: async () => [] };
  const app = buildServer({
    adapters: new Map(), ledger: new Ledger(redis), internalToken: 'tok', busStatus: () => 'ready',
    chatwootHook: { secret, enqueue, nowMs: () => NOW_MS },
  });
  return { app, enqueue };
}

function signed(payload: unknown, opts: { ts?: number; secret?: string; tamper?: boolean } = {}) {
  const body = JSON.stringify(payload);
  const ts = String(opts.ts ?? Math.floor(NOW_MS / 1000));
  return {
    payload: opts.tamper ? body.replace('Chào', 'Chao') : body,
    headers: {
      'content-type': 'application/json',
      'x-chatwoot-timestamp': ts,
      'x-chatwoot-signature': signChatwootPayload(opts.secret ?? SECRET, ts, body),
      'x-chatwoot-delivery': 'd-1',
    },
  };
}

describe('POST /hooks/chatwoot', () => {
  it('chữ ký đúng → xếp hàng với jobId theo id tin, trả 200', async () => {
    const { app, enqueue } = server();
    const r = await app.inject({ method: 'POST', url: '/hooks/chatwoot', ...signed(fx.webIncomingText) });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, queued: 'cwc_1_1001' });
    expect(enqueue).toHaveBeenCalledWith('cwc_1_1001', expect.objectContaining({ id: 1001, event: 'message_created' }));
  });

  it('body bị sửa / sai secret / quá hạn → 401, không xếp hàng', async () => {
    const { app, enqueue } = server();
    for (const s of [signed(fx.webIncomingText, { tamper: true }), signed(fx.webIncomingText, { secret: 'khac' }), signed(fx.webIncomingText, { ts: Math.floor(NOW_MS / 1000) - 600 })]) {
      expect((await app.inject({ method: 'POST', url: '/hooks/chatwoot', ...s })).statusCode).toBe(401);
    }
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('sự kiện không cần (conversation_created) → 200, bỏ qua', async () => {
    const { app, enqueue } = server();
    const r = await app.inject({ method: 'POST', url: '/hooks/chatwoot', ...signed(fx.conversationCreated) });
    expect(r.json()).toEqual({ ok: true, ignored: 'conversation_created' });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('Lô 10b: khách mở khung chat chưa có hội thoại → xếp hàng tin chào; đang có hội thoại mở → bỏ qua', async () => {
    const { app, enqueue } = server();
    const r = await app.inject({ method: 'POST', url: '/hooks/chatwoot', ...signed(fx.webWidgetTriggered) });
    expect(r.json()).toEqual({ ok: true, queued: 'cww_1_77_0' });
    const busy = { ...fx.webWidgetTriggered, current_conversation: { id: 5, status: 'open' } };
    expect((await app.inject({ method: 'POST', url: '/hooks/chatwoot', ...signed(busy) })).json()).toEqual({ ok: true, ignored: 'webwidget_triggered' });
    expect(enqueue).toHaveBeenCalledTimes(1);
    // Hội thoại cũ đã xong → cuộc chat mới, mã theo hội thoại cũ
    expect(chatwootJobId({ ...fx.webWidgetTriggered, current_conversation: { id: 5, status: 'resolved' } })).toBe('cww_1_77_5');
    expect(welcomeTarget(fx.webWidgetTriggered)).toEqual({ accountId: '1', inboxId: '3', contactId: '9', contactInboxId: '77', sourceId: 'nguon-widget-1', previousConversationId: null });
    expect(welcomeTarget({ ...fx.webWidgetTriggered, source_id: '' })).toBeNull();
  });

  it('chưa cấu hình secret → 503', async () => {
    const { app } = server(undefined, '');
    expect((await app.inject({ method: 'POST', url: '/hooks/chatwoot', ...signed(fx.webIncomingText) })).statusCode).toBe(503);
  });

  it('route JSON khác vẫn parse bình thường (parser chuỗi chỉ trong phạm vi hook)', async () => {
    const { app } = server();
    const r = await app.inject({ method: 'POST', url: '/send', payload: { channelType: 'webchat' }, headers: { 'x-opc-internal-token': 'tok' } });
    expect(r.statusCode).toBe(400); // tới được bước kiểm SendRequest = body đã là object
  });

  it('jobId: message_updated tách theo trạng thái, không có dấu ":"', () => {
    expect(chatwootJobId(fx.messengerFailedUpdate as unknown as Record<string, unknown>)).toBe('cwu_1_2002_failed');
    expect(chatwootJobId({ event: 'message_created' })).toBeNull();
    // Lô 10: bấm nút gợi ý có mã riêng — không bị gộp với sự kiện "đã xem" cùng trạng thái read
    expect(chatwootJobId(fx.webChoiceSubmitted as unknown as Record<string, unknown>)).toBe('cwu_1_1201_chon');
  });
});

describe('worker processChatwootEvent', () => {
  const now = () => new Date(NOW_MS);

  it('tin khách → ingest vào ZL CRM', async () => {
    const ingest = vi.fn(async (_m: unknown) => ({ status: "created", messageId: "crm-1" }));
    const r = await processChatwootEvent(fx.webIncomingText, { ingest, updateStatus: vi.fn(), now });
    expect(r).toEqual({ result: 'created', detail: 'crm-1' });
    expect(ingest.mock.calls[0]![0]).toMatchObject({ externalAccountId: 'chatwoot:1:inbox:3', externalMessageId: '1001' });
  });

  it('gửi thất bại (message_updated failed) → cập nhật trạng thái', async () => {
    const updateStatus = vi.fn(async () => {});
    await processChatwootEvent(fx.messengerFailedUpdate, { ingest: vi.fn(), updateStatus, now });
    expect(updateStatus).toHaveBeenCalledWith({ externalAccountId: 'chatwoot:1:inbox:5', externalMessageId: '2002', status: 'failed', error: '(#10) Message sent outside allowed window' });
  });

  it('Lô 10: tin khách MỚI → chuyển cho não AI với đủ khoá CRM; tin trùng hoặc tin ra thì không', async () => {
    const keys = { conversationId: 'conv-1', contactId: 'ct-1', orgId: 'org-1', channelAccountId: 'acc-1' };
    const forwardToAgent = vi.fn(async () => {});
    await processChatwootEvent(fx.webIncomingText, { ingest: vi.fn(async () => ({ status: 'created', messageId: 'crm-1', ...keys })), updateStatus: vi.fn(), forwardToAgent, now });
    expect(forwardToAgent).toHaveBeenCalledTimes(1);
    const [m, jobId] = forwardToAgent.mock.calls[0]! as unknown as [Record<string, unknown>, string];
    expect(m).toMatchObject({ id: 'crm-1', orgId: 'org-1', channelAccountId: 'acc-1', channelType: 'webchat', direction: 'inbound', origin: 'contact', crm: { conversationId: 'conv-1', messageId: 'crm-1', contactId: 'ct-1' } });
    expect(m).not.toHaveProperty('externalAccountId');
    expect(jobId).toMatch(/^m_[0-9a-f]{40}$/);

    await processChatwootEvent(fx.webIncomingText, { ingest: vi.fn(async () => ({ status: 'duplicate', messageId: 'crm-1', ...keys })), updateStatus: vi.fn(), forwardToAgent, now });
    await processChatwootEvent(fx.webOutgoingFromBot, { ingest: vi.fn(async () => ({ status: 'created', messageId: 'crm-2', ...keys })), updateStatus: vi.fn(), forwardToAgent, now });
    expect(forwardToAgent).toHaveBeenCalledTimes(1);
  });

  it('Lô 10: CRM cũ không trả orgId/channelAccountId → không chuyển (không đoán)', async () => {
    const forwardToAgent = vi.fn(async () => {});
    await processChatwootEvent(fx.webIncomingText, { ingest: vi.fn(async () => ({ status: 'created', messageId: 'crm-1' })), updateStatus: vi.fn(), forwardToAgent, now });
    expect(forwardToAgent).not.toHaveBeenCalled();
  });

  it('Lô 10b: webwidget_triggered → gọi sendWelcome, không ingest; chưa cấu hình → bỏ qua', async () => {
    const ingest = vi.fn();
    const sendWelcome = vi.fn(async () => ({ result: 'welcome', detail: '41' }));
    expect(await processChatwootEvent(fx.webWidgetTriggered, { ingest, updateStatus: vi.fn(), sendWelcome, now })).toEqual({ result: 'welcome', detail: '41' });
    expect(sendWelcome).toHaveBeenCalledWith(expect.objectContaining({ contactId: '9', inboxId: '3' }));
    expect(ingest).not.toHaveBeenCalled();
    expect((await processChatwootEvent(fx.webWidgetTriggered, { ingest, updateStatus: vi.fn(), now })).result).toBe('skipped');
  });

  it('ghi chú nội bộ → bỏ, không gọi CRM', async () => {
    const ingest = vi.fn();
    expect((await processChatwootEvent(fx.privateNote, { ingest, updateStatus: vi.fn(), now })).result).toBe('skipped');
    expect(ingest).not.toHaveBeenCalled();
  });
});

describe('crm-client', () => {
  const mk = (status: number) => createCrmClient({ crmUrl: 'http://crm.test', internalToken: 't', fetch: (async () => new Response(JSON.stringify({ error: 'x', status: 'created' }), { status })) as typeof fetch });
  it('400/422 → PermanentIngestError (không thử lại); 404/5xx → lỗi thường (thử lại)', async () => {
    const msg = { externalAccountId: 'a' } as never;
    await expect(mk(422).ingest(msg)).rejects.toBeInstanceOf(PermanentIngestError);
    await expect(mk(404).ingest(msg)).rejects.not.toBeInstanceOf(PermanentIngestError);
    await expect(mk(503).ingest(msg)).rejects.toThrow(/503/);
    await expect(mk(200).ingest(msg)).resolves.toMatchObject({ status: 'created' });
  });
});
