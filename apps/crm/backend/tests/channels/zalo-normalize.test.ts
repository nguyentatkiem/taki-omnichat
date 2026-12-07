import { describe, expect, it } from 'vitest';
import { mapContentType, resolveOrigin, zaloRowToNormalized } from '../../src/modules/channels/zalo-normalize.js';
import { messageJobId } from '../../src/modules/channels/channel-contract.js';
import {
  crmSentPending, groupSticker, historicalBackfill, inboundImageJson, inboundText, outboundAutomation, unknownType,
} from './__fixtures__/zalo-rows.js';

const CA = 'ca-zalo-1';

describe('zaloRowToNormalized', () => {
  it('tin khách gửi (text, 1-1)', () => {
    const m = zaloRowToNormalized(inboundText, CA);
    expect(m).toMatchObject({
      id: inboundText.id,
      orgId: 'org-demo',
      channelType: 'zalo_personal',
      channelAccountId: CA,
      externalThreadId: inboundText.externalThreadId,
      externalMessageId: inboundText.zaloMsgId,
      direction: 'inbound',
      origin: 'contact',
      threadType: 'direct',
      contentType: 'text',
      text: 'Giá khoá học bao nhiêu ạ?',
      attachments: [],
      sentAt: '2026-12-07T02:16:00.000Z',
      historical: false,
      crm: { conversationId: inboundText.conversationId, messageId: inboundText.id, contactId: 'contact-demo-1' },
    });
    expect(m.sender).toEqual({ externalId: inboundText.senderUid, displayName: 'Chị Lan' });
  });

  it('tin tự động hoá gửi ra, có trích dẫn', () => {
    const m = zaloRowToNormalized(outboundAutomation, CA);
    expect(m.direction).toBe('outbound');
    expect(m.origin).toBe('automation');
    expect(m.replyToExternalId).toBe('7398100000000000001');
  });

  it('tin CRM vừa gửi chưa có id Zalo → khoá crm-<id>', () => {
    const m = zaloRowToNormalized(crmSentPending, CA);
    expect(m.externalMessageId).toBe(`crm-${crmSentPending.id}`);
    expect(m.origin).toBe('human');
  });

  it('ảnh: lấy URL từ nội dung JSON, không đặt text', () => {
    const m = zaloRowToNormalized(inboundImageJson, CA);
    expect(m.contentType).toBe('image');
    expect(m.text).toBeUndefined();
    expect(m.attachments).toEqual([{ kind: 'image', url: 'https://example.invalid/anh-demo.jpg' }]);
  });

  it('sticker trong nhóm', () => {
    const m = zaloRowToNormalized(groupSticker, CA);
    expect(m.threadType).toBe('group');
    expect(m.attachments[0]?.url).toBe('https://example.invalid/sticker-demo.png');
    expect(m.crm?.contactId).toBeUndefined();
  });

  it('tin đồng bộ lịch sử → historical', () => {
    expect(zaloRowToNormalized(historicalBackfill, CA).historical).toBe(true);
  });

  it('loại lạ → system, giữ loại gốc trong raw', () => {
    const m = zaloRowToNormalized(unknownType, CA);
    expect(m.contentType).toBe('system');
    expect(m.raw).toMatchObject({ zaloContentType: 'contact_card' });
  });

  it('hội thoại thiếu thread id → khoá dự phòng theo id hội thoại', () => {
    const m = zaloRowToNormalized({ ...inboundText, externalThreadId: null }, CA);
    expect(m.externalThreadId).toBe(`conv-${inboundText.conversationId}`);
  });
});

describe('resolveOrigin', () => {
  it('khách luôn là contact, kể cả có cột origin', () => {
    expect(resolveOrigin({ senderType: 'contact', sentVia: 'user', origin: 'ai' })).toBe('contact');
  });
  it('cột origin (do route gửi nội bộ ghi) được ưu tiên cho tin gửi ra', () => {
    expect(resolveOrigin({ senderType: 'self', sentVia: 'user', origin: 'ai' })).toBe('ai');
    expect(resolveOrigin({ senderType: 'self', sentVia: 'user', origin: 'rác' })).toBe('human');
  });
});

describe('mapContentType / messageJobId', () => {
  it('voice → audio, gif → image, link → text', () => {
    expect(mapContentType('voice')).toBe('audio');
    expect(mapContentType('gif')).toBe('image');
    expect(mapContentType('link')).toBe('text');
  });
  it('jobId ổn định, không chứa ":"', () => {
    const m = zaloRowToNormalized(inboundText, CA);
    expect(messageJobId(m)).toBe(messageJobId({ ...m }));
    expect(messageJobId(m)).not.toContain(':');
  });
});
