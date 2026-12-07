import { chromium, type Browser, type LaunchOptions } from 'playwright-core';

/**
 * Trình duyệt chạy ngầm để chụp trang GitHub và dựng khung hình. TAKI luôn có Google Chrome (Chrome Flow / Chrome Facebook) nên
 * dùng thẳng Chrome cài trên máy — không tải thêm trình duyệt. Thiếu Chrome thì thử Edge, rồi Chromium của Playwright (nếu có).
 * REEL_CHROME = đường dẫn trình duyệt cụ thể (tuỳ chọn).
 * Lưu ý (đo 09/11/2026): chrome-headless-shell của bản Playwright KHÁC phiên bản playwright-core chụp khung chậm hơn Chrome thường
 * (230 s so với 89 s cho video 50 giây) — đừng tự dò headless shell lạ.
 */
export async function launchBrowser(opts: LaunchOptions = {}): Promise<Browser> {
  const tries: LaunchOptions[] = process.env.REEL_CHROME
    ? [{ executablePath: process.env.REEL_CHROME }]
    : [{ channel: 'chrome' }, { channel: 'msedge' }, {}];
  let last: unknown;
  for (const t of tries) {
    try {
      return await chromium.launch({ headless: true, ...t, ...opts });
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`Không mở được Chrome chạy ngầm để dựng hình: ${(last as Error)?.message?.split('\n')[0] ?? last}. Cài Google Chrome hoặc đặt REEL_CHROME.`);
}
