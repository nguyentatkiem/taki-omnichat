import { describe, expect, it, vi } from 'vitest';
import { ChannelSendError, ingestMessageSchema } from '@opc/channel-sdk';
import * as fx from './__fixtures__/payloads.ts';
import {
  ChatwootClient,
  chatwootCapabilities,
  createChatwootAdapter,
  normalizeChatwootEvent,
  signChatwootPayload,
  submittedChoice,
  readWorkingHours,
  toSafeInbox,
  verifyChatwootSignature,
} from './index.ts';

const NOW = new Date('2026-12-07T05:01:00.000Z');

describe('chữ ký webhook', () => {
  const body = JSON.stringify(fx.webIncomingText);
  const ts = String(Math.floor(NOW.getTime() / 1000));
  const sig = signChatwootPayload('bi-mat', ts, body);

  it('đúng chữ ký, đúng giờ → hợp lệ', () => {
    expect(verifyChatwootSignature({ secret: 'bi-mat', timestamp: ts, signature: sig, rawBody: body, nowMs: NOW.getTime() })).toEqual({ ok: true });
  });
  it('sửa 1 ký tự body → sai', () => {
    expect(verifyChatwootSignature({ secret: 'bi-mat', timestamp: ts, signature: sig, rawBody: body + ' ', nowMs: NOW.getTime() })).toEqual({ ok: false, reason: 'mismatch' });
  });
  it('sai secret → sai', () => {
    expect(verifyChatwootSignature({ secret: 'khac', timestamp: ts, signature: sig, rawBody: body, nowMs: NOW.getTime() }).ok).toBe(false);
  });
  it('lệch giờ > 5 phút → stale (chống phát lại)', () => {
    expect(verifyChatwootSignature({ secret: 'bi-mat', timestamp: ts, signature: sig, rawBody: body, nowMs: NOW.getTime() + 301_000 })).toEqual({ ok: false, reason: 'stale' });
  });
  it('thiếu header → missing', () => {
    expect(verifyChatwootSignature({ secret: 'bi-mat', timestamp: undefined, signature: sig, rawBody: body })).toEqual({ ok: false, reason: 'missing' });
  });
});

describe('chuẩn hoá payload', () => {
  it('tin khách trên chat web → IngestMessage hợp lệ', () => {
    const r = normalizeChatwootEvent(fx.webIncomingText, NOW);
    expect(r.kind).toBe('message');
    if (r.kind !== 'message') return;
    expect(ingestMessageSchema.safeParse(r.message).success).toBe(true);
    expect(r.message).toMatchObject({
      externalAccountId: 'chatwoot:1:inbox:3',
      channelType: 'webchat',
      externalThreadId: '3:42',
      externalMessageId: '1001',
      direction: 'inbound',
      origin: 'contact',
      contentType: 'text',
      historical: false,
      senderVerified: false,
      sender: { externalId: '3f6c1d8e-widget-uuid', displayName: 'Khách Thử', phone: '+84901234567' },
    });
  });

  it('XOÁ pubsub_token (khoá phiên widget) khỏi payload lưu lại', () => {
    const r = normalizeChatwootEvent(fx.webIncomingText, NOW);
    expect(JSON.stringify(r)).not.toContain('BI-MAT-PHIEN-WIDGET');
  });

  it('khách đã xác thực HMAC → senderVerified', () => {
    const r = normalizeChatwootEvent(fx.webIncomingVerified, NOW);
    expect(r.kind === 'message' && r.message.senderVerified).toBe(true);
  });

  it('ảnh Messenger → contentType image + tệp đính kèm', () => {
    const r = normalizeChatwootEvent(fx.messengerIncomingImage, NOW);
    expect(r.kind === 'message' && r.message).toMatchObject({
      channelType: 'messenger', contentType: 'image', externalThreadId: '5:7',
      attachments: [{ kind: 'image', mime: 'image/jpeg', size: 2048 }],
    });
  });

  it('tin OmniChat gửi ra → có outboundKey để không nhập trùng', () => {
    const r = normalizeChatwootEvent(fx.webOutgoingFromOpc, NOW);
    expect(r.kind === 'message' && r.message).toMatchObject({ direction: 'outbound', origin: 'human', outboundKey: 'crm-msg-0001', senderVerified: false });
  });

  it('Lô 10: tin mẫu Chatwoot (template, không có người gửi) → automation, không phải nhân viên', () => {
    const { sender: _s, ...noSender } = fx.webOutgoingFromOpc;
    const r = normalizeChatwootEvent({ ...noSender, id: 1099, message_type: 'template', content: 'Để lại email nhé', content_attributes: {} }, new Date());
    expect(r.kind === 'message' && r.message).toMatchObject({ direction: 'outbound', origin: 'automation' });
  });

  it('Lô 10: khách bấm nút gợi ý → tin khách mới (chữ trên nút), id riêng, giờ lúc bấm', () => {
    const at = new Date('2026-12-09T05:20:00.000Z');
    const r = normalizeChatwootEvent(fx.webChoiceSubmitted, at);
    expect(r.kind === 'message' && r.message).toMatchObject({
      direction: 'inbound', origin: 'contact', text: 'Lịch khai giảng', contentType: 'text', externalMessageId: '1201-chon',
      sentAt: at.toISOString(), historical: false,
    });
    expect(submittedChoice({ content_type: 'input_select', content_attributes: { items: [{ title: 'A', value: 'a' }], submitted_values: [{ value: 'a' }] } })).toBe('A');
    expect(submittedChoice({ content_type: 'text', content_attributes: { submitted_values: [{ title: 'x' }] } })).toBeNull();
    // Cập nhật thường (đã xem) vẫn là trạng thái
    expect(normalizeChatwootEvent({ ...fx.webChoiceSubmitted, content_attributes: { items: [] } }, at).kind).toBe('status');
  });

  it('agent bot → origin automation', () => {
    const r = normalizeChatwootEvent(fx.webOutgoingFromBot, NOW);
    expect(r.kind === 'message' && r.message.origin).toBe('automation');
  });

  it('bỏ ghi chú nội bộ, tin hoạt động, kênh chưa hỗ trợ, sự kiện khác', () => {
    expect(normalizeChatwootEvent(fx.privateNote, NOW).kind).toBe('skip');
    expect(normalizeChatwootEvent(fx.activityMessage, NOW).kind).toBe('skip');
    expect(normalizeChatwootEvent(fx.telegramOnUnknownChannel, NOW).kind).toBe('skip');
    expect(normalizeChatwootEvent(fx.conversationCreated, NOW).kind).toBe('skip');
  });

  it('message_updated thất bại → trạng thái + lỗi nền tảng', () => {
    expect(normalizeChatwootEvent(fx.messengerFailedUpdate, NOW)).toEqual({
      kind: 'status', externalAccountId: 'chatwoot:1:inbox:5', externalMessageId: '2002', status: 'failed',
      error: '(#10) Message sent outside allowed window',
    });
  });

  it('tin cũ hơn 10 phút (job bù tin) → historical', () => {
    const r = normalizeChatwootEvent(fx.webIncomingText, new Date('2026-12-07T06:00:00.000Z'));
    expect(r.kind === 'message' && r.message.historical).toBe(true);
  });
});

describe('adapter gửi tin', () => {
  function setup(response: { status: number; body: unknown } | Error) {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
      if (response instanceof Error) throw response;
      return new Response(JSON.stringify(response.body), { status: response.status, headers: { 'content-type': 'application/json' } });
    });
    const client = new ChatwootClient({ baseUrl: 'http://cw.test/', accountId: 1, apiToken: 'tok', fetch: fetchMock as typeof fetch });
    const adapter = createChatwootAdapter({ type: 'messenger', client });
    const req = { channelAccountId: 'ca-1', externalThreadId: '5:7', threadType: 'direct' as const, text: 'Dạ còn ạ', idempotencyKey: 'crm-msg-0001', origin: 'human' as const };
    return { fetchMock, adapter, req };
  }

  it('gọi đúng API, gửi kèm opc_key, trả id tin Chatwoot', async () => {
    const { fetchMock, adapter, req } = setup({ status: 200, body: { id: 3001, created_at: 1796620100 } });
    const r = await adapter.send({ id: 'ca-1', orgId: 'o', type: 'messenger', config: {} }, req);
    expect(r).toEqual({ externalMessageId: '3001', sentAt: new Date(1796620100 * 1000).toISOString() });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://cw.test/api/v1/accounts/1/conversations/7/messages');
    expect((init!.headers as Record<string, string>).api_access_token).toBe('tok');
    expect(JSON.parse(String(init!.body))).toEqual({ content: 'Dạ còn ạ', message_type: 'outgoing', private: false, content_attributes: { opc_key: 'crm-msg-0001' } });
  });

  it('Lô 10: gửi bằng token bot theo nguồn — AI là "Trợ lý AI", nhân viên là bot thương hiệu, không dùng token quản trị', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 1, created_at: 1796620100 }), { status: 200 }));
    const client = new ChatwootClient({ baseUrl: 'http://cw.test', accountId: 1, apiToken: 'admin', senderTokens: { human: 'staff-bot', ai: 'ai-bot' }, fetch: fetchMock as typeof fetch });
    const adapter = createChatwootAdapter({ type: 'webchat', client });
    const base = { channelAccountId: 'ca-1', externalThreadId: '5:7', threadType: 'direct' as const, text: 'x', idempotencyKey: 'crm-msg-0002' };
    const acc = { id: 'ca-1', orgId: 'o', type: 'webchat' as const, config: {} };
    await adapter.send(acc, { ...base, origin: 'ai' });
    await adapter.send(acc, { ...base, origin: 'human' });
    await adapter.send(acc, { ...base, origin: 'automation' });
    const tokens = fetchMock.mock.calls.map((c) => ((c as unknown as [string, RequestInit])[1].headers as Record<string, string>).api_access_token);
    expect(tokens).toEqual(['ai-bot', 'staff-bot', 'staff-bot']);
    expect(client.senderToken(undefined)).toBe('staff-bot');
    expect(new ChatwootClient({ baseUrl: 'x', accountId: 1, apiToken: 'admin' }).senderToken('ai')).toBe('admin');
  });

  it('Lô 10b: tin chào — mở hội thoại bằng token quản trị, gửi nút bằng bot, đánh dấu opc_welcome; webhook của nó bị bỏ', async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify({ id: String(url).endsWith('/conversations') ? 41 : 900 }), { status: 200 }));
    const client = new ChatwootClient({ baseUrl: 'http://cw.test', accountId: 2, apiToken: 'admin', senderTokens: { human: 'staff-bot' }, fetch: fetchMock as unknown as typeof fetch });
    const items = [{ title: 'Xem học phí', value: 'hoc_phi' }];
    expect(await client.sendWelcome({ inboxId: '1', contactId: '9', sourceId: 'src', text: 'Chào', items, opcKey: 'welcome-77-0' })).toEqual({ conversationId: 41, messageId: 900 });
    const [c1, c2] = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(c1![0]).toBe('http://cw.test/api/v1/accounts/2/conversations');
    expect((c1![1].headers as Record<string, string>).api_access_token).toBe('admin');
    expect(JSON.parse(String(c1![1].body))).toEqual({ inbox_id: 1, contact_id: 9, source_id: 'src', status: 'open' });
    expect(c2![0]).toBe('http://cw.test/api/v1/accounts/2/conversations/41/messages');
    expect((c2![1].headers as Record<string, string>).api_access_token).toBe('staff-bot');
    expect(JSON.parse(String(c2![1].body))).toMatchObject({ content_type: 'input_select', content_attributes: { items, opc_key: 'welcome-77-0', opc_welcome: true } });
    const welcome = { ...fx.webOutgoingFromBot, content_type: 'input_select', content_attributes: { items, opc_welcome: true } };
    expect(normalizeChatwootEvent(welcome, NOW)).toEqual({ kind: 'skip', reason: 'tin chào' });
    expect(normalizeChatwootEvent({ ...welcome, event: 'message_updated', status: 'read' }, NOW)).toEqual({ kind: 'skip', reason: 'tin chào' });
    // Khách bấm nút trên tin chào → vẫn thành tin khách
    const clicked = normalizeChatwootEvent({ ...welcome, event: 'message_updated', content_attributes: { ...welcome.content_attributes, submitted_values: [{ title: 'Xem học phí', value: 'hoc_phi' }] } }, NOW);
    expect(clicked.kind === 'message' && clicked.message.text).toBe('Xem học phí');
  });

  it('422 (vd quá 24h) → permanent; 503 → retryable', async () => {
    const a = setup({ status: 422, body: { error: 'outside window' } });
    await expect(a.adapter.send({ id: 'ca-1', orgId: 'o', type: 'messenger', config: {} }, a.req)).rejects.toMatchObject({ kind: 'permanent', status: 422 });
    const b = setup({ status: 503, body: {} });
    await expect(b.adapter.send({ id: 'ca-1', orgId: 'o', type: 'messenger', config: {} }, b.req)).rejects.toMatchObject({ kind: 'retryable' });
  });

  it('hết giờ chờ khi gửi → ambiguous (không tự gửi lại)', async () => {
    const err = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const { adapter, req } = setup(err);
    await expect(adapter.send({ id: 'ca-1', orgId: 'o', type: 'messenger', config: {} }, req)).rejects.toMatchObject({ kind: 'ambiguous' });
  });

  it('externalThreadId sai dạng → permanent, không gọi Chatwoot', async () => {
    const { fetchMock, adapter, req } = setup({ status: 200, body: { id: 1 } });
    await expect(adapter.send({ id: 'ca-1', orgId: 'o', type: 'messenger', config: {} }, { ...req, externalThreadId: 'abc' })).rejects.toBeInstanceOf(ChannelSendError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('capabilities: Messenger có cửa sổ 24h, chat web thì không', () => {
    expect(chatwootCapabilities('messenger').messageWindowHours).toBe(24);
    expect(chatwootCapabilities('webchat').messageWindowHours).toBeUndefined();
  });
});

describe('inbox an toàn cho trang Kênh (bước 10)', () => {
  const widgetRaw = {
    id: 3, name: 'taki.vn', channel_type: 'Channel::WebWidget', website_token: 'wTok123', website_url: 'https://taki.vn',
    widget_color: '#4F46E5', welcome_title: 'Chào anh chị', welcome_tagline: 'TAKI có thể giúp gì ạ?', hmac_mandatory: false,
    hmac_token: 'BI-MAT-HMAC', pre_chat_form_options: {}, web_widget_script: '<script>…</script>',
  };
  it('chat web: giữ website_token + tuỳ chỉnh widget, BỎ hmac_token', () => {
    const s = toSafeInbox(widgetRaw, 1)!;
    expect(s).toEqual({
      inboxId: 3, externalAccountId: 'chatwoot:1:inbox:3', channelType: 'webchat', chatwootChannel: 'Channel::WebWidget',
      name: 'taki.vn', reauthorizationRequired: false,
      widget: { websiteToken: 'wTok123', websiteUrl: 'https://taki.vn', widgetColor: '#4F46E5', welcomeTitle: 'Chào anh chị', welcomeTagline: 'TAKI có thể giúp gì ạ?', hmacMandatory: false,
        replyTime: 'in_a_few_minutes', workingHours: { enabled: false, days: [], open: '08:00', close: '17:30', outOfOfficeMessage: '' } },
    });
    expect(JSON.stringify(s)).not.toContain('BI-MAT');
  });
  it('Messenger cần kết nối lại; email không lộ mật khẩu; loại chưa hỗ trợ → channelType null; rác → null', () => {
    expect(toSafeInbox({ id: 4, name: 'TAKI Page', channel_type: 'Channel::FacebookPage', page_id: '1', reauthorization_required: true }, 1))
      .toMatchObject({ channelType: 'messenger', reauthorizationRequired: true });
    // Bước 13: page id Trang (số) đi qua để ZL CRM báo Agentic AI im lặng trên Trang này; giá trị lạ thì bỏ.
    expect(toSafeInbox({ id: 4, channel_type: 'Channel::FacebookPage', page_id: '104857600123456' }, 1)!.pageId).toBe('104857600123456');
    expect(toSafeInbox({ id: 4, channel_type: 'Channel::FacebookPage', page_id: 104857600123456 }, 1)!.pageId).toBe('104857600123456');
    expect(toSafeInbox({ id: 4, channel_type: 'Channel::FacebookPage', page_id: '1' }, 1)!.pageId).toBeUndefined();
    expect(toSafeInbox({ id: 4, channel_type: 'Channel::FacebookPage', page_id: 'abc<script>' }, 1)!.pageId).toBeUndefined();
    expect(toSafeInbox({ id: 9, channel_type: 'Channel::WebWidget', page_id: '104857600123456' }, 1)!.pageId).toBeUndefined();
    const email = toSafeInbox({ id: 5, name: 'Hộp thư', channel_type: 'Channel::Email', imap_password: 'BI-MAT', smtp_password: 'BI-MAT' }, 1);
    expect(JSON.stringify(email)).not.toContain('BI-MAT');
    expect(toSafeInbox({ id: 6, name: 'Line', channel_type: 'Channel::Line' }, 1)!.channelType).toBeNull();
    expect(toSafeInbox({ name: 'thiếu id' }, 1)).toBeNull();
    expect(toSafeInbox(null, 1)).toBeNull();
  });
});

describe('Lô gộp: tạo hộp thư Chat website', () => {
  it('POST /inboxes đúng tài khoản, đúng dạng kênh web_widget', async () => {
    const fetchMock = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response(JSON.stringify({ id: 7 }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const client = new ChatwootClient({ baseUrl: 'http://cw.test/', accountId: 1, apiToken: 'tok', fetch: fetchMock as typeof fetch });
    await client.createWebInbox({ name: 'Web', websiteUrl: 'https://taki.vn', widgetColor: '#F97316', welcomeTitle: 'Xin chào' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://cw.test/api/v1/accounts/1/inboxes');
    expect(init!.method).toBe('POST');
    expect(JSON.parse(String(init!.body))).toEqual({ name: 'Web', channel: { type: 'web_widget', website_url: 'https://taki.vn', widget_color: '#F97316', welcome_title: 'Xin chào', welcome_tagline: '' } });
  });
});

describe('Gộp 3: sửa khung chat, gỡ hộp thư, đăng nhập lại Trang', () => {
  const setup = () => {
    const fetchMock = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    return { fetchMock, client: new ChatwootClient({ baseUrl: 'http://cw.test/', accountId: 1, apiToken: 'tok', fetch: fetchMock as typeof fetch }) };
  };
  it('readWorkingHours: ngày mở + khung giờ chung, mặc định khi trống', () => {
    expect(readWorkingHours({ working_hours_enabled: true, out_of_office_message: 'Ngoài giờ', working_hours: [
      { day_of_week: 0, closed_all_day: true }, { day_of_week: 1, closed_all_day: false, open_hour: 8, open_minutes: 30, close_hour: 21, close_minutes: 0 },
      { day_of_week: 2, closed_all_day: false, open_hour: 8, open_minutes: 30, close_hour: 21, close_minutes: 0 },
    ] })).toEqual({ enabled: true, days: [1, 2], open: '08:30', close: '21:00', outOfOfficeMessage: 'Ngoài giờ' });
    expect(readWorkingHours({}).days).toEqual([]);
  });
  it('updateWebInbox: PATCH đủ 7 ngày, giờ Việt Nam, không gửi channel.type', async () => {
    const { fetchMock, client } = setup();
    await client.updateWebInbox(3, { name: 'Web', websiteUrl: 'https://taki.vn', widgetColor: '#F97316', welcomeTitle: 'Chào', welcomeTagline: '', replyTime: 'in_a_few_hours',
      workingHours: { enabled: true, days: [1, 2, 3, 4, 5, 6], open: '08:00', close: '17:30', outOfOfficeMessage: 'Mai em trả lời ạ' } });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://cw.test/api/v1/accounts/1/inboxes/3');
    expect(init!.method).toBe('PATCH');
    const b = JSON.parse(String(init!.body));
    expect(b.timezone).toBe('Asia/Ho_Chi_Minh');
    expect(b.working_hours).toHaveLength(7);
    expect(b.working_hours[0]).toMatchObject({ day_of_week: 0, closed_all_day: true });
    expect(b.working_hours[1]).toMatchObject({ day_of_week: 1, closed_all_day: false, open_hour: 8, open_minutes: 0, close_hour: 17, close_minutes: 30 });
    expect(b.channel).toMatchObject({ reply_time: 'in_a_few_hours', widget_color: '#F97316' });
    expect(b.channel.type).toBeUndefined();
  });
  it('deleteInbox + reauthorizeFacebookPage gọi đúng đường', async () => {
    const { fetchMock, client } = setup();
    await client.deleteInbox(4);
    await client.reauthorizeFacebookPage(4, 'USER');
    expect(fetchMock.mock.calls[0]![1]!.method).toBe('DELETE');
    expect(String(fetchMock.mock.calls[0]![0])).toBe('http://cw.test/api/v1/accounts/1/inboxes/4');
    expect(String(fetchMock.mock.calls[1]![0])).toBe('http://cw.test/api/v1/accounts/1/callbacks/reauthorize_page');
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1]!.body))).toEqual({ omniauth_token: 'USER', inbox_id: 4 });
  });
});
