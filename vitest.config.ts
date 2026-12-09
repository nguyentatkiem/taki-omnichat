import { defineConfig } from 'vitest/config';

// Test phần mới của opc (gói, Gateway, não AI). apps/crm có bộ test riêng.
export default defineConfig({
  test: {
    include: ['packages/**/src/**/*.test.ts', 'apps/gateway/src/**/*.test.ts', 'apps/brain/src/**/*.test.ts', 'apps/brain/evals/**/*.test.ts'],
  },
});
