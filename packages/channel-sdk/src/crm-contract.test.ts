/**
 * Test hợp đồng: ZL CRM giữ bản sao kiểu NormalizedMessage (apps/crm/.../channels/channel-contract.ts).
 * Ở đây chạy dữ liệu mẫu qua hàm chuẩn hoá THẬT của ZL CRM rồi kiểm bằng schema gốc → hai bên lệch là đỏ.
 */
import { describe, expect, it } from 'vitest';
import { zaloRowToNormalized } from '../../../apps/crm/backend/src/modules/channels/zalo-normalize.ts';
import { CHANNEL_INBOUND_QUEUE, messageJobId as crmJobId } from '../../../apps/crm/backend/src/modules/channels/channel-contract.ts';
import { allRows } from '../../../apps/crm/backend/tests/channels/__fixtures__/zalo-rows.ts';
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
