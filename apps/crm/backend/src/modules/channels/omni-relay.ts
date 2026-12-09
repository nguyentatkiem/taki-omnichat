/**
 * omni-relay.ts — TAKI OmniChat GĐ2 (12/2026).
 *
 * Phát tin các kênh NGOÀI Zalo (chat web, Messenger, Instagram… đã lưu qua route ingest) lên cùng
 * hàng đợi `channel-inbound` như relay Zalo — "mọi tin, mọi kênh đi một đường" (GD2.md quyết định 1).
 *
 * Cố ý TÁCH khỏi zalo-relay.ts (relay Zalo đang chạy thật, đang đếm cổng GĐ1 — không đụng):
 * con trỏ riêng (`omni`), khoá advisory riêng, cùng cách bảo đảm không mất tin:
 * con trỏ trong DB tiến sau khi phát · chỉ đọc tin đã lưu quá SETTLE_MS · quét lại 15 phút · jobId ổn định.
 */
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { CHANNEL_INBOUND_QUEUE, messageJobId, type NormalizedMessage } from './channel-contract.js';
import { BATCH, SETTLE_MS } from './zalo-relay.js';
import { omniRowToNormalized, type OmniRow } from './omni-normalize.js';

export const OMNI_RELAY_ID = 'omni';
export const OMNI_RELAY_LOCK_KEY = 740_610_102;
const IDLE_MS = 1_000;
const ERROR_BACKOFF_MS = 5_000;
const SWEEP_EVERY_MS = 5 * 60_000;
const SWEEP_WINDOW_MS = 15 * 60_000;

const iso = (d: Date) => d.toISOString();

async function selectRows(db: { $queryRaw: typeof prisma.$queryRaw }, after: { createdAt: Date; id: string }, until: Date, limit: number): Promise<OmniRow[]> {
  return db.$queryRaw<OmniRow[]>`
    SELECT m."id", m."conversation_id" AS "conversationId", m."external_id" AS "externalId",
           m."sender_type" AS "senderType", m."sender_uid" AS "senderUid", m."sender_name" AS "senderName",
           m."content", m."content_type" AS "contentType", m."attachments", m."sent_at" AS "sentAt",
           m."created_at" AS "createdAt", m."origin", m."sent_via" AS "sentVia", m."raw",
           c."org_id" AS "orgId", c."threadType" AS "threadType" /* cột không có @map */, c."external_thread_id" AS "externalThreadId",
           c."contact_id" AS "contactId", c."channel_account_id" AS "channelAccountId", c."channel_type" AS "channelType"
    FROM "messages" AS m
    JOIN "conversations" AS c ON c."id" = m."conversation_id"
    WHERE (m."created_at", m."id") > (${iso(after.createdAt)}::timestamp(3), ${after.id})
      AND m."created_at" <= ${iso(until)}::timestamp(3)
      AND c."channel_type" IS NOT NULL AND c."channel_type" <> 'zalo_personal'
    ORDER BY m."created_at", m."id"
    LIMIT ${limit}`;
}

export type Publish = (batch: NormalizedMessage[]) => Promise<void>;

function normalizeAll(rows: OmniRow[]): NormalizedMessage[] {
  const out: NormalizedMessage[] = [];
  for (const r of rows) {
    const m = omniRowToNormalized(r);
    if (m) out.push(m);
    else logger.warn(`[channels.omni] bỏ qua tin ${r.id}: hội thoại thiếu tài khoản kênh / thread`);
  }
  return out;
}

/** Một nhịp: đọc tin mới sau con trỏ → phát → tiến con trỏ. Lần đầu bắt đầu từ lúc bật. */
export async function omniRelayTick(publish: Publish, now = new Date()): Promise<{ published: number; scanned: number; skipped?: 'locked' }> {
  return prisma.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(${OMNI_RELAY_LOCK_KEY}) AS "locked"`;
    if (!lock[0]?.locked) return { published: 0, scanned: 0, skipped: 'locked' as const };
    let cursor = await tx.channelRelayCursor.findUnique({ where: { id: OMNI_RELAY_ID } });
    if (!cursor) {
      // Kênh mới chưa có lịch sử trước GĐ2 → phát từ đầu (không có gì cũ để dồn).
      cursor = await tx.channelRelayCursor.create({ data: { id: OMNI_RELAY_ID, lastCreatedAt: new Date(0), lastId: '' } });
      logger.info('[channels.omni] tạo con trỏ mới');
    }
    const rows = await selectRows(tx, { createdAt: cursor.lastCreatedAt, id: cursor.lastId }, new Date(now.getTime() - SETTLE_MS), BATCH);
    if (rows.length === 0) return { published: 0, scanned: 0 };
    const messages = normalizeAll(rows);
    if (messages.length) await publish(messages);
    const last = rows[rows.length - 1]!;
    await tx.channelRelayCursor.update({
      where: { id: OMNI_RELAY_ID },
      data: { lastCreatedAt: last.createdAt, lastId: last.id, published: { increment: messages.length } },
    });
    return { published: messages.length, scanned: rows.length };
  }, { timeout: 30_000, maxWait: 10_000 });
}

export async function omniRelaySweep(publish: Publish, now = new Date()): Promise<number> {
  const cursor = await prisma.channelRelayCursor.findUnique({ where: { id: OMNI_RELAY_ID } });
  if (!cursor) return 0;
  const until = new Date(Math.min(now.getTime() - SETTLE_MS, cursor.lastCreatedAt.getTime()));
  let after = { createdAt: new Date(now.getTime() - SWEEP_WINDOW_MS), id: '' };
  let total = 0;
  for (let i = 0; i < 100; i++) {
    const rows = await selectRows(prisma, after, until, BATCH);
    if (rows.length === 0) break;
    const messages = normalizeAll(rows);
    if (messages.length) await publish(messages);
    total += messages.length;
    const last = rows[rows.length - 1]!;
    after = { createdAt: last.createdAt, id: last.id };
    if (rows.length < BATCH) break;
  }
  return total;
}

// ── Chạy thật ────────────────────────────────────────────────────────────────

let running = false;
let loopTimer: NodeJS.Timeout | null = null;
let sweepTimer: NodeJS.Timeout | null = null;
let queue: Queue | null = null;
let redis: Redis | null = null;

export async function startOmniRelay(redisUrl: string): Promise<void> {
  if (running) return;
  running = true;
  redis = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: false });
  redis.on('error', (err) => logger.warn(`[channels.omni] Redis: ${err.message}`));
  queue = new Queue(CHANNEL_INBOUND_QUEUE, {
    connection: redis,
    defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 2_000 }, removeOnComplete: { age: 86_400 }, removeOnFail: { age: 7 * 86_400 } },
  });
  const q = queue;
  const publish: Publish = async (batch) => {
    await q.addBulk(batch.map((m) => ({ name: 'message', data: m, opts: { jobId: messageJobId(m) } })));
  };

  const loop = async () => {
    if (!running) return;
    let delay = IDLE_MS;
    try {
      if (redis?.status !== 'ready') delay = ERROR_BACKOFF_MS;
      else if ((await omniRelayTick(publish)).scanned === BATCH) delay = 0;
    } catch (err) {
      logger.error('[channels.omni] lỗi nhịp phát (con trỏ không tiến, sẽ thử lại):', err);
      delay = ERROR_BACKOFF_MS;
    }
    if (running) loopTimer = setTimeout(loop, delay);
  };
  loopTimer = setTimeout(loop, 0);
  sweepTimer = setInterval(() => {
    if (redis?.status !== 'ready') return;
    omniRelaySweep(publish).catch((err) => logger.error('[channels.omni] lỗi quét lại:', err));
  }, SWEEP_EVERY_MS);
  logger.info(`[channels.omni] đã bật — phát tin kênh ngoài Zalo lên hàng đợi ${CHANNEL_INBOUND_QUEUE}`);
}

export async function stopOmniRelay(): Promise<void> {
  running = false;
  if (loopTimer) clearTimeout(loopTimer);
  if (sweepTimer) clearInterval(sweepTimer);
  loopTimer = sweepTimer = null;
  await queue?.close().catch(() => {});
  redis?.disconnect();
  queue = null;
  redis = null;
}
