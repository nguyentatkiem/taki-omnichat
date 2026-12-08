/**
 * omni-report.ts — TAKI OmniChat: số liệu trang Báo cáo (B9). Mọi ngày tính theo giờ Việt Nam.
 *
 * Định nghĩa (ghi rõ để không ai hiểu nhầm số):
 * - Hội thoại trong ngày: số hội thoại có ít nhất 1 tin KHÁCH gửi trong ngày đó (mọi kênh).
 * - AI tự xử lý: trong các hội thoại đó, phần trăm hội thoại AI đã gửi trả lời trong ngày VÀ không có lượt chuyển người
 *   nào được tạo trong ngày. Chạy bóng / nháp chưa gửi không tính là AI xử lý.
 * - Thời gian phản hồi đầu: mỗi hội thoại mỗi ngày, từ tin khách đầu tiên tới tin trả lời đầu tiên sau nó (người hoặc AI,
 *   trong 24 giờ). Lấy trung vị, để vài ca để quá đêm không kéo lệch cả số.
 * - Đơn chốt từ chat: đơn nháp (từ AI hoặc trợ lý AI) được nhân viên bấm xác nhận trong khoảng ngày.
 * - Nhân viên: hội thoại đã trả lời, số lượt nhận từ AI (chuyển người giao cho họ), trung vị phản hồi đầu khi họ là người
 *   trả lời đầu, đơn họ xác nhận.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { HANDOFF_REASON_VI } from '../agent-bridge/agent-handoff.js';
import { CHANNEL_LABEL } from '../channels/ingest-validate.js';

type Db = typeof prisma;
const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
export const MAX_RANGE_DAYS = 31;
export const DEFAULT_RANGE_DAYS = 7;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export class ReportRangeError extends Error {
  status = 400;
}

/** Ngày VN (YYYY-MM-DD) của một thời điểm. Thuần. */
export function vnDay(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** 00:00 giờ VN của ngày `ymd` → mốc UTC. Thuần. */
export function vnStart(ymd: string): Date {
  return new Date(Date.parse(`${ymd}T00:00:00.000Z`) - VN_OFFSET_MS);
}

/** Khoảng ngày từ query: mặc định 7 ngày tới hôm nay; sai định dạng / ngược / quá 31 ngày → lỗi 400. Thuần. */
export function resolveRange(q: { from?: string; to?: string }, now: Date): { from: string; to: string; days: string[] } {
  const to = q.to ?? vnDay(now);
  const from = q.from ?? vnDay(new Date(vnStart(to).getTime() - (DEFAULT_RANGE_DAYS - 1) * DAY_MS + VN_OFFSET_MS));
  if (!YMD.test(from) || !YMD.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw new ReportRangeError('Ngày dạng YYYY-MM-DD');
  const n = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
  if (n < 1) throw new ReportRangeError('Ngày bắt đầu phải trước ngày kết thúc');
  if (n > MAX_RANGE_DAYS) throw new ReportRangeError(`Tối đa ${MAX_RANGE_DAYS} ngày`);
  const days = Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * DAY_MS).toISOString().slice(0, 10));
  return { from, to, days };
}

/** Một dòng (hội thoại × ngày) lấy từ CSDL. */
export interface ConvDayRow {
  day: string;
  channel: string;
  aiSent: boolean;
  handoff: boolean;
  /** Giây từ tin khách đầu tới tin trả lời đầu; null = chưa trả lời trong 24 giờ. */
  firstResponseSec: number | null;
  /** Ai trả lời đầu: id nhân viên, 'ai', hoặc null. */
  firstResponder: string | null;
}

export interface StaffRow { userId: string; name: string; handled: number; fromAi: number; orders: number }

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);

/** Ghép số liệu thô → dữ liệu trang Báo cáo. Thuần (test được). */
export function buildOmniReport(input: {
  range: { from: string; to: string; days: string[] };
  today: string;
  rows: ConvDayRow[];
  orders: number;
  staff: StaffRow[];
  reasons: Array<{ reason: string; count: number }>;
}) {
  const { range, rows } = input;
  const channels = [...new Set(rows.map((r) => r.channel))].sort((a, b) =>
    rows.filter((r) => r.channel === b).length - rows.filter((r) => r.channel === a).length || a.localeCompare(b));
  const byDay = range.days.map((day) => {
    const dayRows = rows.filter((r) => r.day === day);
    const ai = dayRows.filter((r) => r.aiSent && !r.handoff).length;
    return {
      day,
      total: dayRows.length,
      byChannel: Object.fromEntries(channels.map((c) => [c, dayRows.filter((r) => r.channel === c).length])),
      aiHandled: ai,
      aiRate: pct(ai, dayRows.length),
    };
  });
  const aiAll = rows.filter((r) => r.aiSent && !r.handoff).length;
  const rated = byDay.filter((d) => d.aiRate !== null);
  const responses = rows.map((r) => r.firstResponseSec).filter((x): x is number => x !== null);
  const staffResp = (id: string) => median(rows.filter((r) => r.firstResponder === id && r.firstResponseSec !== null).map((r) => r.firstResponseSec as number));
  const reasonsTotal = input.reasons.reduce((s, r) => s + r.count, 0);
  return {
    range: { from: range.from, to: range.to, days: range.days.length },
    kpi: {
      conversationsToday: rows.filter((r) => r.day === input.today).length,
      conversations: rows.length,
      aiRate: pct(aiAll, rows.length),
      firstResponseSec: median(responses),
      ordersFromChat: input.orders,
    },
    channels: channels.map((c) => ({ type: c, label: CHANNEL_LABEL[c] ?? c })),
    byDay,
    aiTrend: rated.length >= 2 ? { from: rated[0].aiRate, to: rated[rated.length - 1].aiRate, days: range.days.length } : null,
    staff: input.staff
      .map((s) => ({ ...s, firstResponseSec: staffResp(s.userId) }))
      .filter((s) => s.handled || s.fromAi || s.orders)
      .sort((a, b) => b.handled - a.handled || b.fromAi - a.fromAi || a.name.localeCompare(b.name)),
    handoffReasons: input.reasons
      .filter((r) => r.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
      .map((r) => ({ reason: r.reason, label: (HANDOFF_REASON_VI as Record<string, string>)[r.reason] ?? r.reason, count: r.count })),
    handoffTotal: reasonsTotal,
  };
}

export type OmniReport = ReturnType<typeof buildOmniReport>;

/** Đọc CSDL rồi ghép. Chỉ đọc trong tổ chức của người xem. */
export async function getOmniReport(orgId: string, q: { from?: string; to?: string }, deps: { db?: Db; now?: () => Date } = {}): Promise<OmniReport> {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const range = resolveRange(q, now);
  const start = vnStart(range.from);
  const end = new Date(vnStart(range.to).getTime() + DAY_MS);

  // Hội thoại × ngày VN có tin khách. sent_at lưu UTC (timestamp không múi giờ).
  const raw = await db.$queryRaw<Array<{
    day: string; channel: string; ai_sent: boolean; handoff: boolean; first_resp_sec: number | null; first_responder: string | null;
  }>>(Prisma.sql`
    WITH inbound AS (
      SELECT m.conversation_id,
             to_char((m.sent_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day,
             MIN(m.sent_at) AS first_in,
             COALESCE(MAX(m.channel_type), MAX(c.channel_type), 'zalo_personal') AS channel
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.org_id = ${orgId} AND m.sender_type = 'contact' AND m.is_deleted = false
        AND m.sent_at >= ${start} AND m.sent_at < ${end}
      GROUP BY m.conversation_id, day
    )
    SELECT i.day, i.channel,
      EXISTS (SELECT 1 FROM messages o WHERE o.conversation_id = i.conversation_id AND o.origin = 'ai' AND o.sender_type = 'self'
              AND to_char((o.sent_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') = i.day) AS ai_sent,
      EXISTS (SELECT 1 FROM handoffs h WHERE h.conversation_id = i.conversation_id
              AND to_char((h.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') = i.day) AS handoff,
      r.sec AS first_resp_sec, r.who AS first_responder
    FROM inbound i
    LEFT JOIN LATERAL (
      SELECT EXTRACT(EPOCH FROM (o.sent_at - i.first_in))::int AS sec,
             CASE WHEN o.origin = 'ai' THEN 'ai' ELSE o.replied_by_user_id END AS who
      FROM messages o
      WHERE o.conversation_id = i.conversation_id AND o.sender_type = 'self' AND o.is_deleted = false
        AND o.sent_at >= i.first_in AND o.sent_at < i.first_in + interval '24 hours'
      ORDER BY o.sent_at ASC LIMIT 1
    ) r ON true
  `);
  const rows: ConvDayRow[] = raw.map((r) => ({
    day: r.day, channel: r.channel, aiSent: r.ai_sent, handoff: r.handoff,
    firstResponseSec: r.first_resp_sec === null ? null : Number(r.first_resp_sec), firstResponder: r.first_responder,
  }));

  const [orders, reasons, users, handled, fromAi, staffOrders] = await Promise.all([
    db.agentAction.count({ where: { orgId, tool: 'draft_order', status: 'confirmed', decidedAt: { gte: start, lt: end } } }),
    db.handoff.groupBy({ by: ['reason'], where: { orgId, createdAt: { gte: start, lt: end } }, _count: { _all: true } }),
    db.user.findMany({ where: { orgId }, select: { id: true, fullName: true } }),
    db.$queryRaw<Array<{ user_id: string; n: bigint }>>(Prisma.sql`
      SELECT m.replied_by_user_id AS user_id, COUNT(DISTINCT m.conversation_id) AS n
      FROM messages m JOIN conversations c ON c.id = m.conversation_id
      WHERE c.org_id = ${orgId} AND m.sender_type = 'self' AND m.replied_by_user_id IS NOT NULL AND m.sent_at >= ${start} AND m.sent_at < ${end}
      GROUP BY m.replied_by_user_id`),
    db.handoff.groupBy({ by: ['toUserId'], where: { orgId, createdAt: { gte: start, lt: end }, toUserId: { not: null } }, _count: { _all: true } }),
    db.agentAction.groupBy({ by: ['decidedBy'], where: { orgId, tool: 'draft_order', status: 'confirmed', decidedAt: { gte: start, lt: end } }, _count: { _all: true } }),
  ]);
  const count = <T extends { _count: { _all: number } }>(list: T[], key: (x: T) => string | null, id: string) =>
    list.find((x) => key(x) === id)?._count._all ?? 0;
  const staff: StaffRow[] = users.map((u) => ({
    userId: u.id,
    name: u.fullName || 'Nhân viên',
    handled: Number(handled.find((h) => h.user_id === u.id)?.n ?? 0),
    fromAi: count(fromAi, (x) => x.toUserId, u.id),
    orders: count(staffOrders, (x) => x.decidedBy, u.id),
  }));

  return buildOmniReport({
    range,
    today: vnDay(now),
    rows,
    orders,
    staff,
    reasons: reasons.map((r) => ({ reason: r.reason, count: r._count._all })),
  });
}
