/**
 * reconcile-cli.ts — TAKI OmniChat GĐ1: đối soát "không mất tin" (cổng GĐ1).
 *
 * So từng ngày (giờ Việt Nam): id tin Zalo trong DB ZL CRM  ↔  id tin Gateway đã ghi sổ.
 * Chỉ tính tin relay PHẢI đã phát: lưu sau lúc relay bắt đầu (cursor.started_at) và không vượt con trỏ.
 *
 * Chạy (trong apps/crm/backend, có DATABASE_URL + OPC_INTERNAL_TOKEN):
 *   npx tsx src/modules/channels/reconcile-cli.ts --days 7 [--gateway http://127.0.0.1:3210] [--since 2026-12-01T00:00:00Z]
 * Thoát mã 1 nếu có tin thiếu.
 */
import { prisma } from '../../shared/database/prisma-client.js';
import { RELAY_ID } from './zalo-relay.js';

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

async function main(): Promise<number> {
  const gateway = (arg('gateway') ?? 'http://127.0.0.1:3210').replace(/\/+$/, '');
  const token = process.env.OPC_INTERNAL_TOKEN ?? '';
  const days = Number(arg('days') ?? 7);

  const cursor = await prisma.channelRelayCursor.findUnique({ where: { id: RELAY_ID } });
  if (!cursor) {
    console.error('Relay chưa chạy lần nào (chưa có con trỏ) — không có gì để đối soát.');
    return 1;
  }
  const sinceArg = arg('since');
  const since = sinceArg ? new Date(sinceArg) : new Date(Math.max(cursor.startedAt.getTime(), Date.now() - days * 86_400_000));
  const until = cursor.lastCreatedAt;
  console.log(`Đối soát tin lưu từ ${since.toISOString()} tới con trỏ ${until.toISOString()} (đã phát tổng ${cursor.published})`);

  const firstDay = vnDayOf(since);
  const lastDay = vnDayOf(new Date());
  let totalMissing = 0;
  console.log('\nNgày        |    DB | Gateway | Thiếu | Thừa');
  for (let d = firstDay; d <= lastDay; d = vnDayOf(new Date(vnDayRange(d)[1].getTime() + 1))) {
    const [from, to] = vnDayRange(d);
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT m."id" FROM "messages" m
      JOIN "conversations" c ON c."id" = m."conversation_id"
      WHERE m."sent_at" >= ${from.toISOString()}::timestamp(3) AND m."sent_at" < ${to.toISOString()}::timestamp(3)
        AND m."created_at" >= ${since.toISOString()}::timestamp(3) AND m."created_at" <= ${until.toISOString()}::timestamp(3)
        AND (c."channel_type" IS NULL OR c."channel_type" = 'zalo_personal')`;
    const res = await fetch(`${gateway}/ledger/${d}?ids=1`, { headers: { 'x-opc-internal-token': token } });
    if (!res.ok) throw new Error(`Gateway trả ${res.status} cho ngày ${d}`);
    const body = (await res.json()) as { ids?: Record<string, string[]> };
    const ledgerIds = Object.values(body.ids ?? {}).flat().filter((id) => !id.startsWith('ext:'));
    // Tin lịch sử (sent_at cũ) có thể nằm ở ngày trước `since` trong sổ — chỉ so phần DB của khoảng này.
    const { missing, extra } = diffIds(rows.map((r) => r.id), ledgerIds);
    totalMissing += missing.length;
    console.log(`${d}  | ${String(rows.length).padStart(5)} | ${String(ledgerIds.length).padStart(7)} | ${String(missing.length).padStart(5)} | ${String(extra.length).padStart(4)}`);
    if (missing.length) console.log(`   thiếu (tối đa 20): ${missing.slice(0, 20).join(', ')}`);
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
