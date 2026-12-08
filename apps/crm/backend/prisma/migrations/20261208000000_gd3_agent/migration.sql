-- TAKI OmniChat GĐ3 — bộ AI chung cho mọi kênh (08/12/2026). Xem opc/docs/plans/GD3.md bước 2, ADR 0004.
-- ⚠️ ÁP SAU migration GĐ2 (20261207100000_gd2_channels) và CHỈ khi bật GĐ3 trên hệ thống thật. Sao lưu DB trước.
-- CHỈ CỘNG THÊM: 1 cột rỗng trên conversations, 5 cột trên agent_runs (rỗng hoặc có mặc định), 5 bảng mới.
-- Không đổi / không xoá cột cũ. Không cần extension (tìm toàn văn dùng cấu hình 'simple' có sẵn).
-- Gỡ: prisma/rollback/20261208_gd3_agent_down.sql

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "handled_by" TEXT;

-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "cost_usd" DECIMAL(10,6),
ADD COLUMN     "latency_ms" INTEGER,
ADD COLUMN     "reviewed_at" TIMESTAMP(3),
ADD COLUMN     "shadow" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sources" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "agent_settings" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "shadow_mode" BOOLEAN NOT NULL DEFAULT true,
    "active_from" TEXT NOT NULL DEFAULT '08:00',
    "active_to" TEXT NOT NULL DEFAULT '21:00',
    "human_hold_minutes" INTEGER NOT NULL DEFAULT 30,
    "handoff_sla_minutes" INTEGER NOT NULL DEFAULT 15,
    "handoff_order_vnd" INTEGER,
    "daily_budget_usd" DECIMAL(10,2) NOT NULL DEFAULT 5,
    "banned_phrases" JSONB NOT NULL DEFAULT '[]',
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_intent_policies" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "channel_account_id" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "auto_send" BOOLEAN NOT NULL DEFAULT false,
    "min_confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agent_intent_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "handoffs" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "agent_run_id" TEXT,
    "reason" TEXT NOT NULL,
    "from_agent" TEXT NOT NULL,
    "to_user_id" TEXT,
    "summary" TEXT NOT NULL,
    "sla_due_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "resolved_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_docs" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "file_name" TEXT,
    "chunk_count" INTEGER NOT NULL DEFAULT 0,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "knowledge_docs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "doc_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "search_text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_settings_org_id_key" ON "agent_settings"("org_id");

-- CreateIndex
CREATE INDEX "agent_intent_policies_org_id_idx" ON "agent_intent_policies"("org_id");

-- CreateIndex
CREATE UNIQUE INDEX "agent_intent_policies_channel_account_id_intent_key" ON "agent_intent_policies"("channel_account_id", "intent");

-- CreateIndex
CREATE INDEX "handoffs_org_id_resolved_at_sla_due_at_idx" ON "handoffs"("org_id", "resolved_at", "sla_due_at");

-- CreateIndex
CREATE INDEX "handoffs_conversation_id_created_at_idx" ON "handoffs"("conversation_id", "created_at");

-- CreateIndex
CREATE INDEX "handoffs_to_user_id_resolved_at_idx" ON "handoffs"("to_user_id", "resolved_at");

-- CreateIndex
CREATE INDEX "knowledge_docs_org_id_status_idx" ON "knowledge_docs"("org_id", "status");

-- CreateIndex
CREATE INDEX "knowledge_chunks_org_id_idx" ON "knowledge_chunks"("org_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_doc_id_position_key" ON "knowledge_chunks"("doc_id", "position");

-- CreateIndex
CREATE INDEX "conversations_org_id_handled_by_last_message_at_idx" ON "conversations"("org_id", "handled_by", "last_message_at" DESC);

-- AddForeignKey
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_intent_policies" ADD CONSTRAINT "agent_intent_policies_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_intent_policies" ADD CONSTRAINT "agent_intent_policies_channel_account_id_fkey" FOREIGN KEY ("channel_account_id") REFERENCES "channel_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_agent_run_id_fkey" FOREIGN KEY ("agent_run_id") REFERENCES "agent_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_docs" ADD CONSTRAINT "knowledge_docs_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "knowledge_docs"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Ràng buộc an toàn (Prisma không quản lý CHECK — giữ nguyên khi db push):
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_handled_by_check"
  CHECK ("handled_by" IS NULL OR "handled_by" IN ('ai', 'human', 'done'));
ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_active_hours_check"
  CHECK ("active_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "active_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "agent_intent_policies" ADD CONSTRAINT "agent_intent_policies_min_confidence_check"
  CHECK ("min_confidence" >= 0 AND "min_confidence" <= 1);

-- Tìm toàn văn kho tri thức (Prisma không khai được chỉ mục biểu thức). search_text đã bỏ dấu, chữ thường.
CREATE INDEX "knowledge_chunks_search_idx" ON "knowledge_chunks" USING GIN (to_tsvector('simple', "search_text"));
