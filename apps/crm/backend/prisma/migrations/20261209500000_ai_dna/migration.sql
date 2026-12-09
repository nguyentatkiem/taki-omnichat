-- Lô 11: Xưởng DNA doanh nghiệp (phiên bản, duyệt từng mục)
CREATE TABLE "ai_dna_versions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "sections" JSONB NOT NULL DEFAULT '[]',
    "created_by" TEXT NOT NULL,
    "approved_by" TEXT,
    "activated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ai_dna_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_dna_versions_org_id_version_key" ON "ai_dna_versions"("org_id", "version");
CREATE INDEX "ai_dna_versions_org_id_status_idx" ON "ai_dna_versions"("org_id", "status");
-- Tối đa một bản nháp và một bản đang dùng mỗi tổ chức
CREATE UNIQUE INDEX "ai_dna_versions_one_draft_idx" ON "ai_dna_versions"("org_id") WHERE "status" = 'draft';
CREATE UNIQUE INDEX "ai_dna_versions_one_active_idx" ON "ai_dna_versions"("org_id") WHERE "status" = 'active';
