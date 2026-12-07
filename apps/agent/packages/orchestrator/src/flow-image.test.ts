import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, insert, openDb, update } from "@dotaka/db";

/** Gemini trên Flow: Chrome Flow đang dựng video → chờ rảnh rồi mới vẽ (không hỏng ngay), quá hạn chờ thì báo FLOW_BUSY. */
const fake = vi.hoisted(() => ({ account: vi.fn() }));
vi.mock("./creative.ts", () => ({ chromeFlowAccount: fake.account, flowSettings: () => ({}) }));

let fl: typeof import("./flow-image.ts");
beforeAll(async () => {
  openDb(":memory:");
  fl = await import("./flow-image.ts");
});
afterEach(() => { delete process.env.FLOW_BUSY_WAIT_MS; delete process.env.FLOW_BUSY_POLL_MS; vi.clearAllMocks(); });

const biz = () => insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS } }).id;
const video = (bizId: string) => insert("creative_job", { biz_id: bizId, tool: "flow-thu-cong", title: "v", status: "running", input: {} });
const args = (bizId: string) => ({ bizId, prompt: "p", outFile: "/tmp/x.png", frame: { width: 1200, height: 675 } });

describe("flowImageFile khi Chrome Flow đang dựng video", () => {
  it("quá hạn chờ → FLOW_BUSY, không đụng tới Chrome Flow", async () => {
    process.env.FLOW_BUSY_WAIT_MS = "0";
    const b = biz();
    video(b);
    await expect(fl.flowImageFile(args(b))).rejects.toMatchObject({ code: "FLOW_BUSY" });
    expect(fake.account).not.toHaveBeenCalled();
  });

  it("video xong trong lúc chờ → tiếp tục vẽ ảnh", async () => {
    process.env.FLOW_BUSY_WAIT_MS = "5000";
    process.env.FLOW_BUSY_POLL_MS = "20";
    fake.account.mockRejectedValueOnce(Object.assign(new Error("đã tới bước mở Flow"), { code: "REACHED" }));
    const b = biz();
    const v = video(b);
    setTimeout(() => update("creative_job", v.id, { status: "done" }), 60);
    await expect(fl.flowImageFile(args(b))).rejects.toMatchObject({ code: "REACHED" });
    expect(fake.account).toHaveBeenCalledTimes(1);
  });
});
