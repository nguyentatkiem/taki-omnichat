-- TAKI OmniChat GĐ3 bước 9 (ADR 0011): việc bộ AI làm qua công cụ ghi. Chỉ cộng thêm một bảng.
-- CreateTable
CREATE TABLE "agent_actions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "contact_id" TEXT,
    "agent_run_id" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "input" JSONB NOT NULL,
    "result" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_actions_agent_run_id_tool_key" ON "agent_actions"("agent_run_id", "tool");

-- CreateIndex
CREATE INDEX "agent_actions_org_id_status_created_at_idx" ON "agent_actions"("org_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "agent_actions_conversation_id_created_at_idx" ON "agent_actions"("conversation_id", "created_at");

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_actions" ADD CONSTRAINT "agent_actions_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
