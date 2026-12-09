/**
 * Payload webhook mẫu — DỰNG theo mã Chatwoot v4.20.3 (Message#webhook_data, EventDataPresenter#webhook_data),
 * dữ liệu giả. Khi có inbox thử: thay bằng payload bắt thật (đã ẩn danh), giữ tên export.
 */
const account = { id: 1, name: 'TAKI' };

function conversation(channel: string, inboxId: number, displayId: number, sourceId: string, hmacVerified = false) {
  const sender = { id: 9, name: 'Khách Thử', email: null, phone_number: '+84901234567', identifier: null, thumbnail: '', additional_attributes: {}, custom_attributes: {} };
  return {
    id: displayId,
    inbox_id: inboxId,
    channel,
    status: 'open',
    can_reply: true,
    contact_inbox: { id: 7, contact_id: 9, inbox_id: inboxId, source_id: sourceId, hmac_verified: hmacVerified, pubsub_token: 'BI-MAT-PHIEN-WIDGET' },
    meta: { sender, assignee: null, assignee_type: null, team: null, hmac_verified: hmacVerified },
    messages: [],
    labels: [],
    additional_attributes: {},
    custom_attributes: {},
    account,
    last_activity_at: 1796620000,
    created_at: 1796610000,
    unread_count: 1,
  };
}

export const webIncomingText = {
  event: 'message_created',
  id: 1001,
  content: 'Chào shop, khoá học AI còn chỗ không?',
  content_type: 'text',
  content_attributes: {},
  message_type: 'incoming',
  private: false,
  source_id: null,
  status: 'sent',
  created_at: '2026-12-07T05:00:00.000Z',
  sender: { id: 9, name: 'Khách Thử', email: null, phone_number: '+84901234567', identifier: null, thumbnail: 'https://example.test/a.png', additional_attributes: {}, custom_attributes: {}, blocked: false, contact_type: 'lead', account },
  inbox: { id: 3, name: 'Website TAKI' },
  account,
  conversation: conversation('Channel::WebWidget', 3, 42, '3f6c1d8e-widget-uuid'),
};

export const webIncomingVerified = {
  ...webIncomingText,
  id: 1002,
  conversation: conversation('Channel::WebWidget', 3, 43, 'user-123', true),
};

export const messengerIncomingImage = {
  ...webIncomingText,
  id: 2001,
  content: null,
  source_id: 'm_ABCdef',
  inbox: { id: 5, name: 'Fanpage TAKI' },
  conversation: conversation('Channel::FacebookPage', 5, 7, '24000000000000001'),
  attachments: [{ id: 55, message_id: 2001, file_type: 'image', account_id: 1, extension: 'jpg', content_type: 'image/jpeg', data_url: 'http://localhost:3100/rails/active_storage/blobs/x/anh.jpg', thumb_url: '', file_size: 2048, width: 800, height: 600 }],
};

export const webOutgoingFromOpc = {
  ...webIncomingText,
  id: 1003,
  content: 'Dạ còn chỗ ạ',
  message_type: 'outgoing',
  content_attributes: { opc_key: 'crm-msg-0001' },
  sender: { id: 2, name: 'OmniChat', email: 'bot@example.test', type: 'user' },
};

export const webOutgoingFromBot = {
  ...webOutgoingFromOpc,
  id: 1004,
  content_attributes: {},
  sender: { id: 1, name: 'Bot', type: 'agent_bot' },
};

export const privateNote = { ...webIncomingText, id: 1005, private: true, message_type: 'outgoing' };
export const activityMessage = { ...webIncomingText, id: 1006, message_type: 'activity', content: 'Cuộc trò chuyện đã được giao' };
export const telegramOnUnknownChannel = { ...webIncomingText, id: 1007, conversation: conversation('Channel::Line', 8, 1, 'line-1') };

export const messengerFailedUpdate = {
  ...messengerIncomingImage,
  event: 'message_updated',
  id: 2002,
  message_type: 'outgoing',
  status: 'failed',
  content_attributes: { opc_key: 'crm-msg-0002', external_error: '(#10) Message sent outside allowed window' },
  attachments: undefined,
};

export const conversationCreated = { event: 'conversation_created', ...conversation('Channel::WebWidget', 3, 44, 'x') };

/** Lô 10: khách bấm nút "Lịch khai giảng" trên tin input_select (Chatwoot cập nhật tin cũ, không tạo tin mới). */
export const webChoiceSubmitted = {
  ...webOutgoingFromBot,
  event: 'message_updated',
  id: 1201,
  status: 'read',
  content: 'Anh/chị muốn xem gì ạ?',
  content_type: 'input_select',
  content_attributes: {
    items: [{ title: 'Xem học phí', value: 'hoc_phi' }, { title: 'Lịch khai giảng', value: 'lich' }],
    submitted_values: [{ title: 'Lịch khai giảng', value: 'lich' }],
  },
};

/** Lô 10b: khách mở khung chat lần đầu (chưa có hội thoại) — sự kiện webwidget_triggered (ContactInbox#webhook_data). */
export const webWidgetTriggered = {
  event: 'webwidget_triggered',
  id: 77,
  contact: { id: 9, name: 'Khách Thử' },
  inbox: { id: 3, name: 'Website TAKI' },
  account,
  current_conversation: null,
  source_id: 'nguon-widget-1',
  event_info: { widget_language: 'vi' },
};
