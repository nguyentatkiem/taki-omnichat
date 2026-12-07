import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, closeDb, getAppSetting, insert, openDb, q, setAppSetting, update } from "@dotaka/db";

// Trạng thái thật của bước thiết lập: AI đã đăng nhập? hộp Chrome Facebook đã chọn Fanpage? (không đụng data/ thật)
const env = vi.hoisted(() => ({ ai: false, fbPage: null as null | { id: string; name: string } }));
vi.mock("@dotaka/llm-gateway", async (o) => ({ ...(await o<Record<string, unknown>>()), effectiveProvider: () => (env.ai ? { provider: "codex_cli" } : { provider: "sandbox", reason: "Chưa đăng nhập" }) }));
vi.mock("@dotaka/orchestrator", async (o) => ({ ...(await o<Record<string, unknown>>()), fbBoxesOfBiz: () => [{ id: "fb-1", selectedPage: env.fbPage }] }));

const { saveDna } = await import("@dotaka/orchestrator");
const { errorHandler } = await import("./http.ts");
const { accountRoutes } = await import("./routes/account.ts");
const { onboardingRoutes } = await import("./routes/onboarding.ts");

/** Hướng dẫn lần đầu: bước bắt buộc không bỏ qua được, chỉ hoàn thành khi đi hết; trạng thái lưu theo tài khoản (máy chủ). */
let B: string, app: FastifyInstance;
const api = (method: "GET" | "POST" | "PUT", url: string, payload?: unknown) => app.inject({ method, url, payload: payload as any, headers: { "x-biz-id": B } });
const PROFILE = { name: "Lan", title: "Chủ shop", email: "lan@shop.vn", phone: "0912 345 678", addressAs: "Chị" };
const DNA = { company: { name: "Shop Lan", industry: "Mỹ phẩm" }, positioning: "Mỹ phẩm thuần chay", audience: [{ name: "Nữ văn phòng", pains: [], goals: [] }], products: [{ name: "Son dưỡng", price: 150000 }] };
const ALL = ["welcome", "profile", "map", "approvals", "ai", "dna", "facebook", "settings", "caps", "autopilot", "agent_config", "flow_remix", "edit_video", "safety", "assistant"];
const step = (id: string, body: unknown = {}) => api("POST", `/v1/onboarding/steps/${id}`, body);
const REMIX = "https://flow.google.com/project/11111111-2222-3333-4444-555555555555/tool/66666666-7777-8888-9999-000000000000";
/** Lưu link Tool Flow của 1 công cụ (như Sản xuất video → "Dùng link bản sao"). */
const setToolUrl = (url: string) => update("biz", B, { settings: { ...DEFAULT_SETTINGS, flow: { toolUrls: { "review-do-an-vat": url } } } });
/** Thiết lập thật đủ để qua các bước ai / dna / facebook / flow_remix. */
const setupAll = async () => { env.ai = true; env.fbPage = { id: "123", name: "Shop Lan" }; saveDna(B, DNA, "test"); setToolUrl(REMIX); await api("PUT", "/v1/account", PROFILE); };

beforeAll(async () => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Shop Lan", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  accountRoutes(app);
  onboardingRoutes(app);
  await app.ready();
});
beforeEach(() => {
  q.run("DELETE FROM app_setting"); q.run("DELETE FROM dna_profile"); q.run("DELETE FROM connection");
  env.ai = false; env.fbPage = null;
  update("biz", B, { settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } });
});
afterAll(async () => { await app.close(); closeDb(); });

describe("/v1/onboarding", () => {
  it("tài khoản mới: chưa hoàn thành, chưa bước nào xong, báo những gì còn thiếu", async () => {
    const r = (await api("GET", "/v1/onboarding")).json();
    expect(r).toMatchObject({ completed: false, done: [], completedAt: null, checks: { ai: { ok: false }, dna: { ok: false }, facebook: { ok: false }, flow_remix: { ok: false } } });
    expect(r.steps.map((s: any) => s.id)).toEqual(ALL);
    expect(r.steps.filter((s: any) => !s.required).map((s: any) => s.id)).toEqual(["facebook", "flow_remix", "edit_video"]); // Facebook, Remix Tool Flow, Edit video làm sau được
    expect(r.checks.dna.missing).toHaveLength(5);
  });

  it("không nhảy cóc, không bỏ qua bước bắt buộc, không hoàn tất sớm; bước giới thiệu cần đủ mọi ô", async () => {
    expect((await step("map")).statusCode).toBe(400);
    expect((await step("welcome", { skipped: true })).statusCode).toBe(400);
    expect((await api("POST", "/v1/onboarding/complete")).statusCode).toBe(400);
    expect((await step("nope")).statusCode).toBe(404);
    expect((await step("welcome")).statusCode).toBe(200);
    expect((await step("profile")).statusCode).toBe(400);
    await api("PUT", "/v1/account", { name: "Lan", addressAs: "Chị" }); // thiếu email, SĐT
    expect((await step("profile")).json()).toMatchObject({ details: { missing: ["email", "phone"] } });
    await api("PUT", "/v1/account", { title: "", email: "lan@shop.vn", phone: "0912 345 678" });
    expect((await step("profile")).json()).toMatchObject({ details: { missing: ["title"] } });
    await api("PUT", "/v1/account", { title: "Chủ shop", phone: "0912" });
    expect((await step("profile")).json()).toMatchObject({ details: { missing: ["phone"] } });
    await api("PUT", "/v1/account", PROFILE);
    expect((await step("profile")).statusCode).toBe(200);
  });

  it("bước thiết lập chỉ qua được khi đã thiết lập thật (AI, DNA, Facebook, Trần & chính sách)", async () => {
    await api("PUT", "/v1/account", PROFILE);
    for (const id of ["welcome", "profile", "map", "approvals"]) expect((await step(id)).statusCode).toBe(200);
    expect((await step("ai")).statusCode).toBe(400); // còn Sandbox
    env.ai = true;
    expect((await step("ai")).statusCode).toBe(200);
    saveDna(B, { company: { name: "Shop Lan" } }, "test");
    expect((await step("dna")).json().details.missing).toEqual(["Ngành nghề", "Định vị", "Ít nhất 1 nhóm khách hàng mục tiêu", "Ít nhất 1 sản phẩm / dịch vụ"]);
    saveDna(B, DNA, "test");
    expect((await step("dna")).statusCode).toBe(200);
    expect((await step("facebook")).statusCode).toBe(400); // hộp Chrome chưa chọn Fanpage
    insert("connection", { biz_id: B, platform: "meta", external_account_id: "page_1", token_ciphertext: "x", display_name: "Page", status: "active", mode: "live" }); // hoặc Fanpage nối bằng token
    expect((await step("facebook")).statusCode).toBe(200);
    expect((await step("settings")).statusCode).toBe(200);
    expect((await step("caps")).statusCode).toBe(400); // chưa xác nhận đã lưu
    update("biz", B, { settings: { ...DEFAULT_SETTINGS, caps: { ...DEFAULT_SETTINGS.caps, maxTotalDailyAdBudget: 0 } } });
    expect((await step("caps", { ack: true })).statusCode).toBe(400); // trần không hợp lệ
    update("biz", B, { settings: DEFAULT_SETTINGS });
    expect((await step("caps", { ack: true })).statusCode).toBe(200);
  });

  it("bước Remix Tool Flow: chỉ qua khi đã lưu link bản sao của mình (link dùng chung mặc định không tính)", async () => {
    await setupAll(); setToolUrl("");
    for (const id of ALL.slice(0, ALL.indexOf("flow_remix"))) expect((await step(id, id === "caps" ? { ack: true } : {})).statusCode).toBe(200);
    expect((await step("flow_remix")).statusCode).toBe(400);
    const { FLOW_TOOLS } = await import("@dotaka/orchestrator");
    setToolUrl(FLOW_TOOLS["review-do-an-vat"].toolUrl!); // dán lại đúng link dùng chung → chưa phải bản Remix
    expect((await api("GET", "/v1/onboarding")).json().checks.flow_remix.ok).toBe(false);
    setToolUrl(REMIX);
    expect((await api("GET", "/v1/onboarding")).json().checks.flow_remix).toEqual({ ok: true, missing: [] });
    expect((await step("flow_remix")).statusCode).toBe(200);
  });

  it("bỏ qua bước Facebook (làm sau) vẫn hoàn thành được", async () => {
    await setupAll(); env.fbPage = null;
    for (const id of ALL.slice(0, ALL.indexOf("facebook"))) expect((await step(id)).statusCode).toBe(200);
    expect((await step("facebook", { skipped: true })).json()).toMatchObject({ skipped: ["facebook"] });
    expect((await step("settings")).statusCode).toBe(200);
    expect((await step("caps", { ack: true })).statusCode).toBe(200);
    for (const id of ["autopilot", "agent_config"]) expect((await step(id)).statusCode).toBe(200);
    expect((await step("flow_remix", { skipped: true })).json()).toMatchObject({ skipped: ["facebook", "flow_remix"] });
    expect((await step("edit_video", { skipped: true })).json()).toMatchObject({ skipped: ["facebook", "flow_remix", "edit_video"] });
    expect((await step("safety", { ack: true })).statusCode).toBe(200);
    expect((await step("assistant")).statusCode).toBe(200);
    expect((await api("POST", "/v1/onboarding/complete")).json()).toMatchObject({ completed: true });
  });

  it("đi hết bước bắt buộc → hoàn thành, lưu trên máy chủ", async () => {
    await setupAll();
    for (const id of ALL.slice(0, ALL.indexOf("caps"))) expect((await step(id)).statusCode).toBe(200);
    expect((await step("caps", { ack: true })).statusCode).toBe(200);
    expect((await step("safety", { ack: true })).statusCode).toBe(400); // chưa qua "autopilot", "agent_config"
    for (const id of ["autopilot", "agent_config", "flow_remix", "edit_video"]) expect((await step(id)).statusCode).toBe(200);
    expect((await step("safety")).statusCode).toBe(400); // chưa xác nhận
    expect((await step("safety", { ack: true })).statusCode).toBe(200);
    expect((await api("POST", "/v1/onboarding/complete")).statusCode).toBe(400); // còn "assistant"
    expect((await step("assistant")).statusCode).toBe(200);
    const done = (await api("POST", "/v1/onboarding/complete")).json();
    expect(done).toMatchObject({ completed: true });
    expect(done.completedAt).toBeTruthy();
    expect(getAppSetting<any>("onboarding")).toMatchObject({ completedAt: done.completedAt });
    // gọi lại không đổi thời điểm hoàn thành; xem lại hướng dẫn vẫn giữ trạng thái
    expect((await api("POST", "/v1/onboarding/complete")).json().completedAt).toBe(done.completedAt);
    expect((await api("GET", "/v1/onboarding")).json()).toMatchObject({ completed: true });
  });

  it("làm lại từ đầu: cần xác nhận, xoá tiến độ, giữ hồ sơ; trợ lý không làm được", async () => {
    await api("PUT", "/v1/account", PROFILE);
    setAppSetting("onboarding", { done: ["welcome", "profile"], skipped: [], completedAt: "2026-10-01T00:00:00.000Z" });
    expect((await api("POST", "/v1/onboarding/reset", {})).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/v1/onboarding/reset", payload: { confirm: true }, headers: { "x-biz-id": B, "x-taki-actor": "MCP" } })).statusCode).toBe(403);
    expect((await api("GET", "/v1/onboarding")).json()).toMatchObject({ completed: true });
    expect((await api("POST", "/v1/onboarding/reset", { confirm: true })).json()).toMatchObject({ done: [], skipped: [], completedAt: null, completed: false });
    expect((await api("GET", "/v1/account")).json()).toMatchObject({ name: "Lan", addressAs: "Chị" });
  });

  it("trợ lý / MCP (ký x-taki-actor) không làm hộ được", async () => {
    const as = { "x-biz-id": B, "x-taki-actor": "Ng%C3%A2n%20Nguy%E1%BB%87t" };
    expect((await app.inject({ method: "POST", url: "/v1/onboarding/steps/welcome", payload: {}, headers: as })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/v1/onboarding/complete", payload: {}, headers: as })).statusCode).toBe(403);
    expect((await api("GET", "/v1/onboarding")).json()).toMatchObject({ done: [], completed: false });
  });

  it("đã xong bản cũ, sau đó thêm bước bắt buộc mới → không phải học lại", async () => {
    const old = ["welcome", "profile", "map", "approvals", "ai", "autopilot", "agent_config", "safety", "assistant"];
    setAppSetting("onboarding", { done: old, skipped: ["integrations"], completedAt: "2026-10-01T00:00:00.000Z" });
    expect((await api("GET", "/v1/onboarding")).json()).toMatchObject({ completed: true });
    // đang học dở bản cũ thì vẫn phải qua bước mới mới hoàn tất được
    setAppSetting("onboarding", { done: old, skipped: ["integrations"], completedAt: null });
    expect((await api("POST", "/v1/onboarding/complete")).json()).toMatchObject({ details: { missing: ["dna", "settings", "caps"] } });
  });
});
