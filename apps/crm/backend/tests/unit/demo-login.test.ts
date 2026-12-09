import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import fastifyJwt from '@fastify/jwt';

const findUnique = vi.fn();
vi.mock('../../src/shared/database/prisma-client.js', () => ({ prisma: { user: { findUnique } } }));
const { demoLoginAllowed, demoLoginRoutes } = await import('../../src/modules/auth/demo-login.js');

describe('demoLoginAllowed', () => {
  const ok = { phone: '0900000001', isProduction: false, ip: '127.0.0.1' };
  it('bật khi có SĐT, không production, gọi từ chính máy', () => {
    expect(demoLoginAllowed(ok)).toBe(true);
    expect(demoLoginAllowed({ ...ok, ip: '::1' })).toBe(true);
    expect(demoLoginAllowed({ ...ok, ip: '::ffff:127.0.0.1' })).toBe(true);
  });
  it('tắt cứng ở production', () => {
    expect(demoLoginAllowed({ ...ok, isProduction: true })).toBe(false);
  });
  it('tắt khi chưa đặt SĐT demo', () => {
    expect(demoLoginAllowed({ ...ok, phone: undefined })).toBe(false);
    expect(demoLoginAllowed({ ...ok, phone: '  ' })).toBe(false);
  });
  it('tắt khi gọi từ máy khác', () => {
    expect(demoLoginAllowed({ ...ok, ip: '192.168.1.20' })).toBe(false);
    expect(demoLoginAllowed({ ...ok, ip: '10.0.0.5' })).toBe(false);
  });
});

describe('route /api/v1/auth/demo', () => {
  const env = { ...process.env };
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    findUnique.mockReset();
    app = Fastify({ logger: false });
    await app.register(fastifyJwt, { secret: 'test-secret-test-secret-test-secret-1234' });
    await app.register(demoLoginRoutes);
  });
  afterEach(async () => {
    process.env = { ...env };
    await app.close();
  });

  it('chưa đặt biến → báo tắt và POST trả 404, không chạm CSDL', async () => {
    delete process.env.DEMO_AUTOLOGIN_PHONE;
    const st = await app.inject({ method: 'GET', url: '/api/v1/auth/demo' });
    expect(st.json()).toEqual({ enabled: false });
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/demo' });
    expect(res.statusCode).toBe(404);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('production → 404 dù có đặt biến', async () => {
    process.env.DEMO_AUTOLOGIN_PHONE = '0900000001';
    process.env.NODE_ENV = 'production';
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/demo' });
    expect(res.statusCode).toBe(404);
  });

  it('gọi từ IP ngoài → 404', async () => {
    process.env.DEMO_AUTOLOGIN_PHONE = '0900000001';
    process.env.NODE_ENV = 'development';
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/demo', remoteAddress: '192.168.1.20' });
    expect(res.statusCode).toBe(404);
  });

  it('đủ điều kiện → cấp token đúng người demo, tra theo SĐT chuẩn hoá', async () => {
    process.env.DEMO_AUTOLOGIN_PHONE = '0900000001';
    process.env.NODE_ENV = 'development';
    findUnique.mockResolvedValue({ id: 'u1', email: 'demo@x', role: 'owner', orgId: 'o1', isActive: true });
    const st = await app.inject({ method: 'GET', url: '/api/v1/auth/demo' });
    expect(st.json()).toEqual({ enabled: true });
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/demo' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user).toEqual({ id: 'u1', email: 'demo@x', role: 'owner', orgId: 'o1' });
    expect(app.jwt.verify<{ id: string }>(body.token).id).toBe('u1');
    expect(findUnique).toHaveBeenCalledWith({ where: { phone: '84900000001' } });
  });

  it('tài khoản demo bị khoá → 404', async () => {
    process.env.DEMO_AUTOLOGIN_PHONE = '0900000001';
    process.env.NODE_ENV = 'development';
    findUnique.mockResolvedValue({ id: 'u1', email: 'd', role: 'owner', orgId: 'o1', isActive: false });
    const res = await app.inject({ method: 'POST', url: '/api/v1/auth/demo' });
    expect(res.statusCode).toBe(404);
  });
});
