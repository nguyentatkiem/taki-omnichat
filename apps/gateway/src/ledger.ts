/**
 * Sổ đối soát: Gateway đã nhận những tin nào, theo ngày (giờ Việt Nam) × tài khoản kênh.
 * Dùng để chứng minh "không mất tin sau 7 ngày chạy song song" (cổng GĐ1) — scripts/channel-reconcile.mjs.
 */
import type { NormalizedMessage } from '@opc/channel-sdk';

export const LEDGER_TTL_S = 35 * 86_400;
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Ngày theo giờ Việt Nam, dạng YYYY-MM-DD. */
export function vnDay(iso: string | Date): string {
  return dayFmt.format(typeof iso === 'string' ? new Date(iso) : iso);
}

/** Phần Redis tối thiểu sổ cần — để test bằng bản giả. */
export interface LedgerRedis {
  sadd(key: string, ...members: string[]): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  smembers(key: string): Promise<string[]>;
}

const accountsKey = (day: string) => `opc:ledger:${day}:accounts`;
const idsKey = (day: string, accountId: string) => `opc:ledger:${day}:${accountId}`;

/** Khoá ghi sổ: id dòng ZL CRM nếu có (khớp với DB khi đối soát), không thì id tin nền tảng. */
export function ledgerMember(m: NormalizedMessage): string {
  return m.crm?.messageId ?? `ext:${m.externalMessageId}`;
}

export class Ledger {
  constructor(private readonly redis: LedgerRedis) {}

  /** Trả true nếu tin mới (chưa từng ghi). */
  async record(m: NormalizedMessage): Promise<boolean> {
    const day = vnDay(m.sentAt);
    const added = await this.redis.sadd(idsKey(day, m.channelAccountId), ledgerMember(m));
    await this.redis.expire(idsKey(day, m.channelAccountId), LEDGER_TTL_S);
    await this.redis.sadd(accountsKey(day), m.channelAccountId);
    await this.redis.expire(accountsKey(day), LEDGER_TTL_S);
    return added === 1;
  }

  async read(day: string): Promise<Record<string, string[]>> {
    const out: Record<string, string[]> = {};
    for (const acc of await this.redis.smembers(accountsKey(day))) {
      out[acc] = await this.redis.smembers(idsKey(day, acc));
    }
    return out;
  }
}
