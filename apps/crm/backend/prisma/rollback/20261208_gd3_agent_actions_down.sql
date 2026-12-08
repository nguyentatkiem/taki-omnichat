-- Gỡ GĐ3 bước 9 (bảng agent_actions). Chạy TRƯỚC 20261208_gd3_knowledge_source_down.sql và 20261208_gd3_agent_down.sql.
-- Mất nhật ký việc AI đã làm và các đơn nháp chưa xác nhận (trạng thái / tag / lịch hẹn AI đã ghi vẫn giữ nguyên).
DROP TABLE IF EXISTS "agent_actions";
