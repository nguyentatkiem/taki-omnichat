import { describe, expect, it } from "vitest";
import {
  classifyIntent, htmlOutline, isPublicHost, lexiconFrom, contentWords, contextPhrases, trimHead, shortHeadsFrom, parseAutocomplete, parseDomain, parseSitemap, parseTraffic, parseTrendsRss, pickDaily,
  pickPostSitemaps, rankAdvice, hasPhrase, sameTopic, scoreKeyword, sitemapsFromRobots, topicOfTitle, topPhrases, trendRelevance, urlOnDomain, BUSINESS_LEXICON, type Candidate,
} from "./seo-intel-core.ts";

describe("seo core: nguồn dữ liệu", () => {
  it("đọc gợi ý Google Autocomplete, bỏ trùng và rỗng", () => {
    expect(parseAutocomplete('["đào tạo",["đào tạo kinh doanh","Đào tạo kinh doanh ","",1,"đào tạo ceo"]]')).toEqual(["đào tạo kinh doanh", "đào tạo ceo"]);
    expect(parseAutocomplete("không phải json")).toEqual([]);
  });
  it("đọc số lượt tìm kiếm của xu hướng", () => {
    expect(parseTraffic("2000+")).toBe(2000);
    expect(parseTraffic("2,000+")).toBe(2000);
    expect(parseTraffic("1,5M+")).toBe(1_500_000);
    expect(parseTraffic("20K+")).toBe(20_000);
    expect(parseTraffic(undefined)).toBe(0);
  });
  it("đọc RSS Google Trends", () => {
    const xml = `<rss><channel><item><title>Lãi suất &amp; ngân hàng</title><ht:approx_traffic>5000+</ht:approx_traffic>
      <pubDate>Mon, 09 Nov 2026 03:00:00 +0000</pubDate><ht:news_item_title><![CDATA[Ngân hàng tăng lãi suất]]></ht:news_item_title></item>
      <item><title>   </title></item></channel></rss>`;
    const [t] = parseTrendsRss(xml);
    expect(t).toMatchObject({ title: "lãi suất & ngân hàng", traffic: 5000, news: ["Ngân hàng tăng lãi suất"] });
    expect(t.publishedAt?.startsWith("2026-11-09")).toBe(true);
  });
  it("chấm xu hướng theo từ điển ngành: cụm dài khớp điểm cao hơn, không khớp trong từ khác", () => {
    const lex = [...lexiconFrom(["Đào tạo kinh doanh cho CEO, startup và chủ doanh nghiệp nhỏ"]), ...BUSINESS_LEXICON];
    expect(trendRelevance("chủ doanh nghiệp nhỏ được giảm thuế", lex)).toBeGreaterThan(0.6);
    expect(trendRelevance("trận chung kết bóng đá tối nay", lex)).toBe(0);
    expect(trendRelevance("system update", ["te"])).toBe(0);
    // không tách mọi cặp từ: câu thường ngày không được khớp từ điển ngành
    const lex2 = [...lexiconFrom(["Đào tạo kinh doanh thực chiến, Ứng dụng AI & Hệ thống Agentic AI cho doanh nghiệp"]), ...BUSINESS_LEXICON];
    expect(trendRelevance("12 con giáp may mắn hôm nay", lex2)).toBe(0);
    expect(trendRelevance("ai cũng biết tin này", lex2)).toBe(0); // "ai" là từ thường tiếng Việt
    expect(trendRelevance("hệ thống agentic ai cho doanh nghiệp vừa", lex2)).toBeGreaterThanOrEqual(0.5);
  });
});

describe("seo core: từ khoá ngắn + bối cảnh", () => {
  it("từ khoá ngắn chỉ lấy cặp từ mà Google gợi ý lặp lại", () => {
    const sugs = ["đào tạo kinh doanh online", "đào tạo kinh doanh quốc tế", "trường đào tạo kinh doanh", "đào tạo nhân sự"];
    expect(shortHeadsFrom(["đào tạo kinh doanh", "ứng dụng ai", "kế toán"], sugs).sort()).toEqual(["kinh doanh", "kế toán", "đào tạo"].sort()); // không tách cụm 3 chữ, không ra "tạo kinh"
    expect(shortHeadsFrom(["đào tạo kinh doanh"], ["một hai ba"])).toEqual([]);
  });
  it("cụm ngành dài được rút gọn, bối cảnh dùng cặp từ", () => {
    expect(trimHead("Đào tạo kinh doanh thực chiến")).toBe("đào tạo kinh doanh");
    expect(trimHead("Hệ thống Agentic AI cho doanh nghiệp")).toBe("hệ thống agentic ai");
    expect(trimHead("Ứng dụng AI")).toBe("ứng dụng ai");
    const ctx = contextPhrases(["Tuyển thêm người nhưng doanh thu không tăng"]);
    expect(ctx).toContain("doanh thu");
    expect(ctx).not.toContain("kinh nghiem");
    expect(hasPhrase("kinh nghiệm ứng dụng ai trong dạy học", "kinh doanh")).toBe(false);
  });
  it("từ đơn bối cảnh", () => { expect(contentWords(["Chủ doanh nghiệp và CEO"])).toEqual(expect.arrayContaining(["chu", "doanh"].filter((w) => w.length >= 4))); });
});

describe("seo core: ý định + điểm", () => {
  it("phân loại ý định", () => {
    expect(classifyIntent("học phí khóa đào tạo kinh doanh")).toBe("transactional");
    expect(classifyIntent("khóa học kinh doanh nào tốt nhất")).toBe("commercial");
    expect(classifyIntent("cách quản lý dòng tiền")).toBe("info");
    expect(classifyIntent("dotaka", ["DOTAKA"])).toBe("navigational");
  });
  it("điểm: ý định mua + sản phẩm cao hơn siêu rộng; xu hướng cũ bị trừ", () => {
    const buy = scoreKeyword({ kind: "product", intent: "transactional", rank: 0, relevance: 1 });
    const broad = scoreKeyword({ kind: "super_broad", intent: "info", rank: 5, relevance: 0.2 });
    expect(buy).toBeGreaterThan(broad);
    expect(buy).toBeLessThanOrEqual(100);
    const fresh = scoreKeyword({ kind: "trend", intent: "info", trendTraffic: 20000, ageHours: 6 });
    const old = scoreKeyword({ kind: "trend", intent: "info", trendTraffic: 20000, ageHours: 70 });
    expect(fresh).toBeGreaterThan(old);
  });
});

describe("seo core: spy đối thủ", () => {
  it("đọc sitemap index và urlset", () => {
    const idx = parseSitemap(`<sitemapindex><sitemap><loc>https://a.vn/post-sitemap.xml</loc><lastmod>2026-11-01T00:00:00+00:00</lastmod></sitemap></sitemapindex>`);
    expect(idx.kind).toBe("index");
    expect(idx.entries[0].loc).toBe("https://a.vn/post-sitemap.xml");
    const set = parseSitemap(`<urlset><url><loc>https://a.vn/bai-1</loc></url><url><loc>https://a.vn/bai-2</loc><lastmod>2026-11-05</lastmod></url></urlset>`);
    expect(set.entries.map((e) => e.lastmod?.slice(0, 10) ?? null)).toEqual([null, "2026-11-05"]);
  });
  it("chọn sitemap bài viết, bỏ trang/danh mục/sản phẩm", () => {
    const pick = pickPostSitemaps(["https://a.vn/page-sitemap.xml", "https://a.vn/post-sitemap.xml", "https://a.vn/product-sitemap.xml", "https://a.vn/category-sitemap.xml", "https://a.vn/sitemap-2.xml"]);
    expect(pick[0]).toContain("post-sitemap");
    expect(pick.some((u) => /page|product|category/.test(u))).toBe(false);
  });
  it("lấy sitemap từ robots.txt", () => {
    expect(sitemapsFromRobots("User-agent: *\nSitemap: https://a.vn/sitemap_index.xml\nsitemap: https://a.vn/s2.xml")).toHaveLength(2);
  });
  it("rút tiêu đề, H2 và số chữ từ HTML, bỏ menu/script", () => {
    const html = `<html><head><title>Cách tăng doanh thu | Tên</title><meta name="description" content="Mô tả bài"></head><body>
      <nav>Trang chủ Liên hệ</nav><script>var x=1</script><article><h1>Cách tăng doanh thu</h1><h2>Bước 1</h2><p>một hai ba bốn năm</p><h2>Bước 2</h2></article></body></html>`;
    const o = htmlOutline(html);
    expect(o).toMatchObject({ title: "Cách tăng doanh thu | Tên", description: "Mô tả bài", h1: "Cách tăng doanh thu", h2: ["Bước 1", "Bước 2"] });
    expect(o.words).toBeGreaterThanOrEqual(9);
    expect(o.words).toBeLessThan(15);
  });
  it("tiêu đề → từ khoá chủ đề; cụm chủ đề đối thủ đẩy nhiều", () => {
    expect(topicOfTitle("10 cách tăng doanh thu cho cửa hàng nhỏ | FUNIX")).toBe("cách tăng doanh thu cho cửa hàng nhỏ"); // bỏ số thứ tự và đuôi thương hiệu
    expect(topicOfTitle("Quản lý dòng tiền (2026) - Công ty A")).toBe("quản lý dòng tiền");
    const top = topPhrases(["Cách quản lý dòng tiền", "Quản lý dòng tiền cho SME", "Học bán hàng online"]);
    expect(top[0]).toMatchObject({ phrase: "quan ly", count: 2 });
  });
});

describe("seo core: an toàn tên miền", () => {
  it("chỉ nhận tên miền công khai", () => {
    expect(parseDomain("https://www.Funix.edu.vn/blog")).toBe("funix.edu.vn");
    expect(parseDomain("funix.edu.vn")).toBe("funix.edu.vn");
    for (const bad of ["http://localhost:3000", "127.0.0.1", "192.168.1.5", "http://[::1]/", "intranet", "api.internal", "x.local"]) expect(() => parseDomain(bad), bad).toThrow();
    expect(isPublicHost("a.vn")).toBe(true);
    expect(isPublicHost("10.0.0.1")).toBe(false);
  });
  it("link thuộc tên miền hoặc tên miền con", () => {
    expect(urlOnDomain("https://www.a.vn/x", "a.vn")).toBe(true);
    expect(urlOnDomain("https://blog.a.vn/x", "a.vn")).toBe(true);
    expect(urlOnDomain("https://evil-a.vn/x", "a.vn")).toBe(false);
  });
});

describe("seo core: thứ hạng → đề xuất, chọn bài mỗi ngày", () => {
  const base = { keyword: "học bán hàng", previous: null, hasArticle: true, score: 60 };
  it("luật tối ưu theo vị trí", () => {
    expect(rankAdvice({ ...base, position: 7 })?.title).toContain("top 3");
    expect(rankAdvice({ ...base, position: 18 })?.title).toContain("trang 1");
    expect(rankAdvice({ ...base, position: 12, previous: 5 })?.title).toContain("Tụt hạng");
    expect(rankAdvice({ ...base, position: 2 })).toBeNull();
    expect(rankAdvice({ ...base, position: null, hasArticle: false })?.kind).toBe("write");
    expect(rankAdvice({ ...base, position: 12, previous: 5 })!.priority).toBeGreaterThan(rankAdvice({ ...base, position: 7 })!.priority);
  });
  const c = (id: string, kind: Candidate["kind"], score: number, extra: Partial<Candidate> = {}): Candidate => ({ id, keyword: id, kind, intent: "info", score, ...extra });
  it("chọn 3 bài: giữ 1 xu hướng nóng + 1 ý định mua, không dồn một nhóm", () => {
    const picks = pickDaily([
      c("a", "long_tail", 90), c("b", "long_tail", 88), c("c", "long_tail", 86), c("t", "trend", 55, { freshTrend: true }), c("p", "product", 60, { intent: "transactional" }),
    ], 3);
    expect(picks.map((x) => x.id).sort()).toEqual(["a", "p", "t"]);
  });
  it("không đủ ứng viên thì trả ít hơn, không lặp", () => {
    expect(pickDaily([c("a", "short", 50)], 4)).toHaveLength(1);
  });
  it("nhận ra cùng chủ đề", () => {
    expect(sameTopic("đào tạo kinh doanh", "đào tạo kinh doanh online")).toBe(true);
    expect(sameTopic("khóa ceo vận hành", "khóa ceo vận hành giá")).toBe(true);
    expect(sameTopic("đào tạo kinh doanh", "đào tạo kinh doanh hà nội")).toBe(false); // địa lý = trang riêng
    expect(sameTopic("học seo", "quản lý nhân sự")).toBe(false);
  });
});
