import { afterEach, describe, expect, it, vi } from "vitest";
import { DEV_MODE_HINT, createBoost, createCampaignStructure, creativeBody, explainCreateError, type BoostSpec } from "./create.ts";
import { ConnectorError } from "../errors.ts";
import { metaObjectiveIsWebsite, metaPostMedia } from "../live.ts";
import { buildTargeting, templateTargeting } from "./targeting.ts";
import { websiteCallToAction } from "./objectives.ts";

/**
 * (1) Creative: bài video / bài chữ không mang link ra web, nhưng CONTENT đã có trang đích. object_story_id + call_to_action KHÔNG đủ: Facebook giữ loại nút
 *     nhưng bỏ link → quảng cáo không có nút, không có URL. Mục tiêu đi website phải dựng creative mới (object_story_spec) từ nội dung bài, có nút + link.
 * (2) Vị trí: không đặt publisher_platforms = Advantage+ chạy cả Instagram, Threads, WhatsApp… → mặc định CHỈ Facebook.
 */
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const LANDING = "https://nguyentatkiem.com.vn/aiplus/";
const PAGE = "873080672549581";
afterEach(() => vi.unstubAllGlobals());

describe("websiteCallToAction", () => {
  it("nút theo sự kiện: đăng ký → SIGN_UP, mua → SHOP_NOW, còn lại → LEARN_MORE", () => {
    expect(websiteCallToAction("sales", "COMPLETE_REGISTRATION", LANDING)).toEqual({ type: "SIGN_UP", value: { link: LANDING } });
    expect(websiteCallToAction("sales", "PURCHASE", LANDING)?.type).toBe("SHOP_NOW");
    expect(websiteCallToAction("sales", "CONTENT_VIEW", LANDING)?.type).toBe("LEARN_MORE");
    expect(websiteCallToAction("traffic", null, LANDING)?.type).toBe("LEARN_MORE");
  });
  it("không có link, hoặc mục tiêu không đi website → không có nút", () => {
    expect(websiteCallToAction("sales", "PURCHASE", null)).toBeNull();
    expect(websiteCallToAction("messages", null, LANDING)).toBeNull();
    expect(websiteCallToAction("engagement", null, LANDING)).toBeNull();
  });
});

describe("creativeBody", () => {
  const base = { name: "c", pageId: PAGE, postId: `${PAGE}_1`, objective: "sales" as const, conversionEvent: "COMPLETE_REGISTRATION", landingUrl: LANDING };
  const spec = (b: Record<string, string>) => JSON.parse(b.object_story_spec);

  it("bài VIDEO có trang đích: video_data kèm nút SIGN_UP, link và link hiển thị (tên miền)", () => {
    const b = creativeBody({ ...base, media: { message: "Nội dung bài", image: "https://cdn/thumb.jpg", videoId: "555" } });
    expect(b.object_story_id).toBeUndefined();
    expect(spec(b)).toEqual({
      page_id: PAGE,
      video_data: { video_id: "555", image_url: "https://cdn/thumb.jpg", message: "Nội dung bài", call_to_action: { type: "SIGN_UP", value: { link: LANDING, link_caption: "nguyentatkiem.com.vn" } } },
    });
  });
  it("bài ảnh / chữ có trang đích: link_data có link, tên miền hiển thị, ảnh và nút", () => {
    const b = creativeBody({ ...base, media: { message: "Chữ bài", image: "https://cdn/p.jpg" } });
    expect(spec(b).link_data).toEqual({ link: LANDING, message: "Chữ bài", caption: "nguyentatkiem.com.vn", picture: "https://cdn/p.jpg", call_to_action: { type: "SIGN_UP", value: { link: LANDING } } });
  });
  it("video không có hình đại diện → link_data (video_data bắt buộc có hình), vẫn có nút + link", () => {
    const s = spec(creativeBody({ ...base, media: { message: "m", videoId: "555", image: null } }));
    expect(s.video_data).toBeUndefined();
    expect(s.link_data.call_to_action.value.link).toBe(LANDING);
  });
  it("không đọc được nội dung bài → vẫn có nút + link (không hình, chữ rỗng)", () => {
    expect(spec(creativeBody({ ...base })).link_data).toMatchObject({ link: LANDING, message: "", call_to_action: { type: "SIGN_UP" } });
  });
  it("Chuyển đổi nhưng bài chưa có trang đích → dùng lại đúng bài như cũ, không nút", () => {
    const b = creativeBody({ ...base, landingUrl: null });
    expect(b).toEqual({ name: "c", object_story_id: `${PAGE}_1` });
  });
  it("bài ĐÃ mang sẵn link + nút (bài dạng link): dùng lại đúng bài, KHÔNG tạo bài mới → không cần ứng dụng Meta ở chế độ Trực tiếp", () => {
    const b = creativeBody({ ...base, media: { message: "m", image: "https://cdn/t.jpg", videoId: "7", ownLink: "https://nguyentatkiem.com.vn/aiplus/" } });
    expect(b).toEqual({ name: "c", object_story_id: `${PAGE}_1` });
  });
  it("Tin nhắn: dùng lại đúng bài + nút MESSAGE_PAGE, link không làm đổi", () => {
    const b = creativeBody({ ...base, objective: "messages" });
    expect(b.object_story_id).toBe(`${PAGE}_1`);
    expect(b.object_story_spec).toBeUndefined();
    expect(JSON.parse(b.call_to_action).type).toBe("MESSAGE_PAGE");
  });
  it("Tương tác: dùng lại đúng bài, không nút", () => {
    const b = creativeBody({ ...base, objective: "engagement" });
    expect(b).toEqual({ name: "c", object_story_id: `${PAGE}_1` });
  });
});

describe("gửi lên Facebook", () => {
  const boost: BoostSpec = {
    adAccountId: "act_9", pageId: PAGE, postId: `${PAGE}_1`, campaignName: "AiSuperPower", dailyBudget: 300_000, minorFactor: 1,
    targeting: templateTargeting({}), objective: "sales", pixelId: "1348691343043324", conversionEvent: "COMPLETE_REGISTRATION",
  };
  it("quảng cáo 1 bài: creative là object_story_spec có nút + link; nhóm chạy CHỈ Facebook", async () => {
    const bodies: Record<string, URLSearchParams> = {};
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { bodies[String(url).split("/").pop()!] = init.body as URLSearchParams; return reply({ id: String(++n) }); }));
    await createBoost("t", { ...boost, landingUrl: LANDING, media: { message: "m", image: "https://cdn/t.jpg", videoId: "7" } });
    expect(bodies.adcreatives.has("object_story_id")).toBe(false);
    expect(JSON.parse(bodies.adcreatives.get("object_story_spec")!).video_data.call_to_action.value.link).toBe(LANDING);
    expect(JSON.parse(bodies.adsets.get("targeting")!).publisher_platforms).toEqual(["facebook"]);
  });
  it("chiến dịch nhiều bài: mỗi bài một creative theo trang đích riêng; bài chưa có trang đích dùng lại bài; mọi nhóm CHỈ Facebook", async () => {
    const creatives: URLSearchParams[] = [];
    const adsets: URLSearchParams[] = [];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/adcreatives")) creatives.push(init.body as URLSearchParams);
      if (String(url).endsWith("/adsets")) adsets.push(init.body as URLSearchParams);
      return reply({ id: String(++n) });
    }));
    await createCampaignStructure("t", {
      adAccountId: "act_9", pageId: PAGE, campaignName: "AiSuperPower", minorFactor: 1, objective: "sales", pixelId: "1348691343043324", conversionEvent: "COMPLETE_REGISTRATION",
      postIds: [`${PAGE}_1`, `${PAGE}_2`, `${PAGE}_3`], landingUrls: [LANDING, "https://aisuperpower.taki.vn", null],
      media: [{ message: "a", image: "https://cdn/a.jpg", videoId: "11" }, { message: "b", image: "https://cdn/b.jpg" }, null],
      adsets: [{ dailyBudget: 300_000, targeting: templateTargeting({}) }, { dailyBudget: 300_000, targeting: templateTargeting({}) }],
    });
    expect(creatives).toHaveLength(3);
    expect(JSON.parse(creatives[0].get("object_story_spec")!).video_data.call_to_action.value.link).toBe(LANDING);
    expect(JSON.parse(creatives[1].get("object_story_spec")!).link_data.link).toBe("https://aisuperpower.taki.vn");
    expect(creatives[2].get("object_story_id")).toBe(`${PAGE}_3`);
    expect(adsets).toHaveLength(2);
    for (const a of adsets) expect(JSON.parse(a.get("targeting")!).publisher_platforms).toEqual(["facebook"]);
  });
});

describe("vị trí hiển thị: chỉ Facebook", () => {
  const base = { countries: ["VN"], locations: [], ageMin: 28, ageMax: 55, genders: [], interests: [], advantageAudience: true };
  it("Advantage+ (tự động) từng chạy cả Instagram / Threads / WhatsApp → nay CHỈ Facebook, không chọn vị trí riêng (mọi vị trí trên Facebook)", () => {
    const t: any = buildTargeting({ ...base, placements: { automatic: true } });
    expect(t.publisher_platforms).toEqual(["facebook"]);
    expect(t.facebook_positions).toBeUndefined();
    expect(t.instagram_positions).toBeUndefined();
    expect(JSON.stringify(t)).not.toMatch(/instagram|threads|whatsapp|audience_network|messenger/);
  });
  it("mẫu không khai gì (mặc định) cũng chỉ Facebook", () => {
    expect((buildTargeting(templateTargeting({})) as any).publisher_platforms).toEqual(["facebook"]);
    expect((buildTargeting(templateTargeting({ placements: "auto" })) as any).publisher_platforms).toEqual(["facebook"]);
  });
  it("chọn tay nhưng không chọn nền tảng nào → vẫn chỉ Facebook", () => {
    expect((buildTargeting({ ...base, placements: { automatic: false, publisherPlatforms: [] } }) as any).publisher_platforms).toEqual(["facebook"]);
  });
  it("mẫu CHỦ ĐỘNG chọn nền tảng khác thì theo lựa chọn đó", () => {
    const t: any = buildTargeting({ ...base, placements: { automatic: false, publisherPlatforms: ["facebook", "instagram"], facebookPositions: ["feed"], instagramPositions: ["stream"] } });
    expect(t.publisher_platforms).toEqual(["facebook", "instagram"]);
    expect(t.facebook_positions).toEqual(["feed"]);
  });
});

describe("đọc nội dung bài bằng token Trang", () => {
  const stub = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => reply(body, status)));
  it("bài video: lấy mã video + hình đại diện + chữ", async () => {
    stub({ message: "Chữ", full_picture: "https://cdn/v.jpg", status_type: "added_video", attachments: { data: [{ media_type: "video", type: "video_inline", target: { id: "999" } }] } });
    expect(await metaPostMedia(PAGE, "tok", "123")).toEqual({ message: "Chữ", image: "https://cdn/v.jpg", videoId: "999", ownLink: null });
  });
  it("bài ảnh: có hình, không có mã video", async () => {
    stub({ message: "Ảnh", full_picture: "https://cdn/p.jpg", status_type: "added_photos", attachments: { data: [{ media_type: "photo", type: "photo", target: { id: "42" } }] } });
    expect(await metaPostMedia(PAGE, "tok", "123")).toEqual({ message: "Ảnh", image: "https://cdn/p.jpg", videoId: null, ownLink: null });
  });
  it("bài chữ thuần: không hình, không video", async () => {
    stub({ message: "Chỉ chữ" });
    expect(await metaPostMedia(PAGE, "tok", "123")).toEqual({ message: "Chỉ chữ", image: null, videoId: null, ownLink: null });
  });
  it("bài dạng link (đã mang link ra web): trả ownLink để dùng lại bài", async () => {
    stub({ message: "Đăng ký tại đây", full_picture: "https://cdn/l.jpg", status_type: "shared_story", attachments: { data: [{ media_type: "link", type: "share", unshimmed_url: "https://nguyentatkiem.com.vn/aiplus/" }] } });
    expect((await metaPostMedia(PAGE, "tok", "123")).ownLink).toBe("https://nguyentatkiem.com.vn/aiplus/");
  });
  it("link đính kèm là Facebook / Instagram thì không tính là link ra web", async () => {
    stub({ message: "m", attachments: { data: [{ media_type: "video", type: "video_inline", target: { id: "9" }, unshimmed_url: "https://www.facebook.com/reel/9/" }] } });
    expect((await metaPostMedia(PAGE, "tok", "123")).ownLink).toBeNull();
  });
  it("lỗi Facebook → ném lỗi để bên gọi rơi về chữ đã lưu", async () => {
    stub({ error: { message: "(#10) denied", code: 10 } }, 403);
    await expect(metaPostMedia(PAGE, "tok", "123")).rejects.toThrow();
  });
});

describe("metaObjectiveIsWebsite", () => {
  it("Chuyển đổi / Truy cập đi website; Tin nhắn / Tương tác thì không", () => {
    expect(metaObjectiveIsWebsite("sales")).toBe(true);
    expect(metaObjectiveIsWebsite("traffic")).toBe(true);
    expect(metaObjectiveIsWebsite("messages")).toBe(false);
    expect(metaObjectiveIsWebsite("engagement")).toBe(false);
    expect(metaObjectiveIsWebsite(undefined)).toBe(false);
  });
});

describe("ứng dụng Meta ở chế độ Phát triển (100/1885183)", () => {
  const devMode = () => reply({ error: { message: "Ad creative post was created by an app that is in development mode.", code: 100, error_subcode: 1885183, error_user_msg: "Bài viết phải công khai để tạo quảng cáo này." } }, 400);
  const boost: BoostSpec = {
    adAccountId: "act_9", pageId: PAGE, postId: `${PAGE}_1`, campaignName: "AiSuperPower", dailyBudget: 300_000, minorFactor: 1,
    targeting: templateTargeting({}), objective: "sales", pixelId: "1348691343043324", conversionEvent: "COMPLETE_REGISTRATION", landingUrl: LANDING, media: { message: "m", image: "https://cdn/t.jpg", videoId: "7" },
  };
  const stubCreativeDenied = () => { let n = 0; vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith("/adcreatives") ? devMode() : reply({ id: String(++n) })))); };

  it("quảng cáo 1 bài: báo đúng việc cần làm (bật chế độ Trực tiếp), nêu bước tạo nội dung, kèm những gì đã tạo để dọn", async () => {
    stubCreativeDenied();
    const err: any = await createBoost("t", boost).catch((e) => e);
    expect(err.message).toContain("CHẾ ĐỘ PHÁT TRIỂN");
    expect(err.message).toContain("Trực tiếp (Live)");
    expect(err.message).toContain("Tạo lại");
    expect(err.message).toContain("bước tạo nội dung");
    expect(err.step).toBe("creative");
    expect(err.created).toMatchObject({ campaignId: "1", adsetId: "2" }); // để hệ thống dọn chiến dịch / nhóm đã tạo
  });
  it("chiến dịch nhiều bài: cũng báo đúng việc cần làm và giữ danh sách cần dọn", async () => {
    stubCreativeDenied();
    const err: any = await createCampaignStructure("t", {
      adAccountId: "act_9", pageId: PAGE, campaignName: "AiSuperPower", minorFactor: 1, objective: "sales", pixelId: "1348691343043324", conversionEvent: "COMPLETE_REGISTRATION",
      postIds: [`${PAGE}_1`], landingUrls: [LANDING], media: [{ message: "m", image: "https://cdn/a.jpg", videoId: "7" }], adsets: [{ dailyBudget: 300_000, targeting: templateTargeting({}) }],
    }).catch((e) => e);
    expect(err.message).toContain("CHẾ ĐỘ PHÁT TRIỂN");
    expect(err.step).toBe("creative");
    expect(err.created.campaignId).toBe("1");
  });
  it("chỉ thay thông báo ở bước tạo nội dung; lỗi khác giữ nguyên", () => {
    const dev = new ConnectorError("InvalidRequest", "Meta: x [mã 100/1885183]");
    expect(explainCreateError(dev, "creative").message).toBe(DEV_MODE_HINT);
    expect(explainCreateError(dev, "adset").message).toBe(dev.message);
    const other = new ConnectorError("InvalidRequest", "Meta: (#100) Invalid parameter");
    expect(explainCreateError(other, "creative")).toBe(other);
    expect(explainCreateError(new ConnectorError("InvalidRequest", "Bài viết chứa nội dung quảng cáo do một quảng cáo ở chế độ phát triển tạo"), "creative").message).toBe(DEV_MODE_HINT);
  });
});
