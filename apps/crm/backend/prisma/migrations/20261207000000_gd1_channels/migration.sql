-- TAKI OmniChat GĐ1 — đa kênh (07/12/2026). CHỈ CỘNG THÊM: bảng mới + cột có thể rỗng.
-- Không ghi lại bảng cũ, không đổi cột cũ. zalo_account_id trên conversations vẫn NOT NULL.
-- Gỡ: prisma/rollback/20261207_gd1_channels_down.sql
-- Lưu ý: bản đang chạy dùng `prisma db push` (không dùng migrate deploy) — file này cho môi trường dùng migrate.
-- AlterTable
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "channel_account_id" TEXT,
ADD COLUMN IF NOT EXISTS "channel_type" TEXT;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "agent_run_id" TEXT,
ADD COLUMN IF NOT EXISTS "channel_type" TEXT,
ADD COLUMN IF NOT EXISTS "external_id" TEXT,
ADD COLUMN IF NOT EXISTS "origin" TEXT,
ADD COLUMN IF NOT EXISTS "raw" JSONB;

-- CreateTable
CREATE TABLE IF NOT EXISTS "channel_accounts" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "display_name" TEXT,
    "external_account_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "config" JSONB NOT NULL DEFAULT '{}',
    "autonomy_level" INTEGER NOT NULL DEFAULT 0,
    "zalo_account_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "contact_identities" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "contact_id" TEXT NOT NULL,
    "channel_type" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "display_name" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "agent_runs" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "message_id" TEXT,
    "agent" TEXT NOT NULL,
    "intent" TEXT,
    "confidence" DOUBLE PRECISION,
    "model" TEXT,
    "prompt_tokens" INTEGER,
    "completion_tokens" INTEGER,
    "tools_called" JSONB NOT NULL DEFAULT '[]',
    "draft_text" TEXT,
    "final_text" TEXT,
    "status" TEXT NOT NULL,
    "guardrail_hits" JSONB NOT NULL DEFAULT '[]',
    "reviewed_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "channel_relay_cursors" (
    "id" TEXT NOT NULL,
    "last_created_at" TIMESTAMP(3) NOT NULL,
    "last_id" TEXT NOT NULL,
    "published" BIGINT NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_relay_cursors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "channel_accounts_zalo_account_id_key" ON "channel_accounts"("zalo_account_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "channel_accounts_org_id_type_idx" ON "channel_accounts"("org_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "channel_accounts_org_id_type_external_account_id_key" ON "channel_accounts"("org_id", "type", "external_account_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "contact_identities_contact_id_idx" ON "contact_identities"("contact_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "contact_identities_org_id_channel_type_external_id_key" ON "contact_identities"("org_id", "channel_type", "external_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "agent_runs_conversation_id_created_at_idx" ON "agent_runs"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "agent_runs_org_id_status_created_at_idx" ON "agent_runs"("org_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "conversations_channel_account_id_external_thread_id_key" ON "conversations"("channel_account_id", "external_thread_id");

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_channel_account_id_fkey" FOREIGN KEY ("channel_account_id") REFERENCES "channel_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_accounts" ADD CONSTRAINT "channel_accounts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_accounts" ADD CONSTRAINT "channel_accounts_zalo_account_id_fkey" FOREIGN KEY ("zalo_account_id") REFERENCES "zalo_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_identities" ADD CONSTRAINT "contact_identities_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_identities" ADD CONSTRAINT "contact_identities_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

