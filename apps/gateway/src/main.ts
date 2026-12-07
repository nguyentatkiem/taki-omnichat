/**
 * Channel Gateway — TAKI OmniChat GĐ1. Chạy: pnpm --filter @opc/gateway dev (đọc apps/gateway/.env)
 *
 * - Worker đọc hàng đợi `channel-inbound` (ZL CRM relay + adapter khác phát vào) → kiểm hợp đồng → ghi sổ
 *   → (AGENT_INBOUND_ENABLED=1) chuyển tin khách sang `agent-inbound` cho AI.
 * - HTTP 127.0.0.1:3210: /health, /send, /ledger/:day.
 */
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { QUEUES, type ChannelAdapter, type ChannelType } from '@opc/channel-sdk';
import { createZaloPersonalAdapter } from '@opc/adapter-zalo-personal';
import { ContractViolation, processInbound } from './inbound.ts';
import { Ledger } from './ledger.ts';
import { buildServer } from './server.ts';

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

const app = buildServer({ adapters, ledger, internalToken, busStatus: () => redis.status, logger: true });
await app.listen({ host, port });
console.log(`✅ Channel Gateway: http://${host}:${port} · bus ${busUrl.replace(/\/\/.*@/, '//*:*@')} · AI inbound ${agentEnabled ? 'BẬT' : 'tắt'}`);

const shutdown = async () => {
  await app.close().catch(() => {});
  await worker.close().catch(() => {});
  await agentQueue?.close().catch(() => {});
  redis.disconnect();
  workerRedis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
