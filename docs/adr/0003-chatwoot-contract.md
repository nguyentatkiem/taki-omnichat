# ADR 0003 — Hợp đồng tích hợp Chatwoot v4.20.3

- Trạng thái: **Chấp nhận** (GĐ 2, 07/12/2026). Đọc từ **mã nguồn trong container `chatwoot/chatwoot:v4.20.3` đang chạy** (không theo tài liệu web, vì tài liệu có thể khác phiên bản).
- Đổi phiên bản Chatwoot → đọc lại các file nêu dưới, cập nhật ADR này + fixtures + test **trước** khi nâng.
- Mục ⚠️ = suy ra từ mã, phải xác nhận bằng inbox thử ngay khi có tài khoản admin.

## 1. Nhận: webhook cấp tài khoản

Nguồn: `app/listeners/webhook_listener.rb`, `lib/webhooks/trigger.rb`, `app/models/webhook.rb`.

- Tạo trong Chatwoot: Settings → Integrations → Webhooks (hoặc API), loại `account_type`, đăng ký `message_created`, `message_updated`, `conversation_created`, `conversation_status_changed`, `contact_updated`.
- URL: **`https://chat.takiuni.com/opc-hooks/chatwoot`** (bước 11) → Caddy đổi thành `/hooks/chatwoot` của Gateway 127.0.0.1:3210. Chỉ nhận POST; Gateway kiểm chữ ký + mốc giờ.
- **Chatwoot chặn gửi vào mạng nội bộ** (`SafeFetch`, SSRF filter) nên `http://host.docker.internal:3210/...` bị từ chối. **KHÔNG bật** `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true`: cờ này toàn cục (`lib/safe_fetch.rb`), mở cả chỗ Chatwoot tải ảnh đại diện theo `avatar_url` khách tự khai trên widget → khách lạ khiến Chatwoot gọi vào dịch vụ nội bộ của máy. Vì vậy webhook đi vòng qua địa chỉ công khai (dòng trên).
- Tiêu đề kèm mỗi lần gửi (khi webhook có `secret`):
  - `X-Chatwoot-Timestamp: <unix giây>`
  - `X-Chatwoot-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`
  - `X-Chatwoot-Delivery: <uuid>` (id lần gửi, khác nhau mỗi lần)
- Gateway: so chữ ký bằng so sánh thời gian hằng; từ chối nếu lệch giờ > 300 giây; đọc **raw body** (không parse lại rồi mới ký).
- Chatwoot **không** tự gửi lại khi Gateway lỗi → Gateway trả 200 ngay sau khi xếp hàng bền (Redis AOF) + job bù tin (mục 4).

### `message_created` / `message_updated` — `Message#webhook_data`
Chỉ phát khi `message_type ∈ {incoming, outgoing, template}` (`webhook_sendable?`); `activity` không phát.

```jsonc
{
  "event": "message_created",
  "id": 123,                          // id tin Chatwoot (bigint) — KHOÁ CHỐNG TRÙNG
  "content": "Chào shop",            // đã chuẩn hoá cho webhook
  "content_type": "text",            // text | input_* | cards | form | article | incoming_email | input_csat | ...
  "content_attributes": { },         // ⚠️ khoá tuỳ ý gửi kèm khi tạo tin được giữ lại → dùng opc_key (mục 3)
  "message_type": "incoming",        // incoming | outgoing | activity | template
  "private": false,                  // ghi chú nội bộ → BỎ QUA
  "source_id": "m_abc…",             // id phía nền tảng (Messenger mid, IG mid…), có thể null (web widget)
  "status": "sent",                  // sent | delivered | read | failed
  "created_at": "2026-12-07T05:00:00.000Z",
  "sender": { "id": 9, "name": "…", "email": null, "phone_number": null, "identifier": null,
              "avatar": "…", "thumbnail": "…", "additional_attributes": {}, "custom_attributes": {},
              "blocked": false, "contact_type": "lead", "account": {"id":1,"name":"…"} },
              // incoming: Contact (KHÔNG có trường type); outgoing: User {id,name,email,type:"user"} hoặc AgentBot {type:"agent_bot"}
  "inbox": { "id": 3, "name": "Website TAKI" },
  "account": { "id": 1, "name": "TAKI" },
  "conversation": { /* Conversations::EventDataPresenter#webhook_data, xem dưới */ },
  "attachments": [ { "id": 5, "message_id": 123, "file_type": "image", "account_id": 1,
                     "extension": "jpg", "content_type": "image/jpeg", "data_url": "…", "thumb_url": "…",
                     "file_size": 1024, "width": 800, "height": 600 } ]
}
```
- `file_type`: image | audio | video | file | location | fallback | share | story_mention | contact | ig_reel | ig_post | ig_story | embed.
- `data_url` là đường dẫn Chatwoot (`/rails/active_storage/...`, chuyển hướng 301) — Gateway tải về rồi lưu MinIO của ZL CRM (không để màn chat phụ thuộc Chatwoot). Instagram incoming: `data_url` là URL ngoài.

### `conversation` trong payload — `Conversations::EventDataPresenter#webhook_data`
```jsonc
{
  "id": 42,                          // display_id (số theo tài khoản) — dùng trong URL API
  "inbox_id": 3,
  "channel": "Channel::WebWidget",   // Channel::FacebookPage | Channel::Instagram | Channel::Whatsapp | Channel::Telegram | Channel::Email | Channel::Api | Channel::Line | Channel::Tiktok | ...
  "status": "open",                  // open | resolved | pending | snoozed
  "can_reply": true,                 // false khi hết cửa sổ nhắn tin (Messenger/IG 24h)
  "contact_inbox": { "id": 7, "contact_id": 9, "inbox_id": 3, "source_id": "PSID hoặc uuid widget",
                     "hmac_verified": false, "pubsub_token": "…BÍ MẬT…" },
  "meta": { "sender": { /* contact */ }, "assignee": null, "hmac_verified": false },
  "messages": [ /* tin cuối */ ], "labels": [], "additional_attributes": {}, "custom_attributes": {},
  "last_activity_at": 1796620000, "created_at": 1796610000, "unread_count": 1
}
```
- **`pubsub_token` là khoá phiên widget của khách → Gateway XOÁ khỏi `raw` trước khi lưu.**
- Khoá hội thoại phía OmniChat: `externalThreadId = "<inbox_id>:<conversation.id>"` (display_id chỉ duy nhất trong 1 tài khoản Chatwoot).
- Danh tính khách: `contact_inbox.source_id` (PSID Messenger, IGSID, uuid widget) — **theo inbox**; `hmac_verified = true` chỉ khi website ký `identifier_hash`.

## 2. Gửi: API tạo tin

Nguồn: `app/controllers/api/v1/accounts/conversations/messages_controller.rb`, `app/builders/messages/message_builder.rb`.

```
POST /api/v1/accounts/{account_id}/conversations/{conversation_display_id}/messages
Header: api_access_token: <token của user hoặc agent bot>
Body JSON: { "content": "…", "message_type": "outgoing", "private": false,
             "content_attributes": { "opc_key": "<idempotencyKey>" } }
Tệp: multipart/form-data, trường attachments[] (+ content, message_type)
```
- Trả về tin vừa tạo (có `id`) → lưu vào `messages.external_id` phía ZL CRM.
- `source_id` gửi kèm sẽ bị kênh ghi đè (vd. Messenger ghi mid sau khi gửi) → **không** dùng làm khoá.
- Lỗi gửi ra nền tảng (vd. hết 24h) đến **sau**, qua `message_updated` với `status: "failed"` + `content_attributes.external_error`.

## 3. Chống tin vọng lại

1. Gửi kèm `content_attributes.opc_key = idempotencyKey` (id tin ZL CRM) → `message_created` outgoing có `opc_key` đã biết → chỉ cập nhật tin sẵn có (gắn `external_id`), không tạo tin mới. ⚠️ xác nhận khoá tuỳ ý được giữ (`store :content_attributes` không lọc khoá, builder nhận Hash).
2. Dự phòng nếu (1) không giữ khoá: khớp theo `id` tin Chatwoot đã lưu; chưa khớp thì hoãn 5 giây × 3 lần (tranh chấp với phản hồi API).
3. Outgoing không khớp gì = ai đó gõ trong giao diện Chatwoot → nhập với `origin = human`, gắn cờ.
4. `echo_id` chỉ có trong sự kiện realtime (ActionCable), **không có trong webhook** → không dùng.

## 4. Bù tin lỡ

```
GET /api/v1/accounts/{account_id}/conversations?status=all&page=N        (sắp theo last_activity_at)
GET /api/v1/accounts/{account_id}/conversations/{id}/messages?after={message_id}   (tối đa 100 tin, tăng dần)
```
Mỗi 10 phút: hội thoại có `last_activity_at` trong 30 phút gần nhất → lấy tin sau id lớn nhất đã nhận → xếp vào cùng hàng đợi (jobId theo id tin → trùng thì bỏ).

## 5. Chat nhúng website

- Mã nhúng: `window.chatwootSDK.run({ websiteToken, baseUrl: "https://chat.takiuni.com" })`, `window.chatwootSettings = { locale: "vi", … }`.
- Khách đã đăng nhập: `window.$chatwoot.setUser(identifier, { identifier_hash: HMAC_SHA256(inbox_hmac_token, identifier), name, email, phone_number })` → `contact_inbox.hmac_verified = true` → OmniChat được **tự gộp** danh tính (quyết định GĐ 2 số 3).

## 6. Đường dẫn phải công khai qua `chat.takiuni.com` (còn lại CHẶN)

| Đường dẫn | Vì sao |
|---|---|
| `/packs/*`, `/vite/*`, `/assets/*`, `/audio/*`, `/brand-assets/*`, `/favicon*` (GET) | Tệp JS/CSS/âm báo của widget |
| `/widget` (GET) | Khung widget |
| `/api/v1/widget/*` | API widget (tin, hội thoại, liên hệ, tải tệp) |
| `/cable` | WebSocket realtime của widget (đã xác nhận: mount mặc định, không kiểm Origin — `disable_request_forgery_protection`) |
| `/rails/active_storage/{blobs,representations,disk}/*` (GET) + `/rails/active_storage/disk/*` (PUT) | Ảnh/tệp trong widget (URL có chữ ký). **Chặn** `POST /rails/active_storage/direct_uploads` (tạo tệp không cần đăng nhập) — widget dùng `/api/v1/widget/direct_uploads` |
| `/bot` (GET/POST) | Webhook Facebook Messenger (`Integrations::Facebook::WebhookServer`) |
| `/webhooks/instagram` (GET/POST), `/instagram/callback` | Webhook + OAuth Instagram |
| `/opc-hooks/chatwoot` (POST) | Webhook Chatwoot → Gateway (xem mục 1) |
| ~~`/survey/*`~~ | Khảo sát CSAT — chưa mở (chưa dùng) |

**Chặn** (Caddy trả 404 + `X-OPC-Blocked: 1`): `/`, `/app*`, `/auth*`, `/installation/onboarding` (**ai vào trước thành admin**), `/api`, `/api/v1/accounts*`, `/api/v1/profile*`, `/platform*`, `/super_admin*`, `/monitoring/sidekiq`, `/hc*`, `/public/api*`, `/health`, mọi thứ khác. Luật: `infra/chatwoot/chat.takiuni.com.caddy`; kiểm: `infra/chatwoot/check-public.sh`. Quản trị Chatwoot chỉ qua `http://localhost:3100` trên máy.
Cấu hình Chatwoot: `FRONTEND_URL=https://chat.takiuni.com` (widget + OAuth dùng địa chỉ này), `ENABLE_ACCOUNT_SIGNUP=false` (đã có).

## 7. Kênh trong v4.20.3 (`app/models/channel/`)
api, email, facebook_page, instagram, line, sms, telegram, tiktok, twilio_sms, twitter_profile, web_widget, whatsapp. GĐ 2 dùng: web_widget, facebook_page, instagram.
