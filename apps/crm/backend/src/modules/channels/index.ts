/**
 * modules/channels — TAKI OmniChat GĐ1 (12/2026): Zalo lên hàng đợi đa kênh.
 * GĐ2: thêm omni-relay (kênh ngoài Zalo đã lưu qua route ingest) — con trỏ riêng, không đụng relay Zalo.
 *
 * TẮT HOÀN TOÀN khi không đặt CHANNEL_BUS_REDIS_URL → ZL CRM chạy y như trước GĐ1.
 * Biến môi trường:
 *   CHANNEL_BUS_REDIS_URL  Redis của bus (vd redis://127.0.0.1:6380) — KHÁC REDIS_URL của ZL CRM
 *   OPC_INTERNAL_TOKEN     token cho route gửi nội bộ (Gateway dùng chung)
 *   CHANNEL_RELAY_START    now (mặc định) | all — lần đầu phát từ lúc bật hay từ đầu lịch sử
 *   GATEWAY_URL            Gateway cho gửi tin kênh mới + trang Kênh (mặc định http://127.0.0.1:3210)
 *   CHATWOOT_PUBLIC_URL    địa chỉ HTTPS công khai của Chatwoot cho mã nhúng chat web (bước 11: https://chat.takiuni.com);
 *                          chưa đặt = trang Kênh báo "chưa mở ra internet"
 */
import cron from 'node-cron';
import { logger } from '../../shared/utils/logger.js';
import { runChannelSync } from './channel-sync.js';
import { startZaloRelay, stopZaloRelay } from './zalo-relay.js';
import { startOmniRelay, stopOmniRelay } from './omni-relay.js';

let syncTask: ReturnType<typeof cron.schedule> | null = null;
let syncRunning = false;

async function syncOnce(): Promise<void> {
  if (syncRunning) return;
  syncRunning = true;
  try {
    await runChannelSync();
  } catch (err) {
    logger.error('[channels.sync] lỗi:', err);
  } finally {
    syncRunning = false;
  }
}

export function channelsEnabled(): boolean {
  return Boolean(process.env.CHANNEL_BUS_REDIS_URL);
}

export async function startChannelsModule(): Promise<void> {
  const url = process.env.CHANNEL_BUS_REDIS_URL;
  if (!url) {
    logger.info('[channels] CHANNEL_BUS_REDIS_URL chưa đặt — module đa kênh tắt');
    return;
  }
  // Đồng bộ trước để relay có sẵn ChannelAccount; lỗi không chặn relay (relay tự tạo khi thiếu).
  await syncOnce();
  syncTask = cron.schedule('*/5 * * * *', () => void syncOnce());
  const startFrom = process.env.CHANNEL_RELAY_START === 'all' ? 'all' : 'now';
  await startZaloRelay(url, { startFrom });
  await startOmniRelay(url);
}

export async function stopChannelsModule(): Promise<void> {
  syncTask?.stop();
  syncTask = null;
  await stopZaloRelay();
  await stopOmniRelay();
}
