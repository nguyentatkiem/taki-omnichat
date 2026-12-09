/**
 * contact-memory.ts — Lô 7b (09/12/2026, Sếp chốt "Bật nhớ"): trí nhớ theo khách.
 *
 * Nguồn: bộ phân loại của não AI rút 0–3 điều khách TỰ KỂ trong mỗi lượt (ngành, quy mô, nhu cầu, khoá quan tâm…),
 * gửi kèm lượt AI (customerFacts). Ở đây lưu vào hồ sơ GỐC của khách (gia đình hồ sơ đã gộp), chống trùng theo chữ
 * bỏ dấu, giữ tối đa MEMORY_LIMITS.perContact điều mới nhất. Lượt sau, 10 điều mới nhất vào ngữ cảnh AI (contact.memory).
 *
 * An toàn: lọc lần hai mọi dấu hiệu SĐT / email / dãy số (residualPii); tổ chức tắt (agent_settings.customer_memory)
 * thì không ghi thêm và không đưa trí nhớ cũ vào AI; nhân viên xem và XOÁ THẬT từng điều hoặc cả trí nhớ của khách.
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { logActivity } from '../activity/activity-logger.js';
import { normalizeSearchText } from './agent-policy.js';
import { residualPii } from './eval-export.js';

type Db = typeof prisma;

export const MEMORY_LIMITS = { perContact: 30, toAi: 10, factChars: 160 } as const;

/** Chữ → khoá chống trùng (bỏ dấu, chữ thường). Thuần. */
export const factKeyOf = (fact: string) => normalizeSearchText(fact).slice(0, 200);

const CONTACT_LIKE = /@|https?:\/\/|www\.|\[(?:sđt|email|số tài khoản|mã otp|link|tên khách|tên nv|địa chỉ)[^\]]*\]|mật khẩu|\botp\b|số thẻ/i;

/** Lọc điều đáng nhớ: gọn, không trùng, không có dấu hiệu liên lạc / tài chính. Thuần. */
export function cleanMemoryFacts(facts: readonly string[]): Array<{ fact: string; key: string }> {
  const out: Array<{ fact: string; key: string }> = [];
  for (const raw of facts) {
    const fact = raw.replace(/\s+/g, ' ').trim().slice(0, MEMORY_LIMITS.factChars);
    const key = factKeyOf(fact);
    if (key.length < 4 || CONTACT_LIKE.test(fact) || residualPii(fact).length) continue;
    if (!out.some((o) => o.key === key)) out.push({ fact, key });
  }
  return out.slice(0, 5);
}

async function memoryEnabled(db: Db, orgId: string): Promise<boolean> {
  const s = await db.agentSettings.findUnique({ where: { orgId }, select: { customerMemory: true } });
  return s?.customerMemory ?? true;
}

/** Hồ sơ gốc + các hồ sơ con (đã gộp) của một khách. null = không thấy. */
async function familyOf(db: Db, orgId: string, contactId: string): Promise<{ rootId: string; ids: string[] } | null> {
  const own = await db.contact.findFirst({ where: { id: contactId, orgId }, select: { id: true, parentContactId: true } });
  if (!own) return null;
  const rootId = own.parentContactId ?? own.id;
  const children = await db.contact.findMany({ where: { orgId, parentContactId: rootId }, select: { id: true }, take: 50 });
  return { rootId, ids: [rootId, ...children.map((c) => c.id)] };
}

/**
 * Ghi điều khách kể của một lượt AI vào trí nhớ. Không bao giờ ném lỗi (lượt AI đã ghi xong; trí nhớ là phần phụ).
 * Trả số điều mới / được nhắc lại.
 */
export async function rememberFacts(
  input: { orgId: string; conversationId: string; runId: string; facts: readonly string[] },
  deps: { db?: Db; now?: Date } = {},
): Promise<number> {
  const db = deps.db ?? prisma;
  const items = cleanMemoryFacts(input.facts);
  if (!items.length) return 0;
  try {
    if (!(await memoryEnabled(db, input.orgId))) return 0;
    const conv = await db.conversation.findFirst({
      where: { id: input.conversationId, orgId: input.orgId },
      select: { contactId: true, channelType: true, threadType: true },
    });
    // Nhóm chat: điều "khách" kể có thể của người khác trong nhóm → không nhớ.
    if (!conv?.contactId || conv.threadType === 'group') return 0;
    const fam = await familyOf(db, input.orgId, conv.contactId);
    if (!fam) return 0;
    const now = deps.now ?? new Date();
    for (const it of items) {
      await db.contactMemory.upsert({
        where: { contactId_factKey: { contactId: fam.rootId, factKey: it.key } },
        create: {
          orgId: input.orgId, contactId: fam.rootId, fact: it.fact, factKey: it.key,
          conversationId: input.conversationId, runId: input.runId, channelType: conv.channelType, createdAt: now, lastSeenAt: now,
        },
        update: { lastSeenAt: now, timesSeen: { increment: 1 } },
      });
    }
    // Giữ tối đa perContact điều mới nhất.
    const old = await db.contactMemory.findMany({
      where: { orgId: input.orgId, contactId: fam.rootId },
      orderBy: [{ lastSeenAt: 'desc' }, { createdAt: 'desc' }],
      skip: MEMORY_LIMITS.perContact,
      select: { id: true },
    });
    if (old.length) await db.contactMemory.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    return items.length;
  } catch (err) {
    logger.warn({ err: (err as Error)?.message }, '[contact-memory] không ghi được trí nhớ khách');
    return 0;
  }
}

/** Trí nhớ đưa vào ngữ cảnh AI: 10 điều mới nhất của cả gia đình hồ sơ. Tắt hoặc lỗi → []. */
export async function loadMemoryForAi(orgId: string, familyIds: string[], deps: { db?: Db } = {}): Promise<string[]> {
  const db = deps.db ?? prisma;
  if (!familyIds.length) return [];
  try {
    if (!(await memoryEnabled(db, orgId))) return [];
    const rows = await db.contactMemory.findMany({
      where: { orgId, contactId: { in: familyIds } },
      orderBy: [{ lastSeenAt: 'desc' }, { createdAt: 'desc' }],
      take: MEMORY_LIMITS.toAi,
      select: { fact: true },
    });
    return rows.map((r) => r.fact);
  } catch (err) {
    logger.warn({ err: (err as Error)?.message }, '[contact-memory] không đọc được trí nhớ khách');
    return [];
  }
}

export class MemoryError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Màn Hồ sơ khách: trí nhớ của khách (cả gia đình hồ sơ). */
export async function listContactMemory(user: { orgId: string }, contactId: string, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const fam = await familyOf(db, user.orgId, contactId);
  if (!fam) throw new MemoryError(404, 'Không tìm thấy khách');
  const [enabled, items] = await Promise.all([
    memoryEnabled(db, user.orgId),
    db.contactMemory.findMany({
      where: { orgId: user.orgId, contactId: { in: fam.ids } },
      orderBy: [{ lastSeenAt: 'desc' }, { createdAt: 'desc' }],
      take: MEMORY_LIMITS.perContact * 2,
      select: { id: true, fact: true, channelType: true, timesSeen: true, createdAt: true, lastSeenAt: true },
    }),
  ]);
  return { enabled, items, toAi: MEMORY_LIMITS.toAi };
}

/** Xoá thật một điều (memoryId) hoặc cả trí nhớ của khách (memoryId null). Ghi nhật ký (không ghi nội dung). */
export async function forgetContactMemory(
  user: { id: string; orgId: string },
  contactId: string,
  memoryId: string | null,
  deps: { db?: Db } = {},
): Promise<{ deleted: number }> {
  const db = deps.db ?? prisma;
  const fam = await familyOf(db, user.orgId, contactId);
  if (!fam) throw new MemoryError(404, 'Không tìm thấy khách');
  const r = await db.contactMemory.deleteMany({
    where: { orgId: user.orgId, contactId: { in: fam.ids }, ...(memoryId ? { id: memoryId } : {}) },
  });
  if (memoryId && r.count === 0) throw new MemoryError(404, 'Không tìm thấy điều cần xoá');
  logActivity({
    orgId: user.orgId, userId: user.id, action: 'contact_memory_delete', entityType: 'contact', entityId: fam.rootId,
    details: { all: !memoryId, count: r.count },
  });
  return { deleted: r.count };
}
