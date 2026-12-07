import { afterEach, describe, expect, it, vi } from "vitest";
import { ConnectorError } from "../errors.ts";
import { adsetResultActions, countConversions, CONVERSION_ACTIONS, mapObjective } from "./conversions.ts";
import { createBoost, createCampaignStructure, type BoostSpec } from "./create.ts";
import { deprecatedInterests, graphPost } from "./graph.ts";
import { missingRequirement, promotedObject } from "./objectives.ts";
import { assessPosts, externalLinkOf } from "./posts.ts";
import { buildTargeting, templateTargeting } from "./targeting.ts";

describe("buildTargeting (ads-os)", () => {
  const base = { countries: ["VN"], locations: [], ageMin: 28, ageMax: 55, genders: [], interests: [], placements: { automatic: true }, advantageAudience: true };
  it("Advantage+ on: age_max 65, age_min ≤ 25, real range as age_range, individual_setting (fix 1870189)", () => {
    const t = buildTargeting(base);
    expect(t).toMatchObject({ age_min: 25, age_max: 65, age_range: [28, 55], targeting_automation: { advantage_audience: 1, individual_setting: { age: 1, gender: 1 } } });
  });
  it("Advantage+ off sends hard ages and advantage_audience 0", () => {
    expect(buildTargeting({ ...base, advantageAudience: false })).toMatchObject({ age_min: 28, age_max: 55, targeting_automation: { advantage_audience: 0 } });
  });
  it("cities replace countries; no empty arrays are ever sent", () => {
    const t: any = buildTargeting({ ...base, locations: [{ type: "city", key: "2347", name: "Hà Nội" }], genders: [] });
    expect(t.geo_locations).toEqual({ cities: [{ key: "2347" }] });
    expect(t.genders).toBeUndefined();
    expect(t.publisher_platforms).toEqual(["facebook"]); // mặc định CHỈ Facebook (không để Advantage+ chạy Instagram / Threads / WhatsApp / Messenger)
  });
  it("manual placements fill messenger / audience network positions", () => {
    const t: any = buildTargeting({ ...base, placements: { automatic: false, publisherPlatforms: ["facebook", "messenger", "audience_network"], facebookPositions: ["feed"] } });
    expect(t.messenger_positions).toEqual(["messenger_home"]);
    expect(t.audience_network_positions).toEqual(["classic"]);
  });
  it("maps existing templates: string interests are notes only, both genders = all", () => {
    const s = templateTargeting({ audience: { locations: ["vn"], ageMin: 28, ageMax: 55, genders: [1, 2], interests: ["CEO", { id: "600", name: "Startup" }] } });
    expect(s).toMatchObject({ countries: ["VN"], genders: [], interests: [{ id: "600", name: "Startup" }], advantageAudience: true });
  });
});

describe("objectives (ads-os)", () => {
  it("engagement never sends promoted_object; messages sends page; sales needs pixel + event", () => {
    expect(promotedObject("engagement", { pageId: "p" })).toBeNull();
    expect(promotedObject("messages", { pageId: "p" })).toEqual({ page_id: "p" });
    expect(missingRequirement("sales", {})).toMatch(/pixel/);
    expect(missingRequirement("sales", { pixelId: "1", conversionEvent: "LEAD" })).toMatch(/không dùng được/);
    expect(missingRequirement("sales", { pixelId: "1", conversionEvent: "PURCHASE" })).toBeNull();
  });
});

describe("conversions (ads-os)", () => {
  it("takes the first action type by priority, never sums, never falls back to clicks", () => {
    const actions = [{ action_type: "omni_purchase", value: "3" }, { action_type: "purchase", value: "3" }, { action_type: "link_click", value: "90" }];
    expect(countConversions(actions, CONVERSION_ACTIONS.sales)).toEqual({ count: 3, actionType: "purchase" });
    expect(countConversions([{ action_type: "link_click", value: "90" }], CONVERSION_ACTIONS.sales)).toEqual({ count: 0, actionType: null });
    expect(mapObjective("OUTCOME_ENGAGEMENT")).toBe("engagement");
    expect(mapObjective("MESSAGES")).toBe("messages");
  });
  it("counts the adset's optimization event like Ads Manager, not the campaign objective (sales → registration)", () => {
    // Real case 2026-11-14: OUTCOME_SALES campaign, adsets optimize COMPLETE_REGISTRATION, pixel also fired Purchase ×25.
    const actions = [{ action_type: "purchase", value: "25" }, { action_type: "omni_purchase", value: "25" }, { action_type: "link_click", value: "168" }];
    const reg = adsetResultActions({ optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: { custom_event_type: "COMPLETE_REGISTRATION" } });
    expect(countConversions(actions, reg!).count).toBe(0);
    expect(countConversions([...actions, { action_type: "offsite_conversion.fb_pixel_complete_registration", value: "4" }], reg!).count).toBe(4);
    expect(adsetResultActions({ promoted_object: { custom_conversion_id: "123" } })).toEqual(["offsite_conversion.custom.123"]);
    expect(adsetResultActions({ optimization_goal: "CONVERSATIONS" })).toEqual(CONVERSION_ACTIONS.messages);
    expect(adsetResultActions({ optimization_goal: "REACH" })).toBeNull();
  });
  it("custom conversion: promoted_object is ONLY { custom_conversion_id } (Meta rejects pixel_id with it), no event needed", () => {
    expect(promotedObject("sales", { pageId: "p", pixelId: "px", conversionEvent: "COMPLETE_REGISTRATION", customConversionId: "1988715315198995" })).toEqual({ custom_conversion_id: "1988715315198995" });
    expect(missingRequirement("sales", { pixelId: null, conversionEvent: null, customConversionId: "1988715315198995" })).toBeNull();
    expect(promotedObject("sales", { pageId: "p", pixelId: "px", conversionEvent: "PURCHASE" })).toEqual({ pixel_id: "px", custom_event_type: "PURCHASE" });
  });
});

describe("post fitness (ads-os)", () => {
  const post = (id: string, r: number, c: number, s: number, url: string | null = null) => ({ id, message: "x", createdTime: "2026-10-01", permalink: null, image: null, statusType: null, mediaType: "photo", attachmentUrl: url, reactions: r, comments: c, shares: s });
  it("sales is blocked without an external link; comments signal messaging intent", () => {
    const { posts, note } = assessPosts([post("a", 2, 5, 0), post("b", 1, 0, 0, "https://taki.vn/khoa-hoc"), post("c", 0, 0, 0)]);
    expect(posts[0].fitness.byObjective.sales.verdict).toBe("blocked");
    expect(posts[0].fitness.byObjective.messages.verdict).toBe("good");
    expect(posts[1].fitness.byObjective.sales.verdict).toBe("good");
    expect(posts[2].fitness.byObjective.engagement.verdict).toBe("warn");
    expect(note).toMatch(/rất thấp/);
    expect(externalLinkOf("https://www.facebook.com/reel/1")).toBeNull();
  });
});

describe("Graph transport + boost chain (mocked fetch)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it("treats HTTP 200 + error block as a failure and explains 31/3858385 (System User)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: { message: "Please authenticate", code: 31, error_subcode: 3858385 } })));
    const err = await graphPost("t", "act_1/campaigns", { name: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(ConnectorError);
    expect(err.kind).toBe("PolicyRejected");
    expect(err.message).toMatch(/System User/);
  });

  it("a write that gets no answer is 'outcome unknown' (never auto-resent); a refused connection is 'not sent' (safe to retry)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }));
    const timedOut = await graphPost("t", "PAGE/messages", { message: "x" }).catch((e) => e);
    expect(timedOut).toBeInstanceOf(ConnectorError);
    expect(timedOut.kind).toBe("InvalidRequest"); // kind unchanged: the queue still does not auto-retry writes
    expect(timedOut.outcomeUnknown).toBe(true);
    expect(timedOut.requestNotSent).toBeUndefined();
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }));
    const refused = await graphPost("t", "PAGE/messages", { message: "x" }).catch((e) => e);
    expect(refused.requestNotSent).toBe(true);
    expect(refused.outcomeUnknown).toBeUndefined();
    // A real answer (HTTP error) is neither
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: { message: "(#10) Permission", code: 10 } }, 403)));
    const denied = await graphPost("t", "PAGE/messages", { message: "x" }).catch((e) => e);
    expect(denied.outcomeUnknown).toBeUndefined();
    expect(denied.requestNotSent).toBeUndefined();
  });

  it("sends the token in the Authorization header, never in the URL", async () => {
    const f = vi.fn(async () => reply({ id: "1" }));
    vi.stubGlobal("fetch", f);
    await graphPost("SECRET", "act_1/campaigns", { name: "x" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toMatch(/SECRET/);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer SECRET");
  });

  const spec: BoostSpec = {
    adAccountId: "act_9", pageId: "100", postId: "100_200", campaignName: "Test", dailyBudget: 200_000, minorFactor: 1,
    targeting: templateTargeting({}), objective: "messages",
  };
  it("creates campaign → adset → creative → ad, all PAUSED, with MESSAGE_PAGE for Tin nhắn", async () => {
    const bodies: Record<string, URLSearchParams> = {};
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      bodies[String(url).split("/").pop()!] = init.body as URLSearchParams;
      return reply({ id: String(++n) });
    }));
    const c = await createBoost("t", spec);
    expect(c).toEqual({ campaignId: "1", adsetId: "2", creativeId: "3", adId: "4" });
    expect(bodies.campaigns.get("status")).toBe("PAUSED");
    expect(bodies.adsets.get("destination_type")).toBe("MESSENGER");
    expect(JSON.parse(bodies.adsets.get("promoted_object")!)).toEqual({ page_id: "100" });
    expect(bodies.adsets.get("daily_budget")).toBe("200000");
    expect(JSON.parse(bodies.adcreatives.get("call_to_action")!).type).toBe("MESSAGE_PAGE");
    expect(bodies.ads.get("status")).toBe("PAUSED");
  });

  it("engagement leaves promoted_object out; a failing step reports what was created for cleanup", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/adsets")) expect((init.body as URLSearchParams).has("promoted_object")).toBe(false);
      if (String(url).endsWith("/adcreatives")) return reply({ error: { message: "bad", code: 100 } }, 400);
      return reply({ id: String(++n) });
    }));
    const err: any = await createBoost("t", { ...spec, objective: "engagement" }).catch((e) => e);
    expect(err.step).toBe("creative");
    expect(err.created).toEqual({ campaignId: "1", adsetId: "2" });
  });

  it("1:3:3 structure: 1 campaign, 3 creatives (one per post, shared), 3 adsets each with 3 ads — all PAUSED", async () => {
    const calls: { edge: string; body: URLSearchParams }[] = [];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ edge: String(url).split("/").pop()!, body: init.body as URLSearchParams });
      return reply({ id: String(++n) });
    }));
    const audience = templateTargeting({});
    const c = await createCampaignStructure("t", {
      adAccountId: "act_9", pageId: "100", campaignName: "Test", minorFactor: 1, objective: "messages",
      postIds: ["100_1", "100_2", "100_3"], adsets: [0, 1, 2].map(() => ({ dailyBudget: 300_000, targeting: audience })),
    });
    const count = (edge: string) => calls.filter((x) => x.edge === edge).length;
    expect([count("campaigns"), count("adcreatives"), count("adsets"), count("ads")]).toEqual([1, 3, 3, 9]);
    expect(c.creativeIds).toHaveLength(3);
    expect(c.adsets.map((a) => a.ads.length)).toEqual([3, 3, 3]);
    // every adset reuses the same 3 creatives, in post order
    expect(c.adsets.every((a) => a.ads.map((ad) => ad.creativeId).join() === c.creativeIds.join())).toBe(true);
    expect(calls.filter((x) => x.edge === "adsets").every((x) => x.body.get("daily_budget") === "300000" && x.body.get("status") === "PAUSED")).toBe(true);
    expect(calls.filter((x) => x.edge === "ads").every((x) => x.body.get("status") === "PAUSED")).toBe(true);
  });

  it("structure: a failing adset reports the campaign + every creative so all of it is cleaned up", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).endsWith("/adsets")) return reply({ error: { message: "bad", code: 100 } }, 400);
      return reply({ id: String(++n) });
    }));
    const err: any = await createCampaignStructure("t", {
      adAccountId: "act_9", pageId: "100", campaignName: "Test", minorFactor: 1, objective: "messages",
      postIds: ["100_1", "100_2"], adsets: [{ dailyBudget: 100_000, targeting: templateTargeting({}) }],
    }).catch((e) => e);
    expect(err.step).toBe("adset");
    expect(err.created).toEqual({ campaignId: "1", creativeIds: ["2", "3"] });
  });

  // Đúng lỗi Meta trả khi sở thích đã bị gộp (ảnh chụp 03-11): JSON gợi ý thay thế nằm trong lời nhắn.
  const merged = (alt = true) => ({ error: {
    message: "Invalid parameter", code: 100, error_subcode: 1870247, error_user_title: "Một số lựa chọn nhắm mục tiêu chi tiết đã kết hợp lại",
    error_user_msg: `Hãy cập nhật thông số nhắm mục tiêu để gỡ hoặc thay bằng lựa chọn khác. Lựa chọn thay thế phù hợp: [{"deprecated_interest_id":"6003268381336","deprecated_interest_name":"Music recording sales certification"${alt ? ',"alternative_interest_id":"6892292894574","alternative_interest_name":"Music industry services"' : ""}}]`,
  } });
  it("1870247: đọc được sở thích bị gộp + gợi ý thay thế, lời báo dễ đọc thay vì JSON thô", async () => {
    expect(deprecatedInterests(merged().error)).toEqual([{ from: { id: "6003268381336", name: "Music recording sales certification" }, to: { id: "6892292894574", name: "Music industry services" } }]);
    expect(deprecatedInterests(merged(false).error)[0].to).toBeNull();
    expect(deprecatedInterests({ code: 100, error_subcode: 1870189, message: "x" })).toEqual([]);
    vi.stubGlobal("fetch", vi.fn(async () => reply(merged(), 400)));
    const err = await graphPost("t", "act_1/adsets", {}).catch((e) => e);
    expect(err.message).toContain('"Music recording sales certification" → "Music industry services"');
    expect(err.message).not.toContain("deprecated_interest_id");
  });

  it("1870247 khi tạo nhóm: tự thay sở thích Meta gợi ý rồi tạo lại; nhóm sau gửi luôn sở thích mới", async () => {
    const adsets: any[] = [];
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/adsets")) {
        const t = JSON.parse((init.body as URLSearchParams).get("targeting")!);
        adsets.push(t.flexible_spec[0].interests.map((i: any) => i.id));
        if (t.flexible_spec[0].interests.some((i: any) => i.id === "6003268381336")) return reply(merged(), 400);
      }
      return reply({ id: String(++n) });
    }));
    const targeting = templateTargeting({ audience: { interests: [{ id: "6003268381336", name: "Music recording sales certification" }, { id: "600", name: "Startup" }] } });
    const c = await createCampaignStructure("t", {
      adAccountId: "act_9", pageId: "100", campaignName: "Test", minorFactor: 1, objective: "messages",
      postIds: ["100_1"], adsets: [0, 1].map(() => ({ dailyBudget: 100_000, targeting })),
    });
    expect(adsets).toEqual([["6003268381336", "600"], ["6892292894574", "600"], ["6892292894574", "600"]]);
    expect(c.adsets).toHaveLength(2);
    expect(c.interestSwaps).toEqual([{ from: { id: "6003268381336", name: "Music recording sales certification" }, to: { id: "6892292894574", name: "Music industry services" } }]);
    // Meta không gợi ý thay thế → bỏ sở thích đó; 1 nhóm (createBoost) cũng tự sửa
    let tries = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/adsets") && tries++ === 0) return reply(merged(false), 400);
      if (String(url).endsWith("/adsets")) expect(JSON.parse((init.body as URLSearchParams).get("targeting")!).flexible_spec[0].interests).toEqual([{ id: "600", name: "Startup" }]);
      return reply({ id: String(++n) });
    }));
    const b = await createBoost("t", { ...spec, targeting });
    expect(b.interestSwaps?.[0].to).toBeNull();
  });

  it("1870247 không đọc được gợi ý → báo lỗi, không gửi lại vòng vòng", async () => {
    const f = vi.fn(async (url: string) => String(url).endsWith("/adsets") ? reply({ error: { message: "x", code: 100, error_subcode: 1870247, error_user_msg: "đã gộp" } }, 400) : reply({ id: "1" }));
    vi.stubGlobal("fetch", f);
    const err: any = await createBoost("t", { ...spec, targeting: templateTargeting({ audience: { interests: [{ id: "6003268381336", name: "x" }] } }) }).catch((e) => e);
    expect(err.step).toBe("adset");
    expect(f.mock.calls.filter(([u]) => String(u).endsWith("/adsets"))).toHaveLength(1);
  });

  it("blocks a Chuyển đổi template without pixel BEFORE calling Facebook", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const err = await createBoost("t", { ...spec, objective: "sales" }).catch((e) => e);
    expect(err.message).toMatch(/pixel/);
    expect(f).not.toHaveBeenCalled();
  });
});
