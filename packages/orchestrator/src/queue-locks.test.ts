import { describe, expect, it } from "vitest";
import { allHeldLocks, holdLock } from "./queue.ts";

describe("holdLock (agent Video Flow chạy ngầm sau khi máy chủ khởi động lại)", () => {
  it("giữ khoá tới khi người giữ cuối cùng nhả; nhả 2 lần không làm hỏng đếm", () => {
    expect(allHeldLocks().has("flow-chrome")).toBe(false);
    const a = holdLock("flow-chrome");
    const b = holdLock("flow-chrome");
    expect(allHeldLocks().has("flow-chrome")).toBe(true);
    a(); a();
    expect(allHeldLocks().has("flow-chrome")).toBe(true);
    b();
    expect(allHeldLocks().has("flow-chrome")).toBe(false);
  });
});
