import { describe, expect, it } from "vitest";
import { AppError } from "@dotaka/shared";
import { FB_RELAUNCH_TRIES, classifyPublishError, isBrowserGoneError, withFbRelaunch } from "./fb-browser.ts";
import { browserFailedBeforePosting } from "./publishing.ts";

/**
 * 15/11 11:30: 2 bài (Taki Life, Taki Daily) lỗi "locator.count: Target page, context or browser has been closed" vì Chrome Facebook
 * bị đóng giữa chừng. Chưa bấm Đăng → tự mở lại Chrome và làm lại; đã bấm Đăng → "cần kiểm tra", không bao giờ đăng lại (tránh trùng).
 */
const GONE = new Error("locator.count: Target page, context or browser has been closed");

describe("Chrome Facebook bị đóng giữa lúc đăng", () => {
  it("nhận ra lỗi Chrome đóng / mất kết nối", () => {
    expect(isBrowserGoneError(GONE)).toBe(true);
    expect(isBrowserGoneError(new Error("page.goto: Target closed"))).toBe(true);
    expect(isBrowserGoneError(new Error("browserType.connectOverCDP: Browser has been closed"))).toBe(true);
    expect(isBrowserGoneError(new Error('Không thấy nút "Tiếp"'))).toBe(false);
  });

  it("chưa bấm Đăng: BROWSER_GONE (để mở lại); đã bấm: OUTCOME_UNKNOWN → cần kiểm tra", () => {
    const before = classifyPublishError(GONE, false, "Chrome Facebook #1", "");
    expect(before.code).toBe("BROWSER_GONE");
    const after = classifyPublishError(GONE, true, "Chrome Facebook #1", "");
    expect(after.code).toBe("OUTCOME_UNKNOWN");
    expect(browserFailedBeforePosting(after)).toBe(false); // → markNeedsCheck, không "Lỗi" để bấm Đăng lại
  });

  it("đã bấm Đăng: lỗi chung bị ép thành cần kiểm tra, còn Business Suite báo lỗi rõ ràng thì vẫn là lỗi", () => {
    expect(classifyPublishError(new AppError("BROWSER_PUBLISH_FAILED", "timeout"), true, "x", "").code).toBe("OUTCOME_UNKNOWN");
    expect(classifyPublishError(new AppError("BROWSER_PUBLISH_FAILED", "Business Suite báo: Đã xảy ra lỗi"), true, "x", "").code).toBe("BROWSER_PUBLISH_FAILED");
    expect(classifyPublishError(new Error("boom"), false, "x", " (ảnh)").code).toBe("BROWSER_PUBLISH_FAILED");
  });

  it("mở lại và làm lại khi Chrome đóng trước lúc bấm Đăng, thành công ở lượt sau", async () => {
    let n = 0;
    const logs: string[] = [];
    const r = await withFbRelaunch("Chrome Facebook #1", (m) => logs.push(m), async () => {
      if (n++ === 0) throw classifyPublishError(GONE, false, "Chrome Facebook #1", "");
      return "ok";
    }, 0);
    expect(r).toBe("ok");
    expect(n).toBe(2);
    expect(logs[0]).toMatch(/mở lại/);
  });

  it("hết lượt mở lại → lỗi chắc chắn chưa đăng (failed), không lặp vô hạn", async () => {
    let n = 0;
    const p = withFbRelaunch("Chrome Facebook #1", () => {}, async () => {
      n++;
      throw classifyPublishError(GONE, false, "Chrome Facebook #1", "");
    }, 0);
    const e = await p.catch((x) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e.code).toBe("BROWSER_PUBLISH_FAILED");
    expect(browserFailedBeforePosting(e)).toBe(true);
    expect(n).toBe(FB_RELAUNCH_TRIES + 1);
  });

  it("đã bấm Đăng thì KHÔNG làm lại", async () => {
    let n = 0;
    const e = await withFbRelaunch("x", () => {}, async () => {
      n++;
      throw classifyPublishError(GONE, true, "x", "");
    }, 0).catch((x) => x);
    expect(e.code).toBe("OUTCOME_UNKNOWN");
    expect(n).toBe(1);
  });
});
