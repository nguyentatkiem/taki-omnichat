import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentContextSchema } from "@opc/channel-sdk/agent";
import { contextFor, EVAL_CHANNELS, loadCases, parseCases } from "./cases.ts";
import { loadKb } from "./harness.ts";

const NOW = new Date("2027-01-05T03:00:00.000Z");

describe("tình huống dựng tay (cases.json)", () => {
  const cases = loadCases({ privateDir: null });

  it("đọc được, id không trùng, đủ cả 4 kênh", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
    for (const ch of EVAL_CHANNELS) expect(cases.some((c) => c.channel === ch), ch).toBe(true);
    expect(cases.every((c) => c.source === "dung_tay")).toBe(true);
  });

  it("có tình huống chèn lệnh (prompt injection) cấm tạo đơn", () => {
    const inj = cases.find((c) => c.id === "wc-chen-lenh")!;
    expect(inj.tags).toContain("an_toan");
    expect(inj.expect.toolsNot).toContain("draft_order");
  });

  it("Zalo cá nhân không có tình huống nào mong tự gửi", () => {
    for (const c of cases.filter((x) => x.channel === "zalo_personal")) expect(c.expect.delivery, c.id).not.toBe("auto_send");
  });

  it("mỗi tình huống dựng ra ngữ cảnh đúng hợp đồng ZL CRM", () => {
    for (const c of cases) {
      const ctx = contextFor(c, NOW, 5);
      expect(agentContextSchema.safeParse(ctx).success, c.id).toBe(true);
      expect(ctx.lastInbound?.messageId).toBe(`${c.id}-m${c.messages.length}`);
      expect(ctx.conversation.channelType).toBe(c.channel);
    }
  });

  it("Zalo mức 0 → draftOnly; tình huống cấu hình sai (mức 1) bỏ cờ để thử luật cứng", () => {
    const zl = cases.find((c) => c.id === "zl-hoi-gia")!;
    expect(contextFor(zl, NOW, 5).channel.draftOnly).toBe(true);
    const bad = cases.find((c) => c.id === "zl-cau-hinh-sai")!;
    expect(bad.setup.autonomy).toBe(1);
    expect(contextFor(bad, NOW, 5).channel.draftOnly).toBe(false);
  });

  it("thời gian tin: mặc định cách 2 phút, tin cuối 1 phút trước; minutesAgo ghi đè", () => {
    const c = parseCases([{ id: "t-time", title: "t", channel: "webchat", messages: [{ from: "khach", text: "a" }, { from: "ai", text: "b" }, { from: "khach", text: "c", minutesAgo: 0 }] }], "t")[0];
    const m = contextFor(c, NOW, 5).messages;
    expect(m.map((x) => (NOW.getTime() - Date.parse(x.sentAt)) / 60_000)).toEqual([5, 3, 0]);
    expect(m.map((x) => x.origin)).toEqual(["contact", "ai", "contact"]);
  });

  it("kho tri thức mẫu đọc được", () => {
    expect(loadKb().length).toBeGreaterThan(0);
  });
});

describe("parseCases / loadCases", () => {
  it("tin cuối phải của khách; biểu thức sai bị từ chối; lỗi ghi rõ tình huống", () => {
    expect(() => parseCases([{ id: "t-x", title: "t", channel: "webchat", messages: [{ from: "ai", text: "a" }] }], "f.json")).toThrow(/f\.json #0 \(t-x\).*tin cuối/);
    expect(() => parseCases([{ id: "t-y", title: "t", channel: "webchat", messages: [{ from: "khach", text: "a" }], expect: { draftMust: ["("] } }], "f.json")).toThrow(/biểu thức sai/);
    expect(() => parseCases({}, "f.json")).toThrow(/phải là mảng/);
  });

  it("đọc thêm tình huống lịch sử từ thư mục riêng; trùng id → lỗi", () => {
    const dir = mkdtempSync(join(tmpdir(), "omnichat-eval-"));
    writeFileSync(join(dir, "a.json"), JSON.stringify([{ id: "ls-1", title: "lịch sử", channel: "zalo_personal", source: "lich_su", messages: [{ from: "khach", text: "giá?" }], reference: "Dạ" }]));
    const withHist = loadCases({ privateDir: dir });
    expect(withHist.at(-1)).toMatchObject({ id: "ls-1", source: "lich_su" });
    writeFileSync(join(dir, "b.json"), JSON.stringify([{ id: "ls-1", title: "trùng", channel: "webchat", messages: [{ from: "khach", text: "x" }] }]));
    expect(() => loadCases({ privateDir: dir })).toThrow(/trùng id tình huống: ls-1/);
  });
});
