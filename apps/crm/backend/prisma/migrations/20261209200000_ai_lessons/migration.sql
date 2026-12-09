-- Lô 7: sổ bài học của AI (chỉ bài đã duyệt mới vào não)
CREATE TABLE "ai_lessons" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "source" TEXT NOT NULL,
    "intent" TEXT,
    "text" TEXT NOT NULL,
    "question" TEXT,
    "bad_answer" TEXT,
    "origin_text" TEXT,
    "feedback_id" TEXT,
    "created_by_id" TEXT,
    "reviewed_by_id" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ai_lessons_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_lessons_feedback_id_key" ON "ai_lessons"("feedback_id");
CREATE INDEX "ai_lessons_org_id_status_idx" ON "ai_lessons"("org_id", "status");
