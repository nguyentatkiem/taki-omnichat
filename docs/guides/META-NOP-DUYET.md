# Hướng dẫn nộp duyệt Meta (Messenger + Instagram) cho TAKI OmniChat

> GĐ 2 — quyết định 4: Messenger/IG chạy **chế độ dev** (chỉ tài khoản tester) trước. Khi Meta duyệt xong mới bật thật cho khách.
> Meta duyệt thường mất **1–4 tuần**, có khi bị trả lại 1–2 lần → **nộp càng sớm càng tốt**.
> Danh sách quyền dưới đây lấy **đúng từ mã Chatwoot v4.20.3 đang chạy** (`facebookScopes.js`, `Instagram::IntegrationHelper`), không đoán.

---

## 0. Việc anh cần chuẩn bị trước (không ai làm thay được)

| # | Việc | Ghi chú |
|---|------|---------|
| 1 | **Tài khoản Meta Business (Business Manager)** của TAKI Academy, đã **xác minh doanh nghiệp** | Giấy ĐKKD + tên miền/email tên miền. Đây là bước lâu nhất, làm ngay. |
| 2 | **Fanpage thật** sẽ nối vào OmniChat, anh là admin | Chọn 1 page trước; thêm page sau không cần duyệt lại. |
| 3 | **Tài khoản Instagram Business/Creator**, đã liên kết với fanpage trên | Cài trong app Instagram → Cài đặt → Loại tài khoản. |
| 4 | **Trang Chính sách quyền riêng tư** công khai (vd `https://taki.vn/chinh-sach-bao-mat`) | Phải nói rõ: thu tin nhắn khách để tư vấn, lưu ở đâu, bao lâu, AI có đọc tin. |
| 5 | **Trang/hướng dẫn xoá dữ liệu** (vd `https://taki.vn/xoa-du-lieu`) | Cách khách yêu cầu xoá (email/inbox) + thời hạn xử lý. |
| 6 | **Tên miền `chat.takiuni.com` chạy HTTPS** | Tôi làm ở bước 11 của GĐ 2 (Caddy + tunnel). Meta gọi webhook vào đây. |
| 7 | 1–2 **tài khoản Facebook phụ làm tester** | Chỉ những tài khoản này nhắn được với page khi app còn ở chế độ dev. |

---

## 1. Tạo app trên developers.facebook.com

1. Vào **developers.facebook.com → My Apps → Create App**.
2. Loại app: **Business**. Gắn vào Business Manager của TAKI.
3. Tên app: `TAKI OmniChat`. Email liên hệ: email công ty.
4. **App settings → Basic**:
   - Privacy Policy URL = trang ở mục 0.4
   - User data deletion = URL mục 0.5 (chọn "Data deletion instructions URL")
   - App domains: `chat.takiuni.com`
   - Category: *Business and pages*
   - Icon 1024×1024 (logo TAKI)
5. Ghi lại **App ID** và **App Secret** (bấm Show). **Không gửi qua chat/Zalo** — chỉ dán thẳng vào trang cài đặt Chatwoot (mục 4).

## 2. Thêm sản phẩm

### 2a. Messenger
- **Add product → Messenger → Set up**.
- **Webhooks**:
  - Callback URL: `https://chat.takiuni.com/bot`
  - Verify token: một chuỗi ngẫu nhiên anh tự đặt (tôi tạo giúp được) — dùng **cùng chuỗi** cho `FB_VERIFY_TOKEN` trong Chatwoot.
  - Đăng ký trường: `messages`, `message_echoes`, `messaging_postbacks`, `message_deliveries`, `message_reads`.
- Nối page: **Chatwoot tự làm** khi anh tạo inbox Messenger (đăng nhập Facebook → chọn page). Không cần tạo Page token tay.

### 2b. Instagram
Chatwoot v4.20 có 2 cách đăng nhập IG; **chọn "Instagram Login"** (mặc định, đơn giản nhất):
- **Add product → Instagram → API setup with Instagram login**.
- Ghi **Instagram App ID / Instagram App Secret** (khác App ID chính!).
- **Webhooks**: Callback URL `https://chat.takiuni.com/webhooks/instagram`, verify token = chuỗi đặt cho `INSTAGRAM_VERIFY_TOKEN`. Đăng ký trường `messages`, `message_reactions`, `messaging_seen`.
- **Business login settings → OAuth redirect URI**: `https://chat.takiuni.com/instagram/callback`

## 3. Quyền cần xin duyệt (App Review → Permissions and Features)

| Quyền | Dùng để | Cần cho |
|-------|---------|---------|
| `pages_messaging` | Nhận và trả lời tin nhắn page | Messenger |
| `pages_manage_metadata` | Đăng ký webhook cho page | Messenger |
| `pages_show_list` | Liệt kê page để chọn khi nối | Messenger |
| `pages_read_engagement` | Đọc tên/ảnh người nhắn | Messenger |
| `business_management` | Lấy page thuộc Business Manager | Messenger |
| `instagram_business_basic` | Đọc hồ sơ IG Business | Instagram |
| `instagram_business_manage_messages` | Nhận và trả lời DM Instagram | Instagram |

Tuỳ chọn, **chưa xin ở đợt 1**: *Human Agent* (trả lời sau 24h, tối đa 7 ngày) — Meta duyệt riêng, khó hơn. OmniChat đã có cảnh báo "quá 24h".

Mỗi quyền cần **Advanced Access** + nộp kèm:
- **Mô tả cách dùng** (mẫu ở mục 5).
- **Video quay màn hình** (screencast) cho từng quyền — kịch bản ở mục 6.
- **Tài khoản test** cho người duyệt: thêm họ làm tester, hoặc mô tả bước họ tự nhắn vào page.

## 4. Dán thông tin vào Chatwoot (anh làm, hoặc tôi làm khi anh cho phép)

Chatwoot → **Super Admin (`/super_admin`) → Settings** (đăng nhập tài khoản super admin):

| Ô cài đặt | Giá trị |
|-----------|---------|
| `FB_APP_ID` | App ID (mục 1) |
| `FB_APP_SECRET` | App Secret (mục 1) |
| `FB_VERIFY_TOKEN` | chuỗi verify Messenger (mục 2a) |
| `INSTAGRAM_LOGIN_METHOD` | `Instagram Login` |
| `INSTAGRAM_APP_ID` | Instagram App ID (mục 2b) |
| `INSTAGRAM_APP_SECRET` | Instagram App Secret (mục 2b) |
| `INSTAGRAM_VERIFY_TOKEN` | chuỗi verify Instagram (mục 2b) |

Sau đó: **Settings → Inboxes → Add inbox → Messenger / Instagram** → đăng nhập → chọn page/tài khoản.
Ở chế độ dev, chỉ tài khoản là admin/developer/tester của app mới nhắn thử được — đúng như cổng GĐ 2.

> ⚠️ Việc kỹ thuật tôi làm trước khi nối: đổi `FRONTEND_URL` của Chatwoot sang `https://chat.takiuni.com`, và mở thêm đường dẫn `/instagram/callback` (chỉ GET) ngoài danh sách widget + webhook đã duyệt ở quyết định 5. Trang quản trị Chatwoot **vẫn không** mở ra ngoài.

## 5. Mẫu mô tả nộp duyệt (tiếng Anh — Meta duyệt bằng tiếng Anh)

**Chung (App description):**
> TAKI OmniChat is the internal customer-support inbox of TAKI Academy (Vietnam). Customers message our Facebook Page and Instagram account to ask about our AI training courses. Messages are shown in one inbox where our staff — assisted by an AI draft-reply feature that staff review — answer them. We only message people who contacted us first, and only within Meta's standard messaging window. We do not send marketing broadcasts, and we never sell or share message data.

**`pages_messaging`:**
> Used to receive messages that customers send to our Page and to send our staff's replies back to the same customer, within the 24-hour standard messaging window. Replies are written or approved by a staff member in our inbox.

**`pages_manage_metadata`:**
> Used once, when our admin connects the Page, to subscribe our app to the Page's messaging webhooks so new messages reach our inbox.

**`pages_show_list` / `business_management`:**
> Used during setup so our admin can pick which of our own Pages (owned by our Business Manager) to connect to the inbox.

**`pages_read_engagement`:**
> Used to show the customer's public name and profile picture next to their conversation so staff know who they are replying to.

**`instagram_business_basic`:**
> Used to identify our Instagram Business account when connecting it, and to show the account name in our inbox.

**`instagram_business_manage_messages`:**
> Used to receive Direct Messages sent to our Instagram Business account and send staff replies back within the standard messaging window.

## 6. Kịch bản quay video (2–3 phút mỗi kênh, quay bằng tài khoản tester)

1. Mở trang quản trị Chatwoot, **Add inbox → Messenger**, bấm *Continue with Facebook*, màn hình xin quyền hiện ra (`pages_messaging`, …) → chọn page TAKI → hoàn tất. *(chứng minh `pages_show_list`, `business_management`, `pages_manage_metadata`)*
2. Trên điện thoại/tài khoản tester, mở page TAKI → nhắn "Khoá học AI còn chỗ không?".
3. Quay màn hình OmniChat: tin hiện ngay, có tên + ảnh khách *(`pages_read_engagement`)*.
4. Nhân viên gõ trả lời → bấm Gửi → quay lại điện thoại thấy tin trả lời *(`pages_messaging`)*.
5. Lặp lại 1–4 cho Instagram (Add inbox → Instagram → đăng nhập IG → nhắn DM → trả lời).

Mẹo để không bị trả lại: quay **liền mạch**, thấy rõ thanh địa chỉ, giao diện có tiếng Anh hoặc chú thích chữ tiếng Anh trên video; mỗi quyền phải *thấy được* trong video.

## 7. Sau khi được duyệt
1. App Mode: **Development → Live**.
2. Báo tôi: tôi bật kênh trong OmniChat cho toàn bộ khách, theo dõi 48h đầu (tin vào/ra, lỗi 24h).
3. Bí mật (App Secret, token) chỉ nằm trong Chatwoot/`.env` — không đưa vào git, không gửi qua chat.

## Trạng thái
- [ ] 0.1 Xác minh doanh nghiệp — **anh**
- [ ] 0.2–0.3 Chọn fanpage + IG Business — **anh**
- [ ] 0.4–0.5 Trang chính sách + xoá dữ liệu — anh duyệt nội dung, tôi soạn nháp được
- [ ] 0.6 `chat.takiuni.com` HTTPS — **tôi** (GĐ 2 bước 11)
- [ ] 1–3 Tạo app + xin quyền — **anh** (tôi hướng dẫn trực tiếp nếu cần)
- [ ] 4 Dán cấu hình Chatwoot
- [ ] 6 Quay video + nộp
