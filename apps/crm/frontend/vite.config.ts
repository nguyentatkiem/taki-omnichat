import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import vuetify from 'vite-plugin-vuetify';
import { fileURLToPath } from 'node:url';

/** Hộp thư web chạy ẩn (Chatwoot) trên máy chủ. */
/**
 * Vite dev chặn mọi <script> tải chéo cổng (rejectNoCorsRequestMiddleware) và đứng TRƯỚC phần chuyển tiếp. Website khách
 * nhúng SDK widget bằng <script> thường → nới RIÊNG đường /packs/ (SDK công khai của hộp thư web, ngoài internet vốn mở);
 * mã nguồn OmniChat vẫn được Vite bảo vệ. Chỉ ảnh hưởng bản dev; bản chạy thật không qua Vite.
 */
const widgetSdkCrossOrigin: Plugin = {
  name: 'omnichat-widget-sdk-cross-origin',
  configureServer(server) {
    // Bộ chặn của Vite chạy trước mọi plugin → sửa ở máy chủ HTTP, trước khi Vite nhận yêu cầu.
    server.httpServer?.prependListener('request', (req) => {
      if (req.url?.startsWith('/packs/')) delete req.headers['sec-fetch-mode'];
    });
  },
};

const CHATWOOT_TARGET = process.env.VITE_CHATWOOT_PROXY_TARGET || 'http://localhost:3100';

export default defineConfig({
  plugins: [widgetSdkCrossOrigin, 
    vue(),
    vuetify({ autoImport: true }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Perf 2026-06-19: tách vendor nặng thành chunk riêng, cacheable độc lập
        // (route components đã lazy-load qua router). Tránh gộp tất cả vào 1 entry chunk.
        manualChunks(id: string) {
          if (id.includes('node_modules/vuetify')) return 'vuetify';
          if (id.includes('node_modules/chart.js') || id.includes('vue-chartjs')) return 'charts';
          if (id.includes('@tiptap')) return 'editor';
          if (id.includes('socket.io-client') || id.includes('engine.io-client')) return 'socket';
          if (id.includes('node_modules/xlsx') || id.includes('node_modules/exceljs')) return 'spreadsheet';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Lô gộp (09/12/2026): widget chat web đi qua CHÍNH địa chỉ OmniChat, chuyển tiếp ngầm sang hộp thư web (Chatwoot
      // chạy ẩn). Chỉ các đường dẫn widget, đúng danh sách mở ra internet ở infra/chatwoot/chat.takiuni.com.caddy.
      // Phải đứng TRƯỚC '/api' (Vite khớp theo thứ tự khai báo).
      ...Object.fromEntries(
        ['^/widget(\\?|$)', '^/api/v1/widget/', '^/packs/', '^/vite/', '^/brand-assets/', '^/audio/', '^/rails/active_storage/']
          .map((p) => [p, { target: CHATWOOT_TARGET, changeOrigin: true }]),
      ),
      '^/cable': { target: CHATWOOT_TARGET, changeOrigin: true, ws: true },
      // Cho phép đổi cổng backend qua env (mặc định 3000) — tránh xung đột cổng khi
      // dev nhiều app cùng máy. VD: VITE_API_PROXY_TARGET=http://localhost:3001
      '/api': process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000',
      '/socket.io': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000',
        ws: true,
      },
    },
  },
});
