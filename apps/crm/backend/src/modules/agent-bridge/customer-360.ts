/**
 * customer-360.ts — TAKI OmniChat lô 2c (ảnh B1, cột 3 "Khách 360"): hồ sơ gọn của khách trong hội thoại đang mở.
 *
 *   GET /api/v1/conversations/:id/customer-360   (đăng ký ở conversation-ai-routes.ts)
 *
 * Trả: tên, nhiệt độ lead + điểm, kênh liên hệ đã gộp (danh tính của cả "gia đình hồ sơ"), SĐT đã che,
 * thông tin (nguồn, ngành, quy mô), người phụ trách, dòng thời gian từ dữ liệu thật (tin đầu mỗi kênh,
 * kết bạn Zalo, lịch hẹn). Không bịa mốc nào: thiếu dữ liệu thì không có dòng đó.
 * Phạm vi: đúng luật danh sách chat (member chỉ nick / kênh được cấp).
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { AgentBridgeError } from './agent-bridge.js';
import type { StaffUser } from './agent-handoff.js';
import { conversationScope } from './conversation-ai.js';
import { maskPhone } from '../channels/merge-suggestion-routes.js';

export type Temperature = 'hot' | 'warm' | 'cold';

export const CHANNEL_LABEL_VI: Record<string, string> = {
  zalo_personal: 'Zalo', zalo_oa: 'Zalo OA', zalo: 'Zalo', messenger: 'Messenger', instagram: 'Instagram',
  whatsapp: 'WhatsApp', telegram: 'Telegram', email: 'Email', webchat: 'Chat website',
  tiktok_shop: 'TikTok Shop', shopee: 'Shopee', lazada: 'Lazada', phone: 'Điện thoại',
};
export const channelLabel = (t: string | null | undefined) => (t ? CHANNEL_LABEL_VI[t] ?? t : 'Kênh khác');

/** Nhiệt độ lead: ưu tiên nhãn người / AI đã ghi trong metadata, không có thì suy từ điểm. Thuần. */
export function temperatureOf(metadata: unknown, leadScore: number): Temperature {
  const t = (metadata as Record<string, unknown> | null)?.temperature;
  if (t === 'hot' || t === 'warm' || t === 'cold') return t;
  if (leadScore >= 80) return 'hot';
  if (leadScore >= 50) return 'warm';
  return 'cold';
}

function metaText(metadata: unknown, ...keys: string[]): string | null {
  const m = (metadata ?? {}) as Record<string, unknown>;
  for (const k of keys) {
    const v = m[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 120);
    if (typeof v === 'number') return String(v);
  }
  return null;
}

export interface TimelineItem { at: string; kind: 'first_message' | 'friend' | 'appointment' | 'source'; text: string }

/** Gộp các mốc, bỏ trùng, xếp cũ → mới, giữ 8 mốc gần nhất. Thuần. */
export function buildTimeline(items: Array<{ at: Date | null | undefined; kind: TimelineItem['kind']; text: string }>): TimelineItem[] {
  const seen = new Set<string>();
  const out: TimelineItem[] = [];
  for (const it of items) {
    if (!it.at || Number.isNaN(it.at.getTime())) continue;
    const key = `${it.kind}|${it.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ at: it.at.toISOString(), kind: it.kind, text: it.text });
  }
  out.sort((a, b) => a.at.localeCompare(b.at));
  return out.slice(-8);
}

/** docId các tài liệu AI đã dựa vào, lượt mới trước, không trùng, tối đa `max`. Thuần. */
export function recentDocIds(runs: Array<{ sources: unknown }>, max = 3): string[] {
  const out: string[] = [];
  for (const r of runs) {
    if (!Array.isArray(r.sources)) continue;
    for (const x of r.sources) {
      const id = x && typeof x === 'object' ? (x as { docId?: unknown }).docId : null;
      if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Mục "Chính sách liên quan" (cột Khách 360): tài liệu đang dùng mà AI đã trích trong hội thoại này. */
async function relatedDocs(orgId: string, conversationId: string) {
  const runs = await prisma.agentRun.findMany({
    where: { orgId, conversationId },
    select: { sources: true },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  const ids = recentDocIds(runs);
  if (!ids.length) return [];
  const docs = await prisma.knowledgeDoc.findMany({ where: { orgId, id: { in: ids }, status: 'active' }, select: { id: true, title: true, kind: true } });
  return ids.map((id) => docs.find((d) => d.id === id)).filter((d): d is { id: string; title: string; kind: string } => !!d);
}

export async function customer360(conversationId: string, user: StaffUser) {
  const scope = await conversationScope(user);
  const conv = await prisma.conversation.findFirst({
    where: { AND: [scope, { id: conversationId }] },
    select: { id: true, orgId: true, contactId: true, threadType: true, channelType: true, zaloAccountId: true },
  });
  if (!conv) throw new AgentBridgeError(404, 'Không tìm thấy hội thoại');
  if (!conv.contactId || conv.threadType !== 'user') return { contact: null, channels: [], timeline: [], docs: [] };

  const own = await prisma.contact.findFirst({
    where: { id: conv.contactId, orgId: conv.orgId },
    select: {
      id: true, fullName: true, crmName: true, avatarUrl: true, phone: true, leadScore: true, source: true,
      metadata: true, firstContactDate: true, parentContactId: true, assignedUserId: true,
    },
  });
  if (!own) return { contact: null, channels: [], timeline: [], docs: [] };
  const rootId = own.parentContactId ?? own.id;
  const children = await prisma.contact.findMany({ where: { orgId: conv.orgId, parentContactId: rootId }, select: { id: true }, take: 50 });
  const familyIds = [...new Set([rootId, own.id, ...children.map((c) => c.id)])];

  const [identities, convs, friends, appts, assignee, docs] = await Promise.all([
    prisma.contactIdentity.findMany({
      where: { orgId: conv.orgId, contactId: { in: familyIds } },
      select: { channelType: true, displayName: true, verified: true },
      orderBy: { createdAt: 'asc' },
      take: 20,
    }),
    prisma.conversation.findMany({
      where: { AND: [scope, { contactId: { in: familyIds } }] },
      select: { id: true, channelType: true, zaloAccountId: true },
      take: 20,
    }),
    prisma.friend.findMany({
      where: { orgId: conv.orgId, contactId: { in: familyIds }, becameFriendAt: { not: null } },
      select: { becameFriendAt: true },
      orderBy: { becameFriendAt: 'asc' },
      take: 3,
    }),
    prisma.appointment.findMany({
      where: { contactId: { in: familyIds }, status: { not: 'cancelled' } },
      select: { appointmentDate: true, title: true },
      orderBy: { appointmentDate: 'desc' },
      take: 3,
    }),
    own.assignedUserId
      ? prisma.user.findFirst({ where: { id: own.assignedUserId, orgId: conv.orgId }, select: { id: true, fullName: true } })
      : Promise.resolve(null),
    relatedDocs(conv.orgId, conv.id),
  ]);

  // Tin đầu tiên của khách trên từng kênh
  const firsts = await Promise.all(convs.map(async (c) => {
    const m = await prisma.message.findFirst({
      where: { conversationId: c.id, senderType: 'contact', isDeleted: false },
      select: { sentAt: true },
      orderBy: { sentAt: 'asc' },
    });
    const ch = c.zaloAccountId ? 'zalo_personal' : c.channelType;
    return { at: m?.sentAt, kind: 'first_message' as const, text: `Nhắn ${channelLabel(ch)}` };
  }));

  const timeline = buildTimeline([
    ...(own.source && own.firstContactDate ? [{ at: own.firstContactDate, kind: 'source' as const, text: `Đến từ ${own.source}` }] : []),
    ...firsts,
    ...friends.map((f) => ({ at: f.becameFriendAt, kind: 'friend' as const, text: 'Kết bạn Zalo' })),
    ...appts.map((a) => ({ at: a.appointmentDate, kind: 'appointment' as const, text: `Lịch hẹn: ${(a.title ?? 'hẹn khách').slice(0, 60)}` })),
  ]);

  const channels = identities
    .filter((i) => i.channelType !== 'phone')
    .map((i) => ({ channelType: i.channelType, label: channelLabel(i.channelType), displayName: i.displayName, verified: i.verified }));
  const phoneMasked = maskPhone(own.phone);

  return {
    contact: {
      id: own.id,
      name: own.crmName || own.fullName || 'Khách',
      avatarUrl: own.avatarUrl,
      leadScore: own.leadScore,
      temperature: temperatureOf(own.metadata, own.leadScore),
      phoneMasked,
      source: own.source,
      industry: metaText(own.metadata, 'industry', 'nganh'),
      scale: metaText(own.metadata, 'scale', 'quyMo', 'employees'),
      assignee: assignee ? { id: assignee.id, name: assignee.fullName } : null,
    },
    channels,
    timeline,
    docs,
  };
}
