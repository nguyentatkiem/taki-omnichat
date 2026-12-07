/**
 * channel-sync.ts — TAKI OmniChat GĐ1 (12/2026).
 *
 * Giữ dữ liệu đa kênh khớp với dữ liệu Zalo có sẵn. CHỈ ghi vào bảng/cột MỚI:
 *   1. Mỗi ZaloAccount (chưa purge) có đúng 1 ChannelAccount type `zalo_personal`.
 *   2. conversations.channel_account_id / channel_type được điền theo nick Zalo của hội thoại.
 *   3. contact_identities: danh tính Zalo của khách (zaloGlobalId ưu tiên, không có thì `uid:<zaloUid>`).
 *
 * Idempotent, theo lô nhỏ (không khoá bảng lâu). Chạy lúc khởi động + mỗi 5 phút (index.ts).
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';

const BATCH = 1000;
/** Chặn vòng lặp vô hạn nếu có lỗi logic — 1000 lô × 1000 dòng = 1 triệu dòng/lần chạy. */
const MAX_BATCHES = 1000;

export interface ChannelSyncResult {
  channelAccountsCreated: number;
  conversationsLinked: number;
  identitiesCreated: number;
  durationMs: number;
}

function zaloStatusToChannelStatus(archivedAt: Date | null): string {
  return archivedAt ? 'archived' : 'active';
}

/** Tạo ChannelAccount cho nick Zalo chưa có. Trả về số bản ghi tạo mới. */
export async function ensureZaloChannelAccounts(): Promise<number> {
  const missing = await prisma.zaloAccount.findMany({
    where: { purged: false, channelAccount: { is: null } },
    select: { id: true, orgId: true, zaloUid: true, displayName: true, archivedAt: true },
  });
  let created = 0;
  for (const z of missing) {
    try {
      await prisma.channelAccount.create({
        data: {
          orgId: z.orgId,
          type: 'zalo_personal',
          displayName: z.displayName,
          externalAccountId: z.zaloUid,
          status: zaloStatusToChannelStatus(z.archivedAt),
          zaloAccountId: z.id,
          // Luật cứng: Zalo cá nhân mặc định chỉ soạn nháp.
          autonomyLevel: 0,
        },
      });
      created++;
    } catch (err: any) {
      // P2002: tiến trình khác vừa tạo (2 bản CRM cùng chạy) → bỏ qua.
      if (err?.code !== 'P2002') throw err;
    }
  }
  return created;
}

/** Tìm (hoặc tạo) ChannelAccount của một nick Zalo — dùng khi relay gặp nick mới trước lần sync. */
export async function channelAccountIdForZalo(zaloAccountId: string): Promise<string | null> {
  const found = await prisma.channelAccount.findUnique({ where: { zaloAccountId }, select: { id: true } });
  if (found) return found.id;
  await ensureZaloChannelAccounts();
  const again = await prisma.channelAccount.findUnique({ where: { zaloAccountId }, select: { id: true } });
  return again?.id ?? null;
}

/** Điền channel_account_id cho hội thoại Zalo chưa có, từng lô. */
export async function backfillConversationChannels(): Promise<number> {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const n = await prisma.$executeRaw`
      UPDATE "conversations" AS c
      SET "channel_account_id" = ca."id", "channel_type" = 'zalo_personal'
      FROM "channel_accounts" AS ca
      WHERE ca."zalo_account_id" = c."zalo_account_id"
        AND c."id" IN (
          SELECT "id" FROM "conversations"
          WHERE "channel_account_id" IS NULL
          LIMIT ${BATCH}
        )`;
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

/**
 * Tạo ContactIdentity Zalo cho khách chưa có. Duyệt theo khoá id (keyset) nên khách bị trùng danh
 * tính (2 hồ sơ chưa gộp cùng zaloGlobalId) không làm kẹt vòng lặp: bản đầu giữ danh tính, bản sau bỏ qua.
 */
export async function backfillZaloIdentities(): Promise<number> {
  let total = 0;
  let lastId = '';
  for (let i = 0; i < MAX_BATCHES; i++) {
    const page = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "contacts" WHERE "id" > ${lastId} ORDER BY "id" LIMIT ${BATCH}`;
    if (page.length === 0) break;
    const ids = page.map((r) => r.id);
    lastId = ids[ids.length - 1]!;
    total += await prisma.$executeRaw`
      INSERT INTO "contact_identities" ("id", "org_id", "contact_id", "channel_type", "external_id", "display_name", "verified", "created_at")
      SELECT gen_random_uuid()::text, c."org_id", c."id", 'zalo_personal',
             CASE WHEN COALESCE(c."zalo_global_id", '') <> '' THEN c."zalo_global_id" ELSE 'uid:' || c."zalo_uid" END,
             COALESCE(c."crm_name", c."full_name"), true, now()
      FROM "contacts" AS c
      WHERE c."id" = ANY(${ids})
        AND c."merged_into" IS NULL
        AND (COALESCE(c."zalo_global_id", '') <> '' OR COALESCE(c."zalo_uid", '') <> '')
        AND NOT EXISTS (
          SELECT 1 FROM "contact_identities" ci
          WHERE ci."contact_id" = c."id" AND ci."channel_type" = 'zalo_personal'
        )
      ON CONFLICT ("org_id", "channel_type", "external_id") DO NOTHING`;
    if (page.length < BATCH) break;
  }
  return total;
}

export async function runChannelSync(): Promise<ChannelSyncResult> {
  const started = Date.now();
  const channelAccountsCreated = await ensureZaloChannelAccounts();
  const conversationsLinked = await backfillConversationChannels();
  const identitiesCreated = await backfillZaloIdentities();
  const result = { channelAccountsCreated, conversationsLinked, identitiesCreated, durationMs: Date.now() - started };
  if (channelAccountsCreated || conversationsLinked || identitiesCreated) {
    logger.info(`[channels.sync] ${JSON.stringify(result)}`);
  }
  return result;
}
