import { beforeEach, describe, expect, it } from "vitest";
import { fetchAiNews, parseNewsRss, resetNewsCache } from "./ai-news.ts";

const item = (title: string, date: string, source = "") => `<item><title><![CDATA[${title}]]></title><link>https://news.example/${encodeURIComponent(title)}</link><pubDate>${date}</pubDate>${source ? `<source url="https://x">${source}</source>` : ""}</item>`;
const RSS = `<?xml version="1.0"?><rss><channel>${[
  item("Anthropic mở rộng hợp tác với doanh nghiệp châu Á - Báo B", "Thu, 05 Nov 2026 10:00:00 GMT"),
  item("OpenAI ra mắt mô hình mới &amp; công cụ cho doanh nghiệp - Báo A", "Fri, 06 Nov 2026 01:30:00 GMT"),
  item("OpenAI ra mắt mô hình mới &amp; công cụ cho doanh nghiệp - Báo D", "Fri, 06 Nov 2026 02:00:00 GMT"), // trùng tiêu đề (bản mới hơn của cùng tin được giữ)
  item("Tin ngắn", "Fri, 06 Nov 2026 03:00:00 GMT", "Báo E"), // quá ngắn
  item("Một tin dài đủ chữ nhưng thiếu tên báo ở cuối", "Fri, 06 Nov 2026 03:00:00 GMT"), // không có nguồn
].join("")}</channel></rss>`;

describe("tin AI cho bài blog dạng tin tức", () => {
  beforeEach(resetNewsCache);

  it("đọc RSS: mới nhất trước, tách tên báo, giải mã ký tự, bỏ trùng / quá ngắn / thiếu nguồn, ngày theo giờ Việt Nam", () => {
    const items = parseNewsRss(RSS);
    expect(items.map((i) => [i.title, i.source, i.date])).toEqual([
      ["OpenAI ra mắt mô hình mới & công cụ cho doanh nghiệp", "Báo D", "6/11/2026"],
      ["Anthropic mở rộng hợp tác với doanh nghiệp châu Á", "Báo B", "5/11/2026"],
    ]);
  });

  it("lỗi mạng hoặc nguồn trả lỗi → mảng rỗng (bài chuyển sang dạng kiến thức), không ném lỗi; có cache thì giữ tin cũ", async () => {
    const bad = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
    expect(await fetchAiNews({ fetchImpl: bad, force: true })).toEqual([]);
    const http500 = (async () => new Response("x", { status: 500 })) as unknown as typeof fetch;
    expect(await fetchAiNews({ fetchImpl: http500, force: true })).toEqual([]);
    const ok = (async () => new Response(RSS)) as unknown as typeof fetch;
    expect(await fetchAiNews({ fetchImpl: ok, force: true, now: 1_000 })).toHaveLength(2);
    expect(await fetchAiNews({ fetchImpl: bad, now: 1_000 + 3600_000 })).toHaveLength(2); // trong hạn cache: không gọi mạng
    expect(await fetchAiNews({ fetchImpl: bad, force: true, now: 1_000 + 4 * 3600_000 })).toHaveLength(2); // hết hạn mà mạng lỗi: dùng tin đã có
  });
});
