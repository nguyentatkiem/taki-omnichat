# ADR 0001 — Kiến trúc gộp A+B: ZL CRM là màn hình chat trung tâm, Chatwoot chạy ẩn làm cổng kênh

- Trạng thái: **Chấp nhận** (chủ dự án chọn gộp A+B ngày 07/12/2026; xác nhận lại sau GĐ1 cùng ngày: nâng cấp dần ZL CRM thành OmniChat, **không** dựng app mới rồi chuyển tính năng sang)
- Tài liệu phương án: https://claude.ai/artifact/8F3DHjqZctbrnG5Df4iyyy

## Bối cảnh
Cần gom chat mọi nền tảng về một nơi cho AI agent xử lý. Đã có ZL CRM (inbox Zalo đa nick, CRM, AI nháp) và TAKI Agentic AI (chat-engine, skill, eval). Chatwoot (MIT, 41k sao) có sẵn Messenger, Instagram, WhatsApp, Telegram, email, web widget nhưng không hiểu Zalo cá nhân, và phần AI (Captain) thuộc `enterprise/` trả phí.

## Quyết định
1. **Màn hình chat của ZL CRM là giao diện duy nhất** của nhân viên. ZL CRM giữ dữ liệu gốc (hội thoại, tin, khách).
2. **Zalo cá nhân đi thẳng** qua code zca-js hiện có, bọc thành `ZaloPersonalAdapter`.
3. **Chatwoot chạy ẩn** (Docker image chính thức, ghim phiên bản, không sửa code, không dùng `enterprise/`) làm cổng cho Messenger, Instagram, WhatsApp, Telegram, email, chat nhúng website. Nhân viên không đăng nhập Chatwoot.
4. **Channel Gateway** (TypeScript, mới) chuẩn hoá mọi kênh thành `NormalizedMessage`, đẩy qua BullMQ + Redis.
5. **TAKI Agentic AI là bộ não agent**, chạy bằng Claude API cho chat khách.
6. Sàn TMĐT (TikTok Shop, Shopee, Lazada) và Zalo OA: adapter tự viết.

## Hệ quả
- (+) Có nhiều kênh sớm mà không tự viết; giữ đủ tính năng Zalo; nhân viên không học giao diện mới.
- (−) Vận hành thêm Chatwoot (Rails, Sidekiq, Postgres pgvector, Redis). Phải chống trùng tin vọng lại và đối soát định kỳ.
- Kênh nào cần sâu hơn Chatwoot cho phép → viết adapter riêng, rút khỏi Chatwoot; màn hình chat không đổi.
