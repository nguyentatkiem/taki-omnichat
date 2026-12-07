/**
 * reconcile-cli.ts — TAKI OmniChat: đối soát "không mất tin".
 * GĐ1: tin Zalo. GĐ2 bước 12: MỌI kênh — mỗi relay (Zalo `zalo`, kênh mới `omni`) có con trỏ riêng
 * nên đối soát riêng từng relay, in số liệu theo từng kênh (Zalo / Chat web / Messenger / Instagram…).
 *
 * So từng ngày (giờ Việt Nam): id tin trong DB ZL CRM  ↔  id tin Gateway đã ghi sổ.
 * Chỉ tính tin relay PHẢI đã phát: lưu sau lúc relay bắt đầu (cursor.started_at) và không vượt con trỏ.
 *
 * Chạy (trong apps/crm/backend, có DATABASE_URL + OPC_INTERNAL_TOKEN):
 *   npx tsx src/modules/channels/reconcile-cli.ts --days 7 [--relay zalo|omni|all] [--gateway http://127.0.0.1:3210] [--since 2026-12-01T00:00:00Z]
 * Mặc định --relay all. Relay chưa chạy lần nào (chưa có con trỏ) → bỏ qua, không tính là lỗi
 * (trừ khi không relay nào chạy). Thoát mã 1 nếu có tin thiếu.
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { CHANNEL_LABEL } from './ingest-validate.js';
import { RELAY_ID } from './zalo-relay.js';
import { OMNI_RELAY_ID } from './omni-relay.js';

const VN_OFFSET_MS = 7 * 3_600_000;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** [đầu ngày, đầu ngày hôm sau) theo giờ VN, đổi ra UTC. */
export function vnDayRange(day: string): [Date, Date] {
  const start = new Date(Date.parse(`${day}T00:00:00.000Z`) - VN_OFFSET_MS);
  return [start, new Date(start.getTime() + 86_400_000)];
}

export function vnDayOf(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

export function diffIds(dbIds: string[], ledgerIds: string[]): { missing: string[]; extra: string[] } {
  const led = new Set(ledgerIds);
  const db = new Set(dbIds);
  return { missing: dbIds.filter((id) => !led.has(id)), extra: ledgerIds.filter((id) => !db.has(id)) };
}

export type RelayKey = 'zalo' | 'omni';
export const RELAYS: Record<RelayKey, { cursorId: string; label: string }> = {
  zalo: { cursorId: RELAY_ID, label: 'Zalo' },
  omni: { cursorId: OMNI_RELAY_ID, label: 'Kênh mới (chat web, Messenger, Instagram…)' },
};

/** Kênh của 1 dòng tin: hội thoại Zalo cũ chưa có channel_type → zalo_personal (giống relay Zalo). */
export const channelKey = (channelType: string | null): string => channelType ?? 'zalo_personal';

export interface DayChannelRow {
  channel: string;
  db: number;
  gateway: number;
  missing: string[];
}

/**
 * Một ngày, một relay: chia theo kênh. Thuần — có test.
 *   dbRows      tin relay phải đã phát trong ngày (id + kênh)
 *   ledger      sổ Gateway của ngày: id tài khoản kênh → id tin (bỏ `ext:` — tin không qua DB CRM)
 *   accountType id tài khoản kênh → kênh (để đếm sổ Gateway theo kênh)
 * Chỉ in kênh có tin trong DB hoặc trong sổ của relay này.
 */
export function reconcileDay(
  dbRows: Array<{ id: string; channelType: string | null }>,
  ledger: Record<string, string[]>,
  accountType: Record<string, string>,
  channels: (ch: string) => boolean,
): DayChannelRow[] {
  const all = new Set<string>();
  const gatewayBy = new Map<string, number>();
  for (const [acc, ids] of Object.entries(ledger)) {
    const ch = accountType[acc];
    for (const id of ids) {
      if (id.startsWith('ext:')) continue;
      all.add(id);
      if (ch && channels(ch)) gatewayBy.set(ch, (gatewayBy.get(ch) ?? 0) + 1);
    }
  }
  const dbBy = new Map<string, string[]>();
  for (const r of dbRows) {
    const ch = channelKey(r.channelType);
    (dbBy.get(ch) ?? dbBy.set(ch, []).get(ch)!).push(r.id);
  }
  const keys = [...new Set([...dbBy.keys(), ...gatewayBy.keys()])].sort();
  return keys.map((ch) => {
    const ids = dbBy.get(ch) ?? [];
    return { channel: ch, db: ids.length, gateway: gatewayBy.get(ch) ?? 0, missing: ids.filter((id) => !all.has(id)) };
  });
}

async function dbRowsFor(relay: RelayKey, from: Date, to: Date, since: Date, until: Date) {
  const range = [from.toISOString(), to.toISOString(), since.toISOString(), until.toISOString()] as const;
  if (relay === 'zalo') {
    return prisma.$queryRaw<Array<{ id: string; channelType: string | null }>>`
      SELECT m."id", c."channel_type" AS "channelType" FROM "messages" m
      JOIN "conversations" c ON c."id" = m."conversation_id"
      WHERE m."sent_at" >= ${range[0]}::timestamp(3) AND m."sent_at" < ${range[1]}::timestamp(3)
        AND m."created_at" >= ${range[2]}::timestamp(3) AND m."created_at" <= ${range[3]}::timestamp(3)
        AND (c."channel_type" IS NULL OR c."channel_type" = 'zalo_personal')`;
  }
  // Cùng điều kiện với omni-relay.selectRows (khoá theo created_at, không theo sent_at).
  return prisma.$queryRaw<Array<{ id: string; channelType: string | null }>>`
    SELECT m."id", c."channel_type" AS "channelType" FROM "messages" m
    JOIN "conversations" c ON c."id" = m."conversation_id"
    WHERE m."sent_at" >= ${range[0]}::timestamp(3) AND m."sent_at" < ${range[1]}::timestamp(3)
      AND m."created_at" >= ${range[2]}::timestamp(3) AND m."created_at" <= ${range[3]}::timestamp(3)
      AND c."channel_type" IS NOT NULL AND c."channel_type" <> 'zalo_personal'`;
}

async function main(): Promise<number> {
  const gateway = (arg('gateway') ?? 'http://127.0.0.1:3210').replace(/\/+$/, '');
  const token = process.env.OPC_INTERNAL_TOKEN ?? '';
  const days = Number(arg('days') ?? 7);
  const which = arg('relay') ?? 'all';
  if (!['zalo', 'omni', 'all'].includes(which)) {
    console.error('--relay phải là zalo | omni | all');
    return 2;
  }
  const relays = (which === 'all' ? ['zalo', 'omni'] : [which]) as RelayKey[];

  const accounts = await prisma.channelAccount.findMany({ select: { id: true, type: true } });
  const accountType = Object.fromEntries(accounts.map((a) => [a.id, a.type]));
  const ledgerCache = new Map<string, Record<string, string[]>>();
  const ledgerOf = async (day: string) => {
    if (!ledgerCache.has(day)) {
      const res = await fetch(`${gateway}/ledger/${day}?ids=1`, { headers: { 'x-opc-internal-token': token } });
      if (!res.ok) throw new Error(`Gateway trả ${res.status} cho ngày ${day}`);
      ledgerCache.set(day, ((await res.json()) as { ids?: Record<string, string[]> }).ids ?? {});
    }
    return ledgerCache.get(day)!;
  };

  let ran = 0;
  let totalMissing = 0;
  for (const relay of relays) {
    const { cursorId, label } = RELAYS[relay];
    const isMine = relay === 'zalo' ? (ch: string) => ch === 'zalo_personal' : (ch: string) => ch !== 'zalo_personal';
    const cursor = await prisma.channelRelayCursor.findUnique({ where: { id: cursorId } });
    if (!cursor) {
      console.log(`\n── ${label}: relay chưa chạy lần nào (chưa có con trỏ "${cursorId}") — bỏ qua.`);
      continue;
    }
    ran++;
    const sinceArg = arg('since');
    const since = sinceArg ? new Date(sinceArg) : new Date(Math.max(cursor.startedAt.getTime(), Date.now() - days * 86_400_000));
    const until = cursor.lastCreatedAt;
    console.log(`\n── ${label}: tin lưu từ ${since.toISOString()} tới con trỏ ${until.toISOString()} (đã phát tổng ${cursor.published})`);
    console.log('Ngày        | Kênh         |    DB | Gateway | Thiếu');

    const lastDay = vnDayOf(new Date());
    for (let d = vnDayOf(since); d <= lastDay; d = vnDayOf(new Date(vnDayRange(d)[1].getTime() + 1))) {
      const [from, to] = vnDayRange(d);
      const rows = await dbRowsFor(relay, from, to, since, until);
      // Tin lịch sử (sent_at cũ) có thể nằm ở ngày trước `since` trong sổ — chỉ so phần DB của khoảng này.
      const result = reconcileDay(rows, await ledgerOf(d), accountType, isMine);
      if (!result.length) console.log(`${d}  | ${'—'.padEnd(12)} | ${'0'.padStart(5)} | ${'0'.padStart(7)} | ${'0'.padStart(5)}`);
      for (const r of result) {
        totalMissing += r.missing.length;
        const name = (CHANNEL_LABEL[r.channel] ?? r.channel).slice(0, 12).padEnd(12);
        console.log(`${d}  | ${name} | ${String(r.db).padStart(5)} | ${String(r.gateway).padStart(7)} | ${String(r.missing.length).padStart(5)}`);
        if (r.missing.length) console.log(`   thiếu (tối đa 20): ${r.missing.slice(0, 20).join(', ')}`);
      }
    }
  }
  if (!ran) {
    console.error('\nKhông relay nào chạy (chưa có con trỏ) — không có gì để đối soát.');
    return 1;
  }
  console.log(totalMissing === 0 ? '\n✅ Không thiếu tin nào.' : `\n❌ Thiếu ${totalMissing} tin.`);
  return totalMissing === 0 ? 0 : 1;
}

if (process.argv[1]?.endsWith('reconcile-cli.ts') || process.argv[1]?.endsWith('reconcile-cli.js')) {
  main()
    .then((code) => prisma.$disconnect().then(() => process.exit(code)))
    .catch(async (err) => {
      console.error(err);
      await prisma.$disconnect();
      process.exit(2);
    });
}
