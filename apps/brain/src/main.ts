/**
 * Bộ AI chat khách — TAKI OmniChat GĐ3 (process riêng). Chạy: pnpm --filter @opc/brain start (đọc apps/brain/.env)
 *
 * Cần: CHANNEL_BUS_REDIS_URL, OPC_INTERNAL_TOKEN (giống Gateway / ZL CRM), CRM_INTERNAL_URL (mặc định 127.0.0.1:3000),
 * TAKI_CLAUDE_API_KEY — hoặc OMNICHAT_FAKE_MODEL=1 để chạy thử bằng model giả (không tốn tiền).
 * Bước 4 chỉ soạn NHÁP + ghi AgentRun; không gửi gì cho khách. AI tắt (agent_settings.enabled=false, mặc định) → không làm gì.
 * Bước 9: OMNICHAT_PANCAKE_API_KEY + OMNICHAT_PANCAKE_SHOP_ID → có công cụ tra đơn Pancake (chỉ đọc).
 */
import { Redis } from "ioredis";
import { ClaudeChatApi } from "./llm/claude-api.ts";
import { createCrmClient } from "./crm-client.ts";
import { createFakeMessagesClient } from "./fake-model.ts";
import { pancakeFromEnv } from "./pancake.ts";
import { BudgetBook } from "./pipeline.ts";
import { DEFAULT_DEBOUNCE_MS, startOmnichat } from "./queue.ts";
import { SkillLibrary } from "./skills.ts";

function need(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    console.error(`❌ Thiếu biến môi trường ${name} (xem apps/brain/.env.example, phần TAKI OmniChat)`);
    process.exit(1);
  }
  return v;
}

const busUrl = need("CHANNEL_BUS_REDIS_URL");
const token = need("OPC_INTERNAL_TOKEN");
const crmUrl = process.env.CRM_INTERNAL_URL?.trim() || "http://127.0.0.1:3000";
const fake = process.env.OMNICHAT_FAKE_MODEL === "1";
const debounceMs = Number(process.env.OMNICHAT_DEBOUNCE_MS ?? DEFAULT_DEBOUNCE_MS);
const concurrency = Number(process.env.OMNICHAT_CONCURRENCY ?? 4);

const claude = new ClaudeChatApi(fake ? { client: createFakeMessagesClient() } : {});
if (!claude.ready()) {
  console.error("❌ Chưa có TAKI_CLAUDE_API_KEY. Đặt key, hoặc OMNICHAT_FAKE_MODEL=1 để chạy thử bằng model giả.");
  process.exit(1);
}

const crm = createCrmClient({ baseUrl: crmUrl, token });
const pancake = pancakeFromEnv();
const redis = new Redis(busUrl, { maxRetriesPerRequest: 3 });
const runtime = startOmnichat({
  redis,
  workerConnection: () => new Redis(busUrl, { maxRetriesPerRequest: null }),
  deps: { crm, claude, budgets: new BudgetBook((orgId, day) => crm.spentOnDay(orgId, day)), skills: new SkillLibrary(), pancake },
  debounceMs: Number.isFinite(debounceMs) && debounceMs >= 0 ? debounceMs : DEFAULT_DEBOUNCE_MS,
  concurrency: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 4,
});
console.log(`✅ Bộ AI chat khách: bus ${busUrl.replace(/\/\/.*@/, "//*:*@")} · ZL CRM ${crmUrl} · model ${fake ? "GIẢ (bản thử)" : "Claude API"} · gom tin ${debounceMs / 1000}s · tra đơn Pancake ${pancake ? "bật" : "tắt"}`);

// Bước 14: Redis của bus mất thì runtime.close() có thể treo mãi (BullMQ chờ kết nối) → SIGTERM không tắt được process.
// Cho tối đa 10 giây để xong lượt đang chạy, quá thì thoát luôn (job chưa xong vẫn nằm trong hàng đợi bền, bật lại chạy tiếp).
let stopping = false;
const shutdown = async () => {
  if (stopping) process.exit(1);
  stopping = true;
  const force = setTimeout(() => {
    console.error("⚠️ Bộ AI chat khách: đóng hàng đợi quá 10 giây (bus mất kết nối?) — thoát luôn.");
    process.exit(1);
  }, 10_000);
  force.unref();
  try {
    await runtime.close();
  } finally {
    redis.disconnect();
    process.exit(0);
  }
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
