import { describe, expect, it } from "vitest";
import { goodArticle, KW } from "./seo-test-helpers.ts";
import { normalizeCriteria, seoChecks } from "./seo-auto-core.ts";
import {
  autoFixText, blockedAiBots, claimsOf, clusterKey, emptyLedger, faqMicrodata, faqOf, geoChecks, ledgerDirectives, recordFailures, splitSections,
  stripInvisible, templatedMeta, uniqueness,
} from "./seo-geo-core.ts";

const failed = (a = goodArticle(), ctx = {}) => geoChecks(a, ctx).filter((c) => !c.passed).map((c) => c.check);

describe("GEO: cấu trúc để AI trích dẫn", () => {
  it("bài mẫu: không lỗi chặn; thiếu câu hỏi / tóm tắt / bảng chỉ là gợi ý (hint)", () => {
    const c = geoChecks(goodArticle()).filter((x) => !x.passed);
    expect(c.every((x) => x.severity === "hint")).toBe(true);
  });
  it("bài GEO đầy đủ: qua mọi kiểm tra", () => {
    const p = (n: number, t = "x") => Array.from({ length: n }, (_, i) => `${t}${i % 7}`).join(" ");
    const body = [
      `${KW} là cách giao việc lặp lại cho phần mềm và AI. ${p(50)}.`,
      `- Ý một ${p(5)}\n- Ý hai ${p(5)}\n- Ý ba ${p(5)}`,
      `## Vì sao cần ${KW}?\n\nTự động hoá vận hành giúp chủ doanh nghiệp bớt việc tay. ${p(300)}.`,
      `## Làm thế nào để bắt đầu?\n\nBắt đầu từ một quy trình lặp lại mỗi ngày. ${p(300)}.\n\n| Việc | Công cụ |\n|---|---|\n| Báo cáo | Sheet |`,
      `## Câu hỏi thường gặp\n\n### Mất bao lâu?\n\n${p(20)}.\n\n### Tốn bao nhiêu?\n\n${p(20)}.\n\n### Ai nên làm?\n\n${p(20)}.`,
    ].join("\n\n");
    expect(failed({ ...goodArticle(), bodyMarkdown: body })).toEqual([]);
  });
  it("mở bài không có từ khoá / mục mở bằng danh sách → lỗi nhẹ", () => {
    const body = `Chào bạn ${"a ".repeat(60)}\n\n## Một\n\n- danh sách\n- ngay\n\n## Hai\n\n- cũng vậy\n- nữa`;
    const f = failed({ ...goodArticle(), bodyMarkdown: body });
    expect(f.some((x) => x.startsWith("GEO: mở bài"))).toBe(true);
    expect(f.some((x) => x.startsWith("GEO: mỗi mục H2"))).toBe(true);
  });
  it("tách mục + FAQ", () => {
    const md = "Mở\n\n## A\n\nnội dung\n\n## Câu hỏi thường gặp\n\n### Hỏi 1?\n\nĐáp 1.\n\n### Hỏi 2?\n\nĐáp 2.\n\n## Kết\n\nx";
    expect(splitSections(md).sections.map((s) => s.heading)).toEqual(["A", "Câu hỏi thường gặp", "Hỏi 1?", "Hỏi 2?", "Kết"]);
    expect(faqOf(md)).toEqual([{ q: "Hỏi 1?", a: "Đáp 1." }, { q: "Hỏi 2?", a: "Đáp 2." }]);
  });
});

describe("Câu khẳng định cần nguồn", () => {
  it("bắt số liệu / nghiên cứu / 'hàng đầu' thiếu nguồn; bỏ qua ví dụ giả định, câu phủ định, số có trong DNA", () => {
    const md = [
      "Theo khảo sát năm 2025, 68% doanh nghiệp nhỏ đã dùng AI.",
      "Chúng tôi là đơn vị hàng đầu trong ngành.",
      "Ví dụ: một shop bán 300 đơn mỗi ngày.",
      "Facebook không phải kênh duy nhất để bán hàng.",
      "Doanh nghiệp đã phục vụ 12 triệu khách.",
      "Theo [Google](https://developers.google.com/search) 2024, nội dung hữu ích được ưu tiên.",
      "Theo Báo Dân trí ngày 16/11/2025, doanh thu quý tăng 12%.",
      "Cùng ngày 16/11/2025, báo khác đưa tin doanh thu tăng 15% [2].",
    ].join("\n\n");
    const c = claimsOf(`${md}\n\n## Nguồn tham khảo\n\n- TradingKey, "IPO", 16/11/2026.\n- Báo X, năm 2025, 40% tăng.`, "phục vụ 12 triệu khách");
    expect(c.map((x) => [x.sentence.slice(0, 12), x.cited])).toEqual([["Theo khảo sá", false], ["Chúng tôi là", false], ["Doanh nghiệp", true], ["Theo Google ", true], ["Theo Báo Dân", true], ["Cùng ngày 16", true]]);
  });
  it("≥ 3 câu, > 40% thiếu nguồn → lỗi nặng (trần 89)", () => {
    const a = goodArticle("v0", { bodyMarkdown: goodArticle().bodyMarkdown + "\nTăng 45% doanh thu năm 2024.\n\nGấp đôi năng suất.\n\nSố 1 Việt Nam về chất lượng.\n" });
    const r = seoChecks(a);
    expect(r.checks.find((c) => c.check.startsWith("Câu khẳng định"))?.severity).toBe("major");
    expect(r.cap).toBe(89);
  });
});

describe("Chống nội dung hàng loạt", () => {
  it("tỉ lệ nội dung riêng theo chuỗi 8 chữ", () => {
    const a = Array.from({ length: 80 }, (_, i) => `t${i}`).join(" ");
    expect(uniqueness(a, [])).toBe(1);
    expect(uniqueness(a, [a])).toBe(0);
    expect(uniqueness(a, [a.split(" ").slice(0, 40).join(" ")])).toBeGreaterThan(0.4);
  });
  it("bài trùng bài cũ → lỗi nặng; tiêu đề trùng → lỗi nặng", () => {
    const g = goodArticle();
    const r = seoChecks(g, { geo: { others: [{ title: g.title, meta: "khác", body: g.bodyMarkdown }] } });
    expect(r.cap).toBe(89);
    expect(r.checks.filter((c) => !c.passed && c.severity === "major").map((c) => c.check)).toEqual(expect.arrayContaining(["Nội dung riêng so với bài đã có (≥ 60%)", "Tiêu đề không trùng bài khác"]));
  });
  it("meta lặp khuôn", () => {
    expect(templatedMeta("Cách chọn máy lọc nước", "Cách chọn máy lọc nước. Tìm hiểu ngay!")).toBe("meta = tiêu đề + câu kêu gọi khuôn");
    expect(templatedMeta("Cách chọn máy lọc nước", "Cách chọn máy lọc nước")).toBe("meta trùng tiêu đề");
    expect(templatedMeta("Cách chọn máy lọc nước", "So sánh 4 công nghệ lọc, chi phí lõi mỗi năm và loại hợp với nước giếng.")).toBeNull();
  });
  it("nhồi từ khoá > 5 lần / 1.000 chữ → lỗi nhẹ, không có mức tối thiểu", () => {
    const g = goodArticle();
    expect(failed(g).some((x) => x.startsWith("Không nhồi"))).toBe(false);
    const stuffed = { ...g, bodyMarkdown: `${g.bodyMarkdown}\n\n${`${KW}. `.repeat(20)}` };
    expect(failed(stuffed).some((x) => x.startsWith("Không nhồi"))).toBe(true);
  });
});

describe("Sổ lỗi", () => {
  it("lỗi bản nháp lặp ≥ 3 lần thành chỉ dẫn; cụm phải tránh chặn bài; quy tắc thay chữ tự vá", () => {
    let l = emptyLedger();
    for (let i = 0; i < 3; i++) l = recordFailures(l, ["Meta 120-160 ký tự (90 ký tự)"], "t");
    expect(ledgerDirectives(l)[0]).toContain("Meta 120-160 ký tự");
    expect(ledgerDirectives(recordFailures(emptyLedger(), ["X"], "t"))).toEqual([]);
    expect(autoFixText("a​b nhất định thắng", [{ find: "nhất định thắng", replace: "dễ thắng hơn", message: "" }])).toBe("ab dễ thắng hơn");
    const r = seoChecks(goodArticle("v0", { bodyMarkdown: goodArticle().bodyMarkdown + "\nCam kết hoàn tiền 200%.\n" }), { geo: { avoid: [{ pattern: "hoàn tiền 200%", message: "sai chính sách" }] } });
    expect(r.cap).toBe(89);
    expect(stripInvisible("x﻿y z")).toBe("xy z");
  });
});

describe("Bộ tiêu chí luôn có GEO", () => {
  it("AI bỏ tiêu chí GEO → tự thêm lại, tổng vẫn 100", () => {
    const c = normalizeCriteria([{ label: "Ý định tìm kiếm", weight: 40 }, { label: "Chiều sâu", weight: 30 }, { label: "Cấu trúc", weight: 30 }])!;
    expect(c.some((x) => x.key === "geo")).toBe(true);
    expect(c.reduce((a, x) => a + x.weight, 0)).toBe(100);
  });
});

describe("Dữ liệu có cấu trúc + website", () => {
  it("microdata FAQPage bọc đúng các cặp hỏi - đáp, không đụng phần khác", () => {
    const html = "<h2>Mở</h2><p>a</p><h2>Câu hỏi thường gặp</h2><h3>Hỏi 1?</h3><p>Đáp 1</p><h3>Hỏi 2?</h3><p>Đáp 2</p><h2>Kết</h2><p>z</p>";
    const out = faqMicrodata(html);
    expect(out).toContain('itemtype="https://schema.org/FAQPage"');
    expect(out.match(/schema.org\/Question/g)?.length).toBe(2);
    expect(out).toContain('<h3 itemprop="name">Hỏi 1?</h3>');
    expect(out.endsWith("<h2>Kết</h2><p>z</p>")).toBe(true);
    expect(faqMicrodata(out)).toBe(out);           // chạy lại không bọc 2 lần
    expect(faqMicrodata("<h2>A</h2><p>b</p>")).toBe("<h2>A</h2><p>b</p>");
  });
  it("robots.txt: nhận bot tìm kiếm AI bị chặn; chặn bot huấn luyện không tính", () => {
    expect(blockedAiBots("User-agent: *\nDisallow: /wp-admin/\n\nUser-agent: GPTBot\nDisallow: /")).toEqual([]);
    expect(blockedAiBots("User-agent: OAI-SearchBot\nUser-agent: PerplexityBot\nDisallow: /\n")).toEqual(["OAI-SearchBot", "PerplexityBot"]);
    expect(blockedAiBots("User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /")).toEqual(["Bingbot", "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Claude-SearchBot"]);
  });
  it("khoá cụm chủ đề gom biến thể của cùng một chủ đề", () => {
    expect(clusterKey("cách chọn phần mềm quản lý bán hàng")).toBe(clusterKey("phần mềm quản lý bán hàng tốt nhất"));
    expect(clusterKey("máy lọc nước là gì")).toBe(clusterKey("máy lọc nước năm 2026"));
    expect(clusterKey("máy lọc nước")).not.toBe(clusterKey("phần mềm kế toán"));
  });
});
