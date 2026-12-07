import { describe, expect, it } from 'vitest';
import { isActionableInbound, messageJobId, parseNormalizedMessage, sendRequestSchema, type NormalizedMessage } from './index.ts';

const base: NormalizedMessage = {
  id: '6f1c0a52-0b1f-4f3e-9d43-1d2b3c4d5e6f',
  orgId: 'org-1',
  channelType: 'zalo_personal',
  channelAccountId: 'ca-1',
  externalThreadId: '1234567890',
  externalMessageId: '7398123456789',
  direction: 'inbound',
  origin: 'contact',
  sender: { externalId: '1234567890', displayName: 'Khách A' },
  threadType: 'direct',
  contentType: 'text',
  text: 'Giá khoá học bao nhiêu ạ?',
  attachments: [],
  sentAt: '2026-12-07T02:16:00.000Z',
  historical: false,
  raw: {},
};

describe('normalizedMessageSchema', () => {
  it('nhận tin hợp lệ', () => {
    expect(parseNormalizedMessage(base)).toEqual({ ok: true, value: base });
  });

  it('từ chối kênh lạ, thiếu khoá chống trùng, thời gian sai', () => {
    expect(parseNormalizedMessage({ ...base, channelType: 'sms' }).ok).toBe(false);
    expect(parseNormalizedMessage({ ...base, externalMessageId: '' }).ok).toBe(false);
    expect(parseNormalizedMessage({ ...base, sentAt: 'hôm qua' }).ok).toBe(false);
  });

  it('chấp nhận giờ có múi giờ', () => {
    expect(parseNormalizedMessage({ ...base, sentAt: '2026-12-07T09:16:00+07:00' }).ok).toBe(true);
  });
});

describe('messageJobId', () => {
  it('ổn định, không có dấu ":" và khác nhau giữa các tài khoản kênh', () => {
    const a = messageJobId(base);
    expect(a).toBe(messageJobId({ ...base }));
    expect(a).not.toContain(':');
    expect(messageJobId({ ...base, channelAccountId: 'ca-2' })).not.toBe(a);
  });
});

describe('isActionableInbound', () => {
  it('chỉ tin khách gửi, không phải lịch sử', () => {
    expect(isActionableInbound(base)).toBe(true);
    expect(isActionableInbound({ ...base, historical: true })).toBe(false);
    expect(isActionableInbound({ ...base, direction: 'outbound', origin: 'human' })).toBe(false);
  });
});

describe('sendRequestSchema', () => {
  it('bắt buộc idempotencyKey và có nội dung', () => {
    const ok = { channelAccountId: 'ca-1', externalThreadId: 't', text: 'Chào anh', idempotencyKey: 'k-12345678', origin: 'human' };
    expect(sendRequestSchema.safeParse(ok).success).toBe(true);
    expect(sendRequestSchema.safeParse({ ...ok, idempotencyKey: undefined }).success).toBe(false);
    expect(sendRequestSchema.safeParse({ ...ok, text: '' }).success).toBe(false);
  });
});
