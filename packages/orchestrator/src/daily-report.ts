import { byId, getAppSetting, q, setAppSetting, type Row } from "@dotaka/db";
import { decryptSecret, logger } from "@dotaka/shared";
import { whitelistedAccounts } from "./ads.ts";
import { autopilotSettings } from "./autopilot.ts";
import { connectorForChannel } from "./connections.ts";
import { renderReportHtml } from "./daily-report-html.ts";
import { notifyTelegramChats, notifyTelegramDocument, sendTelegramDocumentToChat, sendTelegramToChat } from "./telegram-assistant.ts";

/**
 * Báo cáo vận hành hằng ngày (gửi Telegram 9:00): số liệu NGÀY HÔM TRƯỚC theo giờ Việt Nam.
 *  1. Sản lượng từng kênh (video / bài SEO web) so với KPI của Lái tự động, so với hôm kia, xu hướng 7 ngày.
 *  2. Chỉ số tự nhiên từng Trang: reach / lượt xem / view video / tương tác / like (+ bình luận/share của bài có mã thật), 7 ngày.
 *  3. Kết quả thu về: tin nhắn, khách tiềm năng, đơn hàng.
 *  4. Quảng cáo: chỉ tài khoản đang bật (whitelist), bản ghi mới nhất của từng quảng cáo trong ngày, 7 ngày.
 *  5. Phân tích + hướng tối ưu: luật cố định từ số liệu (không gọi AI → luôn gửi được, không tốn token).
 * collectDailyReport → số liệu; renderReportText → tin nhắn Telegram; renderReportHtml → file HTML đính kèm.
 */
const VN = 7 * 3600_000;
const TREND = 7;
export const fmt = (n: number) => Math.round(n).toLocaleString("vi-VN");
export const money = (n: number) => `${fmt(n)}đ`;
export const pct = (a: number, b: number) => (b > 0 ? `${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}%` : a > 0 ? "mới" : "—");

/** Ngày VN (YYYY-MM-DD) cách hôm nay `back` ngày + khoảng UTC tương ứng. */
export function reportDay(back: number, now = new Date()) {
  const d = new Date(now.getTime() + VN);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - back);
  const day = d.toISOString().slice(0, 10);
  return { day, from: new Date(d.getTime() - VN).toISOString(), to: new Date(d.getTime() - VN + 86_400_000).toISOString() };
}
type Range = ReturnType<typeof reportDay>;

export type Organic = { reach?: number; views?: number; videoViews?: number; engagement?: number; likes?: number; comments?: number; shares?: number; followers?: number; newFollows?: number };
export type Tone = "good" | "warn" | "bad" | "info";
export type AdRow = { name: string; campaign: string; account: string; spend: number; impressions: number; reach: number; clicks: number; results: number; tag?: "best" | "waste" | null };
export type Period = "day" | "week";
export type ReportData = {
  /** day: hôm qua so với hôm kia · week: 7 ngày (T2→CN tuần trước) so với 7 ngày trước đó. */
  period: Period; curWord: string; prevWord: string;
  bizName: string; day: string; dayLabel: string; generatedAt: string; days: string[];
  production: {
    rows: { name: string; kind: "video" | "seo"; done: number; kpi: number | null; prev: number; titles: string[] }[];
    totalVideo: number; totalSeo: number; kpiSum: number; kpiDone: number;
    trend: { video: number[]; seo: number[] };
  };
  channels: { name: string; measured: boolean; o: Organic; prev: Organic; reachSeries: (number | null)[]; viewSeries: (number | null)[] }[];
  results: { cur: Results; prev: Results };
  /** included: chỉ báo cáo TUẦN có mục quảng cáo (báo cáo ngày bỏ hẳn quảng cáo theo yêu cầu của Sếp). */
  /** Quảng cáo gộp theo TÀI KHOẢN: tổng các chiến dịch (campaigns = số chiến dịch gộp). rows chỉ để dựng ghi chú phân tích, không in từng quảng cáo ra báo cáo. */
  ads: { included: boolean; cur: AdTotals; prev: AdTotals; accounts: string[]; campaigns: number; rows: AdRow[]; trend: { spend: number[]; results: number[] } };
  notes: { tone: Tone; text: string }[];
};
type Results = { conversations: number; inbound: number; leads: number; orders: number; revenue: number };
type AdTotals = { spend: number; impressions: number; reach: number; clicks: number; results: number; count: number };

const curWordOf = (p: Period) => (p === "week" ? "tuần qua" : "hôm qua");
const short = (ch: Row) => (ch.platform === "website" ? `Web ${String(ch.external_id ?? ch.name).replace(/^https?:\/\//, "").replace(/\/$/, "")}` : String(ch.name).trim());

function postsIn(bizId: string, from: string, to: string) {
  return q.all<Row>(
    `SELECT p.channel_id, p.kind, p.title, p.external_id, p.published_at FROM post p WHERE p.biz_id = ? AND p.published_at >= ? AND p.published_at < ? AND COALESCE(p.simulated, 0) = 0 ORDER BY p.published_at`,
    bizId, from, to,
  );
}

/** Chỉ số Trang `len` ngày (mảng theo ngày, phần tử cuối = hôm qua). Mỗi chỉ số hỏi riêng: Meta bỏ dần chỉ số, 1 cái lỗi không làm mất cả báo cáo. */
async function pageSeries(ch: Row, first: Range, last: Range, len: number): Promise<Record<string, (number | null)[]> & { followers?: number } | null> {
  if (ch.platform !== "facebook" || !ch.secret_ciphertext) return null;
  let token: string;
  try { token = decryptSecret(ch.secret_ciphertext); } catch { return null; }
  const g = async (path: string, params: Record<string, string>) => {
    const j = (await (await fetch(`https://graph.facebook.com/v21.0/${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) })).json()) as any;
    if (j.error) throw new Error(j.error.message);
    return j;
  };
  const since = String(Math.floor(Date.parse(first.from) / 1000)), until = String(Math.floor(Date.parse(last.to) / 1000));
  const series = async (name: string): Promise<(number | null)[] | null> => {
    try {
      const vals: any[] = (await g(`${ch.external_id}/insights`, { metric: name, period: "day", since, until })).data?.[0]?.values ?? [];
      if (!vals.length) return null;
      const nums = vals.map((v) => (v?.value === undefined ? null : typeof v.value === "object" ? Object.values(v.value as Record<string, number>).reduce((a, b) => a + Number(b || 0), 0) : Number(v.value)));
      // Căn phải về đúng TREND ngày (Meta có thể trả thừa / thiếu 1 ngày ở mép).
      const out = nums.slice(-len);
      while (out.length < len) out.unshift(null);
      return out;
    } catch { return null; }
  };
  // Từ 2025 Meta bỏ page_impressions_unique → reach = người xem nội dung (page_total_media_view_unique).
  const keys = { reach: "page_total_media_view_unique", views: "page_media_view", videoViews: "page_video_views", engagement: "page_post_engagements", likes: "page_actions_post_reactions_total", newFollows: "page_daily_follows_unique" } as const;
  const entries = await Promise.all(Object.entries(keys).map(async ([k, m]) => [k, await series(m)] as const));
  const out: Record<string, (number | null)[]> & { followers?: number } = {};
  for (const [k, v] of entries) if (v) out[k] = v;
  if (!Object.keys(out).length) return null;
  try { out.followers = Number((await g(ch.external_id, { fields: "followers_count" })).followers_count ?? 0) || undefined; } catch { /* bỏ qua */ }
  return out;
}

/** Bình luận / share của các bài đăng hôm qua có mã bài thật (bài đăng qua Chrome thì không có mã). */
async function postTotals(ch: Row, posts: Row[]): Promise<Organic | null> {
  const real = posts.filter((p) => p.external_id && !String(p.external_id).startsWith("chrome:"));
  if (!real.length || !ch.secret_ciphertext) return null;
  const c = connectorForChannel(ch);
  if (!c.fetchPostMetrics) return null;
  const o: Organic = { comments: 0, shares: 0 };
  let n = 0;
  for (const p of real) {
    try {
      const m = await c.fetchPostMetrics({ externalId: String(p.external_id) } as any, "24h");
      o.comments! += m.comments ?? 0; o.shares! += m.shares ?? 0; n++;
    } catch { /* bài lỗi thì bỏ qua */ }
  }
  return n ? o : null;
}

/** Bản ghi mới nhất của từng quảng cáo trong mỗi ngày (đồng bộ chạy mỗi giờ → nhiều bản ghi/ngày), chỉ tài khoản đang bật. */
function adRows(bizId: string, fromDay: string, toDay: string) {
  return q.all<Row>(
    `SELECT m.day, m.metrics, a.name ad_name, c.name campaign, x.name account FROM metric_snapshot m
       JOIN ad a ON a.id = m.entity_id JOIN ad_account x ON x.id = a.ad_account_id LEFT JOIN campaign c ON c.id = a.campaign_id
      WHERE m.biz_id = ? AND m.entity_type = 'ad' AND m.day >= ? AND m.day <= ? AND x.whitelisted = 1
        AND m.captured_at = (SELECT MAX(captured_at) FROM metric_snapshot WHERE entity_id = m.entity_id AND day = m.day AND entity_type = 'ad')`,
    bizId, fromDay, toDay,
  ).map((r) => {
    const m = typeof r.metrics === "string" ? JSON.parse(r.metrics) : r.metrics ?? {};
    return { day: String(r.day), name: String(r.ad_name ?? ""), campaign: String(r.campaign ?? ""), account: String(r.account), spend: +m.spend || 0, impressions: +m.impressions || 0, reach: +m.reach || 0, clicks: +m.clicks || 0, results: +m.results || 0 };
  }).filter((a) => a.spend > 0 || a.impressions > 0);
}
const totals = (rows: AdRow[]): AdTotals => ({
  spend: rows.reduce((s, a) => s + a.spend, 0), impressions: rows.reduce((s, a) => s + a.impressions, 0), reach: rows.reduce((s, a) => s + a.reach, 0),
  clicks: rows.reduce((s, a) => s + a.clicks, 0), results: rows.reduce((s, a) => s + a.results, 0), count: rows.length,
});

function results(bizId: string, r: Range): Results {
  const n = (sql: string) => q.scalar<number>(sql, bizId, r.from, r.to) ?? 0;
  return {
    conversations: n("SELECT COUNT(*) FROM conversation WHERE biz_id = ? AND created_at >= ? AND created_at < ?"),
    inbound: n("SELECT COUNT(*) FROM message WHERE biz_id = ? AND direction = 'in' AND created_at >= ? AND created_at < ?"),
    leads: n("SELECT COUNT(*) FROM lead WHERE biz_id = ? AND created_at >= ? AND created_at < ?"),
    orders: n("SELECT COUNT(*) FROM orders WHERE biz_id = ? AND created_at >= ? AND created_at < ?"),
    revenue: n("SELECT COALESCE(SUM(total), 0) FROM orders WHERE biz_id = ? AND created_at >= ? AND created_at < ? AND status != 'cancelled'"),
  };
}

export const collectDailyReport = (bizId: string, now = new Date()) => collectReport(bizId, now, "day");

/** Gom số liệu cho 1 kỳ: N = 1 ngày (hôm qua) hoặc 7 ngày (tuần vừa qua), so với N ngày liền trước. */
/**
 * Kênh được đưa vào phần "Chỉ số từng kênh" (reach / lượt xem / tương tác) của báo cáo. Chưa đặt → mọi Trang đang bật (như trước).
 * Chọn theo MÃ kênh (không theo tên: tên Taki Life / Taki Daily từng có bản trùng đã gỡ).
 */
const CHANNELS_KEY = (bizId: string) => `reportChannels:${bizId}`;
export const reportChannelIds = (bizId: string): string[] | null => {
  const ids = getAppSetting<{ channelIds?: string[] }>(CHANNELS_KEY(bizId))?.channelIds;
  return ids?.length ? ids : null;
};
export const setReportChannelIds = (bizId: string, channelIds: string[]) => setAppSetting(CHANNELS_KEY(bizId), { channelIds });

/** Chỉ số tự nhiên từng Trang cho trang "Đo lường & Báo cáo": `days` ngày tính đến hôm qua (giờ VN) + kỳ trước để so sánh.
 *  Cùng nguồn với báo cáo Telegram (pageSeries, đúng các Trang đã chọn). Nhớ đệm 30 phút để mở trang không gọi Meta liên tục. */
export type PageInsight = {
  id: string; name: string; measured: boolean; followers?: number;
  reach: number; views: number; videoViews: number; engagement: number; likes: number; newFollows: number; prevReach: number; prevEngagement: number;
};
export type PageInsights = { days: string[]; pages: PageInsight[]; series: { day: string; reach: number; views: number; engagement: number }[]; fetchedAt: string };
const pageCache = new Map<string, { at: number; data: PageInsights }>();
export async function pageInsights(bizId: string, days: number, now = new Date(), fresh = false): Promise<PageInsights> {
  const key = `${bizId}:${days}`;
  const hit = pageCache.get(key);
  if (!fresh && hit && now.getTime() - hit.at < 30 * 60_000) return hit.data;
  const LEN = days * 2, first = reportDay(LEN, now), last = reportDay(1, now);
  const dayList = Array.from({ length: days }, (_, i) => reportDay(days - i, now).day);
  const only = reportChannelIds(bizId);
  const chans = q.all<Row>("SELECT * FROM channel WHERE biz_id = ? AND platform = 'facebook' AND enabled = 1 AND json_extract(meta, '$.removedAt') IS NULL ORDER BY name", bizId)
    .filter((c) => !only || only.includes(String(c.id)));
  const got = await Promise.all(chans.map(async (ch) => ({ ch, s: await pageSeries(ch, first, last, LEN).catch(() => null) })));
  const sum = (a: (number | null)[] | undefined, from: number, to: number) => (a ?? []).slice(from, to).reduce<number>((x, v) => x + (v ?? 0), 0);
  const pages: PageInsight[] = got.map(({ ch, s }) => ({
    id: String(ch.id), name: short(ch), measured: Boolean(s), followers: s?.followers,
    reach: sum(s?.reach, days, LEN), views: sum(s?.views, days, LEN), videoViews: sum(s?.videoViews, days, LEN),
    engagement: sum(s?.engagement, days, LEN), likes: sum(s?.likes, days, LEN), newFollows: sum(s?.newFollows, days, LEN),
    prevReach: sum(s?.reach, 0, days), prevEngagement: sum(s?.engagement, 0, days),
  })).sort((a, b) => b.reach - a.reach);
  const series = dayList.map((day, i) => ({
    day,
    reach: got.reduce((x, g) => x + (g.s?.reach?.[days + i] ?? 0), 0),
    views: got.reduce((x, g) => x + (g.s?.views?.[days + i] ?? 0), 0),
    engagement: got.reduce((x, g) => x + (g.s?.engagement?.[days + i] ?? 0), 0),
  }));
  const data = { days: dayList, pages, series, fetchedAt: now.toISOString() };
  if (pages.some((p) => p.measured)) pageCache.set(key, { at: now.getTime(), data });
  return data;
}

export async function collectReport(bizId: string, now = new Date(), period: Period = "day"): Promise<ReportData> {
  const N = period === "week" ? 7 : 1;
  const span = (newest: number, count: number): Range => ({ day: reportDay(newest, now).day, from: reportDay(newest + count - 1, now).from, to: reportDay(newest, now).to });
  const y = span(1, N), yy = span(N + 1, N);
  const LEN = Math.max(TREND, 2 * N), first = reportDay(LEN, now);
  const range = Array.from({ length: TREND }, (_, i) => reportDay(TREND - i, now));
  const curDays = new Set(Array.from({ length: N }, (_, i) => reportDay(i + 1, now).day));
  const prevDays = new Set(Array.from({ length: N }, (_, i) => reportDay(N + i + 1, now).day));
  const ap = autopilotSettings(bizId);
  const fbPerDay = ap.platforms?.find((p) => p.platform === "facebook")?.postsPerDay ?? 0;
  const channels = q.all<Row>("SELECT * FROM channel WHERE biz_id = ? AND enabled = 1 AND json_extract(meta, '$.removedAt') IS NULL ORDER BY platform, name", bizId);
  const satellites = new Set<string>(ap.satellites ?? []);
  const kpiOf = (ch: Row): number | null => {
    if (ch.platform === "website") {
      const site = (ap.seoSites ?? []).find((s) => String(ch.external_id ?? "").includes(s.site));
      return site ? (period === "week" ? site.perWeek : Math.max(1, Math.round(site.perWeek / 7))) : null;
    }
    return ch.platform === "facebook" && satellites.has(ch.id) && fbPerDay ? fbPerDay * N : null;
  };

  // 1. Sản lượng
  const all = postsIn(bizId, first.from, y.to);
  const inDay = (p: Row, r: Range) => p.published_at >= r.from && p.published_at < r.to;
  const isVideo = (p: Row) => ["reel", "video"].includes(String(p.kind));
  const rows: ReportData["production"]["rows"] = [];
  let totalVideo = 0, totalSeo = 0, kpiSum = 0, kpiDone = 0;
  for (const ch of channels) {
    const mine = all.filter((p) => p.channel_id === ch.id && inDay(p, y));
    const prev = all.filter((p) => p.channel_id === ch.id && inDay(p, yy)).length;
    const kpi = kpiOf(ch);
    if (!mine.length && !kpi && !prev) continue;
    totalVideo += mine.filter(isVideo).length;
    totalSeo += mine.filter((p) => p.kind === "article").length;
    if (kpi) { kpiSum += kpi; kpiDone += Math.min(mine.length, kpi); }
    rows.push({ name: short(ch), kind: ch.platform === "website" ? "seo" : "video", done: mine.length, kpi, prev, titles: mine.map((p) => String(p.title ?? "")).filter(Boolean) });
  }
  const trend = {
    video: range.map((r) => all.filter((p) => inDay(p, r) && isVideo(p)).length),
    seo: range.map((r) => all.filter((p) => inDay(p, r) && p.kind === "article").length),
  };

  // 2. Chỉ số Trang
  const pages: ReportData["channels"] = [];
  const onlyChannels = reportChannelIds(bizId);
  for (const ch of channels.filter((c) => c.platform === "facebook" && (!onlyChannels || onlyChannels.includes(String(c.id))))) {
    let s: Awaited<ReturnType<typeof pageSeries>> = null, pt: Organic | null = null;
    try { [s, pt] = await Promise.all([pageSeries(ch, first, reportDay(1, now), LEN), postTotals(ch, all.filter((p) => p.channel_id === ch.id && inDay(p, y)))]); }
    catch (e) { logger.warn("daily_report.metrics_failed", { channel: ch.name, error: String(e) }); }
    // Cộng N ngày của 1 cửa sổ (back = 0: kỳ này, 1: kỳ trước); cả cửa sổ trống → undefined.
    const at = (k: string, back: number): number | undefined => {
      const arr = s?.[k];
      if (!arr) return undefined;
      const win = arr.slice(arr.length - N * (back + 1), arr.length - N * back).filter((v): v is number => v !== null);
      return win.length ? win.reduce((a, b) => a + b, 0) : undefined;
    };
    const pick = (back: number): Organic => ({ reach: at("reach", back), views: at("views", back), videoViews: at("videoViews", back), engagement: at("engagement", back), likes: at("likes", back), newFollows: at("newFollows", back) });
    pages.push({
      name: short(ch), measured: Boolean(s || pt),
      o: { ...pick(0), ...(pt ?? {}), followers: s?.followers }, prev: pick(1),
      reachSeries: s?.reach?.slice(-TREND) ?? Array(TREND).fill(null), viewSeries: s?.views?.slice(-TREND) ?? Array(TREND).fill(null),
    });
  }

  // 3. Kết quả
  const rs = { cur: results(bizId, y), prev: results(bizId, yy) };

  // 4. Quảng cáo — chỉ báo cáo tuần.
  const withAds = period === "week";
  const adAll = withAds ? adRows(bizId, first.day, y.day) : [];
  // Gộp theo từng quảng cáo trong kỳ (kỳ tuần: cộng 7 ngày).
  const group = (list: typeof adAll): AdRow[] => {
    const m = new Map<string, AdRow>();
    for (const a of list) {
      const k = `${a.account}|${a.campaign}|${a.name}`;
      const g = m.get(k) ?? { name: a.name, campaign: a.campaign, account: a.account, spend: 0, impressions: 0, reach: 0, clicks: 0, results: 0 };
      g.spend += a.spend; g.impressions += a.impressions; g.reach += a.reach; g.clicks += a.clicks; g.results += a.results;
      m.set(k, g);
    }
    return [...m.values()];
  };
  const cur = group(adAll.filter((a) => curDays.has(a.day))), prev = group(adAll.filter((a) => prevDays.has(a.day)));
  const ct = totals(cur);
  // "Hiệu quả nhất" chỉ xét quảng cáo đủ số kết quả (≥ 3 và ≥ 5% tổng) — 1 kết quả lẻ không đủ để kết luận.
  const minRes = Math.max(3, ct.results * 0.05);
  const bestSet = new Set(cur.filter((x) => x.results >= minRes).sort((a, b) => a.spend / a.results - b.spend / b.results).slice(0, 2));
  const wasteMin = Math.max(100_000, ct.spend * 0.05);
  const adList: AdRow[] = cur.map((a) => ({ ...a, tag: bestSet.has(a) && cur.length > 1 ? "best" as const : a.results === 0 && a.spend >= wasteMin ? "waste" as const : null }))
    .sort((a, b) => b.spend - a.spend);
  const ads = {
    // Tài khoản đang nối (whitelist) — kể cả khi kỳ này chưa chi đồng nào, để báo cáo luôn nói rõ đang tổng kết tài khoản nào.
    included: withAds, cur: ct, prev: totals(prev), accounts: whitelistedAccounts(bizId).names, campaigns: new Set(cur.map((x) => x.campaign || x.name)).size, rows: adList,
    trend: { spend: range.map((r) => adAll.filter((a) => a.day === r.day).reduce((s, a) => s + a.spend, 0)), results: range.map((r) => adAll.filter((a) => a.day === r.day).reduce((s, a) => s + a.results, 0)) },
  };

  // 5. Phân tích & hướng tối ưu
  const notes: ReportData["notes"] = [];
  const missing = rows.filter((p) => p.kpi && p.done < p.kpi);
  if (!kpiSum) notes.push({ tone: "info", text: "Chưa đặt KPI sản lượng cho kênh nào." });
  else if (!missing.length) notes.push({ tone: "good", text: `Sản lượng đạt 100% KPI trên ${rows.filter((p) => p.kpi).length} kênh.` });
  else notes.push({ tone: "bad", text: `Thiếu KPI: ${missing.map((p) => `${p.name} (${p.done}/${p.kpi})`).join(", ")} → kiểm tra hàng chờ duyệt / lỗi đăng${period === "week" ? ", tăng nhịp sản xuất tuần này" : ", Lái tự động sẽ bù trong ngày"}.` });
  const measured = pages.filter((p) => p.o.reach !== undefined).sort((a, b) => (b.o.reach ?? 0) - (a.o.reach ?? 0));
  if (measured.length >= 2) notes.push({ tone: "info", text: `Kênh reach tốt nhất: ${measured[0].name} (${fmt(measured[0].o.reach!)}); yếu nhất: ${measured.at(-1)!.name} (${fmt(measured.at(-1)!.o.reach!)}).` });
  for (const p of measured) {
    if (p.prev.reach && p.o.reach! >= p.prev.reach * 1.3) notes.push({ tone: "good", text: `${p.name}: reach tăng ${pct(p.o.reach!, p.prev.reach)} → xem video ${curWordOf(period)} để nhân bản kiểu nội dung đang lên.` });
    else if (p.prev.reach && p.o.reach! <= p.prev.reach * 0.7) notes.push({ tone: "warn", text: `${p.name}: reach giảm ${pct(p.o.reach!, p.prev.reach)} → đổi hook 3 giây đầu / giờ đăng.` });
  }
  const unmeasured = pages.filter((p) => !p.measured);
  if (unmeasured.length) notes.push({ tone: "warn", text: `Chưa đo được ${unmeasured.map((p) => p.name).join(", ")} → cấp quyền Trang cho kết nối Facebook để có reach/view/like.` });
  if (ct.count) {
    const cpr = ct.results ? ct.spend / ct.results : 0, cprPrev = ads.prev.results ? ads.prev.spend / ads.prev.results : 0;
    if (cpr && cprPrev && cpr > cprPrev * 1.2) notes.push({ tone: "bad", text: `Chi phí/kết quả tăng ${pct(cpr, cprPrev)} → giảm ngân sách nhóm quảng cáo đắt, dồn tiền sang mẫu đang rẻ nhất.` });
    else if (cpr && cprPrev && cpr < cprPrev * 0.85) notes.push({ tone: "good", text: `Chi phí/kết quả giảm ${pct(cpr, cprPrev)} → có thể tăng ngân sách 20% cho quảng cáo tốt nhất.` });
    const waste = adList.filter((x) => x.tag === "waste");
    if (waste.length) notes.push({ tone: "bad", text: `${waste.length} quảng cáo tiêu ${money(waste.reduce((s, x) => s + x.spend, 0))} chưa ra kết quả → nên tắt hoặc đổi nội dung.` });
    if (ct.impressions && ct.clicks / ct.impressions < 0.01) notes.push({ tone: "warn", text: "CTR dưới 1% → làm mới hình/video mở đầu và tiêu đề quảng cáo." });
  }
  if (!rs.cur.conversations && !rs.cur.leads && !rs.cur.orders) notes.push({ tone: "warn", text: "Chưa ghi nhận hội thoại / khách tiềm năng / đơn hàng trong hệ thống → kiểm tra đồng bộ Messenger và gắn form/đơn hàng." });

  const biz = byId<Row>("biz", bizId);
  const lab = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const firstDay = reportDay(N, now).day;
  return {
    period, curWord: curWordOf(period), prevWord: period === "week" ? "tuần trước" : "hôm kia",
    bizName: String(biz?.name ?? ""), day: y.day, dayLabel: period === "week" ? `${lab(firstDay)} – ${lab(y.day)}/${y.day.slice(0, 4)}` : `${lab(y.day)}/${y.day.slice(0, 4)}`,
    generatedAt: now.toISOString(), days: range.map((r) => `${r.day.slice(8, 10)}/${r.day.slice(5, 7)}`),
    production: { rows, totalVideo, totalSeo, kpiSum, kpiDone, trend }, channels: pages, results: rs, ads, notes,
  };
}

/** Tin nhắn chữ (Telegram): tóm tắt đủ 5 mục; chi tiết + biểu đồ nằm trong file HTML đính kèm. */
export function renderReportText(d: ReportData): string {
  const L: string[] = [];
  L.push(`📊 **BÁO CÁO VẬN HÀNH ${d.period === "week" ? "TUẦN" : "NGÀY"} ${d.dayLabel}**`, d.period === "week" ? `(số liệu 7 ngày thứ 2 → chủ nhật, giờ Việt Nam, so với tuần trước)` : `(số liệu cả ngày hôm qua, giờ Việt Nam)`);
  const p = d.production;
  L.push("", "**1. SẢN LƯỢNG & KPI**");
  for (const r of p.rows) {
    const what = r.kind === "seo" ? `${r.done} bài SEO` : `${r.done} video`;
    L.push(`• ${r.name}: ${what}${r.kpi ? ` / KPI ${r.kpi} → ${r.done >= r.kpi ? "✅ đạt" : `❌ thiếu ${r.kpi - r.done}`}` : ""} (${d.prevWord} ${r.prev})`);
  }
  L.push(`→ Tổng: **${p.totalVideo} video, ${p.totalSeo} bài SEO web**${p.kpiSum ? ` · đạt ${Math.round((p.kpiDone / p.kpiSum) * 100)}% KPI sản lượng` : ""}`);

  L.push("", "**2. CHỈ SỐ TỪNG KÊNH (reach / view / tương tác / like / share)**");
  for (const c of d.channels) {
    if (!c.measured) { L.push(`• ${c.name}: ⚠️ chưa đo được — chưa cấp quyền API đọc chỉ số`); continue; }
    const o = c.o;
    const parts = [
      o.reach !== undefined && `reach ${fmt(o.reach)}${c.prev.reach ? ` (${pct(o.reach, c.prev.reach)} so ${d.prevWord})` : ""}`, o.views !== undefined && `lượt xem ${fmt(o.views)}`,
      o.videoViews !== undefined && `view video ${fmt(o.videoViews)}`, o.engagement !== undefined && `tương tác ${fmt(o.engagement)}`, o.likes !== undefined && `like ${fmt(o.likes)}`,
      o.comments !== undefined && `bình luận ${fmt(o.comments)}`, o.shares !== undefined && `share ${fmt(o.shares)}`,
      o.followers !== undefined && `${fmt(o.followers)} người theo dõi${o.newFollows ? ` (+${fmt(o.newFollows)})` : ""}`,
    ].filter(Boolean);
    L.push(`• ${c.name}: ${parts.length ? parts.join(" · ") : `Meta không trả số liệu ${d.curWord}`}`);
  }

  const r = d.results;
  L.push("", "**3. KẾT QUẢ THU VỀ**");
  L.push(`• Hội thoại mới: ${r.cur.conversations} (${d.prevWord} ${r.prev.conversations}) · tin nhắn khách gửi: ${r.cur.inbound}`);
  L.push(`• Khách tiềm năng: ${r.cur.leads} · Đơn hàng: ${r.cur.orders}${r.cur.revenue ? ` · doanh thu ${money(r.cur.revenue)}` : ""}`);

  const a = d.ads.cur, ap = d.ads.prev;
  if (d.ads.included) L.push("", "**4. QUẢNG CÁO**");
  if (!d.ads.included) { /* báo cáo ngày: không có mục quảng cáo */ }
  else if (!a.count) L.push(d.ads.accounts.length ? `• Tài khoản: ${d.ads.accounts.join(", ")} · không có quảng cáo chi tiêu trong ${d.curWord}.` : "• Không có quảng cáo chạy trên tài khoản đang bật.");
  else {
    L.push(`• Tài khoản: ${d.ads.accounts.join(", ")} · gộp ${d.ads.campaigns} chiến dịch (${a.count} quảng cáo có chi tiêu)`);
    L.push(`• Chi tiêu **${money(a.spend)}** ${ap.spend ? ` (${pct(a.spend, ap.spend)} so với ${d.prevWord})` : ""} · hiển thị ${fmt(a.impressions)} · reach ~${fmt(a.reach)}`);
    L.push(`• Click ${fmt(a.clicks)} · CTR ${a.impressions ? ((a.clicks / a.impressions) * 100).toFixed(2) : "0"}% · CPC ${money(a.clicks ? a.spend / a.clicks : 0)}`);
    L.push(`• Kết quả **${fmt(a.results)}**${ap.results ? ` (${pct(a.results, ap.results)})` : ""} · chi phí/kết quả **${a.results ? money(a.spend / a.results) : "—"}**${ap.results ? ` (${d.prevWord} ${money(ap.spend / ap.results)})` : ""}`);
  }

  L.push("", `**${d.ads.included ? 5 : 4}. PHÂN TÍCH TỔNG QUAN & HƯỚNG TỐI ƯU**`);
  for (const n of d.notes) L.push(`• ${n.text}`);
  L.push("", "📎 Chi tiết, bảng và biểu đồ: mở file HTML đính kèm bên dưới.");
  return L.join("\n");
}

export async function buildDailyReport(bizId: string, now = new Date()): Promise<string> {
  return renderReportText(await collectDailyReport(bizId, now));
}

/**
 * MỘT mẫu báo cáo duy nhất cho mọi đường ra (lịch 8:00 thứ 2 / 9:00 hằng ngày, gõ "báo cáo" trên Telegram, trang xem thử): tin chữ + file HTML.
 * Tuần = 7 ngày kết thúc hôm qua so với 7 ngày trước đó; quảng cáo chỉ tài khoản đang nối (whitelist).
 */
export async function buildReport(bizId: string, now = new Date(), period: Period = "day") {
  const data = await collectReport(bizId, now, period);
  return {
    data, text: renderReportText(data), html: renderReportHtml(data),
    file: period === "week" ? `bao-cao-tuan-${reportDay(7, now).day}_${data.day}.html` : `bao-cao-van-hanh-${data.day}.html`,
    caption: `📊 Báo cáo ${period === "week" ? "tuần" : "vận hành"} ${data.dayLabel} — mở file để xem bảng & biểu đồ`,
  };
}

/** Gửi báo cáo (chữ + file HTML) tới mọi chat đã ghép nối; trả về số chat nhận được tin chữ. */
export async function sendReport(bizId: string, now = new Date(), period: Period = "day"): Promise<number> {
  const r = await buildReport(bizId, now, period);
  const n = await notifyTelegramChats(bizId, r.text);
  if (n) {
    try { await notifyTelegramDocument(bizId, r.file, r.html, r.caption); }
    catch (e) { logger.warn("daily_report.html_failed", { bizId, error: String(e).slice(0, 300) }); }
  }
  return n;
}

/**
 * Sếp xin báo cáo trên Telegram → LUÔN gửi đúng mẫu báo cáo (tin chữ + file HTML), không để trợ lý tự viết dài dòng. Nhận cả câu ngắn lịch sự:
 * "báo cáo", "báo cáo tuần", "cho tôi báo cáo 7 ngày", "báo cáo quảng cáo", "gửi em báo cáo kênh nhé"… = báo cáo tuần;
 * có "ngày" (không phải "7 ngày") / "hôm qua" / "hôm nay" = báo cáo vận hành ngày.
 * Câu có ý khác (viết báo cáo, so với tháng trước, báo cáo cho khách, tài chính…) → null, để trợ lý xử lý như yêu cầu thường.
 */
const REPORT_FILLER = new Set(["cho", "toi", "em", "anh", "chi", "gui", "xem", "lam", "lap", "tao", "giup", "nhe", "nha", "di", "a", "oi", "voi", "ngay", "bay",
  "mau", "moi", "nhat", "tuan", "nay", "qua", "7", "quang", "cao", "ads", "kenh", "van", "hanh", "tong", "hop", "chi", "tiet", "hom", "nay", "hang", "mot", "cai", "ban", "xin", "can", "muon", "le", "va"]);
export function reportRequest(text: string): Period | null {
  const t = String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const compact = t.replace(/^(bao ?cao|report)$/, "bao cao").replace(/^baocao\b/, "bao cao");
  const words = compact.split(" ").filter(Boolean);
  if (!words.length || words.length > 9) return null;
  // phải có "báo cáo" (hoặc "report"); mọi từ còn lại phải là từ phụ quen thuộc — có từ lạ (viết, so, tháng, khách, tài chính…) là việc khác
  const joined = ` ${words.join(" ")} `;
  if (!joined.includes(" bao cao ") && !joined.includes(" report ")) return null;
  const rest = words.filter((w) => w !== "bao" && w !== "cao" && w !== "report");
  if (rest.some((w) => !REPORT_FILLER.has(w))) return null;
  const sevenDays = /\b7 ngay\b/.test(joined);
  if (/\bhom (qua|nay)\b/.test(joined) || (/\bngay\b/.test(joined) && !sevenDays) || /\bvan hanh ngay\b/.test(joined)) return "day";
  return "week";
}

/** Gửi báo cáo cho ĐÚNG chat vừa hỏi (không báo mọi chat): tin chữ rồi file HTML. */
export async function sendReportToChat(bizId: string, chatId: string, now = new Date(), period: Period = "week"): Promise<void> {
  const r = await buildReport(bizId, now, period);
  await sendTelegramToChat(bizId, chatId, r.text);
  await sendTelegramDocumentToChat(bizId, chatId, r.file, r.html, r.caption);
}

export const sendDailyReport = (bizId: string, now = new Date()) => sendReport(bizId, now, "day");

// ---------------- Lịch gửi ----------------
/**
 * Ngày: 9:00 mỗi ngày (số liệu hôm qua). Tuần: 8:00 sáng thứ 2 (số liệu T2→CN tuần trước).
 * enabled mặc định bật; hour = giờ VN gửi; lastDay = ngày VN đã gửi (chống gửi trùng).
 */
type ReportState = { enabled?: boolean; hour?: number; lastDay?: string | null; retryAt?: string | null };
const SCHEDULE: Record<Period, { key: string; hour: number; weekday?: number }> = {
  day: { key: "dailyReport", hour: 9 },
  week: { key: "weeklyReport", hour: 8, weekday: 1 }, // 1 = thứ 2
};
const RKEY = (bizId: string, period: Period = "day") => `${SCHEDULE[period].key}:${bizId}`;
export const reportState = (bizId: string, period: Period = "day"): ReportState => ({ enabled: true, hour: SCHEDULE[period].hour, lastDay: null, ...(getAppSetting<ReportState>(RKEY(bizId, period)) ?? {}) });
export const dailyReportState = (bizId: string) => reportState(bizId, "day");
const saveReport = (bizId: string, patch: Partial<ReportState>, period: Period = "day") => setAppSetting(RKEY(bizId, period), { ...reportState(bizId, period), ...patch });

let reporting = false;
/**
 * Chạy mỗi phút: tới giờ mà hôm nay chưa gửi → dựng báo cáo, gửi mọi chat Telegram đã ghép nối
 * (ngày: 9:00 mỗi ngày; tuần: 8:00 thứ 2). Máy tắt đúng giờ → mở lại trước 22:00 cùng ngày vẫn gửi bù 1 lần. Doanh nghiệp không có bot / chưa ai ghép nối → bỏ qua.
 */
export async function dailyReportSweep(now = new Date()): Promise<number> {
  if (reporting) return 0;
  reporting = true;
  let sent = 0;
  try {
    const vn = new Date(now.getTime() + VN);
    const today = vn.toISOString().slice(0, 10), hour = vn.getUTCHours(), weekday = vn.getUTCDay();
    for (const b of q.all<Row>("SELECT id FROM biz")) {
      const hasBot = q.scalar<number>("SELECT COUNT(*) FROM connection WHERE biz_id = ? AND platform = 'telegram' AND mode = 'live' AND status != 'revoked'", b.id);
      if (!hasBot) continue;
      // Tuần trước (8:00 thứ 2) rồi mới tới ngày (9:00).
      for (const period of ["week", "day"] as Period[]) {
        const cfg = SCHEDULE[period], st = reportState(b.id, period);
        if (!st.enabled || st.lastDay === today || hour < (st.hour ?? cfg.hour) || hour >= 22) continue;
        if (cfg.weekday !== undefined && weekday !== cfg.weekday) continue;
        if (st.retryAt && Date.parse(st.retryAt) > now.getTime()) continue;
        saveReport(b.id, { lastDay: today, retryAt: null }, period); // đánh dấu trước → không gửi trùng khi lần quét sau chạy chồng
        try {
          const n = await sendReport(b.id, now, period);
          sent += n;
          logger.info("report.sent", { bizId: b.id, period, day: today, chats: n });
        } catch (e) {
          saveReport(b.id, { lastDay: null, retryAt: new Date(now.getTime() + 10 * 60_000).toISOString() }, period);
          logger.warn("report.failed", { bizId: b.id, period, error: String(e).slice(0, 300) });
        }
      }
    }
  } finally {
    reporting = false;
  }
  return sent;
}
