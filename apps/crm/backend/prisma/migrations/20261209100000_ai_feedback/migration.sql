-- Lô 6: vòng học — tín hiệu nhân viên trên câu AI soạn
CREATE TABLE "ai_feedback" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT,
    "note" TEXT,
    "edit_ratio" DOUBLE PRECISION,
    "before_text" TEXT,
    "after_text" TEXT,
    "message_id" TEXT,
    "user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_feedback_org_id_created_at_idx" ON "ai_feedback"("org_id", "created_at");
CREATE INDEX "ai_feedback_run_id_idx" ON "ai_feedback"("run_id");
ALTER TABLE "ai_feedback" ADD CONSTRAINT "ai_feedback_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
