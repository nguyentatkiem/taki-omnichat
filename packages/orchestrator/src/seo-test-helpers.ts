import type { Article } from "./seo-auto-core.ts";

/** Dữ liệu mẫu dùng chung cho test SEO Agent (không phải code chạy thật). */
export const KW = "tự động hóa vận hành doanh nghiệp";
/** Bài mẫu qua hết luật cứng (≥ 800 chữ, 6 H2, FAQ, meta/tiêu đề đúng độ dài, từ khoá đúng chỗ). */
export function goodArticle(tag = "v0", over: Partial<Article> = {}): Article {
  const para = (n: number) => Array.from({ length: n }, (_, i) => `ý${tag}${i % 9}`).join(" ");
  const sec = (t: string, withKw = false) => `## ${t}\n\n${withKw ? `${KW} ` : ""}${para(130)}\n\n`;
  const body = `${KW} là chủ đề ${para(130)}\n\n${sec("Vì sao cần", true)}${sec("Cách làm")}${sec("Công cụ", true)}${sec("Sai lầm")}${sec("Đo lường")}${sec("Mở rộng")}## Câu hỏi thường gặp\n\n### Làm sao bắt đầu?\n\n${para(40)}\n\n### Mất bao lâu?\n\n${para(40)}\n`;
  return {
    keyword: KW, title: `Tự động hóa vận hành doanh nghiệp: 5 bước cho chủ shop`,
    metaDescription: `Hướng dẫn ${KW} cho chủ doanh nghiệp nhỏ: các bước thực hiện, công cụ cần dùng và sai lầm thường gặp để tiết kiệm thời gian.`,
    bodyMarkdown: body, internalLinks: ["/ai-plus", "/khoa-hoc"], ...over,
  };
}
