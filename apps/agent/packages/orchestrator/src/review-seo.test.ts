import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, insert, openDb, q } from "@dotaka/db";
import { clipWords, seoAgent, strategyAgent, systemPrefix, type Dna, type RunContext } from "@dotaka/agents";
import { seoArticleParts, seoBodyHtml } from "./seo-export.ts";
import { SEO_MIN_WORDS, deterministicChecks, hasPhrase, keywordClash, seoDuplicateOf, seoKeywordClashReason, usedSeoKeywords } from "./review.ts";

/** Cổng chất lượng bài SEO: đủ dài, từ khoá đúng chỗ, không chép bài cũ, không trùng từ khoá; bỏ H1 trong thân bài; meta cắt đúng chữ. */
const dna = {
  company: { name: "TAKI", brand: "TAKI", website: "taki.vn", industry: "Đào tạo", ceo: "A", scale: "nhỏ" },
  positioning: "p", mission: "m", audience: [{ name: "CEO", pains: [], goals: [] }], products: [],
  offers: [], voice: { style: [], do: [], dont: [], sample: "" }, differentiators: [], forbiddenClaims: [], channels: [],
  goals: { yearTarget: 0, currentRunRate: 0, painPoint: "", competitors: [] },
} as unknown as Dna;

/** Thân bài ~n chữ, mỗi câu khác nhau (đổi `seed` → bài viết khác hẳn). */
const prose = (n: number, seed: string) => Array.from({ length: Math.ceil(n / 10) }, (_, i) => `${seed} ${i} doanh nghiệp nên bắt đầu bằng việc ghi lại quy trình bước ${i * 3 + 1}.`).join(" ");
const article = (over: Partial<{ keyword: string; title: string; metaDescription: string; bodyMarkdown: string; internalLinks: string[] }> = {}) => ({
  keyword: "phần mềm AI cho doanh nghiệp", intent: "info",
  title: "Phần mềm AI cho doanh nghiệp: 5 bước bắt đầu",
  metaDescription: "Phần mềm AI cho doanh nghiệp giúp CEO SME giảm việc lặp lại: 5 bước chọn, chuẩn hoá quy trình, giao việc cho AI và đo lường kết quả.",
  outline: ["A", "B", "C"],
  bodyMarkdown: `Phần mềm AI cho doanh nghiệp đang thay đổi cách CEO vận hành. ${prose(700, "Mở")}\n\n## Bước 1\n\n${prose(100, "Một")}`,
  internalLinks: ["https://taki.vn/ai-plus/", "/khoa-hoc"],
  ...over,
});
const checks = (o: unknown, existing: string[] = []) => deterministicChecks("seo_article", o, dna, existing);
const check = (o: unknown, existing: string[], name: string) => checks(o, existing).find((c) => c.check.startsWith(name))!;
const stored = (kw: string, md: string) => `Meta: m\nTừ khóa: ${kw}\n\n${md}`;

describe("cổng chất lượng bài SEO", () => {
  it("bài đạt: mọi kiểm tra qua (link nội bộ dạng địa chỉ đầy đủ cũng hợp lệ)", () => {
    const failed = checks(article()).filter((c) => !c.passed).map((c) => c.check);
    expect(failed).toEqual([]);
  });

  it("SEO chỉ nhận sản phẩm đã chọn và chặn tên hoặc link sản phẩm cũ", () => {
    const catalog: Dna = { ...dna, products: [
      { key: "new", name: "Khóa mới", price: 500_000, format: "Online", summary: "", link: "https://new.example.com/?utm_campaign=seo", seoEligible: true, noMention: true },
      { key: "old", name: "Khóa cũ", price: 300_000, format: "Online", summary: "", link: "https://old.example.com/", seoEligible: false },
    ] };
    expect(systemPrefix(catalog, seoAgent)).toContain("https://new.example.com/?utm_campaign=seo");
    expect(systemPrefix(catalog, seoAgent)).not.toContain("Khóa cũ");
    expect(systemPrefix(catalog, seoAgent)).not.toContain("chỉ nằm ở bình luận");
    expect(deterministicChecks("seo_article", article({ bodyMarkdown: "Xem Khóa mới." }), catalog, [])
      .find((c) => c.check === "Chỉ dùng sản phẩm hiện hành cho SEO")?.passed).toBe(true);
    expect(systemPrefix(catalog, strategyAgent, true)).not.toContain("Khóa cũ");
    expect(systemPrefix(catalog, strategyAgent)).toContain("Khóa cũ");
    for (const bodyMarkdown of ["Tìm hiểu Khóa cũ.", "[Tìm hiểu thêm](https://old.example.com/?utm_source=seo)"]) {
      const result = deterministicChecks("seo_article", article({ bodyMarkdown }), catalog, []);
      expect(result.find((c) => c.check === "Chỉ dùng sản phẩm hiện hành cho SEO")).toMatchObject({ passed: false, severity: "fatal" });
    }
  });

  it(`bài mỏng (< ${SEO_MIN_WORDS} chữ) → lỗi lớn (agent viết lại)`, () => {
    expect(check(article({ bodyMarkdown: "Phần mềm AI cho doanh nghiệp. Ngắn quá." }), [], "Bài đủ dài")).toMatchObject({ passed: false, severity: "major" });
  });

  it("từ khoá phải có trong tiêu đề (không phân biệt hoa thường / dấu); thiếu ở meta / đoạn mở đầu chỉ trừ điểm", () => {
    expect(check(article({ title: "5 bước đưa AI vào vận hành" }), [], "Từ khoá chính có trong tiêu đề")).toMatchObject({ passed: false, severity: "major" });
    expect(check(article({ title: "PHAN MEM AI cho doanh nghiep" }), [], "Từ khoá chính có trong tiêu đề").passed).toBe(true);
    expect(check(article({ metaDescription: "Hướng dẫn cho CEO." }), [], "Từ khoá chính có trong meta")).toMatchObject({ passed: false, severity: "minor" });
    expect(hasPhrase("phần mềm AIX", "phần mềm AI")).toBe(false); // theo ranh giới chữ
  });

  it("chép / xào lại bài SEO đã có → lỗi lớn kèm từ khoá bài cũ; bài khác cùng chủ đề (chung vốn từ) không bị bắt nhầm", () => {
    const a = article();
    const copy = check(a, [stored("phần mềm AI là gì", a.bodyMarkdown)], "Không chép lại bài SEO đã có");
    expect(copy).toMatchObject({ passed: false, severity: "major", detail: expect.stringContaining("phần mềm AI là gì") });
    const other = `Phần mềm AI cho doanh nghiệp được nhiều CEO hỏi. ${Array.from({ length: 80 }, (_, i) => `Ở bước ${i}, CEO doanh nghiệp nên ghi lại quy trình rồi giao cho AI ${i + 2} việc.`).join(" ")}`;
    expect(seoDuplicateOf(a.bodyMarkdown, [stored("AI cho CEO", other)])).toBeNull();
    expect(seoDuplicateOf(a.bodyMarkdown, ["Bài Facebook không phải bài SEO " + a.bodyMarkdown])).toBeNull(); // chỉ so với bài SEO
  });

  it("trùng từ khoá với bài SEO khác → trừ điểm (không bắt viết lại vì agent không đổi được từ khoá được giao)", () => {
    const c = check(article(), [stored("Phần mềm AI cho Doanh Nghiệp", prose(300, "Khác"))], "Từ khoá chưa có bài SEO khác");
    expect(c).toMatchObject({ passed: false, severity: "minor", detail: expect.stringContaining("Phần mềm AI cho Doanh Nghiệp") });
    expect(keywordClash("phần mềm AI cho doanh nghiệp", [stored("phần mềm AI giá rẻ", "x")])).toBeNull();
  });
});

describe("sổ từ khoá SEO (DB)", () => {
  let B = "";
  beforeAll(() => { openDb(":memory:"); });
  afterAll(() => closeDb());
  beforeEach(() => {
    for (const t of ["biz", "content_item"]) q.run(`DELETE FROM ${t}`);
    B = insert("biz", { name: "Shop" }).id;
  });
  const seo = (kw: string, status = "published") => insert("content_item", { biz_id: B, agent_key: "seo_web", kind: "seo_article", channel: "website", title: kw, body: stored(kw, "Thân bài."), status });

  it("tự duyệt: bài trùng từ khoá với bài SEO đang có → lý do để Sếp quyết; bài bị từ chối không tính", () => {
    seo("học AI online");
    const dup = seo("Học AI Online", "awaiting_approval");
    expect(seoKeywordClashReason(dup)).toMatch(/Trùng từ khoá chính "học AI online"/);
    const fresh = seo("AI cho kế toán", "awaiting_approval");
    seo("AI cho kế toán", "rejected");
    expect(seoKeywordClashReason(fresh)).toBeNull();
  });

  it("agent Chiến lược nhận danh sách từ khoá đã có bài khi lên kế hoạch bài SEO", () => {
    seo("học AI online");
    seo("AI cho kế toán");
    seo("AI cho kế toán", "rejected");
    expect(usedSeoKeywords(B).sort()).toEqual(["AI cho kế toán", "học AI online"]);
    const ctx = { dna, upstream: {}, knowledge: [], lessons: [], exemplars: [], revision: 0, seoKeywordsUsed: usedSeoKeywords(B) } as RunContext;
    expect(strategyAgent.buildUser({ contentKind: "seo" }, ctx)).toMatch(/KHÔNG chọn lại từ khoá đã có bài SEO.*học AI online/);
  });
});

describe("agent SEO / Content", () => {
  it("gỡ mã nguồn nội bộ trước khi lưu và khi xuất bài cũ, giữ liên kết công khai", async () => {
    const md = "Ví dụ [dna:taki-dna], xem [trang chính](https://example.com/?utm_source=seo) [dna:products.demo] và đọc tiếp ([kb:ref-2]).";
    const expected = "Ví dụ, xem [trang chính](https://example.com/?utm_source=seo) và đọc tiếp.";
    const generated = seoAgent.toContent!(article({ title: "Bài mẫu [dna:taki-dna]", metaDescription: "Tóm tắt [kb:ref]", bodyMarkdown: md }) as never, {});
    expect(generated.title).toBe("Bài mẫu");
    expect(generated.body).toContain(expected);
    expect(generated.body).not.toMatch(/\[(?:dna|kb):/);

    const old = seoArticleParts({ kind: "seo_article", title: "Bài cũ [dna:taki-dna]", body: `Meta: Tóm tắt [kb:ref]\nTừ khóa: vận hành [dna:taki-dna]\n\n${md}` });
    expect(old).toMatchObject({ title: "Bài cũ", meta: "Tóm tắt", keyword: "vận hành", md: expected });
    const html = await seoBodyHtml(old.md, []);
    expect(html).toContain('href="https://example.com/?utm_source=seo"');
    expect(html).not.toMatch(/\[(?:dna|kb):/);
  });

  it("bỏ H1 ở đầu thân bài (website đã in tiêu đề làm H1), H1 khác hạ xuống H2", () => {
    const body = seoAgent.toContent!(article({ bodyMarkdown: "# Phần mềm AI cho doanh nghiệp\n\nMở bài.\n\n# Mục lạc cấp\n\nNội dung.\n\n## Mục đúng" }) as never, {}).body;
    expect(body).toBe("Meta: Phần mềm AI cho doanh nghiệp giúp CEO SME giảm việc lặp lại: 5 bước chọn, chuẩn hoá quy trình, giao việc cho AI và đo lường kết quả.\nTừ khóa: phần mềm AI cho doanh nghiệp\n\nMở bài.\n\n## Mục lạc cấp\n\nNội dung.\n\n## Mục đúng");
  });

  it("agent SEO thấy danh sách bài / trang có thật của website để đặt liên kết nội bộ", () => {
    const ctx = { dna, upstream: {}, knowledge: [], lessons: [], exemplars: [], revision: 0, siteLinks: [{ url: "https://taki.vn/ai-plus/", title: "AI Plus" }] } as RunContext;
    expect(seoAgent.buildUser({ keyword: "học AI" }, ctx)).toContain("BÀI / TRANG CÓ THẬT TRÊN WEBSITE");
    expect(seoAgent.buildUser({ keyword: "học AI" }, ctx)).toContain("- AI Plus: https://taki.vn/ai-plus/");
  });

  it("meta cắt ở ranh giới chữ, không đứt giữa chữ", () => {
    const s = "Học AI cùng TAKI ".repeat(20).trim();
    const m = clipWords(s, 155);
    expect(m.length).toBeLessThanOrEqual(155);
    expect(m.endsWith("…")).toBe(true);
    expect(s.startsWith(m.slice(0, -1))).toBe(true);
    expect(s[m.length - 1]).toBe(" "); // chỗ cắt là khoảng trắng
    expect(clipWords("ngắn", 155)).toBe("ngắn");
  });
});
