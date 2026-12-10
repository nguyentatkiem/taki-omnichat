/**
 * Channel Gateway — TAKI OmniChat GĐ1. Chạy: pnpm --filter @opc/gateway dev (đọc apps/gateway/.env)
 *
 * - Worker đọc hàng đợi `channel-inbound` (ZL CRM relay + adapter khác phát vào) → kiểm hợp đồng → ghi sổ
 *   → (AGENT_INBOUND_ENABLED=1) chuyển tin khách sang `agent-inbound` cho AI.
 * - HTTP 127.0.0.1:3210: /health, /send (GĐ 2: chống gửi trùng theo idempotencyKey), /ledger/:day, /hooks/chatwoot (GĐ 2).
 * - GĐ 2: worker `chatwoot-events` đưa tin Chatwoot (chat web, Messenger, Instagram) vào ZL CRM;
 *   adapter Chatwoot gửi tin ra. Bật khi đặt đủ CHATWOOT_* trong .env.
 */
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { QUEUES, type ChannelAdapter, type ChannelType } from '@opc/channel-sdk';
import { createZaloPersonalAdapter } from '@opc/adapter-zalo-personal';
import { CHATWOOT_CHANNELS, ChatwootClient, chatwootAccountKey, createChatwootAdapter, toSafeInbox, type SafeInbox } from '@opc/adapter-chatwoot';
import { liveMetaConnect, metaModeFromEnv, mockMetaConnect, type MetaConnect } from './meta-connect.ts';
import { PermanentIngestError, processChatwootEvent } from './chatwoot-hook.ts';
import { createCrmClient } from './crm-client.ts';
import { ContractViolation, processInbound } from './inbound.ts';
import { Ledger } from './ledger.ts';
import { buildServer, type WebInboxInput, type WebInboxPatch } from './server.ts';

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`❌ Thiếu biến môi trường ${name} (xem apps/gateway/.env.example)`);
    process.exit(1);
  }
  return v;
}

const busUrl = need('CHANNEL_BUS_REDIS_URL');
const internalToken = need('OPC_INTERNAL_TOKEN');
const crmUrl = process.env.CRM_INTERNAL_URL ?? 'http://127.0.0.1:3000';
const host = process.env.GATEWAY_HOST ?? '127.0.0.1';
const port = Number(process.env.GATEWAY_PORT ?? 3210);
const agentEnabled = process.env.AGENT_INBOUND_ENABLED === '1';

const redis = new Redis(busUrl, { maxRetriesPerRequest: 3 });
const workerRedis = new Redis(busUrl, { maxRetriesPerRequest: null }); // BullMQ Worker bắt buộc null
const ledger = new Ledger(redis);

const agentQueue = agentEnabled
  ? new Queue(QUEUES.agentInbound, { connection: redis, defaultJobOptions: { removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 14 * 86_400 } } })
  : null;

const worker = new Worker(
  QUEUES.inbound,
  async (job) => {
    try {
      return await processInbound(job.data, {
        ledger,
        ...(agentQueue ? { forwardToAgent: async (m, jobId) => { await agentQueue.add('message', m, { jobId }); } } : {}),
      });
    } catch (err) {
      if (err instanceof ContractViolation) throw new UnrecoverableError(err.message);
      throw err;
    }
  },
  { connection: workerRedis, concurrency: 10 },
);
worker.on('failed', (job, err) => console.error(`[gateway] tin ${job?.id} lỗi (lần ${job?.attemptsMade}): ${err.message}`));

const adapters = new Map<ChannelType, ChannelAdapter>([
  ['zalo_personal', createZaloPersonalAdapter({ crmUrl, internalToken })],
]);

// ── GĐ 2: Chatwoot ẩn ────────────────────────────────────────────────────────
const cw = {
  url: process.env.CHATWOOT_URL ?? '',
  accountId: process.env.CHATWOOT_ACCOUNT_ID ?? '',
  apiToken: process.env.CHATWOOT_API_TOKEN ?? '',
  webhookSecret: process.env.CHATWOOT_WEBHOOK_SECRET ?? '',
  // Lô 10: token Agent Bot để GỬI tin — khách thấy "TAKI Academy" / "Trợ lý AI", không thấy tên tài khoản quản trị.
  staffBotToken: process.env.CHATWOOT_STAFF_BOT_TOKEN ?? '',
  aiBotToken: process.env.CHATWOOT_AI_BOT_TOKEN ?? '',
};
const chatwootOn = Boolean(cw.url && cw.accountId && cw.apiToken && cw.webhookSecret);
let chatwootQueue: Queue | null = null;
let chatwootWorker: Worker | null = null;
let chatwootInboxes: (() => Promise<{ accountId: string; inboxes: SafeInbox[] }>) | undefined;
let meta: MetaConnect | undefined;
let updateWebInbox: ((inboxId: number, input: WebInboxPatch) => Promise<{ accountId: string; inbox: SafeInbox }>) | undefined;
let deleteInbox: ((inboxId: number) => Promise<void>) | undefined;
const metaMode = metaModeFromEnv(process.env);
let createWebInbox: ((input: WebInboxInput) => Promise<{ accountId: string; inbox: SafeInbox }>) | undefined;
if (chatwootOn) {
  const client = new ChatwootClient({
    baseUrl: cw.url, accountId: cw.accountId, apiToken: cw.apiToken,
    senderTokens: { ...(cw.staffBotToken ? { human: cw.staffBotToken } : {}), ...(cw.aiBotToken ? { ai: cw.aiBotToken } : {}) },
  });
  if (!cw.staffBotToken) console.warn('⚠️  Thiếu CHATWOOT_STAFF_BOT_TOKEN: tin nhân viên sẽ hiện TÊN tài khoản quản trị Chatwoot với khách.');
  chatwootInboxes = async () => ({
    accountId: client.accountId,
    inboxes: [
      ...(await client.listInboxesRaw()).map((r) => toSafeInbox(r, client.accountId)).filter((x): x is SafeInbox => x !== null),
      ...(meta?.extraInboxes() ?? []),
    ],
  });
  createWebInbox = async (input) => {
    const inbox = toSafeInbox(await client.createWebInbox(input), client.accountId);
    if (!inbox) throw new Error('Chatwoot trả hộp thư không đọc được');
    return { accountId: client.accountId, inbox };
  };
  updateWebInbox = async (inboxId, input) => {
    const inbox = toSafeInbox(await client.updateWebInbox(inboxId, input), client.accountId);
    if (!inbox) throw new Error('Chatwoot trả hộp thư không đọc được');
    return { accountId: client.accountId, inbox };
  };
  deleteInbox = async (inboxId) => { await client.deleteInbox(inboxId); };
  meta = metaMode === 'live' ? liveMetaConnect(client, toSafeInbox) : metaMode === 'mock' ? mockMetaConnect(client.accountId) : undefined;
  if (meta?.mode === 'mock') console.warn('⚠️  META_CONNECT=mock: nút Kết nối Facebook chạy GIẢ LẬP, không gọi Facebook.');
  for (const type of CHATWOOT_CHANNELS) adapters.set(type, createChatwootAdapter({ type, client }));
  chatwootQueue = new Queue(QUEUES.chatwootEvents, {
    connection: redis,
    defaultJobOptions: { attempts: 8, backoff: { type: 'exponential', delay: 3_000 }, removeOnComplete: { age: 7 * 86_400 }, removeOnFail: { age: 14 * 86_400 } },
  });
  const crm = createCrmClient({ crmUrl, internalToken });
  // concurrency 1: giữ đúng thứ tự tin trong hội thoại; lưu lượng chat thấp nên đủ nhanh.
  chatwootWorker = new Worker(
    QUEUES.chatwootEvents,
    async (job) => {
      try {
        return await processChatwootEvent(job.data, {
          ...crm,
          ...(agentQueue ? { forwardToAgent: async (m, jobId) => { await agentQueue.add('message', m, { jobId }); } } : {}),
          // Lô 10b: tin chào kèm nút. Hỏi ZL CRM (công tắc + nội dung ở Kênh kết nối); lỗi Chatwoot → bỏ, không thử lại
          // (thử lại có thể mở hai hội thoại; thiếu một tin chào thì vô hại).
          sendWelcome: async (w) => {
            const cfg = await crm.welcome(chatwootAccountKey(w.accountId, w.inboxId));
            if (!cfg.send) return { result: 'skipped', detail: cfg.reason ?? 'tin chào tắt' };
            try {
              const r = await client.sendWelcome({
                inboxId: w.inboxId, contactId: w.contactId, sourceId: w.sourceId, text: cfg.text, items: cfg.items,
                opcKey: `welcome-${w.contactInboxId}-${w.previousConversationId ?? 0}`,
              });
              return { result: 'welcome', detail: String(r.conversationId) };
            } catch (err) {
              throw new PermanentIngestError(`không gửi được tin chào: ${(err as Error).message}`);
            }
          },
        });
      } catch (err) {
        if (err instanceof PermanentIngestError) throw new UnrecoverableError(err.message);
        throw err;
      }
    },
    { connection: workerRedis, concurrency: 1 },
  );
  chatwootWorker.on('failed', (job, err) => console.error(`[gateway] sự kiện Chatwoot ${job?.id} lỗi (lần ${job?.attemptsMade}): ${err.message}`));
}

// GĐ 2: chống gửi trùng tin kênh ngoài Zalo — khoá = <kênh>:<id tin CRM>, giữ 24 giờ.
const IDEM_TTL_S = 86_400;
const idemKey = (k: string) => `opc:idem:send:${k}`;
const sendIdempotency = {
  claim: async (k: string) => (await redis.set(idemKey(k), 'pending', 'EX', IDEM_TTL_S, 'NX')) === 'OK',
  get: async (k: string) => {
    const v = await redis.get(idemKey(k));
    if (!v) return null;
    if (v === 'pending') return 'pending' as const;
    try { return JSON.parse(v); } catch { return 'pending' as const; }
  },
  done: async (k: string, result: unknown) => { await redis.set(idemKey(k), JSON.stringify(result), 'EX', IDEM_TTL_S); },
  release: async (k: string) => { await redis.del(idemKey(k)); },
};

const app = buildServer({
  adapters, ledger, internalToken, busStatus: () => redis.status, logger: true, sendIdempotency, chatwootInboxes, createWebInbox, updateWebInbox, deleteInbox, meta, chatwootAccountId: cw.accountId,
  chatwootHook: {
    secret: chatwootOn ? cw.webhookSecret : "", // thiếu cấu hình → route trả 503
    enqueue: async (jobId, payload) => {
      if (!chatwootQueue) throw new Error('Chatwoot chưa bật');
      await chatwootQueue.add('event', payload, { jobId });
    },
  },
});
await app.listen({ host, port });
console.log(`✅ Channel Gateway: http://${host}:${port} · bus ${busUrl.replace(/\/\/.*@/, '//*:*@')} · AI inbound ${agentEnabled ? 'BẬT' : 'tắt'} · Chatwoot ${chatwootOn ? 'BẬT' : 'tắt (thiếu CHATWOOT_*)'}`);

const shutdown = async () => {
  await app.close().catch(() => {});
  await worker.close().catch(() => {});
  await chatwootWorker?.close().catch(() => {});
  await chatwootQueue?.close().catch(() => {});
  await agentQueue?.close().catch(() => {});
  redis.disconnect();
  workerRedis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
