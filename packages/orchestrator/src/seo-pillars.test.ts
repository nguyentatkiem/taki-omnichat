import { describe, expect, it } from "vitest";
import { goodArticle } from "./seo-test-helpers.ts";
import { SITE_PILLARS, classifyPillar, hostOfUrl, pillarBrief, pillarQuota, pillarsFromCategories } from "./seo-pillars.ts";
import { numberVariants, numbersOf, sourceChecks, sourcedSentences, verifySources, type HttpLike } from "./seo-sources.ts";
import { geoChecks } from "./seo-geo-core.ts";
import { capOf } from "./seo-auto-core.ts";

const TAKI = SITE_PILLARS["taki.vn"], NTK = SITE_PILLARS["nguyentatkiem.com"];
const key = (t: string, p = TAKI, trend = false) => classifyPillar(t, p, { trend }).key;

describe("content pillar taki.vn + nguyentatkiem.com", () => {
  it("xếp bài vào đúng chuyên mục", () => {
    expect(key("ứng dụng AI trong bán hàng")).toBe("ung-dung-ai");
    expect(key("quảng cáo tiktok cho shop bằng AI")).toBe("tiktok-marketing");
    expect(key("chạy quảng cáo facebook ra đơn")).toBe("facebook-marketing");
    expect(key("quản trị dòng tiền cho chủ doanh nghiệp")).toBe("kien-thuc-kinh-doanh");
    expect(key("Anthropic IPO", TAKI, true)).toBe("tin-tuc-su-kien");
    expect(key("OpenAI ra mắt GPT mới")).toBe("tin-tuc-su-kien");
    expect(key("bí quyết sống khoẻ")).toBe("kinh-nghiem-kien-thuc");
    expect(key("tạo video AI bằng Veo cho shop", NTK)).toBe("tao-video-ai");
    expect(key("hướng dẫn cài đặt ChatGPT", NTK)).toBe("huong-dan");
    expect(key("AI cho CEO doanh nghiệp nhỏ", NTK)).toBe("ai-kinh-doanh");
    expect(classifyPillar("ứng dụng AI", TAKI).wpCategoryId).toBe(16);
  });
  it("tỉ trọng ngày + lời dặn theo dạng bài", () => {
    const q = pillarQuota(TAKI, 6);
    expect(q.get("ung-dung-ai")).toBe(2);
    expect(q.get("tin-tuc-su-kien")).toBe(1);
    expect(pillarBrief(TAKI.find((p) => p.type === "news")!, "taki.vn")).toContain("DẠNG BÀI TIN TỨC");
    expect(hostOfUrl("https://www.Taki.vn/blog/")).toBe("taki.vn");
  });
  it("website đa ngành: dựng pillar từ chuyên mục WordPress", () => {
    const p = pillarsFromCategories([
      { id: 1, name: "Uncategorized", slug: "uncategorized", count: 9, parent: 0 }, { id: 2, name: "Máy lọc nước", slug: "may-loc-nuoc", count: 30, parent: 0 },
      { id: 3, name: "Tin tức", slug: "tin-tuc", count: 10, parent: 0 }, { id: 4, name: "Blog", slug: "blog", count: 5, parent: 0 }, { id: 5, name: "Lõi lọc", slug: "loi-loc", count: 10, parent: 4 },
      { id: 6, name: "Trống", slug: "trong", count: 0, parent: 0 },
    ]);
    expect(p.map((x) => x.key)).toEqual(["may-loc-nuoc", "tin-tuc", "loi-loc"]);
    expect(p.find((x) => x.key === "tin-tuc")?.type).toBe("news");
    expect(classifyPillar("cách chọn máy lọc nước", p).key).toBe("may-loc-nuoc");
  });
});

describe("kiểm chứng mở nguồn thật (code)", () => {
  it("bóc câu có số + liên kết, các cách viết số", () => {
    const md = "Theo [Statista](https://statista.com/a), 68% doanh nghiệp dùng AI năm 2025.\n\nKhông có link 45%.\n\n1. Bước một";
    expect(sourcedSentences(md)).toEqual([{ sentence: "Theo Statista, 68% doanh nghiệp dùng AI năm 2025.", urls: ["https://statista.com/a"], numbers: ["68%", "2025"] }]);
    expect(numberVariants("4.990.000")).toEqual(expect.arrayContaining(["4.990.000", "4990000", "4,990,000"]));
    expect(numbersOf("1. Có 3 cách")).toEqual([]);
  });
  it("ok / sai nguồn / link chết / trang chặn máy; không mở địa chỉ nội bộ", async () => {
    const pages: Record<string, { status: number; body?: string }> = {
      "https://a.com/x": { status: 200, body: "<p>Khảo sát 2025: 68 % doanh nghiệp</p>" },
      "https://b.com/y": { status: 200, body: "<p>Không có số nào khớp</p>" },
      "https://c.com/z": { status: 404 }, "https://d.com/w": { status: 403 },
    };
    const calls: string[] = [];
    const http: HttpLike = async (u) => { calls.push(u); const p = pages[u] ?? { status: 404 }; return { ok: p.status < 300, status: p.status, location: null, text: async () => p.body ?? "" }; };
    const md = ["Theo [A](https://a.com/x), 68% doanh nghiệp dùng AI năm 2025.", "Theo [B](https://b.com/y), doanh thu tăng 45%.", "Theo [C](https://c.com/z), có 120 công ty.", "Theo [D](https://d.com/w), 30% từ bỏ.", "Theo [E](http://127.0.0.1/a), 99% thử."].join("\n\n");
    const r = await verifySources(md, { http });
    expect(r.map((x) => x.status)).toEqual(["ok", "mismatch", "dead", "blocked", "blocked"]);
    expect(calls).not.toContain("http://127.0.0.1/a");
    const c = sourceChecks(r);
    expect(c.find((x) => x.check.startsWith("Liên kết"))?.passed).toBe(false);
    expect(c.find((x) => x.check.startsWith("Số liệu"))).toMatchObject({ passed: false, severity: "minor" });
    expect(capOf(c)).toBe(94);
  });
});

describe("chế độ tin tức / hướng dẫn / brief", () => {
  const news = (body: string) => geoChecks({ ...goodArticle(), bodyMarkdown: body }, { mode: "news" }).filter((c) => !c.passed).map((c) => [c.check, c.severity]);
  it("tin tức: thiếu nguồn = lỗi nặng; cần ≥ 2 nguồn; tin đồn phải ghi chưa xác nhận", () => {
    const bad = news("Ngày 9/11, Nvidia được cho là sẽ thay CEO, cổ phiếu giảm 12%.\n\n## Chuyện gì xảy ra\n\nCó tin đồn nội bộ.");
    expect(bad).toEqual(expect.arrayContaining([["Tin tức: ≥ 2 nguồn độc lập có liên kết", "major"], ["Tin tức: tin chưa xác nhận ghi rõ \"chưa được xác nhận\"", "major"]]));
    expect(bad.find(([c]) => String(c).startsWith("Câu khẳng định"))?.[1]).toBe("major");
    const good = news("Ngày 9/11, theo [Reuters](https://reuters.com/a), Nvidia được cho là cân nhắc thay đổi nhân sự, thông tin chưa được xác nhận; [Bloomberg](https://bloomberg.com/b) cũng đưa tin.\n\n## Nhận định của tác giả\n\nDoanh nghiệp nên theo dõi.");
    expect(good.filter(([c]) => String(c).startsWith("Tin tức"))).toEqual([]);
  });
  it("hướng dẫn cần bước đánh số; brief: tài sản đã hứa + câu hỏi", () => {
    const g = goodArticle();
    expect(geoChecks(g, { mode: "guide" }).find((c) => c.check.startsWith("Hướng dẫn"))?.passed).toBe(false);
    const b = geoChecks(g, { brief: { asset: "bảng chọn theo ngân sách", questions: ["Chi phí phần mềm kế toán là bao nhiêu?"] } });
    expect(b.find((c) => c.check.startsWith("Brief: có tài sản"))?.passed).toBe(false);
    expect(b.find((c) => c.check.startsWith("Brief: trả lời"))).toMatchObject({ passed: false, severity: "hint" });
  });
});
