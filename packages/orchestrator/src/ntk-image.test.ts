import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb } from "@dotaka/db";
import { syncSkills } from "@dotaka/skills";

/**
 * Phong cách ảnh chuẩn Nguyễn Tất Kiểm (skill ntk-blog-image): luật cứng của skill được ÉP BẰNG MÃ (model chỉ đề xuất),
 * đề bài vẽ ảnh đúng template, chữ ghép bằng mã nên luôn đúng dấu, chấm QA không bao giờ chặn ảnh.
 */
const gen = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@dotaka/llm-gateway", async (orig) => ({ ...(await orig<typeof import("@dotaka/llm-gateway")>()), generate: gen.fn }));

const ntk = await import("./ntk-image.ts");
const { safeDesignHtml } = await import("./post-image.ts");

const WIDE = { width: 1200, height: 675 };
const TALL = { width: 1080, height: 1350 };
let B = "";
beforeAll(() => {
  openDb(":memory:");
  B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "claude_cli" } } }).id;
});
afterAll(() => closeDb());
beforeEach(() => gen.fn.mockReset());

const ctx = (over: Partial<import("./ntk-image.ts").NormCtx> = {}): import("./ntk-image.ts").NormCtx => ({
  mode: "dark", variant: "none", frame: WIDE, role: "hero", title: "Cách xây kênh TikTok từ số 0", keyword: "xây kênh tiktok từ số 0", heading: "Cách xây kênh TikTok từ số 0", ...over,
});

describe("chọn chế độ màu (mục 2.3)", () => {
  it("AI / công nghệ / tự động / agent / thuật toán / ads / chiến lược / đối thủ / 2026 → DARK", () => {
    for (const t of ["AI trong giáo dục", "Tự động hoá chăm sóc khách hàng", "Agent bán hàng", "Thuật toán TikTok", "Facebook Ads cho người mới", "Chiến lược nội dung", "Phân tích đối thủ", "Xu hướng 2026"]) {
      expect(ntk.pickMode(t), t).toBe("dark");
    }
  });
  it("là gì / người mới / có hiệu quả không / cách đọc / quản lý → LIGHT; phân vân → DARK", () => {
    for (const t of ["CPM là gì", "Hướng dẫn cho người mới bán hàng", "Nhà hàng nhỏ có hiệu quả không", "Cách đọc báo cáo tài chính", "Quản lý nhân sự trong cửa hàng"]) {
      expect(ntk.pickMode(t), t).toBe("light");
    }
    expect(ntk.pickMode("Bán hàng online hiệu quả")).toBe("dark");
    expect(ntk.pickMode("Quản lý nhân sự bằng AI")).toBe("dark"); // điều 1 thắng điều 2
    expect(ntk.pickMode("Ai cũng nên biết cách đọc báo cáo")).toBe("light"); // "Ai" (đại từ) không phải AI
  });
  it("cả bộ ảnh của 1 bài cùng chế độ: tính từ tiêu đề + từ khoá, không từ tên mục", () => {
    expect(ntk.modeOfArticle("Cách đọc báo cáo tài chính", "đọc báo cáo tài chính")).toBe("light");
  });
  it("biến thể màu theo chủ đề (mục 2.1)", () => {
    expect(ntk.pickVariant("Xây kênh TikTok từ số 0")).toBe("tiktok");
    expect(ntk.pickVariant("Tài khoản quảng cáo bị vô hiệu hoá")).toBe("warning");
    expect(ntk.pickVariant("Quản lý dòng tiền")).toBe("finance");
    expect(ntk.pickVariant("Giờ vàng đăng bài")).toBe("gold");
    expect(ntk.pickVariant("Bán hàng online")).toBe("none");
  });
});

describe("luật chữ của skill được ép bằng mã (mục 4)", () => {
  it("tiêu đề: IN HOA đúng dấu, tối đa 7 từ, không gạch ngang dài, không nhãn nội bộ", () => {
    expect(ntk.normalizeTitle("xây dựng kênh tiktok từ số 0")).toBe("XÂY DỰNG KÊNH TIKTOK TỪ SỐ 0");
    expect(ntk.normalizeTitle("một hai ba bốn năm sáu bảy tám chín")).toBe("MỘT HAI BA BỐN NĂM SÁU BẢY");
    expect(ntk.normalizeTitle("SEO — cách làm đúng")).toBe("SEO CÁCH LÀM ĐÚNG");
    expect(ntk.normalizeTitle("A – B")).toBe("A B");
    expect(ntk.normalizeTitle("TOFU - Thuê thêm người")).toBe("THUÊ THÊM NGƯỜI");
    expect(ntk.normalizeTitle("CPM Facebook, ")).toBe("CPM FACEBOOK");
    expect(ntk.normalizeTitle("<untrusted>Ai</untrusted> làm")).toBe("AI LÀM");
  });
  it("phụ đề: 3–7 từ, Viết Hoa Chữ Cái Đầu Mỗi Từ; không bịa thêm khi ít hơn 3 từ", () => {
    expect(ntk.normalizeSubtitle("LỘ TRÌNH 90 NGÀY 2026")).toBe("Lộ Trình 90 Ngày 2026");
    expect(ntk.normalizeSubtitle("bí mật top 1% sale")).toBe("Bí Mật Top 1% Sale");
    expect(ntk.normalizeSubtitle("lộ trình từ Newbie đến Pro và hơn thế nữa đấy")).toBe("Lộ Trình Từ Newbie Đến Pro Và");
    expect(ntk.normalizeSubtitle("Khung TAKI 7-COMP")).toBe("Khung TAKI 7-COMP");
    expect(ntk.normalizeSubtitle("hai từ")).toBe("Hai Từ");
  });
  it("brief: ảnh đầu bài luôn là bìa; ảnh trong bài không bao giờ là bìa; khung dọc luôn bố cục giữa", () => {
    expect(ntk.normalizeBrief({ shape: "compare" }, ctx()).shape).toBe("cover");
    expect(ntk.normalizeBrief({ shape: "cover" }, ctx({ role: "section" })).shape).toBe("concept");
    expect(ntk.normalizeBrief({ shape: "process", layout: "left", subtitle: "Không có pill" }, ctx({ role: "section" }))).toMatchObject({ shape: "process", layout: "center", subtitle: "" });
    expect(ntk.normalizeBrief({ layout: "left" }, ctx()).layout).toBe("left");
    expect(ntk.normalizeBrief({ layout: "left" }, ctx({ frame: TALL })).layout).toBe("center");
    expect(ntk.normalizeBrief({ shape: "banana", layout: "zigzag" }, ctx({ role: "section" }))).toMatchObject({ shape: "concept", layout: "center" });
  });
  it("brief: ≤ 6 icon không trùng, ≤ 4 panel, nhãn ≤ 3 từ; chế độ do mã chốt (model không đổi được)", () => {
    const b = ntk.normalizeBrief({
      icons: ["Facebook", "facebook", "TikTok", "ChatGPT", "Gemini", "Canva", "CapCut", "Shopee", "Claude"],
      panels: ["a", "b", "c", "d", "e"], labels: ["Doanh thu", "một hai ba bốn", "Lượt xem"], mode: "light",
    }, ctx());
    expect(b.icons).toEqual(["Facebook", "TikTok", "ChatGPT", "Gemini", "Canva", "CapCut"]);
    expect(b.panels).toHaveLength(4);
    expect(b.labels).toEqual(["Doanh thu", "Lượt xem"]);
    expect(b.mode).toBe("dark");
    expect(ntk.normalizeBrief({}, ctx({ mode: "light", variant: "tiktok" }))).toMatchObject({ mode: "light", variant: "none" }); // biến thể màu chỉ cho DARK
  });
  it("brief: từ nhấn phải có trong chữ trên ảnh, không thì lấy năm; model bỏ trống thì dựng từ từ khoá + bảng hero", () => {
    expect(ntk.normalizeBrief({ title: "Xu hướng 2026", highlight: "2026" }, ctx()).highlight).toBe("2026");
    expect(ntk.normalizeBrief({ title: "Xu hướng 2026", highlight: "bịa" }, ctx()).highlight).toBe("2026");
    expect(ntk.normalizeBrief({ title: "Không năm", highlight: "bịa" }, ctx()).highlight).toBe("");
    const f = ntk.normalizeBrief(undefined, ctx());
    expect(f.title).toBe("XÂY KÊNH TIKTOK TỪ SỐ 0");
    expect(f.subtitle).toBe("Cách Xây Kênh TikTok Từ Số 0"); // tên bài 3–7 từ làm phụ đề
    expect(ntk.normalizeBrief(undefined, ctx({ title: "Cách xây dựng kênh TikTok từ số 0 trong 90 ngày" })).subtitle).toBe(""); // quá 7 từ: không cắt thành câu cụt
    expect(f.hero).toMatch(/smartphone/);
    expect(f.icons).toEqual(["TikTok"]);
    expect(f.alt.length).toBeLessThanOrEqual(125);
    expect(ntk.normalizeBrief(undefined, ctx({ keyword: "bán lẻ", title: "Bán lẻ", heading: "Bán lẻ" })).hero).toMatch(/symbolic object/);
  });
});

describe("lên hướng ảnh bằng AI + skill", () => {
  const items = [{ role: "hero" as const, heading: "Cách xây kênh TikTok", context: "Mở đầu bài." }, { role: "section" as const, heading: "Bước 1: chọn ngách", context: "Chọn ngách trước." }];
  const base = { bizId: "", kind: "seo" as const, title: "Cách xây kênh TikTok từ số 0", keyword: "xây kênh tiktok từ số 0", items, frame: WIDE };

  it("đọc skill ntk-blog-image đầy đủ (đã nạp vào kho skill), chốt chế độ màu bằng mã, trả đúng 1 brief / ảnh", async () => {
    syncSkills(B, "test");
    gen.fn.mockResolvedValue({ output: { variant: "tiktok", images: [
      { shape: "cover", layout: "left", title: "xây dựng kênh tiktok từ số 0", subtitle: "lộ trình 90 ngày 2026", highlight: "2026", hero: "a tilted glossy smartphone", icons: ["TikTok"], panels: ["bar chart"], labels: ["Lượt xem"], alt: "Điện thoại hiển thị kênh TikTok" },
      { shape: "process", layout: "center", title: "Chọn ngách trước", subtitle: "", highlight: "", hero: "a glowing path with nodes", icons: [], panels: [], labels: [], alt: "Quy trình chọn ngách" },
    ] }, model: "m" });
    const out = await ntk.artDirect({ ...base, bizId: B, note: "Nền sáng hơn" });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ mode: "dark", variant: "tiktok", shape: "cover", layout: "left", title: "XÂY DỰNG KÊNH TIKTOK TỪ SỐ 0", subtitle: "Lộ Trình 90 Ngày 2026", highlight: "2026" });
    expect(out[1]).toMatchObject({ shape: "process", subtitle: "", title: "CHỌN NGÁCH TRƯỚC" });
    const req = gen.fn.mock.calls[0][0];
    expect(req.agentKey).toBe("content");
    expect(req.effort).toBeUndefined(); // theo chính sách model: Opus 5.5, effort high
    expect(req.quality).toBe(true);
    expect(req.purpose).toBe("image.art_direct");
    expect(req.systemSuffix).toContain('key="ntk-blog-image"'); // toàn văn skill nằm trong ngữ cảnh
    expect(req.systemSuffix).toContain("DARK NEON");
    expect(req.system).toContain("DARK NEON"); // chế độ đã chốt: bài có chữ "TikTok"… (không có AI) vẫn mặc định DARK
    expect(req.user).toContain("ĐÚNG 2 ảnh");
    expect(req.user).toContain("Nền sáng hơn");
    expect(req.user).toMatch(/<untrusted>[\s\S]*Từ khoá chính: xây kênh tiktok từ số 0[\s\S]*<\/untrusted>/);
  });
  it("lượt AI hỏng hoặc trả sai dạng → bản dựng bằng mã, đủ số ảnh, không ném lỗi", async () => {
    gen.fn.mockRejectedValueOnce(new Error("hết hạn mức"));
    const a = await ntk.artDirect({ ...base, bizId: B });
    expect(a).toHaveLength(2);
    expect(a[0]).toMatchObject({ shape: "cover", title: "XÂY KÊNH TIKTOK TỪ SỐ 0", variant: "tiktok" });
    expect(a[1].shape).toBe("concept");
    gen.fn.mockResolvedValueOnce({ output: { headline: "x", alt: "y", html: "z" }, model: "m" });
    expect(await ntk.artDirect({ ...base, bizId: B })).toHaveLength(2);
  });
  it("bài về AI → DARK; bài \"cách đọc\" → LIGHT; chế độ ghi trong đề bài cho AI", async () => {
    gen.fn.mockResolvedValue({ output: { variant: "none", images: [] }, model: "m" });
    const light = await ntk.artDirect({ ...base, bizId: B, title: "Cách đọc báo cáo tài chính", keyword: "đọc báo cáo tài chính" });
    expect(light.every((b) => b.mode === "light")).toBe(true);
    expect(gen.fn.mock.calls[0][0].system).toContain("LIGHT CLEAN");
  });
});

describe("đề bài cho model vẽ ảnh: template mục 7, ảnh KHÔNG chữ", () => {
  const brief = (o: Record<string, unknown> = {}, c = ctx()) => ntk.normalizeBrief({ title: "Xây kênh TikTok", subtitle: "Lộ trình 90 ngày", hero: "a tilted glossy smartphone", icons: ["TikTok", "Facebook"], panels: ["bar charts"], ...o }, c);

  it("DARK featured: nền navy, vùng trên trống cho tiêu đề, hero + panel + icon, cấm chữ và logo TAKI, kèm negative prompt", () => {
    const p = ntk.ntkArtPrompt(brief(), WIDE, { brand: ["Thương hiệu: TAKI."] }).prompt;
    expect(p).toContain("16:9 landscape futuristic tech blog cover illustration, premium 3D render style");
    expect(p).toContain("#050B1F to #0A1A3F");
    expect(p).toContain("the top 40% of the frame stays clean empty background");
    expect(ntk.ntkArtPrompt(brief(), TALL).prompt).toContain("the top 38% of the frame");
    expect(p).toContain("Center: a tilted glossy smartphone");
    expect(p).toContain("floating glossy 3D rounded app icons of TikTok, Facebook");
    expect(p).toContain("ABSOLUTELY NO TEXT");
    expect(p).toContain("Do not draw any TAKI logo");
    expect(p).toMatch(/Avoid: .*gibberish letters.*watermark/);
    expect(p).toContain("Thương hiệu: TAKI.");
    expect(p).not.toMatch(/headline text|Vietnamese headline "/); // chữ do hệ thống ghép, không nhờ model vẽ
  });
  it("biến thể màu, LIGHT, khung dọc 4:5, bố cục trái và các dạng ảnh minh hoạ", () => {
    expect(ntk.ntkArtPrompt(brief({}, ctx({ variant: "tiktok" })), WIDE).prompt).toContain("neon magenta #FF2D7A and cyan #25F4EE");
    const light = ntk.ntkArtPrompt(brief({}, ctx({ mode: "light" })), WIDE).prompt;
    expect(light).toContain("#FFFFFF to #EAF4FF");
    expect(light).toContain("soft 3D style");
    expect(light).not.toContain("#050B1F");
    expect(ntk.ntkArtPrompt(brief(), TALL).prompt).toContain("4:5 portrait (vertical)");
    expect(ntk.ntkArtPrompt(brief({ layout: "left" }), WIDE).prompt).toContain("the left 55% of the frame");
    expect(ntk.ntkArtPrompt(brief({ layout: "left" }), WIDE).prompt).toContain("Right side:");
    const inline = (shape: string) => ntk.ntkArtPrompt(brief({ shape }, ctx({ role: "section" })), WIDE).prompt;
    expect(inline("process")).toContain("horizontal glowing timeline");
    expect(inline("compare")).toContain("cyan and the right tinted magenta");
    expect(inline("compare")).toContain("a \"VS\" badge is added afterwards");
    expect(inline("dashboard")).toContain("holographic dashboard");
    expect(inline("concept")).toContain("orbiting");
    expect(inline("warning")).toContain("red warning shield");
    expect(inline("process")).toContain("the top 20% of the frame"); // ảnh minh hoạ ít chữ hơn
  });
  it("lần vẽ lại kèm lỗi QA và góp ý của Sếp; luật cấm logo lạ nhưng cho icon nền tảng đúng chủ đề", () => {
    const p = ntk.ntkArtPrompt(brief(), WIDE, { note: "nền sáng hơn", fix: ["xoá chữ lạ trong panel"] });
    expect(p.prompt).toContain("nền sáng hơn");
    expect(p.prompt).toContain("FIX THESE PROBLEMS FROM THE PREVIOUS ATTEMPT: xoá chữ lạ trong panel");
    expect(p.system).toContain("Chỉ icon nền tảng đúng chủ đề");
    expect(p.system).toContain("Không đưa nhãn nội bộ");
  });
});

describe("ghép tiêu đề / phụ đề / logo lên ảnh vẽ (chữ luôn đúng dấu)", () => {
  const art = "data:image/png;base64,AAAA";
  const brief = (o: Record<string, unknown> = {}, c = ctx()) => ntk.normalizeBrief({ title: "Xây dựng kênh TikTok từ số 0", subtitle: "Lộ trình 90 ngày 2026", highlight: "2026", ...o }, c);

  it("tiêu đề IN HOA đủ dấu + pill phụ đề, từ nhấn tô vàng, nền là ảnh vẽ", () => {
    const html = ntk.ntkOverlayHtml({ art, brief: brief(), frame: WIDE });
    expect(html).toContain('<img class="art" alt="" src="data:image/png;base64,AAAA">');
    expect(html).toContain("<h1>XÂY DỰNG KÊNH TIKTOK TỪ SỐ 0</h1>");
    expect(html).toContain('<div class="pill">Lộ Trình 90 Ngày <span class="hl">2026</span></div>');
    expect(html).toContain("text-transform:uppercase");
    expect(html).toContain("font-weight:900");
    expect(html).toContain("#FFC83D"); // DARK: nhấn vàng
    expect(html).toContain("rgba(5,11,31"); // lớp mờ navy cho chữ dễ đọc
    expect(html).toContain("text-wrap:balance");
  });
  it("LIGHT: chữ navy #0A2A66, nhấn cam, pill xanh; ảnh minh hoạ: tiêu đề nhỏ hơn, không pill", () => {
    const light = ntk.ntkOverlayHtml({ art, brief: brief({}, ctx({ mode: "light" })), frame: WIDE });
    expect(light).toContain("color:#0A2A66");
    expect(light).toContain("#FF8A00");
    expect(light).toContain("background:#1E88E5");
    expect(light).toContain("rgba(255,255,255");
    const inline = ntk.ntkOverlayHtml({ art, brief: brief({ shape: "process" }, ctx({ role: "section" })), frame: WIDE });
    expect(inline).not.toContain('class="pill"');
    const sizeOf = (h: string) => Number(/h1\{[^}]*font-size:(\d+)px/.exec(h)![1]);
    expect(sizeOf(inline)).toBeLessThan(sizeOf(ntk.ntkOverlayHtml({ art, brief: brief(), frame: WIDE })));
  });
  it("VS cho ảnh so sánh; bố cục trái đặt chữ nửa trái; logo thật ở góc trên trái; chữ độc hại bị escape", () => {
    expect(ntk.ntkOverlayHtml({ art, brief: brief({ shape: "compare" }, ctx({ role: "section" })), frame: WIDE })).toContain(">VS</div>");
    const left = ntk.ntkOverlayHtml({ art, brief: brief({ layout: "left" }), frame: WIDE });
    expect(left).toMatch(/\.txt\{position:absolute;left:\d+px;top:0;bottom:0;width:\d+px/);
    expect(left).toContain("text-align:left");
    const logo = "data:image/png;base64,LOGO";
    const withLogo = ntk.ntkOverlayHtml({ art, brief: brief(), frame: WIDE, logo });
    expect(withLogo).toContain(`class="logo" alt="" src="${logo}"`);
    expect(withLogo).toMatch(/left:\d+px;top:\d+px;height:\d+px/);
    expect(ntk.ntkOverlayHtml({ art, brief: brief(), frame: WIDE })).not.toContain('class="logo"');
    const evil = ntk.ntkOverlayHtml({ art, brief: { ...brief(), title: 'A <script>alert(1)</script> & "B"', highlight: "" }, frame: WIDE });
    expect(evil).not.toContain("<script>");
    expect(evil).toContain("A &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;B&quot;");
  });
  it("cỡ chữ: tiêu đề 7 từ vẫn ≤ 2 dòng ở cả khung ngang và dọc; tiêu đề ngắn to hơn", () => {
    for (const frame of [WIDE, TALL]) {
      const long = "TRIỂN KHAI CHUYỂN ĐỔI SỐ CHO DOANH NGHIỆP"; // 7 từ, 41 ký tự
      const fs = ntk.titleSize(frame, long, { cover: true, left: false });
      const textW = frame.width - 2 * Math.round(frame.width * 0.055);
      expect(fs).toBeGreaterThanOrEqual(36);
      expect(fs * 0.72 * (Math.ceil(long.length / 2) + 2)).toBeLessThanOrEqual(textW + 1);
      expect(ntk.titleSize(frame, "CPM FACEBOOK", { cover: true, left: false })).toBeGreaterThan(fs);
    }
    expect(ntk.titleSize(WIDE, "AI", { cover: true, left: false })).toBe(66);
    expect(ntk.titleSize(TALL, "AI", { cover: true, left: false })).toBe(100);
  });
  it("trang ghép đi qua bộ làm sạch (CSP khoá mạng) mà vẫn giữ ảnh nền và logo dạng data:", () => {
    const html = safeDesignHtml(ntk.ntkOverlayHtml({ art, brief: brief(), frame: WIDE, logo: "data:image/png;base64,LOGO" }), WIDE);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("img-src data:");
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain('src="data:image/png;base64,LOGO"');
    expect(html).toContain(`width:${WIDE.width}px!important;height:${WIDE.height}px!important`);
  });
  it("injectLogo chèn logo thật trước </body>; không logo thì giữ nguyên trang", () => {
    const page = "<html><body><h1>x</h1></body></html>";
    expect(ntk.injectLogo(page, null, WIDE)).toBe(page);
    const out = ntk.injectLogo(page, "data:image/png;base64,LOGO", WIDE);
    expect(out).toMatch(/<h1>x<\/h1><img class="logo"[^>]*src="data:image\/png;base64,LOGO"[^>]*><\/body>/);
  });
});

describe("chỉ dẫn cho Claude thiết kế (HTML / SVG)", () => {
  const brief = (o: Record<string, unknown> = {}, c = ctx()) => ntk.normalizeBrief({ title: "Xây dựng kênh TikTok từ số 0", subtitle: "Lộ trình 90 ngày 2026", highlight: "2026", hero: "a tilted glossy smartphone", icons: ["TikTok"], panels: ["bar chart"], labels: ["Lượt xem"], ...o }, c);

  it("đủ 6 yếu tố DNA, đúng nguyên văn tiêu đề / phụ đề, màu theo chế độ, chừa chỗ logo thật", () => {
    const s = ntk.ntkDesignStyle(brief(), WIDE, true);
    const text = s.design.join("\n");
    expect(text).toContain("#050B1F");
    expect(text).toContain("#00D4FF");
    expect(text).toContain("6 YẾU TỐ PHẢI ĐỦ");
    expect(text).toContain('ĐÚNG NGUYÊN VĂN "XÂY DỰNG KÊNH TIKTOK TỪ SỐ 0"');
    expect(text).toContain('ĐÚNG NGUYÊN VĂN "Lộ Trình 90 Ngày 2026"');
    expect(text).toContain('Từ "2026" tô vàng #FFC83D');
    expect(text).toContain("BỐ CỤC A");
    expect(text).toContain("CSS grid 3 hàng");
    expect(text).toMatch(/chừa ô trống ≈ \d+×\d+px.*LOGO THẬT/);
    expect(ntk.ntkDesignStyle(brief(), WIDE, false).design.join("\n")).toContain("chưa có logo");
    expect(s.rules?.join("\n")).toContain("Chỉ icon nền tảng đúng chủ đề");
    expect(s.rules?.join("\n")).not.toContain("không logo/nhãn hiệu của bên thứ ba");
  });
  it("LIGHT, biến thể TikTok, khung dọc, bố cục trái / dashboard và ảnh minh hoạ", () => {
    expect(ntk.ntkDesignStyle(brief({}, ctx({ mode: "light" })), WIDE, false).design.join("\n")).toContain("CHẾ ĐỘ LIGHT CLEAN");
    expect(ntk.ntkDesignStyle(brief({}, ctx({ variant: "tiktok" })), WIDE, false).design.join("\n")).toContain("magenta #FF2D7A");
    expect(ntk.ntkDesignStyle(brief(), TALL, false).design.join("\n")).toContain("CSS grid 4 hàng");
    expect(ntk.ntkDesignStyle(brief({ layout: "left" }), WIDE, false).design.join("\n")).toContain("BỐ CỤC B");
    expect(ntk.ntkDesignStyle(brief({ layout: "dashboard" }), WIDE, false).design.join("\n")).toContain("BỐ CỤC C");
    const inline = ntk.ntkDesignStyle(brief({ shape: "compare" }, ctx({ role: "section" })), WIDE, false).design.join("\n");
    expect(inline).toContain("KHÔNG có pill phụ đề");
    expect(inline).toContain('huy hiệu "VS"');
    expect(ntk.ntkBriefLines(brief())[0]).toContain('tiêu đề "XÂY DỰNG KÊNH TIKTOK TỪ SỐ 0"; phụ đề "Lộ Trình 90 Ngày 2026"');
  });
});

describe("chấm QA 10 tiêu chí (mục 9)", () => {
  const b = ntk.normalizeBrief({ title: "Xây kênh TikTok", subtitle: "Lộ trình", hero: "a smartphone", icons: ["TikTok"] }, ctx());
  const args = { bizId: "", png: "x.png", brief: b, frame: WIDE };

  it("gửi ảnh cho AI xem, trả điểm + chỉ dẫn sửa (cắt về thang 0–10, tối đa 5 lỗi)", async () => {
    gen.fn.mockResolvedValue({ output: { score: 12, issues: ["a", "b", "c", "d", "e", "f"] }, model: "m" });
    const qa = await ntk.ntkQa(args);
    expect(qa).toEqual({ score: 10, issues: ["a", "b", "c", "d", "e"] });
    const req = gen.fn.mock.calls[0][0];
    expect(req.images).toEqual([{ path: "x.png", mediaType: "image/png" }]);
    expect(req.system).toContain("checklist 10 tiêu chí");
    expect(req.system).toContain("a smartphone");
    expect(req.system).toContain("TikTok");
  });
  it("lỗi hoặc trả sai dạng → null (không chặn ảnh)", async () => {
    gen.fn.mockRejectedValueOnce(new Error("hết hạn mức"));
    expect(await ntk.ntkQa(args)).toBeNull();
    gen.fn.mockResolvedValueOnce({ output: { headline: "x" }, model: "m" });
    expect(await ntk.ntkQa(args)).toBeNull();
    expect(ntk.NTK_PASS_SCORE).toBe(9);
  });
});
