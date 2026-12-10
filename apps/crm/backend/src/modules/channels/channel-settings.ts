/**
 * channel-settings.ts — TAKI OmniChat GĐ2 bước 10 (12/2026). Trang "Kênh kết nối" trong Cài đặt.
 *
 *   listChannels()        danh sách kênh của tổ chức + số liệu + sức khoẻ Gateway/Chatwoot + mã nhúng chat web
 *   createWebChat()       Lô gộp: OmniChat tự tạo hộp thư Chat website qua Gateway (không mở Chatwoot)
 *   syncChatwootInboxes() "Đồng bộ từ Chatwoot": mỗi inbox → 1 ChannelAccount (tạo mới / cập nhật tên + cấu hình widget)
 *
 * ZL CRM KHÔNG giữ token Chatwoot: đọc inbox qua Gateway GET /chatwoot/inboxes (Gateway đã lọc khoá bí mật).
 * Không xoá gì: inbox đã bị xoá bên Chatwoot → tài khoản kênh chuyển "disconnected" (hội thoại cũ còn nguyên);
 * inbox xuất hiện lại → tự về "active".
 * Mức tự chủ AI chỉ HIỂN THỊ ở GĐ 2 (GĐ 3 mới dùng).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma-client.js';
import { logger } from '../../shared/utils/logger.js';
import { CHANNEL_LABEL } from './ingest-validate.js';
import { welcomeView } from './welcome.js';

type Db = typeof prisma;

export interface ChannelSettingsDeps {
  db?: Db;
  fetch?: typeof fetch;
  gatewayUrl?: string;
  internalToken?: string;
  /** Địa chỉ công khai của Chatwoot cho widget (bước 11: https://chat.takiuni.com). */
  publicChatUrl?: string;
  /** Gộp bước 2: App ID Meta công khai (META_APP_ID). */
  metaAppId?: string;
}

export class ChannelSettingsError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'ChannelSettingsError';
  }
}

/** Dạng inbox Gateway trả (khớp SafeInbox của @opc/adapter-chatwoot). */
export interface GatewayInbox {
  inboxId: number;
  externalAccountId: string;
  channelType: string | null;
  chatwootChannel: string;
  name: string;
  reauthorizationRequired: boolean;
  /** Messenger: page id Facebook (GĐ3 bước 13 — báo Agentic AI im lặng trên Trang này). */
  pageId?: string;
  widget?: {
    websiteToken: string;
    websiteUrl: string | null;
    widgetColor: string | null;
    welcomeTitle: string | null;
    welcomeTagline: string | null;
    hmacMandatory: boolean;
    /** Gộp 3 */
    replyTime?: string;
    workingHours?: { enabled: boolean; days: number[]; open: string; close: string; outOfOfficeMessage: string };
  };
}

/** Phần cấu hình Chatwoot lưu trong ChannelAccount.config.chatwoot (không có bí mật). */
export interface ChatwootConfig {
  inboxId: number;
  chatwootChannel: string;
  reauthorizationRequired: boolean;
  pageId?: string;
  widget?: GatewayInbox['widget'];
  syncedAt: string;
  /** Có giá trị = lần đồng bộ gần nhất không thấy inbox này bên Chatwoot. */
  missingSince?: string;
}

const DEFAULT_PUBLIC_CHAT_URL = 'https://chat.takiuni.com';
const HEALTH_TIMEOUT_MS = 2_500;
/**
 * Chờ Gateway. PHẢI dài hơn mốc Gateway chờ hộp thư ẩn (ChatwootClient mặc định 20 giây), nếu không CRM bỏ cuộc trước
 * và báo nhầm "phản hồi chậm" trong khi Gateway vẫn đang nhận được kết quả (gặp ở lần gọi đầu sau khi hộp thư ẩn nghỉ).
 * Giao diện chờ các thao tác kênh 60 giây (tạo kênh = 2 lượt gọi Gateway).
 */
export const SYNC_TIMEOUT_MS = 25_000;
const CHATWOOT_KEY = /^chatwoot:([^:]+):inbox:(\d+)$/;

const env = (deps: ChannelSettingsDeps) => ({
  db: deps.db ?? prisma,
  f: deps.fetch ?? fetch,
  gatewayUrl: (deps.gatewayUrl ?? process.env.GATEWAY_URL ?? 'http://127.0.0.1:3210').replace(/\/+$/, ''),
  token: deps.internalToken ?? process.env.OPC_INTERNAL_TOKEN ?? '',
  // Địa chỉ khách tải widget: địa chỉ của chính OmniChat (WIDGET_PUBLIC_URL, OmniChat chuyển tiếp ngầm sang hộp thư web),
  // chưa đặt thì địa chỉ công khai cũ của Chatwoot.
  publicChatUrl: deps.publicChatUrl ?? (process.env.WIDGET_PUBLIC_URL || process.env.CHATWOOT_PUBLIC_URL) ?? '',
});

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function readChatwootConfig(config: unknown): ChatwootConfig | null {
  const c = obj(obj(config).chatwoot);
  return typeof c.inboxId === 'number' ? (c as unknown as ChatwootConfig) : null;
}

/** Chỉ nhận https://host[:port] — tránh chèn mã lạ vào đoạn script nhúng. */
export function safePublicUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    // http chỉ cho máy local (bản thử); ra internet bắt buộc https.
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if ((u.protocol !== 'https:' && !(local && u.protocol === 'http:')) || u.username || u.password) return null;
    // URL của Node nhận cả ký tự như ' trong tên miền → tự kiểm chặt (chỉ chữ, số, dấu chấm, gạch ngang).
    if (!/^[a-z0-9.-]+$/i.test(u.hostname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Đoạn mã dán vào website (SDK chuẩn của Chatwoot), giao diện tiếng Việt. Thuần — có test. */
export function widgetEmbedCode(publicUrl: string, websiteToken: string): string {
  const base = safePublicUrl(publicUrl) ?? DEFAULT_PUBLIC_CHAT_URL;
  const token = websiteToken.replace(/[^A-Za-z0-9_-]/g, '');
  return [
    '<!-- TAKI OmniChat — chat trên website -->',
    '<script>',
    "  window.chatwootSettings = { locale: 'vi', position: 'right', type: 'standard' };",
    '  (function (d, t) {',
    `    var BASE_URL = '${base}';`,
    '    var g = d.createElement(t), s = d.getElementsByTagName(t)[0];',
    "    g.src = BASE_URL + '/packs/js/sdk.js';",
    '    g.async = true;',
    '    s.parentNode.insertBefore(g, s);',
    '    g.onload = function () {',
    `      window.chatwootSDK.run({ websiteToken: '${token}', baseUrl: BASE_URL });`,
    '    };',
    "  })(document, 'script');",
    '</script>',
  ].join('\n');
}

type Health = { gateway: 'up' | 'down'; chatwoot: 'ok' | 'down' | 'off' | 'unknown' };

/** Sức khoẻ Gateway + Chatwoot (qua /health của Gateway, không cần token). Không bao giờ ném lỗi. */
export async function channelHealth(deps: ChannelSettingsDeps = {}): Promise<Health> {
  const { f, gatewayUrl } = env(deps);
  try {
    const res = await f(`${gatewayUrl}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    if (!res.ok) return { gateway: 'down', chatwoot: 'unknown' };
    const body = obj(await res.json().catch(() => null));
    const a = obj(body.adapters);
    const cw = a.webchat ?? a.messenger ?? a.instagram;
    const chatwoot = cw === undefined ? 'off' : cw === 'ok' ? 'ok' : 'down';
    return { gateway: 'up', chatwoot };
  } catch {
    return { gateway: 'down', chatwoot: 'unknown' };
  }
}

export async function listChannels(orgId: string, deps: ChannelSettingsDeps = {}) {
  const { db, publicChatUrl } = env(deps);
  const [accounts, stats, health, autoRows] = await Promise.all([
    db.channelAccount.findMany({
      where: { orgId },
      orderBy: [{ type: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true, type: true, displayName: true, externalAccountId: true, status: true, autonomyLevel: true, config: true,
        createdAt: true, zaloAccount: { select: { status: true, archivedAt: true } },
      },
    }),
    db.conversation.groupBy({
      by: ['channelAccountId'],
      where: { orgId, channelAccountId: { not: null }, zaloAccountId: null },
      _count: { _all: true },
      _max: { lastMessageAt: true },
    }),
    channelHealth(deps),
    // Số loại câu hỏi AI được tự gửi trên từng kênh (ô "Có điều kiện" ở Cài đặt AI) — để thẻ kênh nói đúng AI đang làm gì.
    db.agentIntentPolicy.groupBy({ by: ['channelAccountId'], where: { orgId, autoSend: true }, _count: { _all: true } }),
  ]);
  const statBy = new Map(stats.map((s) => [s.channelAccountId, s]));
  const autoBy = new Map(autoRows.map((r) => [r.channelAccountId, r._count._all]));

  // Zalo cá nhân: một thẻ gộp mọi nick (quản lý chi tiết ở trang Tài khoản Zalo).
  const zalo = accounts.filter((a) => a.type === 'zalo_personal' && a.status !== 'archived' && !a.zaloAccount?.archivedAt);
  const zaloSummary = {
    total: zalo.length,
    connected: zalo.filter((a) => a.zaloAccount?.status === 'connected').length,
    autonomyLevel: Math.max(0, ...zalo.map((a) => a.autonomyLevel)),
  };

  const publicUrl = safePublicUrl(publicChatUrl);
  const items = accounts
    .filter((a) => a.type !== 'zalo_personal')
    .map((a) => {
      const cw = readChatwootConfig(a.config);
      const s = statBy.get(a.id);
      const widget = a.type === 'webchat' && cw?.widget
        ? { ...cw.widget, embedCode: widgetEmbedCode(publicUrl ?? DEFAULT_PUBLIC_CHAT_URL, cw.widget.websiteToken) }
        : null;
      return {
        id: a.id,
        type: a.type,
        label: CHANNEL_LABEL[a.type] ?? a.type,
        displayName: a.displayName,
        status: a.status,
        autonomyLevel: a.autonomyLevel,
        autoIntents: a.autonomyLevel >= 1 ? autoBy.get(a.id) ?? 0 : 0,
        source: a.externalAccountId?.startsWith('chatwoot:') ? 'chatwoot' : 'other',
        inboxId: cw?.inboxId ?? null,
        reauthorizationRequired: cw?.reauthorizationRequired ?? false,
        missingInChatwoot: Boolean(cw?.missingSince),
        syncedAt: cw?.syncedAt ?? null,
        conversationCount: s?._count._all ?? 0,
        lastMessageAt: s?._max.lastMessageAt ?? null,
        widget,
        welcome: welcomeView(a.type, a.config),
      };
    });

  return {
    health,
    zalo: zaloSummary,
    accounts: items,
    publicChat: { url: publicUrl ?? DEFAULT_PUBLIC_CHAT_URL, ready: Boolean(publicUrl) },
  };
}

async function fetchInboxes(deps: ChannelSettingsDeps): Promise<{ accountId: string; inboxes: GatewayInbox[] }> {
  const { f, gatewayUrl, token } = env(deps);
  if (!token) throw new ChannelSettingsError(503, 'Chưa cấu hình Gateway (OPC_INTERNAL_TOKEN) — không đồng bộ được');
  let res: Response;
  try {
    res = await f(`${gatewayUrl}/chatwoot/inboxes`, {
      headers: { 'x-opc-internal-token': token },
      signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
    });
  } catch (err) {
    const e = err as { name?: string; cause?: { code?: string } };
    if (e.cause?.code === 'ECONNREFUSED') throw new ChannelSettingsError(503, 'Gateway chưa chạy — bật Gateway rồi đồng bộ lại');
    throw new ChannelSettingsError(504, 'Gateway phản hồi chậm — thử lại sau');
  }
  const body = obj(await res.json().catch(() => null));
  if (!res.ok) {
    const msg = typeof body.error === 'string' ? body.error : `Gateway trả mã ${res.status}`;
    throw new ChannelSettingsError(res.status === 503 ? 503 : 502, msg);
  }
  const accountId = typeof body.accountId === 'string' ? body.accountId : String(body.accountId ?? '');
  const inboxes = Array.isArray(body.inboxes) ? (body.inboxes as GatewayInbox[]) : [];
  if (!accountId) throw new ChannelSettingsError(502, 'Gateway trả dữ liệu thiếu tài khoản Chatwoot');
  return { accountId, inboxes };
}

/**
 * Lô gộp bước 1: OmniChat tự tạo hộp thư Chat website (không mở Chatwoot). Gateway giữ token Chatwoot và kiểm lại thân;
 * xong thì đồng bộ để có tài khoản kênh ngay. Trả id tài khoản kênh vừa có.
 */
/** POST tới Gateway (đường nội bộ). Lỗi mạng / lỗi trả về → ChannelSettingsError có câu báo tiếng Việt. */
async function gatewayCall(path: string, body: unknown, deps: ChannelSettingsDeps, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'POST'): Promise<Record<string, unknown>> {
  const { f, gatewayUrl, token } = env(deps);
  if (!token) throw new ChannelSettingsError(503, 'Chưa cấu hình Gateway (OPC_INTERNAL_TOKEN)');
  let res: Response;
  try {
    res = await f(`${gatewayUrl}${path}`, {
      method,
      headers: { 'x-opc-internal-token': token, ...(method === 'POST' || method === 'PATCH' ? { 'Content-Type': 'application/json' } : {}) },
      ...(method === 'POST' || method === 'PATCH' ? { body: JSON.stringify(body ?? {}) } : {}),
      signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
    });
  } catch (err) {
    const e = err as { cause?: { code?: string } };
    if (e.cause?.code === 'ECONNREFUSED') throw new ChannelSettingsError(503, 'Máy nhận tin (Gateway) đang tắt — thử lại sau');
    throw new ChannelSettingsError(504, 'Máy nhận tin phản hồi chậm — thử lại sau');
  }
  const out = obj(await res.json().catch(() => null));
  if (!res.ok) {
    const msg = typeof out.error === 'string' ? out.error : `Gateway trả mã ${res.status}`;
    const st = res.status;
    throw new ChannelSettingsError(st === 400 || st === 422 ? 400 : st === 404 || st === 409 || st === 410 || st === 503 ? st : 502, msg);
  }
  return out;
}

/** Sau khi Gateway tạo hộp thư: đồng bộ rồi tìm tài khoản kênh vừa có. */
async function syncAndFind(orgId: string, inboxRaw: unknown, deps: ChannelSettingsDeps): Promise<{ channelAccountId: string | null; sync: SyncResult }> {
  const { db } = env(deps);
  const inbox = obj(inboxRaw) as unknown as GatewayInbox;
  const sync = await syncChatwootInboxes(orgId, deps);
  const acc = inbox.externalAccountId
    ? await db.channelAccount.findFirst({ where: { orgId, externalAccountId: inbox.externalAccountId }, select: { id: true } })
    : null;
  return { channelAccountId: acc?.id ?? null, sync };
}

export async function createWebChat(orgId: string, body: unknown, deps: ChannelSettingsDeps = {}): Promise<{ channelAccountId: string | null; sync: SyncResult }> {
  const out = await gatewayCall('/chatwoot/inboxes/web', body, deps);
  return syncAndFind(orgId, out.inbox, deps);
}

// ── Gộp bước 2: Kết nối Facebook / Instagram ──
export type MetaMode = 'off' | 'mock' | 'live';
export interface MetaConfig { mode: MetaMode; appId: string | null; apiVersion: string; mockToken: string | null; reason: string | null }
export interface MetaPage { id: string; name: string; category: string; exists: boolean }

/** Trình duyệt cần biết: tắt / giả lập / thật, và App ID công khai để nạp JS SDK Facebook. */
export async function metaConfig(deps: ChannelSettingsDeps = {}): Promise<MetaConfig> {
  const appId = (deps.metaAppId ?? process.env.META_APP_ID ?? '').trim();
  const apiVersion = /^v\d{1,2}\.\d$/.test(process.env.META_API_VERSION ?? '') ? process.env.META_API_VERSION! : 'v22.0';
  let mode: MetaMode = 'off';
  try {
    const out = await gatewayCall('/chatwoot/meta/status', null, deps, 'GET');
    if (out.mode === 'mock' || out.mode === 'live') mode = out.mode;
  } catch {
    return { mode: 'off', appId: null, apiVersion, mockToken: null, reason: 'Máy nhận tin (Gateway) đang tắt' };
  }
  if (mode === 'off') return { mode, appId: null, apiVersion, mockToken: null, reason: 'Kết nối Facebook chưa bật trên máy chủ' };
  if (mode === 'live' && !/^\d{5,20}$/.test(appId)) return { mode: 'off', appId: null, apiVersion, mockToken: null, reason: 'Thiếu META_APP_ID trên máy chủ' };
  return { mode, appId: mode === 'live' ? appId : null, apiVersion, mockToken: mode === 'mock' ? 'mock-facebook-token' : null, reason: null };
}

export async function metaPages(orgId: string, body: unknown, deps: ChannelSettingsDeps = {}): Promise<{ mode: MetaMode; selectionId: string; pages: MetaPage[] }> {
  const t = obj(body).userAccessToken;
  if (typeof t !== 'string' || !t.trim() || t.length > 1000) throw new ChannelSettingsError(400, 'Thiếu token đăng nhập Facebook');
  const out = await gatewayCall('/chatwoot/meta/pages', { orgId, userAccessToken: t.trim() }, deps);
  const pages = (Array.isArray(out.pages) ? out.pages : []).map((p) => {
    const r = obj(p);
    return { id: String(r.id ?? ''), name: String(r.name ?? ''), category: String(r.category ?? ''), exists: r.exists === true };
  }).filter((p) => p.id && p.name);
  return { mode: out.mode === 'mock' ? 'mock' : 'live', selectionId: String(out.selectionId ?? ''), pages };
}

export async function metaConnect(orgId: string, body: unknown, deps: ChannelSettingsDeps = {}): Promise<{ channelAccountId: string | null; sync: SyncResult }> {
  const b = obj(body);
  if (typeof b.selectionId !== 'string' || typeof b.pageId !== 'string') throw new ChannelSettingsError(400, 'Thiếu Trang cần kết nối');
  const out = await gatewayCall('/chatwoot/meta/connect', { orgId, selectionId: b.selectionId, pageId: b.pageId }, deps);
  return syncAndFind(orgId, out.inbox, deps);
}

// ── Gộp 3: sửa khung chat, gỡ kênh, kết nối lại Trang ──
/** Tài khoản kênh của tổ chức có hộp thư ẩn; sai tổ chức / sai loại → 404 (không lộ kênh của tổ chức khác). */
async function chatwootAccount(orgId: string, id: string, types: string[], deps: ChannelSettingsDeps) {
  const { db } = env(deps);
  const acc = await db.channelAccount.findFirst({
    where: { id, orgId }, select: { id: true, type: true, status: true, displayName: true, externalAccountId: true, config: true },
  });
  const cw = acc ? readChatwootConfig(acc.config) : null;
  if (!acc || !types.includes(acc.type) || !acc.externalAccountId?.startsWith('chatwoot:') || !cw) {
    throw new ChannelSettingsError(404, 'Không tìm thấy kênh');
  }
  return { acc, cw };
}

export async function updateWebChat(orgId: string, id: string, body: unknown, deps: ChannelSettingsDeps = {}): Promise<SyncResult> {
  const { acc, cw } = await chatwootAccount(orgId, id, ['webchat'], deps);
  if (acc.status === 'archived') throw new ChannelSettingsError(409, 'Kênh đã gỡ, không sửa được');
  await gatewayCall(`/chatwoot/inboxes/${cw.inboxId}/web`, body, deps, 'PATCH');
  return syncChatwootInboxes(orgId, deps);
}

/** Gỡ kênh: xoá hộp thư ẩn, kênh chuyển "archived" (hội thoại cũ vẫn xem được). Không hoàn tác. */
export async function removeChannel(orgId: string, id: string, deps: ChannelSettingsDeps = {}): Promise<{ type: string; displayName: string | null }> {
  const { db } = env(deps);
  const { acc, cw } = await chatwootAccount(orgId, id, ['webchat', 'messenger', 'instagram'], deps);
  if (acc.status === 'archived') throw new ChannelSettingsError(409, 'Kênh này đã gỡ');
  await gatewayCall(`/chatwoot/inboxes/${cw.inboxId}`, null, deps, 'DELETE');
  await db.channelAccount.update({
    where: { id: acc.id },
    data: { status: 'archived', config: { ...obj(acc.config), chatwoot: { ...cw, removedAt: new Date().toISOString() } } as unknown as Prisma.InputJsonValue },
  });
  return { type: acc.type, displayName: acc.displayName };
}

export async function metaReauthorize(orgId: string, id: string, body: unknown, deps: ChannelSettingsDeps = {}): Promise<SyncResult> {
  const { cw } = await chatwootAccount(orgId, id, ['messenger', 'instagram'], deps);
  const t = obj(body).userAccessToken;
  if (typeof t !== 'string' || !t.trim() || t.length > 1000) throw new ChannelSettingsError(400, 'Thiếu token đăng nhập Facebook');
  await gatewayCall('/chatwoot/meta/reauthorize', { inboxId: cw.inboxId, userAccessToken: t.trim() }, deps);
  return syncChatwootInboxes(orgId, deps);
}

export interface SyncResult {
  created: number;
  updated: number;
  reconnected: number;
  missing: number;
  unsupported: Array<{ name: string; chatwootChannel: string }>;
}

export async function syncChatwootInboxes(orgId: string, deps: ChannelSettingsDeps = {}): Promise<SyncResult> {
  const { db } = env(deps);
  const { inboxes } = await fetchInboxes(deps);
  const now = new Date().toISOString();
  const result: SyncResult = { created: 0, updated: 0, reconnected: 0, missing: 0, unsupported: [] };
  const seen = new Set<string>();

  for (const inbox of inboxes) {
    if (!inbox.channelType || !CHATWOOT_KEY.test(inbox.externalAccountId)) {
      result.unsupported.push({ name: inbox.name, chatwootChannel: inbox.chatwootChannel });
      continue;
    }
    seen.add(`${inbox.channelType}|${inbox.externalAccountId}`);
    const chatwoot: ChatwootConfig = {
      inboxId: inbox.inboxId,
      chatwootChannel: inbox.chatwootChannel,
      reauthorizationRequired: inbox.reauthorizationRequired,
      ...(typeof inbox.pageId === 'string' && /^\d{5,30}$/.test(inbox.pageId) ? { pageId: inbox.pageId } : {}),
      ...(inbox.widget ? { widget: inbox.widget } : {}),
      syncedAt: now,
    };
    const existing = await db.channelAccount.findFirst({
      where: { orgId, type: inbox.channelType, externalAccountId: inbox.externalAccountId },
      select: { id: true, status: true, config: true },
    });
    if (!existing) {
      try {
        await db.channelAccount.create({
          data: {
            orgId, type: inbox.channelType, externalAccountId: inbox.externalAccountId, displayName: inbox.name,
            status: 'active', autonomyLevel: 0, config: { chatwoot } as unknown as Prisma.InputJsonValue,
          },
        });
        result.created++;
        continue;
      } catch (err) {
        // Webhook vừa tự tạo cùng lúc → cập nhật như bản có sẵn ở lần đồng bộ sau.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
        continue;
      }
    }
    const prev = readChatwootConfig(existing.config);
    const reconnect = existing.status === 'disconnected' && Boolean(prev?.missingSince);
    await db.channelAccount.update({
      where: { id: existing.id },
      data: {
        displayName: inbox.name,
        config: { ...obj(existing.config), chatwoot } as unknown as Prisma.InputJsonValue,
        ...(reconnect ? { status: 'active' } : {}),
      },
    });
    if (reconnect) result.reconnected++;
    else result.updated++;
  }

  // Inbox không còn bên Chatwoot → "disconnected" (không xoá; hội thoại cũ vẫn xem được).
  const known = await db.channelAccount.findMany({
    where: { orgId, externalAccountId: { startsWith: 'chatwoot:' }, type: { not: 'zalo_personal' } },
    select: { id: true, type: true, externalAccountId: true, status: true, config: true },
  });
  for (const a of known) {
    if (seen.has(`${a.type}|${a.externalAccountId}`)) continue;
    const prev = readChatwootConfig(a.config);
    if (prev?.missingSince && a.status !== 'active') continue;
    const chatwoot = { ...(prev ?? { inboxId: Number(CHATWOOT_KEY.exec(a.externalAccountId ?? '')?.[2] ?? 0), chatwootChannel: 'unknown', reauthorizationRequired: false, syncedAt: now }), missingSince: now };
    await db.channelAccount.update({
      where: { id: a.id },
      data: {
        config: { ...obj(a.config), chatwoot } as unknown as Prisma.InputJsonValue,
        ...(a.status === 'active' ? { status: 'disconnected' } : {}),
      },
    });
    result.missing++;
  }

  logger.info(`[channels.settings] đồng bộ Chatwoot: +${result.created} mới, ${result.updated} cập nhật, ${result.reconnected} nối lại, ${result.missing} không còn, ${result.unsupported.length} chưa hỗ trợ`);
  return result;
}
