/**
 * merge-suggestion-routes.ts — TAKI OmniChat GĐ2 (12/2026). Xem GD2.md mục 2.4.
 *
 *   GET  /api/v1/contacts/:id/merge-suggestions     gợi ý đang chờ của 1 khách (cả 2 chiều)
 *   POST /api/v1/merge-suggestions/:id/accept       Gộp — dùng cơ chế KH cha–con có sẵn (gỡ được bằng "Tách")
 *   POST /api/v1/merge-suggestions/:id/reject       Không phải — không gợi ý lại cặp này
 *
 * Gộp = hồ sơ mới (từ kênh mới) thành CON của hồ sơ có sẵn (gốc của nó nếu hồ sơ có sẵn cũng là con).
 * Không xoá, không ghi đè dữ liệu nào → "Tách" ở hồ sơ khách là hoàn tác.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../auth/auth-middleware.js';

/** SĐT che giữa: 0901234567 → 0901•••567 (thẻ gợi ý chỉ cần đủ để nhận ra). */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const d = phone.replace(/\s/g, '');
  return d.length <= 6 ? '•••' : `${d.slice(0, 4)}•••${d.slice(-3)}`;
}

async function visible(app: FastifyInstance, request: FastifyRequest, user: { id: string; orgId: string }, contactId: string) {
  const policy = (app as unknown as { policy?: { check: (k: string, ctx: unknown) => Promise<boolean> } }).policy;
  if (!policy) return true;
  return policy.check('contact.view', { req: request, userId: user.id, orgId: user.orgId, resourceId: contactId });
}

export async function mergeSuggestionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/contacts/:id/merge-suggestions', { preHandler: authMiddleware }, async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user!;
    const { id } = request.params as { id: string };
    if (!(await visible(app, request, user, id))) return reply.status(404).send({ error: 'Không tìm thấy khách' });
    const rows = await prisma.contactMergeSuggestion.findMany({
      where: { orgId: user.orgId, status: 'pending', OR: [{ contactId: id }, { candidateId: id }] },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    const otherIds = rows.map((r) => (r.contactId === id ? r.candidateId : r.contactId));
    const others = await prisma.contact.findMany({
      where: { id: { in: otherIds }, orgId: user.orgId },
      select: { id: true, fullName: true, crmName: true, avatarUrl: true, phone: true, email: true, zaloUid: true, identities: { select: { channelType: true } } },
    });
    const byId = new Map(others.map((o) => [o.id, o]));
    return {
      suggestions: rows.flatMap((r) => {
        const o = byId.get(r.contactId === id ? r.candidateId : r.contactId);
        if (!o) return [];
        const channels = new Set(o.identities.map((i) => i.channelType));
        if (o.zaloUid) channels.add('zalo_personal');
        return [{
          id: r.id,
          reason: r.reason,
          createdAt: r.createdAt,
          other: { id: o.id, name: o.crmName || o.fullName || 'Khách', avatarUrl: o.avatarUrl, phone: maskPhone(o.phone), hasEmail: !!o.email, channels: [...channels] },
        }];
      }),
    };
  });

  app.post('/api/v1/merge-suggestions/:id/accept', { preHandler: authMiddleware }, async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user!;
    const { id } = request.params as { id: string };
    try {
      const s = await prisma.contactMergeSuggestion.findFirst({ where: { id, orgId: user.orgId } });
      if (!s) return reply.status(404).send({ error: 'Không tìm thấy gợi ý' });
      if (s.status !== 'pending') return reply.status(409).send({ error: 'Gợi ý này đã được xử lý' });
      if (!(await visible(app, request, user, s.contactId)) || !(await visible(app, request, user, s.candidateId))) {
        return reply.status(404).send({ error: 'Không tìm thấy khách' });
      }
      const [child, candidate] = await Promise.all([
        prisma.contact.findFirst({ where: { id: s.contactId, orgId: user.orgId }, select: { id: true, mergedInto: true, parentContactId: true, children: { select: { id: true } } } }),
        prisma.contact.findFirst({ where: { id: s.candidateId, orgId: user.orgId }, select: { id: true, mergedInto: true, parentContactId: true } }),
      ]);
      if (!child || !candidate) return reply.status(404).send({ error: 'Không tìm thấy khách' });
      if (child.mergedInto || candidate.mergedInto) return reply.status(400).send({ error: 'Một trong hai hồ sơ đã được gộp cứng trước đó' });
      if (child.children.length > 0) return reply.status(400).send({ error: 'Hồ sơ mới đang có hồ sơ con — tách chúng trước' });
      if (child.parentContactId) return reply.status(400).send({ error: 'Hồ sơ mới đã gắn vào khách khác' });
      const parentId = candidate.parentContactId ?? candidate.id; // chỉ 2 tầng: gắn vào gốc
      if (parentId === child.id) return reply.status(400).send({ error: 'Không gộp hồ sơ vào chính nó' });

      await prisma.$transaction([
        prisma.contact.update({ where: { id: child.id }, data: { parentContactId: parentId } }),
        prisma.contactMergeSuggestion.update({ where: { id: s.id }, data: { status: 'merged', decidedBy: user.id, decidedAt: new Date() } }),
        prisma.activityLog.create({
          data: { orgId: user.orgId, userId: user.id, action: 'contact_link_parent', entityType: 'contact', entityId: child.id, details: { parentContactId: parentId, via: 'merge_suggestion', suggestionId: s.id, reason: s.reason } },
        }),
      ]);
      return { ok: true, contactId: child.id, parentContactId: parentId };
    } catch (err) {
      logger.error('[channels.merge] gộp lỗi:', err);
      return reply.status(500).send({ error: 'Không gộp được' });
    }
  });

  app.post('/api/v1/merge-suggestions/:id/reject', { preHandler: authMiddleware }, async (request: FastifyRequest, reply: FastifyReply) => {
    const user = request.user!;
    const { id } = request.params as { id: string };
    const r = await prisma.contactMergeSuggestion.updateMany({
      where: { id, orgId: user.orgId, status: 'pending' },
      data: { status: 'rejected', decidedBy: user.id, decidedAt: new Date() },
    });
    if (r.count === 0) return reply.status(404).send({ error: 'Không tìm thấy gợi ý đang chờ' });
    return { ok: true };
  });
}
