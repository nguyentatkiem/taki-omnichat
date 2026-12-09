-- Lô 8: bản tin tổng kết trong app
CREATE TABLE "ai_digests" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "period_key" TEXT NOT NULL,
    "from_day" TEXT NOT NULL,
    "to_day" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "headline" TEXT NOT NULL,
    "sections" JSONB NOT NULL,
    "read_by" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_digests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_digests_org_id_kind_period_key_key" ON "ai_digests"("org_id", "kind", "period_key");
CREATE INDEX "ai_digests_org_id_created_at_idx" ON "ai_digests"("org_id", "created_at");
