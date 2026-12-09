// Đã sửa bởi TAKI Academy — 08/12/2026 — GĐ3 bước 7: thêm thông báo việc "Cần người" (AI chuyển cho người) + quá hạn.
/**
 * Notification routes — computed on-the-fly notifications for the authenticated user.
 * Sources: unreplied conversations, today/tomorrow appointments, disconnected Zalo accounts.
 */
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../shared/database/prisma-client.js';
import { authMiddleware } from '../auth/auth-middleware.js';
import { zaloPool } from '../zalo/zalo-pool.js';
import { handoffCounts } from '../agent-bridge/agent-handoff.js';
import { unreadDigest } from '../dashboard/digest.js';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  detail: string;
  priority: string;
  createdAt: string;
}

export async function notificationRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authMiddleware);

  app.get('/api/v1/notifications', async (request) => {
    const user = request.user!;
    const notifications: NotificationItem[] = [];

    // 1. Unreplied conversations > 30 min
    const thirtyMinAgo = new Date(Date.now() - 30 * 60000);
    const unreplied = await prisma.conversation.count({
      where: { orgId: user.orgId, isReplied: false, lastMessageAt: { lt: thirtyMinAgo } },
    });
    if (unreplied > 0) {
      notifications.push({
        id: 'unreplied',
        type: 'warning',
        priority: 'high',
        title: `${unreplied} cuộc trò chuyện chưa trả lời`,
        detail: 'Có tin nhắn chưa phản hồi quá 30 phút',
        createdAt: new Date().toISOString(),
      });
    }

    // 2. Today's appointments
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(todayStart);
    todayEnd.setDate(todayEnd.getDate() + 1);

    const todayApts = await prisma.appointment.findMany({
      where: {
        orgId: user.orgId,
        appointmentDate: { gte: todayStart, lt: todayEnd },
        status: 'scheduled',
      },
      include: { contact: { select: { fullName: true } } },
      take: 5,
    });
    for (const apt of todayApts) {
      notifications.push({
        id: `apt-${apt.id}`,
        type: 'info',
        priority: 'medium',
        title: `Lịch hẹn: ${apt.contact?.fullName || 'KH'}`,
        detail: `${apt.appointmentTime || ''} - ${apt.notes || 'Tái khám'}`,
        createdAt: apt.appointmentDate.toISOString(),
      });
    }

    // 3. Tomorrow's appointments
    const tomorrowStart = new Date(todayEnd);
    const tomorrowEnd = new Date(tomorrowStart);
    tomorrowEnd.setDate(tomorrowEnd.getDate() + 1);

    const tmrApts = await prisma.appointment.count({
      where: {
        orgId: user.orgId,
        appointmentDate: { gte: tomorrowStart, lt: tomorrowEnd },
        status: 'scheduled',
      },
    });
    if (tmrApts > 0) {
      notifications.push({
        id: 'tmr-apts',
        type: 'info',
        priority: 'low',
        title: `${tmrApts} lịch hẹn ngày mai`,
        detail: 'Chuẩn bị cho ngày mai',
        createdAt: new Date().toISOString(),
      });
    }

    // 4. Disconnected Zalo accounts
    const accounts = await prisma.zaloAccount.findMany({
      where: { orgId: user.orgId },
      select: { id: true, displayName: true },
    });
    for (const acc of accounts) {
      const status = zaloPool.getStatus(acc.id);
      if (status !== 'connected') {
        notifications.push({
          id: `zalo-${acc.id}`,
          type: 'error',
          priority: 'high',
          title: `Zalo "${acc.displayName}" mất kết nối`,
          detail: `Trạng thái: ${status}`,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // 5. GĐ3 bước 7: AI chuyển cho người — việc đang chờ (admin: cả tổ chức; nhân viên: của mình + chưa giao ai)
    try {
      const h = await handoffCounts(user);
      if (h.overdue > 0) {
        notifications.push({
          id: 'handoff-overdue',
          type: 'error',
          priority: 'high',
          title: `${h.overdue} khách chờ người quá hạn`,
          detail: 'AI đã chuyển cho người nhưng chưa ai nhận — mở tab Cần người',
          createdAt: new Date().toISOString(),
        });
      }
      if (h.open - h.overdue > 0) {
        notifications.push({
          id: 'handoff-open',
          type: 'warning',
          priority: 'high',
          title: `${h.open - h.overdue} khách cần người`,
          detail: 'AI đã chuyển hội thoại cho người xử lý',
          createdAt: new Date().toISOString(),
        });
      }
    } catch {
      // Bảng handoffs chưa có (chưa áp migration GĐ3) → bỏ qua, không làm hỏng chuông thông báo.
    }

    // 6. Lô 8: bản tin tổng kết mới (24 giờ) chưa đọc — chỉ chủ và quản trị
    if (user.role === 'owner' || user.role === 'admin') {
      try {
        const d = await unreadDigest(user);
        if (d) {
          notifications.push({
            id: `digest-${d.id}`,
            type: 'info',
            priority: 'normal',
            title: d.title,
            detail: d.headline,
            createdAt: d.createdAt,
          });
        }
      } catch {
        // Bảng ai_digests chưa có → bỏ qua.
      }
    }

    return { notifications };
  });
}
