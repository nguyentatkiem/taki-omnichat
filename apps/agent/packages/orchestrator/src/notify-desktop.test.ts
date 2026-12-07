import { afterEach, beforeEach, expect, it, vi } from "vitest";

// notifyDesktop không được bắn thông báo macOS thật khi chạy test: test dựng job video giả nên từng hiện cả loạt
// "Video … chưa tạo được" / "Edit video … đã xong" giả lên máy mỗi lần `pnpm test`.
const exec = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (original) => ({ ...(await original<Record<string, unknown>>()), execFileSync: exec }));

const { notifyDesktop } = await import("./creative.ts");

const realPlatform = process.platform;
beforeEach(() => {
  exec.mockReset();
  Object.defineProperty(process, "platform", { value: "darwin" });
});
afterEach(() => {
  Object.defineProperty(process, "platform", { value: realPlatform });
  vi.unstubAllEnvs();
});

it("chạy trong vitest ⇒ không gọi osascript", () => {
  notifyDesktop('Video "Khăn giấy" chưa tạo được', "Mất phiên Tool");
  expect(exec).not.toHaveBeenCalled();
});

it("chạy thật trên Mac ⇒ vẫn gửi thông báo", () => {
  vi.stubEnv("VITEST", "");
  notifyDesktop('Video "Khăn giấy" đã xong', "12 giây");
  expect(exec).toHaveBeenCalledTimes(1);
  expect(exec.mock.calls[0]?.[0]).toBe("osascript");
});
