/**
 * Đăng nhập demo một chạm (09/12/2026).
 *
 * Cho phép mở thẳng http://localhost:<cổng>/demo là vào phần mềm bằng tài khoản
 * demo, không phải gõ mật khẩu. Chỉ dành cho bản chạy thử trên máy:
 *   - phải đặt DEMO_AUTOLOGIN_PHONE trong .env (SĐT tài khoản demo);
 *   - tắt cứng khi NODE_ENV=production, dù có đặt biến;
 *   - chỉ nhận yêu cầu từ chính máy (127.0.0.1 / ::1), không nhận từ mạng ngoài.
 * Thiếu một trong ba điều kiện → API trả 404 như thể không tồn tại.
 */
import type { FastifyInstance } from 'fastify';
import { prisma } from '../../shared/database/prisma-client.js';
import { normalizePhone } from '../../shared/utils/phone.js';
import { logger } from '../../shared/utils/logger.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export interface DemoGateInput {
  phone: string | undefined;
  isProduction: boolean;
  ip: string;
}

/** Hàm thuần: có cho đăng nhập demo không. */
export function demoLoginAllowed({ phone, isProduction, ip }: DemoGateInput): boolean {
  if (isProduction) return false;
  if (!phone || !phone.trim()) return false;
  return LOOPBACK.has(ip);
}

function gate(ip: string): DemoGateInput {
  return {
    phone: process.env.DEMO_AUTOLOGIN_PHONE,
    isProduction: process.env.NODE_ENV === 'production',
    ip,
  };
}

export async function demoLoginRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/v1/auth/demo — trang đăng nhập hỏi xem có nút "Vào thử" không.
  app.get('/api/v1/auth/demo', async (request) => {
    return { enabled: demoLoginAllowed(gate(request.ip)) };
  });

  // POST /api/v1/auth/demo — cấp token cho tài khoản demo.
  app.post('/api/v1/auth/demo', async (request, reply) => {
    const g = gate(request.ip);
    if (!demoLoginAllowed(g)) return reply.status(404).send({ error: 'Not found' });

    const phone = normalizePhone(g.phone!.trim());
    const user = phone ? await prisma.user.findUnique({ where: { phone } }) : null;
    if (!user || !user.isActive) {
      logger.warn('[demo-login] DEMO_AUTOLOGIN_PHONE không khớp tài khoản đang hoạt động');
      return reply.status(404).send({ error: 'Chưa có tài khoản demo' });
    }
    const payload = { id: user.id, email: user.email, role: user.role, orgId: user.orgId };
    const token = app.jwt.sign(payload, { expiresIn: '1d' });
    return { token, user: payload };
  });
}
