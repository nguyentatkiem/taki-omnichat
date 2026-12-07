/**
 * channel-ingest.test.ts — GĐ2: lưu tin kênh ngoài Zalo vào ZL CRM.
 * DB giả trong bộ nhớ (chỉ các lệnh Prisma mà ingest dùng), có giả lập lỗi trùng khoá P2002.
 */
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
vi.mock('../../src/shared/utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { ingestMessage, updateMessageStatus, validateIngest, validateStatus, crmContent, crmContentType, IngestError } =
  await import('../../src/modules/channels/channel-ingest.js');
type IngestInput = import('../../src/modules/channels/channel-ingest.js').IngestInput;

type Row = Record<string, any>;
const p2002 = () => new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
let seq = 0;
const uid = (p: string) => `${p}-${++seq}`;

function fakeDb(orgCount = 1) {
  const t = {
    org: Array.from({ length: orgCount }, (_, i) => ({ id: `org-${i + 1}` })) as Row[],
    acc: [] as Row[], conv: [] as Row[], msg: [] as Row[], contact: [] as Row[], ident: [] as Row[], sugg: [] as Row[],
  };
  const match = (r: Row, w: Row): boolean => Object.entries(w).every(([k, v]) => {
    if (k === 'conversation') {
      const c = t.conv.find((x) => x.id === r.conversationId);
      if (!c) return false;
      if (v.channelAccountId) return c.channelAccountId === v.channelAccountId;
      if (v.channelAccount) return t.acc.some((a) => a.id === c.channelAccountId && a.externalAccountId === v.channelAccount.externalAccountId);
      return true;
    }
    if (k === 'OR') return (v as Row[]).some((o) => match(r, o));
    if (v && typeof v === 'object' && 'not' in v) return r[k] !== v.not;
    if (v && typeof v === 'object' && 'equals' in v) return String(r[k] ?? '').toLowerCase() === String(v.equals).toLowerCase();
    return (r[k] ?? null) === v;
  });
  const db: any = {
    _t: t,
    organization: { findMany: async () => t.org },
    channelAccount: {
      findFirst: async ({ where }: Row) => t.acc.find((r) => match(r, where)) ?? null,
      create: async ({ data }: Row) => { const r = { id: uid('ca'), ...data }; t.acc.push(r); return r; },
    },
    contactIdentity: {
      findUnique: async ({ where }: Row) => t.ident.find((r) => match(r, where.orgId_channelType_externalId)) ?? null,
      create: async ({ data }: Row) => {
        if (t.ident.some((r) => r.orgId === data.orgId && r.channelType === data.channelType && r.externalId === data.externalId)) throw p2002();
        const r = { id: uid('ci'), ...data }; t.ident.push(r); return r;
      },
    },
    contact: {
      create: async ({ data }: Row) => {
        const r = { id: uid('ct'), mergedInto: null, phoneNormalized: data.phone ? String(data.phone).replace(/\D/g, '').replace(/^0/, '84') : null, ...data };
        t.contact.push(r); return r;
      },
      findMany: async ({ where }: Row) => t.contact.filter((r) => r.orgId === where.orgId && r.id !== where.id.not && match(r, { OR: where.OR })),
    },
    contactMergeSuggestion: {
      upsert: async ({ where, create }: Row) => {
        const k = where.contactId_candidateId;
        if (!t.sugg.some((r) => r.contactId === k.contactId && r.candidateId === k.candidateId)) t.sugg.push({ id: uid('ms'), ...create });
      },
    },
    conversation: {
      findUnique: async ({ where }: Row) => {
        const k = where.channelAccountId_externalThreadId;
        return t.conv.find((r) => r.channelAccountId === k.channelAccountId && r.externalThreadId === k.externalThreadId) ?? null;
      },
      create: async ({ data }: Row) => {
        if (t.conv.some((r) => r.channelAccountId === data.channelAccountId && r.externalThreadId === data.externalThreadId)) throw p2002();
        const r = { id: uid('cv'), zaloAccountId: null, unreadCount: 0, lastMessageAt: null, ...data }; t.conv.push(r); return r;
      },
      update: async ({ where, data }: Row) => {
        const r = t.conv.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === 'object' && 'increment' in (v as Row) ? r[k] + (v as Row).increment : v;
        return r;
      },
    },
    message: {
      findFirst: async ({ where }: Row) => {
        const r = t.msg.find((x) => match(x, where));
        if (!r) return null;
        return { ...r, conversation: { orgId: t.conv.find((c) => c.id === r.conversationId)?.orgId } };
      },
      create: async ({ data }: Row) => {
        if (data.externalId && t.msg.some((r) => r.conversationId === data.conversationId && r.externalId === data.externalId)) throw p2002();
        const r = { id: uid('m'), sendStatus: null, ...data }; t.msg.push(r); return r;
      },
      update: async ({ where, data }: Row) => { const r = t.msg.find((x) => x.id === where.id)!; Object.assign(r, data); return r; },
    },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  };
  return db;
}

function msg(over: Partial<IngestInput> = {}): IngestInput {
  return {
    externalAccountId: 'chatwoot:1:inbox:3',
    channelType: 'webchat',
    externalThreadId: '3:42',
    externalMessageId: '1001',
    direction: 'inbound',
    origin: 'contact',
    sender: { externalId: 'widget-uuid-abcd', displayName: 'Khách Thử', phone: '0901234567' },
    threadType: 'direct',
    contentType: 'text',
    text: 'Chào shop, khoá học AI còn chỗ không?',
    attachments: [],
    sentAt: '2026-12-07T05:00:00.000Z',
    historical: false,
    senderVerified: false,
    raw: { inbox: { name: 'Website TAKI' } },
    ...over,
  };
}

beforeEach(() => { seq = 0; });

describe('kiểm dữ liệu vào', () => {
  it('tin hợp lệ qua; Zalo và dữ liệu hỏng bị từ chối', () => {
    expect(validateIngest(msg()).ok).toBe(true);
    expect(validateIngest({ ...msg(), channelType: 'zalo_personal' })).toMatchObject({ ok: false });
    expect(validateIngest({ ...msg(), sentAt: 'hôm qua' })).toMatchObject({ ok: false });
    expect(validateIngest({ ...msg(), sender: {} })).toMatchObject({ ok: false });
    expect(validateIngest({ ...msg(), attachments: [{ kind: 'image' }] })).toMatchObject({ ok: false });
    expect(validateIngest(null)).toMatchObject({ ok: false });
  });
  it('trạng thái chỉ nhận sent/delivered/read/failed', () => {
    expect(validateStatus({ externalAccountId: 'a', externalMessageId: '1', status: 'read' }).ok).toBe(true);
    expect(validateStatus({ externalAccountId: 'a', externalMessageId: '1', status: 'sending' }).ok).toBe(false);
  });
  it('ảnh lưu JSON {href,title} như tin Zalo để màn chat hiện được; audio → voice', () => {
    expect(JSON.parse(crmContent({ contentType: 'image', text: 'ảnh nè', attachments: [{ kind: 'image', url: 'http://x/a.jpg', mime: 'image/jpeg' }] })!))
      .toEqual({ href: 'http://x/a.jpg', title: 'ảnh nè', mime: 'image/jpeg' });
    expect(crmContent({ contentType: 'text', text: 'chào', attachments: [] })).toBe('chào');
    expect(crmContentType('audio')).toBe('voice');
    expect(crmContentType('location')).toBe('text');
  });
});

describe('ingestMessage', () => {
  it('tin khách đầu tiên: tự tạo tài khoản kênh, khách, danh tính, hội thoại (zaloAccountId rỗng), tin; báo socket', async () => {
    const db = fakeDb();
    const emit = vi.fn();
    const r = await ingestMessage(msg(), { db, emit });
    expect(r.status).toBe('created');
    const t = db._t;
    expect(t.acc).toHaveLength(1);
    expect(t.acc[0]).toMatchObject({ orgId: 'org-1', type: 'webchat', displayName: 'Website TAKI', autonomyLevel: 0 });
    expect(t.contact[0]).toMatchObject({ fullName: 'Khách Thử', source: 'webchat', phone: '0901234567' });
    expect(t.ident[0]).toMatchObject({ channelType: 'webchat', externalId: 'widget-uuid-abcd', verified: false });
    expect(t.conv[0]).toMatchObject({ zaloAccountId: null, channelType: 'webchat', threadType: 'user', contactId: t.contact[0].id, unreadCount: 1, isReplied: false });
    expect(t.msg[0]).toMatchObject({ senderType: 'contact', externalId: '1001', origin: 'contact', sentVia: 'user', contentType: 'text' });
    expect(emit).toHaveBeenCalledWith('org-1', 'chat:message', expect.objectContaining({ conversationId: t.conv[0].id, channelType: 'webchat' }));
  });

  it('Gateway gửi lại cùng tin → duplicate, không tạo thêm, không tăng chưa đọc', async () => {
    const db = fakeDb();
    await ingestMessage(msg(), { db });
    const r = await ingestMessage(msg(), { db });
    expect(r.status).toBe('duplicate');
    expect(db._t.msg).toHaveLength(1);
    expect(db._t.conv[0].unreadCount).toBe(1);
  });

  it('tin thứ hai cùng khách: dùng lại khách + hội thoại', async () => {
    const db = fakeDb();
    await ingestMessage(msg(), { db });
    await ingestMessage(msg({ externalMessageId: '1002', sentAt: '2026-12-07T05:01:00.000Z' }), { db });
    expect(db._t.contact).toHaveLength(1);
    expect(db._t.conv).toHaveLength(1);
    expect(db._t.conv[0].unreadCount).toBe(2);
  });

  it('tin OmniChat gửi ra quay về (outboundKey) → chỉ ghi id ngoài, không nhân đôi', async () => {
    const db = fakeDb();
    await ingestMessage(msg(), { db });
    const conv = db._t.conv[0];
    db._t.msg.push({ id: 'crm-msg-1', conversationId: conv.id, externalId: null, sendStatus: 'sending', senderType: 'self' });
    const r = await ingestMessage(msg({ direction: 'outbound', origin: 'human', externalMessageId: '1003', outboundKey: 'crm-msg-1', sender: { externalId: '' } }), { db });
    expect(r).toMatchObject({ status: 'matched_outbound', messageId: 'crm-msg-1' });
    expect(db._t.msg).toHaveLength(2);
    expect(db._t.msg[1]).toMatchObject({ externalId: '1003', sendStatus: 'sent' });
  });

  it('nhân viên gõ thẳng trong Chatwoot (không outboundKey) → nhập như tin gửi ra, hội thoại thành đã trả lời', async () => {
    const db = fakeDb();
    await ingestMessage(msg(), { db });
    const r = await ingestMessage(msg({ direction: 'outbound', origin: 'human', externalMessageId: '1004', sender: { externalId: '', displayName: 'Nhân viên' } }), { db });
    expect(r.status).toBe('created');
    expect(db._t.msg[1]).toMatchObject({ senderType: 'self', sendStatus: 'sent' });
    expect(db._t.conv[0].isReplied).toBe(true);
  });

  it('trùng SĐT với hồ sơ Zalo có sẵn → gợi ý gộp, KHÔNG tự gộp', async () => {
    const db = fakeDb();
    db._t.contact.push({ id: 'ct-zalo', orgId: 'org-1', phone: '84901234567', phoneNormalized: '84901234567', mergedInto: null });
    await ingestMessage(msg(), { db });
    expect(db._t.contact).toHaveLength(2);
    expect(db._t.sugg).toEqual([expect.objectContaining({ candidateId: 'ct-zalo', reason: 'phone' })]);
    expect(db._t.conv[0].contactId).not.toBe('ct-zalo');
  });

  it('tin cũ (historical) không tăng chưa đọc', async () => {
    const db = fakeDb();
    await ingestMessage(msg({ historical: true }), { db });
    expect(db._t.conv[0]).toMatchObject({ unreadCount: 0, isReplied: true });
  });

  it('nhiều tổ chức mà chưa có tài khoản kênh → 404 (Gateway thử lại), không tạo gì', async () => {
    const db = fakeDb(2);
    await expect(ingestMessage(msg(), { db })).rejects.toBeInstanceOf(IngestError);
    expect(db._t.acc).toHaveLength(0);
  });

  it('tài khoản kênh đã lưu trữ → ignored', async () => {
    const db = fakeDb();
    db._t.acc.push({ id: 'ca-x', orgId: 'org-1', type: 'webchat', externalAccountId: 'chatwoot:1:inbox:3', status: 'archived' });
    expect((await ingestMessage(msg(), { db })).status).toBe('ignored');
    expect(db._t.msg).toHaveLength(0);
  });
});

describe('updateMessageStatus', () => {
  async function seeded() {
    const db = fakeDb();
    await ingestMessage(msg(), { db });
    await ingestMessage(msg({ direction: 'outbound', origin: 'human', externalMessageId: '2002', sender: { externalId: '' } }), { db });
    return db;
  }
  const base = { externalAccountId: 'chatwoot:1:inbox:3', externalMessageId: '2002' };

  it('failed → ghi trạng thái + lý do, báo socket', async () => {
    const db = await seeded();
    const emit = vi.fn();
    expect((await updateMessageStatus({ ...base, status: 'failed', error: '(#10) outside window' }, { db, emit })).status).toBe('updated');
    expect(db._t.msg[1]).toMatchObject({ sendStatus: 'failed', sendError: '(#10) outside window' });
    expect(emit).toHaveBeenCalledWith('org-1', 'chat:message-status', expect.objectContaining({ sendStatus: 'failed' }));
  });

  it('chỉ tiến: read rồi thì delivered không kéo lùi', async () => {
    const db = await seeded();
    await updateMessageStatus({ ...base, status: 'read' }, { db });
    expect((await updateMessageStatus({ ...base, status: 'delivered' }, { db })).status).toBe('unchanged');
    expect(db._t.msg[1].sendStatus).toBe('read');
  });

  it('chưa thấy tin → 404 để Gateway thử lại', async () => {
    const db = await seeded();
    await expect(updateMessageStatus({ ...base, externalMessageId: 'khong-co', status: 'read' }, { db })).rejects.toMatchObject({ status: 404 });
  });
});
