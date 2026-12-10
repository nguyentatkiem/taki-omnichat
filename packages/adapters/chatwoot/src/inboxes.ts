/**
 * Danh sách inbox Chatwoot → dạng AN TOÀN cho trang Kênh của ZL CRM (GĐ 2 bước 10).
 *
 * API `GET /api/v1/accounts/{id}/inboxes` (v4.20.3, app/views/api/v1/models/_inbox.json.jbuilder) trả cả khoá bí mật
 * cho admin: `hmac_token` (web widget/API), `secret`, `imap_password`, `smtp_password`, `provider_config`, `auth_token`…
 * → CHỈ giữ các trường liệt kê dưới đây. `website_token` không bí mật (nằm trong mã nhúng công khai trên website).
 */
import { chatwootAccountKey, channelTypeFromChatwoot } from './normalize.ts';
import type { ChannelType } from '@opc/channel-sdk';

export const WIDGET_REPLY_TIMES = ['in_a_few_minutes', 'in_a_few_hours', 'in_a_day'] as const;
export type WidgetReplyTime = (typeof WIDGET_REPLY_TIMES)[number];
/** days: 0 = Chủ nhật … 6 = Thứ bảy; open/close dạng HH:MM. */
export interface WidgetWorkingHours { enabled: boolean; days: number[]; open: string; close: string; outOfOfficeMessage: string }

const hhmm = (h: unknown, m: unknown) =>
  typeof h === 'number' && h >= 0 && h <= 23 ? `${String(h).padStart(2, '0')}:${String(typeof m === 'number' && m >= 0 && m <= 59 ? m : 0).padStart(2, '0')}` : null;

/** Đọc working_hours của hộp thư về dạng rút gọn. Thuần. */
export function readWorkingHours(r: Record<string, unknown>): WidgetWorkingHours {
  const rows = Array.isArray(r.working_hours) ? (r.working_hours as Array<Record<string, unknown>>) : [];
  const openRows = rows.filter((w) => w && w.closed_all_day !== true && typeof w.day_of_week === 'number');
  const first = openRows.find((w) => w.open_all_day !== true) ?? openRows[0];
  return {
    enabled: r.working_hours_enabled === true,
    days: openRows.map((w) => w.day_of_week as number).filter((d) => d >= 0 && d <= 6).sort(),
    open: (first && (first.open_all_day === true ? '00:00' : hhmm(first.open_hour, first.open_minutes))) || '08:00',
    close: (first && (first.open_all_day === true ? '23:59' : hhmm(first.close_hour, first.close_minutes))) || '17:30',
    outOfOfficeMessage: typeof r.out_of_office_message === 'string' ? r.out_of_office_message : '',
  };
}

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
    /** Gộp 3: "thường trả lời trong vài phút / vài giờ / một ngày" hiện trên widget. */
    replyTime?: WidgetReplyTime;
    /** Gộp 3: giờ làm việc rút gọn (một khung giờ chung cho các ngày mở). */
    workingHours?: WidgetWorkingHours;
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
      replyTime: (WIDGET_REPLY_TIMES as readonly string[]).includes(String(r.reply_time)) ? (r.reply_time as WidgetReplyTime) : 'in_a_few_minutes',
      workingHours: readWorkingHours(r),
    };
  }
  return out;
}
