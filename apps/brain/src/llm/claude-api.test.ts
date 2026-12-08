/**
 * GĐ3 bước 3: gọi Claude API cho bộ AI chat khách. Dùng client GIẢ — không gọi mạng, không tốn tiền.
 */
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { anthropicClientOptions, ClaudeChatApi, CLAUDE_CHAT_MODELS, claudeApiKeyFromEnv, DailyBudget, isOutageError, stripThinking, usageEntries, vnDay, type ClaudeCallInput, type ClaudeTool, type MessagesClient } from "./claude-api.ts";
import { costUsd, priceOf } from "./claude-pricing.ts";
import { maskPii } from "./pii-mask.ts";

type Msg = Anthropic.Beta.Messages.BetaMessage;

function reply(over: Partial<Msg> & { text?: string } = {}): Msg {
  const { text = "Dạ em chào anh ạ", ...rest } = over;
  return {
    id: "msg_1", type: "message", role: "assistant", model: CLAUDE_CHAT_MODELS.reply,
    content: [{ type: "text", text, citations: null }], stop_reason: "end_turn", stop_sequence: null, stop_details: null,
    usage: {
      input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0, cache_creation: null,
      iterations: null, server_tool_use: null, service_tier: "standard", inference_geo: null, fallback_credit: null,
    },
    ...rest,
  } as unknown as Msg;
}

function fakeClient(...results: Array<Msg | Error>) {
  const create = vi.fn(async (_body: Record<string, unknown>, _opts?: Record<string, unknown>) => {
    const r = results.shift();
    if (!r) throw new Error("hết kết quả giả");
    if (r instanceof Error) throw r;
    return r;
  });
  return { client: { beta: { messages: { create } } } as unknown as MessagesClient, create };
}

const overloaded = () => Anthropic.APIError.generate(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "Overloaded", new Headers());
const badRequest = () => Anthropic.APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message: "bad" } }, "bad", new Headers());

const input = (over: Partial<ClaudeCallInput> = {}): ClaudeCallInput => ({
  role: "reply",
  cachedSystem: ["DNA TAKI…", "Bảng giá: khoá AI 5.000.000đ. Hotline 0900 000 111"],
  dynamicSystem: "Giờ VN: 10:00. Khách: anh Minh",
  messages: [
    { role: "assistant", text: "Chào anh, TAKI xin nghe" },
    { role: "user", text: "Em ơi SĐT anh 0912 345 678, mail minh@abc.vn, stk 1903 4567 8901 23" },
  ],
  maxTokens: 2000,
  endUserKey: "conv-123",
  ...over,
});

describe("buildRequest", () => {
  const api = new ClaudeChatApi({ client: fakeClient().client });

  it("cache phần cố định ở khối CUỐI; phần động sau điểm cache; che dữ liệu trong tin + phần động, KHÔNG che phần cố định", () => {
    const r = api.buildRequest(input(), "claude-opus-5-5", true);
    if ("error" in r) throw new Error(r.error);
    const sys = r.body.system as Array<{ text: string; cache_control?: unknown }>;
    expect(sys.map((s) => s.cache_control ?? null)).toEqual([null, { type: "ephemeral", ttl: "1h" }, null]);
    expect(sys[1].text).toContain("0900 000 111"); // nội dung của TAKI giữ nguyên
    const last = r.body.messages.at(-1)!.content as string;
    expect(last).not.toMatch(/345 678|minh@abc\.vn|1903 4567/);
    expect(last).toContain("0912***678");
    expect(last).toContain("[email]");
    expect(last).toContain("[số tài khoản]");
    expect(r.masked).toMatchObject({ phone: 1, email: 1, bank: 1 });
  });

  it("sharedCachedBlocks: thêm điểm cache sau phần dùng chung (luật + DNA)", () => {
    const r = api.buildRequest(input({ cachedSystem: ["luật", "DNA", "skill A", "skill B"], sharedCachedBlocks: 2, dynamicSystem: undefined }), "m", false);
    if ("error" in r) throw new Error(r.error);
    expect((r.body.system as Array<{ cache_control?: unknown }>).map((b) => Boolean(b.cache_control))).toEqual([false, true, false, true]);
  });

  it("referenceSystem (kho tri thức, GĐ3 bước 8): sau điểm cache, trước phần đổi theo lượt, KHÔNG che số của TAKI; phần đổi theo lượt vẫn che", () => {
    const r = api.buildRequest(input({ cachedSystem: ["luật"], referenceSystem: "Hotline TAKI 0900 000 111", dynamicSystem: "Khách 0912 345 678" }), "m", false);
    if ("error" in r) throw new Error(r.error);
    const sys = r.body.system as Array<{ text: string; cache_control?: unknown }>;
    expect(sys.map((b) => [b.text.includes("0900 000 111") || b.text, Boolean(b.cache_control)])).toEqual([["luật", true], [true, false], [expect.not.stringContaining("345 678"), false]]);
  });

  it("tin đầu của shop → chèn tin người dùng mở đầu; Opus: mức thấp + fallbacks default; id hội thoại được băm", () => {
    const r = api.buildRequest(input(), "claude-opus-5-5", true);
    if ("error" in r) throw new Error(r.error);
    expect(r.body.messages[0].role).toBe("user");
    expect(r.body.messages[1]).toMatchObject({ role: "assistant" });
    expect(r.body.output_config).toEqual({ effort: "low" });
    expect(r.body).toMatchObject({ betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
    expect(r.body.metadata?.user_id).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(r.body)).not.toContain("conv-123");
  });

  it("phân loại: JSON theo schema, không fallbacks", () => {
    const schema = { type: "object", properties: { intent: { type: "string" } }, required: ["intent"], additionalProperties: false };
    const r = api.buildRequest(input({ role: "router", jsonSchema: schema }), "claude-haiku-5-5", false);
    if ("error" in r) throw new Error(r.error);
    expect(r.body.output_config).toEqual({ effort: "low", format: { type: "json_schema", schema } });
    expect(r.body).not.toHaveProperty("fallbacks");
    expect(r.body).not.toHaveProperty("betas");
  });

  it.each([
    [{ messages: [] }, "rỗng"],
    [{ messages: [{ role: "user" as const, text: "hi" }, { role: "assistant" as const, text: "dạ" }] }, "tin cuối"],
    [{ messages: [{ role: "user" as const, text: "   " }] }, "rỗng"],
    [{ maxTokens: 0 }, "maxTokens"],
  ])("dữ liệu sai %#", (over, part) => {
    const r = api.buildRequest(input(over), "m", false);
    expect("error" in r && r.error).toContain(part);
  });
});

describe("call", () => {
  it("chưa có key → no_key, không gọi gì", async () => {
    const r = await new ClaudeChatApi({ apiKey: null }).call(input());
    expect(r).toMatchObject({ ok: false, reason: "no_key", retryable: false });
  });

  it("soạn trả lời: đúng model, token + tiền (cache 1h), thời gian", async () => {
    const { client, create } = fakeClient(reply());
    let t = 1000;
    const api = new ClaudeChatApi({ client, now: () => (t += 250) });
    const r = await api.call(input());
    expect(create.mock.calls[0][0].model).toBe("claude-opus-5-5");
    expect(create.mock.calls[0][1]).toMatchObject({ timeout: 60_000, maxRetries: 1 });
    expect(r).toMatchObject({ ok: true, text: "Dạ em chào anh ạ", model: "claude-opus-5-5", refusalFallback: false, outageFallback: false });
    // 1000×4 + 200×20 + 5000×0,2 = 9000 / 1e6
    expect(r.costUsd).toBe(0.009);
    expect(r.usage).toEqual({ inputTokens: 1000, outputTokens: 200, cacheReadTokens: 5000, cacheWriteTokens: 0 });
    expect(r.latencyMs).toBe(250);
  });

  it("phân loại: Haiku, JSON đọc được; JSON hỏng → bad_output", async () => {
    const schema = { type: "object" };
    const { client, create } = fakeClient(
      reply({ model: "claude-haiku-5-5", text: '{"intent":"hoi_gia","confidence":0.92}' }),
      reply({ model: "claude-haiku-5-5", text: "không phải json" }),
    );
    const api = new ClaudeChatApi({ client });
    const ok = await api.call(input({ role: "router", jsonSchema: schema, maxTokens: 300 }));
    expect(create.mock.calls[0][0].model).toBe("claude-haiku-5-5");
    expect(create.mock.calls[0][1]).toMatchObject({ timeout: 20_000 });
    expect(ok.ok && ok.json).toEqual({ intent: "hoi_gia", confidence: 0.92 });
    expect(await api.call(input({ role: "router", jsonSchema: schema, maxTokens: 300 }))).toMatchObject({ ok: false, reason: "bad_output" });
  });

  it("model từ chối, server chạy lại trên model dự phòng → ok, ghi refusalFallback, tính tiền CẢ HAI lượt theo giá từng model", async () => {
    const msg = reply({ model: "claude-opus-5" } as Partial<Msg>);
    (msg.usage as { iterations: unknown }).iterations = [
      { type: "message", model: "claude-opus-5-5", input_tokens: 1000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
      { type: "fallback_message", model: "claude-opus-5", input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null },
    ];
    const { client } = fakeClient(msg);
    const r = await new ClaudeChatApi({ client }).call(input());
    expect(r).toMatchObject({ ok: true, refusalFallback: true, model: "claude-opus-5" });
    // 1000×4 + (1000×5 + 100×25) = 11500 / 1e6
    expect(r.costUsd).toBe(0.0115);
  });

  it("cả chuỗi từ chối → refusal (không đọc nội dung); bị cắt → max_tokens", async () => {
    const { client } = fakeClient(
      reply({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } as never, content: [] }),
      reply({ stop_reason: "max_tokens" }),
    );
    const api = new ClaudeChatApi({ client });
    expect(await api.call(input())).toMatchObject({ ok: false, reason: "refusal", detail: "cyber" });
    expect(await api.call(input())).toMatchObject({ ok: false, reason: "max_tokens" });
  });

  it("model chính quá tải (529) → thử MỘT lần trên Sonnet 5.5, không kèm fallbacks", async () => {
    const { client, create } = fakeClient(overloaded(), reply({ model: "claude-sonnet-5-5" }));
    const r = await new ClaudeChatApi({ client }).call(input());
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][0]).toMatchObject({ model: "claude-sonnet-5-5" });
    expect(create.mock.calls[1][0]).not.toHaveProperty("fallbacks");
    expect(r).toMatchObject({ ok: true, outageFallback: true, model: "claude-sonnet-5-5" });
  });

  it("dự phòng cũng lỗi → error, retryable; lỗi cấu hình (400) → KHÔNG đổi model", async () => {
    const a = fakeClient(overloaded(), new Anthropic.APIConnectionError({ message: "down" }));
    expect(await new ClaudeChatApi({ client: a.client }).call(input())).toMatchObject({ ok: false, reason: "error", detail: "connection", retryable: true, outageFallback: true });
    const b = fakeClient(badRequest());
    expect(await new ClaudeChatApi({ client: b.client }).call(input())).toMatchObject({ ok: false, reason: "error", detail: "http_400", retryable: false });
    expect(b.create).toHaveBeenCalledTimes(1);
  });

  it("trần ngày: hết tiền → budget, không gọi model; tiền thật cộng dồn sau mỗi lượt", async () => {
    const { client, create } = fakeClient(reply(), reply());
    const budget = new DailyBudget({ capUsd: () => 0.1, loadSpentToday: async () => 0.005, now: () => Date.parse("2026-12-08T03:00:00Z") });
    const api = new ClaudeChatApi({ client, budget });
    expect((await api.call(input())).ok).toBe(true);
    expect(budget.snapshot()).toMatchObject({ day: "2026-12-08", spentUsd: 0.014, pendingUsd: 0 });
    const tight = new DailyBudget({ capUsd: () => 0.05, loadSpentToday: async () => 0 });
    expect(await new ClaudeChatApi({ client, budget: tight }).call(input())).toMatchObject({ ok: false, reason: "budget" });
    expect(create).toHaveBeenCalledTimes(1);
    // trần riêng của lượt (theo tổ chức) thay trần chung
    const c2 = fakeClient(reply());
    const general = new DailyBudget({ capUsd: () => 100 });
    expect(await new ClaudeChatApi({ client: c2.client, budget: general }).call(input({ budget: tight }))).toMatchObject({ reason: "budget" });
  });
});

describe("vòng công cụ (GĐ3 bước 9)", () => {
  const TOOLS: ClaudeTool[] = [
    { name: "customer_profile", description: "xem hồ sơ", input_schema: { type: "object", properties: {} } },
    { name: "handoff", description: "chuyển người", input_schema: { type: "object", properties: { note: { type: "string" } } } },
  ];
  const toolUse = (uses: Array<{ id: string; name: string; input?: unknown }>, model: string = CLAUDE_CHAT_MODELS.reply) => reply({
    model,
    stop_reason: "tool_use",
    content: [
      { type: "thinking", thinking: "nghĩ", signature: "sig" },
      ...uses.map((u) => ({ type: "tool_use", id: u.id, name: u.name, input: u.input ?? {}, caller: { type: "direct" } })),
    ] as unknown as Msg["content"],
  });
  type Body = { tools?: unknown[]; tool_choice?: unknown; messages: Array<{ role: string; content: unknown }>; model: string; fallbacks?: unknown };
  const bodyOf = (create: ReturnType<typeof fakeClient>["create"], i: number) => create.mock.calls[i][0] as unknown as Body;

  it("gọi công cụ → gửi lại NGUYÊN nội dung model (cả khối suy nghĩ) + tool_result; che dữ liệu khi mask; cộng dồn token/tiền", async () => {
    const { client, create } = fakeClient(toolUse([{ id: "t1", name: "customer_profile" }]), reply({ text: "Dạ em đã xem ạ" }));
    const runTool = vi.fn(async () => ({ text: '{"phone":"0912 345 678"}', mask: true }));
    const r = await new ClaudeChatApi({ client }).call(input({ tools: TOOLS, runTool }));
    expect(r.ok && r.text).toBe("Dạ em đã xem ạ");
    expect(runTool).toHaveBeenCalledWith("customer_profile", {});
    expect(create).toHaveBeenCalledTimes(2);
    const b1 = bodyOf(create, 0), b2 = bodyOf(create, 1);
    expect(b1.tools).toHaveLength(2);
    expect(b2.tools).toEqual(b1.tools); // công cụ giữ nguyên giữa các vòng (cache)
    const [asst, res] = b2.messages.slice(-2);
    expect(asst.role).toBe("assistant");
    expect((asst.content as Array<{ type: string }>).map((c) => c.type)).toEqual(["thinking", "tool_use"]);
    expect(res).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: '{"phone":"0912***678"}' }] });
    expect(r.requests).toBe(2);
    expect(r.toolCalls).toEqual([{ name: "customer_profile", isError: false }]);
    expect(r.usage.inputTokens).toBe(2000);
    expect(r.masked.phone).toBeGreaterThanOrEqual(2);
    expect(r.costUsd).toBeCloseTo(costUsd([...usageEntries(reply(), CLAUDE_CHAT_MODELS.reply, "1h"), ...usageEntries(reply(), CLAUDE_CHAT_MODELS.reply, "1h")]).usd, 8);
  });

  it("công cụ báo lỗi → is_error cho model; stop (chuyển người) → dừng vòng, không gọi model nữa", async () => {
    const { client, create } = fakeClient(
      toolUse([{ id: "t1", name: "customer_profile" }]),
      toolUse([{ id: "t2", name: "handoff", input: { note: "khách cần người" } }, { id: "t3", name: "customer_profile" }]),
    );
    const runTool = vi.fn(async (name: string) => (name === "handoff" ? { text: "ok", stop: true } : { text: "không có quyền", isError: true }));
    const r = await new ClaudeChatApi({ client }).call(input({ tools: TOOLS, runTool }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.stoppedBy).toBe("handoff");
    expect(r.text).toBe("");
    expect(create).toHaveBeenCalledTimes(2);
    expect(runTool).toHaveBeenCalledTimes(2); // t3 sau khi dừng: không chạy
    expect(bodyOf(create, 1).messages.at(-1)!.content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "không có quyền", is_error: true }]);
  });

  it("hết số vòng → lời gọi cuối ép tool_choice none; quá số lần công cụ → báo lỗi, không chạy", async () => {
    const { client, create } = fakeClient(
      toolUse([{ id: "a", name: "customer_profile" }, { id: "b", name: "customer_profile" }]),
      reply({ text: "xong" }),
    );
    const runTool = vi.fn(async () => ({ text: "hồ sơ" }));
    const r = await new ClaudeChatApi({ client }).call(input({ tools: TOOLS, runTool, maxToolRounds: 1, maxToolCalls: 1 }));
    expect(r.ok && r.text).toBe("xong");
    expect(runTool).toHaveBeenCalledTimes(1);
    expect(r.toolCalls).toEqual([{ name: "customer_profile", isError: false }, { name: "customer_profile", isError: true, limited: true }]);
    expect(bodyOf(create, 0).tool_choice).toBeUndefined();
    expect(bodyOf(create, 1).tool_choice).toEqual({ type: "none" });
  });

  it("vòng cuối model vẫn đòi công cụ → bad_output; không truyền runTool → không gửi tools, tool_use là lỗi", async () => {
    const a = fakeClient(toolUse([{ id: "a", name: "customer_profile" }]), toolUse([{ id: "b", name: "customer_profile" }]));
    const r = await new ClaudeChatApi({ client: a.client }).call(input({ tools: TOOLS, runTool: async () => ({ text: "x" }), maxToolRounds: 1 }));
    expect(r.ok ? "" : r.reason).toBe("bad_output");
    const b = fakeClient(toolUse([{ id: "a", name: "customer_profile" }]));
    const r2 = await new ClaudeChatApi({ client: b.client }).call(input());
    expect(bodyOf(b.create, 0).tools).toBeUndefined();
    expect(r2.ok ? "" : r2.detail).toBe("stop_reason=tool_use");
  });

  it("model chính quá tải giữa vòng → đổi hẳn sang Sonnet cho phần còn lại, bỏ khối suy nghĩ của Opus", async () => {
    const { client, create } = fakeClient(toolUse([{ id: "t1", name: "customer_profile" }]), overloaded(), reply({ model: CLAUDE_CHAT_MODELS.outage, text: "ok" }));
    const r = await new ClaudeChatApi({ client }).call(input({ tools: TOOLS, runTool: async () => ({ text: "hồ sơ" }) }));
    expect(r.ok && r.text).toBe("ok");
    expect(r.outageFallback).toBe(true);
    const last = bodyOf(create, 2);
    expect(last.model).toBe(CLAUDE_CHAT_MODELS.outage);
    expect(last.fallbacks).toBeUndefined();
    const asst = last.messages.find((m) => m.role === "assistant" && Array.isArray(m.content))!;
    expect((asst.content as Array<{ type: string }>).map((c) => c.type)).toEqual(["tool_use"]);
    expect(stripThinking([{ role: "user", content: "x" }])).toEqual([{ role: "user", content: "x" }]);
  });

  it("trần ngày giữ chỗ theo từng vòng: hết tiền giữa vòng → budget, đã tiêu vẫn tính", async () => {
    const budget = new DailyBudget({ capUsd: () => 0.1 });
    const big = { ...reply().usage, input_tokens: 2_000_000 };
    const first = toolUse([{ id: "t1", name: "customer_profile" }]);
    (first as { usage: unknown }).usage = big;
    const c2 = fakeClient(first, reply());
    const r = await new ClaudeChatApi({ client: c2.client, budget }).call(input({ tools: TOOLS, runTool: async () => ({ text: "x" }) }));
    expect(r.ok ? "" : r.reason).toBe("budget");
    expect(r.costUsd).toBeGreaterThan(0.1);
    expect(c2.create).toHaveBeenCalledTimes(1);
  });

  it("công cụ ném lỗi hạ tầng → call() ném theo (để lượt chạy lại)", async () => {
    const { client } = fakeClient(toolUse([{ id: "t1", name: "customer_profile" }]));
    await expect(new ClaudeChatApi({ client }).call(input({ tools: TOOLS, runTool: async () => { throw new Error("CRM sập"); } }))).rejects.toThrow("CRM sập");
  });
});

describe("DailyBudget", () => {
  it("giữ chỗ cho lượt đang chạy (nhiều lượt song song không vượt trần); qua ngày VN thì về 0", async () => {
    let now = Date.parse("2026-12-08T16:59:00Z"); // 23:59 VN
    const load = vi.fn(async () => 0.9);
    const b = new DailyBudget({ capUsd: () => 1, loadSpentToday: load, now: () => now });
    const h1 = await b.reserve(0.08);
    expect(h1).not.toBeNull();
    expect(await b.reserve(0.08)).toBeNull(); // 0,9 + 0,08 + 0,08 > 1
    h1!.release(0.01);
    h1!.release(5); // gọi lại không cộng thêm
    expect(b.snapshot().spentUsd).toBe(0.91);
    now = Date.parse("2026-12-08T17:01:00Z"); // 00:01 VN ngày mới
    load.mockResolvedValueOnce(0);
    expect(await b.reserve(0.08)).not.toBeNull();
    expect(b.snapshot()).toMatchObject({ day: "2026-12-09", spentUsd: 0 });
  });

  it("trần 0 = không cho gọi; đọc DB lỗi → coi như 0 đã tiêu (vẫn có trần trong process)", async () => {
    expect(await new DailyBudget({ capUsd: () => 0 }).reserve(0.001)).toBeNull();
    const b = new DailyBudget({ capUsd: () => 1, loadSpentToday: async () => { throw new Error("db"); } });
    expect(await b.reserve(0.5)).not.toBeNull();
  });

  it("vnDay theo UTC+7", () => {
    expect(vnDay(Date.parse("2026-12-08T16:59:59Z"))).toBe("2026-12-08");
    expect(vnDay(Date.parse("2026-12-08T17:00:00Z"))).toBe("2026-12-09");
  });
});

describe("giá + usage", () => {
  it("bảng giá: khớp tiền tố; Haiku > 100K token đầu vào đắt hơn; model lạ = giá đắt, đánh dấu", () => {
    expect(priceOf("claude-opus-5-5").price.input).toBe(4);
    expect(priceOf("claude-opus-5-5-20261201").price.input).toBe(4);
    expect(priceOf("claude-haiku-5-5", 50_000).price.input).toBe(0.1);
    expect(priceOf("claude-haiku-5-5", 150_000).price.input).toBe(0.5);
    expect(priceOf("claude-xyz")).toMatchObject({ known: false, price: { input: 5, output: 25 } });
    expect(costUsd([{ model: "claude-xyz", inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0 }]).allKnown).toBe(false);
  });

  it("ghi cache: tách 5 phút / 1 giờ khi API có chi tiết, không có thì theo TTL đã đặt", () => {
    const m = reply();
    m.usage.cache_creation_input_tokens = 2000;
    expect(usageEntries(m, "claude-opus-5-5", "1h")[0]).toMatchObject({ cacheWrite1hTokens: 2000, cacheWrite5mTokens: 0 });
    m.usage.cache_creation = { ephemeral_5m_input_tokens: 500, ephemeral_1h_input_tokens: 1500 } as never;
    expect(usageEntries(m, "claude-opus-5-5", "1h")[0]).toMatchObject({ cacheWrite1hTokens: 1500, cacheWrite5mTokens: 500 });
    // Opus 5.5 ghi 1h = 8 USD/MTok, 5m = 5 → 1500×8 + 500×5 = 14500 (+ 9000 phần thường)
    expect(costUsd(usageEntries(m, "claude-opus-5-5", "1h")).usd).toBe(0.0235);
  });
});

describe("lỗi + key", () => {
  it("lỗi đáng đổi model", () => {
    expect(isOutageError(overloaded())).toBe(true);
    expect(isOutageError(Anthropic.APIError.generate(429, undefined, "rl", new Headers()))).toBe(true);
    expect(isOutageError(new Anthropic.APIConnectionTimeoutError())).toBe(true);
    expect(isOutageError(badRequest())).toBe(false);
    expect(isOutageError(Anthropic.APIError.generate(401, undefined, "auth", new Headers()))).toBe(false);
    expect(isOutageError(new Anthropic.APIUserAbortError())).toBe(false);
    expect(isOutageError(new Error("x"))).toBe(false);
  });

  it("key riêng TAKI_CLAUDE_API_KEY — KHÔNG đọc ANTHROPIC_API_KEY (để Claude CLI không đổi sang tính tiền API)", () => {
    expect(claudeApiKeyFromEnv({ ANTHROPIC_API_KEY: "sk-x" })).toBeNull();
    expect(claudeApiKeyFromEnv({ TAKI_CLAUDE_API_KEY: "  " })).toBeNull();
    expect(claudeApiKeyFromEnv({ TAKI_CLAUDE_API_KEY: "sk-y" })).toBe("sk-y");
  });

  it("SDK chốt địa chỉ + không đọc ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN của môi trường", () => {
    const env = { ANTHROPIC_BASE_URL: "http://127.0.0.1:1/proxy", ANTHROPIC_AUTH_TOKEN: "tok" };
    expect(anthropicClientOptions("sk-y", env)).toEqual({ apiKey: "sk-y", authToken: null, baseURL: "https://api.anthropic.com" });
    expect(anthropicClientOptions("sk-y", { TAKI_CLAUDE_BASE_URL: "http://127.0.0.1:8080" }).baseURL).toBe("http://127.0.0.1:8080");
  });
});

describe("maskPii", () => {
  it.each([
    ["anh gọi 0912345678 nhé", /0912\*\*\*678/, { phone: 1 }],
    ["+84 912 345 678", /\*\*\*678/, { phone: 1 }],
    ["mail Minh.Nguyen@Taki.vn ạ", /\[email\]/, { email: 1 }],
    ["STK: 1903 4567 8901 23 Techcombank", /STK: \[số tài khoản\] Techcombank/, { bank: 1 }],
    ["số tài khoản của em là 0011004455667", /\[số tài khoản\]/, { bank: 1 }],
    ["thẻ 4111 1111 1111 1111", /thẻ \[số tài khoản\]/, { bank: 1 }],
    ["mã OTP là 482913", /OTP là \[mã OTP\]/, { otp: 1 }],
    ["mã xác nhận: 5521", /\[mã OTP\]/, { otp: 1 }],
  ])("%s", (text, re, counts) => {
    const r = maskPii(text);
    expect(r.text).toMatch(re);
    expect(r.counts).toMatchObject(counts);
  });

  it("giữ nguyên giá tiền, ngày, số lượng", () => {
    const t = "Khoá 5.000.000đ, học 14/12/2026, lớp 30 người, giảm 1,5 triệu";
    expect(maskPii(t)).toEqual({ text: t, counts: { phone: 0, email: 0, bank: 0, otp: 0 } });
  });
});

describe("SDK thật ↔ máy chủ giả trên 127.0.0.1 (không ra Internet)", () => {
  it("gửi đúng: header beta fallback, x-api-key, body có fallbacks + cache_control, KHÔNG có betas trong body", async () => {
    const { createServer } = await import("node:http");
    const seen: { headers?: Record<string, unknown>; body?: Record<string, unknown>; path?: string } = {};
    const server = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        seen.headers = req.headers;
        seen.path = req.url;
        seen.body = JSON.parse(raw);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(reply()));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;
    try {
      const sdk = new Anthropic({ apiKey: "sk-test-local", baseURL: `http://127.0.0.1:${port}` });
      const r = await new ClaudeChatApi({ client: sdk }).call(input());
      expect(r).toMatchObject({ ok: true, text: "Dạ em chào anh ạ" });
      expect(seen.path).toMatch(/^\/v1\/messages/);
      expect(seen.headers?.["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
      expect(seen.headers?.authorization).toBe("Bearer sk-test-local");
      expect(seen.body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "low" } });
      expect(seen.body).not.toHaveProperty("betas");
      expect(JSON.stringify(seen.body)).not.toContain("sk-test-local");
      expect(JSON.stringify(seen.body)).not.toContain("345 678");
    } finally {
      server.close();
    }
  });
});
