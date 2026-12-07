import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb } from "@dotaka/db";
import { agentPlaybook, orderedRefs, syncSkills } from "./index.ts";

describe("tài liệu kèm của skill quảng cáo (agent Ads)", () => {
  let B = "";
  beforeAll(() => {
    openDb(":memory:");
    B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
    syncSkills(B, "test");
  });
  afterAll(() => closeDb());

  it("agent Ads nhận quy tắc 'ngày 1–3 đừng tắt ads' (metrics-guide.md) — trước đây bị bỏ", () => {
    const { text } = agentPlaybook(B, "ads");
    expect(text).toContain("[references/metrics-guide.md]");
    expect(text).toContain("Learning Phase");
  });

  it("agent Ads nhận mẫu báo cáo 7 phần (report_template.md) — trước đây bị bỏ", () => {
    expect(agentPlaybook(B, "ads").text).toContain("[references/report_template.md]");
  });

  it("không nạp api_calls.md (chỉ phục vụ gọi API mà hệ thống dặn bỏ qua)", () => {
    expect(agentPlaybook(B, "ads").text).not.toContain("[references/api_calls.md]");
  });

  it("vẫn nạp cấu trúc chiến dịch và không bị cắt vì giới hạn ngữ cảnh", () => {
    const p = agentPlaybook(B, "ads");
    expect(p.text).toContain("[references/campaign-structure.md]");
    expect(p.parts.every((x) => !x.truncated)).toBe(true);
    expect(p.text.length).toBeLessThan(95_000);
  });
});

describe("orderedRefs", () => {
  const refs = ["references/a.md", "references/b.md", "references/c.md"].map((path) => ({ path }));
  it("skill không khai báo: giữ nguyên thứ tự", () => {
    expect(orderedRefs("khong-co", refs).map((r) => r.path)).toEqual(["references/a.md", "references/b.md", "references/c.md"]);
  });
  it("đưa tài liệu ưu tiên lên trước, phần còn lại giữ thứ tự gốc, bỏ tài liệu bị loại", () => {
    const docs = ["references/api_calls.md", "references/breakdown_effect.md", "references/report_template.md", "references/z-khac.md"].map((path) => ({ path }));
    expect(orderedRefs("toiuuquangcao", docs).map((r) => r.path)).toEqual(["references/report_template.md", "references/breakdown_effect.md", "references/z-khac.md"]);
  });
  it("chấp nhận đường dẫn kiểu Windows", () => {
    const docs = [{ path: "references\\metrics-guide.md" }, { path: "references\\x.md" }];
    expect(orderedRefs("facebook-ads-expert", docs).map((r) => r.path)).toEqual(["references\\metrics-guide.md", "references\\x.md"]);
  });
});
