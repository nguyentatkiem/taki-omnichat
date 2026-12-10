/**
 * Gọi API Chatwoot v4.20.3 (docs/adr/0003-chatwoot-contract.md mục 2, 4).
 * Một bản cài Chatwoot ẩn + một tài khoản → cấu hình theo biến môi trường của Gateway, không theo từng kênh.
 */
import { ChannelSendError } from '@opc/channel-sdk';

export interface ChatwootClientOptions {
  /** vd http://127.0.0.1:3100 (Gateway gọi trên máy, không qua chat.takiuni.com) */
  baseUrl: string;
  accountId: string | number;
  /** api_access_token của user/agent bot dành riêng cho OmniChat (đọc inbox, hội thoại; gửi tin khi không có senderTokens) */
  apiToken: string;
  /**
   * Lô 10: danh tính GỬI tin theo nguồn — token Agent Bot trong Chatwoot, để khách thấy tên thương hiệu
   * ("TAKI Academy" cho nhân viên, "Trợ lý AI" cho AI), KHÔNG thấy tên cá nhân của tài khoản quản trị.
   * Thiếu token của nguồn nào → dùng `human`, rồi `apiToken`.
   */
  senderTokens?: Partial<Record<'human' | 'ai' | 'automation', string>>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export interface CreatedMessage {
  id: number;
  created_at?: number | string;
}

export interface ChatwootConversationSummary {
  id: number;
  inbox_id: number;
  last_activity_at?: number;
}

export function classifyChatwootStatus(status: number): ChannelSendError['kind'] {
  if (status === 429 || status >= 500) return 'retryable';
  return 'permanent'; // 401/403 sai token, 404 hội thoại không còn, 422 nền tảng từ chối (vd quá 24h)
}

export class ChatwootClient {
  private readonly base: string;
  private readonly doFetch: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: ChatwootClientOptions) {
    this.base = `${opts.baseUrl.replace(/\/+$/, '')}/api/v1/accounts/${opts.accountId}`;
    this.doFetch = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  /** Token dùng để gửi tin của nguồn `origin`. Thuần. */
  senderToken(origin: 'human' | 'ai' | 'automation' | undefined): string {
    const t = this.opts.senderTokens ?? {};
    return (origin ? t[origin] : undefined) ?? t.human ?? this.opts.apiToken;
  }

  private async call<T>(path: string, init: RequestInit & { sending?: boolean; token?: string } = {}): Promise<T> {
    const { sending, token, ...rest } = init;
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}${path}`, {
        ...rest,
        headers: { api_access_token: token ?? this.opts.apiToken, ...(rest.headers ?? {}) },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      // Hết giờ khi GỬI: Chatwoot có thể đã tạo tin → không tự thử lại (ambiguous).
      const timedOut = (err as Error).name === 'TimeoutError';
      throw new ChannelSendError(`Không gọi được Chatwoot: ${(err as Error).message}`, timedOut && sending ? 'ambiguous' : 'retryable');
    }
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
    if (!res.ok) {
      throw new ChannelSendError(body.error ?? body.message ?? `Chatwoot trả mã ${res.status}`, classifyChatwootStatus(res.status), res.status);
    }
    return body;
  }

  /** Gửi tin văn bản (+ tệp). `opcKey` quay lại trong webhook content_attributes → chống vọng lại. */
  async createOutgoingMessage(conversationId: string, input: { text?: string; files?: Array<{ name: string; blob: Blob }>; opcKey: string; origin?: 'human' | 'ai' | 'automation' }): Promise<CreatedMessage> {
    const token = this.senderToken(input.origin);
    if (input.files?.length) {
      const form = new FormData();
      if (input.text) form.set('content', input.text);
      form.set('message_type', 'outgoing');
      form.set('private', 'false');
      form.set('content_attributes', JSON.stringify({ opc_key: input.opcKey }));
      for (const f of input.files) form.append('attachments[]', f.blob, f.name);
      return this.call<CreatedMessage>(`/conversations/${conversationId}/messages`, { method: 'POST', body: form, sending: true, token });
    }
    return this.call<CreatedMessage>(`/conversations/${conversationId}/messages`, {
      method: 'POST',
      sending: true,
      token,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: input.text ?? '', message_type: 'outgoing', private: false, content_attributes: { opc_key: input.opcKey } }),
    });
  }

  /**
   * Lô 10b: mở hội thoại cho khách vừa mở khung chat (chưa có hội thoại) rồi gửi tin chào kèm nút (input_select).
   * Hội thoại mở bằng token quản trị; tin gửi bằng token "automation" (bot TAKI Academy). Trả id hội thoại + id tin.
   */
  async sendWelcome(input: { inboxId: number | string; contactId: number | string; sourceId: string; text: string; items: Array<{ title: string; value: string }>; opcKey: string }): Promise<{ conversationId: number; messageId: number }> {
    const conv = await this.call<{ id: number }>('/conversations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inbox_id: Number(input.inboxId), contact_id: Number(input.contactId), source_id: input.sourceId, status: 'open' }),
    });
    const msg = await this.call<CreatedMessage>(`/conversations/${conv.id}/messages`, {
      method: 'POST',
      sending: true,
      token: this.senderToken('automation'),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: input.text,
        message_type: 'outgoing',
        private: false,
        content_type: 'input_select',
        content_attributes: { items: input.items, opc_key: input.opcKey, opc_welcome: true },
      }),
    });
    return { conversationId: conv.id, messageId: Number((msg as { id?: unknown }).id) };
  }

  /** Hội thoại sắp theo hoạt động gần nhất (job bù tin). */
  async listConversations(page = 1): Promise<ChatwootConversationSummary[]> {
    const body = await this.call<{ data?: { payload?: ChatwootConversationSummary[] } }>(`/conversations?status=all&sort_by=last_activity_at_desc&page=${page}`);
    return body.data?.payload ?? [];
  }

  /** Tối đa 100 tin có id > afterId, tăng dần. */
  async listMessagesAfter(conversationId: number | string, afterId: number): Promise<Array<Record<string, unknown>>> {
    const body = await this.call<{ payload?: Array<Record<string, unknown>> }>(`/conversations/${conversationId}/messages?after=${afterId}`);
    return body.payload ?? [];
  }

  /** Mọi inbox của tài khoản — dữ liệu THÔ có khoá bí mật: chỉ dùng qua toSafeInbox (inboxes.ts). */
  async listInboxesRaw(): Promise<unknown[]> {
    const body = await this.call<{ payload?: unknown[] }>('/inboxes');
    return Array.isArray(body.payload) ? body.payload : [];
  }

  /**
   * Tạo hộp thư Chat website (Channel::WebWidget). Trả inbox THÔ (có khoá bí mật): chỉ dùng qua toSafeInbox.
   * Tham số theo `Channel::WebWidget::EDITABLE_ATTRS` của Chatwoot v4.20.3 (ADR 0003).
   */
  async createWebInbox(input: { name: string; websiteUrl: string; widgetColor: string; welcomeTitle?: string; welcomeTagline?: string }): Promise<unknown> {
    return this.call<unknown>('/inboxes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: input.name,
        channel: {
          type: 'web_widget',
          website_url: input.websiteUrl,
          widget_color: input.widgetColor,
          welcome_title: input.welcomeTitle ?? '',
          welcome_tagline: input.welcomeTagline ?? '',
        },
      }),
    });
  }

  /**
   * Gộp bước 2: đổi token Facebook (đăng nhập bằng app Meta chung) → danh sách Trang người đó quản trị.
   * Trả KÈM page access token và user token dài hạn: chỉ Gateway giữ, không đưa ra trình duyệt.
   */
  async facebookPages(omniauthToken: string): Promise<unknown> {
    return this.call<unknown>('/callbacks/facebook_pages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ omniauth_token: omniauthToken }),
    });
  }

  /** Gộp bước 2: nối một Trang thành hộp thư Messenger (Trang có Instagram doanh nghiệp liên kết thì nhận cả tin Instagram). */
  async registerFacebookPage(input: { userAccessToken: string; pageAccessToken: string; pageId: string; inboxName: string }): Promise<unknown> {
    return this.call<unknown>('/callbacks/register_facebook_page', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_access_token: input.userAccessToken, page_access_token: input.pageAccessToken, page_id: input.pageId, inbox_name: input.inboxName }),
    });
  }

  /** Gộp 3: sửa khung chat website (tên, website, màu, lời chào, thời gian trả lời, giờ làm việc giờ Việt Nam). */
  async updateWebInbox(inboxId: number, input: {
    name: string; websiteUrl: string; widgetColor: string; welcomeTitle: string; welcomeTagline: string;
    replyTime: string; workingHours: { enabled: boolean; days: number[]; open: string; close: string; outOfOfficeMessage: string };
  }): Promise<unknown> {
    const [oh, om] = input.workingHours.open.split(':').map(Number);
    const [ch, cm] = input.workingHours.close.split(':').map(Number);
    const working_hours = [0, 1, 2, 3, 4, 5, 6].map((d) => input.workingHours.days.includes(d)
      ? { day_of_week: d, closed_all_day: false, open_all_day: false, open_hour: oh, open_minutes: om, close_hour: ch, close_minutes: cm }
      : { day_of_week: d, closed_all_day: true, open_all_day: false });
    return this.call<unknown>(`/inboxes/${inboxId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: input.name, working_hours_enabled: input.workingHours.enabled, out_of_office_message: input.workingHours.outOfOfficeMessage,
        timezone: 'Asia/Ho_Chi_Minh', working_hours,
        // KHÔNG gửi channel.type khi sửa: hộp thư ẩn báo lỗi 500 (unknown attribute 'type'); type chỉ dùng lúc tạo.
        channel: { website_url: input.websiteUrl, widget_color: input.widgetColor, welcome_title: input.welcomeTitle, welcome_tagline: input.welcomeTagline, reply_time: input.replyTime },
      }),
    });
  }

  /** Gộp 3: gỡ hộp thư (hộp thư ẩn xoá ngầm; OmniChat vẫn giữ hội thoại cũ). */
  async deleteInbox(inboxId: number): Promise<unknown> {
    return this.call<unknown>(`/inboxes/${inboxId}`, { method: 'DELETE' });
  }

  /** Gộp 3: Trang Facebook cần đăng nhập lại → đổi token mới cho đúng hộp thư đó. */
  async reauthorizeFacebookPage(inboxId: number, omniauthToken: string): Promise<unknown> {
    return this.call<unknown>('/callbacks/reauthorize_page', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ omniauth_token: omniauthToken, inbox_id: inboxId }),
    });
  }

  get accountId(): string {
    return String(this.opts.accountId);
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.doFetch(`${this.opts.baseUrl.replace(/\/+$/, '')}/api`, { signal: AbortSignal.timeout(5_000) });
      return res.ok;
    } catch {
      return false;
    }
  }
}
