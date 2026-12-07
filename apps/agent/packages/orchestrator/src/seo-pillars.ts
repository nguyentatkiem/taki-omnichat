/**
 * Content pillar của từng website (chạy bằng code, 0 token).
 *
 * Pillar = chuyên mục lớn mà website muốn phủ. Dùng ở 3 chỗ:
 *  1. Lập kế hoạch ngày: chia bài theo tỉ trọng từng pillar (không dồn hết vào một chủ đề).
 *  2. Lời dặn viết: bài thuộc pillar nào, dạng bài gì (kiến thức / tin tức / hướng dẫn) — tin tức bật chế độ kiểm nguồn chặt.
 *  3. Đăng WordPress: bài vào đúng chuyên mục của pillar thay cho một chuyên mục cố định.
 *
 * taki.vn và nguyentatkiem.com dùng bộ pillar biên tập sẵn (theo chuyên mục WordPress thật, đọc 18/11/2026).
 * Website khác (đa ngành): tự đọc chuyên mục công khai qua WordPress REST (/wp-json/wp/v2/categories) rồi dựng pillar.
 */
import { fold } from "./seo-intel-core.ts";

export type PillarType = "knowledge" | "news" | "guide";
export type Pillar = {
  key: string; label: string; type: PillarType;
  /** ID chuyên mục WordPress (đăng bài vào đây). */
  wpCategoryId?: number;
  /** Cụm (đã bỏ dấu) để nhận bài thuộc pillar. Rỗng = pillar dự phòng. */
  keywords: string[];
  /** Tỉ trọng mong muốn trong kế hoạch ngày (0-1). */
  share: number;
  /** Ghi chú cho người viết (góc, đối tượng). */
  note?: string;
};

const NEWS_WORDS = ["tin tuc", "ra mat", "cong bo", "vua ra", "su kien", "ipo", "thuong vu", "sap nhap", "mua lai", "tu chuc", "bo nhiem", "phat hanh", "cap nhat moi", "ban cap nhat"];

/** Bộ pillar biên tập sẵn theo chuyên mục WordPress thật của 2 website TAKI. */
export const SITE_PILLARS: Record<string, Pillar[]> = {
  "taki.vn": [
    { key: "tiktok-marketing", label: "TikTok Marketing", type: "knowledge", wpCategoryId: 11, share: 0.1, keywords: ["tiktok"], note: "Xây kênh, nội dung, quảng cáo và bán hàng trên TikTok cho doanh nghiệp." },
    { key: "facebook-marketing", label: "Facebook Marketing", type: "knowledge", wpCategoryId: 10, share: 0.1, keywords: ["facebook", "fanpage", "messenger", "meta ads", "quang cao fb"], note: "Fanpage, quảng cáo Facebook, chốt đơn qua Messenger." },
    { key: "tin-tuc-su-kien", label: "Tin tức - Sự kiện", type: "news", wpCategoryId: 1, share: 0.15, keywords: NEWS_WORDS, note: "Tin AI và công nghệ đáng chú ý, kèm điều doanh nghiệp nên làm." },
    { key: "ung-dung-ai", label: "Ứng dụng AI - Trí tuệ nhân tạo", type: "knowledge", wpCategoryId: 16, share: 0.35,
      keywords: ["ai", "tri tue nhan tao", "chatgpt", "claude", "gemini", "copilot", "prompt", "agent", "chatbot", "tu dong hoa", "machine learning", "deepseek", "grok"], note: "Ứng dụng AI vào công việc thật của doanh nghiệp: việc nào, công cụ nào, đo thế nào." },
    { key: "kien-thuc-kinh-doanh", label: "Kinh nghiệm và Kiến thức kinh doanh", type: "knowledge", wpCategoryId: 23, share: 0.25,
      keywords: ["kinh doanh", "doanh nghiep", "ceo", "chu shop", "quan tri", "ban hang", "sales", "nhan su", "tuyen dung", "van hanh", "dong tien", "ke toan", "khach hang", "marketing", "chien luoc", "thuong hieu", "loi nhuan"],
      note: "Quản trị, bán hàng, marketing, vận hành cho chủ doanh nghiệp nhỏ và vừa." },
    { key: "kinh-nghiem-kien-thuc", label: "Kinh nghiệm - Kiến thức", type: "knowledge", wpCategoryId: 4, share: 0.05, keywords: [], note: "Kiến thức chung, dùng khi bài không rơi vào chuyên mục nào khác." },
  ],
  "nguyentatkiem.com": [
    { key: "tao-video-ai", label: "Tạo Video AI", type: "knowledge", wpCategoryId: 722, share: 0.35,
      keywords: ["video", "veo", "flow", "kling", "sora", "runway", "reels", "avatar", "lip sync", "clip", "capcut", "heygen", "hailuo"], note: "Làm video bằng AI cho bán hàng và xây kênh: công cụ, quy trình, câu lệnh." },
    { key: "tin-tuc", label: "Tin tức", type: "news", wpCategoryId: 1, share: 0.25, keywords: NEWS_WORDS, note: "Tin AI có nguồn kèm góc nhìn Mentor Nguyễn Tất Kiểm: chuyện gì xảy ra, doanh nghiệp nên làm gì." },
    { key: "huong-dan", label: "Hướng dẫn", type: "guide", wpCategoryId: 721, share: 0.1, keywords: ["huong dan", "cach dung", "cach su dung", "tung buoc", "cai dat", "setup", "dang ky tai khoan"], note: "Hướng dẫn từng bước dùng công cụ AI, có ảnh và kết quả từng bước." },
    { key: "ai-kinh-doanh", label: "AI Kinh Doanh", type: "knowledge", wpCategoryId: 723, share: 0.3,
      keywords: ["kinh doanh", "doanh nghiep", "ceo", "ban hang", "marketing", "van hanh", "chu shop", "sme", "ai", "chatgpt", "claude", "agent", "tu dong hoa"], note: "AI cho CEO và chủ doanh nghiệp: chiến lược, vận hành, bán hàng." },
  ],
};

export const hostOfUrl = (u: string | null | undefined) => String(u ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
const toks = (s: string) => ` ${fold(s).replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim()} `;
const hits = (text: string, kws: string[]) => kws.filter((k) => text.includes(` ${k} `)).length;

/**
 * Xếp một chủ đề / từ khoá / tiêu đề vào pillar. Thứ tự: tin tức (khi là xu hướng hoặc có chữ tin tức) → pillar khớp nhiều cụm nhất
 * (pillar đứng trước thắng khi hoà — bộ biên tập sẵn đặt pillar hẹp như TikTok/Facebook/Video trước) → pillar dự phòng.
 */
export function classifyPillar(text: string, pillars: Pillar[], opts: { trend?: boolean } = {}): Pillar {
  const t = toks(text);
  const news = pillars.find((p) => p.type === "news");
  if (news && (opts.trend || hits(t, news.keywords) > 0)) return news;
  let best: Pillar | null = null, score = 0;
  for (const p of pillars) {
    if (p.type === "news") continue;
    const s = hits(t, p.keywords);
    if (s > score) { best = p; score = s; }
  }
  return best ?? pillars.find((p) => !p.keywords.length) ?? pillars.find((p) => p.type !== "news") ?? pillars[0];
}

/** Chia n bài theo tỉ trọng pillar (ít nhất 1 cho pillar có tỉ trọng ≥ 0.15 khi n đủ lớn). */
export function pillarQuota(pillars: Pillar[], n: number): Map<string, number> {
  const q = new Map<string, number>();
  for (const p of pillars) q.set(p.key, Math.max(p.share >= 0.15 && n >= pillars.length ? 1 : 0, Math.round(p.share * n)));
  return q;
}

// ---------------- Website đa ngành: dựng pillar từ chuyên mục WordPress ----------------
export type WpCategory = { id: number; name: string; slug: string; count: number; parent: number };
const SKIP_CAT = /^(uncategorized|chua phan loai|khong phan loai|hoat dong|tuyen dung|gioi thieu|lien he|chinh sach)/;
const STOP = new Set(["va", "cua", "cho", "cac", "nhung", "voi", "tai", "trong", "ve", "kinh", "nghiem", "kien", "thuc", "tong", "hop", "blog", "chia", "se"]);
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#8211;|&ndash;/g, "-").replace(/&#038;/g, "&");
/** Chuyên mục có bài, bỏ chuyên mục chung (chưa phân loại, liên hệ…); chuyên mục cha có con thì dùng các con. Tỉ trọng theo số bài. */
export function pillarsFromCategories(cats: WpCategory[]): Pillar[] {
  const live = cats.filter((c) => c.count > 0 && !SKIP_CAT.test(fold(decode(c.name))));
  const parents = new Set(live.filter((c) => c.parent).map((c) => c.parent));
  const use = live.filter((c) => !parents.has(c.id)).sort((a, b) => b.count - a.count).slice(0, 8);
  const total = use.reduce((a, c) => a + c.count, 0) || 1;
  return use.map((c) => {
    const name = decode(c.name), f = fold(name).replace(/[^a-z0-9 ]+/g, " ");
    const isNews = /tin tuc|su kien|news|ban tin/.test(f);
    const kws = [...new Set(f.split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w)))];
    return { key: c.slug, label: name, type: isNews ? "news" : /huong dan|cach/.test(f) ? "guide" : "knowledge", wpCategoryId: c.id, share: Math.round((c.count / total) * 100) / 100, keywords: isNews ? NEWS_WORDS : kws } as Pillar;
  });
}

/** Lời dặn viết theo pillar + dạng bài. Tin tức: luật nguồn chặt (chế độ tin tức của cổng chấm). */
export function pillarBrief(p: Pillar, host: string): string {
  const base = `CHUYÊN MỤC (content pillar) của ${host}: "${p.label}"${p.note ? ` — ${p.note}` : ""}.`;
  if (p.type === "news") return `${base} DẠNG BÀI TIN TỨC: câu đầu nêu chuyện gì vừa xảy ra, ai công bố, ngày nào, kèm liên kết nguồn gốc; mọi dữ kiện, con số, trích dẫn phải có liên kết nguồn (ít nhất 2 nguồn độc lập, ưu tiên nguồn chính thức); tách rõ phần "Dữ kiện" và phần "Nhận định" (nhận định ghi rõ là góc nhìn của tác giả); tin chưa xác nhận phải ghi "chưa được xác nhận"; không suy đoán số liệu, diễn biến, kết quả; kết bằng việc doanh nghiệp nên làm.`;
  if (p.type === "guide") return `${base} DẠNG BÀI HƯỚNG DẪN: các bước đánh số, mỗi bước nêu kết quả cần thấy; ghi phiên bản / thời điểm của công cụ ("tính đến tháng/năm"); tính năng chỉ lấy từ tài liệu chính thức.`;
  return `${base} DẠNG BÀI KIẾN THỨC: trả lời thẳng ý định tìm kiếm, có ít nhất 1 tài sản riêng (bảng chọn, checklist, quy trình có đầu ra, khung đo).`;
}
