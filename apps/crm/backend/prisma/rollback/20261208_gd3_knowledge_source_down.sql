-- Gỡ migration 20261208100000_gd3_knowledge_source (GĐ3 bước 8). Mất bản gốc dạng dòng của bảng giá / FAQ;
-- đoạn tri thức (knowledge_chunks) vẫn còn. Chạy TRƯỚC 20261208_gd3_agent_down.sql nếu gỡ cả GĐ3.
ALTER TABLE "knowledge_docs" DROP COLUMN IF EXISTS "source";
