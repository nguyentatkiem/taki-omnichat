/**
 * digest.ts — Lô 8 (09/12/2026): trợ lý tổng kết — bản tin gửi trong app (Sếp chốt 09/12: "gửi app", không Telegram).
 *
 * Ba loại, giờ Việt Nam:
 *  - morning  08:00 hằng ngày: tổng kết HÔM QUA + việc đang treo lúc sáng;
 *  - evening  18:00 hằng ngày: tổng kết HÔM NAY tới lúc tạo;
 *  - weekly   08:00 thứ Hai: 7 ngày tuần trước, so với tuần trước nữa.
 *
 * Số lấy từ getAdminOverview (cùng nguồn Tổng quan quản trị) — viết lời bằng khuôn cố định, KHÔNG gọi model: không có số
 * bịa, không tốn tiền. Mỗi (tổ chức, loại, ngày) chỉ một bản (khoá duy nhất) — lịch quét 10 phút/lần, máy chủ tắt lúc
 * đúng giờ thì bật lại vẫn tạo bù trong ngày. Chủ và quản trị thấy trên chuông thông báo + trang /ban-tin.
 */
import cron from 'node-cron';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { getAdminOverview, type AdminOverview } from './admin-overview.js';
import { vnDay } from './omni-report.js';

type Db = typeof prisma;

export const DIGEST_KINDS = ['morning', 'evening', 'weekly'] as const;
export type DigestKind = (typeof DIGEST_KINDS)[number];
export const DIGEST_KIND_VI: Record<DigestKind, string> = { morning: 'Bản tin sáng', evening: 'Bản tin chiều', weekly: 'Bản tin tuần' };

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd) + n * DAY_MS).toISOString().slice(0, 10);
const ddmm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

export interface DigestPeriod {
  kind: DigestKind; periodKey: string; from: string; to: string;
  /** Giờ hẹn gửi (lịch). Bản có sẵn tạo TRƯỚC giờ này (bấm tạo tay sớm) được làm lại cho đủ số. */
  dueAt?: Date;
}
const vnAt = (ymd: string, hour: number) => new Date(Date.parse(`${ymd}T00:00:00.000Z`) - VN_OFFSET_MS + hour * 3_600_000);

/** Bản tin nào đã tới giờ ở thời điểm `now` (chỉ của ngày hôm nay, giờ VN). Thuần. */
export function dueDigests(now: Date): DigestPeriod[] {
  const today = vnDay(now);
  const vn = new Date(now.getTime() + VN_OFFSET_MS);
  const hour = vn.getUTCHours();
  const out: DigestPeriod[] = [];
  if (hour >= 8) out.push({ kind: 'morning', periodKey: today, from: addDays(today, -1), to: addDays(today, -1), dueAt: vnAt(today, 8) });
  if (hour >= 18) out.push({ kind: 'evening', periodKey: today, from: today, to: today, dueAt: vnAt(today, 18) });
  if (hour >= 8 && vn.getUTCDay() === 1) out.push({ kind: 'weekly', periodKey: today, from: addDays(today, -7), to: addDays(today, -1), dueAt: vnAt(today, 8) });
  return out;
}

/** Khoảng để tạo tay ("Tạo ngay"): sáng = hôm qua, chiều = hôm nay, tuần = 7 ngày trước hôm nay. Thuần. */
export function periodFor(kind: DigestKind, now: Date): DigestPeriod {
  const today = vnDay(now);
  if (kind === 'morning') return { kind, periodKey: today, from: addDays(today, -1), to: addDays(today, -1) };
  if (kind === 'evening') return { kind, periodKey: today, from: today, to: today };
  return { kind, periodKey: today, from: addDays(today, -7), to: addDays(today, -1) };
}

export interface DigestItem { text: string; tone?: 'danger' | 'warning' | 'good' | 'info'; to?: string }
export interface DigestSection { title: string; items: DigestItem[] }
export interface DigestBody { title: string; headline: string; sections: DigestSection[] }

const nf = new Intl.NumberFormat('vi-VN');
const n = (x: number) => nf.format(x);
const pctText = (x: number | null) => (x == null ? 'chưa có số' : `${nf.format(x)}%`);
const usdText = (x: number) => (x === 0 ? '$0' : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(2)}`);

/** "↑ 12 so với tuần trước" — chỉ khi có kỳ trước. Thuần. */
function delta(cur: number, prev: number | undefined, unit = '', label = 'tuần trước'): string {
  if (prev === undefined) return '';
  const d = Math.round((cur - prev) * 10) / 10;
  if (d === 0) return ` (bằng ${label})`;
  return ` (${d > 0 ? '↑' : '↓'} ${nf.format(Math.abs(d))}${unit} so với ${label})`;
}

const inboundOf = (o: AdminOverview) => o.channels.reduce((a, c) => a + c.inbound, 0);
const failedOf = (o: AdminOverview) => o.channels.reduce((a, c) => a + c.failed, 0);

/**
 * Hàm thuần: số của kỳ (và kỳ trước, với bản tin tuần) → nội dung bản tin.
 * Không nhắc tên khách, không nội dung tin nhắn — chỉ số và tên kênh / tên nhân viên.
 */
export function buildDigest(input: {
  period: DigestPeriod;
  cur: AdminOverview;
  prev?: AdminOverview;
  pendingLessons: number;
}): DigestBody {
  const { period: p, cur, prev } = input;
  const when = p.kind === 'morning' ? `hôm qua ${ddmm(p.from)}` : p.kind === 'evening' ? `hôm nay ${ddmm(p.from)}` : `${ddmm(p.from)}–${ddmm(p.to)}`;
  const title = `${DIGEST_KIND_VI[p.kind]} ${ddmm(p.periodKey)} · ${when}`;
  const inbound = inboundOf(cur);
  const lead = p.kind === 'morning' ? 'Hôm qua' : p.kind === 'evening' ? 'Hôm nay tới giờ' : 'Tuần trước';
  const headline = inbound === 0 && cur.customers.newTotal === 0
    ? `${lead} chưa có khách nhắn tin.`
    : `${lead}: ${n(inbound)} tin khách, ${n(cur.customers.newTotal)} khách mới, ${n(cur.customers.orders)} đơn chốt từ chat. AI tự gửi ${pctText(cur.ai.autoSentPct)} lượt trả lời.`;

  // 1. Cần để ý (trạng thái lúc tạo bản tin)
  const attention: DigestItem[] = cur.alerts
    .filter((a) => a.level !== 'ok')
    .map((a) => ({ text: a.text, tone: a.level === 'danger' ? 'danger' : a.level === 'warning' ? 'warning' : 'info', ...(a.to ? { to: a.to } : {}) }));
  if (input.pendingLessons > 0) {
    attention.push({ text: `${n(input.pendingLessons)} đề xuất bài học cho AI chờ duyệt`, tone: 'info', to: '/settings/crm/ai?muc=lessons' });
  }
  if (!attention.length) attention.push({ text: 'Không có việc gì cần xử lý gấp', tone: 'good' });

  // 2. Số chính (bản tin tuần có so sánh)
  const prevIn = prev ? inboundOf(prev) : undefined;
  const numbers: DigestItem[] = [
    { text: `Tin khách gửi tới: ${n(inbound)}${delta(inbound, prevIn)}` },
    { text: `Khách mới: ${n(cur.customers.newTotal)}${delta(cur.customers.newTotal, prev?.customers.newTotal)}` },
    { text: `Đơn chốt từ chat: ${n(cur.customers.orders)}${delta(cur.customers.orders, prev?.customers.orders)}` },
    {
      text: `AI tự gửi: ${pctText(cur.ai.autoSentPct)} (${n(cur.ai.autoSent)}/${n(cur.ai.runs)} lượt)`
        + (prev && cur.ai.autoSentPct != null && prev.ai.autoSentPct != null ? delta(cur.ai.autoSentPct, prev.ai.autoSentPct, ' điểm') : ''),
    },
    { text: `Chuyển cho người: ${n(cur.ai.handoffsInRange)} lần${delta(cur.ai.handoffsInRange, prev?.ai.handoffsInRange)}` },
    { text: `Chi phí AI: ${usdText(cur.cost.totalUsd)}${cur.cost.perReplyUsd != null ? ` (≈ ${usdText(cur.cost.perReplyUsd)} mỗi lượt trả lời)` : ''}` },
  ];

  // 3. Kênh: 3 kênh nhiều tin nhất + kênh có tin gửi lỗi
  const channels: DigestItem[] = cur.channels.filter((c) => c.inbound > 0).slice(0, 3)
    .map((c) => ({ text: `${c.name} (${c.label}): ${n(c.inbound)} tin vào, ${n(c.outbound)} tin ra` }));
  if (failedOf(cur) > 0) {
    for (const c of cur.channels.filter((x) => x.failed > 0)) channels.push({ text: `${c.name}: ${n(c.failed)} tin gửi lỗi`, tone: 'warning', to: '/settings/channels/overview' });
  }

  // 4. Đội ngũ
  const team: DigestItem[] = cur.team.staff.filter((s) => s.handled > 0 || s.open > 0).slice(0, 5)
    .map((s) => ({ text: `${s.name}: trả lời ${n(s.handled)} hội thoại${s.open ? `, đang giữ ${n(s.open)} việc` : ''}${s.overdue ? `, ${n(s.overdue)} quá hạn` : ''}`, ...(s.overdue ? { tone: 'warning' as const } : {}) }));
  if (cur.team.unassigned > 0) team.push({ text: `${n(cur.team.unassigned)} việc chuyển người chưa giao ai`, tone: 'warning', to: '/chat' });

  // 5. AI học được gì
  const l = cur.learning;
  const learning: DigestItem[] = [];
  if (l.counts.reviewed > 0) {
    learning.push({ text: `Nhân viên xử lý ${n(l.counts.reviewed)} nháp AI: gửi nguyên văn ${pctText(l.rates.verbatimPct)}, phải sửa ${pctText(l.rates.editedPct)}, bỏ ${pctText(l.rates.dismissedPct)}` });
    if (l.topDismissReason) learning.push({ text: `Lý do bỏ nháp nhiều nhất: ${l.topDismissReason.label} (${n(l.topDismissReason.count)} lần)` });
  }
  const guard = cur.ai.guardHits.slice(0, 2);
  if (guard.length) learning.push({ text: `AI suýt nói sai nhưng đã bị chặn: ${guard.map((g) => `${g.label.toLowerCase()} ${n(g.count)} lần`).join(', ')}` });
  if (!learning.length) learning.push({ text: 'Chưa có nháp AI nào được nhân viên xử lý trong kỳ này' });

  const sections: DigestSection[] = [
    { title: 'Cần để ý (lúc gửi bản tin)', items: attention },
    { title: p.kind === 'weekly' ? 'Số chính, so với tuần trước' : 'Số chính', items: numbers },
    ...(channels.length ? [{ title: 'Kênh', items: channels }] : []),
    ...(team.length ? [{ title: 'Đội ngũ', items: team }] : []),
    { title: 'AI học được gì', items: learning },
  ];
  return { title, headline, sections };
}

/**
 * Tạo một bản tin, idempotent theo (tổ chức, loại, ngày):
 *  - đã có và tạo sau giờ hẹn → trả bản đó (created=false);
 *  - đã có nhưng tạo trước giờ hẹn, hoặc `refresh` (bấm "Tạo ngay") → làm lại số, đặt lại "chưa đọc" (created=true).
 */
export async function generateDigest(orgId: string, period: DigestPeriod, deps: { db?: Db; now?: () => Date; refresh?: boolean } = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const key = { orgId_kind_periodKey: { orgId, kind: period.kind, periodKey: period.periodKey } };
  const existing = await db.aiDigest.findUnique({ where: key });
  const stale = !!existing && (deps.refresh || (period.dueAt !== undefined && existing.createdAt < period.dueAt));
  if (existing && !stale) return { digest: existing, created: false };
  const [cur, prev, pendingLessons] = await Promise.all([
    getAdminOverview(orgId, { from: period.from, to: period.to }, { db, now: () => now }),
    period.kind === 'weekly' ? getAdminOverview(orgId, { from: addDays(period.from, -7), to: addDays(period.to, -7) }, { db, now: () => now }) : Promise.resolve(undefined),
    db.aiLesson.count({ where: { orgId, status: 'proposed' } }),
  ]);
  const body = buildDigest({ period, cur, prev, pendingLessons });
  const content = {
    fromDay: period.from, toDay: period.to, title: body.title, headline: body.headline,
    sections: body.sections as unknown as object, readBy: [], createdAt: now,
  };
  if (existing) return { digest: await db.aiDigest.update({ where: { id: existing.id }, data: content }), created: true };
  try {
    const digest = await db.aiDigest.create({ data: { orgId, kind: period.kind, periodKey: period.periodKey, ...content } });
    return { digest, created: true };
  } catch (err) {
    // Hai lượt quét cùng lúc: bên sau đụng khoá duy nhất → lấy bản đã có.
    const again = await db.aiDigest.findUnique({ where: key });
    if (again) return { digest: again, created: false };
    throw err;
  }
}

/** Tổ chức đáng gửi bản tin: có tin nhắn trong 14 ngày qua. */
async function activeOrgIds(db: Db, now: Date): Promise<string[]> {
  const rows = await db.conversation.findMany({
    where: { lastMessageAt: { gte: new Date(now.getTime() - 14 * DAY_MS) } },
    distinct: ['orgId'],
    select: { orgId: true },
  });
  return rows.map((r) => r.orgId);
}

/** Một lượt quét: tạo các bản tin đã tới giờ mà chưa có. Trả số bản mới. */
export async function runDigestSweep(deps: { db?: Db; now?: () => Date; emit?: (orgId: string, ev: string, p: unknown) => void } = {}): Promise<number> {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const due = dueDigests(now);
  if (!due.length) return 0;
  let made = 0;
  for (const orgId of await activeOrgIds(db, now)) {
    for (const p of due) {
      try {
        const r = await generateDigest(orgId, p, { db, now: () => now });
        if (r.created) {
          made++;
          deps.emit?.(orgId, 'digest:new', { id: r.digest.id, kind: p.kind, title: r.digest.title });
        }
      } catch (err) {
        logger.error(`[digest] không tạo được ${p.kind} ${p.periodKey} cho ${orgId}:`, err);
      }
    }
  }
  return made;
}

/** Lịch: quét mỗi 10 phút (bù được khi máy chủ tắt đúng giờ). */
export function startDigestCron(emit?: (orgId: string, ev: string, p: unknown) => void): void {
  const tick = () => runDigestSweep({ emit }).then((k) => { if (k) logger.info(`[digest] đã tạo ${k} bản tin`); }).catch((err) => logger.error('[digest] quét lỗi:', err));
  cron.schedule('*/10 * * * *', tick);
  setTimeout(tick, 30_000).unref();
  logger.info('[digest] lịch bản tin 08:00 / 18:00 / thứ Hai đã bật (quét 10 phút/lần)');
}

// ── Đọc ──

export interface DigestRow {
  id: string; kind: string; periodKey: string; fromDay: string; toDay: string; title: string; headline: string;
  sections: unknown; readBy: unknown; createdAt: Date;
}
const readByOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function digestView(d: DigestRow, userId: string) {
  return {
    id: d.id, kind: d.kind, kindLabel: DIGEST_KIND_VI[d.kind as DigestKind] ?? d.kind, periodKey: d.periodKey, from: d.fromDay, to: d.toDay,
    title: d.title, headline: d.headline, sections: d.sections as DigestSection[], createdAt: d.createdAt.toISOString(),
    read: readByOf(d.readBy).includes(userId),
  };
}

export async function listDigests(user: { id: string; orgId: string }, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const rows = await db.aiDigest.findMany({ where: { orgId: user.orgId }, orderBy: { createdAt: 'desc' }, take: 60 });
  return { items: rows.map((r) => digestView(r, user.id)) };
}

/** Một bản tin + đánh dấu người này đã đọc. null = không có. */
export async function readDigest(user: { id: string; orgId: string }, id: string, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const d = await db.aiDigest.findFirst({ where: { id, orgId: user.orgId } });
  if (!d) return null;
  const readBy = readByOf(d.readBy);
  if (!readBy.includes(user.id)) {
    await db.aiDigest.update({ where: { id: d.id }, data: { readBy: [...readBy, user.id].slice(-200) } });
  }
  return digestView({ ...d, readBy: [...readBy, user.id] }, user.id);
}

/** Bản tin mới nhất (24 giờ) người này chưa đọc — cho chuông thông báo. */
export async function unreadDigest(user: { id: string; orgId: string }, deps: { db?: Db; now?: () => Date } = {}) {
  const db = deps.db ?? prisma;
  const now = (deps.now ?? (() => new Date()))();
  const rows = await db.aiDigest.findMany({
    where: { orgId: user.orgId, createdAt: { gte: new Date(now.getTime() - DAY_MS) } },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  const d = rows.find((r) => !readByOf(r.readBy).includes(user.id));
  return d ? digestView(d, user.id) : null;
}

