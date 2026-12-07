# Hồ sơ nền tảng cần nộp

Những việc **chỉ anh làm được** (tài khoản doanh nghiệp, giấy tờ, thanh toán). Thời gian duyệt quyết định GĐ 2 và GĐ 4 bắt đầu được hay không, nên nộp ngay trong GĐ 0. Điều kiện chi tiết thay đổi theo thời gian: kiểm tra lại trên trang chính thức lúc nộp.

| Mức | Nền tảng | Việc cần làm | Cần cho | Ghi chú |
|---|---|---|---|---|
| **Gấp** | Tên miền + HTTPS cố định | Chọn tên miền cho webhook, vd. `hooks.takiuni.com` → Gateway; `chat.takiuni.com` → Chatwoot (chỉ phần webhook/widget công khai) | Mọi webhook | Đã có Cloudflare Tunnel, chỉ cần thêm hostname |
| **Gấp** | Meta (Facebook + Instagram) | Xác minh doanh nghiệp trên Meta Business; tạo/đổi app sang loại Business; xin App Review cho quyền nhắn tin Page và Instagram (vd. `pages_messaging`, `instagram_manage_messages` và các quyền liên quan) | GĐ 2 | Lâu nhất, thường nhiều tuần. App Facebook đang có (Lead Ads) có thể dùng lại |
| **Gấp** | Website (chat nhúng) | Quyền sửa website `taki.vn` để dán mã widget | GĐ 2 | Không cần ai duyệt — kênh chạy thật sớm nhất |
| Nên sớm | Zalo OA | OA đã xác thực; đăng ký ứng dụng trên Zalo for Developers; kiểm tra gói OA cho phép API gửi tin tư vấn | GĐ 4 | Đưa khách chăm sóc tự động sang OA để giảm rủi ro khoá nick cá nhân |
| Nên sớm | TikTok Shop | Đăng ký TikTok Shop Partner Center (app tự dùng cho shop của mình), xin quyền Customer Service | GĐ 4 | |
| Nên sớm | Shopee | Đăng ký Shopee Open Platform; hỏi rõ quyền API chat người bán | GĐ 4 | **Chưa xác nhận** Shopee có mở API chat cho bên ngoài |
| Nên sớm | Lazada | Đăng ký Lazada Open Platform, xin quyền IM | GĐ 4 | |
| Khi cần | WhatsApp | WhatsApp Business Platform (Cloud API) qua Meta Business — cần số điện thoại riêng | GĐ 4 | Chỉ làm nếu khách thật sự dùng WhatsApp |
| Khi cần | Telegram | Tạo bot qua @BotFather | GĐ 4 | 5 phút |
| Khi cần | Email | Hộp thư hỗ trợ (vd. `hotro@…`) + quyền IMAP/SMTP hoặc chuyển tiếp | GĐ 4 | |
| **Gấp** | Claude API | Tài khoản Anthropic Console, API key, hạn mức chi tiêu tháng | GĐ 3 | Thay cho Claude CLI theo gói thuê bao ở phần chat khách |
| Khi bán | Pháp lý dữ liệu | Thông báo xử lý dữ liệu cá nhân cho khách; hồ sơ đánh giá tác động khi gửi nội dung chat sang AI nước ngoài | Trước khi chạy thật | Nghị định 13/2023/NĐ-CP và Luật Bảo vệ dữ liệu cá nhân |
