import { createReadStream, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { audit, bizSettings, byId, defaultBizId, insert, isKilled, q, update, type Row } from "@dotaka/db";
import { MCP_SCOPES, PLATFORMS, live, platformDef, sendTelegram } from "@dotaka/connectors";
import { jevEnabled } from "@dotaka/jev";
import { effectiveProvider } from "@dotaka/llm-gateway";
import {
  activeAdBudget, AUTOMATION_TYPES, automationCounts, createConnection, credsOf, deleteAutomation, disconnect, enqueue, importAds, publicAutomation, publicConnection,
  runAutomation, saveAutomation, setAutomationLive, setAutomationStatus, setWhitelist, syncAdMetrics, testConnection, today,
  attributionInfo, attributionOptions, liveMetaToken, applyPancakeOrderList,
  assignAudiences, cachedDnaTargeting, dnaAdsetTargeting, dnaPersonas, dnaTargeting, dnaTemplates, type AdsetTargeting,
  automationProductOptions, attachLandings, pastAdsFor, reusePastCreatives,
} from "@dotaka/orchestrator";
import { AppError, decryptSecret, sha256 } from "@dotaka/shared";
import { currentBizId, routes } from "../http.ts";

/** Connections hub, whitelist, automation configs, quick ad publish, ad templates, MCP keys. */
export function connectRoutes(app: FastifyInstance) {
  const r = routes(app);

  // ---------------- Platforms & connections ----------------
  r.get("/v1/platforms", ({ bizId }) => {
    const eff = effectiveProvider(bizId);
    return PLATFORMS.map((p) => ({
      ...p,
      count: p.key === "whitelist"
        ? q.scalar<number>("SELECT COUNT(*) FROM ad_account WHERE biz_id = ? AND whitelisted = 1", bizId) + q.scalar<number>("SELECT COUNT(*) FROM channel WHERE biz_id = ? AND platform = 'facebook' AND whitelisted = 1 AND connection_id IS NOT NULL", bizId)
        : p.key === "ai" ? (eff.provider !== "sandbox" && eff.ready !== false ? 1 : 0) + (jevEnabled() ? 1 : 0)
        : q.scalar<number>("SELECT COUNT(*) FROM connection WHERE biz_id = ? AND platform = ? AND status != 'revoked'", bizId, p.key),
      ...(p.key === "ai" ? { ai: { claude: eff.provider, jev: jevEnabled() } } : {}),
    }));
  });
  r.get("/v1/connections", ({ bizId, query }) =>
    q.all<Row>(`SELECT * FROM connection WHERE biz_id = ? ${query.all ? "" : "AND status != 'revoked'"} ${query.platform ? "AND platform = ?" : ""} ORDER BY created_at DESC`, bizId, ...(query.platform ? [query.platform] : [])).map(publicConnection));
  r.post("/v1/connections", ({ bizId, body, actor }) => {
    const p = z.object({ platform: z.string(), name: z.string().optional(), mode: z.enum(["live", "sandbox"]), credentials: z.record(z.string(), z.string()).default({}), config: z.record(z.string(), z.string()).default({}) }).parse(body);
    return createConnection(bizId, p, actor);
  });
  r.put("/v1/connections/:id", ({ bizId, params, body, actor }) => {
    const c = byId<Row>("connection", params.id);
    if (!c || c.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy kết nối", 404);
    const p = z.object({ display_name: z.string().min(1).optional(), config: z.record(z.string(), z.string()).optional() }).parse(body);
    const allowed = new Set((platformDef(c.platform)?.fields ?? []).filter((f) => !f.secret).map((f) => f.key));
    const cfg = { ...(c.config ?? {}), ...Object.fromEntries(Object.entries(p.config ?? {}).filter(([k]) => allowed.has(k))) };
    update("connection", c.id, { ...(p.display_name ? { display_name: p.display_name } : {}), config: cfg });
    audit(bizId, actor, "connection.updated", { type: "connection", id: c.id }, { display_name: p.display_name, config: p.config });
    return publicConnection(byId<Row>("connection", c.id)!);
  });
  r.post("/v1/connections/:id/test", ({ bizId, params, actor }) => testConnection(bizId, params.id, actor));
  r.post("/v1/connections/:id/import", async ({ bizId, params, actor }) => {
    const res = await importAds(bizId, params.id, actor);
    const accounts = q.all<Row>("SELECT id FROM ad_account WHERE connection_id = ?", params.id).map((a) => a.id);
    // Backfill 7 days so charts and rules have history right away.
    const snapshots = accounts.length ? await syncAdMetrics(bizId, today(), { since: today(new Date(Date.now() - 6 * 86400_000)), accountIds: accounts }) : 0;
    return { ...res, snapshots };
  });
  r.del("/v1/connections/:id", ({ bizId, params, actor }) => disconnect(bizId, params.id, actor));
  r.post("/v1/connections/:id/telegram-test", async ({ bizId, params }) => {
    const c = byId<Row>("connection", params.id);
    if (!c || c.biz_id !== bizId || c.platform !== "telegram") throw new AppError("NOT_FOUND", "Không tìm thấy kết nối Telegram", 404);
    if (c.mode !== "live") return { ok: true, detail: "Mô phỏng: tin nhắn được ghi vào log thay vì gửi thật" };
    await live.telegramSend(credsOf(c) as any, c.config.chat_id, "✅ TAKI Agentic AI đã kết nối Telegram — cảnh báo quảng cáo sẽ gửi về đây.");
    return { ok: true, detail: "Đã gửi tin nhắn thử" };
  });
  r.get("/v1/connections/:id/orders", async ({ bizId, params }) => {
    const c = byId<Row>("connection", params.id);
    if (!c || c.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy kết nối", 404);
    if (c.mode !== "live") return q.all("SELECT id, customer_name customer, total, status, created_at createdAt FROM orders WHERE biz_id = ? ORDER BY created_at DESC LIMIT 30", bizId);
    if (c.platform === "pancake") {
      const list = await live.pancakeOrders(credsOf(c) as any, c.config?.shop_id || c.config?.shops?.[0]?.externalId || c.external_account_id);
      applyPancakeOrderList(bizId, list); // mở danh sách = làm mới trạng thái các đơn đã đẩy từ hệ thống
      return list;
    }
    if (c.platform === "nhanh") return live.nhanhOrders({ ...(credsOf(c) as any), app_id: c.config.app_id, business_id: c.config.business_id });
    throw new AppError("NOT_SUPPORTED", "Kết nối này không có đơn hàng");
  });

  // ---------------- Google Search Console: chỉ số SEO (chỉ đọc) ----------------
  r.get("/v1/connections/:id/search-console", async ({ bizId, params, query }) => {
    const c = byId<Row>("connection", params.id);
    if (!c || c.biz_id !== bizId || c.platform !== "search_console") throw new AppError("NOT_FOUND", "Không tìm thấy kết nối Search Console", 404);
    const days = Math.max(7, Math.min(480, Number(query.days) || 28));
    const sites: string[] = c.config?.sites ?? (c.config?.site_url ? [c.config.site_url] : []);
    const site = sites.includes(String(query.site)) ? String(query.site) : c.config?.site_url ?? sites[0];
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const end = new Date(Date.now() - 86400_000); // dữ liệu "all" có tới hôm qua (bản tạm)
    const start = new Date(end.getTime() - (days - 1) * 86400_000);
    const range = { startDate: ymd(start), endDate: ymd(end) };
    type R = { keys: string[]; clicks: number; impressions: number; ctr: number; position: number };
    let byDate: R[], topQueries: R[], topPages: R[], total: R[];
    if (c.mode !== "live") {
      const rnd = (n: number) => Math.round(n * (0.75 + Math.random() * 0.5));
      byDate = Array.from({ length: days }, (_, i) => { const imp = rnd(1200); const cl = rnd(45); return { keys: [ymd(new Date(start.getTime() + i * 86400_000))], clicks: cl, impressions: imp, ctr: cl / imp, position: 8 + Math.random() * 6 }; });
      topQueries = ["khóa học ai cho doanh nghiệp", "ai marketing", "taki academy", "chatgpt cho ceo", "học ai ở đâu"].map((k, i) => ({ keys: [k], clicks: rnd(300 / (i + 1)), impressions: rnd(4000 / (i + 1)), ctr: 0.05, position: 3 + i * 2 }));
      topPages = ["/", "/khoa-hoc-ai", "/blog/ai-marketing", "/lien-he"].map((k, i) => ({ keys: [`https://taki.vn${k}`], clicks: rnd(400 / (i + 1)), impressions: rnd(6000 / (i + 1)), ctr: 0.06, position: 4 + i * 2 }));
      const cl = byDate.reduce((a, x) => a + x.clicks, 0), im = byDate.reduce((a, x) => a + x.impressions, 0);
      total = [{ keys: [], clicks: cl, impressions: im, ctr: cl / im, position: 10.5 }];
    } else {
      if (!site) throw new AppError("INVALID", "Kết nối chưa có website — bấm Kiểm tra để tải danh sách website");
      const cr = credsOf(c) as any;
      [total, byDate, topQueries, topPages] = await Promise.all([
        live.gscQuery(cr, site, { ...range }),
        live.gscQuery(cr, site, { ...range, dimensions: ["date"], rowLimit: 500 }),
        live.gscQuery(cr, site, { ...range, dimensions: ["query"], rowLimit: 20 }),
        live.gscQuery(cr, site, { ...range, dimensions: ["page"], rowLimit: 20 }),
      ]);
    }
    const flat = (x: R) => ({ key: x.keys[0] ?? "", clicks: x.clicks, impressions: x.impressions, ctr: x.ctr, position: x.position });
    const t = total[0] ?? { keys: [], clicks: 0, impressions: 0, ctr: 0, position: 0 };
    return { site, sites, days, ...range, totals: flat(t), byDate: byDate.map(flat), topQueries: topQueries.map(flat), topPages: topPages.map(flat) };
  });

  // ---------------- Google Analytics 4: lượng truy cập website (chỉ đọc) ----------------
  r.get("/v1/connections/:id/ga4", async ({ bizId, params, query }) => {
    const c = byId<Row>("connection", params.id);
    if (!c || c.biz_id !== bizId || c.platform !== "ga4") throw new AppError("NOT_FOUND", "Không tìm thấy kết nối Google Analytics", 404);
    const days = Math.max(7, Math.min(480, Number(query.days) || 28));
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const end = new Date(Date.now() - 86400_000); // tới hôm qua (hôm nay chưa đủ ngày)
    const start = new Date(end.getTime() - (days - 1) * 86400_000);
    const range = { startDate: ymd(start), endDate: ymd(end) };
    const M = ["sessions", "totalUsers", "newUsers", "screenPageViews", "engagementRate", "averageSessionDuration", "keyEvents"] as const;
    type R = { key: string; sessions: number; totalUsers: number; newUsers: number; screenPageViews: number; engagementRate: number; averageSessionDuration: number; keyEvents: number };
    const zero = { sessions: 0, totalUsers: 0, newUsers: 0, screenPageViews: 0, engagementRate: 0, averageSessionDuration: 0, keyEvents: 0 };
    let totals: R, byDate: R[], channels: R[], sources: R[], pages: R[];
    if (c.mode !== "live") {
      const rnd = (n: number) => Math.round(n * (0.75 + Math.random() * 0.5));
      const fake = (key: string, s: number): R => ({ key, sessions: rnd(s), totalUsers: rnd(s * 0.8), newUsers: rnd(s * 0.6), screenPageViews: rnd(s * 2.1), engagementRate: 0.55, averageSessionDuration: 95, keyEvents: rnd(s * 0.02) });
      byDate = Array.from({ length: days }, (_, i) => fake(ymd(new Date(start.getTime() + i * 86400_000)).replace(/-/g, ""), 120));
      channels = [["Organic Search", 1800], ["Organic Social", 900], ["Direct", 700], ["Paid Social", 400]].map(([k, n]) => fake(k as string, n as number));
      sources = [["google / organic", 1700], ["facebook.com / referral", 600], ["(direct) / (none)", 700]].map(([k, n]) => fake(k as string, n as number));
      pages = ["/", "/khoa-hoc-ai", "/blog/ai-marketing"].map((k, i) => fake(k, 900 / (i + 1)));
      totals = fake("", 3800);
    } else {
      const pid = String(c.config?.property_id ?? "");
      if (!pid) throw new AppError("INVALID", "Kết nối chưa có Property ID — bấm Kiểm tra hoặc kết nối lại với Property ID");
      const cr = credsOf(c) as any;
      const map = (rows: live.Ga4Row[]): R[] => rows.map((x) => ({ key: x.dims.join(" / "), ...zero, ...Object.fromEntries(M.map((m) => [m, x.values[m] ?? 0])) }) as R);
      const [t, d, ch, src, pg] = await Promise.all([
        live.ga4Report(cr, pid, { ...range, metrics: [...M] }),
        live.ga4Report(cr, pid, { ...range, metrics: [...M], dimensions: ["date"], limit: 500 }),
        live.ga4Report(cr, pid, { ...range, metrics: [...M], dimensions: ["sessionDefaultChannelGroup"], limit: 20, orderByMetric: "sessions" }),
        live.ga4Report(cr, pid, { ...range, metrics: [...M], dimensions: ["sessionSource", "sessionMedium"], limit: 20, orderByMetric: "sessions" }),
        live.ga4Report(cr, pid, { ...range, metrics: [...M], dimensions: ["pagePath"], limit: 20, orderByMetric: "screenPageViews" }),
      ]);
      totals = map(t)[0] ?? { key: "", ...zero };
      [byDate, channels, sources, pages] = [map(d), map(ch), map(src), map(pg)];
    }
    // GA trả ngày dạng YYYYMMDD → YYYY-MM-DD cho biểu đồ.
    byDate = byDate.map((x) => ({ ...x, key: x.key.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") }));
    return { propertyId: c.config?.property_id ?? null, propertyName: c.config?.property_name ?? null, days, ...range, totals, byDate, channels, sources, pages };
  });

  // ---------------- Whitelist ----------------
  r.get("/v1/whitelist", ({ bizId }) => ({
    adAccounts: q.all(`SELECT x.id, x.platform, x.external_id, x.name, x.currency, x.whitelisted, x.status, c.display_name connection, c.mode,
      (SELECT COUNT(*) FROM ad WHERE ad_account_id = x.id) ads FROM ad_account x LEFT JOIN connection c ON c.id = x.connection_id WHERE x.biz_id = ? ORDER BY x.name`, bizId),
    pages: q.all(`SELECT ch.id, ch.platform, ch.external_id, ch.name, ch.whitelisted, c.display_name connection, c.mode FROM channel ch JOIN connection c ON c.id = ch.connection_id
      WHERE ch.biz_id = ? AND ch.kind = 'page' ORDER BY ch.name`, bizId),
  }));
  r.put("/v1/whitelist", ({ bizId, body, actor }) => {
    const p = z.object({ kind: z.enum(["ad_account", "page"]), id: z.string(), on: z.boolean() }).parse(body);
    return setWhitelist(bizId, p.kind, p.id, p.on, actor);
  });

  // ---------------- Automation configs ----------------
  r.get("/v1/automations", ({ bizId, query }) => ({
    counts: automationCounts(bizId),
    items: q.all<Row>(`SELECT * FROM automation WHERE biz_id = ? ${query.type ? "AND type = ?" : ""} ORDER BY created_at DESC`, bizId, ...(query.type ? [query.type] : [])).map(publicAutomation),
  }));
  r.get("/v1/automation-options", ({ bizId }) => ({
    adAccounts: q.all("SELECT x.id, x.platform, x.name, x.external_id, x.whitelisted, c.mode FROM ad_account x LEFT JOIN connection c ON c.id = x.connection_id WHERE x.biz_id = ? AND x.status = 'active' ORDER BY x.name", bizId),
    ads: q.all("SELECT a.id, a.name, a.status, a.platform, a.daily_budget, a.ad_account_id, cp.name campaign FROM ad a LEFT JOIN campaign cp ON cp.id = a.campaign_id WHERE a.biz_id = ? ORDER BY cp.name, a.name", bizId),
    channels: q.all("SELECT id, platform, kind, name, whitelisted, connection_id FROM channel WHERE biz_id = ? AND enabled = 1 ORDER BY name", bizId),
    // Trang để chạy quảng cáo: theo whitelist + có kết nối, KHÔNG cần bật kênh (bật kênh = đăng bài / chăm sóc; Trang chỉ dùng chạy ads thường tắt).
    adPages: q.all("SELECT id, platform, kind, name, whitelisted, connection_id FROM channel WHERE biz_id = ? AND platform = 'facebook' AND kind = 'page' AND whitelisted = 1 AND connection_id IS NOT NULL AND json_extract(meta, '$.removedAt') IS NULL ORDER BY name", bizId),
    templates: q.all("SELECT id, name, platform, definition FROM ad_template WHERE biz_id = ? ORDER BY name", bizId),
    products: automationProductOptions(bizId),
    sheets: q.all<Row>("SELECT id, display_name, mode, config FROM connection WHERE biz_id = ? AND platform = 'sheets' AND status != 'revoked'", bizId).map((c) => ({ id: c.id, name: c.display_name, mode: c.mode, defaultSpreadsheet: c.config?.default_spreadsheet ?? "" })),
    telegram: !!q.get("SELECT id FROM connection WHERE biz_id = ? AND platform = 'telegram' AND status = 'active'", bizId) || !!process.env.TELEGRAM_BOT_TOKEN,
  }));
  const AutoBody = z.object({ type: z.enum(AUTOMATION_TYPES), name: z.string(), config: z.unknown() });
  r.post("/v1/automations", ({ bizId, body, actor }) => saveAutomation(bizId, AutoBody.parse(body), actor));
  r.put("/v1/automations/:id", ({ bizId, params, body, actor }) => saveAutomation(bizId, { ...AutoBody.parse(body), id: params.id }, actor));
  r.del("/v1/automations/:id", ({ bizId, params, actor }) => deleteAutomation(bizId, params.id, actor));
  r.post("/v1/automations/:id/status", ({ bizId, params, body, actor }) => setAutomationStatus(bizId, params.id, z.object({ on: z.boolean() }).parse(body).on, actor));
  r.post("/v1/automations/:id/live", ({ bizId, params, body, actor }) => {
    const p = z.object({ on: z.boolean(), confirm: z.literal(true).optional() }).parse(body);
    if (p.on && !p.confirm) throw new AppError("CONFIRM_REQUIRED", "Bật LIVE cần xác nhận");
    return setAutomationLive(bizId, params.id, p.on, actor);
  });
  r.post("/v1/automations/:id/run", ({ bizId, params, body, actor }) => runAutomation(bizId, params.id, { dryRun: !!body.dryRun, actor }));
  r.get("/v1/automations/:id/runs", ({ bizId, params }) => {
    const a = byId<Row>("automation", params.id);
    if (!a || a.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy cấu hình", 404);
    if (a.rule_id) return q.all<Row>("SELECT id, mode, evaluated, matched, summary, created_at FROM rule_run WHERE rule_id = ? ORDER BY created_at DESC LIMIT 30", a.rule_id)
      .map((x) => ({ id: x.id, created_at: x.created_at, status: x.mode, text: `Khớp ${x.matched}/${x.evaluated} ad`, lines: x.summary?.lines ?? [] }));
    return q.all<Row>("SELECT * FROM automation_run WHERE automation_id = ? ORDER BY created_at DESC LIMIT 30", a.id).map((x) => ({ id: x.id, created_at: x.created_at, status: x.status, text: x.result?.text, lines: x.result?.lines ?? [], url: x.result?.url }));
  });
  app.get("/v1/automations/:id/export.csv", async (req, reply) => {
    const id = (req.params as Row).id as string;
    const a = byId<Row>("automation", id);
    const file = join(resolve(process.env.DATA_DIR ?? "data", "exports"), `${id}.csv`);
    if (!a || a.biz_id !== currentBizId(req) || !existsSync(file)) return reply.status(404).send({ code: "NOT_FOUND", message: "Chưa có file — hãy chạy cấu hình trước" });
    reply.header("content-disposition", `attachment; filename="chi-so-ads-${today()}.csv"`).type("text/csv; charset=utf-8");
    return reply.send(createReadStream(file));
  });

  // ---------------- Ad templates ----------------
  const Template = z.object({
    name: z.string().min(1), platform: z.enum(["meta", "tiktok"]).default("meta"),
    definition: z.object({
      objective: z.enum(["messages", "engagement", "sales", "traffic"]).default("messages"),
      audience: z.object({
        locations: z.array(z.string()).default(["VN"]), ageMin: z.number().int().min(13).max(65).default(25), ageMax: z.number().int().min(13).max(65).default(55),
        genders: z.array(z.number().int().min(1).max(2)).default([]),
        // Plain strings are notes for the Ads Agent; {id,name} (from the interest search) are sent to Facebook.
        interests: z.array(z.union([z.string(), z.object({ id: z.string(), name: z.string() })])).default([]),
        geo: z.array(z.object({ type: z.enum(["city", "region"]), key: z.string(), name: z.string() })).default([]),
      }).default({} as any),
      // ads-os fields: Chuyển đổi needs a pixel + event; Advantage+ audience on by default (age/gender become hints).
      pixelId: z.string().nullable().default(null),
      conversionEvent: z.string().nullable().default(null),
      // Chuyển đổi tùy chỉnh của tài khoản (vd. "vào trang /thanks" = đăng ký thật) — có thì nhóm quảng cáo tối ưu theo nó, thay cho sự kiện chuẩn.
      customConversionId: z.string().regex(/^\d+$/).nullable().default(null),
      customConversionName: z.string().nullable().default(null),
      advantageAudience: z.boolean().default(true),
      budget: z.object({ type: z.literal("daily").default("daily"), amount: z.number().int().positive().default(1_000_000), currency: z.string().default("VND") }).default({} as any),
      targetCpa: z.number().int().positive().nullable().default(null),
      naming: z.string().default("{date}_{page}_{postId}_{template}"),
      cta: z.string().default("MESSAGE_PAGE"),
      placements: z.union([z.literal("auto"), z.object({ automatic: z.boolean(), publisherPlatforms: z.array(z.string()).optional(), facebookPositions: z.array(z.string()).optional(), instagramPositions: z.array(z.string()).optional() })]).default("auto"),
      note: z.string().default(""),
    }).superRefine((d, ctx) => {
      if (d.objective !== "sales") return;
      if (!d.pixelId) ctx.addIssue({ code: "custom", message: "Mục tiêu Chuyển đổi cần chọn pixel", path: ["pixelId"] });
      else if (!d.customConversionId && !live.CONVERSION_EVENTS.some((e) => e.value === d.conversionEvent)) ctx.addIssue({ code: "custom", message: "Mục tiêu Chuyển đổi cần chọn sự kiện chuyển đổi", path: ["conversionEvent"] });
    }),
  });
  r.get("/v1/ad-templates", ({ bizId }) => q.all<Row>("SELECT * FROM ad_template WHERE biz_id = ? ORDER BY created_at DESC", bizId).map((t) => ({
    ...t, used: q.scalar<number>("SELECT COUNT(*) FROM ad_candidate WHERE ad_template_id = ?", t.id),
  })));
  r.post("/v1/ad-templates", ({ bizId, body, actor }) => {
    const p = Template.parse(body);
    const row = insert("ad_template", { biz_id: bizId, name: p.name, platform: p.platform, definition: p.definition });
    audit(bizId, actor, "ad_template.created", { type: "ad_template", id: row.id }, { name: p.name });
    return row;
  });
  r.put("/v1/ad-templates/:id", ({ bizId, params, body, actor }) => {
    const t = byId<Row>("ad_template", params.id);
    if (!t || t.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy mẫu", 404);
    const p = Template.parse(body);
    update("ad_template", t.id, { name: p.name, platform: p.platform, definition: p.definition });
    audit(bizId, actor, "ad_template.updated", { type: "ad_template", id: t.id }, { name: p.name });
    return byId("ad_template", t.id);
  });
  r.del("/v1/ad-templates/:id", ({ bizId, params, actor }) => {
    const t = byId<Row>("ad_template", params.id);
    if (!t || t.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy mẫu", 404);
    q.run("UPDATE ad_candidate SET ad_template_id = NULL WHERE ad_template_id = ? AND status IN ('published','failed','rejected')", t.id);
    if (q.get("SELECT id FROM ad_candidate WHERE ad_template_id = ?", t.id)) throw new AppError("IN_USE", "Mẫu đang được dùng bởi đề xuất chưa xử lý");
    q.run("DELETE FROM ad_template WHERE id = ?", t.id);
    audit(bizId, actor, "ad_template.deleted", { type: "ad_template", id: t.id }, { name: t.name });
    return { ok: true };
  });

  // ---------------- Meta helpers ported from ads-os (pixels, targeting search, reach, validate_only) ----------------
  const metaToken = (adAccountId: unknown) => {
    const t = liveMetaToken(String(adAccountId ?? ""));
    if (!t) throw new AppError("NOT_LIVE", "Cần tài khoản quảng cáo Facebook đã kết nối thật (không phải demo)");
    return t;
  };
  r.get("/v1/ads/meta/options", () => ({ objectives: live.META_OBJECTIVES, conversionEvents: live.CONVERSION_EVENTS }));
  r.get("/v1/ads/meta/custom-conversions", async ({ query }) => {
    const t = liveMetaToken(String(query.adAccountId ?? ""));
    return t ? live.listCustomConversions(t.token, t.acc.external_id) : [];
  });
  r.get("/v1/ads/meta/pixels", async ({ query }) => {
    const t = liveMetaToken(String(query.adAccountId ?? ""));
    return t ? live.listPixels(t.token, t.acc.external_id) : [];
  });
  r.get("/v1/ads/meta/search", async ({ query }) => {
    const { token } = metaToken(query.adAccountId);
    const text = String(query.q ?? "").trim();
    if (text.length < 2) return [];
    return query.kind === "location" ? live.searchLocations(token, text, String(query.country ?? "VN")) : live.searchInterests(token, text);
  });
  r.post("/v1/ads/meta/estimate", async ({ bizId, body }) => {
    const p = z.object({ adAccountId: z.string(), templateId: z.string().optional(), definition: z.any().optional() }).parse(body);
    const { token, acc } = metaToken(p.adAccountId);
    const tpl = p.templateId ? byId<Row>("ad_template", p.templateId) : null;
    if (tpl && tpl.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy mẫu", 404);
    const def = tpl?.definition ?? p.definition ?? {};
    const obj = live.META_OBJECTIVES[(def.objective in live.META_OBJECTIVES ? def.objective : "messages") as keyof typeof live.META_OBJECTIVES];
    return live.estimateReach(token, acc.external_id, live.templateTargeting(def), obj.optimizationGoal);
  });
  /** "Kiểm tra trước": Facebook checks the campaign with validate_only — creates NOTHING. Partial check by design. */
  r.post("/v1/ads/quick/check", async ({ bizId, body }) => {
    const p = z.object({ adAccountId: z.string(), channelId: z.string(), templateId: z.string().nullable().default(null), dailyBudget: z.number().int().positive(), postExternalId: z.string(), name: z.string().optional() }).parse(body);
    const t = liveMetaToken(p.adAccountId);
    if (!t) return { ok: true, live: false, note: "Tài khoản demo — không cần kiểm tra với Facebook." };
    const ch = byId<Row>("channel", p.channelId);
    const tpl = p.templateId ? byId<Row>("ad_template", p.templateId) : null;
    if (!ch || ch.biz_id !== bizId || (tpl && tpl.biz_id !== bizId)) throw new AppError("NOT_FOUND", "Không tìm thấy Fanpage hoặc mẫu", 404);
    const spec = live.metaBoostSpec({ accountExternalId: t.acc.external_id, pageExternalId: ch.external_id, postExternalId: p.postExternalId, name: p.name || "Kiểm tra trước", dailyBudget: p.dailyBudget, currency: t.acc.currency, template: tpl?.definition });
    try {
      await live.validateBoost(t.token, spec);
      return { ok: true, live: true, objective: spec.objective, note: "Facebook đã kiểm tra bước chiến dịch: hợp lệ. Đây là kiểm một phần (tài khoản, token, quyền tạo quảng cáo) — chưa bảo chứng cả chuỗi." };
    } catch (e) {
      return { ok: false, live: true, objective: spec.objective, error: e instanceof Error ? e.message : String(e) };
    }
  });

  // ---------------- "Không tắt oan": attribution window (ads-os) ----------------
  r.get("/v1/ads/attribution", ({ bizId }) => {
    const info: any = attributionInfo(bizId);
    return { settings: (bizSettings(bizId) as any).adsAttribution ?? {}, effective: attributionOptions(bizId) ?? null, measuredDays: info.days, samples: info.samples, curve: info.curve ?? [] };
  });
  r.put("/v1/ads/attribution", ({ bizId, body, actor }) => {
    const p = z.object({ enabled: z.boolean().optional(), days: z.number().int().min(0).max(30).nullable().optional(), minConversions: z.number().int().min(0).max(1000).optional(), minClicks: z.number().int().min(0).max(100000).optional() }).parse(body);
    const s = bizSettings(bizId) as any;
    const next = { ...(s.adsAttribution ?? {}), ...p };
    if (next.days === null) delete next.days; // null = measure automatically again
    update("biz", bizId, { settings: { ...s, adsAttribution: next } });
    audit(bizId, actor, "ads.attribution_changed", { type: "biz", id: bizId }, next);
    return { settings: next, effective: attributionOptions(bizId) ?? null };
  });

  // ---------------- Quick ad publish (Đăng quảng cáo nhanh) ----------------
  /**
   * Bài trên Fanpage. Không có `paged` → mảng 25 bài mới nhất (như cũ). `paged=1` → `{ posts, after }` có "Tải thêm":
   * `after` = con trỏ trang kế, `until` = YYYY-MM-DD (bài đăng trước hết ngày đó), `kind=video` = chỉ video/reel.
   */
  r.get("/v1/pages/:id/posts", async ({ bizId, params, query }) => {
    const ch = byId<Row>("channel", params.id);
    if (!ch || ch.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy Fanpage", 404);
    const paged = !!query.paged;
    const videoOnly = query.kind === "video";
    const untilDate = typeof query.until === "string" && /^\d{4}-\d{2}-\d{2}$/.test(query.until) ? new Date(`${query.until}T23:59:59+07:00`) : null;
    const after = typeof query.after === "string" && query.after ? query.after : null;
    const conn = ch.connection_id ? byId<Row>("connection", ch.connection_id) : undefined;
    if (conn?.mode === "live" && ch.secret_ciphertext) {
      const token = decryptSecret(ch.secret_ciphertext);
      if (!paged) return attachLandings(ch.id, await live.metaPagePosts(ch.external_id, token)); // trang đích lấy từ content của bài
      const page = await live.metaPagePostsPage(ch.external_id, token, { limit: 25, after, until: untilDate ? Math.floor(untilDate.getTime() / 1000) : null, kind: videoOnly ? "video" : "all" });
      return { posts: attachLandings(ch.id, page.posts), after: page.after };
    }
    const offset = paged && after && /^\d+$/.test(after) ? Number(after) : 0;
    const where = [`channel_id = ?`, ...(videoOnly ? [`kind IN ('video','reel')`] : []), ...(untilDate ? [`published_at <= ?`] : [])].join(" AND ");
    const rows = q.all<Row>(`SELECT external_id, title, body, published_at, permalink, kind FROM post WHERE ${where} ORDER BY published_at DESC LIMIT 26 OFFSET ?`, ch.id, ...(untilDate ? [untilDate.toISOString()] : []), offset);
    const stored = rows.slice(0, 25).map((p) => ({ externalId: p.external_id, text: p.body || p.title, createdAt: p.published_at, image: null, permalink: p.permalink, kind: p.kind }));
    if (paged && (stored.length || offset || videoOnly || untilDate)) return { posts: stored, after: rows.length > 25 ? String(offset + 25) : null };
    if (stored.length) return stored;
    // Sandbox page with no posts yet: offer demo posts so the flow can be tried end to end.
    const demo = ["Doanh nghiệp 30 nhân sự dùng AI cắt 40% việc lặp lại — học cách làm trong 1 buổi", "Chủ doanh nghiệp: 5 việc nên giao cho AI ngay tuần này", "Lịch khai giảng AI Business System tháng tới — còn 20 chỗ"]
      .map((t, i) => ({ externalId: `${ch.external_id}_demo${i + 1}`, text: t, createdAt: new Date(Date.now() - (i + 1) * 5 * 3600_000).toISOString(), image: null, permalink: null, kind: "post" }));
    return paged ? { posts: demo, after: null } : demo;
  });
  /**
   * Tạo chiến dịch từ bài Fanpage. `post` = 1 bài (1 nhóm, 1 quảng cáo — như trước); `posts` + `adsets` = nhiều bài và
   * nhiều nhóm trong CÙNG 1 chiến dịch: mỗi nhóm chạy mọi bài đã chọn (công thức test 1:3:3 = 1 chiến dịch, 3 nhóm, 3 bài).
   * `dailyBudget` là ngân sách/ngày của MỖI nhóm khi không truyền ngân sách riêng cho từng nhóm.
   */
  const QuickPost = z.object({ externalId: z.string(), text: z.string(), permalink: z.string().nullable().optional(), kind: z.string().optional() });
  r.post("/v1/ads/quick", async ({ bizId, body, actor }) => {
    const p = z.object({
      adAccountId: z.string(), channelId: z.string(), templateId: z.string().nullable().default(null), dailyBudget: z.number().int().positive(),
      post: QuickPost.optional(), posts: z.array(QuickPost).min(1).max(10).optional(),
      adsets: z.array(z.object({ dailyBudget: z.number().int().positive().optional(), templateId: z.string().nullable().optional(), name: z.string().max(120).optional() })).min(1).max(10).optional(),
      mode: z.enum(["test", "custom"]).optional(),
      /** "dna" = mỗi nhóm 1 chân dung khách trong DNA (nhóm có mẫu riêng thì theo mẫu); "template" = theo mẫu như trước. */
      targeting: z.enum(["dna", "template"]).default("template"),
      name: z.string().optional(), startPaused: z.boolean().default(true), confirm: z.literal(true),
    }).parse(body);
    const posts = p.posts ?? (p.post ? [p.post] : []);
    if (!posts.length) throw new AppError("INVALID", "Chọn ít nhất 1 bài viết");
    if (new Set(posts.map((x) => x.externalId)).size !== posts.length) throw new AppError("INVALID", "Một bài được chọn hai lần");
    const adsets: { dailyBudget: number; templateId: string | null; name?: string; targeting?: AdsetTargeting | null }[] = (p.adsets ?? [{}]).map((a) => ({ dailyBudget: a.dailyBudget ?? p.dailyBudget, templateId: a.templateId || null, name: a.name?.trim() || undefined }));
    if (p.mode === "test" && (adsets.length !== 3 || posts.length !== 3)) throw new AppError("INVALID", "Chế độ test 1:3:3 cần đúng 3 nhóm quảng cáo và 3 bài viết");
    const multi = posts.length > 1 || adsets.length > 1;

    const acc = byId<Row>("ad_account", p.adAccountId);
    const ch = byId<Row>("channel", p.channelId);
    if (!acc || acc.biz_id !== bizId || !ch || ch.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản hoặc Fanpage", 404);
    if (!acc.whitelisted) throw new AppError("NOT_WHITELISTED", `Tài khoản "${acc.name}" không nằm trong whitelist`);
    if (!ch.whitelisted) throw new AppError("NOT_WHITELISTED", `Fanpage "${ch.name}" không nằm trong whitelist`);
    if (acc.platform !== "meta") throw new AppError("NOT_SUPPORTED", "Đăng nhanh hiện hỗ trợ Facebook (Meta Ads)");
    if (isKilled(bizId, "ads")) throw new AppError("KILLED", "Đang bật dừng khẩn cấp quảng cáo");

    // Mẫu riêng của từng nhóm chỉ đổi nhắm mục tiêu: mục tiêu (objective) thuộc chiến dịch nên phải trùng mẫu chính.
    const tpl = p.templateId ? byId<Row>("ad_template", p.templateId) : null;
    if (p.templateId && (!tpl || tpl.biz_id !== bizId)) throw new AppError("NOT_FOUND", "Không tìm thấy mẫu quảng cáo", 404);
    const mainObjective = tpl?.definition?.objective ?? "messages";
    for (const a of adsets) {
      if (!a.templateId) continue;
      const t = byId<Row>("ad_template", a.templateId);
      if (!t || t.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không tìm thấy mẫu của nhóm quảng cáo", 404);
      if ((t.definition?.objective ?? "messages") !== mainObjective) throw new AppError("INVALID", `Mẫu "${t.name}" khác mục tiêu chiến dịch — các nhóm trong 1 chiến dịch phải cùng mục tiêu`);
    }

    const s = bizSettings(bizId);
    const totalBudget = adsets.reduce((a, x) => a + x.dailyBudget, 0);
    if (!p.startPaused && activeAdBudget(bizId) + totalBudget > s.caps.maxTotalDailyAdBudget) throw new AppError("CAP_EXCEEDED", `Vượt trần tổng ngân sách ngày ${s.caps.maxTotalDailyAdBudget.toLocaleString("vi-VN")}đ`);
    // Giới hạn "chiến dịch tạo mới/ngày": 1 lần bấm Tạo = 1 lượt, dù chiến dịch có nhiều nhóm và quảng cáo.
    const createdToday = q.scalar<number>("SELECT COUNT(*) FROM ad_candidate WHERE biz_id = ? AND created_at >= ? AND status != 'rejected'", bizId, `${today()}T00:00:00`);
    if (createdToday >= s.caps.maxAdsCreatedPerDay) throw new AppError("CAP_EXCEEDED", `Đã đạt giới hạn ${s.caps.maxAdsCreatedPerDay} lượt tạo quảng cáo/ngày (Cài đặt → Giới hạn)`);

    // Tệp theo DNA chốt ngay lúc tạo (cùng bản Sếp vừa xem ở màn hình) và lưu trong đề xuất; "Tạo lại" soạn lại theo DNA hiện tại.
    if (p.targeting === "dna") {
      const list = await dnaAdsetTargeting(bizId, adsets.length, acc.id);
      adsets.forEach((a, i) => { if (!a.templateId) a.targeting = list[i]; });
    }
    const stored = posts.map((x) => {
      const row = q.get<Row>("SELECT * FROM post WHERE channel_id = ? AND external_id = ?", ch.id, x.externalId)
        ?? insert("post", { biz_id: bizId, channel_id: ch.id, external_id: x.externalId, content_item_id: null, kind: x.kind ?? "post", title: x.text.slice(0, 90), body: x.text, published_at: new Date().toISOString(), permalink: x.permalink ?? null, ad_status: "none" });
      return row;
    });
    const cand = insert("ad_candidate", {
      biz_id: bizId, post_id: stored[0].id, platform: "meta", ad_template_id: p.templateId, daily_budget: multi ? totalBudget : adsets[0].dailyBudget, score: 0,
      reasons: [multi ? `Đăng nhanh: ${adsets.length} nhóm × ${stored.length} bài` : "Đăng nhanh thủ công", ...(p.targeting === "dna" ? ["Nhắm mục tiêu theo DNA"] : [])],
      status: "approved", ad_account_id: acc.id,
      options: {
        source: "quick", startPaused: p.startPaused, name: p.name?.trim() || undefined,
        ...(multi ? { structure: { postIds: stored.map((x) => x.id), adsets, mode: p.mode ?? "custom" } } : adsets[0].targeting ? { targeting: adsets[0].targeting } : {}),
      },
    });
    for (const x of stored) if (byId<Row>("post", x.id)?.ad_status === "none") update("post", x.id, { ad_status: "candidate" });
    enqueue("ads", "candidate.publish", { candidateId: cand.id }, { bizId, idempotencyKey: `candpub:${cand.id}` });
    audit(bizId, actor, "ad.quick_publish", { type: "ad_candidate", id: cand.id }, { account: acc.name, page: ch.name, budget: totalBudget, adsets: adsets.length, posts: stored.length, mode: p.mode ?? null, startPaused: p.startPaused, targeting: p.targeting });
    return cand;
  });

  // ---------------- Nhắm mục tiêu theo DNA (chân dung khách hàng → tệp Facebook) ----------------
  /** Bản đã soạn cho DNA đang dùng (không gọi AI) + số nhóm khách trong DNA. */
  r.get("/v1/ads/targeting/dna", ({ bizId }) => ({ personas: dnaPersonas(bizId).map((x) => x.name), targeting: cachedDnaTargeting(bizId) }));
  /** Soạn (hoặc lấy bản đã soạn) tệp theo DNA; có tài khoản Facebook thật → tra mã sở thích / tỉnh thành. refresh = soạn lại. */
  r.post("/v1/ads/targeting/dna", async ({ bizId, body, actor }) => {
    const p = z.object({ adAccountId: z.string().nullable().optional(), refresh: z.boolean().optional(), adsets: z.number().int().min(1).max(10).optional() }).parse(body ?? {});
    const t = await dnaTargeting(bizId, { adAccountId: p.adAccountId, refresh: p.refresh, actor });
    return { ...t, assigned: p.adsets ? assignAudiences(t, p.adsets) : undefined };
  });
  /** Lưu tệp theo DNA thành Mẫu quảng cáo (mỗi nhóm khách 1 mẫu "DNA · …") để chỉnh tay. */
  r.post("/v1/ads/targeting/dna/templates", async ({ bizId, body, actor }) => {
    const p = z.object({ adAccountId: z.string().nullable().optional(), objective: z.string().optional() }).parse(body ?? {});
    return dnaTemplates(bizId, { adAccountId: p.adAccountId, objective: p.objective, actor });
  });
  /**
   * "Tạo lại" một lần tạo nhanh bị lỗi: lượt mới, y nguyên bài / nhóm / ngân sách / trạng thái — vẫn qua trần ngân sách & giới hạn/ngày.
   * Nhóm nhắm theo DNA được soạn lại theo DNA hiện tại: tệp cũ có thể chính là thứ Meta từ chối (vd sở thích đã bị gộp).
   */
  r.post("/v1/ads/quick/:id/retry", async ({ bizId, params, actor }) => {
    const old = byId<Row>("ad_candidate", params.id);
    if (!old || old.biz_id !== bizId || old.options?.source !== "quick") throw new AppError("NOT_FOUND", "Không tìm thấy lần tạo", 404);
    if (old.status !== "failed") throw new AppError("INVALID", "Chỉ tạo lại được lần tạo bị lỗi");
    if (isKilled(bizId, "ads")) throw new AppError("KILLED", "Đang bật dừng khẩn cấp quảng cáo");
    const s = bizSettings(bizId);
    if (!old.options?.startPaused && activeAdBudget(bizId) + old.daily_budget > s.caps.maxTotalDailyAdBudget) throw new AppError("CAP_EXCEEDED", `Vượt trần tổng ngân sách ngày ${s.caps.maxTotalDailyAdBudget.toLocaleString("vi-VN")}đ`);
    const createdToday = q.scalar<number>("SELECT COUNT(*) FROM ad_candidate WHERE biz_id = ? AND created_at >= ? AND status != 'rejected'", bizId, `${today()}T00:00:00`);
    if (createdToday >= s.caps.maxAdsCreatedPerDay) throw new AppError("CAP_EXCEEDED", `Đã đạt giới hạn ${s.caps.maxAdsCreatedPerDay} lượt tạo quảng cáo/ngày (Cài đặt → Giới hạn)`);
    const options: Row = { ...old.options, retryOf: old.id };
    const sets = options.structure?.adsets as { targeting?: AdsetTargeting | null }[] | undefined;
    if (old.platform === "meta" && (options.targeting || sets?.some((a) => a.targeting))) {
      // Không soạn lại được (DNA đã xoá chân dung…) → giữ tệp cũ; sở thích bị gộp vẫn được connector tự thay lúc tạo.
      const list = await dnaAdsetTargeting(bizId, sets?.length || 1, old.ad_account_id).catch(() => null);
      if (list && sets) options.structure = { ...options.structure, adsets: sets.map((a, i) => (a.targeting ? { ...a, targeting: list[i] } : a)) };
      else if (list) options.targeting = list[0];
    }
    const cand = insert("ad_candidate", {
      biz_id: bizId, post_id: old.post_id, platform: old.platform, ad_template_id: old.ad_template_id, daily_budget: old.daily_budget, score: 0,
      reasons: [...(old.reasons ?? []), "Tạo lại sau lỗi"], status: "approved", ad_account_id: old.ad_account_id, options,
    });
    enqueue("ads", "candidate.publish", { candidateId: cand.id }, { bizId, idempotencyKey: `candpub:${cand.id}` });
    audit(bizId, actor, "ad.quick_retry", { type: "ad_candidate", id: cand.id }, { retryOf: old.id });
    return cand;
  });
  r.get("/v1/ads/quick/recent", ({ bizId }) => q.all(`SELECT c.id, c.status, c.daily_budget, c.decision_note, c.options, c.created_at, p.title, x.name account, ad.name ad_name, ad.status ad_status, ch.name page
    FROM ad_candidate c JOIN post p ON p.id = c.post_id LEFT JOIN ad_account x ON x.id = c.ad_account_id LEFT JOIN ad ON ad.id = c.ad_id LEFT JOIN channel ch ON ch.id = p.channel_id
    WHERE c.biz_id = ? AND json_extract(c.options, '$.source') = 'quick' ORDER BY c.created_at DESC LIMIT 20`, bizId));

  // ---------------- Quảng cáo đã chạy → chạy lại bằng đúng creative (nút + link trang đích đi theo) ----------------
  /** Chỉ đọc: quảng cáo cũ của tài khoản (kể cả bài chạy ẩn), gộp theo creative, kèm nút / link / mã creative / mã quảng cáo. refresh=1 đọc lại từ Meta. */
  r.get("/v1/ads/past", async ({ bizId, query }) => pastAdsFor(bizId, String(query.adAccountId ?? ""), { refresh: query.refresh === "1" }));
  /** Chạy lại creative đã chọn: 1 chiến dịch mới → N nhóm → mỗi creative 1 quảng cáo. Mặc định tạo ở trạng thái TẠM DỪNG; vẫn qua whitelist / trần ngân sách / giới hạn lượt tạo. */
  r.post("/v1/ads/reuse", async ({ bizId, body, actor }) => {
    const p = z.object({
      adAccountId: z.string(), channelId: z.string(),
      creatives: z.array(z.object({ creativeId: z.string().regex(/^\d{5,25}$/, "Mã creative không hợp lệ"), storyId: z.string().nullable().optional() })).min(1).max(10),
      templateId: z.string().nullable().default(null), dailyBudget: z.number().int().positive(),
      adsets: z.array(z.object({ dailyBudget: z.number().int().positive().optional(), templateId: z.string().nullable().optional(), name: z.string().max(120).optional() })).min(1).max(10).optional(),
      targeting: z.enum(["dna", "template"]).default("template"),
      name: z.string().max(200).optional(), startPaused: z.boolean().default(true), confirm: z.literal(true),
    }).parse(body);
    return reusePastCreatives(bizId, {
      adAccountId: p.adAccountId, channelId: p.channelId, creatives: p.creatives, templateId: p.templateId, targeting: p.targeting, name: p.name, startPaused: p.startPaused, actor,
      adsets: (p.adsets ?? [{}]).map((a) => ({ dailyBudget: a.dailyBudget ?? p.dailyBudget, templateId: a.templateId ?? null, name: a.name })),
    });
  });

  // ---------------- MCP keys (fine-grained permissions, shown once) ----------------
  r.get("/v1/mcp-keys", ({ bizId }) => ({
    scopes: MCP_SCOPES,
    keys: q.all<Row>("SELECT id, name, key_last4, permissions, expires_at, revoked_at, created_at FROM mcp_key WHERE biz_id = ? ORDER BY created_at DESC", bizId).map((k) => ({
      ...k, calls: q.scalar<number>("SELECT COUNT(*) FROM mcp_call WHERE key_id = ?", k.id), lastUsed: q.scalar<string>("SELECT MAX(at) FROM mcp_call WHERE key_id = ?", k.id),
    })),
    projectDir: resolve(process.cwd()),
  }));
  r.post("/v1/mcp-keys", ({ bizId, body, actor }) => {
    const p = z.object({ name: z.string().min(2, "Tên key tối thiểu 2 ký tự"), all: z.boolean().default(false), scopes: z.record(z.string(), z.array(z.string())).default({}), days: z.number().int().min(1).max(3650).nullable().default(90) }).parse(body);
    const valid = new Map(MCP_SCOPES.map((s) => [s.platform, new Set(s.perms.map((x) => x.key))]));
    const scopes = Object.fromEntries(Object.entries(p.scopes).map(([k, v]) => [k, v.filter((x) => valid.get(k)?.has(x))]).filter(([, v]) => (v as string[]).length));
    if (!p.all && !Object.keys(scopes).length) throw new AppError("INVALID", "Chọn ít nhất 1 quyền");
    const write = p.all || Object.values(scopes).some((v) => (v as string[]).some((x) => x === "write" || x === "create"));
    const raw = `mcp_${sha256(`${bizId}:${Date.now()}:${Math.random()}`).slice(0, 32)}`;
    const row = insert("mcp_key", { biz_id: bizId, name: p.name, key_hash: sha256(raw), key_last4: raw.slice(-4), permissions: { all: p.all, scopes, write }, expires_at: p.days ? new Date(Date.now() + p.days * 86400_000).toISOString() : null });
    audit(bizId, actor, "mcp_key.created", { type: "mcp_key", id: row.id }, { name: p.name, all: p.all, scopes });
    return { id: row.id, key: raw, warning: write ? "Key có quyền GHI — mọi thao tác vẫn đi qua xác nhận, trần ngân sách và cooldown" : undefined };
  });
  r.del("/v1/mcp-keys/:id", ({ bizId, params, actor }) => {
    const k = byId<Row>("mcp_key", params.id);
    if (!k || k.biz_id !== bizId) throw new AppError("NOT_FOUND", "Không thấy key", 404);
    update("mcp_key", k.id, { revoked_at: new Date().toISOString() });
    audit(bizId, actor, "mcp_key.revoked", { type: "mcp_key", id: k.id });
    return { ok: true };
  });
  r.get("/v1/mcp-keys/:id/calls", ({ bizId, params }) => q.all("SELECT tool, params, result, at FROM mcp_call WHERE biz_id = ? AND key_id = ? ORDER BY at DESC LIMIT 50", bizId, params.id));

  // ---------------- AI Agent Ads shell (footer tokens, header badges) ----------------
  r.get("/v1/ads-agent/summary", ({ bizId }) => {
    const from = `${today()}T00:00:00`;
    const llm = q.get<Row>("SELECT COALESCE(SUM(tokens_in),0) tin, COALESCE(SUM(tokens_out),0) tout FROM model_usage WHERE biz_id = ? AND at >= ?", bizId, from);
    const jev = q.scalar<number>("SELECT COALESCE(SUM(tokens_in),0) FROM jev_judgment WHERE biz_id = ? AND created_at >= ?", bizId, from);
    return {
      tokensIn: (llm?.tin ?? 0) + (jev ?? 0), tokensOut: llm?.tout ?? 0,
      pendingAds: q.scalar<number>("SELECT COUNT(*) FROM approval WHERE biz_id = ? AND status = 'pending' AND subject_type IN ('action','ad_candidate')", bizId),
      connections: q.scalar<number>("SELECT COUNT(*) FROM connection WHERE biz_id = ? AND status != 'revoked'", bizId),
      telegram: !!q.get("SELECT id FROM connection WHERE biz_id = ? AND platform = 'telegram' AND status = 'active'", bizId) || !!process.env.TELEGRAM_BOT_TOKEN,
    };
  });

  // ---------------- Test notification ----------------
  r.post("/v1/notify/test", async () => ({ sent: await sendTelegram("Tin nhắn thử từ TAKI Agentic AI", "info") }));
}
