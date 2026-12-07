import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

// Only this system's tests — services/zl-crm has its own test suite.
export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "evals/**/*.test.ts"], exclude: ["**/node_modules/**", "services/**"],
    // Test KHÔNG được chạm Chrome Flow thật của máy (cổng 9333): closeFlowBrowser() gửi lệnh đóng tới cổng này, từng làm tắt Chrome Flow
    // đang chạy video của Sếp mỗi khi chạy `pnpm test`. Cổng giả không có ai lắng nghe → test không đụng được vào Chrome thật.
    // Danh sách hộp Chrome Facebook của test nằm ở thư mục tạm: trước đây test xoá data/fb-chrome-boxes.json THẬT, hộp của TAKI/REMIN
    // bị gán cho doanh nghiệp test và mất danh sách Page.
    env: { FLOW_CDP_PORT: "59333", FB_CHROME_DATA_DIR: join(tmpdir(), "taki-vitest-fb-chrome") },
  },
});
