/**
 * knowledge-service.ts — TAKI OmniChat GĐ3 bước 8: kho tri thức (ADR 0010) — phần đọc/ghi DB.
 *
 * Một tổ chức có MỘT bảng giá và MỘT bộ câu hỏi thường gặp (sửa theo dòng, lưu bản gốc ở knowledge_docs.source) và
 * nhiều tài liệu tải lên. Mọi tài liệu → đoạn (knowledge_chunks) có search_text bỏ dấu, chỉ mục GIN tìm toàn văn.
 * Chỉ tài liệu "active" được bộ AI dùng.
 *
 * Bộ AI hỏi agentKnowledge(): kho nhỏ (≤ FULL_KB_CHARS) → trả NGUYÊN kho (đưa vào phần prompt được cache, thứ tự cố định);
 * kho lớn → chỉ các đoạn tìm thấy. Kèm "hits" = đoạn khớp câu khách nhất (để ghi nguồn trích dẫn của nháp).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import {
  assembleKnowledge, buildTsQuery, chunkText, extractText, faqChunks, FULL_KB_CHARS, HIT_LIMIT, KnowledgeError, kindOrder,
  priceListChunks, queryTerms, SEARCH_LIMIT, searchTextOf, validateFaqRows, validatePriceRows,
  type AgentKnowledge, type FaqRow, type KnowledgeChunkOut, type KnowledgeKind, type PriceRow,
} from './knowledge-text.js';

export type { AgentKnowledge, KnowledgeChunkOut };

type Db = typeof prisma;

const DOC_SELECT = { id: true, title: true, kind: true, status: true, fileName: true, chunkCount: true, createdBy: true, createdAt: true, updatedAt: true } as const;

export async function listDocs(orgId: string, db: Db = prisma) {
  const docs = await db.knowledgeDoc.findMany({ where: { orgId }, orderBy: [{ createdAt: 'asc' }], select: DOC_SELECT });
  return docs.sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind));
}

/** Ghi lại toàn bộ đoạn của một tài liệu (xoá cũ, thêm mới) trong một transaction. */
async function writeDoc(
  db: Db,
  args: { orgId: string; userId: string | null; docId?: string; title: string; kind: KnowledgeKind; fileName?: string | null; source?: unknown; chunks: string[] },
) {
  if (!args.chunks.length) throw new KnowledgeError(422, 'Tài liệu không có nội dung');
  return db.$transaction(async (tx) => {
    const data = {
      title: args.title, kind: args.kind, fileName: args.fileName ?? null, chunkCount: args.chunks.length,
      source: args.source === undefined ? Prisma.JsonNull : (args.source as Prisma.InputJsonValue),
    };
    const doc = args.docId
      ? await tx.knowledgeDoc.update({ where: { id: args.docId }, data, select: DOC_SELECT })
      : await tx.knowledgeDoc.create({ data: { ...data, orgId: args.orgId, createdBy: args.userId }, select: DOC_SELECT });
    await tx.knowledgeChunk.deleteMany({ where: { docId: doc.id } });
    await tx.knowledgeChunk.createMany({
      data: args.chunks.map((content, position) => ({ orgId: args.orgId, docId: doc.id, position, content, searchText: searchTextOf(args.title, content) })),
    });
    return doc;
  });
}

const titleOf = (v: unknown, fallback: string) => {
  const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (t.length > 200) throw new KnowledgeError(400, 'Tiêu đề tối đa 200 ký tự');
  return t || fallback;
};

async function singleOf(db: Db, orgId: string, kind: 'price_list' | 'faq') {
  return db.knowledgeDoc.findFirst({ where: { orgId, kind }, orderBy: { createdAt: 'asc' }, select: { id: true, title: true, source: true, status: true } });
}

export async function getPriceList(orgId: string, db: Db = prisma) {
  const d = await singleOf(db, orgId, 'price_list');
  return { docId: d?.id ?? null, title: d?.title ?? 'Bảng giá', status: d?.status ?? null, rows: ((d?.source as { rows?: PriceRow[] } | null)?.rows ?? []) };
}

export async function getFaq(orgId: string, db: Db = prisma) {
  const d = await singleOf(db, orgId, 'faq');
  return { docId: d?.id ?? null, title: d?.title ?? 'Câu hỏi thường gặp', status: d?.status ?? null, rows: ((d?.source as { rows?: FaqRow[] } | null)?.rows ?? []) };
}

export async function savePriceList(orgId: string, userId: string | null, body: { title?: unknown; rows?: unknown }, db: Db = prisma) {
  const rows = validatePriceRows(body.rows);
  const title = titleOf(body.title, 'Bảng giá');
  const existing = await singleOf(db, orgId, 'price_list');
  return writeDoc(db, { orgId, userId, docId: existing?.id, title, kind: 'price_list', source: { rows }, chunks: priceListChunks(title, rows) });
}

export async function saveFaq(orgId: string, userId: string | null, body: { title?: unknown; rows?: unknown }, db: Db = prisma) {
  const rows = validateFaqRows(body.rows);
  const title = titleOf(body.title, 'Câu hỏi thường gặp');
  const existing = await singleOf(db, orgId, 'faq');
  return writeDoc(db, { orgId, userId, docId: existing?.id, title, kind: 'faq', source: { rows }, chunks: faqChunks(rows) });
}

export async function uploadDocument(orgId: string, userId: string | null, file: { buffer: Buffer; fileName: string }, title: unknown, db: Db = prisma) {
  const text = await extractText(file.buffer, file.fileName);
  const chunks = chunkText(text);
  if (chunks.length > 1000) throw new KnowledgeError(413, 'Tài liệu quá dài (hơn 1.000 đoạn) — tách thành nhiều tệp');
  const name = file.fileName.replace(/[\\/]/g, '_').slice(0, 200);
  return writeDoc(db, { orgId, userId, title: titleOf(title, name.replace(/\.[^.]+$/, '')), kind: 'document', fileName: name, chunks });
}

export async function updateDoc(orgId: string, id: string, body: { status?: unknown; title?: unknown }, db: Db = prisma) {
  const doc = await db.knowledgeDoc.findFirst({ where: { id, orgId }, select: { id: true, title: true } });
  if (!doc) throw new KnowledgeError(404, 'Không tìm thấy tài liệu');
  const data: { status?: string; title?: string } = {};
  if (body.status !== undefined) {
    if (body.status !== 'active' && body.status !== 'archived') throw new KnowledgeError(400, "status phải là 'active' hoặc 'archived'");
    data.status = body.status;
  }
  if (body.title !== undefined) data.title = titleOf(body.title, doc.title);
  if (!Object.keys(data).length) throw new KnowledgeError(400, 'Không có gì để sửa');
  if (data.title && data.title !== doc.title) {
    // Tiêu đề nằm trong chữ để tìm → dựng lại search_text các đoạn.
    return db.$transaction(async (tx) => {
      const updated = await tx.knowledgeDoc.update({ where: { id }, data, select: DOC_SELECT });
      const chunks = await tx.knowledgeChunk.findMany({ where: { docId: id }, select: { id: true, content: true } });
      for (const c of chunks) await tx.knowledgeChunk.update({ where: { id: c.id }, data: { searchText: searchTextOf(data.title!, c.content) } });
      return updated;
    });
  }
  return db.knowledgeDoc.update({ where: { id }, data, select: DOC_SELECT });
}

export async function deleteDoc(orgId: string, id: string, db: Db = prisma) {
  const r = await db.knowledgeDoc.deleteMany({ where: { id, orgId } });
  if (r.count === 0) throw new KnowledgeError(404, 'Không tìm thấy tài liệu');
  return { id, deleted: true };
}

export async function docChunks(orgId: string, id: string, db: Db = prisma) {
  const doc = await db.knowledgeDoc.findFirst({ where: { id, orgId }, select: DOC_SELECT });
  if (!doc) throw new KnowledgeError(404, 'Không tìm thấy tài liệu');
  const chunks = await db.knowledgeChunk.findMany({ where: { docId: id }, orderBy: { position: 'asc' }, select: { id: true, position: true, content: true } });
  return { doc, chunks };
}

interface SearchRow { id: string; docId: string; title: string; kind: string; content: string; rank: number }

/** Tìm toàn văn (bỏ dấu, gần đúng) trong các tài liệu active của tổ chức. */
export async function searchKnowledge(orgId: string, q: string, limit = SEARCH_LIMIT, db: Db = prisma): Promise<Array<KnowledgeChunkOut & { rank: number }>> {
  const tsq = buildTsQuery(queryTerms(q));
  if (!tsq) return [];
  const n = Math.min(Math.max(1, Math.trunc(limit)), 50);
  const rows = await db.$queryRaw<SearchRow[]>`
    SELECT c.id, c.doc_id AS "docId", d.title, d.kind, c.content,
           ts_rank(to_tsvector('simple', c.search_text), to_tsquery('simple', ${tsq}))::float8 AS rank
      FROM knowledge_chunks c
      JOIN knowledge_docs d ON d.id = c.doc_id
     WHERE c.org_id = ${orgId} AND d.status = 'active'
       AND to_tsvector('simple', c.search_text) @@ to_tsquery('simple', ${tsq})
     ORDER BY rank DESC, c.doc_id, c.position
     LIMIT ${n}`;
  return rows.map((r) => ({ chunkId: r.id, docId: r.docId, title: r.title, kind: r.kind, content: r.content, rank: Number(r.rank) }));
}

/** Phần kho tri thức cho một lượt của bộ AI (route nội bộ). */
export async function agentKnowledge(orgId: string, q: string, db: Db = prisma): Promise<AgentKnowledge> {
  const all = await db.knowledgeChunk.findMany({
    where: { orgId, doc: { status: 'active' } },
    select: { id: true, docId: true, position: true, content: true, doc: { select: { title: true, kind: true, createdAt: true } } },
  });
  if (!all.length) return assembleKnowledge([], []);
  const totalChars = all.reduce((n, c) => n + c.content.length, 0);
  const found = await searchKnowledge(orgId, q, totalChars <= FULL_KB_CHARS ? HIT_LIMIT : SEARCH_LIMIT, db);
  return assembleKnowledge(all.map((c) => ({ id: c.id, docId: c.docId, position: c.position, content: c.content, title: c.doc.title, kind: c.doc.kind, docCreatedAt: c.doc.createdAt })), found);
}
