-- GỠ TAKI OmniChat GĐ1 (đa kênh) — đưa DB về đúng như trước GĐ1.
-- XOÁ dữ liệu của các bảng/cột MỚI (channel_accounts, contact_identities, agent_runs, channel_relay_cursors
-- và cột kênh trên conversations/messages). Dữ liệu Zalo cũ KHÔNG bị đụng.
-- Chạy: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/rollback/20261207_gd1_channels_down.sql
-- rồi checkout schema.prisma về trước GĐ1 (nếu không, `prisma db push` lần sau sẽ tạo lại).
BEGIN;

ALTER TABLE "conversations" DROP CONSTRAINT IF EXISTS "conversations_channel_account_id_fkey";
DROP INDEX IF EXISTS "conversations_channel_account_id_external_thread_id_key";
ALTER TABLE "conversations" DROP COLUMN IF EXISTS "channel_account_id", DROP COLUMN IF EXISTS "channel_type";

DROP INDEX IF EXISTS "messages_created_at_id_idx";
DROP INDEX IF EXISTS "messages_conversation_id_external_id_key";
ALTER TABLE "messages"
  DROP COLUMN IF EXISTS "external_id",
  DROP COLUMN IF EXISTS "channel_type",
  DROP COLUMN IF EXISTS "origin",
  DROP COLUMN IF EXISTS "agent_run_id",
  DROP COLUMN IF EXISTS "raw";

DROP TABLE IF EXISTS "agent_runs";
DROP TABLE IF EXISTS "contact_identities";
DROP TABLE IF EXISTS "channel_relay_cursors";
DROP TABLE IF EXISTS "channel_accounts";

-- Bản ghi migration (nếu môi trường dùng migrate deploy)
DO $$ BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    DELETE FROM "_prisma_migrations" WHERE migration_name LIKE '20261207%_gd1_%';
  END IF;
END $$;

COMMIT;
