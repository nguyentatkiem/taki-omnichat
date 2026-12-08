/**
 * conversation-scope.ts — TAKI OmniChat GĐ2 (12/2026).
 * Điều kiện lọc danh sách hội thoại khi có cả Zalo lẫn kênh ngoài Zalo (zaloAccountId rỗng).
 * Hàm thuần (trả object `where` của Prisma) — chat-routes ghép vào `where.AND`.
 */
import type { Prisma } from '@prisma/client';

/** Giá trị `channel` nhận từ chip lọc. 'zalo' = mọi hội thoại có nick Zalo. */
export const CHANNEL_FILTERS = ['zalo', 'webchat', 'messenger', 'instagram', 'whatsapp', 'telegram', 'email', 'tiktok_shop', 'shopee', 'lazada'] as const;

/** Thay cho `zaloAccount: { archivedAt: null }` cũ: nick Zalo chưa lưu trữ, HOẶC hội thoại kênh ngoài Zalo. */
export function visibleConversations(): Prisma.ConversationWhereInput {
  return { OR: [{ zaloAccountId: null, channelAccountId: { not: null } }, { zaloAccount: { archivedAt: null } }] };
}

/** Lọc theo chip kênh. Rỗng / 'all' / giá trị lạ → null (không lọc). */
export function channelFilter(channel: string | undefined): Prisma.ConversationWhereInput | null {
  if (!channel || channel === 'all') return null;
  if (channel === 'zalo') return { zaloAccountId: { not: null } };
  if ((CHANNEL_FILTERS as readonly string[]).includes(channel)) return { zaloAccountId: null, channelType: channel };
  return null;
}

/** Nhân viên (member) chỉ thấy: nick Zalo được cấp quyền + tài khoản kênh được cấp quyền. */
export function memberScope(zaloAccountIds: string[], channelAccountIds: string[]): Prisma.ConversationWhereInput {
  return {
    OR: [
      { zaloAccountId: { in: zaloAccountIds } },
      { zaloAccountId: null, channelAccountId: { in: channelAccountIds } },
    ],
  };
}
