import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: {} }));
vi.mock('../../src/modules/activity/activity-logger.js', () => ({ logActivity: vi.fn() }));
const { cleanMemoryFacts, factKeyOf, forgetContactMemory, listContactMemory, loadMemoryForAi, MEMORY_LIMITS, rememberFacts } =
  await import('../../src/modules/agent-bridge/contact-memory.js');
const { validateRunInput } = await import('../../src/modules/agent-bridge/agent-bridge-validate.js');

function fakeDb(o: { memoryOn?: boolean | null; group?: boolean } = {}) {
  const mem: any[] = [];
  let seq = 0;
  const contacts = [{ id: 'root', orgId: 'o1', parentContactId: null }, { id: 'child', orgId: 'o1', parentContactId: 'root' }];
  return {
    mem,
    agentSettings: { findUnique: async () => (o.memoryOn === null ? null : { customerMemory: o.memoryOn ?? true }) },
    conversation: { findFirst: async () => ({ contactId: 'child', channelType: 'messenger', threadType: o.group ? 'group' : 'user' }) },
    contact: {
      findFirst: async ({ where }: any) => contacts.find((c) => c.id === where.id && c.orgId === where.orgId) ?? null,
      findMany: async ({ where }: any) => contacts.filter((c) => c.parentContactId === where.parentContactId),
    },
    contactMemory: {
      upsert: async ({ where, create, update }: any) => {
        const k = where.contactId_factKey;
        const cur = mem.find((m) => m.contactId === k.contactId && m.factKey === k.factKey);
        if (cur) { cur.lastSeenAt = update.lastSeenAt; cur.timesSeen += 1; return cur; }
        const row = { id: `m${++seq}`, timesSeen: 1, ...create };
        mem.push(row);
        return row;
      },
      findMany: async ({ where, skip = 0, take }: any) => {
        const ids: string[] = where.contactId?.in ?? [where.contactId];
        const rows = mem.filter((m) => m.orgId === where.orgId && ids.includes(m.contactId))
          .sort((a, b) => b.lastSeenAt - a.lastSeenAt || b.createdAt - a.createdAt);
        return rows.slice(skip, take ? skip + take : undefined);
      },
      deleteMany: async ({ where }: any) => {
        const before = mem.length;
        for (let i = mem.length - 1; i >= 0; i--) {
          const m = mem[i];
          const hit = where.id?.in ? where.id.in.includes(m.id)
            : m.orgId === where.orgId && where.contactId.in.includes(m.contactId) && (!where.id || where.id === m.id);
          if (hit) mem.splice(i, 1);
        }
        return { count: before - mem.length };
      },
    },
  };
}
const t = (min: number) => new Date(Date.UTC(2026, 11, 9, 3, min));

describe('cleanMemoryFacts', () => {
  it('bỏ trùng (kể cả khác dấu / hoa thường), bỏ SĐT, email, chỗ đã che, quá ngắn', () => {
    expect(cleanMemoryFacts(['Bán mỹ phẩm online', 'ban my pham ONLINE', 'Gọi 0912 345 678', 'a@b.vn', '[SĐT] buổi tối', 'abc', 'Ở Hà Đông'])
      .map((x) => x.fact)).toEqual(['Bán mỹ phẩm online', 'Ở Hà Đông']);
    expect(factKeyOf('Bán Mỹ Phẩm')).toBe('ban my pham');
  });
});

describe('rememberFacts', () => {
  it('lưu vào hồ sơ GỐC, nhắc lại thì tăng đếm, chỉ giữ 30 điều mới nhất', async () => {
    const db = fakeDb();
    expect(await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: 'r1', facts: ['Bán mỹ phẩm online'] }, { db: db as any, now: t(0) })).toBe(1);
    await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: 'r2', facts: ['bán mỹ phẩm online'] }, { db: db as any, now: t(1) });
    expect(db.mem).toHaveLength(1);
    expect(db.mem[0]).toMatchObject({ contactId: 'root', timesSeen: 2, channelType: 'messenger', fact: 'Bán mỹ phẩm online' });
    for (let i = 0; i < 35; i++) await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: `x${i}`, facts: [`Điều số ${i} khách kể`] }, { db: db as any, now: t(2 + i) });
    expect(db.mem).toHaveLength(MEMORY_LIMITS.perContact);
    expect(db.mem.some((m) => m.fact === 'Bán mỹ phẩm online')).toBe(false); // cũ nhất bị bỏ
  });

  it('tổ chức tắt nhớ, chat nhóm, hoặc toàn chữ nhạy cảm → không ghi', async () => {
    for (const db of [fakeDb({ memoryOn: false }), fakeDb({ group: true })]) {
      expect(await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: 'r', facts: ['Bán mỹ phẩm'] }, { db: db as any })).toBe(0);
      expect(db.mem).toHaveLength(0);
    }
    expect(await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: 'r', facts: ['SĐT 0912345678'] }, { db: fakeDb() as any })).toBe(0);
  });

  it('chưa có dòng cài đặt → mặc định bật (Sếp chốt)', async () => {
    const db = fakeDb({ memoryOn: null });
    expect(await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: 'r', facts: ['Bán mỹ phẩm'] }, { db: db as any })).toBe(1);
  });
});

describe('loadMemoryForAi + xem / xoá', () => {
  it('AI nhận 10 điều mới nhất; tắt nhớ → không đưa trí nhớ cũ', async () => {
    const db = fakeDb();
    for (let i = 0; i < 12; i++) await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: `r${i}`, facts: [`Điều thứ ${i} của khách`] }, { db: db as any, now: t(i) });
    const m = await loadMemoryForAi('o1', ['root', 'child'], { db: db as any });
    expect(m).toHaveLength(10);
    expect(m[0]).toBe('Điều thứ 11 của khách');
    const off = { ...db, agentSettings: { findUnique: async () => ({ customerMemory: false }) } };
    expect(await loadMemoryForAi('o1', ['root'], { db: off as any })).toEqual([]);
  });

  it('nhân viên xem từ hồ sơ con vẫn thấy trí nhớ ở hồ sơ gốc; xoá một điều; xoá hết', async () => {
    const db = fakeDb();
    await rememberFacts({ orgId: 'o1', conversationId: 'c1', runId: 'r', facts: ['Bán mỹ phẩm', 'Ở Hà Đông'] }, { db: db as any, now: t(0) });
    const l = await listContactMemory({ orgId: 'o1' }, 'child', { db: db as any });
    expect(l.enabled).toBe(true);
    expect(l.items).toHaveLength(2);
    const user = { id: 'u1', orgId: 'o1' };
    expect(await forgetContactMemory(user, 'child', l.items[0].id, { db: db as any })).toEqual({ deleted: 1 });
    await expect(forgetContactMemory(user, 'child', 'không-có', { db: db as any })).rejects.toMatchObject({ status: 404 });
    expect(await forgetContactMemory(user, 'root', null, { db: db as any })).toEqual({ deleted: 1 });
    await expect(listContactMemory({ orgId: 'o2' }, 'root', { db: db as any })).rejects.toMatchObject({ status: 404 });
  });
});

describe('validateRunInput: customerFacts', () => {
  const base = { id: '0b1f7e2a-1c2d-4e5f-8a9b-0c1d2e3f4a5b', conversationId: 'c1', agent: 'sales', status: 'skipped' };
  it('nhận mảng chữ tối đa 5; sai kiểu → lỗi; thiếu → không có', () => {
    const ok = validateRunInput({ ...base, customerFacts: [' Bán mỹ phẩm '] });
    expect(ok.ok && ok.value.customerFacts).toEqual(['Bán mỹ phẩm']);
    const none = validateRunInput(base);
    expect(none.ok && none.value.customerFacts).toBeUndefined();
    expect(validateRunInput({ ...base, customerFacts: 'x' }).ok).toBe(false);
    expect(validateRunInput({ ...base, customerFacts: ['a', 'b', 'c', 'd', 'e', 'f'] }).ok).toBe(false);
    expect(validateRunInput({ ...base, customerFacts: ['x'.repeat(161)] }).ok).toBe(false);
  });
});
