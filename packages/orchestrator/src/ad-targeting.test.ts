import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, update, type Row } from "@dotaka/db";
import { buildGoogleSearchOperations, validateGoogleSearchSpec } from "../../connectors/src/google/create.ts";
import { applyInterestSwaps, assignAudiences, audienceDefinition, buildPersonaTargeting, cachedDnaTargeting, dnaAdsetTargeting, dnaTargeting, interestMatch, mergePersonas, pickInterest, type PersonaTargeting } from "./ad-targeting.ts";
import { saveDna } from "./dna-intake.ts";
import { cleanNegatives, planGoogleCampaign } from "./google-campaign.ts";

let B: string;
let EMPTY: string;
const DNA = {
  company: { name: "Công ty X", brand: "X", website: "https://x.vn", industry: "Đào tạo", ceo: "", scale: "" },
  audience: [
    { name: "Chủ shop online", pains: ["Ads đắt"], goals: ["Bán nhiều"], ageMin: 25, ageMax: 40, gender: "nữ", locations: ["Hà Nội", "TP Hồ Chí Minh"], interests: ["Kinh doanh online"], keywords: ["học bán hàng online"] },
    { name: "Chủ doanh nghiệp SME", pains: ["Thiếu người"], goals: ["Tự động hoá"] },
  ],
  products: [{ key: "khoa-a", name: "Khoá A", aliases: [], summary: "Khoá học bán hàng", format: "", price: 1_000_000, audience: "", link: "https://x.vn/a", verified: true, delivery: "none", shortLink: "", commentText: "", pancake: null }],
};

beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "X", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  saveDna(B, DNA, "test", { replace: true, source: "intake" });
  EMPTY = insert("biz", { name: "Y", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  saveDna(EMPTY, { company: { name: "Y" } }, "test", { replace: true });
});
afterAll(() => closeDb());

const P = (over: Partial<PersonaTargeting>): PersonaTargeting => ({ persona: "A", kind: "persona", ageMin: 25, ageMax: 40, genders: [], places: [], geo: [], interests: [], advantageAudience: true, rationale: "", fromDna: [], ...over });

describe("nhắm theo DNA: điều DNA ghi luôn thắng AI", () => {
  it("tuổi / giới tính / khu vực / sở thích trong DNA giữ nguyên, AI chỉ bổ sung", () => {
    const t = buildPersonaTargeting(DNA.audience[0], { name: "Chủ shop online", ageMin: 18, ageMax: 65, gender: "male", places: ["Đà Nẵng"], interests: ["Thương mại điện tử", "Kinh doanh online"], rationale: "r" });
    expect(t).toMatchObject({ ageMin: 25, ageMax: 40, genders: [2], places: ["Hà Nội", "TP Hồ Chí Minh"] });
    expect(t.interests).toEqual(["Kinh doanh online", "Thương mại điện tử"]);
    expect(t.fromDna).toEqual(["tuổi", "giới tính", "khu vực", "sở thích"]);
  });
  it("DNA để trống → dùng đề xuất AI; 'Toàn quốc' = cả nước", () => {
    const t = buildPersonaTargeting({ name: "B", pains: [], goals: [], locations: ["Toàn quốc"] }, { name: "B", ageMin: 30, ageMax: 55, gender: "all", places: [], interests: ["Doanh nhân"], rationale: "r" });
    expect(t).toMatchObject({ ageMin: 30, ageMax: 55, genders: [], places: [], interests: ["Doanh nhân"] });
  });
});

describe("chia tệp cho nhóm quảng cáo", () => {
  const a = P({ persona: "A", genders: [2], places: ["Hà Nội"], interests: [{ id: "1", name: "x" }] });
  const b = P({ persona: "B", ageMin: 30, ageMax: 55, genders: [1], interests: ["y"] });
  const { merged, open } = mergePersonas([a, b]);
  it("tệp gộp: khoảng tuổi rộng nhất, giới tính khác nhau → cả hai, có nhóm cả nước → cả nước", () => {
    expect(merged).toMatchObject({ kind: "merged", ageMin: 25, ageMax: 55, genders: [], places: [] });
    expect(merged.interests).toEqual([{ id: "1", name: "x" }, "y"]);
    expect(open.interests).toEqual([]);
  });
  it("1 nhóm → tệp gộp; test 1:3:3 với 2 chân dung → 2 chân dung + tệp mở; nhiều hơn → quay vòng", () => {
    const t = { personas: [a, b], merged, open };
    expect(assignAudiences(t, 1).map((x) => x.persona)).toEqual([merged.persona]);
    expect(assignAudiences(t, 3).map((x) => x.persona)).toEqual(["A", "B", open.persona]);
    expect(assignAudiences(t, 4).map((x) => x.persona)).toEqual(["A", "B", open.persona, "A"]);
  });
  it("khối nhắm đúng dạng Mẫu quảng cáo cho connector Meta", () => {
    expect(audienceDefinition(a)).toEqual({ audience: { locations: ["VN"], ageMin: 25, ageMax: 40, genders: [2], interests: [{ id: "1", name: "x" }], geo: [] }, advantageAudience: true });
  });
});

describe("soạn & lưu theo phiên bản DNA", () => {
  it("không có AI → theo DNA, lưu cache; DNA đổi → soạn lại", async () => {
    const t = await dnaTargeting(B);
    expect(t.source).toBe("dna");
    expect(t.personas.map((p) => p.persona)).toEqual(["Chủ shop online", "Chủ doanh nghiệp SME"]);
    expect(t.personas[0]).toMatchObject({ ageMin: 25, ageMax: 40, genders: [2] });
    expect(t.resolved).toBe(false); // chưa có tài khoản Facebook thật → sở thích là ghi chú
    expect(cachedDnaTargeting(B)?.at).toBe(t.at);
    saveDna(B, { audience: [{ name: "Nhóm mới", pains: [], goals: [], ageMin: 35 }] }, "test");
    expect(cachedDnaTargeting(B)).toBeNull();
    const n = await dnaAdsetTargeting(B, 3);
    expect(n.map((x) => x.persona)).toEqual(["Nhóm mới", "Mở rộng (Facebook tự tìm)", "Nhóm mới"]);
    expect(n[0].audience).toMatchObject({ ageMin: 35 });
    saveDna(B, { audience: DNA.audience }, "test");
  });
  it("DNA chưa có chân dung khách → báo rõ, không đoán", async () => {
    await expect(dnaTargeting(EMPTY)).rejects.toMatchObject({ code: "NO_PERSONA" });
  });
});

describe("tối ưu theo Facebook: sở thích đúng nghĩa, sở thích bị gộp tự thay", () => {
  it("chỉ nhận sở thích khớp tên — không lấy bừa kết quả đầu (hay lạc đề)", () => {
    const r = [{ id: "1", name: "Music recording sales certification", audience: 9_000_000 }, { id: "2", name: "Kinh doanh trực tuyến (thương mại)", audience: 10 }, { id: "3", name: "Kinh doanh", audience: 500 }];
    expect(pickInterest("Bản lĩnh sống", r)).toBeNull();
    expect(pickInterest("kinh doanh", r)).toEqual({ id: "3", name: "Kinh doanh" });
    expect(pickInterest("Kinh doanh trực tuyến", r)).toEqual({ id: "2", name: "Kinh doanh trực tuyến (thương mại)" });
    expect(interestMatch("Tâm lý học", "Tâm lý học hành vi")).toBe(1);
    expect(interestMatch("AI", "Hải sản")).toBe(0);
  });
  it("Meta báo sở thích đã gộp lúc tạo nhóm → sửa luôn tệp DNA đã lưu và Mẫu quảng cáo", async () => {
    const old = { id: "6003268381336", name: "Music recording sales certification" };
    const alt = { id: "6892292894574", name: "Music industry services" };
    const t = await dnaTargeting(B);
    t.personas[0].interests = [old, "ghi chú"];
    t.merged.interests = [old];
    update("biz", B, { settings: { ...q.get<Row>("SELECT settings FROM biz WHERE id = ?", B)!.settings, adsDnaTargeting: t } });
    const tpl = insert("ad_template", { biz_id: B, name: "Mẫu cũ", platform: "meta", definition: { objective: "messages", audience: { locations: ["VN"], interests: [old, { id: "600", name: "Startup" }] } } });
    applyInterestSwaps(B, [{ from: old, to: alt }]);
    expect(cachedDnaTargeting(B)!.personas[0].interests).toEqual([alt, "ghi chú"]);
    expect(cachedDnaTargeting(B)!.merged.interests).toEqual([alt]);
    expect(q.get<Row>("SELECT definition FROM ad_template WHERE id = ?", tpl.id)!.definition.audience.interests).toEqual([alt, { id: "600", name: "Startup" }]);
    applyInterestSwaps(B, [{ from: alt, to: null }]);
    expect(cachedDnaTargeting(B)!.merged.interests).toEqual([]);
  });
});

describe("Google: bám chân dung DNA + từ khóa phủ định", () => {
  it("phủ định nằm trong từ khóa chính bị bỏ (không tự chặn mình)", () => {
    expect(cleanNegatives(["tuyển dụng", "miễn phí", "việc làm", "Miễn phí"], [{ text: "phần mềm tuyển dụng" }, { text: "khóa học" }])).toEqual(["miễn phí", "việc làm"]);
  });
  it("từ khóa khách hay gõ trong DNA luôn có; mặc định có phủ định", async () => {
    const plan = await planGoogleCampaign(B, { objective: "leads", productKey: "khoa-a" });
    expect(plan.keywords.map((k) => k.text)).toContain("học bán hàng online");
    expect(plan.personas).toEqual(["Chủ shop online", "Chủ doanh nghiệp SME"]);
    expect(plan.negativeKeywords).toEqual(expect.arrayContaining(["tuyển dụng", "việc làm"]));
    const only = await planGoogleCampaign(B, { objective: "leads", productKey: "khoa-a", persona: "Chủ doanh nghiệp SME" });
    expect(only.personas).toEqual(["Chủ doanh nghiệp SME"]);
    expect(only.keywords.map((k) => k.text)).not.toContain("học bán hàng online");
  });
  it("phủ định thành tiêu chí chiến dịch (khớp cụm từ); trùng từ khóa chính bị chặn", () => {
    const spec = { name: "c", accountExternalId: "1", dailyBudget: 100_000, startPaused: true, objective: "leads" as const, bidding: "maximize_clicks" as const, finalUrl: "https://x.vn", keywords: [{ text: "khóa học", match: "PHRASE" as const }], negativeKeywords: ["việc làm"], headlines: ["a", "b", "c"], descriptions: ["mô tả một", "mô tả hai"] };
    const ops = buildGoogleSearchOperations("123", spec, "u");
    expect(ops.filter((o: any) => o.campaignCriterionOperation?.create?.negative)).toEqual([{ campaignCriterionOperation: { create: { campaign: "customers/123/campaigns/-2", negative: true, keyword: { text: "việc làm", matchType: "PHRASE" } } } }]);
    expect(() => validateGoogleSearchSpec({ ...spec, negativeKeywords: ["Khóa học"] })).toThrow(/vừa là từ khóa/);
  });
});
