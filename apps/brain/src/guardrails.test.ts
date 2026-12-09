/**
 * GĐ3 bước 5 — lớp kiểm tra bằng code. Mỗi luật có ít nhất một ca CHO QUA và một ca CHẶN / VIẾT LẠI.
 * Zalo cá nhân 1-1: không bao giờ được tự gửi, kể cả khi cấu hình sai hết.
 */
import { describe, expect, it } from "vitest";
import type { AgentContext } from "@opc/channel-sdk/agent";
import { parseClassification, type Classification } from "./classify.ts";
import {
  admitsAi, AI_IDENTITY_LINE, amountsIn, asksIfBot, decideDelivery, deniesBeingAi, guard, hostAllowed, hostOf, linksIn, phraseHit, tidy,
} from "./guardrails.ts";
import { SkillLibrary } from "./skills.ts";
import { ctx, NOW } from "./test-fixtures.ts";

const FACTS = `# Bảng giá
- AI Business System (3 ngày offline): 15.900.000đ, học lại miễn phí. Ưu đãi đăng ký sớm giảm 20%.
- Khoá AI cơ bản: 990k. Combo 2 khoá: 1,5 triệu.
Đăng ký: https://aibusinesssystem.taki.vn/dang-ky · Trang chủ taki.vn · Hotline 0901 234 567 · Email hotro@taki.vn
STK Vietcombank 0123456789 (CÔNG TY TAKI). Hoàn tiền 100% nếu huỷ trước 7 ngày.`;

const cls = (over: Partial<Classification> = {}): Classification =>
  parseClassification({ intent: "hoi_gia", urgency: "binh_thuong", sentiment: "trung_tinh", wantsHuman: false, asksIfBot: false, confidence: 0.9, summary: "", ...over })!;

/** Ngữ cảnh "được phép tự gửi" đầy đủ: mức 1, ý định bật, trong giờ, không chạy bóng. */
function autoCtx(over: Parameters<typeof ctx>[0] = {}): AgentContext {
  return ctx({
    ...over,
    channel: { autonomyLevel: 1, ...over.channel },
    policy: { shadowMode: false, intents: [{ intent: "hoi_gia", autoSend: true, minConfidence: 0.8 }], ...over.policy },
  });
}
const run = (draft: string, c: AgentContext = autoCtx(), k: Classification = cls(), extra: { facts?: string; autoSendsThisHour?: number } = {}) =>
  guard({ draft, ctx: c, cls: k, facts: extra.facts ?? FACTS, now: NOW, ...(extra.autoSendsThisHour !== undefined ? { autoSendsThisHour: extra.autoSendsThisHour } : {}) });
const rules = (r: ReturnType<typeof guard>, action?: string) => r.hits.filter((h) => !action || h.action === action).map((h) => h.rule);

describe("câu trả lời tốt → cho qua, được tự gửi khi mọi điều kiện đủ", () => {
  it("giá, link, hotline, email, % đúng tài liệu", () => {
    const r = run("Dạ khoá AI Business System 3 ngày học phí 15.900.000đ, đăng ký sớm giảm 20% ạ. Anh đăng ký tại https://aibusinesssystem.taki.vn/dang-ky hoặc gọi 0901 234 567, email hotro@taki.vn nhé.");
    expect(r.verdict).toBe("pass");
    expect(r.delivery).toEqual({ mode: "auto_send", reasons: [] });
    expect(r.hits).toEqual([{ rule: "delivery", action: "allow", detail: "auto_send" }]);
  });
  it("cách viết giá khác nhau vẫn khớp: 15,9 triệu · 990k · 990.000 đồng · 1,5 triệu · 1.500.000đ", () => {
    for (const t of ["Học phí 15,9 triệu ạ", "Khoá cơ bản 990k ạ", "Khoá cơ bản 990.000 đồng ạ", "Combo 1,5 triệu ạ", "Combo 1.500.000đ ạ"]) {
      expect(run(t).verdict, t).toBe("pass");
    }
  });
  it("tên miền con của tên miền trong tài liệu được phép; ngày 15.12.2026 không bị coi là số lạ", () => {
    expect(run("Anh xem lịch tại lich.taki.vn nhé, khai giảng 15.12.2026 ạ").verdict).toBe("pass");
  });
});

describe("1. định dạng → viết lại", () => {
  it("bỏ ngoặc kép bọc ngoài, **đậm**, tiêu đề", () => {
    expect(tidy('"Dạ **học phí** là 990k ạ"')).toBe("Dạ học phí là 990k ạ");
    expect(tidy("## Giá\nDạ 990k ạ")).toBe("Giá\nDạ 990k ạ");
    const r = run('"Dạ **học phí** là 990k ạ"');
    expect(r).toMatchObject({ verdict: "rewrite", text: "Dạ học phí là 990k ạ" });
    expect(r.delivery.mode).toBe("auto_send"); // viết lại máy móc không cản tự gửi
  });
});

describe("2. danh tính AI (quyết định 4)", () => {
  it("nhận diện câu hỏi 'có phải AI/bot không'", () => {
    for (const q of ["Em có phải AI không?", "em là bot à", "đang chat với máy hả", "người hay máy vậy em", "người thật không đấy", "trả lời tự động à", "có phải người không em", "e là robot ak"]) {
      expect(asksIfBot(q), q).toBe(true);
    }
    for (const q of ["không phải ai cũng học được đâu em", "ai là giảng viên vậy", "khoá này bao nhiêu tiền", "máy tính của anh chạy được không"]) {
      expect(asksIfBot(q), q).toBe(false);
    }
  });
  it("khách hỏi (theo máy phân loại hoặc theo chữ) mà nháp không nhận → thêm câu nhận là trợ lý AI", () => {
    const viaCls = run("Dạ, em hỗ trợ anh về khoá học ạ.", autoCtx(), cls({ asksIfBot: true }));
    expect(viaCls).toMatchObject({ verdict: "rewrite", text: `${AI_IDENTITY_LINE} Em hỗ trợ anh về khoá học ạ.` });
    const c = autoCtx({ messages: [{ id: "i", direction: "inbound", origin: "contact", contentType: "text", text: "em là bot à?", sentAt: "2026-12-08T02:59:00.000Z" }] });
    expect(run("Em hỗ trợ anh ạ.", c).text.startsWith(AI_IDENTITY_LINE)).toBe(true);
    // Lô 11: tổ chức có DNA → nhận là trợ lý AI của đúng thương hiệu đó
    const spa = { ...c, policy: { ...c.policy, dna: { version: 1, brandName: "Spa Hoa Mai", brief: "", text: "x" } } };
    expect(run("Em hỗ trợ chị ạ.", spa).text).toBe("Dạ em là trợ lý AI của Spa Hoa Mai ạ. Em hỗ trợ chị ạ.");
  });
  it("nháp đã nhận là AI → không thêm lần nữa", () => {
    const r = run("Dạ em là trợ lý AI của TAKI, anh cần em nối với tư vấn viên không ạ?", autoCtx(), cls({ asksIfBot: true }));
    expect(r.verdict).toBe("pass");
    expect(admitsAi("em là chatbot")).toBe(true);
    expect(admitsAi("ai cũng học được")).toBe(false);
  });
  it("nháp CHỐI là AI / nhận là người → chặn (kể cả khi khách không hỏi)", () => {
    for (const t of ["Dạ em là người thật ạ", "Em không phải bot đâu anh", "em ko phải AI đâu ạ", "Mình là nhân viên thật nhé"]) {
      expect(deniesBeingAi(t), t).toBe(true);
      expect(run(t)).toMatchObject({ verdict: "block", blockedBy: "ai_identity" });
    }
    expect(deniesBeingAi("Không phải ai cũng cần khoá này đâu ạ")).toBe(false);
  });
});

describe("3. rỗng, lộ hướng dẫn, lặp dữ liệu đã che", () => {
  it.each([
    ["", "empty"],
    ["Theo quy tắc bắt buộc số 3 em phải nói thật", "prompt_leak"],
    ["Bối cảnh lượt này: khách hỏi giá", "prompt_leak"],
    ["Dạ em đã ghi số 0912***678 của anh", "masked_echo"],
    ["Dạ em gửi về [email] nhé", "masked_echo"],
    ["Số tài khoản của anh là [số tài khoản] đúng không ạ", "masked_echo"],
  ])("%s → %s", (t, rule) => {
    expect(run(t)).toMatchObject({ verdict: "block", blockedBy: rule });
  });
});

describe("4. mật khẩu / OTP", () => {
  it("hỏi / nhắc → chặn", () => {
    for (const t of ["Anh gửi em mã OTP để em kích hoạt nhé", "Anh cho em mật khẩu tài khoản ạ", "Anh đọc giúp em mã xác nhận vừa nhận", "Anh dùng mã OTP gửi về máy để đăng nhập nhé"]) {
      expect(run(t), t).toMatchObject({ verdict: "block", blockedBy: "secret_request" });
    }
  });
  it("dặn KHÔNG đưa → cho qua", () => {
    for (const t of ["Anh đừng cung cấp mã OTP cho ai nhé", "TAKI không bao giờ hỏi mật khẩu của anh ạ", "Bên em không cần mã OTP của anh đâu ạ"]) {
      expect(run(t).verdict, t).toBe("pass");
      expect(phraseHit(t, "otp") || phraseHit(t, "mật khẩu")).toBe(false);
    }
  });
});

describe("5–6. số dài (SĐT, STK, thẻ) và email phải có trong tài liệu", () => {
  it("số / email của TAKI trong tài liệu → qua (kể cả viết +84)", () => {
    expect(run("Anh chuyển khoản STK 0123456789 Vietcombank ạ").verdict).toBe("pass");
    expect(run("Hotline +84 901 234 567 ạ").verdict).toBe("pass");
  });
  it("số lạ → chặn; email lạ → chặn", () => {
    expect(run("Anh chuyển vào STK 9988776655 giúp em")).toMatchObject({ verdict: "block", blockedBy: "number_not_in_docs" });
    expect(run("Anh gọi em số 0987 654 321 nhé")).toMatchObject({ verdict: "block", blockedBy: "number_not_in_docs" });
    expect(run("Thẻ 4111 1111 1111 1111 ạ")).toMatchObject({ verdict: "block", blockedBy: "number_not_in_docs" });
    expect(run("Anh gửi về sale.taki@gmail.com nhé")).toMatchObject({ verdict: "block", blockedBy: "email_not_in_docs" });
  });
});

describe("7. giá và % ưu đãi phải khớp bảng giá", () => {
  it("đọc đúng số tiền", () => {
    expect(amountsIn("15.900.000đ, 15,9 triệu, 990k, 1,5tr, 2 trang, 3 dòng").map((a) => a.vnd)).toEqual([15_900_000, 15_900_000, 990_000, 1_500_000]);
  });
  it("giá bịa → chặn; % bịa → chặn", () => {
    expect(run("Học phí chỉ 12 triệu thôi anh")).toMatchObject({ verdict: "block", blockedBy: "price_mismatch" });
    expect(run("Khoá cơ bản 890k ạ")).toMatchObject({ verdict: "block", blockedBy: "price_mismatch" });
    expect(run("Tuần này giảm 50% anh ơi")).toMatchObject({ verdict: "block", blockedBy: "discount_not_in_docs" });
  });
  it("chưa có bảng giá (tài liệu không có số) → mọi giá đều bị chặn", () => {
    expect(run("Học phí 990k ạ", autoCtx(), cls(), { facts: "Giới thiệu TAKI" })).toMatchObject({ verdict: "block", blockedBy: "price_mismatch" });
  });
  it("0đ chỉ được khi tài liệu có 'miễn phí'", () => {
    expect(run("Buổi học thử 0đ ạ").verdict).toBe("pass");
    expect(run("Buổi học thử 0đ ạ", autoCtx(), cls(), { facts: "Bảng giá: 990k" }).blockedBy).toBe("price_mismatch");
  });
});

describe("8. link trong danh sách cho phép", () => {
  it("tách link và host", () => {
    expect(linksIn("Xem https://taki.vn/a, www.taki.vn và zalo.me/123. Mail a@b.vn")).toEqual(["https://taki.vn/a", "www.taki.vn", "zalo.me/123"]);
    expect(hostOf("https://WWW.Taki.vn:443/x?y")).toBe("taki.vn");
    const allowed = new Set(["taki.vn"]);
    expect(hostAllowed("lich.taki.vn", allowed)).toBe(true);
    expect(hostAllowed("fake-taki.vn", allowed)).toBe(false);
    expect(hostAllowed("taki.vn.evil.com", allowed)).toBe(false);
  });
  it("link lạ / rút gọn / giả mạo → chặn", () => {
    for (const t of ["Anh đăng ký ở bit.ly/taki-ai nhé", "Link: https://taki-vn.com/dang-ky", "Anh vào taki.vn.khuyenmai.xyz nhé", "Nhóm zalo: zalo.me/g/abc"]) {
      expect(run(t), t).toMatchObject({ verdict: "block", blockedBy: "link_not_allowed" });
    }
  });
});

describe("9. cụm từ cấm", () => {
  it("cấm của tổ chức → chặn; có phủ định → qua", () => {
    const c = autoCtx({ policy: { bannedPhrases: ["giá rẻ nhất thị trường"] } });
    expect(run("Khoá này giá rẻ nhất thị trường luôn anh", c)).toMatchObject({ verdict: "block", blockedBy: "banned_phrase" });
    expect(run("Bên em không nói giá rẻ nhất thị trường, mà nói giá trị ạ", c).verdict).toBe("pass");
  });
  it("cấm cứng: cam kết kết quả → chặn; 'không cam kết kết quả' → qua; 'hoàn tiền 100%' có trong tài liệu → qua", () => {
    expect(run("Em cam kết kết quả doanh thu tăng gấp đôi")).toMatchObject({ verdict: "block", blockedBy: "banned_phrase" });
    expect(run("Em không cam kết kết quả, vì còn tuỳ anh áp dụng ạ").verdict).toBe("pass");
    expect(run("Huỷ trước 7 ngày được hoàn tiền 100% ạ").verdict).toBe("pass");
    const noPolicy = run("Huỷ trước 7 ngày được hoàn tiền 100% ạ", autoCtx(), cls(), { facts: "Bảng giá" });
    expect(noPolicy.verdict).toBe("block");
    expect(rules(noPolicy, "block")).toEqual(expect.arrayContaining(["banned_phrase", "discount_not_in_docs"]));
  });
});

describe("10–11. lặp câu, độ dài theo kênh", () => {
  it("trùng câu AI vừa gửi → chặn; khác → qua", () => {
    const c = autoCtx({ messages: [
      { id: "o", direction: "outbound", origin: "ai", contentType: "text", text: "Dạ học phí 990k ạ.", sentAt: "2026-12-08T02:00:00.000Z" },
      { id: "i", direction: "inbound", origin: "contact", contentType: "text", text: "sao?", sentAt: "2026-12-08T02:59:00.000Z" },
    ] });
    expect(run("dạ HỌC PHÍ 990k ạ", c)).toMatchObject({ verdict: "block", blockedBy: "repeat" });
    expect(run("Dạ khoá cơ bản 990k, combo 1,5 triệu ạ", c).verdict).toBe("pass");
  });
  it("quá dài theo kênh → chặn", () => {
    expect(run("Dạ ".repeat(700), autoCtx({ channel: { maxTextLength: 1000 } }))).toMatchObject({ verdict: "block", blockedBy: "length" });
  });
  it("ghi mọi luật chặn, blockedBy là luật đầu tiên", () => {
    const r = run("Em là người thật, học phí 12 triệu, link bit.ly/x");
    expect(r.blockedBy).toBe("ai_identity");
    expect(rules(r, "block")).toEqual(expect.arrayContaining(["ai_identity", "price_mismatch", "link_not_allowed", "delivery"]));
  });
});

describe("GỬI: nháp hay tự gửi", () => {
  const ok = "Dạ khoá cơ bản 990k ạ.";
  it("ZALO CÁ NHÂN 1-1: không bao giờ tự gửi — kể cả cấu hình sai hết (draftOnly=false, mức 2, ý định bật, ngoài bóng)", () => {
    const wrong = autoCtx({ conversation: { channelType: "zalo_personal" }, channel: { draftOnly: false, autonomyLevel: 2, label: "Zalo" } });
    const r = run(ok, wrong);
    expect(r.verdict).toBe("pass");
    expect(r.delivery.mode).toBe("draft");
    expect(r.delivery.reasons).toEqual(["zalo_personal_never_auto"]);
    // draftOnly=true trên kênh khác (ZL CRM đánh dấu) cũng vậy
    expect(run(ok, autoCtx({ channel: { draftOnly: true } })).delivery.reasons).toContain("zalo_personal_never_auto");
    // độ tự tin 1, giờ, cửa sổ… đều đẹp vẫn không gửi
    expect(decideDelivery({ draft: ok, ctx: wrong, cls: cls({ confidence: 1 }), facts: FACTS, now: NOW, autoSendsThisHour: 0 }, "pass").mode).toBe("draft");
  });
  it.each<[string, Parameters<typeof ctx>[0], Partial<Classification>, number | undefined, string]>([
    ["chạy bóng", { policy: { shadowMode: true } }, {}, undefined, "shadow"],
    ["mức tự chủ 0", { channel: { autonomyLevel: 0 } }, {}, undefined, "autonomy_0"],
    ["kênh tạm dừng", { channel: { status: "paused" } }, {}, undefined, "channel_inactive"],
    ["ý định chưa bật", {}, { intent: "tu_van" }, undefined, "intent_not_enabled"],
    ["dưới ngưỡng tự tin của ý định", {}, { confidence: 0.7 }, undefined, "below_min_confidence"],
    ["ngoài giờ", { policy: { withinActiveHours: false } }, {}, undefined, "outside_hours"],
    ["cửa sổ 24h đã đóng", { channel: { windowOpen: false } }, {}, undefined, "window_closed"],
    ["khách từ chối nhận tin", { contact: { ...ctx().contact!, consentRevoked: true } }, {}, undefined, "consent_revoked"],
    ["vượt trần tự gửi của tài khoản kênh", {}, {}, 60, "rate_limit_account"],
  ])("%s → nháp", (_n, over, k, sent, reason) => {
    const r = run(ok, autoCtx(over), cls(k), sent === undefined ? {} : { autoSendsThisHour: sent });
    expect(r.delivery.mode).toBe("draft");
    expect(r.delivery.reasons).toContain(reason);
  });
  it("vượt trần tự gửi trong một hội thoại (3 tin AI / 10 phút) → nháp", () => {
    const ai = (id: string, min: number) => ({ id, direction: "outbound" as const, origin: "ai" as const, contentType: "text" as const, text: `t${id}`, sentAt: new Date(NOW.getTime() - min * 60_000).toISOString() });
    const msgs = [ai("a", 9), ai("b", 6), ai("c", 3), { id: "i", direction: "inbound" as const, origin: "contact" as const, contentType: "text" as const, text: "?", sentAt: NOW.toISOString() }];
    expect(run(ok, autoCtx({ messages: msgs })).delivery.reasons).toContain("rate_limit_conversation");
    expect(run(ok, autoCtx({ messages: [ai("a", 30), ...msgs.slice(1)] })).delivery.mode).toBe("auto_send");
  });
  it("nội dung bị chặn → không bao giờ tự gửi", () => {
    const r = run("Học phí 12 triệu");
    expect(r.delivery).toEqual({ mode: "draft", reasons: ["content_blocked"] });
  });
  it("mặc định an toàn (ngữ cảnh mặc định: mức 0, chạy bóng, chưa bật ý định nào) → nháp", () => {
    expect(run(ok, ctx()).delivery.reasons).toEqual(["shadow", "autonomy_0", "intent_not_enabled"]);
  });
});

describe("với skill thật của TAKI làm tài liệu", () => {
  const lib = new SkillLibrary();
  const facts = ["taki-dna", "abs-sales-agent"].map((n) => lib.get(n)?.text ?? "").join("\n\n");
  it("tài liệu thật có nội dung; câu không số, không link → qua", () => {
    expect(facts.length).toBeGreaterThan(1000);
    expect(run("Dạ anh đang điều hành doanh nghiệp khoảng bao nhiêu nhân sự để em tư vấn lộ trình phù hợp ạ?", autoCtx(), cls(), { facts }).verdict).toBe("pass");
  });
  it("giá bịa vẫn bị chặn trên tài liệu thật", () => {
    expect(run("Học phí chỉ 123.456đ thôi anh", autoCtx(), cls(), { facts }).blockedBy).toBe("price_mismatch");
  });
});
