-- Gỡ migration 20261207100000_gd2_channels (TAKI OmniChat GĐ2).
-- Đặt lại NOT NULL chỉ được khi KHÔNG còn hội thoại kênh ngoài Zalo. Khối dưới dừng lại (không xoá gì)
-- nếu còn — người vận hành phải tự quyết xử lý các hội thoại đó (xuất ra / xoá) trước.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "conversations" WHERE "zalo_account_id" IS NULL) THEN
    RAISE EXCEPTION 'Còn hội thoại không thuộc Zalo — không gỡ được NOT NULL. Xử lý chúng trước.';
  END IF;
END $$;

ALTER TABLE "conversations" DROP CONSTRAINT IF EXISTS "conversations_zalo_or_channel_check";
ALTER TABLE "conversations" ALTER COLUMN "zalo_account_id" SET NOT NULL;
DROP TABLE IF EXISTS "contact_merge_suggestions";
DROP TABLE IF EXISTS "channel_account_access";
ALTER TABLE "messages" DROP COLUMN IF EXISTS "send_status", DROP COLUMN IF EXISTS "send_error";
