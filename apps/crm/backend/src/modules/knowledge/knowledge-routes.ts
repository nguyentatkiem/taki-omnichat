/**
 * knowledge-routes.ts — TAKI OmniChat GĐ3 bước 8: trang "Kho tri thức AI" (Cài đặt). Chỉ owner/admin. ADR 0010.
 *
 *   GET    /api/v1/knowledge/docs                 danh sách tài liệu (bảng giá, FAQ, tài liệu tải lên)
 *   GET    /api/v1/knowledge/docs/:id             các đoạn của một tài liệu (xem AI đọc được gì)
 *   POST   /api/v1/knowledge/docs/upload          multipart: file (.txt .md .docx .pdf ≤ 10 MB) + title?
 *   PATCH  /api/v1/knowledge/docs/:id             { status?: active|archived, title? }
 *   DELETE /api/v1/knowledge/docs/:id
 *   GET|PUT /api/v1/knowledge/price-list          { title?, rows: [{ name, priceVnd, note? }] }
 *   GET|PUT /api/v1/knowledge/faq                 { title?, rows: [{ q, a }] }
 *   GET    /api/v1/knowledge/search?q=            thử: AI sẽ tìm thấy đoạn nào
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../auth/auth-middleware.js';
import { requireRole } from '../auth/role-middleware.js';
import {
  deleteDoc, docChunks, getFaq, getPriceList, listDocs, saveFaq, savePriceList, searchKnowledge, updateDoc, uploadDocument,
} from './knowledge-service.js';
import { KnowledgeError, MAX_UPLOAD_BYTES } from './knowledge-text.js';

const ID = /^[0-9a-f-]{36}$/i;

function fail(reply: FastifyReply, err: unknown, what: string) {
  if (err instanceof KnowledgeError) return reply.status(err.status).send({ error: err.message });
  logger.error(`[knowledge] ${what} lỗi:`, err);
  return reply.status(500).send({ error: `Lỗi máy chủ khi ${what}` });
}

export async function knowledgeRoutes(app: FastifyInstance): Promise<void> {
  const guard = { preHandler: [authMiddleware, requireRole('owner', 'admin')] };
  type IdReq = { Params: { id: string } };

  app.get('/api/v1/knowledge/docs', guard, async (request, reply) => {
    try { return { docs: await listDocs(request.user!.orgId) }; } catch (err) { return fail(reply, err, 'tải kho tri thức'); }
  });

  app.get<IdReq>('/api/v1/knowledge/docs/:id', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try { return await docChunks(request.user!.orgId, request.params.id.toLowerCase()); } catch (err) { return fail(reply, err, 'tải tài liệu'); }
  });

  app.post('/api/v1/knowledge/docs/upload', guard, async (request, reply) => {
    let file: { buffer: Buffer; fileName: string } | null = null;
    let title: string | undefined;
    try {
      for await (const part of request.parts({ limits: { fileSize: MAX_UPLOAD_BYTES + 1, files: 1 } })) {
        if (part.type === 'field' && part.fieldname === 'title') title = String(part.value ?? '');
        else if (part.type === 'file') {
          const buffer = await part.toBuffer();
          if (part.file.truncated || buffer.length > MAX_UPLOAD_BYTES) return reply.status(413).send({ error: 'Tệp quá 10 MB' });
          file = { buffer, fileName: part.filename || 'tai-lieu.txt' };
        }
      }
    } catch (err) {
      return reply.status(400).send({ error: `Không đọc được tệp gửi lên: ${(err as Error).message}` });
    }
    if (!file) return reply.status(400).send({ error: 'Chưa chọn tệp' });
    try {
      const doc = await uploadDocument(request.user!.orgId, request.user!.id, file, title);
      return reply.status(201).send({ doc });
    } catch (err) {
      return fail(reply, err, 'nạp tài liệu');
    }
  });

  app.patch<IdReq>('/api/v1/knowledge/docs/:id', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try { return { doc: await updateDoc(request.user!.orgId, request.params.id.toLowerCase(), (request.body ?? {}) as Record<string, unknown>) }; } catch (err) { return fail(reply, err, 'sửa tài liệu'); }
  });

  app.delete<IdReq>('/api/v1/knowledge/docs/:id', guard, async (request, reply) => {
    if (!ID.test(request.params.id)) return reply.status(400).send({ error: 'id không hợp lệ' });
    try { return await deleteDoc(request.user!.orgId, request.params.id.toLowerCase()); } catch (err) { return fail(reply, err, 'xoá tài liệu'); }
  });

  app.get('/api/v1/knowledge/price-list', guard, async (request, reply) => {
    try { return await getPriceList(request.user!.orgId); } catch (err) { return fail(reply, err, 'tải bảng giá'); }
  });
  app.put('/api/v1/knowledge/price-list', { ...guard, bodyLimit: 1024 * 1024 }, async (request, reply) => {
    try { return { doc: await savePriceList(request.user!.orgId, request.user!.id, (request.body ?? {}) as Record<string, unknown>) }; } catch (err) { return fail(reply, err, 'lưu bảng giá'); }
  });

  app.get('/api/v1/knowledge/faq', guard, async (request, reply) => {
    try { return await getFaq(request.user!.orgId); } catch (err) { return fail(reply, err, 'tải câu hỏi thường gặp'); }
  });
  app.put('/api/v1/knowledge/faq', { ...guard, bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    try { return { doc: await saveFaq(request.user!.orgId, request.user!.id, (request.body ?? {}) as Record<string, unknown>) }; } catch (err) { return fail(reply, err, 'lưu câu hỏi thường gặp'); }
  });

  app.get<{ Querystring: { q?: string } }>('/api/v1/knowledge/search', guard, async (request, reply) => {
    const q = String(request.query.q ?? '').slice(0, 500);
    try { return { results: await searchKnowledge(request.user!.orgId, q, 10) }; } catch (err) { return fail(reply, err, 'tìm'); }
  });
}
