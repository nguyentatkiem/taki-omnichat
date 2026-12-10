# Kết nối Facebook / Instagram ngay trong OmniChat (Gộp bước 2)

Chủ shop vào **Kênh kết nối → Thêm kênh → Messenger · Instagram → Kết nối Facebook**, đăng nhập Facebook bằng tài khoản
quản trị Trang, chọn Trang. OmniChat nối Trang thành hộp thư Messenger trong hộp thư ẩn. Trang có tài khoản **Instagram
doanh nghiệp liên kết** thì hộp thư đó nhận luôn tin nhắn Instagram (cùng một lần đăng nhập). Người dùng không bao giờ mở
trang quản trị hộp thư ẩn.

Không có đường "đăng nhập Facebook bằng mật khẩu để cào hộp thư": trái điều khoản Meta, dễ khoá Trang.

## 1. Ba chế độ (`META_CONNECT` trong `.env` của Gateway)

| Giá trị | Nghĩa |
|---|---|
| `off` (mặc định) | Nút hiện nhưng bấm không được, ghi lý do |
| `mock` | Giả lập trên máy thử: 2 Trang giả, không gọi Facebook, kênh giả mất khi khởi động lại Gateway. **Tự tắt khi `NODE_ENV=production`** |
| `live` | Thật: cần app Meta (mục 2) và `META_APP_ID` trong `.env` backend CRM |

`.env` backend CRM: `META_APP_ID` (App ID công khai, để nạp JS SDK Facebook), `META_API_VERSION` (mặc định `v22.0`).

## 2. Việc chỉ Sếp làm được (để chạy thật)

1. **Tạo app Meta** loại Business tại developers.facebook.com, gắn với Business Manager của TAKI.
2. Thêm sản phẩm **Facebook Login for Business**, **Messenger**, **Instagram**.
3. Khai báo cho JS SDK: tên miền app OmniChat vào *Allowed Domains for the JavaScript SDK* (và *App Domains*).
4. Webhook Messenger: URL `https://chat.takiuni.com/bot`, verify token = `FB_VERIFY_TOKEN` của hộp thư ẩn; webhook Instagram
   `https://chat.takiuni.com/webhooks/instagram`. Hai đường này đã mở trong `infra/chatwoot/chat.takiuni.com.caddy`.
5. Cấu hình hộp thư ẩn (Super Admin → Installation config, hoặc biến môi trường container): `FB_APP_ID`, `FB_APP_SECRET`,
   `FB_VERIFY_TOKEN`, `FACEBOOK_API_VERSION`. Thiếu `FB_APP_SECRET` thì bước đổi token dài hạn hỏng → OmniChat báo
   "Facebook không xác nhận đăng nhập".
6. Đặt `META_APP_ID` (backend CRM) và `META_CONNECT=live` (Gateway), khởi động lại hai dịch vụ.
7. **Chế độ thử**: khi app chưa được duyệt, chỉ tài khoản có vai trò trong app (Admin / Developer / Tester) đăng nhập và nối
   được Trang. Thêm tester ở App Roles.
8. **Xác minh doanh nghiệp + App Review** để mở cho mọi khách. Quyền xin duyệt (đúng danh sách nút đang xin):
   `pages_manage_metadata`, `business_management`, `pages_messaging`, `pages_show_list`, `pages_read_engagement`,
   `instagram_basic`, `instagram_manage_messages`. Meta thường đòi video quay màn hình luồng kết nối và chính sách quyền riêng tư.

## 3. Bảo mật

- Token Facebook không bao giờ quay lại trình duyệt. Gateway đổi token, giữ page token trong bộ nhớ 10 phút, gắn với tổ
  chức, dùng một lần; trình duyệt chỉ thấy id + tên Trang và một mã chọn.
- Chỉ chủ / quản trị tổ chức gọi được (`owner`, `admin`).

## 4. Chưa kiểm được (cần app Meta thật)

- Tin Instagram đi qua hộp thư Trang (đường cũ của hộp thư ẩn, `instagram_id` trên Trang): cần thử thật xem bản 4.20.3 còn
  nhận đủ; OmniChat hiện tính các tin đó là kênh Messenger. Nếu không đạt, dùng đường "Instagram Login" riêng: đường này trả
  người dùng về trang quản trị hộp thư ẩn, cần thêm luật chuyển hướng ở Caddy để đưa về OmniChat.
- Nút "Kết nối lại" trên thẻ kênh (Gộp 3) mới thử bằng giả lập (Trang giả thứ hai luôn ở trạng thái cần kết nối lại).
  Tài khoản Facebook đăng nhập lại phải là quản trị của đúng Trang đó, nếu không hộp thư ẩn trả 422.
