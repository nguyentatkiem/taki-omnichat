-- TAKI OmniChat GĐ1 — chống trùng tin kênh ngoài Zalo theo (conversation_id, external_id).
-- Cột external_id mới, toàn NULL → Postgres cho phép nhiều NULL, không thể vi phạm khi tạo. CONCURRENTLY: không khoá ghi.
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "messages_conversation_id_external_id_key" ON "messages"("conversation_id", "external_id");
