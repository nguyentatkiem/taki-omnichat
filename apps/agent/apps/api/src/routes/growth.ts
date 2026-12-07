import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { derived } from "@dotaka/contracts";
import { audit, bizSettings, byId, q, update, type Row } from "@dotaka/db";
import { buildReport, latestDaily, pageInsights, reportChannelIds, setReportChannelIds, proposeManualAction, reportForCurrentAccounts, revertAction, runRule, startAdsReport, sumMetrics, syncAdMetrics, today } from "@dotaka/orchestrator";
import { clicksForPost, hidePost, linkCommentStatus, publishRoute } from "@dotaka/orchestrator";
import { AppError } from "@dotaka/shared";
import { currentBizId, routes } from "../http.ts";

const dayStr = (n: number) => today(new Date(Date.now() - n * 86400_000));

export function growthRoutes(app: FastifyInstance) {
  const r = routes(app);
  // Kênh đưa vào phần "Chỉ số từng kênh" của báo cáo (reach / lượt xem). selected = null → mọi Trang đang bật.
  r.get("/v1/reports/channels", ({ bizId }) => ({
    selected: reportChannelIds(bizId),
    options: q.all<Row>("SELECT id, name FROM channel WHERE biz_id = ? AND platform = 'facebook' AND enabled = 1 AND json_extract(meta, '$.removedAt') IS NULL ORDER BY name", bizId),
  }));
  r.put("/v1/reports/channels", ({ bizId, body, actor }) => {
    const p = z.object({ channelIds: z.array(z.string()).max(50) }).parse(body);
    const valid = new Set(q.all<Row>("SELECT id FROM channel WHERE biz_id = ? AND platform = 'facebook' AND enabled = 1", bizId).map((c) => String(c.id)));
    const bad = p.channelIds.filter((id) => !valid.has(id));
    if (bad.length) throw new AppError("BAD_CHANNEL", `Không phải Trang đang bật của doanh nghiệp: ${bad.join(", ")}`, 400);
    setReportChannelIds(bizId, p.channelIds);
    audit(bizId, actor, "report.channels_changed", undefined, { channelIds: p.channelIds });
    return { selected: p.channelIds.length ? p.channelIds : null };
  });
  // Xem thử MẪU báo cáo vận hành (đúng bản gửi Telegram: sản lượng video / SEO, reach & lượt xem từng kênh, tổng kết quảng cáo tài khoản đang nối). Chỉ dựng, không gửi.
  // ?period=week (mặc định: 7 ngày kết thúc hôm qua) | day (hôm qua); ?download=1 để tải file.
  app.get("/v1/reports/ops.html", async (req, reply) => {
    const period = (req.query as Row).period === "day" ? "day" : "week";
    const rep = await buildReport(currentBizId(req), new Date(), period);
    if ((req.query as Row).download === "1") reply.header("content-disposition", `attachment; filename="${rep.file}"`);
    return reply.type("text/html; charset=utf-8").send(rep.html);
  });

  // ---------------- Channels & posts ----------------
  // publishLive: whether "Đăng" on this channel reaches the real page (API token or Chrome Flow ready) — see Kênh đăng.
  r.get("/v1/channels", ({ bizId }) => q.all<Row>("SELECT * FROM channel WHERE biz_id = ? AND enabled = 1", bizId).map((c) => ({ ...c, secret_ciphertext: undefined, publishLive: publishRoute(c) !== "none", publishVia: publishRoute(c) })));
  r.get("/v1/posts", ({ bizId }) => q.all<Row>(`SELECT p.*, c.platform channel, c.name channel_name FROM post p JOIN channel c ON c.id = p.channel_id WHERE p.biz_id = ? AND COALESCE(json_extract(p.meta, '$.hidden'), 0) = 0 ORDER BY p.published_at DESC LIMIT 60`, bizId).map((p) => ({
    ...p,
    score: q.get("SELECT score, low_data, components, reasons, computed_at FROM post_score WHERE post_id = ? ORDER BY computed_at DESC LIMIT 1", p.id),
    metrics: q.get<Row>("SELECT mark, metrics FROM post_metric_snapshot WHERE post_id = ? ORDER BY captured_at DESC LIMIT 1", p.id),
    // Bình luận do hệ thống đăng (link sản phẩm: label_source = 'system') không phải bình luận của khách → không đếm vào nhãn.
    comments: q.all("SELECT label, COUNT(*) n FROM post_comment WHERE post_id = ? AND label IS NOT NULL AND COALESCE(label_source, '') != 'system' GROUP BY label", p.id),
    link: linkCommentStatus(p), // trạng thái "gắn link dưới bình luận"
  })));
  // "Xóa" bài khỏi bảng Bài đã đăng công khai = ẨN khỏi danh sách (không xóa bài thật trên kênh, giữ số liệu/truy vết).
  r.del("/v1/posts/:id", ({ bizId, params, actor }) => hidePost(bizId, params.id, actor));
  r.get("/v1/posts/:id", ({ bizId, params }) => {
    const p = byId<Row>("post", params.id);
    if (!p || p.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không thấy bài", 404);
    return {
      ...p, channel_name: byId<Row>("channel", p.channel_id)?.name ?? null, scores: q.all("SELECT * FROM post_score WHERE post_id = ? ORDER BY computed_at", p.id),
      snapshots: q.all("SELECT mark, metrics, captured_at FROM post_metric_snapshot WHERE post_id = ? ORDER BY captured_at", p.id),
      comments: q.all("SELECT * FROM post_comment WHERE post_id = ? ORDER BY created_at", p.id),
      link: linkCommentStatus(p), clicks: clicksForPost(p),
      ads: q.all("SELECT a.* FROM ad a JOIN post_ad_link l ON l.ad_id = a.id WHERE l.post_id = ?", p.id),
    };
  });
  r.get("/v1/candidates", ({ bizId }) => q.all(`SELECT c.*, p.title, p.kind, (SELECT id FROM approval WHERE subject_id = c.id ORDER BY created_at DESC LIMIT 1) approval_id FROM ad_candidate c JOIN post p ON p.id = c.post_id WHERE c.biz_id = ? ORDER BY c.created_at DESC`, bizId));

  // ---------------- Ads ----------------
  // ?whitelist=1: chỉ tài khoản quảng cáo đang nối (Sếp chọn) — dùng cho trợ lý Ngân Nguyệt / báo cáo Telegram; giao diện web không truyền nên giữ nguyên.
  r.get("/v1/ads", ({ bizId, query }) => {
    const campaigns = q.all<Row>(`SELECT c.* FROM campaign c ${query.whitelist === "1" ? "JOIN ad_account x ON x.id = c.ad_account_id AND x.whitelisted = 1 " : ""}WHERE c.biz_id = ? ORDER BY c.created_at`, bizId);
    return campaigns.map((c) => ({
      ...c,
      ads: q.all<Row>("SELECT * FROM ad WHERE campaign_id = ?", c.id).map((a) => {
        const m7 = sumMetrics(latestDaily(bizId, a.id, dayStr(6)));
        const t = sumMetrics(latestDaily(bizId, a.id, dayStr(0)));
        const orders = q.get<Row>("SELECT COUNT(o.id) n, COALESCE(SUM(o.total),0) revenue FROM attribution_link al JOIN orders o ON o.conversation_id = al.conversation_id WHERE al.ad_id = ? AND al.confidence >= ?", a.id, bizSettings(bizId).attributionMinConfidence);
        return { ...a, m7, today: t, ...derived(m7), orders: orders?.n ?? 0, attributedRevenue: orders?.revenue ?? 0 };
      }),
    }));
  });
  // One bounded read for the running-ads screen. Eligibility is always based on
  // positive spend in the latest daily snapshots from the last 60 days, while
  // the displayed metrics follow the selected date range.
  r.get("/v1/ads/active-overview", ({ bizId, query }) => {
    const todayStr = dayStr(0);
    const from = String(query.from ?? dayStr(13));
    const to = String(query.to ?? todayStr);
    const validDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000;
    if (!validDay(from) || !validDay(to) || from > to || to > todayStr || span > 365) throw new AppError("INVALID_RANGE", "Chọn khoảng ngày hợp lệ, tối đa 366 ngày và không vượt hôm nay", 400);
    const platform = ["meta", "tiktok", "google_ads"].includes(String(query.platform)) ? String(query.platform) : "all";
    const recentFrom = dayStr(59);
    const campaigns = q.all<Row>(`SELECT c.*, x.name account_name FROM campaign c JOIN ad_account x ON x.id = c.ad_account_id
      WHERE c.biz_id = ? AND c.status = 'active' ${platform === "all" ? "" : "AND c.platform = ?"}`,
      ...(platform === "all" ? [bizId] : [bizId, platform]));
    const campaignById = new Map(campaigns.map((c) => [String(c.id), c]));
    const ads = q.all<Row>(`SELECT a.* FROM ad a JOIN campaign c ON c.id = a.campaign_id
      WHERE a.biz_id = ? AND c.status = 'active' ${platform === "all" ? "" : "AND a.platform = ?"}`,
      ...(platform === "all" ? [bizId] : [bizId, platform])).filter((a) => campaignById.has(String(a.campaign_id)));
    const adById = new Map(ads.map((a) => [String(a.id), a]));
    const blank = () => ({ spend: 0, results: 0, impressions: 0, clicks: 0 });
    const add = (sum: ReturnType<typeof blank>, metrics: Row) => {
      sum.spend += Number(metrics.spend ?? 0); sum.results += Number(metrics.results ?? 0);
      sum.impressions += Number(metrics.impressions ?? 0); sum.clicks += Number(metrics.clicks ?? 0);
    };
    const selectedByAd = new Map<string, ReturnType<typeof blank>>();
    const recentByCampaign = new Map<string, number>();
    const dailyRows: { ad: Row; day: string; metrics: Row }[] = [];
    if (ads.length) {
      const rows = q.all<Row>(`SELECT s.entity_id, s.day, s.metrics FROM metric_snapshot s
        JOIN ad a ON a.id = s.entity_id JOIN campaign c ON c.id = a.campaign_id
        WHERE s.biz_id = ? AND s.entity_type = 'ad' AND c.biz_id = ? AND c.status = 'active'
          ${platform === "all" ? "" : "AND a.platform = ?"}
          AND s.day BETWEEN ? AND ?
          AND s.captured_at = (SELECT MAX(x.captured_at) FROM metric_snapshot x
            WHERE x.biz_id = s.biz_id AND x.entity_type = s.entity_type AND x.entity_id = s.entity_id AND x.day = s.day)`,
        ...(platform === "all" ? [bizId, bizId, from < recentFrom ? from : recentFrom, todayStr] : [bizId, bizId, platform, from < recentFrom ? from : recentFrom, todayStr]));
      for (const row of rows) {
        const ad = adById.get(String(row.entity_id));
        if (!ad) continue;
        const metrics = row.metrics as Row;
        if (row.day >= recentFrom) recentByCampaign.set(String(ad.campaign_id), (recentByCampaign.get(String(ad.campaign_id)) ?? 0) + Number(metrics.spend ?? 0));
        if (row.day >= from && row.day <= to) {
          const sum = selectedByAd.get(String(ad.id)) ?? blank();
          add(sum, metrics); selectedByAd.set(String(ad.id), sum);
          dailyRows.push({ ad, day: String(row.day), metrics });
        }
      }
    }
    const eligible = campaigns.filter((c) => (recentByCampaign.get(String(c.id)) ?? 0) > 0);
    const eligibleIds = new Set(eligible.map((c) => String(c.id)));
    const accountMap = new Map<string, { id: string; name: string; platform: string; totals: ReturnType<typeof blank>; campaigns: Row[]; daily: Record<string, ReturnType<typeof blank>> }>();
    for (const c of eligible) {
      const id = String(c.ad_account_id);
      const account = accountMap.get(id) ?? { id, name: String(c.account_name), platform: String(c.platform), totals: blank(), campaigns: [], daily: {} };
      const campaignAds = ads.filter((a) => a.campaign_id === c.id);
      const totals = blank();
      const outputAds = campaignAds.map((a) => {
        const metrics = selectedByAd.get(String(a.id)) ?? blank(); add(totals, metrics);
        return { ...a, metrics, cost_per_result: metrics.results ? metrics.spend / metrics.results : null,
          ctr: metrics.impressions ? metrics.clicks / metrics.impressions : null };
      }).sort((a, b) => b.metrics.spend - a.metrics.spend);
      add(account.totals, totals);
      account.campaigns.push({ ...c, metrics: totals, recentSpend: recentByCampaign.get(String(c.id)), ads: outputAds });
      accountMap.set(id, account);
    }
    for (const row of dailyRows) {
      if (!eligibleIds.has(String(row.ad.campaign_id))) continue;
      const account = accountMap.get(String(row.ad.ad_account_id));
      if (!account) continue;
      const sum = account.daily[row.day] ?? blank(); add(sum, row.metrics); account.daily[row.day] = sum;
    }
    const accounts = [...accountMap.values()].map((account) => ({ ...account,
      campaigns: account.campaigns.sort((a, b) => (b.metrics as Row).spend - (a.metrics as Row).spend),
    })).sort((a, b) => b.totals.spend - a.totals.spend);
    return { from, to, recentFrom, accounts, campaignCount: eligible.length };
  });
  r.get("/v1/metrics/ads", ({ bizId, query }) => {
    const days = Math.min(Number(query.days ?? 7), 30);
    const pf = ["meta", "tiktok", "google_ads"].includes(query.platform as string) ? (query.platform as string) : null;
    const ads = q.all<Row>(`SELECT a.id, a.platform FROM ad a ${query.whitelist === "1" ? "JOIN ad_account x ON x.id = a.ad_account_id AND x.whitelisted = 1 " : ""}WHERE a.biz_id = ? ${pf ? "AND a.platform = ?" : ""}`, ...(pf ? [bizId, pf] : [bizId]));
    const series = Array.from({ length: days }, (_, i) => {
      const d = dayStr(days - 1 - i);
      const rows = ads.flatMap((a) => latestDaily(bizId, a.id, d, d).map((x) => ({ ...x, platform: a.platform })));
      const m = sumMetrics(rows);
      const revenue = q.scalar<number>("SELECT COALESCE(SUM(total),0) FROM orders WHERE biz_id = ? AND status = 'paid' AND substr(created_at,1,10) = ?", bizId, d);
      return { day: d, ...m, revenue, cpa: m.results ? Math.round(m.spend / m.results) : null, roas: m.spend ? Math.round((revenue / m.spend) * 10) / 10 : null };
    });
    const byPlatform = ["meta", "tiktok", "google_ads"].map((p) => ({ platform: p, ...sumMetrics(ads.filter((a) => a.platform === p).flatMap((a) => latestDaily(bizId, a.id, dayStr(days - 1)))) }));
    return { series, byPlatform };
  });
  // Báo cáo hiệu quả quảng cáo theo nền tảng (Facebook / TikTok / Google) hoặc tổng tất cả — chỉ số liệu THẬT đã đồng bộ.
  r.get("/v1/ads/performance", ({ bizId, query }) => {
    const PLATS = ["meta", "tiktok", "google_ads"] as const;
    const platform = PLATS.includes(query.platform as any) ? (query.platform as string) : "all";
    const days = [7, 14, 30, 90].includes(Number(query.days)) ? Number(query.days) : 7;
    const from = dayStr(days - 1), prevFrom = dayStr(2 * days - 1), prevTo = dayStr(days);
    const ads = q.all<Row>(`SELECT a.id, a.name, a.status, a.platform, a.daily_budget, a.campaign_id, cp.name campaign, x.name account
      FROM ad a LEFT JOIN campaign cp ON cp.id = a.campaign_id LEFT JOIN ad_account x ON x.id = a.ad_account_id WHERE a.biz_id = ? ${platform === "all" ? "" : "AND a.platform = ?"}`,
    ...(platform === "all" ? [bizId] : [bizId, platform]));
    const minConf = bizSettings(bizId).attributionMinConfidence;
    const kpi = (rows: { metrics: any }[], revenue = 0) => {
      const m = sumMetrics(rows);
      return { ...m, revenue, ctr: m.impressions ? m.clicks / m.impressions : null, cpc: m.clicks ? m.spend / m.clicks : null,
        cpm: m.impressions ? (m.spend / m.impressions) * 1000 : null, cpa: m.results ? m.spend / m.results : null, roas: m.spend && revenue ? revenue / m.spend : null };
    };
    const revenueOf = (ids: string[], a: string, b: string) => ids.length ? q.scalar<number>(
      `SELECT COALESCE(SUM(o.total),0) FROM attribution_link al JOIN orders o ON o.conversation_id = al.conversation_id
       WHERE al.ad_id IN (${ids.map(() => "?").join(",")}) AND al.confidence >= ? AND o.status != 'cancelled' AND substr(o.created_at,1,10) BETWEEN ? AND ?`, ...ids, minConf, a, b) : 0;
    const per = ads.map((a) => ({ a, cur: latestDaily(bizId, a.id, from), prev: latestDaily(bizId, a.id, prevFrom, prevTo) }));
    const ids = ads.map((a) => a.id);
    const totals = kpi(per.flatMap((x) => x.cur), revenueOf(ids, from, dayStr(0)));
    const prev = kpi(per.flatMap((x) => x.prev), revenueOf(ids, prevFrom, prevTo));
    const series = Array.from({ length: days }, (_, i) => {
      const d = dayStr(days - 1 - i);
      const m = kpi(per.flatMap((x) => x.cur.filter((r) => r.day === d)));
      return { day: d, spend: m.spend, results: m.results, clicks: m.clicks, impressions: m.impressions, cpa: m.cpa };
    });
    const accounts = q.all<Row>("SELECT x.platform, c.mode, c.status FROM ad_account x LEFT JOIN connection c ON c.id = x.connection_id WHERE x.biz_id = ? AND x.status = 'active'", bizId);
    const byPlatform = PLATS.map((p) => {
      const rows = per.filter((x) => x.a.platform === p);
      const accs = accounts.filter((x) => x.platform === p);
      return {
        platform: p, ads: rows.length, activeAds: rows.filter((x) => x.a.status === "active").length, accounts: accs.length, liveAccounts: accs.filter((x) => x.mode === "live").length,
        connectionError: accs.some((x) => x.mode === "live" && x.status === "error"),
        ...kpi(rows.flatMap((x) => x.cur), revenueOf(rows.map((x) => x.a.id), from, dayStr(0))),
      };
    }).filter((p) => platform === "all" || p.platform === platform);
    const camps = new Map<string, { name: string; platform: string; rows: any[]; ads: number }>();
    for (const x of per) {
      const k = x.a.campaign_id ?? `none:${x.a.platform}`;
      const c = camps.get(k) ?? { name: x.a.campaign ?? "(không thuộc chiến dịch)", platform: x.a.platform, rows: [] as any[], ads: 0 };
      c.rows.push(...x.cur); c.ads++; camps.set(k, c);
    }
    const campaigns = [...camps.values()].map((c) => ({ name: c.name, platform: c.platform, ads: c.ads, ...kpi(c.rows) })).filter((c) => c.spend > 0 || c.impressions > 0).sort((a, b) => b.spend - a.spend);
    const topAds = per.map((x) => ({ id: x.a.id, name: x.a.name, platform: x.a.platform, status: x.a.status, campaign: x.a.campaign, ...kpi(x.cur) }))
      .filter((x) => x.spend > 0 || x.impressions > 0).sort((a, b) => b.spend - a.spend).slice(0, 15);
    const actions = ids.length ? q.all<Row>(`SELECT type, status, COUNT(*) n FROM action WHERE biz_id = ? AND target_type = 'ad' AND target_id IN (${ids.map(() => "?").join(",")}) AND substr(created_at,1,10) >= ? GROUP BY type, status`, bizId, ...ids, from) : [];
    const lastSync = q.scalar<string>(`SELECT MAX(s.captured_at) FROM metric_snapshot s WHERE s.biz_id = ? AND s.entity_type = 'ad'`, bizId) ?? null;
    return { platform, days, from, to: dayStr(0), totals, prev, series, byPlatform, campaigns, topAds, actions, lastSync };
  });
  r.post("/v1/metrics/sync", async ({ bizId }) => ({ ads: await syncAdMetrics(bizId) }));
  r.post("/v1/ads/report", ({ bizId, actor }) => startAdsReport(bizId, actor));
  r.get("/v1/ads/report/latest", ({ bizId, query }) => {
    const latest = q.get<Row>("SELECT id, title, status, step, output, updated_at FROM task WHERE biz_id = ? AND agent_key = 'ads' ORDER BY created_at DESC LIMIT 1", bizId) ?? null;
    if (query.whitelist !== "1" || !latest) return latest;
    // Cho trợ lý: chỉ báo cáo đã làm đúng cho các tài khoản đang nối. Báo cáo cũ phủ nhiều tài khoản hơn (hoặc chưa ghi tài khoản) không đưa lại.
    return reportForCurrentAccounts(bizId) ?? { notice: "Chưa có báo cáo Ads cho tài khoản đang nối — gọi chay_bao_cao_ads để làm báo cáo mới." };
  });
  r.post("/v1/ads/:id/action", ({ bizId, params, body, actor }) => {
    const p = z.object({ type: z.enum(["pause_ad", "resume_ad", "update_budget"]), amount: z.number().int().positive().optional() }).parse(body);
    return proposeManualAction(bizId, params.id, p.type, p.amount, actor);
  });

  // ---------------- Rules & actions ----------------
  r.get("/v1/rules", ({ bizId }) => q.all<Row>("SELECT * FROM rule WHERE biz_id = ? AND status != 'archived' ORDER BY priority DESC", bizId).map((rule) => ({
    ...rule, lastRun: q.get("SELECT * FROM rule_run WHERE rule_id = ? ORDER BY created_at DESC LIMIT 1", rule.id),
  })));
  r.post("/v1/rules/:id/dry-run", ({ bizId, params, actor }) => runRule(bizId, params.id, { forceDryRun: true, actor }));
  r.post("/v1/rules/:id/mode", ({ bizId, params, body, actor }) => {
    const p = z.object({ mode: z.enum(["dry_run", "live"]), confirm: z.literal(true).optional() }).parse(body);
    const rule = byId<Row>("rule", params.id);
    if (!rule || rule.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không thấy rule", 404);
    if (p.mode === "live") {
      if (!p.confirm) throw new AppError("CONFIRM_REQUIRED", "Bật live cần xác nhận rõ (confirm: true)");
      const dry = q.scalar<number>("SELECT COUNT(*) FROM rule_run WHERE rule_id = ? AND rule_version = ? AND mode = 'dry_run'", rule.id, rule.version);
      if (!dry) throw new AppError("DRY_RUN_REQUIRED", "Rule phiên bản này chưa chạy dry-run lần nào — chạy dry-run trước khi bật live");
    }
    update("rule", rule.id, { mode: p.mode });
    audit(bizId, actor, "rule.mode_changed", { type: "rule", id: rule.id }, { from: rule.mode, to: p.mode, version: rule.version });
    return byId("rule", rule.id);
  });
  r.put("/v1/rules/:id/status", ({ bizId, params, body, actor }) => {
    const rule = byId<Row>("rule", params.id);
    if (!rule || rule.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không thấy rule", 404);
    const status = z.enum(["active", "paused"]).parse(body.status);
    update("rule", rule.id, { status, consecutive_errors: 0 });
    audit(bizId, actor, "rule.status", { type: "rule", id: rule.id }, { status });
    return byId("rule", rule.id);
  });
  r.get("/v1/rule-runs", ({ bizId }) => q.all("SELECT rr.*, r.name FROM rule_run rr JOIN rule r ON r.id = rr.rule_id WHERE rr.biz_id = ? ORDER BY rr.created_at DESC LIMIT 30", bizId));
  r.get("/v1/actions", ({ bizId }) => q.all("SELECT a.*, ad.name target_name FROM action a LEFT JOIN ad ON ad.id = a.target_id WHERE a.biz_id = ? ORDER BY a.created_at DESC LIMIT 80", bizId));
  r.post("/v1/actions/:id/revert", ({ bizId, params, actor }) => revertAction(bizId, params.id, actor));

  // ---------------- Reports ----------------
  r.get("/v1/reports/summary", async ({ bizId, query }) => {
    const days = Math.min(Number(query.days ?? 7), 30);
    const from = new Date(Date.now() - days * 86400_000).toISOString();
    const wl = query.whitelist === "1";
    const ads = q.all<Row>(`SELECT a.id, a.platform FROM ad a ${wl ? "JOIN ad_account x ON x.id = a.ad_account_id AND x.whitelisted = 1 " : ""}WHERE a.biz_id = ?`, bizId);
    const m = sumMetrics(ads.flatMap((a) => latestDaily(bizId, a.id, dayStr(days - 1))));
    const postAgg = q.get<Row>(`SELECT COALESCE(SUM(json_extract(metrics,'$.reach')),0) reach, COALESCE(SUM(json_extract(metrics,'$.reactions') + json_extract(metrics,'$.comments') + json_extract(metrics,'$.shares')),0) eng
      FROM post_metric_snapshot s WHERE biz_id = ? AND captured_at = (SELECT MAX(captured_at) FROM post_metric_snapshot x WHERE x.post_id = s.post_id)`, bizId)!;
    const conversations = q.scalar<number>("SELECT COUNT(*) FROM conversation WHERE biz_id = ? AND created_at >= ?", bizId, from);
    const leads = q.scalar<number>("SELECT COUNT(*) FROM lead WHERE biz_id = ? AND grade IN ('warm','hot')", bizId);
    const orders = q.scalar<number>("SELECT COUNT(*) FROM orders WHERE biz_id = ? AND created_at >= ?", bizId, from);
    // Tự nhiên: lấy chỉ số thật của các Trang đã chọn cho báo cáo (cùng nguồn báo cáo Telegram).
    // Chỉ khi không Trang nào đo được mới quay về tổng bài do hệ thống đăng.
    const pi = query.whitelist === "1" ? null : await pageInsights(bizId, days, new Date(), query.fresh === "1").catch(() => null);
    const measured = pi?.pages.filter((p) => p.measured) ?? [];
    const organicReach = measured.length ? measured.reduce((a, p) => a + p.reach, 0) : postAgg.reach;
    const organicEng = measured.length ? measured.reduce((a, p) => a + p.engagement, 0) : postAgg.eng;
    const reach = (m.reach ?? 0) + organicReach;
    const engaged = m.clicks + organicEng;
    const minConf = bizSettings(bizId).attributionMinConfidence;
    const attributed = q.scalar<number>("SELECT COUNT(DISTINCT conversation_id) FROM attribution_link WHERE biz_id = ? AND confidence >= ?", bizId, minConf);
    const allConv = q.scalar<number>("SELECT COUNT(*) FROM conversation WHERE biz_id = ?", bizId);
    return {
      ...(wl ? { adAccounts: q.all<Row>("SELECT name FROM ad_account WHERE biz_id = ? AND whitelisted = 1 ORDER BY name", bizId).map((x) => x.name) } : {}),
      organic: pi ? { from: pi.days[0], to: pi.days[pi.days.length - 1], fetchedAt: pi.fetchedAt, reach: organicReach, engagement: organicEng,
        prevReach: measured.reduce((a, p) => a + p.prevReach, 0), prevEngagement: measured.reduce((a, p) => a + p.prevEngagement, 0), pages: pi.pages, series: pi.series } : null,
      totals: { reach, engaged, adReach: m.reach ?? 0, organicReach, conversations, leads, orders, spend: m.spend, clicks: m.clicks, results: m.results, cpa: m.results ? Math.round(m.spend / m.results) : null, costPerOrder: orders ? Math.round(m.spend / orders) : null },
      funnel: [
        { stage: "Lượt tiếp cận", value: reach }, { stage: "Tương tác", value: engaged }, { stage: "Hội thoại", value: conversations + m.results },
        { stage: "Lead ấm/nóng", value: leads + Math.round(m.results * 0.35) }, { stage: "Khách hàng (đơn)", value: orders },
      ],
      attribution: { coverage: allConv ? attributed / allConv : 0, minConfidence: minConf, byMethod: q.all("SELECT method, COUNT(*) n, AVG(confidence) conf FROM attribution_link WHERE biz_id = ? GROUP BY method ORDER BY conf DESC", bizId) },
      topPosts: q.all(`SELECT p.id, p.title, p.kind, c.platform, s.score, (SELECT metrics FROM post_metric_snapshot x WHERE x.post_id = p.id ORDER BY captured_at DESC LIMIT 1) metrics
        FROM post p JOIN channel c ON c.id = p.channel_id JOIN post_score s ON s.post_id = p.id AND s.computed_at = (SELECT MAX(computed_at) FROM post_score y WHERE y.post_id = p.id) WHERE p.biz_id = ? ORDER BY s.score DESC LIMIT 5`, bizId),
      trace: q.all(`SELECT g.title goal, ci.title content, po.title post, a.name ad, COUNT(DISTINCT al.conversation_id) conversations, COUNT(DISTINCT o.id) orders, COALESCE(SUM(o.total),0) revenue
        FROM post po LEFT JOIN content_item ci ON ci.id = po.content_item_id LEFT JOIN goal g ON g.id = ci.goal_id
        LEFT JOIN post_ad_link l ON l.post_id = po.id LEFT JOIN ad a ON a.id = l.ad_id
        LEFT JOIN attribution_link al ON al.ad_id = a.id AND al.confidence >= ? LEFT JOIN orders o ON o.conversation_id = al.conversation_id
        WHERE po.biz_id = ? GROUP BY po.id ORDER BY conversations DESC, po.published_at DESC LIMIT 10`, minConf, bizId),
      revenueBySource: q.all("SELECT COALESCE(source,'khác') source, COUNT(*) orders, SUM(total) revenue FROM orders WHERE biz_id = ? AND created_at >= ? GROUP BY 1 ORDER BY revenue DESC", bizId, from),
    };
  });
}
