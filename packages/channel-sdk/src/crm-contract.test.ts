/**
 * Test hợp đồng: ZL CRM giữ bản sao kiểu NormalizedMessage (apps/crm/.../channels/channel-contract.ts).
 * Ở đây chạy dữ liệu mẫu qua hàm chuẩn hoá THẬT của ZL CRM rồi kiểm bằng schema gốc → hai bên lệch là đỏ.
 */
import { describe, expect, it } from 'vitest';
import { zaloRowToNormalized } from '../../../apps/crm/backend/src/modules/channels/zalo-normalize.ts';
import { CHANNEL_INBOUND_QUEUE, messageJobId as crmJobId } from '../../../apps/crm/backend/src/modules/channels/channel-contract.ts';
import { allRows } from '../../../apps/crm/backend/tests/channels/__fixtures__/zalo-rows.ts';
import { omniRowToNormalized, type OmniRow } from '../../../apps/crm/backend/src/modules/channels/omni-normalize.ts';
import { QUEUES, messageJobId, parseNormalizedMessage } from './index.ts';

describe('hợp đồng ZL CRM relay ↔ channel-sdk', () => {
  it.each(allRows.map((r) => [r.id, r] as const))('tin mẫu %s hợp lệ theo schema gốc', (_id, row) => {
    const m = zaloRowToNormalized(row, 'ca-1');
    const r = parseNormalizedMessage(m);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.id).toBe(row.id);
  });

  it('cùng tên hàng đợi và cùng cách tính jobId', () => {
    expect(CHANNEL_INBOUND_QUEUE).toBe(QUEUES.inbound);
    for (const row of allRows) {
      const m = zaloRowToNormalized(row, 'ca-1');
      expect(crmJobId(m)).toBe(messageJobId(m));
    }
  });
});

describe('hợp đồng omni-relay (GĐ2, kênh ngoài Zalo) ↔ channel-sdk', () => {
  const base: OmniRow = {
    id: 'msg-web-1', conversationId: 'conv-web', externalId: '1001', senderType: 'contact', senderUid: 'widget-uuid', senderName: 'Khách Thử',
    content: 'Chào shop', contentType: 'text', attachments: [], sentAt: new Date('2026-12-07T05:00:00.000Z'), createdAt: new Date('2026-12-07T05:00:01.000Z'),
    origin: 'contact', sentVia: 'user', raw: { id: 1001 }, orgId: 'org-1', threadType: 'user', externalThreadId: '3:42', contactId: 'ct-1',
    channelAccountId: 'ca-web', channelType: 'webchat',
  };
  const rows: OmniRow[] = [
    base,
    { ...base, id: 'msg-web-2', externalId: null, senderType: 'self', senderUid: null, origin: 'human', content: 'Dạ còn ạ' },
    { ...base, id: 'msg-ms-1', channelType: 'messenger', contentType: 'image', content: JSON.stringify({ href: 'http://x/a.jpg', title: '' }), attachments: [{ kind: 'image', url: 'http://x/a.jpg', mime: 'image/jpeg' }] },
  ];
  it.each(rows.map((r) => [r.id, r] as const))('dòng %s hợp lệ theo schema gốc', (_id, row) => {
    const m = omniRowToNormalized(row);
    const r = parseNormalizedMessage(m);
    if (!r.ok) throw new Error(r.error);
  });
  it('tin CRM gửi ra chưa có id ngoài → crm-<id>; ảnh không lấy JSON làm văn bản', () => {
    expect(omniRowToNormalized(rows[1]!)!.externalMessageId).toBe('crm-msg-web-2');
    expect(omniRowToNormalized(rows[2]!)!.text).toBeUndefined();
    expect(omniRowToNormalized({ ...base, channelAccountId: null })).toBeNull();
  });
});
