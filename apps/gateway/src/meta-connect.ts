/**
 * meta-connect.ts — Gộp bước 2 (09/12/2026): nút "Kết nối Facebook / Instagram" ngay trong OmniChat.
 *
 * Luồng thật (META_CONNECT=live): trình duyệt đăng nhập Facebook bằng app Meta CHUNG của TAKI (JS SDK) → token người dùng
 * → CRM → Gateway → hộp thư ẩn đổi sang token dài hạn và trả danh sách Trang KÈM page token. Token chỉ nằm ở Gateway
 * (bộ nhớ, 10 phút, gắn với tổ chức); trình duyệt chỉ thấy id + tên Trang và một mã chọn. Chọn Trang → nối thành hộp thư
 * Messenger. Trang có Instagram doanh nghiệp liên kết thì hộp thư đó nhận luôn tin Instagram (cùng một lần đăng nhập).
 *
 * Giả lập (META_CONNECT=mock): không gọi Facebook, không tạo gì trong hộp thư ẩn. Trang giả, hộp thư giả số 9001+ giữ trong
 * bộ nhớ và gộp vào danh sách hộp thư để trang Kênh kết nối hiện thẻ. Khởi động lại Gateway là mất. CẤM khi NODE_ENV=production.
 *
 * KHÔNG có đường "đăng nhập Facebook bằng mật khẩu để cào hộp thư": trái điều khoản Meta.
 */
import { randomBytes } from 'node:crypto';
import type { ChatwootClient, SafeInbox } from '@opc/adapter-chatwoot';

export type MetaMode = 'off' | 'mock' | 'live';
export interface MetaPage { id: string; name: string; category: string; exists: boolean }
export interface MetaConnect {
  mode: Exclude<MetaMode, 'off'>;
  listPages(orgId: string, userAccessToken: string): Promise<{ selectionId: string; pages: MetaPage[] }>;
  connectPage(orgId: string, selectionId: string, pageId: string): Promise<SafeInbox>;
  /** Trang cần đăng nhập lại: đổi token mới cho hộp thư đó. */
  reauthorize(inboxId: number, userAccessToken: string): Promise<void>;
  /** Chỉ giả lập: hộp thư giả đã nối, gộp vào /chatwoot/inboxes. */
  extraInboxes(): SafeInbox[];
  /** Chỉ giả lập: gỡ hộp thư giả. true = đã xử lý (không gọi hộp thư ẩn). */
  removeMock(inboxId: number): boolean;
}

export class MetaConnectError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const TTL_MS = 10 * 60_000;
const MAX_SELECTIONS = 200;
interface Selection { orgId: string; userAccessToken: string; pages: Array<MetaPage & { accessToken: string }>; at: number }

/** Kho mã chọn Trang: bộ nhớ, hết hạn 10 phút, dùng một lần. */
export class SelectionStore {
  private readonly map = new Map<string, Selection>();
  constructor(private readonly now: () => number = Date.now) {}
  put(sel: Omit<Selection, 'at'>): string {
    this.sweep();
    while (this.map.size >= MAX_SELECTIONS) this.map.delete(this.map.keys().next().value!);
    const id = randomBytes(16).toString('hex');
    this.map.set(id, { ...sel, at: this.now() });
    return id;
  }
  take(id: string, orgId: string): Selection {
    this.sweep();
    const sel = this.map.get(id);
    if (!sel || sel.orgId !== orgId) throw new MetaConnectError('Phiên chọn Trang đã hết hạn, bấm Kết nối Facebook lại', 410);
    return sel;
  }
  drop(id: string): void { this.map.delete(id); }
  private sweep(): void {
    const cut = this.now() - TTL_MS;
    for (const [k, v] of this.map) if (v.at < cut) this.map.delete(k);
  }
}

/** Đọc thân trả về của facebook_pages. Thuần. Bỏ Trang thiếu id/tên/token. */
export function parseFacebookPages(raw: unknown): { userAccessToken: string | null; pages: Array<MetaPage & { accessToken: string }> } {
  const data = ((raw as { data?: unknown })?.data ?? {}) as { page_details?: unknown; user_access_token?: unknown };
  const list = Array.isArray(data.page_details) ? data.page_details : [];
  const pages = list.flatMap((p) => {
    const r = (p ?? {}) as Record<string, unknown>;
    const id = typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id) : '';
    const name = typeof r.name === 'string' ? r.name.slice(0, 120) : '';
    const accessToken = typeof r.access_token === 'string' ? r.access_token : '';
    if (!/^\d{1,30}$/.test(id) || !name || !accessToken) return [];
    return [{ id, name, category: typeof r.category === 'string' ? r.category.slice(0, 80) : '', exists: r.exists === true, accessToken }];
  });
  return { userAccessToken: typeof data.user_access_token === 'string' && data.user_access_token ? data.user_access_token : null, pages };
}

const publicPages = (pages: Array<MetaPage & { accessToken: string }>): MetaPage[] =>
  pages.map(({ id, name, category, exists }) => ({ id, name, category, exists }));

export function liveMetaConnect(client: ChatwootClient, toSafe: (raw: unknown, accountId: string) => SafeInbox | null, store = new SelectionStore()): MetaConnect {
  return {
    mode: 'live',
    async listPages(orgId, userAccessToken) {
      const { userAccessToken: longLived, pages } = parseFacebookPages(await client.facebookPages(userAccessToken));
      if (!longLived) throw new MetaConnectError('Facebook không xác nhận đăng nhập (app Meta chưa cấu hình trong hộp thư ẩn?)', 502);
      return { selectionId: store.put({ orgId, userAccessToken: longLived, pages }), pages: publicPages(pages) };
    },
    async connectPage(orgId, selectionId, pageId) {
      const sel = store.take(selectionId, orgId);
      const page = sel.pages.find((p) => p.id === pageId);
      if (!page) throw new MetaConnectError('Trang không có trong danh sách vừa chọn', 400);
      if (page.exists) throw new MetaConnectError('Trang này đã được kết nối', 409);
      const inbox = toSafe(await client.registerFacebookPage({ userAccessToken: sel.userAccessToken, pageAccessToken: page.accessToken, pageId, inboxName: page.name }), client.accountId);
      if (!inbox) throw new MetaConnectError('Hộp thư ẩn trả kết quả không đọc được', 502);
      store.drop(selectionId);
      return inbox;
    },
    async reauthorize(inboxId, userAccessToken) {
      await client.reauthorizeFacebookPage(inboxId, userAccessToken);
    },
    extraInboxes: () => [],
    removeMock: () => false,
  };
}

export const MOCK_USER_TOKEN = 'mock-facebook-token';
const MOCK_PAGES = [
  { id: '900000000000001', name: 'Spa Hoa Mai (giả lập)', category: 'Làm đẹp' },
  { id: '900000000000002', name: 'TAKI Shop thử (giả lập, cần kết nối lại)', category: 'Giáo dục' },
];

export function mockMetaConnect(accountId: string, store = new SelectionStore()): MetaConnect {
  const registered: SafeInbox[] = [];
  return {
    mode: 'mock',
    async listPages(orgId, userAccessToken) {
      if (userAccessToken !== MOCK_USER_TOKEN) throw new MetaConnectError('Giả lập chỉ nhận token giả', 400);
      const pages = MOCK_PAGES.map((p) => ({ ...p, exists: registered.some((r) => r.pageId === p.id), accessToken: `mock-page-${p.id}` }));
      return { selectionId: store.put({ orgId, userAccessToken, pages }), pages: publicPages(pages) };
    },
    async connectPage(orgId, selectionId, pageId) {
      const sel = store.take(selectionId, orgId);
      const page = sel.pages.find((p) => p.id === pageId);
      if (!page) throw new MetaConnectError('Trang không có trong danh sách vừa chọn', 400);
      if (registered.some((r) => r.pageId === pageId)) throw new MetaConnectError('Trang này đã được kết nối', 409);
      const inboxId = 9001 + registered.length;
      const inbox: SafeInbox = {
        inboxId, externalAccountId: `chatwoot:${accountId}:inbox:${inboxId}`, channelType: 'messenger',
        // Trang giả thứ hai giả làm "Meta đòi đăng nhập lại" để thử nút Kết nối lại.
        chatwootChannel: 'Channel::FacebookPage', name: page.name, reauthorizationRequired: pageId === MOCK_PAGES[1]!.id, pageId,
      };
      registered.push(inbox);
      store.drop(selectionId);
      return inbox;
    },
    async reauthorize(inboxId, userAccessToken) {
      if (userAccessToken !== MOCK_USER_TOKEN) throw new MetaConnectError('Giả lập chỉ nhận token giả', 400);
      const inbox = registered.find((r) => r.inboxId === inboxId);
      if (!inbox) throw new MetaConnectError('Không tìm thấy hộp thư của Trang này', 404);
      inbox.reauthorizationRequired = false;
    },
    extraInboxes: () => registered.map((r) => ({ ...r })),
    removeMock(inboxId) {
      const i = registered.findIndex((r) => r.inboxId === inboxId);
      if (i < 0) return false;
      registered.splice(i, 1);
      return true;
    },
  };
}

/** Đọc META_CONNECT. Giả lập bị chặn ở production. Thuần. */
export function metaModeFromEnv(env: Record<string, string | undefined>): MetaMode {
  const m = (env.META_CONNECT ?? '').trim().toLowerCase();
  if (m === 'live') return 'live';
  if (m === 'mock') return env.NODE_ENV === 'production' ? 'off' : 'mock';
  return 'off';
}
