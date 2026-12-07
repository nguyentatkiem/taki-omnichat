import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { fixInternalLinks, wordpressConnector, wordpressSiteLinks, wordpressTest, wpSiteUrl } from "./wordpress.ts";

/** WordPress REST: đăng bài SEO (ảnh + alt + ảnh đại diện + excerpt + slug), không đăng trùng khi chạy lại, chỉ https. fetch giả. */
type Call = { url: string; method: string; auth: string; body: string; headers: Record<string, string> };
let calls: Call[] = [];
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
function stub(handler: (c: Call) => Response) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const c: Call = { url: String(url), method: String(init?.method ?? "GET"), auth: String(headers.authorization ?? ""), body: init?.body instanceof Uint8Array ? "<bytes>" : String(init?.body ?? ""), headers };
    calls.push(c);
    return handler(c);
  }));
}
const dir = mkdtempSync(join(tmpdir(), "wp-test-"));
const img = join(dir, "phan-mem-ai-1.jpg");
writeFileSync(img, Buffer.from([0xff, 0xd8, 0xff]));
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const creds = { site_url: "https://taki.vn/", username: "admin", app_password: "abcd EFGH 1234 ijkl MNOP 5678" };

describe("WordPress", () => {
  it("chỉ nhận https (trừ localhost), bỏ /wp-admin ở cuối địa chỉ", () => {
    expect(wpSiteUrl("taki.vn/wp-admin/")).toBe("https://taki.vn");
    expect(wpSiteUrl("http://localhost:8080/")).toBe("http://localhost:8080");
    expect(() => wpSiteUrl("http://taki.vn")).toThrow(/https/);
  });

  it("kiểm tra kết nối: cần quyền đăng bài + tải ảnh; tự chuyển sang ?rest_route= khi không có /wp-json", async () => {
    stub((c) => {
      if (c.url.includes("/wp-json/")) return new Response("<html>Not found</html>", { status: 404 });
      if (c.url.includes("users%2Fme")) return json({ id: 1, name: "Admin", capabilities: { publish_posts: true, upload_files: true } });
      return json({ name: "TAKI Academy" });
    });
    const t = await wordpressTest(creds);
    expect(t).toEqual({ siteUrl: "https://taki.vn", siteName: "TAKI Academy", user: "Admin", restMode: "query" });
    expect(calls[0].auth).toBe(`Basic ${Buffer.from("admin:abcdEFGH1234ijklMNOP5678").toString("base64")}`);
    stub(() => json({ id: 2, name: "Khách", capabilities: { read: true } }));
    await expect(wordpressTest(creds)).rejects.toThrow(/không có quyền đăng bài/);
  });

  it("đăng bài SEO: tải ảnh + alt, thay link ảnh trong bài, ảnh đầu = ảnh đại diện, excerpt + slug; lưu id ngay để không đăng trùng", async () => {
    stub((c) => {
      if (c.url.endsWith("/wp/v2/media") && c.method === "POST") return json({ id: 77, source_url: "https://taki.vn/wp-content/uploads/phan-mem-ai-1.jpg" });
      if (/\/wp\/v2\/media\/77$/.test(c.url)) return json({ id: 77 });
      if (c.url.endsWith("/wp/v2/posts") && c.method === "POST") return json({ id: 501, link: "https://taki.vn/phan-mem-ai/" });
      return json({ id: 501, status: "publish", link: "https://taki.vn/phan-mem-ai/" });
    });
    const pending: Record<string, unknown>[] = [];
    const c = wordpressConnector({ ...creds, category_id: "12" });
    const res = await c.publishPost!({
      channelExternalId: "https://taki.vn", text: "x", kind: "seo_article", onPending: (s) => pending.push(s),
      article: { title: "Phần mềm AI", html: '<p>Mở bài</p><figure><img src="images/phan-mem-ai-1.jpg" alt="Phần mềm AI"></figure>', excerpt: "Mô tả ngắn", slug: "phan-mem-ai",
        images: [{ src: "images/phan-mem-ai-1.jpg", path: img, name: "phan-mem-ai-1.jpg", mime: "image/jpeg", alt: "Phần mềm AI" }] },
    }, "pub:1");
    expect(res).toEqual({ externalId: "501", permalink: "https://taki.vn/phan-mem-ai/" });
    const upload = calls.find((x) => x.url.endsWith("/wp-json/wp/v2/media"))!;
    expect(upload.headers["content-disposition"]).toBe('attachment; filename="phan-mem-ai-1.jpg"');
    expect(JSON.parse(calls.find((x) => /media\/77$/.test(x.url))!.body)).toEqual({ alt_text: "Phần mềm AI" });
    const post = JSON.parse(calls.find((x) => x.url.endsWith("/wp/v2/posts"))!.body);
    expect(post).toMatchObject({ title: "Phần mềm AI", excerpt: "Mô tả ngắn", slug: "phan-mem-ai", status: "publish", featured_media: 77, categories: [12] });
    expect(post.content).toContain('src="https://taki.vn/wp-content/uploads/phan-mem-ai-1.jpg"');
    expect(post.content).not.toContain("images/");
    expect(pending.at(-1)).toEqual({ wpPostId: 501 });

    // Chạy lại sau khi bài đã tạo: chỉ đọc lại bài, không tải ảnh / tạo bài lần 2.
    stub(() => json({ id: 501, status: "publish", link: "https://taki.vn/phan-mem-ai/" }));
    const again = await c.publishPost!({ channelExternalId: "https://taki.vn", text: "x", kind: "seo_article", resume: { wpPostId: 501 } }, "pub:1");
    expect(again.externalId).toBe("501");
    expect(calls.every((x) => x.method === "GET")).toBe(true);
  });

  it("bản nháp theo cài đặt → draft + ghi chú cho Sếp", async () => {
    stub((c) => (c.url.endsWith("/wp/v2/posts") ? json({ id: 9, link: "https://taki.vn/?p=9" }) : json({})));
    const r = await wordpressConnector({ ...creds, post_status: "draft" }).publishPost!({ channelExternalId: "x", text: "Tiêu đề\n\nĐoạn 1", kind: "post" }, "k");
    expect(r.note).toMatch(/Bản nháp/);
    expect(r.draft).toBe(true);
    expect(JSON.parse(calls[0].body)).toMatchObject({ title: "Tiêu đề", status: "draft" });
    // Cài đặt "công khai" nhưng website ép "Chờ duyệt" → vẫn là nháp (theo trạng thái THẬT website trả về).
    stub(() => json({ id: 10, status: "pending", link: "https://taki.vn/?p=10" }));
    expect(await wordpressConnector(creds).publishPost!({ channelExternalId: "x", text: "a", kind: "post" }, "k")).toMatchObject({ draft: true, note: expect.stringMatching(/Chờ duyệt/) });
  });

  it("xuất bản bài nháp: đổi ĐÚNG bài đó sang công khai; website vẫn giữ nháp → lỗi, không coi là đã đăng", async () => {
    stub(() => json({ id: 9, status: "publish", link: "https://taki.vn/bai-9/" }));
    expect(await wordpressConnector(creds).publishDraftPost!("9", "k")).toEqual({ externalId: "9", permalink: "https://taki.vn/bai-9/" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", url: "https://taki.vn/wp-json/wp/v2/posts/9" });
    expect(JSON.parse(calls[0].body)).toEqual({ status: "publish" });
    stub(() => json({ id: 9, status: "pending", link: "https://taki.vn/?p=9" }));
    await expect(wordpressConnector(creds).publishDraftPost!("9", "k")).rejects.toMatchObject({ kind: "PolicyRejected" });
  });

  const seoArticle = (html: string) => ({ title: "Phần mềm AI", html, excerpt: "Mô tả cho Google", slug: "phan-mem-ai", keyword: "phần mềm AI", images: [] });

  it("website có Rank Math → meta description + từ khoá chính ghi vào Rank Math (updateMeta), không cần cài thêm", async () => {
    stub((c) => {
      if (c.url.endsWith("/wp/v2/posts") && c.method === "POST") return json({ id: 501, status: "publish", link: "https://taki.vn/phan-mem-ai/" });
      if (c.url.endsWith("/wp-json/")) return json({ name: "TAKI", namespaces: ["wp/v2", "rankmath/v1"] });
      return json({ slug: true });
    });
    await wordpressConnector(creds).publishPost!({ channelExternalId: "x", text: "x", kind: "seo_article", article: seoArticle("<p>Bài</p>") }, "k");
    const rm = calls.find((x) => x.url.endsWith("/rankmath/v1/updateMeta"))!;
    expect(rm.method).toBe("POST");
    expect(JSON.parse(rm.body)).toEqual({ objectType: "post", objectID: 501, meta: { rank_math_description: "Mô tả cho Google", rank_math_focus_keyword: "phần mềm AI" } });
  });

  it("website có Yoast → ghi ô meta của Yoast vào bài; plugin lỗi vẫn coi là đã đăng", async () => {
    stub((c) => {
      if (c.url.endsWith("/wp/v2/posts") && c.method === "POST") return json({ id: 7, status: "publish", link: "https://taki.vn/bai-7/" });
      if (c.url.endsWith("/wp-json/")) return json({ namespaces: ["wp/v2", "yoast/v1"] });
      return json({ id: 7 });
    });
    await wordpressConnector(creds).publishPost!({ channelExternalId: "x", text: "x", kind: "seo_article", article: seoArticle("<p>Bài</p>") }, "k");
    const y = calls.find((x) => x.url.endsWith("/wp/v2/posts/7"))!;
    expect(JSON.parse(y.body)).toEqual({ meta: { _yoast_wpseo_metadesc: "Mô tả cho Google", _yoast_wpseo_focuskw: "phần mềm AI" } });

    stub((c) => {
      if (c.url.endsWith("/wp/v2/posts") && c.method === "POST") return json({ id: 8, status: "publish", link: "https://taki.vn/bai-8/" });
      if (c.url.endsWith("/wp-json/")) return json({ namespaces: ["rankmath/v1"] });
      return json({ code: "rest_cannot_edit", message: "Sorry" }, 403);
    });
    expect(await wordpressConnector(creds).publishPost!({ channelExternalId: "x", text: "x", kind: "seo_article", article: seoArticle("<p>Bài</p>") }, "k"))
      .toEqual({ externalId: "8", permalink: "https://taki.vn/bai-8/" });
  });

  it("liên kết nội bộ: chỉ giữ link tới bài / trang có thật (đổi thành địa chỉ đầy đủ), link đoán bừa bỏ thẻ giữ chữ, link ngoài giữ nguyên", () => {
    const links = [{ url: "https://taki.vn/ai-plus/", title: "AI Plus" }, { url: "https://taki.vn/khoa-hoc/ai-cho-ceo/", title: "AI cho CEO" }];
    const html = '<p>Học <a href="/ai-plus">AI Plus</a>, xem <a href="https://taki.vn/khoa-hoc/ai-cho-ceo">khoá CEO</a>, '
      + '<a href="/ai-business-system">hệ thống</a>, <a href="https://openai.com/">OpenAI</a>, <a href="/">TAKI</a>, <a href="#faq">FAQ</a>.</p>';
    expect(fixInternalLinks(html, "https://taki.vn", links)).toBe(
      '<p>Học <a href="https://taki.vn/ai-plus/">AI Plus</a>, xem <a href="https://taki.vn/khoa-hoc/ai-cho-ceo/">khoá CEO</a>, '
      + 'hệ thống, <a href="https://openai.com/">OpenAI</a>, <a href="https://taki.vn/">TAKI</a>, <a href="#faq">FAQ</a>.</p>',
    );
  });

  it("đăng bài có link: đọc danh sách bài + trang của website rồi gỡ link không có thật; không đọc được danh sách thì giữ nguyên bài", async () => {
    stub((c) => {
      if (c.url.includes("/wp/v2/posts?")) return json([{ link: "https://taki.vn/ai-plus/", title: { rendered: "AI Plus &#8211; 5 buổi" } }]);
      if (c.url.includes("/wp/v2/pages?")) return json([]);
      if (c.url.endsWith("/wp/v2/posts") && c.method === "POST") return json({ id: 9, status: "publish", link: "https://taki.vn/bai-9/" });
      return json({});
    });
    const html = '<p><a href="/ai-plus">AI Plus</a> và <a href="/khong-co">trang đoán</a></p>';
    await wordpressConnector(creds).publishPost!({ channelExternalId: "x", text: "x", kind: "seo_article", article: seoArticle(html) }, "k");
    expect(JSON.parse(calls.find((x) => x.url.endsWith("/wp/v2/posts") && x.method === "POST")!.body).content)
      .toBe('<p><a href="https://taki.vn/ai-plus/">AI Plus</a> và trang đoán</p>');
    expect(await wordpressSiteLinks(creds)).toEqual([{ url: "https://taki.vn/ai-plus/", title: "AI Plus – 5 buổi" }]);

    stub((c) => (c.url.includes("/wp/v2/posts?") ? json({ code: "rest_forbidden" }, 401) : c.method === "POST" && c.url.endsWith("/wp/v2/posts") ? json({ id: 10, status: "publish" }) : json({})));
    await wordpressConnector(creds).publishPost!({ channelExternalId: "x", text: "x", kind: "seo_article", article: seoArticle(html) }, "k");
    expect(JSON.parse(calls.find((x) => x.url.endsWith("/wp/v2/posts") && x.method === "POST")!.body).content).toBe(html);
  });

  it("sai mật khẩu ứng dụng → AuthError", async () => {
    stub(() => json({ code: "incorrect_password", message: "The provided password is an invalid application password." }, 401));
    await expect(wordpressConnector(creds).publishPost!({ channelExternalId: "x", text: "a", kind: "post" }, "k")).rejects.toMatchObject({ kind: "AuthError" });
  });
});
