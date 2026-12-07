import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  addDirective, pauseSeo, removeDirective, resumeSeo, seoAutoOverview, sendSeoReport,
  addCompetitor, addManualKeyword, assignSuggestion, dismissSuggestion, listKeywords, listSuggestions, patchKeyword, queueSeoJob, rankReport, removeCompetitor, saveSeoSettings,
  seoOverview, setCompetitorEnabled, competitorOverview, seoGeoOverview, geoAuditArticle, geoAuditText, geoCheckSite, geoSourcesArticle,
} from "@dotaka/orchestrator";
import { routes } from "../http.ts";

/** SEO Agent (trang /seo): R&D từ khoá, đề xuất bài mỗi ngày, thứ hạng, spy đối thủ. */
export function seoRoutes(app: FastifyInstance) {
  const r = routes(app);
  r.get("/v1/seo", ({ bizId }) => seoOverview(bizId));
  r.get("/v1/seo/keywords", ({ bizId, query }) => listKeywords(bizId, { kind: str(query.kind), status: str(query.status), search: str(query.q), limit: Number(query.limit ?? 200) }));
  r.post("/v1/seo/keywords", ({ bizId, body, actor }) => addManualKeyword(bizId, body, actor));
  r.put("/v1/seo/keywords/:id", ({ bizId, params, body, actor }) => patchKeyword(bizId, params.id, body, actor));
  // Chạy ngay: rd (R&D + xu hướng) · trends · rank · spy · plan
  r.post("/v1/seo/run", ({ bizId, body }) => {
    const p = z.object({ job: z.enum(["rd", "trends", "rank", "spy", "plan", "auto", "learn", "report"]), competitorId: z.string().optional() }).parse(body ?? {});
    return queueSeoJob(bizId, p.job, p.competitorId ? { competitorId: p.competitorId } : {});
  });
  r.get("/v1/seo/suggestions", ({ bizId, query }) => listSuggestions(bizId, { status: str(query.status), kind: str(query.kind) }));
  r.post("/v1/seo/suggestions/:id/assign", ({ bizId, params, actor }) => assignSuggestion(bizId, params.id, actor));
  r.post("/v1/seo/suggestions/:id/dismiss", ({ bizId, params, actor }) => dismissSuggestion(bizId, params.id, actor));
  r.get("/v1/seo/rank", ({ bizId }) => rankReport(bizId));
  r.get("/v1/seo/competitors", ({ bizId }) => competitorOverview(bizId));
  r.post("/v1/seo/competitors", ({ bizId, body, actor }) => addCompetitor(bizId, body, actor));
  r.put("/v1/seo/competitors/:id", ({ bizId, params, body }) => setCompetitorEnabled(bizId, params.id, z.object({ enabled: z.boolean() }).parse(body).enabled));
  r.del("/v1/seo/competitors/:id", ({ bizId, params, actor }) => removeCompetitor(bizId, params.id, actor));
  r.put("/v1/seo/settings", ({ bizId, body, actor }) => saveSeoSettings(bizId, body, actor));
  // Tự động 100%: tổng quan, dừng / chạy lại, chạy lượt viết ngay, báo cáo Telegram ngay, chỉ dẫn của Sếp
  r.get("/v1/seo/auto", ({ bizId }) => seoAutoOverview(bizId));
  r.post("/v1/seo/auto/pause", ({ bizId, actor }) => { pauseSeo(bizId, actor); return seoAutoOverview(bizId); });
  r.post("/v1/seo/auto/resume", ({ bizId, actor }) => { resumeSeo(bizId, actor); return seoAutoOverview(bizId); });
  r.post("/v1/seo/auto/run", ({ bizId, actor }) => { resumeSeo(bizId, actor); return queueSeoJob(bizId, "auto"); });
  r.post("/v1/seo/auto/report", async ({ bizId }) => ({ text: await sendSeoReport(bizId) }));
  r.post("/v1/seo/directives", ({ bizId, body, actor }) => { addDirective(bizId, z.object({ text: z.string().min(3).max(400) }).parse(body).text, actor); return seoAutoOverview(bizId); });
  // GEO & Kiểm chứng: mọi kiểm tra chạy bằng code (0 token) — website có cho bot AI đọc không, điểm GEO từng bài, dán bài để kiểm thử
  r.get("/v1/seo/geo", ({ bizId }) => seoGeoOverview(bizId));
  r.get("/v1/seo/geo/articles/:id", ({ bizId, params }) => geoAuditArticle(bizId, params.id));
  r.post("/v1/seo/geo/articles/:id/sources", ({ bizId, params }) => geoSourcesArticle(bizId, params.id));
  r.post("/v1/seo/geo/audit", ({ bizId, body }) => geoAuditText(bizId, body));
  r.post("/v1/seo/geo/site", ({ bizId }) => geoCheckSite(bizId));
  r.del("/v1/seo/directives/:i", ({ bizId, params, actor }) => { removeDirective(bizId, Number(params.i), actor); return seoAutoOverview(bizId); });
}
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
