/**
 * Danh sách inbox Chatwoot → dạng AN TOÀN cho trang Kênh của ZL CRM (GĐ 2 bước 10).
 *
 * API `GET /api/v1/accounts/{id}/inboxes` (v4.20.3, app/views/api/v1/models/_inbox.json.jbuilder) trả cả khoá bí mật
 * cho admin: `hmac_token` (web widget/API), `secret`, `imap_password`, `smtp_password`, `provider_config`, `auth_token`…
 * → CHỈ giữ các trường liệt kê dưới đây. `website_token` không bí mật (nằm trong mã nhúng công khai trên website).
 */
import { chatwootAccountKey, channelTypeFromChatwoot } from './normalize.ts';
import type { ChannelType } from '@opc/channel-sdk';

export interface SafeInbox {
  inboxId: number;
  /** Khoá ChannelAccount phía CRM: chatwoot:<acc>:inbox:<inbox> */
  externalAccountId: string;
  /** null = loại inbox OmniChat chưa hỗ trợ (vd Line, SMS) */
  channelType: ChannelType | null;
  chatwootChannel: string;
  name: string;
  reauthorizationRequired: boolean;
  /** Chỉ có ở Messenger: page id Facebook của Trang (không phải bí mật). GĐ3 bước 13: Agentic AI im lặng trên Trang này. */
  pageId?: string;
  /** Chỉ có ở chat web */
  widget?: {
    websiteToken: string;
    websiteUrl: string | null;
    widgetColor: string | null;
    welcomeTitle: string | null;
    welcomeTagline: string | null;
    hmacMandatory: boolean;
  };
}

type Obj = Record<string, unknown>;
const s = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

export function toSafeInbox(raw: unknown, accountId: string | number): SafeInbox | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Obj;
  const id = typeof r.id === 'number' ? r.id : Number(r.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const chatwootChannel = s(r.channel_type) ?? 'unknown';
  const channelType = channelTypeFromChatwoot(chatwootChannel);
  const out: SafeInbox = {
    inboxId: id,
    externalAccountId: chatwootAccountKey(accountId, id),
    channelType,
    chatwootChannel,
    name: s(r.name) ?? `Inbox ${id}`,
    reauthorizationRequired: r.reauthorization_required === true,
  };
  const pageId = typeof r.page_id === 'number' ? String(r.page_id) : s(r.page_id);
  if (channelType === 'messenger' && pageId && /^\d{5,30}$/.test(pageId)) out.pageId = pageId;
  const token = s(r.website_token);
  if (channelType === 'webchat' && token) {
    out.widget = {
      websiteToken: token,
      websiteUrl: s(r.website_url),
      widgetColor: s(r.widget_color),
      welcomeTitle: s(r.welcome_title),
      welcomeTagline: s(r.welcome_tagline),
      hmacMandatory: r.hmac_mandatory === true,
    };
  }
  return out;
}
