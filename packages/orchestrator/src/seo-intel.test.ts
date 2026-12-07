import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, byId, getAppSetting, insert, openDb, q, update } from "@dotaka/db";
import { encryptSecret } from "@dotaka/shared";
import {
  addCompetitor, assignSuggestion, buildRankSuggestions, checkRanks, dismissSuggestion, listKeywords, patchKeyword, planDaily, rankReport, refreshTrends, researchKeywords,
  saveSeoSettings, scanCompetitor, seoTick, aggregateGsc, gscSource, syncSearchConsole, ga4Source, ga4Snapshot, syncGa4, syncAllSites, sitesSnapshot, type GscRow, type GscSource, type Http, type RankReader,
} from "./seo-intel.ts";

let B = "";
const DNA = {
  company: { name: "DOTAKA", brand: "DOTAKA", website: "https://dotaka.vn", industry: "Đào tạo kinh doanh", industryKey: "" },
  positioning: "Đào tạo kinh doanh cho CEO, startup và chủ doanh nghiệp nhỏ",
  audience: [{ name: "CEO startup", pains: ["doanh thu không tăng", "vận hành thủ công"], goals: ["tự động hóa vận hành"] }],
  products: [{ key: "ceo", name: "Khóa CEO Vận Hành", summary: "x", format: "online", price: null }],
  differentiators: ["đội ngũ bán hàng mạnh"], forbiddenClaims: [],
};
beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "dna_profile", "task", "job", "audit_log", "agent_config", "content_item", "app_setting", "seo_keyword", "seo_rank", "seo_competitor", "seo_competitor_page", "seo_suggestion", "connection"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", { name: "DOTAKA", timezone: "Asia/Ho_Chi_Minh", currency: "VND", settings: { ...DEFAULT_SETTINGS } }).id;
  insert("dna_profile", { biz_id: B, version: 1, status: "active", data: DNA, created_by: "test" });
  insert("agent_config", { biz_id: B, agent_key: "seo_web", autonomy: "L1", enabled: 1, tools: [], token_budget_run: 200000, token_budget_day: 500000, limits: {} });
});

/** Mạng giả: trả theo đường dẫn, ghi lại các lượt gọi. */
function fakeHttp(routes: Record<string, string | ((url: string, init?: any) => string)>) {
  const calls: string[] = [];
  const http: Http = async (url, init) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return { ok: false, status: 404, location: null, text: async () => "" };
    const v = routes[key];
    return { ok: true, status: 200, location: null, text: async () => (typeof v === "function" ? v(url, init) : v) };
  };
  return { http, calls };
}
const ac = (term: string, list: string[]) => JSON.stringify([term, list]);
const autocomplete = (url: string) => {
  const t = decodeURIComponent(new URL(url).searchParams.get("q") ?? "");
  if (t.startsWith("cách")) return ac(t, [`${t} hiệu quả cho người mới bắt đầu`, `${t} nhanh`]);
  if (t.includes("Hà Nội")) return ac(t, [`${t} uy tín`, "đào tạo kinh doanh online"]);
  if (t === "đào tạo kinh doanh") return ac(t, ["đào tạo kinh doanh", "đào tạo kinh doanh online", "kinh doanh", "đào tạo kinh doanh cho chủ cửa hàng nhỏ lẻ"]);
  if (t.includes("khóa ceo vận hành")) return ac(t, ["khóa ceo vận hành giá bao nhiêu", "khóa ceo vận hành học phí"]);
  if (t.startsWith("doanh thu")) return ac(t, ["doanh thu không tăng phải làm sao", "đào tạo kinh doanh doanh thu"]);
  return ac(t, []);
};

describe("SEO Agent: R&D từ khoá 7 nhóm", () => {
  it("sinh từ khoá đủ các nhóm từ DNA + gợi ý Google, không gọi AI khi chưa có model", async () => {
    const { http } = fakeHttp({ suggestqueries: autocomplete });
    const r = await researchKeywords(B, { http, pauseMs: 0, ai: false });
    expect(r.aiIdeas).toBe(0);
    const { counts, rows } = listKeywords(B, { limit: 500 });
    for (const k of ["short", "industry", "long_tail", "product", "geo", "super_broad"]) expect(counts[k], k).toBeGreaterThan(0);
    const by = (kw: string) => rows.find((x) => x.keyword === kw);
    expect(by("kinh doanh")?.kind).toBe("short");                                // ≤ 2 chữ
    expect(by("đào tạo kinh doanh")?.kind).toBe("industry");                     // 3-5 chữ (âm tiết)
    expect(by("đào tạo kinh doanh online")?.kind).toBe("industry");
    expect(by("đào tạo kinh doanh cho chủ cửa hàng nhỏ lẻ")?.kind).toBe("long_tail"); // ≥ 6 chữ
    expect(by("cách đào tạo kinh doanh hiệu quả cho người mới bắt đầu")?.kind).toBe("long_tail");
    expect(by("khóa ceo vận hành giá bao nhiêu")?.kind).toBe("product");
    expect(by("đào tạo kinh doanh hà nội uy tín")?.kind).toBe("geo");
    expect(by("doanh thu không tăng")?.kind).toBe("super_broad");                // nỗi đau khách, không nhắc sản phẩm
    expect(by("đào tạo kinh doanh doanh thu")?.kind).not.toBe("super_broad");   // đụng tới ngành → không phải siêu rộng
    expect(by("khóa ceo vận hành giá")?.intent).toBe("transactional");
  });
  it("chạy lại không tạo trùng, giữ trạng thái đã có; vượt ngân sách số lượt gọi thì dừng", async () => {
    const { http } = fakeHttp({ suggestqueries: autocomplete });
    await researchKeywords(B, { http, pauseMs: 0, ai: false });
    const n = q.scalar<number>("SELECT COUNT(*) FROM seo_keyword");
    const kw = q.get<any>("SELECT id FROM seo_keyword WHERE kind = 'product' LIMIT 1")!;
    update("seo_keyword", kw.id, { status: "dismissed" });
    await researchKeywords(B, { http, pauseMs: 0, ai: false });
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_keyword")).toBe(n);
    expect(byId<any>("seo_keyword", kw.id)!.status).toBe("dismissed");
    const tiny = fakeHttp({ suggestqueries: autocomplete });
    await researchKeywords(B, { http: tiny.http, pauseMs: 0, maxRequests: 3, ai: false });
    expect(tiny.calls.length).toBeLessThanOrEqual(3);
  });
  it("DNA chưa có ngành/sản phẩm → báo rõ", async () => {
    q.run("DELETE FROM dna_profile");
    insert("dna_profile", { biz_id: B, version: 1, status: "active", data: { company: { name: "X" }, products: [] }, created_by: "t" });
    await expect(researchKeywords(B, { http: fakeHttp({}).http })).rejects.toThrow(/DNA/);
  });
});

describe("SEO Agent: xu hướng 24-72h", () => {
  const RSS = (items: string[]) => `<rss><channel>${items.map((t) => `<item><title>${t[0]}</title><ht:approx_traffic>${t[1]}</ht:approx_traffic><pubDate>${t[2]}</pubDate></item>`).join("")}</channel></rss>`;
  const now = new Date("2026-11-09T05:00:00Z");
  it("chỉ giữ xu hướng liên quan ngành, bỏ tin nhạy cảm và bóng đá; xu hướng cũ quá 72h hết hạn", async () => {
    const rss = RSS([
      ["chatgpt cho doanh nghiệp nhỏ", "20000+", "Mon, 09 Nov 2026 02:00:00 +0000"],
      ["trận chung kết bóng đá", "500000+", "Mon, 09 Nov 2026 03:00:00 +0000"],
      ["tai nạn giao thông kinh doanh", "90000+", "Mon, 09 Nov 2026 03:00:00 +0000"],
      ["thuế hộ kinh doanh 2027", "8000+", "Mon, 09 Nov 2026 01:00:00 +0000"],
    ] as any);
    const old = insert("seo_keyword", { biz_id: B, keyword: "xu hướng cũ về kinh doanh", kind: "trend", source: "google_trends", score: 50, status: "new", tracked: 0, trend_at: "2026-11-01T00:00:00.000Z", meta: {} });
    const r = await refreshTrends(B, { http: fakeHttp({ "trends.google.com": rss }).http, now, ai: false });
    expect(r.fetched).toBe(4);
    const kws = q.all<any>("SELECT keyword, trend_traffic FROM seo_keyword WHERE kind = 'trend' AND status = 'new'").map((x) => x.keyword);
    expect(kws).toEqual(expect.arrayContaining(["chatgpt cho doanh nghiệp nhỏ", "thuế hộ kinh doanh 2027"]));
    expect(kws.join()).not.toMatch(/bóng đá|tai nạn/);
    expect(byId<any>("seo_keyword", old.id)!.status).toBe("expired");
    expect(q.get<any>("SELECT trend_traffic FROM seo_keyword WHERE keyword = 'chatgpt cho doanh nghiệp nhỏ'")!.trend_traffic).toBe(20000);
  });
});

describe("SEO Agent: đề xuất 2-5 bài mỗi ngày", () => {
  async function seed() {
    await researchKeywords(B, { http: fakeHttp({ suggestqueries: autocomplete }).http, pauseMs: 0, ai: false });
  }
  it("tạo đúng số bài, đa dạng nhóm, không trùng chủ đề; chạy lại trong ngày không tạo thêm", async () => {
    await seed();
    const r = await planDaily(B, { count: 4 });
    expect(r.created).toBe(4);
    const kinds = r.suggestions.map((s: any) => s.meta.kind);
    expect(new Set(kinds).size).toBeGreaterThanOrEqual(3);
    expect(kinds.filter((k: string) => k === "long_tail").length).toBeLessThanOrEqual(2);
    expect(new Set(r.suggestions.map((s: any) => s.keyword)).size).toBe(4);
    expect(r.suggestions.every((s: any) => q.get<any>("SELECT status, tracked FROM seo_keyword WHERE id = ?", s.meta.keywordId)!.status === "queued")).toBe(true);
    expect((await planDaily(B, { count: 4 })).created).toBe(0);
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion")).toBe(4);
  });
  it("số bài bị kẹp trong 1-10; bỏ qua từ khoá đã có bài SEO", async () => {
    await seed();
    insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: "Giá khóa CEO", body: "Meta: x\nTừ khóa: khóa ceo vận hành giá bao nhiêu\n\nnội dung", status: "approved" });
    const many = (await planDaily(B, { count: 99 })).suggestions;
    expect(many.length).toBeGreaterThan(5);
    expect(many.length).toBeLessThanOrEqual(10); // kẹp tối đa 10
    expect(q.all<any>("SELECT keyword FROM seo_suggestion").some((s) => /khóa ceo vận hành giá bao nhiêu/.test(s.keyword))).toBe(false);
  });
  it("giao Agent SEO viết: tạo đúng 1 việc seo_web kèm từ khoá; bỏ qua thì từ khoá không bị đề xuất lại", async () => {
    await seed();
    const [a, b] = (await planDaily(B, { count: 2 })).suggestions as any[];
    const r = (await assignSuggestion(B, a.id, "test")) as any;
    const t = byId<any>("task", r.taskId)!;
    expect(t.agent_key).toBe("seo_web");
    expect(t.input.keyword).toBe(a.keyword);
    expect(byId<any>("seo_suggestion", a.id)!.status).toBe("assigned");
    await expect(assignSuggestion(B, a.id, "test")).rejects.toThrow(/đã được xử lý/);
    dismissSuggestion(B, b.id, "test");
    expect(byId<any>("seo_keyword", b.meta.keywordId)!.status).toBe("dismissed");
  });
});

describe("SEO Agent: thứ hạng + tối ưu liên tục (đo bằng tài khoản CLI, không API)", () => {
  /** Người đọc Google giả: trả kết quả theo từ khoá (thay cho agent CLI điều khiển Chrome). */
  const reader = (positions: Record<string, number | null | "blocked">, seen: string[][] = []): RankReader => async (kws) => {
    seen.push(kws);
    return kws.map((kw) => {
      const p = positions[kw];
      if (p === "blocked") return { keyword: kw, status: "blocked" as const, results: [], note: "captcha" };
      const results = [{ position: 1, url: "https://funix.edu.vn/a", title: "Bài A FUNIX" }, ...(p ? [{ position: p, url: `https://www.dotaka.vn/bai-${p}`, title: "Bài của mình" }] : [])];
      return { keyword: kw, status: "ok" as const, results };
    });
  };
  const track = (keyword: string, extra: any = {}) => insert("seo_keyword", { biz_id: B, keyword, kind: "long_tail", source: "manual", score: 60, status: "queued", tracked: 1, meta: {}, ...extra });
  it("chưa có tài khoản CLI đăng nhập → báo chưa đo được, không bịa số", async () => {
    const r = await checkRanks(B, { ready: false });
    expect(r).toMatchObject({ provider: null, checked: 0 });
    expect((r as any).message).toMatch(/Chưa đo được hạng/);
  });
  it("đo hạng đúng tên miền (kể cả www), lưu lịch sử, đề xuất theo vị trí và tụt hạng", async () => {
    const k1 = track("học bán hàng"), k2 = track("quản lý dòng tiền", { status: "new" });
    insert("seo_competitor", { biz_id: B, domain: "funix.edu.vn", name: "FUNIX", enabled: 1, page_count: 0, meta: {} });
    const r1 = await checkRanks(B, { reader: reader({ "học bán hàng": 7, "quản lý dòng tiền": null }) }) as any;
    expect(r1.checked).toBe(2);
    expect(byId<any>("seo_keyword", k1.id)!).toMatchObject({ last_position: 7, best_position: 7, last_url: "https://www.dotaka.vn/bai-7" });
    expect(byId<any>("seo_keyword", k2.id)!.last_position).toBeNull();
    const titles = q.all<any>("SELECT title, kind FROM seo_suggestion").map((s) => `${s.kind}:${s.title}`);
    expect(titles.some((t) => t.startsWith("optimize:") && t.includes("hạng 7"))).toBe(true);        // gần top 3
    expect(titles.some((t) => t.startsWith("traffic:") && t.includes("funix.edu.vn"))).toBe(true);    // đối thủ đứng trên
    expect(titles.some((t) => t.startsWith("write:") && t.includes("quản lý dòng tiền"))).toBe(true); // chưa lọt top 30
    await checkRanks(B, { reader: reader({ "học bán hàng": 12, "quản lý dòng tiền": null }) });
    expect(q.all<any>("SELECT title FROM seo_suggestion").some((s) => /Tụt hạng.*7 → 12/.test(s.title))).toBe(true);
    const rep = rankReport(B);
    expect(rep.summary).toMatchObject({ tracked: 2, measured: 2, top30: 1, outside: 1, down: 1 });
    expect(rep.items.find((i) => i.keyword === "học bán hàng")).toMatchObject({ position: 12, previous: 7, delta: -5 });
    const before = q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion");
    buildRankSuggestions(B);
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion")).toBe(before);
  });
  it("đo theo lô 5 từ khoá mỗi lượt Chrome", async () => {
    for (let i = 0; i < 12; i++) track(`từ khoá số ${i} để đo`);
    const seen: string[][] = [];
    const r = await checkRanks(B, { reader: reader({}, seen), limit: 12 }) as any;
    expect(r.checked).toBe(12);
    expect(seen.map((x) => x.length)).toEqual([5, 5, 2]);
  });
  it("Google chặn (captcha) → dừng, ghi lỗi, không ghi số đo giả", async () => {
    track("a1 từ khoá"); track("a2 từ khoá");
    const r = await checkRanks(B, { reader: reader({ "a1 từ khoá": "blocked", "a2 từ khoá": 3 }) }) as any;
    expect(r.error).toMatch(/^blocked/);
    const a1 = q.get<any>("SELECT id FROM seo_keyword WHERE keyword = 'a1 từ khoá'")!.id;
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_rank WHERE keyword_id = ?", a1)).toBe(0);                          // bị chặn → không ghi số đo
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_keyword WHERE last_checked_at IS NOT NULL")).toBe(1);               // a2 cùng lô vẫn đọc được
  });
  it("Chrome bận / agent lỗi → ghi lỗi, không ném sập", async () => {
    track("b1 từ khoá");
    const boom: RankReader = async () => { throw Object.assign(new Error("Đang dựng video"), { code: "CHROME_BUSY" }); };
    const r = await checkRanks(B, { reader: boom }) as any;
    expect(r.checked).toBe(0);
    expect(r.error).toMatch(/Chrome đang bận/);
  });
  it("giới hạn số từ khoá theo dõi", () => {
    saveSeoSettings(B, { maxTracked: 10 }, "t");
    for (let i = 0; i < 10; i++) track(`từ khoá ${i} theo dõi`);
    const extra = insert("seo_keyword", { biz_id: B, keyword: "thêm một từ khoá", kind: "short", source: "manual", score: 10, status: "new", tracked: 0, meta: {} });
    expect(() => patchKeyword(B, extra.id, { tracked: true }, "t")).toThrow(/tối đa/);
  });
});

describe("SEO Agent: spy đối thủ", () => {
  const sm = (urls: [string, string][]) => `<urlset>${urls.map(([u, d]) => `<url><loc>${u}</loc><lastmod>${d}</lastmod></url>`).join("")}</urlset>`;
  const page = (title: string, h2: string[], words = 300) => `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>${h2.map((h) => `<h2>${h}</h2>`).join("")}<p>${"chữ ".repeat(words)}</p></article></body></html>`;
  const SITE = "https://funix.edu.vn";
  const T0 = Date.now();
  const day = (d: number) => new Date(T0 - d * 86400_000).toISOString(); // cố định theo mốc: lastmod hai lần quét phải bằng nhau khi bài không đổi
  it("từ chối tên miền nội bộ", () => {
    for (const bad of ["localhost", "http://127.0.0.1:8787", "192.168.0.10", "nas.local"]) expect(() => addCompetitor(B, { domain: bad }, "t")).toThrow();
    expect(() => addCompetitor(B, { domain: "https://www.funix.edu.vn/blog" }, "t")).not.toThrow();
    expect(() => addCompetitor(B, { domain: "funix.edu.vn" }, "t")).toThrow(/đã có/);
  });
  it("lần đầu lấy nền (không báo 'mới' hàng loạt); lần sau phát hiện bài mới + bài sửa và đề xuất", async () => {
    const comp = addCompetitor(B, { domain: "funix.edu.vn", name: "FUNIX" }, "t");
    const robots = `Sitemap: ${SITE}/post-sitemap.xml`;
    const v1 = sm([[`${SITE}/blog/quan-ly-dong-tien-cho-sme`, day(2)], [`${SITE}/blog/hoc-ban-hang-online`, day(40)]]);
    let h = fakeHttp({ "robots.txt": robots, "post-sitemap.xml": v1, "quan-ly-dong-tien": page("Quản lý dòng tiền cho SME | FUNIX", ["Dòng tiền là gì", "Cách lập bảng"]), "hoc-ban-hang": page("Học bán hàng online", ["A"]) });
    const r1 = await scanCompetitor(B, comp.id, { http: h.http, pauseMs: 0 });
    expect(r1).toMatchObject({ baseline: true, pages: 2, new: 0, updated: 0, outlined: 2 });
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_competitor_page WHERE change IS NOT NULL")).toBe(0);
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion")).toBe(0);

    const v2 = sm([[`${SITE}/blog/quan-ly-dong-tien-cho-sme`, day(2)], [`${SITE}/blog/hoc-ban-hang-online`, day(0)], [`${SITE}/blog/tu-dong-hoa-van-hanh-doanh-nghiep`, day(0)]]);
    h = fakeHttp({ "robots.txt": robots, "post-sitemap.xml": v2, "hoc-ban-hang": page("Học bán hàng online (cập nhật 2026)", ["A", "B", "C"], 900), "tu-dong-hoa": page("Tự động hóa vận hành doanh nghiệp | FUNIX", ["Vì sao cần", "5 bước", "Công cụ"], 1500) });
    const r2 = await scanCompetitor(B, comp.id, { http: h.http, pauseMs: 0 });
    expect(r2).toMatchObject({ baseline: false, new: 1, updated: 1, outlined: 2 });
    const sg = q.all<any>("SELECT kind, title, keyword, meta FROM seo_suggestion WHERE source = 'competitor'");
    const write = sg.find((s) => s.kind === "write")!;
    expect(write.keyword).toBe("tự động hóa vận hành doanh nghiệp");
    expect(write.meta.outline).toEqual(["Vì sao cần", "5 bước", "Công cụ"]);
    expect(write.meta.competitor).toBe("funix.edu.vn");
    expect(sg.some((s) => s.kind === "write" && /học bán hàng online/.test(s.keyword))).toBe(true);
    // quét lại không đổi gì → không nhân đôi đề xuất
    const n = q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion");
    await scanCompetitor(B, comp.id, { http: h.http, pauseMs: 0 });
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion")).toBe(n);
  });
  it("bài đối thủ trùng chủ đề bài mình đã có → đề xuất rà lại bài (update), không viết trùng", async () => {
    insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: "T", body: "Meta: x\nTừ khóa: tự động hóa vận hành doanh nghiệp\n\nnội dung", status: "approved" });
    const comp = addCompetitor(B, { domain: "funix.edu.vn" }, "t");
    update("seo_competitor", comp.id, { last_scan_at: day(1) });
    const h = fakeHttp({ "robots.txt": "", "sitemap_index.xml": sm([[`${SITE}/blog/tu-dong-hoa-van-hanh-doanh-nghiep`, day(0)]]), "tu-dong-hoa": page("Tự động hóa vận hành doanh nghiệp", ["A"], 800) });
    await scanCompetitor(B, comp.id, { http: h.http, pauseMs: 0 });
    expect(q.all<any>("SELECT kind FROM seo_suggestion WHERE source = 'competitor'").map((x) => x.kind)).toEqual(["update"]);
  });
  it("không đọc được sitemap → ghi lỗi trên đối thủ, không ném sập cả lượt", async () => {
    const comp = addCompetitor(B, { domain: "nositemap.vn" }, "t");
    await expect(scanCompetitor(B, comp.id, { http: fakeHttp({}).http, pauseMs: 0 })).rejects.toThrow(/sitemap/);
    expect(byId<any>("seo_competitor", comp.id)!.last_error).toMatch(/sitemap/);
  });
  it("không đi theo chuyển hướng ra ngoài tên miền đối thủ", async () => {
    const comp = addCompetitor(B, { domain: "funix.edu.vn" }, "t");
    const urls: string[] = [];
    const http: Http = async (url) => { urls.push(url); return { ok: false, status: 302, location: "http://169.254.169.254/latest/meta-data", text: async () => "" }; };
    await expect(scanCompetitor(B, comp.id, { http, pauseMs: 0 })).rejects.toThrow();
    expect(urls.some((u) => u.includes("169.254"))).toBe(false);
  });
});

describe("SEO Agent: lịch chạy", () => {
  it("tick xếp việc theo giờ VN, mỗi việc 1 lần/ngày; xu hướng 6 giờ/lần; tắt thì im", () => {
    const jobs = () => q.all<any>("SELECT name FROM job ORDER BY created_at").map((j) => j.name);
    expect(seoTick(B, new Date("2026-11-09T21:30:00Z")).queued).toEqual(["trends"]); // 04:30 VN: chưa tới giờ R&D
    const t = seoTick(B, new Date("2026-11-09T23:45:00Z")); // 06:45 VN
    expect(t.queued).toEqual(expect.arrayContaining(["rd", "rank"]));
    expect(t.queued).not.toContain("spy");
    expect(seoTick(B, new Date("2026-11-09T23:50:00Z")).queued).toEqual([]);
    const t2 = seoTick(B, new Date("2026-11-10T01:00:00Z")); // 08:00 VN
    expect(t2.queued).toEqual(expect.arrayContaining(["spy", "auto"]));
    expect(seoTick(B, new Date("2026-11-10T14:00:00Z")).queued).toEqual(expect.arrayContaining(["learn", "report"])); // 21:00 VN: tự học + báo cáo
    expect(jobs().filter((n) => n === "seo.rd")).toHaveLength(1);
    saveSeoSettings(B, { enabled: false }, "t");
    expect(seoTick(B, new Date("2026-11-11T01:00:00Z")).queued).toEqual([]);
  });
});

describe("SEO Agent: Google Search Console (API Google)", () => {
  const r = (query: string, position: number, impressions: number, clicks = 0, page?: string): GscRow => ({ query, position, impressions, clicks, ctr: clicks / Math.max(1, impressions), page });
  const src = (rows: GscRow[], calls: string[][] = []): GscSource => ({ siteUrl: "sc-domain:dotaka.vn", fetch: async (dims) => { calls.push(dims); return rows.filter((x) => dims.includes("page") ? true : true).map((x) => (dims.includes("page") ? x : { ...x, page: undefined })); } });
  const track = (keyword: string, extra: any = {}) => insert("seo_keyword", { biz_id: B, keyword, kind: "long_tail", source: "manual", score: 60, status: "queued", tracked: 1, meta: {}, ...extra });
  const article = (kw: string) => insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: kw, body: `Meta: x\nTừ khóa: ${kw}\n\nnội dung`, status: "approved" });

  it("gộp nhiều trang của cùng từ khoá: hạng trung bình có trọng số theo lượt hiển thị, trang nhiều hiển thị nhất", () => {
    const a = aggregateGsc([r("học bán hàng", 4, 100, 10, "/a"), r("Học bán hàng", 10, 300, 3, "/b"), r("quản lý", 2, 50, 5, "/c")]).get("hoc ban hang")!;
    expect(a).toMatchObject({ impressions: 400, clicks: 13, page: "/b", pages: ["/b", "/a"] });
    expect(a.position).toBeCloseTo(8.5, 5);
  });
  it("chưa nối Search Console → không có nguồn; nối rồi (khoá mã hoá trong kết nối) → có nguồn đúng website", () => {
    expect(gscSource(B)).toBeNull();
    insert("connection", { biz_id: B, platform: "google_search_console", display_name: "GSC", external_account_id: "sc-domain:dotaka.vn", token_ciphertext: encryptSecret(JSON.stringify({ service_account_json: "{}" })), scopes: [], status: "active", mode: "live", config: { siteUrl: "sc-domain:dotaka.vn" } });
    expect(gscSource(B)).toMatchObject({ siteUrl: "sc-domain:dotaka.vn" });
    q.run("UPDATE connection SET status = 'revoked'");
    expect(gscSource(B)).toBeNull();
  });
  it("GA4: chưa nối → không kéo; nối rồi → lưu ảnh chụp 28 ngày (tổng, phiên từ Google tìm kiếm, theo kênh)", async () => {
    expect(ga4Source(B)).toBeNull();
    expect(await syncGa4(B)).toEqual({ connected: false });
    insert("connection", { biz_id: B, platform: "ga4", display_name: "GA4", external_account_id: "ga4:111", token_ciphertext: encryptSecret(JSON.stringify({ service_account_json: "{}" })), scopes: [], status: "active", mode: "live", config: { property_id: "111", property_name: "dotaka.vn" } });
    expect(ga4Source(B)).toMatchObject({ propertyId: "111", propertyName: "dotaka.vn" });
    const calls: string[][] = [];
    const out = await syncGa4(B, { source: { propertyId: "111", propertyName: "dotaka.vn", fetch: async (dims) => { calls.push(dims); return dims.length
      ? [{ dims: ["Organic Search"], values: { sessions: 80, totalUsers: 70, keyEvents: 2 } }, { dims: ["Direct"], values: { sessions: 40, totalUsers: 35, keyEvents: 0 } }]
      : [{ dims: [], values: { sessions: 120, totalUsers: 100, newUsers: 60, screenPageViews: 300, engagementRate: 0.6, keyEvents: 2 } }]; } } });
    expect(calls).toEqual([[], ["sessionDefaultChannelGroup"]]);
    expect(out).toMatchObject({ connected: true, sessions: 120, users: 100, organicSessions: 80, keyEvents: 2 });
    expect(ga4Snapshot(B)).toMatchObject({ propertyId: "111", sessions: 120, channels: [{ channel: "Organic Search", sessions: 80 }, { channel: "Direct", sessions: 40 }] });
  });
  it("mọi website đã nối: gộp Search Console + GA4 theo tên miền, website trong DNA là chính, website lỗi không chặn website khác", async () => {
    const conn = (platform: string, ext: string, config: any) => insert("connection", { biz_id: B, platform, display_name: ext, external_account_id: ext, token_ciphertext: encryptSecret(JSON.stringify({ service_account_json: "{}" })), scopes: [], status: "active", mode: "live", config });
    conn("search_console", "sc1", { site_url: "https://www.khac.vn/" });
    conn("search_console", "sc2", { site_url: "sc-domain:dotaka.vn" });
    conn("ga4", "ga1", { property_id: "111", property_name: "dotaka.vn" });
    conn("ga4", "ga2", { property_id: "222", property_name: "khac.vn" });
    conn("ga4", "ga3", { property_id: "333", property_name: "loi.vn" });
    insert("connection", { biz_id: B, platform: "ga4", display_name: "sandbox", external_account_id: "sb", token_ciphertext: encryptSecret("{}"), scopes: [], status: "active", mode: "sandbox", config: { property_id: "999", property_name: "mo-phong.vn" } });
    const out = await syncAllSites(B, {
      gsc: async (_c, url) => (url.includes("dotaka") ? { clicks: 290, impressions: 16000, position: 10.73 } : { clicks: 927, impressions: 18900, position: 6.6 }),
      ga4: async (_c, pid) => { if (pid === "333") throw new Error("không có quyền"); return pid === "111" ? { sessions: 57, users: 49, organicSessions: 3, keyEvents: 0 } : { sessions: 1512, users: 1200, organicSessions: 846, keyEvents: 5 }; },
    });
    expect(out.sites.map((x) => x.host)).toEqual(["dotaka.vn", "khac.vn", "loi.vn"]); // chính trước, rồi theo lượt bấm; bỏ kết nối mô phỏng
    expect(out.sites[0]).toMatchObject({ primary: true, gsc: { clicks: 290, avgPosition: 10.7 }, ga4: { sessions: 57, organicSessions: 3 } });
    expect(out.sites[1]).toMatchObject({ primary: false, gsc: { siteUrl: "https://www.khac.vn/", clicks: 927 }, ga4: { sessions: 1512 } });
    expect(out.sites[2]).toMatchObject({ gsc: null, ga4: null });
    expect(out.sites[2].errors[0]).toMatch(/Google Analytics: không có quyền/);
    expect(sitesSnapshot(B)?.sites).toHaveLength(3);
  });
  it("GA4 nhiều thuộc tính → ưu tiên thuộc tính trùng website trong DNA, dù kết nối khác mới hơn", () => {
    const ga = (id: string, name: string) => insert("connection", { biz_id: B, platform: "ga4", display_name: `GA4 · ${name}`, external_account_id: `ga4:${id}`, token_ciphertext: encryptSecret(JSON.stringify({ service_account_json: "{}" })), scopes: [], status: "active", mode: "live", config: { property_id: id, property_name: name } });
    ga("111", "dotaka.vn");
    ga("222", "blog-khac.com");
    expect(ga4Source(B)).toMatchObject({ propertyId: "111", propertyName: "dotaka.vn" });
  });
  it("kết nối ở Trung tâm tích hợp (platform search_console, site_url) cũng dùng được; nhiều website → ưu tiên website trong DNA", () => {
    const conn = (site: string) => insert("connection", { biz_id: B, platform: "search_console", display_name: `Search Console · ${site}`, external_account_id: `sa:${site}`, token_ciphertext: encryptSecret(JSON.stringify({ service_account_json: "{}" })), scopes: [], status: "active", mode: "live", config: { site_url: site, sites: [site] } });
    conn("sc-domain:dotaka.vn");
    conn("https://khac.vn/"); // mới hơn nhưng không phải website của doanh nghiệp
    expect(gscSource(B)).toMatchObject({ siteUrl: "sc-domain:dotaka.vn" });
    q.run("UPDATE connection SET status = 'error'");
    expect(gscSource(B)).toBeNull();
  });
  it("đo hạng từ Search Console: hạng TB làm tròn + trang đang xếp hạng; chưa có hiển thị → null; KHÔNG gọi Chrome/CLI", async () => {
    const k1 = track("học bán hàng"), k2 = track("quản lý dòng tiền");
    const calls: string[][] = [];
    const res = await checkRanks(B, { gsc: src([r("học bán hàng", 7.4, 200, 9, "https://dotaka.vn/bai-1"), r("học bán hàng", 9, 50, 1, "https://dotaka.vn/bai-2")], calls) }) as any;
    expect(res).toMatchObject({ provider: "gsc", checked: 2 });
    expect(calls).toEqual([["query", "page"]]);
    expect(byId<any>("seo_keyword", k1.id)!).toMatchObject({ last_position: 8, best_position: 8, last_url: "https://dotaka.vn/bai-1" });
    expect(byId<any>("seo_keyword", k2.id)!.last_position).toBeNull();
    const meta = q.get<any>("SELECT meta, source FROM seo_rank WHERE keyword_id = ?", k1.id)!;
    expect(meta.source).toBe("gsc");
    expect(meta.meta).toMatchObject({ impressions: 250, clicks: 10, noData: false });
    expect(q.get<any>("SELECT meta FROM seo_rank WHERE keyword_id = ?", k2.id)!.meta.noData).toBe(true);
    expect(q.all<any>("SELECT title FROM seo_suggestion").some((s) => s.title.includes("hạng 8"))).toBe(true); // luật tối ưu theo hạng vẫn chạy
    expect(rankReport(B).items.find((i) => i.keyword === "học bán hàng")).toMatchObject({ position: 8 });
  });
  it("đồng bộ: thêm từ khoá ĐÃ có lượt hiển thị thật vào kho, cập nhật số liệu từ khoá cũ, chụp tổng quan 28 ngày", async () => {
    const old = track("học bán hàng online");
    const rows = [r("học bán hàng online", 6, 500, 20), r("cách chốt đơn qua zalo hiệu quả cho người mới", 12, 80, 2), r("chốt đơn", 15, 40, 1), r("ít hiển thị quá", 20, 3, 0), r("một", 5, 900, 9)];
    const out = await syncSearchConsole(B, { source: src(rows) }) as any;
    expect(out).toMatchObject({ connected: true, queries: 5, clicks: 32, impressions: 1523 });
    const kws = q.all<any>("SELECT keyword, kind, source, status, meta FROM seo_keyword WHERE source = 'search_console'");
    expect(kws.map((k) => k.keyword).sort()).toEqual(["chốt đơn", "cách chốt đơn qua zalo hiệu quả cho người mới"].sort());   // bỏ: hiển thị < 10, 1 chữ, đã có
    expect(kws.find((k) => k.keyword === "chốt đơn")!.kind).toBe("short");
    expect(kws.find((k) => k.keyword.startsWith("cách chốt"))!.kind).toBe("long_tail");
    expect(kws.every((k) => k.status === "new" && k.meta.gsc.impressions >= 10)).toBe(true);
    expect(byId<any>("seo_keyword", old.id)!.meta.gsc).toMatchObject({ impressions: 500, position: 6 });
    const snap = getAppSetting<any>(`seo:gsc:${B}`)!;
    expect(snap).toMatchObject({ siteUrl: "sc-domain:dotaka.vn", clicks: 32, impressions: 1523, queries: 5 });
    expect(snap.top[0].query).toBe("học bán hàng online"); // xếp theo lượt bấm
    expect(getAppSetting<any>(`seo:run:${B}:gsc`)?.ok).toBe(true);
  });
  it("tự đề xuất từ Search Console: hạng 4-20 nhiều hiển thị → viết bài riêng (chưa có bài) / tối ưu (đã có bài); hạng cao CTR thấp → viết lại tiêu đề; không nhân đôi khi chạy lại", async () => {
    article("quản trị doanh nghiệp");
    article("học seo cơ bản");
    const rows = [r("quản trị doanh nghiệp", 8.2, 400, 8), r("dịch vụ chạy quảng cáo facebook", 11, 150, 3), r("học seo cơ bản", 2.4, 1000, 8), r("từ khoá ít hiển thị", 9, 12, 0), r("từ khoá hạng 40", 40, 900, 1)];
    await syncSearchConsole(B, { source: src(rows) });
    const sg = q.all<any>("SELECT kind, title, keyword, source, priority, reason FROM seo_suggestion ORDER BY priority DESC");
    const by = (k: string) => sg.find((s) => s.keyword === k);
    expect(by("quản trị doanh nghiệp")).toMatchObject({ kind: "optimize", source: "rank" });
    expect(by("quản trị doanh nghiệp").reason).toMatch(/400 lượt hiển thị/);
    expect(by("dịch vụ chạy quảng cáo facebook")).toMatchObject({ kind: "write", source: "rank" });
    expect(by("học seo cơ bản").title).toMatch(/CTR chỉ 0\.8%/);
    expect(by("từ khoá ít hiển thị")).toBeUndefined();
    expect(by("từ khoá hạng 40")).toBeUndefined();
    const n = q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion");
    await syncSearchConsole(B, { source: src(rows) });
    expect(q.scalar<number>("SELECT COUNT(*) FROM seo_suggestion")).toBe(n);
    // gắn đúng từ khoá trong kho để khi giao viết thì từ khoá được đánh dấu đã xếp việc
    expect(q.get<any>("SELECT meta FROM seo_suggestion WHERE keyword = 'dịch vụ chạy quảng cáo facebook'")!.meta.keywordId).toBeTruthy();
  });
  it("chưa nối → báo chưa nối, không lỗi; khoá lỗi → ném lỗi để job ghi nhận", async () => {
    expect(await syncSearchConsole(B)).toEqual({ connected: false });
    await expect(syncSearchConsole(B, { source: { siteUrl: "x", fetch: async () => { throw new Error("Search Console: thiếu quyền"); } } })).rejects.toThrow(/thiếu quyền/);
  });
});
