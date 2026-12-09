/**
 * welcome.ts — Lô 10b (09/12/2026). Tin chào kèm 3 nút gợi ý cho chat website.
 *
 * Khách mở khung chat (chưa có hội thoại đang mở) → Gateway hỏi ZL CRM → gửi tin chào kèm nút qua Chatwoot.
 * Câu chào và chữ trên nút do Sếp duyệt 09/12/2026, cố định trong mã: sửa chữ phải duyệt lại.
 * Công tắc: ChannelAccount.config.welcome.enabled (mặc định BẬT cho kênh Chat web). Bật/tắt ở Kênh kết nối.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';

type Db = typeof prisma;

export const WELCOME_TEXT = 'Chào anh chị 👋 TAKI có thể giúp gì ạ?';
export const WELCOME_BUTTONS: ReadonlyArray<{ title: string; value: string }> = [
  { title: 'Xem học phí', value: 'hoc_phi' },
  { title: 'Lịch khai giảng', value: 'lich' },
  { title: 'Nói chuyện với tư vấn viên', value: 'tu_van' },
];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Công tắc tin chào của một kênh. Chỉ Chat web; chưa đặt = bật. Thuần. */
export function welcomeEnabled(type: string, config: unknown): boolean {
  if (type !== 'webchat') return false;
  return obj(obj(config).welcome).enabled !== false;
}

/** Thông tin cho thẻ kênh ở Kênh kết nối. Thuần. */
export function welcomeView(type: string, config: unknown) {
  if (type !== 'webchat') return null;
  return { enabled: welcomeEnabled(type, config), text: WELCOME_TEXT, buttons: WELCOME_BUTTONS.map((b) => b.title) };
}

export type WelcomeDecision =
  | { send: false; reason: string }
  | { send: true; text: string; items: Array<{ title: string; value: string }> };

/** Gateway hỏi: kênh (theo externalAccountId) có gửi tin chào không. */
export async function welcomeFor(externalAccountId: string, deps: { db?: Db } = {}): Promise<WelcomeDecision> {
  const db = deps.db ?? prisma;
  const acc = await db.channelAccount.findFirst({
    where: { externalAccountId, type: 'webchat' },
    select: { status: true, type: true, config: true },
  });
  if (!acc) return { send: false, reason: 'chưa có kênh (chưa đồng bộ)' };
  if (acc.status !== 'active') return { send: false, reason: `kênh ${acc.status}` };
  if (!welcomeEnabled(acc.type, acc.config)) return { send: false, reason: 'tin chào tắt' };
  return { send: true, text: WELCOME_TEXT, items: WELCOME_BUTTONS.map((b) => ({ ...b })) };
}

export class WelcomeError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

/** Bật/tắt tin chào (owner/admin, kênh thuộc tổ chức, chỉ Chat web). */
export async function setWelcomeEnabled(orgId: string, channelAccountId: string, enabled: boolean, deps: { db?: Db } = {}) {
  const db = deps.db ?? prisma;
  const acc = await db.channelAccount.findFirst({ where: { id: channelAccountId, orgId }, select: { id: true, type: true, config: true } });
  if (!acc) throw new WelcomeError(404, 'Không tìm thấy kênh');
  if (acc.type !== 'webchat') throw new WelcomeError(400, 'Tin chào kèm nút chỉ có ở kênh Chat web');
  const config = { ...obj(acc.config), welcome: { ...obj(obj(acc.config).welcome), enabled } };
  await db.channelAccount.update({ where: { id: acc.id }, data: { config: config as unknown as Prisma.InputJsonValue } });
  return welcomeView(acc.type, config);
}
