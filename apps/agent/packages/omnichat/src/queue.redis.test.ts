/**
 * GĐ3 bước 4 — hàng đợi thật trên Redis TẠM (mặc định 127.0.0.1:6391; đổi bằng OMNICHAT_TEST_REDIS_URL).
 * Không có Redis tạm → bỏ qua. Không bao giờ chạy trên bus thật 6380. Mỗi lần chạy một tiền tố khoá riêng, dọn sau khi xong.
 */
import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { QUEUES } from "@opc/channel-sdk";
import { ClaudeChatApi } from "@dotaka/llm-gateway/claude-api";
import { createFakeMessagesClient } from "./fake-model.ts";
import { BudgetBook } from "./pipeline.ts";
import { latestKey, startOmnichat } from "./queue.ts";
import { SkillLibrary } from "./skills.ts";
import { ctx, fakeCrm, NOW } from "./test-fixtures.ts";

const URL = process.env.OMNICHAT_TEST_REDIS_URL ?? "redis://127.0.0.1:6391";
if (/:6380\b/.test(URL)) throw new Error("Không chạy test trên bus thật (6380)");

async function reachable(): Promise<boolean> {
  const r = new Redis(URL, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 500, retryStrategy: () => null });
  try { await r.connect(); return (await r.ping()) === "PONG"; } catch { return false; } finally { r.disconnect(); }
}
const ok = await reachable();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 8000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error("hết giờ chờ"); await wait(50); }
}

describe.skipIf(!ok)("hàng đợi thật (Redis tạm)", () => {
  const prefix = `omnichat-test-${randomUUID().slice(0, 8)}`;
  const redis = new Redis(URL, { maxRetriesPerRequest: 3 });
  const conns: Redis[] = [];
  const inbound = new Queue(QUEUES.agentInbound, { connection: redis, prefix });
  const crm = fakeCrm(ctx());
  const activeBy = new Map<string, number>();
  let maxSameConv = 0;
  let maxAll = 0;
  const seen: string[] = [];
  const contextCalls: string[] = [];
  // Ngữ cảnh "chậm" 600ms để thử khách nhắn tiếp trong lúc đang soạn.
  crm.context = async (conversationId: string) => {
    activeBy.set(conversationId, (activeBy.get(conversationId) ?? 0) + 1);
    maxSameConv = Math.max(maxSameConv, activeBy.get(conversationId)!);
    maxAll = Math.max(maxAll, [...activeBy.values()].reduce((a, b) => a + b, 0));
    contextCalls.push(conversationId);
    await wait(600);
    activeBy.set(conversationId, activeBy.get(conversationId)! - 1);
    return ctx({ conversation: { id: conversationId } });
  };
  const runtime = startOmnichat({
    redis,
    workerConnection: () => { const c = new Redis(URL, { maxRetriesPerRequest: null }); conns.push(c); return c; },
    deps: { crm, claude: new ClaudeChatApi({ client: createFakeMessagesClient() }), budgets: new BudgetBook(async () => 0, () => NOW.getTime()), skills: new SkillLibrary(), now: () => NOW },
    debounceMs: 400,
    concurrency: 4,
    prefix,
    log: () => {},
  });
  runtime.worker.on("completed", (job) => { seen.push((job.data as { messageId: string }).messageId); });

  const msg = (conv: string, mid: string, sentAt: string, over: Record<string, unknown> = {}) => ({
    id: randomUUID(), orgId: "org-1", channelType: "messenger", channelAccountId: "ca-1", externalThreadId: conv, externalMessageId: mid,
    direction: "inbound", origin: "contact", sender: { externalId: "u" }, threadType: "direct", contentType: "text", text: "hi",
    attachments: [], sentAt, historical: false, crm: { conversationId: conv, messageId: mid }, raw: null, ...over,
  });

  beforeAll(async () => { await runtime.worker.waitUntilReady(); await runtime.intake.waitUntilReady(); });
  afterAll(async () => {
    await runtime.close();
    await inbound.obliterate({ force: true }).catch(() => {});
    await runtime.turns.obliterate({ force: true }).catch(() => {});
    await inbound.close();
    const keys = await redis.keys(`${prefix}:*`);
    if (keys.length) await redis.del(...keys);
    const latest = await redis.keys("omnichat:latest:qtest-*");
    if (latest.length) await redis.del(...latest);
    for (const c of conns) c.disconnect();
    redis.disconnect();
  });

  it("3 tin liền nhau cùng hội thoại → MỘT lượt, xử lý tin cuối; tin nhóm/ra bị lọc", async () => {
    const conv = `qtest-a-${randomUUID().slice(0, 6)}`;
    await inbound.add("m", msg(conv, "a1", "2026-12-08T02:59:01.000Z"));
    await wait(100);
    await inbound.add("m", msg(conv, "a2", "2026-12-08T02:59:02.000Z"));
    await inbound.add("m", msg(conv, "g1", "2026-12-08T02:59:02.500Z", { threadType: "group" }));
    await wait(100);
    await inbound.add("m", msg(conv, "a3", "2026-12-08T02:59:03.000Z"));
    await until(() => seen.includes("a3"));
    await wait(800);
    expect(contextCalls.filter((c) => c === conv)).toHaveLength(1);
    expect(seen.filter((m) => m.startsWith("a") || m === "g1")).toEqual(["a3"]);
    expect(JSON.parse((await redis.get(latestKey(conv)))!)).toMatchObject({ messageId: "a3" });
  });

  it("khách nhắn tiếp lúc đang soạn → lượt thứ hai CHỈ chạy sau lượt đầu (không song song); hội thoại khác chạy song song được", async () => {
    const conv = `qtest-b-${randomUUID().slice(0, 6)}`;
    const other = `qtest-c-${randomUUID().slice(0, 6)}`;
    maxAll = 0;
    await inbound.add("m", msg(conv, "b1", "2026-12-08T02:59:10.000Z"));
    await until(() => contextCalls.includes(conv)); // lượt 1 đang soạn
    await inbound.add("m", msg(conv, "b2", "2026-12-08T02:59:11.000Z"));
    await inbound.add("m", msg(other, "c1", "2026-12-08T02:59:11.000Z"));
    await until(() => seen.includes("b2") && seen.includes("c1"));
    expect(seen.filter((m) => m.startsWith("b"))).toEqual(["b1", "b2"]);
    expect(contextCalls.filter((c) => c === conv)).toHaveLength(2);
    expect(maxSameConv).toBe(1); // không bao giờ 2 lượt cùng hội thoại chạy song song
    expect(maxAll).toBe(2); // conv và other chạy song song
  });
});
