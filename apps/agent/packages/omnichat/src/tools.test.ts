/**
 * GĐ3 bước 9 — công cụ cho AI: vòng công cụ trong một lượt (ZL CRM giả, model giả, Pancake giả). Không mạng, không tốn tiền.
 */
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { parseAgentRunInput, type AgentContext } from "@opc/channel-sdk/agent";
import { ClaudeChatApi, type MessagesClient } from "@dotaka/llm-gateway/claude-api";
import { CrmError, createCrmClient } from "./crm-client.ts";
import { createFakeMessagesClient, fakeClassify, fakeToolUses } from "./fake-model.ts";
import { createPancake, orderBriefOf, pancakeFromEnv, PancakeError, type PancakeApi } from "./pancake.ts";
import { BudgetBook, RetryableTurnError, runIdFor, runTurn, withFound, type TurnDeps } from "./pipeline.ts";
import { BASE_RULES } from "./prompt.ts";
import { handoffSummary } from "./routes.ts";
import { SkillLibrary } from "./skills.ts";
import { ctx, fakeCrm, NOW, PROFILE } from "./test-fixtures.ts";
import { ordersText, toolDefs, TurnTools } from "./tools.ts";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Step = { tools: Array<{ name: string; input?: unknown }> } | { text: string };

/** Router = phân loại giả theo chữ khách (hoặc `cls`); lượt soạn trả lần lượt các bước `steps`. */
function stepClient(steps: Step[], cls?: Record<string, unknown>) {
  const fake = createFakeMessagesClient();
  const calls: Params[] = [];
  const queue = [...steps];
  const client: MessagesClient = {
    beta: {
      messages: {
        async create(p) {
          calls.push(structuredClone(p));
          const m = await fake.beta.messages.create(p);
          if (p.output_config?.format) {
            return cls ? { ...m, content: [{ type: "text", text: JSON.stringify({ ...fakeClassify(""), ...cls }), citations: null }] } as never : m;
          }
          const s = queue.shift() ?? { text: "Dạ em là trợ lý AI của TAKI ạ" };
          if ("text" in s) return { ...m, content: [{ type: "text", text: s.text, citations: null }], stop_reason: "end_turn" } as never;
          return {
            ...m, stop_reason: "tool_use",
            content: s.tools.map((t, i) => ({ type: "tool_use", id: `tu_${calls.length}_${i}`, name: t.name, input: t.input ?? {}, caller: { type: "direct" } })),
          } as never;
        },
      },
    },
  };
  return { client, calls };
}

function deps(c: AgentContext, client: MessagesClient, over: Partial<TurnDeps> = {}) {
  const crm = fakeCrm(c);
  const d: TurnDeps = {
    crm, claude: new ClaudeChatApi({ client }), budgets: new BudgetBook(async () => 0, () => NOW.getTime()), skills: new SkillLibrary(), now: () => NOW, ...over,
  };
  return { d, crm };
}

const JOB = { conversationId: "conv-1", messageId: "m2", orgId: "org-1" };
const RUN = runIdFor("conv-1", "m2");
const say = (text: string): AgentContext["messages"] => [
  { id: "m1", direction: "outbound", origin: "human", contentType: "text", text: "Chào anh, TAKI xin nghe", sentAt: "2026-12-07T09:00:00.000Z" },
  { id: "m2", direction: "inbound", origin: "contact", contentType: "text", text, sentAt: "2026-12-08T02:59:00.000Z" },
];
const live = (text: string, over: Parameters<typeof ctx>[0] = {}) => ctx({ messages: say(text), policy: { shadowMode: false }, ...over });
const APPT = { date: "2026-12-09", time: "15:00", type: "call", title: "Gọi lại tư vấn" };

describe("bước 9: một lượt có công cụ", () => {
  it("đặt lịch: xem hồ sơ → kiểm (dryRun) → câu trả lời qua lớp kiểm tra → MỚI làm thật; ghi toolsCalled đúng hợp đồng", async () => {
    const m = stepClient([
      { tools: [{ name: "customer_profile" }] },
      { tools: [{ name: "create_appointment", input: APPT }, { name: "set_status", input: { status: "Hẹn tư vấn" } }, { name: "add_tags", input: { tags: ["ceo"] } }] },
      { text: "Dạ em đã ghi lịch gọi lại anh lúc 15:00 ngày mai ạ." },
    ], { intent: "dat_lich" });
    const { d, crm } = deps(live("Mai 3h chiều gọi lại anh nhé"), m.client);
    const out = await runTurn(JOB, d);
    expect(out).toMatchObject({ status: "drafted", recorded: "created" });

    // Tools gửi model: đủ bộ, không có tra đơn (chưa cấu hình Pancake); cố định giữa các vòng.
    const reply = m.calls.filter((c) => !c.output_config?.format);
    expect(reply).toHaveLength(3);
    expect((reply[0].tools ?? []).map((t) => (t as { name: string }).name)).toEqual(["customer_profile", "search_knowledge", "set_status", "add_tags", "create_appointment", "draft_order", "handoff"]);
    expect(reply[2].tools).toEqual(reply[0].tools);
    expect((reply[0].system as Array<{ text: string }>)[0].text).toBe(BASE_RULES);

    // Kiểm trước (dryRun) 3 việc, rồi làm thật đúng 3 việc — không chạy bóng.
    const actionCalls = vi.mocked(crm.action).mock.calls.map(([a]) => [a.tool, a.dryRun, a.shadow ?? false]);
    expect(actionCalls).toEqual([
      ["create_appointment", true, false], ["set_status", true, false], ["add_tags", true, false],
      ["create_appointment", false, false], ["set_status", false, false], ["add_tags", false, false],
    ]);
    expect(crm.actions.every((a) => a.agentRunId === RUN && a.conversationId === "conv-1")).toBe(true);

    const run = crm.runs[0];
    expect(parseAgentRunInput(run).ok).toBe(true);
    expect(run.toolsCalled!.map((t) => [t.name, t.ok, t.status])).toEqual([
      ["customer_profile", true, "read"],
      ["create_appointment", true, "done"], ["set_status", true, "done"], ["add_tags", true, "done"],
    ]);
    // Hồ sơ khách đi tới model: SĐT dạng che, không có SĐT đầy đủ.
    expect(JSON.stringify(reply[1].messages)).toContain("0912***678");
    expect(JSON.stringify(m.calls)).not.toContain("345 678");
  });

  it("chạy bóng → ZL CRM chỉ ghi lại (shadow), toolsCalled = shadow", async () => {
    const m = stepClient([{ tools: [{ name: "create_appointment", input: APPT }] }, { text: "Dạ em ghi lịch rồi ạ." }], { intent: "dat_lich" });
    const { d, crm } = deps(ctx({ messages: say("gọi lại anh nhé") }), m.client);
    await runTurn(JOB, d);
    expect(crm.actions).toEqual([expect.objectContaining({ tool: "create_appointment", dryRun: false, shadow: true })]);
    expect(crm.runs[0].toolsCalled).toContainEqual(expect.objectContaining({ name: "create_appointment", status: "shadow" }));
  });

  it("câu trả lời bị chặn (giá bịa) → KHÔNG làm việc nào, ghi 'skipped'; có tin mới → cũng bỏ", async () => {
    const steps = (): Step[] => [{ tools: [{ name: "create_appointment", input: APPT }] }, { text: "Dạ học phí 9.990.000đ, em ghi lịch rồi ạ." }];
    const a = deps(live("gọi lại anh nhé"), stepClient(steps(), { intent: "dat_lich" }).client);
    expect(await runTurn(JOB, a.d)).toMatchObject({ status: "blocked" });
    expect(a.crm.actions).toEqual([]);
    expect(a.crm.runs[0].toolsCalled).toEqual([expect.objectContaining({ name: "create_appointment", ok: false, status: "skipped" })]);

    const b = deps(live("gọi lại anh nhé"), stepClient([{ tools: [{ name: "create_appointment", input: APPT }] }, { text: "Dạ vâng ạ." }], { intent: "dat_lich" }).client, {
      latestInbound: async () => ({ messageId: "m9", sentAt: "2026-12-08T03:00:00.000Z" }),
    });
    expect(await runTurn(JOB, b.d)).toMatchObject({ status: "skipped", reason: "superseded" });
    expect(b.crm.actions).toEqual([]);
  });

  it("model gọi chuyển người → làm việc đã xếp rồi chuyển, kèm ghi chú của AI; không soạn câu trả lời", async () => {
    const m = stepClient([
      { tools: [{ name: "create_appointment", input: APPT }] },
      { tools: [{ name: "handoff", input: { reason: "other", note: "Khách cần báo giá riêng cho 20 người" } }] },
    ], { intent: "tu_van" });
    const { d, crm } = deps(live("Bên anh 20 người, gọi lại anh nhé"), m.client);
    const out = await runTurn(JOB, d);
    expect(out).toMatchObject({ status: "handoff", reason: "manual", handoff: "created" });
    expect(crm.actions.map((a) => a.tool)).toEqual(["create_appointment"]);
    expect(crm.handoff).toHaveBeenCalledWith(expect.objectContaining({ reason: "manual", summary: expect.stringContaining("Ghi chú của AI: Khách cần báo giá riêng cho 20 người") }));
    expect(crm.runs[0]).toMatchObject({ status: "handoff" });
    expect(crm.runs[0].draftText).toBeUndefined();
    expect(crm.runs[0].toolsCalled!.map((t) => [t.name, t.status])).toEqual([["handoff", "done"], ["create_appointment", "done"]]);
  });

  it("tra đơn Pancake: SĐT lấy từ ZL CRM (không qua model); số tiền đơn thành 'tài liệu' nên lớp kiểm tra cho qua", async () => {
    const pancake: PancakeApi = { ordersByPhones: vi.fn(async () => [{ id: "o1", code: "1042", status: "Đang giao", totalVnd: 1_290_000, createdAt: "2026-12-05T02:00:00Z", items: ["Sách AI ×2"] }]) };
    const m = stepClient([{ tools: [{ name: "lookup_orders" }] }, { text: "Dạ đơn 1042 của anh 1.290.000đ đang giao ạ." }], { intent: "sau_ban" });
    const { d, crm } = deps(live("đơn hàng của anh tới đâu rồi em"), m.client, { pancake });
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted" });
    expect(crm.phones).toHaveBeenCalledWith("conv-1");
    expect(pancake.ordersByPhones).toHaveBeenCalledWith(["0912345678"]);
    expect(JSON.stringify(m.calls)).not.toContain("0912345678");
    expect(crm.runs[0].toolsCalled).toEqual([{ name: "lookup_orders", ok: true, status: "read", detail: "1 đơn" }]);
    expect((m.calls[1].tools ?? []).map((t) => (t as { name: string }).name)).toContain("lookup_orders");
  });

  it("đơn nháp: chỉ ĐỀ XUẤT (proposed) chờ nhân viên xác nhận", async () => {
    const m = stepClient([{ tools: [{ name: "draft_order", input: { items: [{ name: "AI Business System", quantity: 1, unitPriceVnd: 15_900_000 }] } }] }, { text: "Dạ em ghi lại đơn, tư vấn viên sẽ xác nhận với anh ạ." }], { intent: "chot_don" });
    const { d, crm } = deps(live("anh chốt đơn nhé"), m.client);
    await runTurn(JOB, d);
    expect(crm.actions).toEqual([expect.objectContaining({ tool: "draft_order", dryRun: false })]);
    expect(crm.runs[0].toolsCalled).toEqual([expect.objectContaining({ name: "draft_order", status: "proposed" })]);
  });

  it("làm thật bị ZL CRM từ chối → ghi 'rejected', lượt chỉ để nháp (không tự gửi) dù đủ điều kiện", async () => {
    const open = live("gọi lại anh nhé", { channel: { autonomyLevel: 1 }, policy: { shadowMode: false, intents: [{ intent: "dat_lich", autoSend: true, minConfidence: 0.5 }] } });
    const m = stepClient([{ tools: [{ name: "create_appointment", input: APPT }] }, { text: "Dạ em ghi lịch rồi ạ." }], { intent: "dat_lich" });
    const { d, crm } = deps(open, m.client, { autoSendsThisHour: async () => 0 });
    const real = crm.action;
    crm.action = vi.fn(async (a) => (a.dryRun ? real(a) : Promise.reject(new CrmError(422, "x", false, "Đã có lịch hẹn giờ này"))));
    const out = await runTurn(JOB, d);
    expect(out).toMatchObject({ status: "drafted", delivery: "draft" });
    expect(crm.sendRun).not.toHaveBeenCalled();
    const run = crm.runs[0];
    expect(run.delivery).toBe("draft");
    expect(run.guardrailHits).toContainEqual({ rule: "delivery", action: "block", detail: "draft:tool_rejected" });
    expect(run.toolsCalled).toEqual([{ name: "create_appointment", ok: false, status: "rejected", detail: "Đã có lịch hẹn giờ này" }]);
  });

  it("ZL CRM tạm lỗi trong công cụ → chạy lại cả lượt; chạy lại sau khi đã làm → duplicate, không làm hai lần", async () => {
    const m = () => stepClient([{ tools: [{ name: "create_appointment", input: APPT }] }, { text: "Dạ vâng ạ." }], { intent: "dat_lich" }).client;
    const a = deps(live("gọi lại anh nhé"), m());
    a.crm.action = vi.fn(async () => { throw new CrmError(503, "x", true); });
    await expect(runTurn(JOB, a.d)).rejects.toBeInstanceOf(RetryableTurnError);
    expect(a.crm.runs).toEqual([]);

    const b = deps(live("gọi lại anh nhé"), m());
    await runTurn(JOB, b.d);
    b.d.claude = new ClaudeChatApi({ client: m() });
    await runTurn(JOB, b.d);
    expect(b.crm.actions).toHaveLength(1);
  });

  it("tắt công cụ (tools=false) → không gửi tools cho model, toolsCalled rỗng", async () => {
    const m = stepClient([{ text: "Dạ vâng ạ." }], { intent: "tu_van" });
    const { d, crm } = deps(live("tư vấn giúp anh"), m.client, { tools: false });
    await runTurn(JOB, d);
    expect(m.calls[1].tools).toBeUndefined();
    expect(crm.runs[0].toolsCalled).toEqual([]);
  });
});

describe("bước 9: TurnTools", () => {
  const env = () => {
    const crm = fakeCrm(ctx());
    return { crm, t: new TurnTools({ crm, pancake: null, conversationId: "conv-1", orgId: "org-1", runId: RUN }) };
  };

  it("dữ liệu sai → báo lỗi cho model (không gọi ZL CRM), được gọi lại; mỗi việc ghi một lần mỗi lượt", async () => {
    const { crm, t } = env();
    expect(await t.run("create_appointment", { date: "9/12", type: "call", title: "x" })).toMatchObject({ isError: true, text: expect.stringContaining("date") });
    expect(crm.action).not.toHaveBeenCalled();
    expect(await t.run("create_appointment", APPT)).toMatchObject({ text: expect.stringContaining("sẽ thực hiện khi câu trả lời được duyệt") });
    expect(await t.run("create_appointment", APPT)).toMatchObject({ isError: true, text: expect.stringContaining("một lần") });
    expect(await t.run("add_tags", { tags: ["a", "b", "c", "d"] })).toMatchObject({ isError: true });
    expect(await t.run("xoa_khach", {})).toMatchObject({ isError: true });
    expect(t.pendingCount).toBe(1);
  });

  it("ZL CRM từ chối khi kiểm (422) → lý do về model, cho gọi lại; tìm tri thức → nguồn + tài liệu cho lớp kiểm tra", async () => {
    const { crm, t } = env();
    crm.action = vi.fn(async () => { throw new CrmError(422, "ZL CRM POST /api/internal/agent/actions: Trạng thái không có", false, "Trạng thái không có"); });
    expect(await t.run("set_status", { status: "Lạ" })).toEqual({ text: "Không làm được: Trạng thái không có", isError: true });
    crm.action = vi.fn(async () => ({ actionId: null, status: "valid" as const, summary: "ok" }));
    expect(await t.run("set_status", { status: "Hẹn tư vấn" })).toMatchObject({ text: expect.stringContaining("ok") });

    crm.knowledgeSearch = vi.fn(async () => [{ chunkId: "k1", docId: "d1", title: "Bảng giá", kind: "price_list", content: "- ABS: 15.900.000đ" }]);
    expect((await t.run("search_knowledge", { query: "học phí" })).text).toBe("[Bảng giá]\n- ABS: 15.900.000đ");
    expect(t.found.map((f) => f.chunkId)).toEqual(["k1"]);
    expect(t.facts).toEqual(["- ABS: 15.900.000đ"]);
    expect(await t.run("search_knowledge", { query: "" })).toMatchObject({ isError: true });
    expect(await t.run("customer_profile", {})).toMatchObject({ text: JSON.stringify(PROFILE), mask: true });
    expect(await t.run("lookup_orders", {})).toMatchObject({ isError: true }); // chưa cấu hình Pancake
  });

  it("chuyển người: lý do 'other' → manual; dừng vòng", async () => {
    const { t } = env();
    expect(await t.run("handoff", { reason: "other", note: "x" })).toMatchObject({ stop: true });
    expect(t.handoff).toEqual({ reason: "manual", note: "x" });
    expect(await t.run("handoff", { reason: "bịa" })).toMatchObject({ isError: true });
  });

  it("danh sách công cụ cố định; tra đơn chỉ khi có Pancake; mô tả đơn nháp nói rõ chưa phải đơn thật", () => {
    expect(toolDefs(false).map((d) => d.name)).not.toContain("lookup_orders");
    expect(toolDefs(true).map((d) => d.name)).toContain("lookup_orders");
    expect(toolDefs(true)).toEqual(toolDefs(true));
    expect(toolDefs(false).find((d) => d.name === "draft_order")!.description).toMatch(/ĐƠN NHÁP.*xác nhận/);
    expect(BASE_RULES).toMatch(/ĐƠN NHÁP/);
  });
});

describe("bước 9: Pancake + crm-client + phần thuần", () => {
  it("đơn Pancake → tóm tắt (nhãn trạng thái, tổng, sản phẩm; không địa chỉ/SĐT)", () => {
    const o = orderBriefOf({ id: 9, display_id: 1042, status: 2, total_price: 1290000, inserted_at: "2026-12-05T02:00:00Z", bill_phone_number: "0912345678", shipping_address: { address: "1 Lê Lợi" }, items: [{ variation_info: { name: "Sách AI" }, quantity: 2 }] });
    expect(o).toEqual({ id: "9", code: "1042", status: "Đang giao", totalVnd: 1_290_000, createdAt: "2026-12-05T02:00:00Z", items: ["Sách AI ×2"] });
    expect(ordersText([o])).toBe("- Đơn 1042 · 2026-12-05 · Đang giao · 1.290.000đ · Sách AI ×2");
    expect(ordersText([])).toMatch(/Không tìm thấy/);
  });

  it("client Pancake: đúng đường dẫn; gộp nhiều SĐT, bỏ trùng, mới trước; success:false → lỗi không thử lại; 5xx → thử lại", async () => {
    const urls: string[] = [];
    const f = vi.fn(async (u: string | URL | Request) => {
      urls.push(String(u));
      const search = new URL(String(u)).searchParams.get("search");
      const data = search === "0911111111" ? [{ id: 1, status: 0, total_price: 1, inserted_at: "2026-12-01" }, { id: 2, status: 3, total_price: 2, inserted_at: "2026-12-07" }] : [{ id: 2, status: 3, total_price: 2, inserted_at: "2026-12-07" }];
      return new Response(JSON.stringify({ success: true, data }), { status: 200 });
    });
    const p = createPancake({ apiKey: "k", shopId: "77", baseUrl: "http://127.0.0.1:9/api/v1", fetch: f as unknown as typeof fetch });
    expect((await p.ordersByPhones(["0911111111", "0922222222"])).map((o) => o.id)).toEqual(["2", "1"]);
    expect(urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:9\/api\/v1\/shops\/77\/orders\?api_key=k&search=0911111111/);
    const bad = createPancake({ apiKey: "k", shopId: "1", fetch: (async () => new Response(JSON.stringify({ success: false, message: "api key sai" }))) as unknown as typeof fetch });
    await expect(bad.ordersByPhones(["0911111111"])).rejects.toMatchObject({ retryable: false });
    const down = createPancake({ apiKey: "k", shopId: "1", fetch: (async () => new Response("x", { status: 502 })) as unknown as typeof fetch });
    await expect(down.ordersByPhones(["0911111111"])).rejects.toBeInstanceOf(PancakeError);
    await expect(down.ordersByPhones(["0911111111"])).rejects.toMatchObject({ retryable: true });
    expect(pancakeFromEnv({})).toBeNull();
    expect(pancakeFromEnv({ OMNICHAT_PANCAKE_API_KEY: "k" })).toBeNull();
    expect(pancakeFromEnv({ OMNICHAT_PANCAKE_API_KEY: "k", OMNICHAT_PANCAKE_SHOP_ID: "1" })).not.toBeNull();
  });

  it("crm-client: hồ sơ / SĐT / tìm tri thức / việc ghi — đúng đường dẫn; sai hợp đồng → lỗi không thử lại; 422 → detail", async () => {
    const seen: Array<{ url: string; body?: unknown }> = [];
    const reply = (url: string): unknown => {
      if (url.includes("/tools/profile/")) return PROFILE;
      if (url.includes("/tools/phones/")) return { phones: ["0912345678", "abc", "123"] };
      if (url.includes("/knowledge/search")) return { results: [{ chunkId: "k", docId: "d", title: "t", kind: "faq", content: "c" }] };
      return { actionId: "a1", status: "done", summary: "Gắn tag: ceo" };
    };
    const f = vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(u), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      return new Response(JSON.stringify(reply(String(u))), { status: 200 });
    });
    const c = createCrmClient({ baseUrl: "http://127.0.0.1:1", token: "t", fetch: f as unknown as typeof fetch });
    expect(await c.profile("conv/1")).toEqual(PROFILE);
    expect(await c.phones("conv-1")).toEqual(["0912345678"]);
    expect(await c.knowledgeSearch("org-1", "học phí")).toHaveLength(1);
    const input = { conversationId: "conv-1", agentRunId: RUN, dryRun: false, shadow: false, tool: "add_tags" as const, input: { tags: ["ceo"] } };
    expect(await c.action(input)).toEqual({ actionId: "a1", status: "done", summary: "Gắn tag: ceo" });
    expect(seen.map((s) => s.url.replace("http://127.0.0.1:1", ""))).toEqual([
      "/api/internal/agent/tools/profile/conv%2F1", "/api/internal/agent/tools/phones/conv-1",
      "/api/internal/agent/knowledge/search?orgId=org-1&q=h%E1%BB%8Dc%20ph%C3%AD", "/api/internal/agent/actions",
    ]);
    expect(seen[3].body).toEqual(input);

    const bad = createCrmClient({ baseUrl: "http://x", token: "t", fetch: (async () => new Response(JSON.stringify({ name: 1 }))) as unknown as typeof fetch });
    await expect(bad.profile("c")).rejects.toMatchObject({ status: 502, retryable: false });
    await expect(bad.action(input)).rejects.toMatchObject({ status: 502, retryable: false });
    const rej = createCrmClient({ baseUrl: "http://x", token: "t", fetch: (async () => new Response(JSON.stringify({ error: "Tag không có" }), { status: 422 })) as unknown as typeof fetch });
    await expect(rej.action(input)).rejects.toMatchObject({ status: 422, retryable: false, detail: "Tag không có" });
  });

  it("gộp đoạn tri thức công cụ tìm được vào kho của lượt (để trích nguồn); ghi chú chuyển người", () => {
    const chunk = { chunkId: "k2", docId: "d2", title: "FAQ", kind: "faq", content: "x" };
    expect(withFound(null, [])).toBeNull();
    expect(withFound(null, [chunk])).toEqual({ mode: "search", chunks: [chunk], hits: ["k2"], totalChars: 0 });
    const kb = { mode: "full" as const, chunks: [chunk], hits: ["k1"], totalChars: 1 };
    expect(withFound(kb, [chunk])).toEqual({ ...kb, hits: ["k1", "k2"] });
    expect(handoffSummary("manual", null, "hi", { note: "  cần   báo giá  " })).toBe('Chuyển tay. Tin cuối: "hi" Ghi chú của AI: cần báo giá');
  });

  it("model giả: hẹn → hồ sơ rồi đặt lịch + trạng thái + tag; đơn hàng → tra đơn; ép none / không có tools → không gọi công cụ", () => {
    const p = (text: string, tools: string[]) => ({ model: "m", max_tokens: 1, messages: [{ role: "user", content: text }], tools: tools.map((name) => ({ name, input_schema: { type: "object" } })) }) as unknown as Params;
    const all = toolDefs(true).map((t) => t.name);
    expect(fakeToolUses(p("gọi lại anh nhé", all), 0, []).map((u) => u.name)).toEqual(["customer_profile"]);
    expect(fakeToolUses(p("gọi lại anh nhé", all), 1, [JSON.stringify(PROFILE)]).map((u) => [u.name, u.input])).toEqual([
      ["create_appointment", expect.objectContaining({ time: "15:00", type: "call" })], ["set_status", { status: "Hẹn tư vấn" }], ["add_tags", { tags: ["vip"] }],
    ]);
    expect(fakeToolUses(p("đơn hàng của anh", all), 0, [])[0].name).toBe("lookup_orders");
    expect(fakeToolUses(p("đơn hàng của anh", all.filter((n) => n !== "lookup_orders")), 0, [])[0].name).toBe("customer_profile");
    expect(fakeToolUses(p("gọi lại anh nhé", []), 0, [])).toEqual([]);
    // Vòng sau: tin cuối là kết quả công cụ → vẫn đọc đúng tin khách trước đó.
    const after = { ...p("gọi lại anh nhé", all), messages: [
      { role: "user", content: "gọi lại anh nhé" },
      { role: "assistant", content: [{ type: "tool_use", id: "t", name: "customer_profile", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: JSON.stringify(PROFILE) }] },
    ] } as unknown as Params;
    expect(fakeToolUses(after, 1, [JSON.stringify(PROFILE)]).map((u) => u.name)).toEqual(["create_appointment", "set_status", "add_tags"]);
  });
});
