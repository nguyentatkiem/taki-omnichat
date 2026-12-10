# Cấu hình khung chat website theo ảnh B8

> **Lô gộp (09/12/2026):** chủ shop KHÔNG cần mở Chatwoot nữa. Tạo kênh ở OmniChat → Kênh kết nối → Thêm kênh →
> "Chat trên website". Widget và mã nhúng đi qua địa chỉ OmniChat (`WIDGET_PUBLIC_URL` trong .env backend CRM; bỏ trống thì
> dùng `CHATWOOT_PUBLIC_URL` như cũ). Bản dev: Vite chuyển tiếp `/widget`, `/packs/`, `/vite/`, `/api/v1/widget/`, `/cable`…
> sang hộp thư ẩn (`apps/crm/frontend/vite.config.ts`, đổi đích bằng `VITE_CHATWOOT_PROXY_TARGET`). Chạy thật: dán
> `infra/chatwoot/omnichat-app-widget.caddy` vào Caddyfile tên miền app. Gộp 3 (10/12/2026): màu, lời chào, "thường trả lời trong…",
> giờ làm việc, tin ngoài giờ chỉnh ở thẻ Chat trên website → "Chỉnh khung chat"; gỡ kênh ở góc thẻ kênh. Còn phải vào hộp
> thư ẩn: thương hiệu chân khung, form hỏi thông tin trước khi chat, xác minh khách đã đăng nhập (HMAC).

Khung chat trên website là **widget của Chatwoot** (hộp thư loại Website). OmniChat không tự vẽ widget: màu, lời chào, giờ trả lời
chỉnh trong Chatwoot, rồi bấm **Đồng bộ kênh** ở trang Kênh kết nối để OmniChat đọc về (mã nhúng + khung xem trước).

Tài liệu này ghi các bước để widget thật giống ảnh B8. Các bước cần **tài khoản quản trị Chatwoot** nên chưa làm được trên máy demo.

## 1. Việc trong Chatwoot (Sếp hoặc người quản trị làm)

Vào **Settings → Inboxes → (hộp thư Website) → Settings / Configuration**:

| Mục trong Chatwoot | Đặt thành | Ứng với chỗ nào ở B8 |
|---|---|---|
| Website name | `TAKI Academy` | Tên ở đầu khung |
| Widget color | `#4F46E5` | Màu đầu khung, nút gửi, bong bóng tin khách |
| Welcome heading | `Chào anh chị 👋` | Lời chào |
| Welcome tagline | `TAKI có thể giúp gì ạ?` | Dòng dưới lời chào |
| Reply time | `In a few minutes` | "Thường trả lời trong vài phút" (widget tự dịch theo ngôn ngữ) |
| Widget language / locale | `vi` | Chữ tiếng Việt trong widget |
| Enforce user identity validation (HMAC) | Bật | Khách đã đăng nhập trên website không bị giả danh |

Sau đó vào OmniChat → Cài đặt → Kênh kết nối → **Đồng bộ kênh**. Khung "Xem trước" sẽ đổi theo.

## 2. Những chỗ ở B8 chưa có, và vì sao

| Ở B8 | Hiện trạng | Muốn có thì làm gì |
|---|---|---|
| Tin AI mang nhãn "✦ Trợ lý AI" | **Xong (Lô 10).** Gateway gửi tin bằng token Agent Bot theo nguồn: tin AI tự gửi hiện "✦ Trợ lý AI", tin nhân viên (kể cả nháp AI nhân viên bấm Gửi) hiện "TAKI Academy". Khách không thấy tên cá nhân của tài khoản quản trị. Biến `CHATWOOT_AI_BOT_TOKEN`, `CHATWOOT_STAFF_BOT_TOKEN` trong `apps/gateway/.env`. | Thiếu `CHATWOOT_STAFF_BOT_TOKEN` thì khách thấy tên tài khoản quản trị: Gateway cảnh báo lúc khởi động. |
| 3 nút gợi ý "Xem học phí / Lịch khai giảng / Nói chuyện với tư vấn viên" | **Xong (Lô 10b, Sếp duyệt chữ 09/12/2026).** Khách mở khung chat lần đầu (hoặc hội thoại cũ đã xong) → Gateway nhận sự kiện `webwidget_triggered`, hỏi ZL CRM, mở hội thoại và gửi tin chào "Chào anh chị 👋 TAKI có thể giúp gì ạ?" kèm 3 nút, tên người gửi "TAKI Academy". Bấm nút → OmniChat nhận chữ trên nút như tin khách. "Nói chuyện với tư vấn viên" → chuyển người ngay (tab Cần người), không gọi model. Tin chào KHÔNG lưu vào OmniChat: hội thoại chỉ hiện khi khách nhắn hoặc bấm nút. Bật/tắt: Kênh kết nối → thẻ Chat web → "Tin chào kèm 3 nút gợi ý" (mặc định bật). | Webhook Chatwoot phải tick thêm sự kiện `webwidget_triggered`. Sửa chữ trên nút: sửa `apps/crm/backend/src/modules/channels/welcome.ts`, cần Sếp duyệt lại. |
| Chân khung "Cuộc trò chuyện có trợ lý AI hỗ trợ" | Chân khung do Chatwoot hiển thị | Bản Chatwoot tự cài: đổi thương hiệu ở Super Admin → Installation config (`BRAND_NAME`, `WIDGET_BRAND_URL`). Cân nhắc giấy phép Chatwoot trước khi bỏ dòng thương hiệu gốc. |

## 3. Điều kiện trước khi dán mã lên taki.vn

1. Địa chỉ chat công khai (`FRONTEND_URL` của Chatwoot) đã mở ra internet, chỉ cho các đường dẫn widget ghi trong ADR 0003.
2. Đã làm bước 1 ở trên và Đồng bộ kênh.
3. Kênh Chat web ở Cài đặt AI đang ở mức "chỉ soạn nháp" cho tới khi chạy bóng đủ ngày.

## 4. Chạy thử trên máy (Lô 10, 09/12/2026)

Đã chạy trọn vòng trên máy: khách nhắn trên widget → OmniChat → AI soạn nháp → nhân viên Gửi → khách nhận.

| Thành phần | Địa chỉ | Ghi chú |
|---|---|---|
| Chatwoot 4.20.3 | http://localhost:3100 | `docker compose -p opc-chatwoot` trong `infra/chatwoot`; quản trị: tài khoản Sếp tự tạo |
| Hàng đợi riêng bản thử | redis 127.0.0.1:6390 | container `omnichat-demo-bus`; KHÔNG dùng 6379/6380 (đường hầm ssh của hệ thống thật) |
| Gateway | http://127.0.0.1:3210 | `apps/gateway`: `npx tsx --env-file-if-exists=.env src/main.ts` |
| Não AI | (hàng đợi) | `apps/brain`, đang `OMNICHAT_FAKE_MODEL=1` (model giả, nháp ghi "bản thử"); có key Claude thì đặt 0 |
| ZL CRM | http://localhost:3300 · giao diện 5310 | như bản demo |
| Trang web thử widget | http://localhost:5320/?token=<mã widget> | `infra/chatwoot/widget-thu/index.html`, preview `omnichat-widget-thu`; mã widget ở Kênh kết nối → Website TAKI |

Cấu hình chỉ dành cho bản thử trên máy (không mang lên máy thật):
- `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true` trong `infra/chatwoot/.env` để webhook gọi được `http://host.docker.internal:3210/hooks/chatwoot`. Bản thật để webhook đi qua `https://chat.takiuni.com` và KHÔNG bật cờ này (ADR 0003 mục 1).
- Hộp thư Website tắt "thu email" của Chatwoot (`enable_email_collect=false`): ô xin email không có trong B8 và Chatwoot gửi nó như tin tự động.

Lỗi tìm ra khi chạy thật và đã sửa trong Lô 10:
1. Tin khách từ Chatwoot vào CRM nhưng KHÔNG tới não AI (đường Zalo thì có) → không có nháp. Nay Gateway chuyển tin khách mới sang `agent-inbound`.
2. Tin mẫu của Chatwoot (template: xin email…) bị tính là tin nhân viên → AI im 30 phút. Nay chỉ tin của người dùng Chatwoot thật là "nhân viên".
3. Khách thấy tên cá nhân của tài khoản quản trị trên mọi tin gửi đi → nay gửi bằng Agent Bot "TAKI Academy" / "✦ Trợ lý AI".
4. Nhân viên bấm Gửi nguyên văn nháp AI cũng bị tính là "trả lời tay" → AI im 30 phút, khách nhắn tiếp không có nháp. Nay tin gửi nguyên văn được gắn với lượt AI.
5. Khách bấm nút gợi ý bị mất: sự kiện trùng mã chống trùng với sự kiện "đã xem". Nay có mã riêng và thành tin khách.

Giới hạn còn lại: màn hình đầu của widget Chatwoot hiện nút "Tiếp tục hội thoại"; khách bấm nút đó mới thấy tin chào kèm nút (do giao diện Chatwoot, chưa đổi được từ phía OmniChat).
