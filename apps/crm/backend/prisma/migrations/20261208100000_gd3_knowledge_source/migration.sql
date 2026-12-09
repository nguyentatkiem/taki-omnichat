-- TAKI OmniChat GĐ3 bước 8 (08/12/2026): kho tri thức giữ bản gốc có cấu trúc (dòng bảng giá / câu hỏi thường gặp)
-- để sửa lại trên trang Kho tri thức. Chỉ cộng thêm một cột rỗng được. Gỡ: prisma/rollback/20261208_gd3_knowledge_source_down.sql
ALTER TABLE "knowledge_docs" ADD COLUMN "source" JSONB;
