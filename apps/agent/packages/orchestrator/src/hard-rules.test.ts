import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb } from "@dotaka/db";
import { applyHardRuleFixes, hardRuleIssues, hardRulesBlock, hardRulesFor, hashtagIssues } from "./hard-rules.ts";

/** Luật cứng DNA: lỗi máy tự bắt / tự sửa được, thay vì cả một vòng viết lại. */
const dna: any = {
  company: { name: "TAKI", website: "taki.vn", hotline: "0989.493.588" },
  cta: { text: "Nhắn Zalo 0989 493 588 để được tư vấn", link: "https://nguyentatkiem.com.vn/aiplus" },
  products: [
    { key: "remin", name: "Máy ghi âm AI Remin", price: 3499000, link: "https://remin.ai/" },
    { key: "abs", name: "AI Business System", link: "https://aibusiness.nguyentatkiem.com/aiagent" },
  ],
  forbiddenClaims: [],
};
let B = "";
beforeAll(() => {
  openDb(":memory:");
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, hardRules: {
    linkMap: { "aibusiness.nguyentatkiem.com/aiagent": "https://aibusinesssystem.taki.vn" },
    bans: [{ label: "REMIN: không nêu thông số phần cứng", terms: ["54 gam", "54 g", "usb-c", "chống nước"], products: ["remin"] }],
  } } }).id;
});

describe("luật cứng", () => {
  it("suy ra SĐT / tên miền được phép từ DNA", () => {
    const r = hardRulesFor(B, dna);
    expect(r.phones).toEqual(["0989493588"]);
    expect(r.primaryPhone).toBe("0989.493.588");
    expect(r.domains).toEqual(expect.arrayContaining(["taki.vn", "nguyentatkiem.com.vn", "remin.ai", "aibusiness.nguyentatkiem.com"]));
    expect(r.maxHashtags).toBe(5);
  });
  it("bắt SĐT lạ, link sai theo bảng, điều cấm theo sản phẩm", () => {
    const r = hardRulesFor(B, dna);
    const text = "Máy ghi âm AI Remin nặng 54 gam, cổng USB-C. Nhắn Zalo 0989899645 hoặc 0989.493.588. Đăng ký: aibusiness.nguyentatkiem.com/aiagent, xem thêm lạ.xyz.com";
    const issues = hardRuleIssues(text, "video_script", r, dna);
    expect(issues.map((i) => i.kind)).toEqual(expect.arrayContaining(["phone", "link", "ban"]));
    expect(issues.find((i) => i.kind === "phone")!.detail).toContain("0989899645");
    expect(issues.find((i) => i.kind === "ban")!.detail).toMatch(/54 gam/);
    expect(issues.filter((i) => i.kind === "phone")).toHaveLength(1); // hotline chuẩn không bị bắt
  });
  it("không bắt điều cấm khi bài không nhắc sản phẩm đó, không soát link ngoài trong bài SEO", () => {
    const r = hardRulesFor(B, dna);
    expect(hardRuleIssues("Laptop nặng 54 gam? Không, 1,2 kg.", "content_social", r, dna).filter((i) => i.kind === "ban")).toHaveLength(0);
    expect(hardRuleIssues("Nguồn: openai.com/blog", "seo_article", r, dna)).toHaveLength(0);
    expect(hardRuleIssues("Nguồn: openai.com/blog", "content_social", r, dna).map((i) => i.kind)).toEqual(["link"]);
    expect(hardRuleIssues("Không có số nào ở đây, giá 3.499.000đ", "content_social", r, dna)).toHaveLength(0);
  });
  it("tự sửa chỉ loại chắc chắn đúng: SĐT, link theo bảng, hashtag thừa", () => {
    const r = hardRulesFor(B, dna);
    const out: any = { variants: [{ hook: "Gọi 0989899645 nhé", body: "Link aibusiness.nguyentatkiem.com/aiagent", cta: "", hashtags: ["a", "b", "c", "d", "e", "f", "g"] }] };
    expect(hashtagIssues(out, "content_social", r)).toHaveLength(1);
    const fixes = applyHardRuleFixes(out, "content_social", r);
    expect(out.variants[0].hook).toBe("Gọi 0989.493.588 nhé");
    expect(out.variants[0].body).toBe("Link https://aibusinesssystem.taki.vn");
    expect(out.variants[0].hashtags).toHaveLength(5);
    expect(out.variants[0].cta).toBe(""); // không tự điền CTA
    expect(fixes).toHaveLength(3);
    expect(applyHardRuleFixes(out, "content_social", r)).toHaveLength(0); // sửa xong thì sạch
  });
  it("khối LUẬT CỨNG cho prompt", () => {
    const b = hardRulesBlock(hardRulesFor(B, dna));
    expect(b).toContain("LUẬT CỨNG");
    expect(b).toContain("0989493588");
    expect(b).toContain("aibusinesssystem.taki.vn");
    expect(b).toContain("54 gam");
  });
});

describe("officialContactsBlock", () => {
  it("liệt kê SĐT, link sản phẩm (bỏ utm) và bảng đổi link theo DNA", async () => {
    const { officialContactsBlock } = await import("./hard-rules.ts");
    const dna = { products: [{ key: "abs", name: "AI Business System", link: "https://aibusiness.nguyentatkiem.com/aiagent?utm_source=gg" }] } as never;
    const t = officialContactsBlock({ phones: ["0989899645"], primaryPhone: "0989899645", domains: [], linkMap: { "aibusinesssystem.taki.vn": "https://aibusiness.nguyentatkiem.com/aiagent" }, bans: [], maxHashtags: 5 }, dna);
    expect(t).toContain("0989899645");
    expect(t).toContain("AI Business System: https://aibusiness.nguyentatkiem.com/aiagent.");
    expect(t).not.toContain("utm_source");
    expect(t).toContain("Không dùng link aibusinesssystem.taki.vn");
  });
  it("không có gì thì trả chuỗi rỗng", async () => {
    const { officialContactsBlock } = await import("./hard-rules.ts");
    expect(officialContactsBlock({ phones: [], primaryPhone: null, domains: [], linkMap: {}, bans: [], maxHashtags: 5 }, {} as never)).toBe("");
  });
});
