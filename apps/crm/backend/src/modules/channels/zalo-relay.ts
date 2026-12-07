/**
 * zalo-relay.ts — TAKI OmniChat GĐ1 (12/2026).
 *
 * Phát MỌI tin Zalo (vào + ra) lên hàng đợi chung `channel-inbound` (BullMQ, Redis riêng) mà
 * KHÔNG sửa đường nhận tin Zalo: đọc bảng `messages` theo con trỏ (created_at, id).
 *
 * Bảo đảm không mất tin:
 *   - Con trỏ lưu trong DB (channel_relay_cursors), chỉ tiến SAU KHI phát thành công (cùng transaction).
 *   - Chỉ đọc tin đã lưu quá SETTLE_MS → tránh bỏ sót tin của transaction commit chậm.
 *   - Quét lại 15 phút gần nhất mỗi 5 phút (sweep) → bù tin commit chậm hơn nữa.
 *   - Phát trùng vô hại: jobId ổn định theo (kênh, tài khoản, id tin) → BullMQ bỏ qua.
 *   - Chỉ một tiến trình phát tại một thời điểm: pg_try_advisory_xact_lock.
 */
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { CHANNEL_INBOUND_QUEUE, messageJobId, type NormalizedMessage } from './channel-contract.js';
import { channelAccountIdForZalo } from './channel-sync.js';
import { zaloRowToNormalized, type ZaloMessageRow } from './zalo-normalize.js';

export const RELAY_ID = 'zalo';
/** Khoá advisory cố định cho relay Zalo (số bất kỳ, chỉ cần không trùng khoá khác trong DB). */
export const RELAY_LOCK_KEY = 740_610_101;
export const SETTLE_MS = 2_000;
export const BATCH = 500;
const IDLE_MS = 1_000;
const ERROR_BACKOFF_MS = 5_000;
const SWEEP_EVERY_MS = 5 * 60_000;
const SWEEP_WINDOW_MS = 15 * 60_000;

/** Key Redis do route gửi nội bộ ghi: origin của tin vừa gửi qua Gateway (ai/automation/human). */
export const originKey = (zaloMsgId: string) => `opc:origin:zalo:${zaloMsgId}`;

type Row = ZaloMessageRow & { channelAccountId: string | null; zaloAccountId: string };

export interface RelayDeps {
  publish(batch: NormalizedMessage[]): Promise<void>;
  /** origin đã ghi bởi route gửi nội bộ (nếu có) cho các id tin Zalo. */
  lookupOrigins(zaloMsgIds: string[]): Promise<Map<string, string>>;
  resolveChannelAccount(zaloAccountId: string): Promise<string | null>;
}

const iso = (d: Date) => d.toISOString();

/** Đọc lô tin theo điều kiện thời gian (cột timestamp(3) lưu giờ UTC kiểu Prisma). */
async function selectRows(
  db: { $queryRaw: typeof prisma.$queryRaw },
  after: { createdAt: Date; id: string },
  until: Date,
  limit: number,
): Promise<Row[]> {
  return db.$queryRaw<Row[]>`
    SELECT m."id", m."conversation_id" AS "conversationId", m."zalo_msg_id" AS "zaloMsgId",
           m."sender_type" AS "senderType", m."sender_uid" AS "senderUid", m."sender_name" AS "senderName",
           m."content", m."content_type" AS "contentType", m."attachments", m."quote",
           m."sent_at" AS "sentAt", m."created_at" AS "createdAt", m."sent_via" AS "sentVia",
           m."is_deleted" AS "isDeleted", m."origin",
           c."org_id" AS "orgId", c."threadType" AS "threadType" /* cột không có @map */, c."external_thread_id" AS "externalThreadId",
           c."contact_id" AS "contactId", c."channel_account_id" AS "channelAccountId", c."zalo_account_id" AS "zaloAccountId"
    FROM "messages" AS m
    JOIN "conversations" AS c ON c."id" = m."conversation_id"
    WHERE (m."created_at", m."id") > (${iso(after.createdAt)}::timestamp(3), ${after.id})
      AND m."created_at" <= ${iso(until)}::timestamp(3)
      AND (c."channel_type" IS NULL OR c."channel_type" = 'zalo_personal')
    ORDER BY m."created_at", m."id"
    LIMIT ${limit}`;
}

/** Chuyển lô dòng → tin chuẩn hoá. Dòng không xác định được tài khoản kênh bị bỏ (có log). */
export async function normalizeRows(rows: Row[], deps: RelayDeps): Promise<{ messages: NormalizedMessage[]; originUpdates: Array<{ id: string; origin: string }> }> {
  const accountCache = new Map<string, string | null>();
  const selfIds = rows.filter((r) => r.senderType === 'self' && !r.origin && r.zaloMsgId).map((r) => r.zaloMsgId!);
  const origins = selfIds.length ? await deps.lookupOrigins(selfIds) : new Map<string, string>();
  const messages: NormalizedMessage[] = [];
  const originUpdates: Array<{ id: string; origin: string }> = [];
  for (const r of rows) {
    let accountId = r.channelAccountId;
    if (!accountId) {
      if (!accountCache.has(r.zaloAccountId)) accountCache.set(r.zaloAccountId, await deps.resolveChannelAccount(r.zaloAccountId));
      accountId = accountCache.get(r.zaloAccountId) ?? null;
    }
    if (!accountId) {
      logger.warn('[channels.relay] bỏ qua tin %s: không xác định được ChannelAccount cho nick %s', r.id, r.zaloAccountId);
      continue;
    }
    const knownOrigin = r.zaloMsgId ? origins.get(r.zaloMsgId) : undefined;
    const row = knownOrigin ? { ...r, origin: knownOrigin } : r;
    if (knownOrigin) originUpdates.push({ id: r.id, origin: knownOrigin });
    messages.push(zaloRowToNormalized(row, accountId));
  }
  return { messages, originUpdates };
}

/** Một nhịp: đọc tin mới sau con trỏ → phát → tiến con trỏ. Trả số tin đã phát. */
export async function relayTick(deps: RelayDeps, now = new Date(), startFrom: 'now' | 'all' = 'now'): Promise<{ published: number; scanned: number; skipped?: 'locked' }> {
  return prisma.$transaction(async (tx) => {
    const lock = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(${RELAY_LOCK_KEY}) AS "locked"`;
    if (!lock[0]?.locked) return { published: 0, scanned: 0, skipped: 'locked' as const };

    let cursor = await tx.channelRelayCursor.findUnique({ where: { id: RELAY_ID } });
    if (!cursor) {
      // Lần đầu: mặc định chỉ phát tin MỚI từ lúc bật (không dồn toàn bộ lịch sử lên bus).
      cursor = await tx.channelRelayCursor.create({
        data: { id: RELAY_ID, lastCreatedAt: startFrom === 'all' ? new Date(0) : now, lastId: '' },
      });
      logger.info('[channels.relay] tạo con trỏ mới, bắt đầu từ %s', iso(cursor.lastCreatedAt));
    }

    const rows = await selectRows(tx, { createdAt: cursor.lastCreatedAt, id: cursor.lastId }, new Date(now.getTime() - SETTLE_MS), BATCH);
    if (rows.length === 0) return { published: 0, scanned: 0 };

    const { messages, originUpdates } = await normalizeRows(rows, deps);
    if (messages.length) await deps.publish(messages);
    for (const u of originUpdates) {
      await tx.$executeRaw`UPDATE "messages" SET "origin" = ${u.origin} WHERE "id" = ${u.id} AND "origin" IS NULL`;
    }

    const last = rows[rows.length - 1]!;
    await tx.channelRelayCursor.update({
      where: { id: RELAY_ID },
      data: { lastCreatedAt: last.createdAt, lastId: last.id, published: { increment: messages.length } },
    });
    return { published: messages.length, scanned: rows.length };
  }, { timeout: 30_000, maxWait: 10_000 });
}

/** Quét lại cửa sổ gần đây và phát lại (trùng thì BullMQ bỏ qua). Không đụng con trỏ. */
export async function relaySweep(deps: RelayDeps, now = new Date()): Promise<number> {
  const cursor = await prisma.channelRelayCursor.findUnique({ where: { id: RELAY_ID } });
  if (!cursor) return 0;
  // Không quét xa hơn con trỏ: tin sau con trỏ là việc của relayTick.
  const until = new Date(Math.min(now.getTime() - SETTLE_MS, cursor.lastCreatedAt.getTime()));
  let after = { createdAt: new Date(now.getTime() - SWEEP_WINDOW_MS), id: '' };
  let total = 0;
  for (let i = 0; i < 100; i++) {
    const rows = await selectRows(prisma, after, until, BATCH);
    if (rows.length === 0) break;
    const { messages } = await normalizeRows(rows, deps);
    if (messages.length) await deps.publish(messages);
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

export function createBusDeps(q: Queue, r: Redis): RelayDeps {
  return {
    async publish(batch) {
      await q.addBulk(batch.map((m) => ({ name: 'message', data: m, opts: { jobId: messageJobId(m) } })));
    },
    async lookupOrigins(ids) {
      const values = await r.mget(...ids.map(originKey));
      const map = new Map<string, string>();
      ids.forEach((id, i) => { const v = values[i]; if (v) map.set(id, v); });
      return map;
    },
    resolveChannelAccount: channelAccountIdForZalo,
  };
}

export async function startZaloRelay(redisUrl: string, opts: { startFrom?: 'now' | 'all' } = {}): Promise<void> {
  if (running) return;
  running = true;
  redis = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: false });
  redis.on('error', (err) => logger.warn('[channels.relay] Redis: %s', err.message));
  queue = new Queue(CHANNEL_INBOUND_QUEUE, {
    connection: redis,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: { age: 86_400 }, // giữ 24h → jobId còn đó để chống phát trùng khi sweep
      removeOnFail: { age: 7 * 86_400 },
    },
  });
  const deps = createBusDeps(queue, redis);
  const startFrom = opts.startFrom ?? 'now';

  const loop = async () => {
    if (!running) return;
    let delay = IDLE_MS;
    try {
      if (redis?.status !== 'ready') {
        delay = ERROR_BACKOFF_MS; // Redis chưa sẵn sàng → không giữ transaction DB, thử lại sau
      } else {
        const r = await relayTick(deps, new Date(), startFrom);
        if (r.scanned === BATCH) delay = 0; // còn tồn → chạy tiếp ngay
      }
    } catch (err) {
      logger.error('[channels.relay] lỗi nhịp phát (con trỏ không tiến, sẽ thử lại):', err);
      delay = ERROR_BACKOFF_MS;
    }
    if (running) loopTimer = setTimeout(loop, delay);
  };
  loopTimer = setTimeout(loop, 0);

  sweepTimer = setInterval(() => {
    if (redis?.status !== 'ready') return;
    relaySweep(deps).catch((err) => logger.error('[channels.relay] lỗi quét lại:', err));
  }, SWEEP_EVERY_MS);

  logger.info('[channels.relay] đã bật — phát tin Zalo lên hàng đợi %s', CHANNEL_INBOUND_QUEUE);
}

export async function stopZaloRelay(): Promise<void> {
  running = false;
  if (loopTimer) clearTimeout(loopTimer);
  if (sweepTimer) clearInterval(sweepTimer);
  loopTimer = sweepTimer = null;
  await queue?.close().catch(() => {});
  redis?.disconnect();
  queue = null;
  redis = null;
}
