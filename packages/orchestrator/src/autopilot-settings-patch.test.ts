import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, q } from "@dotaka/db";
import { autopilotSettings, saveAutopilotSettings } from "./autopilot.ts";

let B = "";

beforeAll(() => { openDb(":memory:"); });
beforeEach(() => {
  for (const t of ["biz", "audit_log"]) q.run(`DELETE FROM ${t}`);
  B = insert("biz", {
    name: "DOTAKA", timezone: "Asia/Ho_Chi_Minh", currency: "VND",
    settings: {
      ...DEFAULT_SETTINGS,
      autopilot: { enabled: true, products: ["a"], seoAhead: { min: 3, max: 5 }, satellites: ["ch1"], cadence: 4 },
    },
  }).id;
});

describe("lưu cấu hình Autopilot từng phần", () => {
  it("chỉ gửi products thì KHÔNG ghi đè trường có giá trị mặc định (seoAhead…) đã lưu", () => {
    const next = saveAutopilotSettings(B, { products: ["a", "b"] }, "test");
    expect(next.products).toEqual(["a", "b"]);
    expect(next.seoAhead).toEqual({ min: 3, max: 5 });
    expect(next.satellites).toEqual(["ch1"]);
    expect(next.cadence).toBe(4);
    expect(autopilotSettings(B)).toMatchObject({ seoAhead: { min: 3, max: 5 }, products: ["a", "b"] });
  });

  it("trường được gửi vẫn được cập nhật, kể cả khi trùng giá trị mặc định", () => {
    const next = saveAutopilotSettings(B, { seoAhead: { min: 0, max: 0 } }, "test");
    expect(next.seoAhead).toEqual({ min: 0, max: 0 });
    expect(next.products).toEqual(["a"]);
  });

  it("không đổi bật/tắt và ghi nhật ký đúng các khoá đã gửi", () => {
    saveAutopilotSettings(B, { products: ["a", "b"], enabled: false } as never, "test");
    expect(autopilotSettings(B).enabled).toBe(true);
    const log = q.get<{ data: { changed: string[] } }>("SELECT data FROM audit_log WHERE event = 'autopilot.settings_changed'");
    expect(log?.data.changed).toEqual(["products"]);
  });

  it("vẫn từ chối giá trị sai", () => {
    expect(() => saveAutopilotSettings(B, { cadence: 99 }, "test")).toThrow();
  });
});
