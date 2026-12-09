/**
 * GĐ3 bước 4 — bộ AI chat khách: phần thuần + một lượt đầy đủ với ZL CRM giả và model giả. Không mạng, không tốn tiền.
 * Phần hàng đợi thật (Redis tạm): queue.redis.test.ts.
 */
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { parseAgentRunInput } from "@opc/channel-sdk/agent";
import { ClaudeChatApi, type MessagesClient } from "./llm/claude-api.ts";
import { cleanFacts, parseClassification } from "./classify.ts";
import { CrmError, createCrmClient } from "./crm-client.ts";
import { ctx, fakeCrm, NOW } from "./test-fixtures.ts";
import type { AgentContext } from "@opc/channel-sdk/agent";
import { createFakeMessagesClient, fakeClassify, fakeReply } from "./fake-model.ts";
import { BudgetBook, citeSources, orderValueOf, RetryableTurnError, runIdFor, runTurn, type TurnDeps } from "./pipeline.ts";
import { BASE_RULES, baseRules, brandOf, brandVoiceBlock, dynamicContext, examplesBlock, knowledgeBlock, knowledgeQuery, lessonsBlock, precheck, toTurns } from "./prompt.ts";
import { intakeToTurn } from "./queue.ts";
import { asksForHumanDirectly, handoffSummary, routeFor } from "./routes.ts";
import { SkillLibrary, stripFrontmatter } from "./skills.ts";

/** Client model: router trả JSON phân loại theo `cls`, reply trả `replyText`; hoặc lỗi theo thứ tự. */
function scriptedClient(opts: { cls?: Record<string, unknown>; replyText?: string; errors?: Array<Error | null>; refusal?: "router" | "reply" } = {}) {
  const fake = createFakeMessagesClient();
  const calls: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming[] = [];
  const errors = [...(opts.errors ?? [])];
  const client: MessagesClient = {
    beta: {
      messages: {
        async create(p) {
          calls.push(p);
          const e = errors.shift();
          if (e) throw e;
          const isRouter = Boolean(p.output_config?.format);
          const m = await fake.beta.messages.create(p);
          if (opts.refusal === (isRouter ? "router" : "reply")) return { ...m, content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } } as never;
          if (isRouter && opts.cls) return { ...m, content: [{ type: "text", text: JSON.stringify({ ...fakeClassify(""), ...opts.cls }), citations: null }] } as never;
          if (!isRouter && opts.replyText !== undefined) return { ...m, content: [{ type: "text", text: opts.replyText, citations: null }] } as never;
          return m;
        },
      },
    },
  };
  return { client, calls };
}

function deps(c: AgentContext | Error, model = scriptedClient(), over: Partial<TurnDeps> = {}) {
  const crm = fakeCrm(c);
  const d: TurnDeps = {
    crm,
    claude: new ClaudeChatApi({ client: model.client }),
    budgets: new BudgetBook(async () => 0, () => NOW.getTime()),
    skills: new SkillLibrary(),
    now: () => NOW,
    ...over,
  };
  return { d, crm, calls: model.calls };
}

const JOB = { conversationId: "conv-1", messageId: "m2", orgId: "org-1" };
const overloaded = () => Anthropic.APIError.generate(529, { type: "error", error: { type: "overloaded_error", message: "x" } }, "x", new Headers());

describe("kiểm trước (precheck)", () => {
  it.each([
    ["AI tắt", ctx({ policy: { enabled: false } }), { go: false, record: false, reason: "ai_off" }],
    ["nhóm", ctx({ conversation: { threadType: "group" } }), { go: false, record: false, reason: "group" }],
    ["chưa có tin khách", ctx({ messages: [{ id: "o", direction: "outbound", origin: "human", contentType: "text", text: "hi", sentAt: "2026-12-08T01:00:00.000Z" }] }), { go: false, record: false, reason: "no_inbound" }],
    ["đã trả lời sau tin khách", ctx({ messages: [{ id: "i", direction: "inbound", origin: "contact", contentType: "text", text: "?", sentAt: "2026-12-08T01:00:00.000Z" }, { id: "o", direction: "outbound", origin: "ai", contentType: "text", text: "dạ", sentAt: "2026-12-08T01:01:00.000Z" }] }), { go: false, record: false, reason: "answered" }],
    ["nhân viên đang lo", ctx({ conversation: { handledBy: "human" } }), { go: false, record: true, reason: "human_handling" }],
    ["đang chờ người", ctx({ openHandoff: { id: "h1", reason: "complaint", createdAt: NOW.toISOString() } }), { go: false, record: true, reason: "open_handoff" }],
    ["nhân viên vừa trả lời tay 10 phút trước", ctx({ messages: [{ id: "o", direction: "outbound", origin: "human", contentType: "text", text: "dạ", sentAt: "2026-12-08T02:50:00.000Z" }, { id: "i", direction: "inbound", origin: "contact", contentType: "text", text: "?", sentAt: "2026-12-08T02:59:00.000Z" }] }), { go: false, record: true, reason: "human_hold" }],
    ["Lô 10: nhân viên gửi nguyên văn nháp AI 10 phút trước → không giữ im", ctx({ messages: [{ id: "o", direction: "outbound", origin: "human", agentRunId: "run-1", contentType: "text", text: "dạ", sentAt: "2026-12-08T02:50:00.000Z" }, { id: "i", direction: "inbound", origin: "contact", contentType: "text", text: "?", sentAt: "2026-12-08T02:59:00.000Z" }] }), { go: true }],
    ["xong (done) mà khách nhắn lại → AI làm tiếp", ctx({ conversation: { handledBy: "done" } }), { go: true }],
    ["bình thường", ctx(), { go: true }],
  ])("%s", (_n, c, want) => {
    expect(precheck(c, NOW)).toEqual(want);
  });
});

describe("phân loại + chọn đường", () => {
  const base = { intent: "hoi_gia", urgency: "binh_thuong", sentiment: "trung_tinh", wantsHuman: false, asksIfBot: false, confidence: 0.9, summary: "hỏi giá" };
  it("kẹp độ tự tin, cắt tóm tắt; sai schema → null", () => {
    expect(parseClassification({ ...base, confidence: 3, summary: ` ${"x".repeat(300)} ` })).toMatchObject({ confidence: 1, summary: "x".repeat(200) });
    expect(parseClassification({ ...base, intent: "mua_nha" })).toBeNull();
    expect(parseClassification("abc")).toBeNull();
  });
  it.each([
    [{}, { action: "compose", agent: "sales", skills: ["abs-sales-agent"] }],
    [{ intent: "phan_doi" }, { action: "compose", skills: ["objection-handler-ai-sales", "abs-sales-agent"] }],
    [{ intent: "chao_hoi" }, { action: "compose", skills: ["lead-qualifier-taki"] }],
    [{ intent: "sau_ban" }, { action: "compose", agent: "support", skills: [] }],
    [{ wantsHuman: true }, { action: "handoff", reason: "customer_request" }],
    [{ intent: "khieu_nai" }, { action: "handoff", reason: "complaint" }],
    [{ sentiment: "tieu_cuc", urgency: "gap" }, { action: "handoff", reason: "negative_sentiment" }],
    [{ confidence: 0.2 }, { action: "handoff", reason: "low_confidence" }],
    [{ intent: "spam", wantsHuman: true }, { action: "skip", reason: "spam" }],
    [{ intent: "noi_bo" }, { action: "skip", reason: "internal" }],
  ])("%o", (over, want) => {
    expect(routeFor(parseClassification({ ...base, ...over })!)).toMatchObject(want);
  });
});

describe("prompt", () => {
  it("luật nền: phải nhận là AI khi bị hỏi thẳng; không chứa gì đổi theo lượt", () => {
    expect(BASE_RULES).toContain("em là trợ lý AI của TAKI");
    expect(BASE_RULES).toContain("Không bao giờ nhận mình là người");
    expect(BASE_RULES).not.toMatch(/\d{1,2}:\d{2}|2026/);
  });
  it("lịch sử → lượt hội thoại; tin không chữ được mô tả; giới hạn số tin", () => {
    const c = ctx({ messages: [
      { id: "a", direction: "inbound", origin: "contact", contentType: "image", text: "chuyển khoản.jpg", sentAt: "2026-12-08T01:00:00.000Z" },
      { id: "b", direction: "outbound", origin: "ai", contentType: "text", text: "Dạ em nhận", sentAt: "2026-12-08T01:01:00.000Z" },
      { id: "c", direction: "inbound", origin: "contact", contentType: "sticker", sentAt: "2026-12-08T01:02:00.000Z" },
    ] });
    expect(toTurns(c.messages, 10)).toEqual([
      { role: "user", text: "[khách gửi ảnh: chuyển khoản.jpg]" },
      { role: "assistant", text: "Dạ em nhận" },
      { role: "user", text: "[khách gửi sticker]" },
    ]);
    expect(toTurns(c.messages, 1)).toHaveLength(1);
  });
  it("phần động: kênh, giờ VN, khách, ý định, nhắc nhận là AI khi khách hỏi, khách từ chối tin quảng cáo", () => {
    const c = ctx();
    const cls = parseClassification({ intent: "hoi_gia", urgency: "binh_thuong", sentiment: "trung_tinh", wantsHuman: false, asksIfBot: true, confidence: 0.9, summary: "hỏi giá" })!;
    const d = dynamicContext({ ...c, contact: { ...c.contact!, consentRevoked: true } }, cls, NOW);
    expect(d).toContain("Kênh: Messenger");
    expect(d).toContain("10:00");
    expect(d).toContain("Anh Minh");
    expect(d).toContain("zalo_personal");
    expect(d).toContain("quy tắc 3");
    expect(d).toContain("từ chối nhận tin quảng cáo");
  });
});

describe("skill", () => {
  const lib = new SkillLibrary();
  it("đọc DNA + skill thật trong assets; giữ nguyên giữa các lần (cache prompt)", () => {
    const dna = lib.get("taki-dna");
    expect(dna?.text).toMatch(/^# Tài liệu: taki-dna/);
    expect(dna?.text).not.toMatch(/^---\s*\nname:/m); // frontmatter đã bỏ (dấu --- trong thân bài là đường kẻ, giữ)
    expect(new SkillLibrary().get("taki-dna")?.text).toBe(dna?.text);
    for (const s of ["abs-sales-agent", "objection-handler-ai-sales", "lead-qualifier-taki"]) expect(lib.get(s), s).not.toBeNull();
  });
  it("tên lạ / thoát thư mục → null", () => {
    expect(lib.get("khong-co-skill-nay")).toBeNull();
    expect(lib.get("../secrets")).toBeNull();
  });
  it("bỏ frontmatter", () => {
    expect(stripFrontmatter("---\nname: x\n---\nNội dung")).toBe("Nội dung");
    expect(stripFrontmatter("Không có")).toBe("Không có");
  });
});

describe("id lượt + nhận tin từ bus", () => {
  it("id lượt: uuid cố định theo (hội thoại, tin) — ZL CRM nhận (khớp regex uuid)", () => {
    const a = runIdFor("conv-1", "m2");
    expect(a).toBe(runIdFor("conv-1", "m2"));
    expect(a).not.toBe(runIdFor("conv-1", "m3"));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  const msg = (over: Record<string, unknown> = {}) => ({
    id: "x", orgId: "org-1", channelType: "messenger", channelAccountId: "ca-1", externalThreadId: "t", externalMessageId: "e1",
    direction: "inbound", origin: "contact", sender: { externalId: "u" }, threadType: "direct", contentType: "text", text: "hi",
    attachments: [], sentAt: "2026-12-08T02:59:00.000Z", historical: false, crm: { conversationId: "conv-1", messageId: "m2" }, raw: null, ...over,
  });
  it.each([
    ["tin khách 1-1", msg(), { conversationId: "conv-1", messageId: "m2", orgId: "org-1", sentAt: "2026-12-08T02:59:00.000Z" }],
    ["nhóm (AI nhóm cũ lo)", msg({ threadType: "group" }), null],
    ["tin lịch sử", msg({ historical: true }), null],
    ["tin ra", msg({ direction: "outbound", origin: "human" }), null],
    ["chưa có hội thoại ZL CRM", msg({ crm: undefined }), null],
    ["sai hợp đồng", { foo: 1 }, null],
  ])("%s", (_n, data, want) => {
    expect(intakeToTurn(data)).toEqual(want);
  });
});

describe("một lượt đầy đủ (ZL CRM giả + model giả)", () => {
  it("Lô 11: tổ chức có DNA riêng → luật nền, bộ phân loại, khối DNA theo thương hiệu đó; không còn chữ TAKI", async () => {
    const dna = { version: 3, brandName: "Spa Hoa Mai", brief: "spa chăm sóc da tại Hà Nội", text: "## Giới thiệu\nSpa Hoa Mai chăm sóc da mặt." };
    const { d, calls, crm } = deps(ctx({ policy: { dna } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted" });
    const routerSys = (calls[0].system as Array<{ text: string }>).map((x) => x.text).join("\n");
    expect(routerSys).toContain("tin nhắn khách hàng của Spa Hoa Mai (spa chăm sóc da tại Hà Nội)");
    const sys = (calls[1].system as Array<{ text: string }>).map((x) => x.text);
    expect(sys[0]).toBe(baseRules({ name: "Spa Hoa Mai", short: "Spa Hoa Mai" }));
    expect(sys[0]).toContain("em là trợ lý AI của Spa Hoa Mai");
    expect(sys[1]).toMatch(/^# DNA doanh nghiệp Spa Hoa Mai \(chủ doanh nghiệp đã duyệt, phiên bản 3\)/);
    // Không nạp kịch bản bán hàng riêng của TAKI cho doanh nghiệp khác
    expect(sys.join("\n")).not.toMatch(/taki-dna|TAKI Academy|abs-sales-agent/);
    expect(crm.runs[0]!.agent).toBe("sales");
    // Chưa có DNA → y như cũ (TAKI)
    expect(baseRules()).toBe(BASE_RULES);
    expect(brandOf({ dna: null })).toEqual({ name: "TAKI Academy", short: "TAKI" });
    expect(brandOf({ dna: { ...dna, brandName: "  A<b>`c  " } }).name).toBe("Abc");
  });

  it("bình thường: phân loại Haiku → soạn Opus với DNA + skill → ghi nháp (chạy bóng), che SĐT, đúng hợp đồng", async () => {
    const { d, crm, calls } = deps(ctx());
    const out = await runTurn(JOB, d);
    expect(out).toMatchObject({ status: "drafted", recorded: "created", runId: runIdFor("conv-1", "m2") });
    expect(calls.map((c) => c.model)).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
    const reply = calls[1];
    const sys = reply.system as Array<{ text: string; cache_control?: unknown }>;
    expect(sys[0].text).toBe(BASE_RULES);
    expect(sys[1].text).toMatch(/^# Tài liệu: taki-dna/);
    expect(sys[2].text).toMatch(/^# Tài liệu: abs-sales-agent/);
    expect(sys.map((s) => Boolean(s.cache_control))).toEqual([false, true, true, false]);
    expect(JSON.stringify(calls)).not.toContain("345 678");

    const run = crm.runs[0];
    expect(parseAgentRunInput(run).ok).toBe(true);
    expect(run).toMatchObject({ status: "drafted", agent: "sales:abs-sales-agent", intent: "hoi_gia", shadow: true, messageId: "m2", model: "claude-opus-5-5" });
    expect(run.draftText).toContain("trợ lý AI của TAKI");
    expect(run.guardrailHits).toContainEqual(expect.objectContaining({ rule: "pii_mask", action: "rewrite" }));
    expect(run.costUsd).toBeGreaterThan(0);
    expect(out.costUsd).toBe(run.costUsd);
  });

  it("chạy lại cùng tin (job thử lại) → ZL CRM trả trùng, không ghi lần hai", async () => {
    const { d, crm } = deps(ctx());
    await runTurn(JOB, d);
    expect((await runTurn(JOB, d)).recorded).toBe("duplicate");
    expect(crm.runs).toHaveLength(1);
  });

  it("AI tắt / nhóm / đã trả lời → không gọi model, không ghi", async () => {
    for (const c of [ctx({ policy: { enabled: false } }), ctx({ conversation: { threadType: "group" } })]) {
      const { d, crm, calls } = deps(c);
      expect(await runTurn(JOB, d)).toMatchObject({ status: "off", recorded: "no" });
      expect(calls).toHaveLength(0);
      expect(crm.runs).toHaveLength(0);
    }
  });

  it("nhân viên đang lo → ghi 'skipped', không gọi model", async () => {
    const { d, crm, calls } = deps(ctx({ conversation: { handledBy: "human" } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "skipped", reason: "human_handling" });
    expect(calls).toHaveLength(0);
    expect(crm.runs[0]).toMatchObject({ status: "skipped", agent: "router", guardrailHits: [{ rule: "skip", action: "block", detail: "human_handling" }] });
  });

  it("khách đòi gặp người → chuyển người sau phân loại, không soạn", async () => {
    const { d, crm, calls } = deps(ctx(), scriptedClient({ cls: { wantsHuman: true } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "customer_request" });
    expect(calls).toHaveLength(1);
    expect(crm.runs[0]).toMatchObject({ status: "handoff", agent: "router", model: "claude-haiku-5-5" });
    expect(crm.runs[0].draftText).toBeUndefined();
  });

  it("spam → bỏ qua", async () => {
    const { d, crm } = deps(ctx(), scriptedClient({ cls: { intent: "spam" } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "skipped", reason: "spam" });
    expect(crm.runs[0].status).toBe("skipped");
  });

  it("phân loại lỗi cả model chính lẫn dự phòng → chuyển người (ai_error), vẫn ghi lượt", async () => {
    const { d, crm } = deps(ctx(), scriptedClient({ errors: [overloaded(), overloaded()] }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "ai_error" });
    expect(crm.runs[0].guardrailHits).toContainEqual({ rule: "model", action: "block", detail: "router:error:http_529" });
  });

  it("soạn bị từ chối → chuyển người (guardrail); soạn quá dài → chặn", async () => {
    const a = deps(ctx(), scriptedClient({ refusal: "reply" }));
    expect(await runTurn(JOB, a.d)).toMatchObject({ status: "handoff", reason: "guardrail" });
    const b = deps(ctx(), scriptedClient({ replyText: "x".repeat(2001) }));
    expect(await runTurn(JOB, b.d)).toMatchObject({ status: "blocked", reason: "length" });
    expect(b.crm.runs[0].guardrailHits).toContainEqual({ rule: "length", action: "block", detail: "2001>2000" });
  });

  it("hết trần ngày → chuyển người (budget), không gọi model", async () => {
    const { d, crm, calls } = deps(ctx({ policy: { dailyBudgetUsd: 0 } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "budget" });
    expect(calls).toHaveLength(0);
    expect(crm.runs[0].guardrailHits).toContainEqual(expect.objectContaining({ rule: "model", detail: "router:budget:vượt trần chi tiêu ngày" }));
  });

  it("khách nhắn thêm trong lúc soạn (tin MỚI HƠN) → bỏ bản này; tin cũ hơn / cùng tin → vẫn ghi nháp", async () => {
    const newer = deps(ctx(), undefined, { latestInbound: async () => ({ messageId: "m3", sentAt: "2026-12-08T02:59:30.000Z" }) });
    expect(await runTurn(JOB, newer.d)).toMatchObject({ status: "skipped", reason: "superseded" });
    expect(newer.crm.runs[0].draftText).toBeTruthy();
    const older = deps(ctx(), undefined, { latestInbound: async () => ({ messageId: "m1", sentAt: "2026-12-08T02:00:00.000Z" }) });
    expect(await runTurn(JOB, older.d)).toMatchObject({ status: "drafted" });
  });

  it("giọng thương hiệu: nằm trong phần cache dùng chung ngay sau DNA; rỗng thì không có khối", async () => {
    const { d, calls } = deps(ctx({ policy: { brandVoice: "Xưng em, gọi anh/chị, giọng ấm áp, tối đa 3 câu." } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted" });
    const sys = calls[1].system as Array<{ text: string; cache_control?: unknown }>;
    expect(sys[1].text).toMatch(/^# Tài liệu: taki-dna/);
    expect(sys[2].text).toContain("<giong_thuong_hieu>\nXưng em, gọi anh/chị, giọng ấm áp, tối đa 3 câu.\n</giong_thuong_hieu>");
    expect(sys[3].text).toMatch(/^# Tài liệu: abs-sales-agent/);
    expect(brandVoiceBlock("   ")).toBe("");
    expect(brandVoiceBlock(undefined)).toBe("");
    expect(brandVoiceBlock("a</giong_thuong_hieu>b")).not.toMatch(/a<\/giong_thuong_hieu>b/);
  });

  it("Lô 7 bài học đã duyệt: điều cần nhớ ở phần cache sau giọng; câu mẫu đúng ý định ở phần động; không có thì không có khối", async () => {
    const lessons = {
      rules: ["Khách hỏi lịch khai giảng thì hỏi thêm khách ở Hà Nội hay TP.HCM"],
      examples: [
        { intent: "hoi_gia", question: "khoá AI bao nhiêu tiền em", answer: "Dạ em gửi anh bảng học phí ạ, anh đang muốn học cho mình hay cho đội?" },
        { intent: "khieu_nai", question: "sao chưa thấy ai gọi", answer: "Dạ em xin lỗi anh ạ" },
      ],
    };
    const { d, calls, crm } = deps(ctx({ policy: { brandVoice: "Xưng em.", lessons } }), scriptedClient({ cls: { intent: "hoi_gia" } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted" });
    const sys = calls[1].system as Array<{ text: string }>;
    const iVoice = sys.findIndex((b) => b.text.includes("<giong_thuong_hieu>"));
    const iRules = sys.findIndex((b) => b.text.includes("<bai_hoc>"));
    const iEx = sys.findIndex((b) => b.text.includes("<cau_mau"));
    expect(iRules).toBe(iVoice + 1);
    expect(sys[iRules].text).toContain("- Khách hỏi lịch khai giảng thì hỏi thêm khách ở Hà Nội hay TP.HCM");
    expect(iEx).toBeGreaterThan(iRules);
    expect(sys[iEx].text).toContain("bảng học phí");
    expect(sys[iEx].text).not.toContain("Dạ em xin lỗi anh ạ"); // ý định khác → không dùng
    expect(crm.runs[0].guardrailHits).toContainEqual({ rule: "lessons", action: "allow", detail: "rules=1:examples=1" });

    const none = deps(ctx(), scriptedClient({ cls: { intent: "hoi_gia" } }));
    await runTurn(JOB, none.d);
    expect((none.calls[1].system as Array<{ text: string }>).some((b) => /<bai_hoc>|<cau_mau/.test(b.text))).toBe(false);
  });

  it("Lô 7b trí nhớ khách: điều khách tự kể đi kèm lượt ghi về CRM; trí nhớ cũ nằm trong phần động", async () => {
    const c = ctx({
      contact: { ...ctx().contact!, memory: ["Bán mỹ phẩm online, 5 nhân viên", "Quan tâm khoá AI cho chủ doanh nghiệp"] },
      messages: [{ id: "m2", direction: "inbound", origin: "contact", contentType: "text", text: "bên em bán đồ gia dụng, học phí bao nhiêu", sentAt: "2026-12-08T02:59:00.000Z" }],
    });
    const { d, calls, crm } = deps(c);
    await runTurn(JOB, d);
    expect(crm.runs[0].customerFacts).toEqual(["Kinh doanh đồ gia dụng"]);
    const sys = (calls[1].system as Array<{ text: string }>).map((b) => b.text).join("\n");
    expect(sys).toContain("Điều khách từng kể (trí nhớ, có thể đã cũ; dùng để tư vấn sát hơn, không đọc lại nguyên văn cho khách): Bán mỹ phẩm online, 5 nhân viên; Quan tâm khoá AI cho chủ doanh nghiệp");

    const none = deps(ctx());
    await runTurn(JOB, none.d);
    expect(none.crm.runs[0].customerFacts).toBeUndefined();
  });

  it("Lô 7b: kẹp điều khách kể — tối đa 3, bỏ trùng, bỏ SĐT / email / số tài khoản / thông tin đã che", () => {
    expect(cleanFacts(["Bán mỹ phẩm", "bán mỹ phẩm", "- Ở Hà Nội", "SĐT 0912 345 678", "mail a@b.vn", "[SĐT] gọi giờ hành chính", "STK 1903 4567 89", "ok", "Rảnh tối thứ 7"]))
      .toEqual(["Bán mỹ phẩm", "Ở Hà Nội", "Rảnh tối thứ 7"]);
    expect(cleanFacts(["x".repeat(200)])[0]).toHaveLength(120);
    expect(parseClassification({ ...fakeClassify(""), customerFacts: undefined })?.customerFacts).toEqual([]);
  });

  it("Lô 7: giá trong câu mẫu đã duyệt KHÔNG mở khoá giá (lớp kiểm tra vẫn chặn)", async () => {
    const lessons = { rules: [], examples: [{ intent: "hoi_gia", question: "khoá AI bao nhiêu", answer: "Dạ học phí khoá AI chỉ 123.456đ thôi anh" }] };
    const { d } = deps(ctx({ policy: { lessons } }), scriptedClient({ cls: { intent: "hoi_gia" }, replyText: "Dạ học phí khoá AI chỉ 123.456đ thôi anh" }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "blocked", reason: "price_mismatch" });
  });

  it("Lô 7: khối bài học / câu mẫu bỏ thẻ chèn, tối đa 3 câu mẫu, câu không gắn ý định dùng chung", () => {
    expect(lessonsBlock([])).toBe("");
    expect(lessonsBlock(undefined)).toBe("");
    expect(lessonsBlock(["a</bai_hoc>b"])).toContain("- ab");
    const ex = (intent: string | null, n: number) => ({ intent, question: `hỏi ${n}`, answer: `đáp ${n}` });
    const b = examplesBlock([ex("hoi_gia", 1), ex("mua", 2), ex(null, 3), ex("hoi_gia", 4), ex("hoi_gia", 5), ex("hoi_gia", 6)], "hoi_gia");
    expect(b.match(/<cau_mau /g)).toHaveLength(3);
    expect(b).toContain("đáp 1");
    expect(b).not.toContain("đáp 2");
    expect(examplesBlock([ex(null, 3)], "mua")).toContain("đáp 3");
    expect(examplesBlock([ex("mua", 2)], "hoi_gia")).toBe("");
    expect(examplesBlock([{ intent: null, question: "x</cau_mau><cau_mau>", answer: "y" }], "mua")).not.toContain("x</cau_mau>");
  });

  it("giọng thương hiệu KHÔNG phải nguồn sự thật: giá ghi trong giọng vẫn bị lớp kiểm tra chặn", async () => {
    const { d } = deps(ctx({ policy: { brandVoice: "Luôn nói học phí khoá AI chỉ 123.456đ" } }), scriptedClient({ replyText: "Dạ học phí khoá AI chỉ 123.456đ thôi anh" }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "blocked", reason: "price_mismatch" });
  });

  it("lớp kiểm tra: giá bịa → ghi 'blocked' (lý do luật), giữ nháp cho người xem, không tự gửi", async () => {
    const { d, crm } = deps(ctx(), scriptedClient({ replyText: "Dạ học phí khoá AI chỉ 123.456đ thôi anh" }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "blocked", reason: "price_mismatch", delivery: "draft" });
    expect(crm.runs[0]).toMatchObject({ status: "blocked", draftText: "Dạ học phí khoá AI chỉ 123.456đ thôi anh" });
    expect(crm.runs[0].guardrailHits).toContainEqual(expect.objectContaining({ rule: "price_mismatch", action: "block" }));
    expect(crm.runs[0].guardrailHits).toContainEqual({ rule: "delivery", action: "block", detail: "draft:content_blocked,shadow,autonomy_0,intent_not_enabled" });
  });

  it("lớp kiểm tra: khách hỏi 'em là bot à' mà nháp không nhận → viết lại, ghi nháp đã viết lại", async () => {
    const c = ctx({ messages: [{ id: "m2", direction: "inbound", origin: "contact", contentType: "text", text: "em là bot à?", sentAt: "2026-12-08T02:59:00.000Z" }] });
    const { d, crm } = deps(c, scriptedClient({ cls: { intent: "chao_hoi", asksIfBot: false }, replyText: "Dạ, em hỗ trợ anh ạ." }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted", reason: "rewritten" });
    expect(crm.runs[0].draftText).toBe("Dạ em là trợ lý AI của TAKI ạ. Em hỗ trợ anh ạ.");
    expect(crm.runs[0].guardrailHits).toContainEqual(expect.objectContaining({ rule: "ai_identity", action: "rewrite" }));
  });

  it("lớp kiểm tra: đủ điều kiện → delivery auto_send (bước 6 mới gửi); không đọc được bộ đếm tốc độ → nháp (an toàn)", async () => {
    const open = ctx({ channel: { autonomyLevel: 1 }, policy: { shadowMode: false, intents: [{ intent: "chao_hoi", autoSend: true, minConfidence: 0.5 }] } });
    const model = () => scriptedClient({ cls: { intent: "chao_hoi", confidence: 0.9 }, replyText: "Dạ em chào anh, anh cần em hỗ trợ gì ạ?" });
    const a = deps(open, model(), { autoSendsThisHour: async () => 3 });
    expect(await runTurn(JOB, a.d)).toMatchObject({ status: "drafted", delivery: "auto_send" });
    expect(a.crm.runs[0]).toMatchObject({ shadow: false });
    const b = deps(open, model(), { autoSendsThisHour: async () => { throw new Error("redis down"); } });
    expect(await runTurn(JOB, b.d)).toMatchObject({ status: "drafted", delivery: "draft" });
    expect(b.crm.runs[0].guardrailHits).toContainEqual({ rule: "delivery", action: "block", detail: "draft:rate_limit_account" });
  });

  it("Zalo cá nhân cấu hình sai (mức 2, không draftOnly, ý định bật) → vẫn chỉ nháp", async () => {
    const z = ctx({ conversation: { channelType: "zalo_personal" }, channel: { autonomyLevel: 2, draftOnly: false }, policy: { shadowMode: false, intents: [{ intent: "chao_hoi", autoSend: true, minConfidence: 0 }] } });
    const { d } = deps(z, scriptedClient({ cls: { intent: "chao_hoi", confidence: 1 }, replyText: "Dạ em chào anh ạ" }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted", delivery: "draft" });
  });

  describe("bước 6: nháp / tự gửi", () => {
    const open = () => ctx({ channel: { autonomyLevel: 1 }, policy: { shadowMode: false, intents: [{ intent: "chao_hoi", autoSend: true, minConfidence: 0.5 }] } });
    const model = () => scriptedClient({ cls: { intent: "chao_hoi", confidence: 0.9 }, replyText: "Dạ em chào anh, anh cần em hỗ trợ gì ạ?" });

    it("auto_send → ghi lượt (delivery=auto_send) rồi xin ZL CRM gửi; gửi được → đếm tốc độ", async () => {
      const note = vi.fn(async () => 1);
      const { d, crm } = deps(open(), model(), { noteAutoSend: note });
      expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted", delivery: "auto_send", send: "sent" });
      expect(crm.runs[0].delivery).toBe("auto_send");
      expect(crm.sendRun).toHaveBeenCalledWith(runIdFor("conv-1", "m2"));
      expect(note).toHaveBeenCalledWith("ca-1");
    });
    it("ZL CRM không cho gửi (đưa về nháp) → không đếm tốc độ", async () => {
      const note = vi.fn(async () => 1);
      const { d, crm } = deps(open(), model(), { noteAutoSend: note });
      crm.sendRun = vi.fn(async (runId: string) => ({ runId, status: "drafted" as const, reason: "outside_hours" }));
      expect(await runTurn(JOB, d)).toMatchObject({ send: "drafted" });
      expect(note).not.toHaveBeenCalled();
    });
    it("nháp (mức 0) → delivery=draft, KHÔNG xin gửi; chạy bóng → không có delivery, không xin gửi", async () => {
      const a = deps(ctx({ policy: { shadowMode: false } }), model());
      expect(await runTurn(JOB, a.d)).toMatchObject({ delivery: "draft" });
      expect(a.crm.runs[0].delivery).toBe("draft");
      expect(a.crm.sendRun).not.toHaveBeenCalled();
      const b = deps(ctx(), model());
      await runTurn(JOB, b.d);
      expect(b.crm.runs[0].delivery).toBeUndefined();
      expect(b.crm.sendRun).not.toHaveBeenCalled();
    });
    it("job chạy lại (lượt đã ghi) vẫn xin gửi — ZL CRM tự chống gửi đôi", async () => {
      const { d, crm } = deps(open(), model());
      await runTurn(JOB, d);
      crm.sendRun = vi.fn(async (runId: string) => ({ runId, status: "duplicate" as const }));
      expect(await runTurn(JOB, d)).toMatchObject({ recorded: "duplicate", send: "duplicate" });
    });
    it("xin gửi: ZL CRM 503 → thử lại cả lượt; 409 → ghi 'error', không ném", async () => {
      const a = deps(open(), model());
      a.crm.sendRun = vi.fn(async () => { throw new CrmError(503, "x", true); });
      await expect(runTurn(JOB, a.d)).rejects.toBeInstanceOf(RetryableTurnError);
      const b = deps(open(), model());
      b.crm.sendRun = vi.fn(async () => { throw new CrmError(409, "x", false); });
      expect(await runTurn(JOB, b.d)).toMatchObject({ status: "drafted", send: "error" });
    });
    it("nội dung bị chặn → không bao giờ xin gửi", async () => {
      const { d, crm } = deps(open(), scriptedClient({ cls: { intent: "chao_hoi", confidence: 0.9 }, replyText: "Học phí 123.456đ" }));
      expect(await runTurn(JOB, d)).toMatchObject({ status: "blocked" });
      expect(crm.sendRun).not.toHaveBeenCalled();
    });
  });

  it("crm-client sendRun: đúng đường dẫn, đọc kết quả; kết quả lạ → lỗi", async () => {
    const calls: string[] = [];
    const fetchOk = (async (url: string) => { calls.push(url); return new Response(JSON.stringify({ runId: "r", status: "sent", messageId: "r" }), { status: 200 }); }) as unknown as typeof fetch;
    const c = createCrmClient({ baseUrl: "http://127.0.0.1:1/", token: "t", fetch: fetchOk });
    expect(await c.sendRun("r-1")).toEqual({ runId: "r-1", status: "sent", messageId: "r" });
    expect(calls).toEqual(["http://127.0.0.1:1/api/internal/agent/runs/r-1/send"]);
    const bad = createCrmClient({ baseUrl: "http://x", token: "t", fetch: (async () => new Response(JSON.stringify({ status: "boom" }), { status: 200 })) as unknown as typeof fetch });
    await expect(bad.sendRun("r")).rejects.toMatchObject({ status: 502, retryable: false });
  });

  it("ZL CRM: 404 → bỏ; 503 → thử lại cả lượt; ghi lượt 503 → thử lại; ghi lượt 422 → bỏ (không ném)", async () => {
    expect(await runTurn(JOB, deps(new CrmError(404, "x", false)).d)).toMatchObject({ status: "off", reason: "not_found" });
    await expect(runTurn(JOB, deps(new CrmError(503, "x", true)).d)).rejects.toBeInstanceOf(RetryableTurnError);
    const a = deps(ctx());
    a.crm.createRun = vi.fn(async () => { throw new CrmError(503, "x", true); });
    await expect(runTurn(JOB, a.d)).rejects.toBeInstanceOf(RetryableTurnError);
    const b = deps(ctx());
    b.crm.createRun = vi.fn(async () => { throw new CrmError(422, "x", false); });
    expect(await runTurn(JOB, b.d)).toMatchObject({ status: "drafted", recorded: "no" });
  });
});

describe("bước 7: chuyển người", () => {
  const base = { intent: "hoi_gia", urgency: "binh_thuong", sentiment: "trung_tinh", wantsHuman: false, asksIfBot: false, confidence: 0.9, summary: "hỏi giá" };
  const cls = (over: Record<string, unknown> = {}) => parseClassification({ ...base, ...over })!;

  it("phân loại cũ thiếu trường mới → repeatedQuestion=false, orderValueVnd=0; giá trị âm / lẻ được chuẩn hoá", () => {
    expect(cls()).toMatchObject({ repeatedQuestion: false, orderValueVnd: 0 });
    expect(cls({ orderValueVnd: -5 }).orderValueVnd).toBe(0);
    expect(cls({ orderValueVnd: 1500000.6 }).orderValueVnd).toBe(1500001);
  });

  it.each([
    ["đơn ≥ ngưỡng → người", cls({ intent: "mua" }), { orderVnd: 30_000_000, orderVndLimit: 20_000_000 }, { action: "handoff", reason: "high_value_order" }],
    ["đơn dưới ngưỡng → soạn", cls({ intent: "mua" }), { orderVnd: 5_000_000, orderVndLimit: 20_000_000 }, { action: "compose" }],
    ["không đặt ngưỡng → soạn", cls({ intent: "mua" }), { orderVnd: 900_000_000, orderVndLimit: null }, { action: "compose" }],
    ["hỏi lại sau khi AI đã trả lời → người", cls({ repeatedQuestion: true }), { aiAnsweredBefore: true }, { action: "handoff", reason: "repeated_question" }],
    ["hỏi lại nhưng AI chưa từng trả lời (người trả lời) → soạn", cls({ repeatedQuestion: true }), { aiAnsweredBefore: false }, { action: "compose" }],
    ["khách đòi gặp người đứng trước đơn lớn", cls({ wantsHuman: true }), { orderVnd: 30_000_000, orderVndLimit: 1 }, { action: "handoff", reason: "customer_request" }],
  ])("%s", (_n, c, f, want) => {
    expect(routeFor(c, f)).toMatchObject(want);
  });

  it("giá trị đơn: số tiền khách nêu khi đang mua/chốt (tin khách cuối); hỏi giá thì không tính", () => {
    const c = ctx({ messages: [
      { id: "m1", direction: "outbound", origin: "ai", contentType: "text", text: "Học phí 15 triệu ạ", sentAt: "2026-12-08T02:50:00.000Z" },
      { id: "m2", direction: "inbound", origin: "contact", contentType: "text", text: "Anh đăng ký 3 suất, tổng 45 triệu nhé", sentAt: "2026-12-08T02:59:00.000Z" },
    ] });
    expect(orderValueOf(c, cls({ intent: "mua" }))).toBe(45_000_000);
    expect(orderValueOf(c, cls({ intent: "hoi_gia" }))).toBe(0);
    expect(orderValueOf(c, cls({ intent: "hoi_gia", orderValueVnd: 7_000_000 }))).toBe(7_000_000);
  });

  it("tóm tắt cho người nhận: lý do tiếng Việt + khách muốn gì; không có phân loại → trích tin cuối", () => {
    expect(handoffSummary("high_value_order", cls({ intent: "mua", summary: "đăng ký 3 suất ABS" }), "x", { orderVnd: 45_000_000 }))
      .toMatch(/^Đơn giá trị lớn\. Khách: đăng ký 3 suất ABS \(ý định mua, tự tin 90%\) Đơn khoảng 45\.000\.000đ\.$/);
    expect(handoffSummary("ai_error", null, "  Cho anh   hỏi  ")).toBe('AI gặp lỗi khi soạn. Tin cuối: "Cho anh hỏi"');
    expect(handoffSummary("complaint", cls({ summary: "Khách: đòi hoàn tiền" }), undefined)).toMatch(/^Khiếu nại\. Khách: đòi hoàn tiền \(/);
    expect(handoffSummary("complaint", cls({ summary: "x".repeat(2000) }), undefined).length).toBeLessThanOrEqual(1000);
  });

  const live = (over: Parameters<typeof ctx>[0] = {}) => ctx({ ...over, policy: { shadowMode: false, ...over.policy } });

  it("khách đòi gặp người (không chạy bóng) → ghi lượt handoff rồi xin ZL CRM chuyển người, đúng lượt + tóm tắt", async () => {
    const { d, crm } = deps(live(), scriptedClient({ cls: { intent: "tu_van", wantsHuman: true, summary: "muốn gặp tư vấn viên" } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "customer_request", handoff: "created" });
    expect(crm.runs[0]).toMatchObject({ status: "handoff" });
    expect(crm.handoff).toHaveBeenCalledWith({
      conversationId: "conv-1", agentRunId: runIdFor("conv-1", "m2"), reason: "customer_request", fromAgent: "router",
      summary: expect.stringMatching(/^Khách muốn gặp người\. Khách: muốn gặp tư vấn viên/),
    });
  });

  it("Lô 10b: khách bấm nút \"Nói chuyện với tư vấn viên\" → chuyển người ngay, không gọi model", async () => {
    const m = scriptedClient();
    const c = live({ messages: [{ id: "m2", direction: "inbound", origin: "contact", contentType: "text", text: "Nói chuyện với tư vấn viên", sentAt: "2026-12-08T02:59:00.000Z" }] });
    const { d, crm, calls } = deps(c, m);
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "customer_request", handoff: "created" });
    expect(calls).toHaveLength(0);
    expect(crm.handoff).toHaveBeenCalledWith(expect.objectContaining({ reason: "customer_request", summary: expect.stringMatching(/Nói chuyện với tư vấn viên/) }));
    expect(asksForHumanDirectly("cho em gặp nhân viên ạ")).toBe(true);
    expect(asksForHumanDirectly("Nói chuyện với tư vấn viên!")).toBe(true);
    expect(asksForHumanDirectly("Tư vấn viên bên mình có biết lớp tối không?")).toBe(false);
    expect(asksForHumanDirectly(undefined)).toBe(false);
  });

  it("chạy bóng → chỉ ghi lượt, KHÔNG chuyển người thật", async () => {
    const { d, crm } = deps(ctx(), scriptedClient({ cls: { wantsHuman: true } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff" });
    expect(crm.handoff).not.toHaveBeenCalled();
  });

  it("lớp kiểm tra chặn câu trả lời → lượt blocked + chuyển người (guardrail, kèm luật chặn)", async () => {
    const { d, crm } = deps(live(), scriptedClient({ cls: { intent: "chao_hoi" }, replyText: "Học phí 123.456đ ạ" }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "blocked", handoff: "created" });
    expect(crm.handoff).toHaveBeenCalledWith(expect.objectContaining({ reason: "guardrail", summary: expect.stringContaining("Luật chặn: price") }));
  });

  it("đơn vượt ngưỡng của tổ chức → chuyển người high_value_order, không soạn", async () => {
    const c = live({
      policy: { handoffOrderVnd: 20_000_000 },
      messages: [{ id: "m2", direction: "inbound", origin: "contact", contentType: "text", text: "Anh chốt 3 suất, chuyển khoản 45 triệu luôn", sentAt: "2026-12-08T02:59:00.000Z" }],
    });
    const { d, crm, calls } = deps(c, scriptedClient({ cls: { intent: "chot_don", summary: "chốt 3 suất" } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "high_value_order" });
    expect(calls).toHaveLength(1); // chỉ phân loại, không soạn
    expect(crm.handoff).toHaveBeenCalledWith(expect.objectContaining({ summary: expect.stringContaining("45.000.000đ") }));
  });

  it("AI đã tự gửi mà khách hỏi lại cùng ý → chuyển người repeated_question", async () => {
    const c = live({ messages: [
      { id: "m0", direction: "inbound", origin: "contact", contentType: "text", text: "Lớp học ở đâu em?", sentAt: "2026-12-08T02:40:00.000Z" },
      { id: "m1", direction: "outbound", origin: "ai", contentType: "text", text: "Dạ lớp học online ạ", sentAt: "2026-12-08T02:41:00.000Z" },
      { id: "m2", direction: "inbound", origin: "contact", contentType: "text", text: "Anh hỏi lại, học ở đâu?", sentAt: "2026-12-08T02:59:00.000Z" },
    ] });
    const { d } = deps(c, scriptedClient({ cls: { intent: "tu_van", repeatedQuestion: true } }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "repeated_question", handoff: "created" });
  });

  it("model lỗi hẳn → chuyển người ai_error", async () => {
    const { d, crm } = deps(live(), scriptedClient({ errors: [overloaded(), overloaded(), overloaded(), overloaded(), overloaded(), overloaded()] }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "handoff", reason: "ai_error" });
    expect(crm.handoff).toHaveBeenCalledWith(expect.objectContaining({ reason: "ai_error", summary: expect.stringContaining("Tin cuối:") }));
  });

  it("chuyển người: ZL CRM 503 → thử lại cả lượt; 422 → ghi 'error', không ném; lượt không ghi được → không chuyển", async () => {
    const a = deps(live(), scriptedClient({ cls: { wantsHuman: true } }));
    a.crm.handoff = vi.fn(async () => { throw new CrmError(503, "x", true); });
    await expect(runTurn(JOB, a.d)).rejects.toBeInstanceOf(RetryableTurnError);
    const b = deps(live(), scriptedClient({ cls: { wantsHuman: true } }));
    b.crm.handoff = vi.fn(async () => { throw new CrmError(422, "x", false); });
    expect(await runTurn(JOB, b.d)).toMatchObject({ status: "handoff", handoff: "error" });
    const c = deps(live(), scriptedClient({ cls: { wantsHuman: true } }));
    c.crm.createRun = vi.fn(async () => { throw new CrmError(422, "x", false); });
    expect(await runTurn(JOB, c.d)).toMatchObject({ recorded: "no" });
    expect(c.crm.handoff).not.toHaveBeenCalled();
  });

  it("crm-client handoff: đúng đường dẫn + body; kết quả lạ → lỗi không thử lại", async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    const ok = (async (url: string, init: RequestInit) => {
      seen.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ handoffId: "h-1", status: "already_open", toUserId: null, slaDueAt: "2026-12-08T03:15:00.000Z" }), { status: 200 });
    }) as unknown as typeof fetch;
    const c = createCrmClient({ baseUrl: "http://127.0.0.1:1", token: "t", fetch: ok });
    const input = { conversationId: "conv-1", reason: "manual" as const, summary: "x", fromAgent: "router" };
    expect(await c.handoff(input)).toEqual({ handoffId: "h-1", status: "already_open", toUserId: null, slaDueAt: "2026-12-08T03:15:00.000Z" });
    expect(seen).toEqual([{ url: "http://127.0.0.1:1/api/internal/agent/handoff", body: input }]);
    const bad = createCrmClient({ baseUrl: "http://x", token: "t", fetch: (async () => new Response(JSON.stringify({ status: "created" }), { status: 201 })) as unknown as typeof fetch });
    await expect(bad.handoff(input)).rejects.toMatchObject({ status: 502, retryable: false });
  });
});

describe("bước 8: kho tri thức", () => {
  const PRICE = { chunkId: "k-p1", docId: "d-price", title: "Bảng giá", kind: "price_list", content: "Bảng giá (bảng giá, học phí, chi phí):\n- AI Business System: 15.900.000đ — học 3 ngày\n- Hotline: 0900 000 111" };
  const FAQ = { chunkId: "k-f1", docId: "d-faq", title: "Câu hỏi thường gặp", kind: "faq", content: "Hỏi: Học ở đâu?\nĐáp: Hà Nội và online." };
  const DOC = { chunkId: "k-d1", docId: "d-doc", title: "Giới thiệu ABS", kind: "document", content: "Chương trình 3 ngày cho chủ doanh nghiệp." };
  const full = { mode: "full" as const, chunks: [PRICE, FAQ, DOC], hits: ["k-f1", "k-p1"], totalChars: 300 };

  it("khối prompt: gom theo tài liệu, giữ thứ tự; rỗng → chuỗi rỗng", () => {
    const t = knowledgeBlock(full.chunks, "full");
    expect(t.indexOf("## Bảng giá")).toBeLessThan(t.indexOf("## Câu hỏi thường gặp"));
    expect(t).toContain("15.900.000đ");
    expect(knowledgeBlock([], "empty")).toBe("");
    expect(knowledgeBlock([FAQ], "search")).toMatch(/các đoạn liên quan/);
  });

  it("câu tìm: các tin khách sau tin trả lời cuối + tóm tắt", () => {
    const m = ctx({ messages: [
      { id: "a", direction: "inbound", origin: "contact", contentType: "text", text: "cũ", sentAt: "2026-12-08T02:00:00.000Z" },
      { id: "b", direction: "outbound", origin: "human", contentType: "text", text: "Dạ", sentAt: "2026-12-08T02:01:00.000Z" },
      { id: "c", direction: "inbound", origin: "contact", contentType: "text", text: "Học phí", sentAt: "2026-12-08T02:02:00.000Z" },
      { id: "d", direction: "inbound", origin: "contact", contentType: "image", sentAt: "2026-12-08T02:03:00.000Z" },
      { id: "e", direction: "inbound", origin: "contact", contentType: "text", text: "khoá ABS?", sentAt: "2026-12-08T02:04:00.000Z" },
    ] }).messages;
    expect(knowledgeQuery(m, "hỏi giá")).toBe("Học phí khoá ABS? hỏi giá");
  });

  it("nguồn trích dẫn: đoạn chứa đúng số tiền của nháp trước, rồi hits; không trùng; không kho → rỗng", () => {
    expect(citeSources(full, "Dạ học phí là 15,9 triệu ạ")).toEqual([
      { docId: "d-price", chunkId: "k-p1", title: "Bảng giá" },
      { docId: "d-faq", chunkId: "k-f1", title: "Câu hỏi thường gặp" },
    ]);
    expect(citeSources(full, "Dạ học ở Hà Nội ạ").map((x) => x.chunkId)).toEqual(["k-f1", "k-p1"]);
    expect(citeSources(null, "x")).toEqual([]);
    expect(citeSources({ ...full, hits: ["mất"] }, "x")).toEqual([]);
  });

  const priceModel = () => scriptedClient({ cls: { intent: "hoi_gia", summary: "hỏi học phí ABS" }, replyText: "Dạ học phí AI Business System là 15.900.000đ, học 3 ngày ạ. Anh muốn em giữ chỗ không ạ?" });

  it("kho nhỏ: nguyên kho vào phần prompt CACHE dùng chung (sau DNA); giá có trong kho → không bị chặn; ghi nguồn", async () => {
    const { d, crm, calls } = deps(ctx(), priceModel());
    crm.knowledge = vi.fn(async () => full);
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted" });
    expect(crm.knowledge).toHaveBeenCalledWith("org-1", expect.stringContaining("học phí ABS"));
    const sys = calls[1].system as Array<{ text: string; cache_control?: unknown }>;
    const kbIdx = sys.findIndex((b) => b.text.startsWith("# Kho tri thức TAKI (nguồn chính thức"));
    expect(kbIdx).toBeGreaterThan(0);
    expect(sys[kbIdx].cache_control).toBeTruthy(); // điểm cache sau phần dùng chung (luật + DNA + kho)
    expect(crm.runs[0].sources).toEqual([{ docId: "d-price", chunkId: "k-p1", title: "Bảng giá" }, { docId: "d-faq", chunkId: "k-f1", title: "Câu hỏi thường gặp" }]);
    expect(crm.runs[0].guardrailHits).toContainEqual({ rule: "knowledge", action: "allow", detail: "full:3:hits=2" });
  });

  it("kho lớn: đoạn tìm thấy nằm SAU điểm cache, không bị che số (hotline giữ nguyên)", async () => {
    const { d, crm, calls } = deps(ctx(), priceModel());
    crm.knowledge = vi.fn(async () => ({ mode: "search" as const, chunks: [PRICE], hits: ["k-p1"], totalChars: 90_000 }));
    expect(await runTurn(JOB, d)).toMatchObject({ status: "drafted" });
    const sys = calls[1].system as Array<{ text: string; cache_control?: unknown }>;
    const kb = sys.find((b) => b.text.includes("các đoạn liên quan"))!;
    expect(kb.cache_control).toBeUndefined();
    expect(kb.text).toContain("0900 000 111");
    expect(sys.filter((b) => b.cache_control).every((b) => !b.text.includes("Kho tri thức"))).toBe(true);
  });

  it("không có kho / đọc kho lỗi → vẫn soạn, nhưng giá không có trong tài liệu bị chặn (như trước)", async () => {
    const a = deps(ctx(), priceModel());
    expect(await runTurn(JOB, a.d)).toMatchObject({ status: "blocked" });
    expect(a.crm.runs[0].sources).toEqual([]);
    const b = deps(ctx(), priceModel());
    b.crm.knowledge = vi.fn(async () => { throw new CrmError(503, "x", true); });
    expect(await runTurn(JOB, b.d)).toMatchObject({ status: "blocked" });
    expect(b.crm.runs[0].guardrailHits).toContainEqual({ rule: "knowledge", action: "allow", detail: "error" });
  });

  it("crm-client knowledge: đúng đường dẫn (q cắt 1.000 ký tự); sai hợp đồng → lỗi không thử lại", async () => {
    const urls: string[] = [];
    const ok = (async (url: string) => { urls.push(url); return new Response(JSON.stringify(full), { status: 200 }); }) as unknown as typeof fetch;
    const c = createCrmClient({ baseUrl: "http://127.0.0.1:1", token: "t", fetch: ok });
    expect(await c.knowledge("org 1", "học phí")).toEqual(full);
    expect(urls[0]).toBe("http://127.0.0.1:1/api/internal/agent/knowledge?orgId=org%201&q=h%E1%BB%8Dc%20ph%C3%AD");
    const bad = createCrmClient({ baseUrl: "http://x", token: "t", fetch: (async () => new Response(JSON.stringify({ mode: "all" }), { status: 200 })) as unknown as typeof fetch });
    await expect(bad.knowledge("o", "q")).rejects.toMatchObject({ status: 502, retryable: false });
  });
});

describe("model giả (bản thử)", () => {
  it("hỏi giá + kho có dòng giá → nhắc đúng dòng; không có kho → câu cố định", () => {
    const p = (system: string, text: string) => ({ model: "m", max_tokens: 1, system: [{ type: "text", text: system }], messages: [{ role: "user", content: text }] }) as never;
    expect(fakeReply(p("# Kho\n- AI Business System: 15.900.000đ — học 3 ngày", "học phí bao nhiêu"))).toContain("AI Business System là 15.900.000đ");
    expect(fakeReply(p("# Kho\n- AI Business System: 15.900.000đ", "chào em"))).toMatch(/trợ lý AI/);
    expect(fakeReply(p("không có kho", "học phí bao nhiêu"))).toMatch(/trợ lý AI/);
  });
});
