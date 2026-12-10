/**
 * channel-settings-routes.ts — TAKI OmniChat GĐ2 bước 10 (12/2026). Trang "Kênh kết nối" (Cài đặt).
 *
 *   GET  /api/v1/channels                 kênh của tổ chức + sức khoẻ + mã nhúng chat web   (owner/admin)
 *   POST /api/v1/channels/sync-chatwoot   đồng bộ inbox Chatwoot → tài khoản kênh            (owner/admin)
 *   POST /api/v1/channels/webchat         tạo Chat website ngay trong OmniChat (Lô gộp)       (owner/admin)
 *   GET  /api/v1/channels/meta/config     tắt / giả lập / thật + App ID cho nút Kết nối Facebook (Gộp bước 2)
 *   POST /api/v1/channels/meta/pages      {userAccessToken} → Trang người đó quản trị + mã chọn
 *   POST /api/v1/channels/meta/connect    {selectionId, pageId} → nối Trang (Messenger + Instagram liên kết)
 *   PATCH /api/v1/channels/:id/webchat   sửa khung chat website: màu, lời chào, giờ làm việc… (Gộp 3)
 *   DELETE /api/v1/channels/:id           gỡ kênh chat web / Messenger / Instagram (Gộp 3, không hoàn tác)
 *   POST /api/v1/channels/:id/meta/reauthorize {userAccessToken} Trang cần đăng nhập lại (Gộp 3)
 *   PATCH /api/v1/channels/:id/welcome    {enabled} bật/tắt tin chào kèm nút (Chat web, Lô 10b) (owner/admin)
 *
 * Xem channel-settings.ts. Không có route sửa/xoá kênh ở GĐ 2: thêm/xoá inbox làm trong Chatwoot rồi bấm Đồng bộ.
 */
import type { FastifyInstance } from 'fastify';
import { logger } from '../../shared/utils/logger.js';
import { authMiddleware } from '../auth/auth-middleware.js';
import { requireRole } from '../auth/role-middleware.js';
import {
  ChannelSettingsError, createWebChat, listChannels, metaConfig, metaConnect, metaPages, metaReauthorize, removeChannel, syncChatwootInboxes, updateWebChat,
} from './channel-settings.js';
import { logActivity } from '../activity/activity-logger.js';
import { setWelcomeEnabled, WelcomeError } from './welcome.js';

export async function channelSettingsRoutes(app: FastifyInstance): Promise<void> {
  const guard = [authMiddleware, requireRole('owner', 'admin')];

  app.get('/api/v1/channels', { preHandler: guard }, async (request) => {
    return listChannels(request.user!.orgId);
  });

  app.patch('/api/v1/channels/:id/welcome', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const enabled = (request.body as { enabled?: unknown } | null)?.enabled;
    if (typeof enabled !== 'boolean') return reply.status(400).send({ error: 'enabled phải là true/false' });
    try {
      return { welcome: await setWelcomeEnabled(request.user!.orgId, id, enabled) };
    } catch (err) {
      if (err instanceof WelcomeError) return reply.status(err.status).send({ error: err.message });
      throw err;
    }
  });

  let syncing = false;
  // POST /api/v1/channels/webchat {name, websiteUrl, widgetColor?, welcomeTitle?, welcomeTagline?} — tạo Chat website ngay trong OmniChat
  app.post('/api/v1/channels/webchat', { preHandler: guard }, async (request, reply) => {
    if (syncing) return reply.status(409).send({ error: 'Đang đồng bộ kênh — chờ vài giây rồi thử lại' });
    syncing = true;
    try {
      const r = await createWebChat(request.user!.orgId, request.body);
      logActivity({ orgId: request.user!.orgId, userId: request.user!.id, action: 'channel_create', entityType: 'channel_account', entityId: r.channelAccountId ?? undefined, details: { type: 'webchat' } });
      return { channelAccountId: r.channelAccountId, ...(await listChannels(request.user!.orgId)) };
    } catch (err) {
      if (err instanceof ChannelSettingsError) return reply.status(err.status).send({ error: err.message });
      logger.error('[channels.settings] tạo chat web lỗi:', err);
      return reply.status(500).send({ error: 'Không tạo được kênh chat web' });
    } finally {
      syncing = false;
    }
  });

  // ── Gộp bước 2: Kết nối Facebook / Instagram ──
  app.get('/api/v1/channels/meta/config', { preHandler: guard }, async () => metaConfig());

  app.post('/api/v1/channels/meta/pages', { preHandler: guard }, async (request, reply) => {
    try {
      return await metaPages(request.user!.orgId, request.body);
    } catch (err) {
      if (err instanceof ChannelSettingsError) return reply.status(err.status).send({ error: err.message });
      logger.error('[channels.settings] đọc Trang Facebook lỗi:', err);
      return reply.status(500).send({ error: 'Không đọc được danh sách Trang' });
    }
  });

  app.post('/api/v1/channels/meta/connect', { preHandler: guard }, async (request, reply) => {
    if (syncing) return reply.status(409).send({ error: 'Đang đồng bộ kênh — chờ vài giây rồi thử lại' });
    syncing = true;
    try {
      const r = await metaConnect(request.user!.orgId, request.body);
      logActivity({ orgId: request.user!.orgId, userId: request.user!.id, action: 'channel_create', entityType: 'channel_account', entityId: r.channelAccountId ?? undefined, details: { type: 'messenger', via: 'facebook_login' } });
      return { channelAccountId: r.channelAccountId, ...(await listChannels(request.user!.orgId)) };
    } catch (err) {
      if (err instanceof ChannelSettingsError) return reply.status(err.status).send({ error: err.message });
      logger.error('[channels.settings] nối Trang Facebook lỗi:', err);
      return reply.status(500).send({ error: 'Không kết nối được Trang' });
    } finally {
      syncing = false;
    }
  });

  // ── Gộp 3 ──
  const withSync = async (reply: { status: (n: number) => { send: (b: unknown) => unknown } }, what: string, fn: () => Promise<unknown>) => {
    if (syncing) return reply.status(409).send({ error: 'Đang đồng bộ kênh — chờ vài giây rồi thử lại' });
    syncing = true;
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ChannelSettingsError) return reply.status(err.status).send({ error: err.message });
      logger.error(`[channels.settings] ${what} lỗi:`, err);
      return reply.status(500).send({ error: `Không ${what} được` });
    } finally {
      syncing = false;
    }
  };

  app.patch('/api/v1/channels/:id/webchat', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return withSync(reply, 'lưu khung chat', async () => {
      await updateWebChat(request.user!.orgId, id, request.body);
      logActivity({ orgId: request.user!.orgId, userId: request.user!.id, action: 'channel_update', entityType: 'channel_account', entityId: id, details: { type: 'webchat' } });
      return listChannels(request.user!.orgId);
    });
  });

  app.delete('/api/v1/channels/:id', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return withSync(reply, 'gỡ kênh', async () => {
      const r = await removeChannel(request.user!.orgId, id);
      logActivity({ orgId: request.user!.orgId, userId: request.user!.id, action: 'channel_remove', entityType: 'channel_account', entityId: id, details: r });
      return listChannels(request.user!.orgId);
    });
  });

  app.post('/api/v1/channels/:id/meta/reauthorize', { preHandler: guard }, async (request, reply) => {
    const { id } = request.params as { id: string };
    return withSync(reply, 'kết nối lại Trang', async () => {
      await metaReauthorize(request.user!.orgId, id, request.body);
      logActivity({ orgId: request.user!.orgId, userId: request.user!.id, action: 'channel_reauthorize', entityType: 'channel_account', entityId: id, details: {} });
      return listChannels(request.user!.orgId);
    });
  });

  app.post('/api/v1/channels/sync-chatwoot', { preHandler: guard }, async (request, reply) => {
    if (syncing) return reply.status(409).send({ error: 'Đang đồng bộ — chờ vài giây rồi thử lại' });
    syncing = true;
    try {
      const result = await syncChatwootInboxes(request.user!.orgId);
      return { ...result, ...(await listChannels(request.user!.orgId)) };
    } catch (err) {
      if (err instanceof ChannelSettingsError) return reply.status(err.status).send({ error: err.message });
      logger.error('[channels.settings] đồng bộ lỗi:', err);
      return reply.status(500).send({ error: 'Không đồng bộ được — xem log ZL CRM' });
    } finally {
      syncing = false;
    }
  });
}
