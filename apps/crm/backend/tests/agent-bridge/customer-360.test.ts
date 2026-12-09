/**
 * customer-360.test.ts — lô 2c (ảnh B1, cột Khách 360): nhiệt độ lead, dòng thời gian, phạm vi xem, che SĐT.
 * DB giả trong bộ nhớ.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));

const { temperatureOf, buildTimeline, customer360, channelLabel, recentDocIds } = await import('../../src/modules/agent-bridge/customer-360.js');

describe('temperatureOf', () => {
  it('ưu tiên nhãn trong metadata', () => {
    expect(temperatureOf({ temperature: 'cold' }, 95)).toBe('cold');
    expect(temperatureOf({ temperature: 'hot' }, 10)).toBe('hot');
  });
  it('không có nhãn → suy từ điểm', () => {
    expect(temperatureOf({}, 82)).toBe('hot');
    expect(temperatureOf(null, 50)).toBe('warm');
    expect(temperatureOf({ temperature: 'rác' }, 49)).toBe('cold');
  });
});

describe('buildTimeline', () => {
  it('bỏ mốc thiếu ngày, bỏ trùng, xếp cũ → mới, giữ 8 mốc cuối', () => {
    const base = Date.UTC(2026, 11, 8, 1, 0);
    const items = Array.from({ length: 10 }, (_, i) => ({ at: new Date(base + i * 60_000), kind: 'appointment' as const, text: `Hẹn ${i}` }));
    items.push({ at: new Date(base + 3 * 60_000), kind: 'appointment', text: 'Hẹn 3' }); // trùng
    const t = buildTimeline([...items, { at: null, kind: 'friend', text: 'Kết bạn Zalo' }]);
    expect(t).toHaveLength(8);
    expect(t[0].text).toBe('Hẹn 2');
    expect(t[7].text).toBe('Hẹn 9');
  });
});

describe('channelLabel', () => {
  it('tên tiếng Việt cho kênh', () => {
    expect(channelLabel('tiktok_shop')).toBe('TikTok Shop');
    expect(channelLabel('webchat')).toBe('Chat website');
    expect(channelLabel(null)).toBe('Kênh khác');
  });
});

describe('customer360', () => {
  const owner = { id: 'u1', orgId: 'o1', role: 'owner' } as any;
  const member = { id: 'u2', orgId: 'o1', role: 'member' } as any;
  let convWhere: any;

  beforeEach(() => {
    convWhere = null;
    db.zaloAccountAccess = { findMany: async () => [] };
    db.channelAccountAccess = { findMany: async () => [] };
    db.conversation = {
      findFirst: async (q: any) => { convWhere = q.where; return { id: 'c1', orgId: 'o1', contactId: 'k1', threadType: 'user', channelType: 'messenger', zaloAccountId: null }; },
      findMany: async () => [{ id: 'c1', channelType: 'messenger', zaloAccountId: null }, { id: 'c2', channelType: null, zaloAccountId: 'z1' }],
    };
    db.contact = {
      findFirst: async () => ({
        id: 'k1', fullName: 'Lan Nguyễn', crmName: 'Chị Lan', avatarUrl: null, phone: '0900000218', leadScore: 82,
        source: 'Quảng cáo Facebook', metadata: { industry: 'Mỹ phẩm online', scale: '5 nhân viên' },
        firstContactDate: new Date('2026-12-08T01:50:00Z'), parentContactId: null, assignedUserId: 'u1',
      }),
      findMany: async () => [],
    };
    db.contactIdentity = { findMany: async () => [
      { channelType: 'messenger', displayName: 'Lan Nguyễn', verified: true },
      { channelType: 'zalo_personal', displayName: 'Lan Mỹ Phẩm', verified: true },
      { channelType: 'phone', displayName: '0900000218', verified: true },
    ] };
    db.friend = { findMany: async () => [{ becameFriendAt: new Date('2026-12-07T03:00:00Z') }] };
    db.appointment = { findMany: async () => [] };
    db.agentRun = { findMany: async () => [{ sources: [{ docId: 'd2', title: 'x' }] }, { sources: [{ docId: 'd1' }, { docId: 'd2' }, { docId: 'd-old' }] }] };
    db.knowledgeDoc = { findMany: async (q: any) => [{ id: 'd1', title: 'Bảng học phí 2026', kind: 'price_list' }, { id: 'd2', title: 'Lịch khai giảng Q1', kind: 'document' }].filter((d) => q.where.id.in.includes(d.id)) };
    db.user = { findFirst: async () => ({ id: 'u1', fullName: 'Mai Anh' }) };
    db.message = { findFirst: async (q: any) => (q.where.conversationId === 'c1' ? { sentAt: new Date('2026-12-08T02:12:00Z') } : { sentAt: new Date('2026-12-07T02:00:00Z') }) };
  });

  it('trả hồ sơ gọn: kênh đã gộp (không lộ SĐT thật), thông tin, người phụ trách, dòng thời gian', async () => {
    const r = await customer360('c1', owner);
    expect(r.contact).toMatchObject({
      name: 'Chị Lan', leadScore: 82, temperature: 'hot', phoneMasked: '0900•••218',
      source: 'Quảng cáo Facebook', industry: 'Mỹ phẩm online', scale: '5 nhân viên', assignee: { name: 'Mai Anh' },
    });
    expect(r.channels.map((c: any) => c.label)).toEqual(['Messenger', 'Zalo']);
    expect(JSON.stringify(r)).not.toContain('0900000218');
    expect(r.timeline.map((t: any) => t.text)).toEqual(['Nhắn Zalo', 'Kết bạn Zalo', 'Đến từ Quảng cáo Facebook', 'Nhắn Messenger']);
  });

  it('chính sách liên quan: tài liệu AI đã trích, lượt mới trước, bỏ tài liệu đã lưu trữ / không còn', async () => {
    const r = await customer360('c1', owner);
    expect(r.docs.map((d: any) => d.title)).toEqual(['Lịch khai giảng Q1', 'Bảng học phí 2026']);
    expect(recentDocIds([{ sources: null }, { sources: [{ docId: 'a' }, { title: 'thiếu id' }, { docId: 'b' }, { docId: 'c' }, { docId: 'd' }] }])).toEqual(['a', 'b', 'c']);
  });

  it('nhân viên (member): truy vấn hội thoại kèm phạm vi nick / kênh được cấp', async () => {
    await customer360('c1', member);
    expect(JSON.stringify(convWhere)).toContain('zaloAccountId');
  });

  it('không thấy hội thoại → 404', async () => {
    db.conversation.findFirst = async () => null;
    await expect(customer360('c1', owner)).rejects.toMatchObject({ status: 404 });
  });

  it('hội thoại nhóm → không có hồ sơ khách', async () => {
    db.conversation.findFirst = async () => ({ id: 'c1', orgId: 'o1', contactId: null, threadType: 'group', channelType: null, zaloAccountId: 'z1' });
    const r = await customer360('c1', owner);
    expect(r.contact).toBeNull();
  });
});
