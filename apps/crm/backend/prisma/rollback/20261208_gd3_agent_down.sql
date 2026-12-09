-- Gỡ migration 20261208000000_gd3_agent (TAKI OmniChat GĐ3). Chỉ xoá những gì GĐ3 thêm.
-- ⚠️ Mất dữ liệu của bộ AI: cài đặt AI, chính sách ý định, lịch sử chuyển người, kho tri thức, và các cột
-- GĐ3 trên agent_runs / conversations. Tin nhắn, hội thoại, khách KHÔNG bị đụng. Sao lưu trước nếu cần giữ.
DROP TABLE IF EXISTS "knowledge_chunks";
DROP TABLE IF EXISTS "knowledge_docs";
DROP TABLE IF EXISTS "handoffs";
DROP TABLE IF EXISTS "agent_intent_policies";
DROP TABLE IF EXISTS "agent_settings";
ALTER TABLE "agent_runs"
  DROP COLUMN IF EXISTS "sources",
  DROP COLUMN IF EXISTS "latency_ms",
  DROP COLUMN IF EXISTS "cost_usd",
  DROP COLUMN IF EXISTS "shadow",
  DROP COLUMN IF EXISTS "reviewed_at";
DROP INDEX IF EXISTS "conversations_org_id_handled_by_last_message_at_idx";
ALTER TABLE "conversations" DROP CONSTRAINT IF EXISTS "conversations_handled_by_check";
ALTER TABLE "conversations" DROP COLUMN IF EXISTS "handled_by";
