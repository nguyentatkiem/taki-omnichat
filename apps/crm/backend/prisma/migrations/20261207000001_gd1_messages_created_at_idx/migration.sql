-- TAKI OmniChat GĐ1 — index con trỏ đọc của zalo-relay. Tách riêng 1 câu lệnh để chạy CONCURRENTLY
-- (không khoá ghi bảng messages trên dữ liệu lớn; CONCURRENTLY không chạy được trong transaction nhiều lệnh).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "messages_created_at_id_idx" ON "messages"("created_at", "id");
