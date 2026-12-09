-- TAKI OmniChat GĐ2 — đa kênh (07/12/2026). Xem opc/docs/plans/GD2.md (quyết định 2).
-- ⚠️ CHỈ ÁP LÊN HỆ THỐNG THẬT SAU KHI GĐ1 QUA CỔNG 7 NGÀY. Sao lưu DB trước khi áp.
-- Thay đổi duy nhất trên cột cũ: conversations.zalo_account_id cho phép rỗng (hội thoại kênh ngoài Zalo).
-- Còn lại chỉ cộng thêm. Gỡ: prisma/rollback/20261207_gd2_channels_down.sql
-- AlterTable
ALTER TABLE "conversations" ALTER COLUMN "zalo_account_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "send_error" TEXT,
ADD COLUMN     "send_status" TEXT;

-- CreateTable
CREATE TABLE "channel_account_access" (
    "id" TEXT NOT NULL,
    "channel_account_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "permission" TEXT NOT NULL DEFAULT 'read',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_account_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_merge_suggestions" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "contact_id" TEXT NOT NULL,
    "candidate_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_merge_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "channel_account_access_user_id_idx" ON "channel_account_access"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "channel_account_access_channel_account_id_user_id_key" ON "channel_account_access"("channel_account_id", "user_id");

-- CreateIndex
CREATE INDEX "contact_merge_suggestions_org_id_status_idx" ON "contact_merge_suggestions"("org_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "contact_merge_suggestions_contact_id_candidate_id_key" ON "contact_merge_suggestions"("contact_id", "candidate_id");

-- AddForeignKey
ALTER TABLE "channel_account_access" ADD CONSTRAINT "channel_account_access_channel_account_id_fkey" FOREIGN KEY ("channel_account_id") REFERENCES "channel_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_account_access" ADD CONSTRAINT "channel_account_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_merge_suggestions" ADD CONSTRAINT "contact_merge_suggestions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_merge_suggestions" ADD CONSTRAINT "contact_merge_suggestions_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_merge_suggestions" ADD CONSTRAINT "contact_merge_suggestions_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Ràng buộc an toàn (Prisma không quản lý CHECK — giữ nguyên khi db push):
-- hội thoại phải thuộc nick Zalo HOẶC tài khoản kênh.
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_zalo_or_channel_check"
  CHECK ("zalo_account_id" IS NOT NULL OR "channel_account_id" IS NOT NULL);
