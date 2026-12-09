/**
 * knowledge-service.test.ts — GĐ3 bước 8: kho tri thức — ghi bảng giá / FAQ / tài liệu, sửa, xoá, tìm, phần cho bộ AI, route.
 * DB giả trong bộ nhớ (truy vấn tìm toàn văn thật được thử ở bản chạy đầu-cuối trên PG tạm). Không gọi mạng.
 */
import fastifyMultipart from '@fastify/multipart';
import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({}) as Record<string, any>);
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: db }));
vi.mock('../../src/modules/auth/auth-middleware.js', () => ({
  authMiddleware: async (req: any, reply: any) => {
    const u = req.headers['x-test-user'];
    if (!u) return reply.status(401).send({ error: 'Unauthorized' });
    req.user = JSON.parse(u);
  },
}));

const svc = await import('../../src/modules/knowledge/knowledge-service.js');
const { FULL_KB_CHARS } = await import('../../src/modules/knowledge/knowledge-text.js');
const { knowledgeRoutes } = await import('../../src/modules/knowledge/knowledge-routes.js');
const { agentBridgeRoutes } = await import('../../src/modules/agent-bridge/agent-bridge-routes.js');

const ORG = 'org-1';
interface Doc { id: string; orgId: string; title: string; kind: string; status: string; fileName: string | null; chunkCount: number; source: unknown; createdBy: string | null; createdAt: Date; updatedAt: Date }
interface Chunk { id: string; orgId: string; docId: string; position: number; content: string; searchText: string }

let docs: Doc[];
let chunks: Chunk[];
let found: any[];
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const pick = (row: any, select: any) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, row[k]])) : { ...row });
const match = (row: any, where: any) => Object.entries(where ?? {}).every(([k, v]) => (k === 'doc' ? true : row[k] === v));

beforeEach(() => {
  docs = []; chunks = []; found = []; seq = 0;
  Object.assign(db, {
    knowledgeDoc: {
      findMany: vi.fn(async ({ where, select }: any) => docs.filter((d) => match(d, where)).sort((a, b) => +a.createdAt - +b.createdAt).map((d) => pick(d, select))),
      findFirst: vi.fn(async ({ where, select }: any) => { const d = docs.filter((x) => match(x, where)).sort((a, b) => +a.createdAt - +b.createdAt)[0]; return d ? pick(d, select) : null; }),
      create: vi.fn(async ({ data, select }: any) => {
        const d: Doc = { id: uuid(), status: 'active', createdAt: new Date(Date.UTC(2026, 11, 8, 0, seq)), updatedAt: new Date(), ...data };
        if (d.source && typeof d.source === 'object' && 'toJSON' in (d.source as object)) d.source = null; // Prisma.JsonNull
        docs.push(d); return pick(d, select);
      }),
      update: vi.fn(async ({ where, data, select }: any) => {
        const d = docs.find((x) => x.id === where.id)!; Object.assign(d, data, { updatedAt: new Date() });
        if (d.source && typeof d.source === 'object' && 'toJSON' in (d.source as object)) d.source = null;
        return pick(d, select);
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = docs.length; const gone = docs.filter((d) => match(d, where)).map((d) => d.id);
        docs = docs.filter((d) => !gone.includes(d.id)); chunks = chunks.filter((c) => !gone.includes(c.docId)); // ON DELETE CASCADE
        return { count: before - docs.length };
      }),
    },
    knowledgeChunk: {
      findMany: vi.fn(async ({ where, select, orderBy }: any) => {
        let rows = chunks.filter((c) => match(c, where));
        if (where?.doc?.status) rows = rows.filter((c) => docs.find((d) => d.id === c.docId)?.status === where.doc.status);
        if (orderBy) rows = [...rows].sort((a, b) => a.position - b.position);
        return rows.map((c) => {
          const out: any = pick(c, Object.fromEntries(Object.entries(select ?? {}).filter(([k]) => k !== 'doc')));
          if (select?.doc) { const d = docs.find((x) => x.id === c.docId)!; out.doc = { title: d.title, kind: d.kind, createdAt: d.createdAt }; }
          return out;
        });
      }),
      deleteMany: vi.fn(async ({ where }: any) => { const n = chunks.length; chunks = chunks.filter((c) => !match(c, where)); return { count: n - chunks.length }; }),
      createMany: vi.fn(async ({ data }: any) => { for (const c of data) chunks.push({ id: uuid(), ...c }); return { count: data.length }; }),
      update: vi.fn(async ({ where, data }: any) => Object.assign(chunks.find((c) => c.id === where.id)!, data)),
    },
    $transaction: vi.fn(async (fn: any) => fn(db)),
    $queryRaw: vi.fn(async () => found),
  });
});

const PRICE = { title: 'Bảng giá TAKI', rows: [{ name: 'AI Business System', priceVnd: 15_900_000, note: 'học 3 ngày' }, { name: 'Webinar', priceVnd: 0 }] };

describe('ghi kho', () => {
  it('bảng giá: lần đầu tạo, lần sau sửa CHÍNH tài liệu đó và thay hết đoạn; giữ bản gốc theo dòng', async () => {
    const a = await svc.savePriceList(ORG, 'u-1', PRICE);
    expect(a).toMatchObject({ title: 'Bảng giá TAKI', kind: 'price_list', chunkCount: 1, createdBy: 'u-1' });
    expect(chunks[0].content).toContain('- AI Business System: 15.900.000đ — học 3 ngày');
    expect(chunks[0].searchText).toContain('bang gia taki');
    const b = await svc.savePriceList(ORG, 'u-2', { rows: [{ name: 'Khoá mới', priceVnd: 990_000 }] });
    expect(b.id).toBe(a.id);
    expect(docs).toHaveLength(1);
    expect(chunks.map((c) => c.content).join()).not.toContain('AI Business System');
    expect(await svc.getPriceList(ORG)).toEqual({ docId: a.id, title: 'Bảng giá', status: 'active', rows: [{ name: 'Khoá mới', priceVnd: 990_000 }] });
    expect(await svc.getPriceList('org-khac')).toEqual({ docId: null, title: 'Bảng giá', status: null, rows: [] });
  });

  it('FAQ: mỗi cặp một đoạn; dòng sai → 400 có số dòng, không ghi gì', async () => {
    await svc.saveFaq(ORG, null, { rows: [{ q: 'Học ở đâu?', a: 'Hà Nội và online.' }, { q: 'Có trả góp?', a: 'Có, 0%.' }] });
    expect(chunks.map((c) => c.content)).toEqual(['Hỏi: Học ở đâu?\nĐáp: Hà Nội và online.', 'Hỏi: Có trả góp?\nĐáp: Có, 0%.']);
    await expect(svc.saveFaq(ORG, null, { rows: [{ q: 'x', a: '' }] })).rejects.toMatchObject({ status: 400 });
    expect(chunks).toHaveLength(2);
    expect((await svc.getFaq(ORG)).rows).toHaveLength(2);
  });

  it('tài liệu tải lên: tiêu đề mặc định từ tên tệp; tên tệp bỏ ký tự đường dẫn; nhiều tài liệu', async () => {
    const d = await svc.uploadDocument(ORG, 'u-1', { buffer: Buffer.from('# Giới thiệu\n\nKhoá học 3 ngày.'), fileName: '../gioi-thieu.md' }, '');
    expect(d).toMatchObject({ kind: 'document', title: '.._gioi-thieu', fileName: '.._gioi-thieu.md', chunkCount: 1 });
    await svc.uploadDocument(ORG, 'u-1', { buffer: Buffer.from('Lịch khai giảng tháng 1.'), fileName: 'lich.txt' }, 'Lịch học');
    expect(docs.map((x) => x.title)).toEqual(['.._gioi-thieu', 'Lịch học']);
    await expect(svc.uploadDocument(ORG, null, { buffer: Buffer.from('x'), fileName: 'a.xlsx' }, '')).rejects.toMatchObject({ status: 415 });
    await expect(svc.uploadDocument(ORG, null, { buffer: Buffer.from('x'), fileName: 'a.txt' }, 'y'.repeat(201))).rejects.toMatchObject({ status: 400 });
  });

  it('sửa: đổi tên dựng lại chữ để tìm; tắt/bật; sai trạng thái 400; tổ chức khác 404; xoá', async () => {
    const d = await svc.uploadDocument(ORG, null, { buffer: Buffer.from('Nội dung'), fileName: 'a.txt' }, 'Cũ');
    await svc.updateDoc(ORG, d.id, { title: 'Chính sách hoàn tiền' });
    expect(chunks[0].searchText).toBe('chinh sach hoan tien noi dung');
    expect((await svc.updateDoc(ORG, d.id, { status: 'archived' })).status).toBe('archived');
    await expect(svc.updateDoc(ORG, d.id, { status: 'deleted' })).rejects.toMatchObject({ status: 400 });
    await expect(svc.updateDoc(ORG, d.id, {})).rejects.toMatchObject({ status: 400 });
    await expect(svc.updateDoc('org-khac', d.id, { status: 'active' })).rejects.toMatchObject({ status: 404 });
    await expect(svc.deleteDoc('org-khac', d.id)).rejects.toMatchObject({ status: 404 });
    expect(await svc.deleteDoc(ORG, d.id)).toEqual({ id: d.id, deleted: true });
    expect(chunks).toHaveLength(0);
  });
});

describe('tìm và phần cho bộ AI', () => {
  it('câu chỉ có từ đệm → không truy vấn DB; có từ khoá → tsquery bỏ dấu truyền dạng THAM SỐ', async () => {
    expect(await svc.searchKnowledge(ORG, 'ok ạ')).toEqual([]);
    expect(db.$queryRaw).not.toHaveBeenCalled();
    found = [{ id: 'c1', docId: 'd1', title: 'Bảng giá', kind: 'price_list', content: 'x', rank: '0.5' }];
    expect(await svc.searchKnowledge(ORG, "Học phí'; DROP", 99)).toEqual([{ chunkId: 'c1', docId: 'd1', title: 'Bảng giá', kind: 'price_list', content: 'x', rank: 0.5 }]);
    const [sql, ...vals] = db.$queryRaw.mock.calls[0];
    expect(sql.join('?')).not.toContain('DROP');
    const TSQ = 'hoc:* | phi:* | drop:* | (hoc <-> phi) | (phi <-> drop)';
    expect(vals).toEqual([TSQ, ORG, TSQ, 50]); // giới hạn kẹp ≤ 50
  });

  it('kho rỗng → empty; kho nhỏ → NGUYÊN kho, thứ tự bảng giá → FAQ → tài liệu, bỏ tài liệu đã tắt; hits = đoạn tìm thấy', async () => {
    expect(await svc.agentKnowledge(ORG, 'học phí')).toEqual({ mode: 'empty', chunks: [], hits: [], totalChars: 0 });
    const doc = await svc.uploadDocument(ORG, null, { buffer: Buffer.from('Giới thiệu khoá học.'), fileName: 'gt.txt' }, '');
    await svc.saveFaq(ORG, null, { rows: [{ q: 'Học ở đâu?', a: 'Hà Nội.' }] });
    await svc.savePriceList(ORG, null, PRICE);
    const off = await svc.uploadDocument(ORG, null, { buffer: Buffer.from('Tài liệu cũ'), fileName: 'cu.txt' }, '');
    await svc.updateDoc(ORG, off.id, { status: 'archived' });
    const priceChunk = chunks.find((c) => c.content.includes('15.900.000đ'))!;
    found = [{ id: priceChunk.id, docId: priceChunk.docId, title: 'Bảng giá TAKI', kind: 'price_list', content: priceChunk.content, rank: 0.9 }];
    const kb = await svc.agentKnowledge(ORG, 'học phí bao nhiêu');
    expect(kb.mode).toBe('full');
    expect(kb.chunks.map((c) => c.kind)).toEqual(['price_list', 'faq', 'document']);
    expect(kb.chunks.some((c) => c.docId === off.id)).toBe(false);
    expect(kb.chunks[2].docId).toBe(doc.id);
    expect(kb.hits).toEqual([priceChunk.id]);
    expect(db.$queryRaw.mock.calls.at(-1)!.at(-1)).toBe(5); // kho nhỏ: chỉ cần 5 đoạn để ghi nguồn
  });

  it(`kho lớn (> ${FULL_KB_CHARS} ký tự) → chỉ các đoạn tìm thấy (tối đa 8)`, async () => {
    const big = Array.from({ length: 50 }, (_, i) => `Đoạn ${i}. ${'chữ '.repeat(250)}`).join('\n\n');
    await svc.uploadDocument(ORG, null, { buffer: Buffer.from(big), fileName: 'lon.txt' }, 'Sổ tay');
    found = chunks.slice(0, 12).map((c) => ({ id: c.id, docId: c.docId, title: 'Sổ tay', kind: 'document', content: c.content, rank: 0.1 }));
    const kb = await svc.agentKnowledge(ORG, 'chữ');
    expect(kb.totalChars).toBeGreaterThan(FULL_KB_CHARS);
    expect(kb).toMatchObject({ mode: 'search' });
    expect(kb.chunks).toHaveLength(8);
    expect(kb.hits).toHaveLength(5);
    expect(db.$queryRaw.mock.calls.at(-1)!.at(-1)).toBe(8);
  });
});

describe('route', () => {
  const ADMIN = { 'x-test-user': JSON.stringify({ id: 'u-1', orgId: ORG, role: 'admin' }) };
  const MEMBER = { 'x-test-user': JSON.stringify({ id: 'u-2', orgId: ORG, role: 'member' }) };
  async function app() {
    process.env.OPC_INTERNAL_TOKEN = 'test-token';
    const a = Fastify();
    await a.register(fastifyMultipart);
    await a.register(knowledgeRoutes);
    await a.register(agentBridgeRoutes);
    return a;
  }

  it('trang kho: cần đăng nhập + owner/admin; lưu bảng giá; id sai 400; dòng sai 400', async () => {
    const a = await app();
    expect((await a.inject({ method: 'GET', url: '/api/v1/knowledge/docs' })).statusCode).toBe(401);
    expect((await a.inject({ method: 'GET', url: '/api/v1/knowledge/docs', headers: MEMBER })).statusCode).toBe(403);
    const put = await a.inject({ method: 'PUT', url: '/api/v1/knowledge/price-list', headers: ADMIN, payload: PRICE });
    expect(put.statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/api/v1/knowledge/docs', headers: ADMIN })).json().docs).toHaveLength(1);
    expect((await a.inject({ method: 'GET', url: '/api/v1/knowledge/price-list', headers: ADMIN })).json().rows).toHaveLength(2);
    expect((await a.inject({ method: 'GET', url: '/api/v1/knowledge/docs/abc', headers: ADMIN })).statusCode).toBe(400);
    const bad = await a.inject({ method: 'PUT', url: '/api/v1/knowledge/price-list', headers: ADMIN, payload: { rows: [{ name: 'A', priceVnd: '15tr' }] } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/Dòng 1/);
    await a.close();
  });

  it('tải tệp: multipart → 201; thiếu tệp 400; đuôi lạ 415', async () => {
    const a = await app();
    const form = (name: string, body: string, title = 'Giới thiệu') => {
      const b = '----taki';
      const payload = `--${b}\r\nContent-Disposition: form-data; name="title"\r\n\r\n${title}\r\n--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n${body}\r\n--${b}--\r\n`;
      return a.inject({ method: 'POST', url: '/api/v1/knowledge/docs/upload', headers: { ...ADMIN, 'content-type': `multipart/form-data; boundary=${b}` }, payload: Buffer.from(payload) });
    };
    const ok = await form('gt.md', '# ABS\n\nKhoá học 3 ngày.');
    expect(ok.statusCode).toBe(201);
    expect(ok.json().doc).toMatchObject({ title: 'Giới thiệu', fileName: 'gt.md', kind: 'document' });
    expect((await form('a.exe', 'MZ')).statusCode).toBe(415);
    const none = await a.inject({ method: 'POST', url: '/api/v1/knowledge/docs/upload', headers: { ...ADMIN, 'content-type': 'multipart/form-data; boundary=x' }, payload: Buffer.from('--x--\r\n') });
    expect(none.statusCode).toBe(400);
    await a.close();
  });

  it('route nội bộ cho bộ AI: token; chỉ loopback; thiếu orgId 400; trả đúng hợp đồng', async () => {
    const a = await app();
    const get = (url: string, headers: Record<string, string> = { 'x-opc-internal-token': 'test-token' }, ip = '127.0.0.1') => a.inject({ method: 'GET', url, headers, remoteAddress: ip });
    expect((await get('/api/internal/agent/knowledge?orgId=org-1&q=x', {})).statusCode).toBe(401);
    expect((await get('/api/internal/agent/knowledge?orgId=org-1&q=x', undefined, '10.0.0.5')).statusCode).toBe(403);
    expect((await get('/api/internal/agent/knowledge?q=x')).statusCode).toBe(400);
    const r = await get('/api/internal/agent/knowledge?orgId=org-1&q=h%E1%BB%8Dc%20ph%C3%AD');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ mode: 'empty', chunks: [], hits: [], totalChars: 0 });
    await a.close();
  });
});
