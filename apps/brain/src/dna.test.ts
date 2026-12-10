import { describe, expect, it } from "vitest";
import { parseAgentDnaResult } from "@opc/channel-sdk/agent";
import { ClaudeChatApi } from "./llm/claude-api.ts";
import { createFakeMessagesClient } from "./fake-model.ts";
import { cleanDnaSections, DNA_RULES, runDnaDraft } from "./dna.ts";
import { BudgetBook } from "./pipeline.ts";
import { ctx, fakeCrm, NOW } from "./test-fixtures.ts";

function setup(kb = false) {
  const fake = createFakeMessagesClient();
  const calls: Array<{ system: unknown; messages: unknown }> = [];
  const client = { beta: { messages: { async create(p: never) { calls.push(p); return fake.beta.messages.create(p); } } } };
  const crm = fakeCrm(ctx());
  if (kb) (crm.knowledge as unknown as { mockResolvedValue: (v: unknown) => void }).mockResolvedValue({ mode: "full", chunks: [{ docId: "d1", title: "Bảng giá", content: "- Gói chăm sóc da: 500.000đ", source: "price" }], hits: [], totalChars: 30 });
  const deps = { crm, claude: new ClaudeChatApi({ client: client as never }), budgets: new BudgetBook(async () => 0, () => NOW.getTime()) };
  return { deps, calls, crm };
}

const JOB = { orgId: "org-1", intro: "Spa Hoa Mai. Chăm sóc da mặt cho phụ nữ văn phòng ở Hà Nội.", approved: {}, dailyBudgetUsd: 5, requestedBy: "u-1" };

describe("Lô 11: AI soạn nháp DNA", () => {
  it("soạn các mục chưa duyệt từ phần giới thiệu + kho tri thức; mục đã duyệt chỉ làm bối cảnh", async () => {
    const { deps, calls, crm } = setup(true);
    const r = await runDnaDraft({ ...JOB, approved: { giong_noi: "Xưng em, gọi chị." } }, deps);
    expect(parseAgentDnaResult(r).ok).toBe(true);
    expect(r.ok && r.sections.ten).toBe("Spa Hoa Mai");
    expect(r.ok && Object.keys(r.sections)).not.toContain("giong_noi");
    expect(crm.knowledge).toHaveBeenCalledWith("org-1", expect.any(String));
    const sys = JSON.stringify(calls[0]!.system);
    expect(sys).toContain(DNA_RULES.slice(0, 40));
    const user = JSON.stringify(calls[0]!.messages);
    expect(user).toContain("Xưng em, gọi chị.");
    expect(user).toContain("<kho_tri_thuc>");
    expect(user).toContain("Gói chăm sóc da");
  });

  it("không có gì để đọc → báo rỗng, không gọi model; mọi mục đã duyệt → báo rỗng", async () => {
    const { deps, calls } = setup();
    expect(await runDnaDraft({ ...JOB, intro: "  " }, deps)).toMatchObject({ ok: false, reason: "empty" });
    const all = Object.fromEntries(["ten", "mo_ta_ngan", "gioi_thieu", "khach_hang", "san_pham", "giong_noi", "chinh_sach", "cam_noi"].map((k) => [k, "x"]));
    expect(await runDnaDraft({ ...JOB, approved: all }, deps)).toMatchObject({ ok: false, reason: "empty" });
    expect(calls).toHaveLength(0);
    expect(await runDnaDraft({ foo: 1 }, deps)).toMatchObject({ ok: false, reason: "error" });
  });

  it("làm sạch kết quả: đúng khoá, cắt độ dài, bỏ gạch ngang dài; toàn rỗng → null", () => {
    expect(cleanDnaSections({ ten: "A — B", la: "x", gioi_thieu: "y".repeat(5000) }, ["ten", "gioi_thieu"])).toEqual({ ten: "A, B", gioi_thieu: "y".repeat(2000) });
    expect(cleanDnaSections({ ten: "  " }, ["ten"])).toBeNull();
    expect(cleanDnaSections("x", ["ten"])).toBeNull();
  });
});
