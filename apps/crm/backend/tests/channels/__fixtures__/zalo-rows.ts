/**
 * Dòng mẫu (join messages + conversations) cho relay Zalo — ĐÃ ẨN DANH: tên, uid, id, nội dung đều giả.
 * Dùng chung cho test của ZL CRM và test hợp đồng ở opc/packages/channel-sdk.
 */
import type { ZaloMessageRow } from '../../../src/modules/channels/zalo-normalize.js';

const conv = {
  conversationId: '0b6f8a6e-1d2c-4c3b-9a1e-000000000001',
  orgId: 'org-demo',
  threadType: 'user',
  externalThreadId: '1000000000000000001',
  contactId: 'contact-demo-1',
};

export const inboundText: ZaloMessageRow = {
  ...conv,
  id: '6f1c0a52-0b1f-4f3e-9d43-000000000001',
  zaloMsgId: '7398100000000000001',
  senderType: 'contact',
  senderUid: '1000000000000000001',
  senderName: 'Chị Lan',
  content: 'Giá khoá học bao nhiêu ạ?',
  contentType: 'text',
  attachments: [],
  quote: null,
  sentAt: new Date('2026-12-07T02:16:00.000Z'),
  createdAt: new Date('2026-12-07T02:16:00.420Z'),
  sentVia: 'user',
  isDeleted: false,
  origin: null,
};

export const outboundAutomation: ZaloMessageRow = {
  ...conv,
  id: '6f1c0a52-0b1f-4f3e-9d43-000000000002',
  zaloMsgId: '7398100000000000002',
  senderType: 'self',
  senderUid: '2000000000000000001',
  senderName: null,
  content: 'Dạ em gửi chị bảng học phí ạ',
  contentType: 'text',
  attachments: [],
  quote: { globalMsgId: '7398100000000000001', msg: 'Giá khoá học bao nhiêu ạ?' },
  sentAt: new Date('2026-12-07T02:17:00.000Z'),
  createdAt: new Date('2026-12-07T02:17:01.000Z'),
  sentVia: 'automation',
  isDeleted: false,
  origin: null,
};

export const crmSentPending: ZaloMessageRow = {
  ...outboundAutomation,
  id: '6f1c0a52-0b1f-4f3e-9d43-000000000003',
  zaloMsgId: null,
  quote: null,
  sentVia: 'user',
  content: 'Chị chờ em xíu nhé',
};

export const inboundImageJson: ZaloMessageRow = {
  ...inboundText,
  id: '6f1c0a52-0b1f-4f3e-9d43-000000000004',
  zaloMsgId: '7398100000000000004',
  content: JSON.stringify({ href: 'https://example.invalid/anh-demo.jpg', thumb: 'https://example.invalid/anh-demo-thumb.jpg' }),
  contentType: 'image',
};

export const groupSticker: ZaloMessageRow = {
  ...inboundText,
  id: '6f1c0a52-0b1f-4f3e-9d43-000000000005',
  zaloMsgId: '7398100000000000005',
  threadType: 'group',
  externalThreadId: '3000000000000000001',
  contactId: null,
  content: 'https://example.invalid/sticker-demo.png',
  contentType: 'sticker',
};

export const historicalBackfill: ZaloMessageRow = {
  ...inboundText,
  id: '6f1c0a52-0b1f-4f3e-9d43-000000000006',
  zaloMsgId: '7398100000000000006',
  sentAt: new Date('2026-11-01T08:00:00.000Z'),
  createdAt: new Date('2026-12-07T02:00:00.000Z'),
};

export const unknownType: ZaloMessageRow = {
  ...inboundText,
  id: '6f1c0a52-0b1f-4f3e-9d43-000000000007',
  zaloMsgId: '7398100000000000007',
  content: '{"title":"Danh thiếp"}',
  contentType: 'contact_card',
};

export const allRows = [inboundText, outboundAutomation, crmSentPending, inboundImageJson, groupSticker, historicalBackfill, unknownType];
