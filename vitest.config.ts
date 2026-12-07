import { defineConfig } from 'vitest/config';

// Chỉ chạy test phần mới của opc. apps/crm và apps/agent có bộ test riêng.
export default defineConfig({
  test: {
    include: ['packages/**/src/**/*.test.ts', 'apps/gateway/src/**/*.test.ts'],
  },
});
