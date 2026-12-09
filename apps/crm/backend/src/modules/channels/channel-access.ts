/**
 * channel-access.ts — TAKI OmniChat GĐ2 (12/2026).
 *
 * Quyền nhân viên trên tài khoản kênh ngoài Zalo (chat web, Messenger, Instagram…), cùng thang bậc
 * với ZaloAccountAccess: read < chat < admin. Owner/admin của tổ chức không cần dòng quyền.
 * Hội thoại Zalo vẫn đi đường requireZaloAccess cũ, không đổi.
 */
import { prisma } from '../../shared/database/prisma-client.js';

export type ChannelPermission = 'read' | 'chat' | 'admin';

const LEVEL: Record<ChannelPermission, number> = { read: 1, chat: 2, admin: 3 };

export function isOrgAdmin(role: string): boolean {
  return role === 'owner' || role === 'admin';
}

/** Bậc quyền đủ chưa (thuần, để test). Quyền lạ = 0. */
export function permissionSatisfies(granted: string | null | undefined, min: ChannelPermission): boolean {
  return (LEVEL[granted as ChannelPermission] ?? 0) >= LEVEL[min];
}

/** Người dùng có quyền tối thiểu `min` trên tài khoản kênh không. */
export async function hasChannelAccess(
  user: { id: string; role: string },
  channelAccountId: string,
  min: ChannelPermission,
): Promise<boolean> {
  if (isOrgAdmin(user.role)) return true;
  const row = await prisma.channelAccountAccess.findUnique({
    where: { channelAccountId_userId: { channelAccountId, userId: user.id } },
    select: { permission: true },
  });
  return permissionSatisfies(row?.permission, min);
}

/** Id các tài khoản kênh (ngoài Zalo) người dùng được xem — để lọc danh sách hội thoại. */
export async function readableChannelAccountIds(userId: string): Promise<string[]> {
  const rows = await prisma.channelAccountAccess.findMany({ where: { userId }, select: { channelAccountId: true } });
  return rows.map((r) => r.channelAccountId);
}
