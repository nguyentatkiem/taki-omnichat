# Cấu hình khung chat website theo ảnh B8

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
| Tin AI mang nhãn "✦ Trợ lý AI" | Mọi tin gửi đi (người và AI) dùng **một** token Chatwoot của Gateway, nên hiện cùng một tên. AI vẫn nói thật là AI khi khách hỏi (luật cứng số 3 trong não AI). | Tạo Agent Bot "Trợ lý AI" trong Chatwoot, cấp token riêng; thêm trường `origin` vào `SendRequest` (channel-sdk) để Gateway chọn token bot cho tin AI. Cần Chatwoot chạy thật để thử, nên chưa làm. |
| 3 nút gợi ý "Xem học phí / Lịch khai giảng / Nói chuyện với tư vấn viên" | Chưa có | Chatwoot hỗ trợ tin dạng lựa chọn (`content_type: input_select`). Cần thêm kiểu tin này vào hợp đồng gửi tin và nội dung nút do Sếp duyệt. |
| Chân khung "Cuộc trò chuyện có trợ lý AI hỗ trợ" | Chân khung do Chatwoot hiển thị | Bản Chatwoot tự cài: đổi thương hiệu ở Super Admin → Installation config (`BRAND_NAME`, `WIDGET_BRAND_URL`). Cân nhắc giấy phép Chatwoot trước khi bỏ dòng thương hiệu gốc. |

## 3. Điều kiện trước khi dán mã lên taki.vn

1. Địa chỉ chat công khai (`FRONTEND_URL` của Chatwoot) đã mở ra internet, chỉ cho các đường dẫn widget ghi trong ADR 0003.
2. Đã làm bước 1 ở trên và Đồng bộ kênh.
3. Kênh Chat web ở Cài đặt AI đang ở mức "chỉ soạn nháp" cho tới khi chạy bóng đủ ngày.
