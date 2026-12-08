/** Trợ lý AI cho nhân viên (GĐ3 bước 11). Model giả / model ghi lại request — không gọi mạng. */
import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { ClaudeChatApi, type MessagesClient } from "./llm/claude-api.ts";
import { parseAgentAssistResult, type AgentContext } from "@opc/channel-sdk/agent";
import { ASSIST_RULES, cleanAppointment, cleanOrder, lastCustomerBurst, runAssist, transcript } from "./assist.ts";
import { CrmError } from "./crm-client.ts";
import { createFakeMessagesClient, vnDatePlus } from "./fake-model.ts";
import { BudgetBook } from "./pipeline.ts";
import { ctx, fakeCrm, NOW } from "./test-fixtures.ts";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** Model giả + ghi lại mọi request. */
function recorder(override?: (p: Params) => string | null) {
  const fake = createFakeMessagesClient();
  const calls: Params[] = [];
  const client: MessagesClient = {
    beta: {
      messages: {
        async create(p: Params) {
          calls.push(p);
          const msg = await fake.beta.messages.create(p);
          const t = override?.(p);
          if (t !== null && t !== undefined) (msg.content as unknown as { type: string; text: string }[])[0] = { type: "text", text: t } as never;
          return msg;
        },
      },
    },
  } as MessagesClient;
  return { client, calls };
}

function deps(c: AgentContext | Error = ctx(), over?: (p: Params) => string | null) {
  const crm = fakeCrm(c);
  const model = recorder(over);
  return {
    crm, model,
    d: { crm, claude: new ClaudeChatApi({ client: model.client }), budgets: new BudgetBook(async () => 0, () => NOW.getTime()), now: () => NOW },
  };
}

const job = (task: string, extra: Record<string, unknown> = {}) => ({ orgId: "org-1", conversationId: "conv-1", task, requestedBy: "u-1", ...extra });
const sysOf = (p: Params) => (typeof p.system === "string" ? p.system : (p.system ?? []).map((b) => b.text).join("\n"));
const userOf = (p: Params) => {
  const m = p.messages[0];
  return typeof m.content === "string" ? m.content : (m.content ?? []).map((b) => (b as { text?: string }).text ?? "").join("");
};

describe("runAssist", () => {
  it("tóm tắt: Haiku, hội thoại là dữ liệu trong messages, SĐT bị che, kết quả đúng hợp đồng", async () => {
    const { d, model } = deps();
    const r = await runAssist(job("summary"), d);
    expect(r.ok).toBe(true);
    expect(parseAgentAssistResult(r).ok).toBe(true);
    if (!r.ok) return;
    expect(r.text).toContain("bản thử");
    expect(r.costUsd).toBeGreaterThan(0);
    const p = model.calls[0];
    expect(p.model).toBe("claude-haiku-5-5");
    expect(sysOf(p)).toContain(ASSIST_RULES.slice(0, 40));
    expect(sysOf(p)).toContain("[việc: summary]");
    const u = userOf(p);
    expect(u).toContain("Khách: Khoá AI học phí bao nhiêu em?");
    expect(u).toContain("Nhân viên: Chào anh");
    expect(u).not.toContain("0912 345 678");
  });

  it("gợi ý bước tiếp: Opus, có kho tri thức, JSON → advice + reply", async () => {
    const { d, model, crm } = deps();
    crm.knowledge = vi.fn(async () => ({ mode: "search" as const, chunks: [{ docId: "d1", chunkId: "c1", title: "Bảng giá", kind: "price_list", content: "- AI Business System: 15.900.000đ" }], hits: [], totalChars: 40 }));
    const r = await runAssist(job("next_step"), d);
    expect(r.ok && r.reply).toContain("giữ chỗ");
    expect(r.ok && r.text).toContain("bản thử");
    expect(model.calls[0].model).toBe("claude-opus-5-5");
    expect(sysOf(model.calls[0])).toContain("15.900.000đ");
  });

  it("gợi ý bước tiếp: kho tri thức lỗi vẫn làm", async () => {
    const { d, crm } = deps();
    crm.knowledge = vi.fn(async () => { throw new Error("down"); });
    expect((await runAssist(job("next_step"), d)).ok).toBe(true);
  });

  it("dịch: mặc định dịch các tin khách sau tin shop cuối sang tiếng Việt", async () => {
    const c = ctx({
      messages: [
        { id: "m1", direction: "inbound", origin: "contact", contentType: "text", text: "old", sentAt: "2026-12-08T01:00:00.000Z" },
        { id: "m2", direction: "outbound", origin: "human", contentType: "text", text: "Dạ", sentAt: "2026-12-08T01:01:00.000Z" },
        { id: "m3", direction: "inbound", origin: "contact", contentType: "text", text: "How much is the course?", sentAt: "2026-12-08T02:00:00.000Z" },
        { id: "m4", direction: "inbound", origin: "contact", contentType: "text", text: "And when does it start?", sentAt: "2026-12-08T02:01:00.000Z" },
      ],
    });
    const { d, model } = deps(c);
    const r = await runAssist(job("translate"), d);
    expect(r.ok && r.text).toContain("How much is the course?");
    const u = userOf(model.calls[0]);
    expect(u).toContain("Dịch sang tiếng Việt");
    expect(u).not.toContain("old");
  });

  it("dịch câu nhân viên đang soạn sang tiếng của khách / tiếng được chọn", async () => {
    const { d, model } = deps();
    await runAssist(job("translate", { text: "Dạ lớp khai giảng 15/01 ạ" }), d);
    expect(userOf(model.calls[0])).toContain("đúng ngôn ngữ khách");
    await runAssist(job("translate", { text: "Dạ lớp khai giảng 15/01 ạ", targetLang: "en" }), d);
    expect(userOf(model.calls[1])).toContain("Dịch sang tiếng Anh");
  });

  it("dịch khi chưa có tin khách → empty, không gọi model", async () => {
    const c = ctx({ messages: [{ id: "m1", direction: "outbound", origin: "human", contentType: "text", text: "Chào", sentAt: "2026-12-08T01:00:00.000Z" }] });
    const { d, model } = deps(c);
    const r = await runAssist(job("translate"), d);
    expect(r).toMatchObject({ ok: false, reason: "empty", costUsd: 0 });
    expect(model.calls).toHaveLength(0);
  });

  it("đơn nháp: JSON có giá từ kho; lịch nháp: ngày mai 15:00", async () => {
    const { d } = deps();
    const o = await runAssist(job("draft_order"), d);
    expect(o.ok && o.order?.items[0]).toMatchObject({ quantity: 1 });
    const a = await runAssist(job("draft_appointment"), d);
    expect(a.ok && a.appointment).toMatchObject({ date: vnDatePlus(1), time: "15:00", type: "call" }); // model giả tính theo giờ thật
    expect(parseAgentAssistResult(a).ok).toBe(true);
  });

  it("model trả JSON hỏng → bad_output, vẫn báo tiền", async () => {
    const { d } = deps(ctx(), (p) => (sysOf(p).includes("[việc: next_step]") ? "{\"advice\":\"\",\"reply\":\"\"}" : null));
    const r = await runAssist(job("next_step"), d);
    expect(r).toMatchObject({ ok: false, reason: "bad_output" });
    expect(r.costUsd).toBeGreaterThan(0);
  });

  it("AI tắt, khác tổ chức, hội thoại không có → không gọi model", async () => {
    const off = deps(ctx({ policy: { enabled: false } }));
    expect(await runAssist(job("summary"), off.d)).toMatchObject({ ok: false, reason: "error", message: "Trợ lý AI đang tắt" });
    const other = deps();
    expect(await runAssist({ ...job("summary"), orgId: "org-2" }, other.d)).toMatchObject({ ok: false, reason: "not_found" });
    const gone = deps(new CrmError(404, "x", false));
    expect(await runAssist(job("summary"), gone.d)).toMatchObject({ ok: false, reason: "not_found" });
    expect(off.model.calls.length + other.model.calls.length + gone.model.calls.length).toBe(0);
  });

  it("ZL CRM tạm lỗi → ném (job lỗi, nhân viên bấm lại)", async () => {
    const { d } = deps(new CrmError(503, "down", true));
    await expect(runAssist(job("summary"), d)).rejects.toThrow("down");
  });

  it("job sai định dạng → error, không gọi gì", async () => {
    const { d, crm } = deps();
    expect(await runAssist({ task: "summary" }, d)).toMatchObject({ ok: false, reason: "error" });
    expect(await runAssist(job("hack"), d)).toMatchObject({ ok: false });
    expect(crm.context).not.toHaveBeenCalled();
  });

  it("hết ngân sách → budget", async () => {
    const { d } = deps(ctx({ policy: { dailyBudgetUsd: 0.000001 } }));
    d.budgets = new BudgetBook(async () => 5, () => NOW.getTime());
    expect(await runAssist(job("summary"), d)).toMatchObject({ ok: false, reason: "budget" });
  });
});

describe("hàm thuần", () => {
  it("transcript: phân vai, mô tả tin không chữ, bỏ tin rỗng", () => {
    const t = transcript([
      { id: "a", direction: "inbound", origin: "contact", contentType: "image", sentAt: NOW.toISOString() },
      { id: "b", direction: "outbound", origin: "ai", contentType: "text", text: "Dạ  em\nchào", sentAt: NOW.toISOString() },
      { id: "c", direction: "outbound", origin: "human", contentType: "text", text: "  ", sentAt: NOW.toISOString() },
    ]);
    expect(t).toBe("Khách: [ảnh]\nTrợ lý AI: Dạ em chào");
  });

  it("lastCustomerBurst: tối đa 5 tin, dừng ở tin shop", () => {
    const m = (id: string, dir: "inbound" | "outbound") => ({ id, direction: dir, origin: dir === "inbound" ? "contact" as const : "human" as const, contentType: "text" as const, text: id, sentAt: NOW.toISOString() });
    expect(lastCustomerBurst([m("1", "inbound"), m("2", "outbound"), m("3", "inbound"), m("4", "inbound")])).toEqual(["3", "4"]);
    expect(lastCustomerBurst([m("1", "inbound"), m("2", "outbound")])).toEqual(["1"]);
  });

  it("cleanOrder / cleanAppointment kẹp dữ liệu model", () => {
    expect(cleanOrder({ items: [{ name: " A ", quantity: 500, unitPriceVnd: -1 }, { name: "", quantity: 1 }], note: "n" }))
      .toEqual({ items: [{ name: "A", quantity: 100, unitPriceVnd: null }], note: "n" });
    expect(cleanOrder({ note: "x" })).toBeNull();
    expect(cleanAppointment({ date: "mai", time: "25:00", type: "zoom", title: "T", note: "" })).toEqual({ date: null, time: null, type: "call", title: "T", note: "" });
  });
});
