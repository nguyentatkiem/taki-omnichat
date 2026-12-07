# Nguồn gốc mã ZL CRM trong monorepo `opc`

- Repo gốc: https://github.com/nguyentatkiem/ZL-CRM — đưa vào `apps/crm` bằng `git subtree --squash` từ nhánh `merge/taki-patches` (commit `bf8ab0f`, 07/12/2026).
- Nhánh đó = `feat/claude-cli-docker` của ZL-CRM **hợp nhất** với các bản vá từng nằm riêng ở `TAKI-Agentic-AI/services/zl-crm` (huỷ phiên QR treo trong `zalo-pool.ts`, `zalo-socket.ts`, `public-friend-routes.ts`, `public-api-routes.ts` trả thêm `zaloAccountId`/`zaloAccount` + lọc `since`/`threadType`, `zalo-operations.ts`).
- Giấy phép: Apache License 2.0 — giữ nguyên `LICENSE`, `NOTICE`, `NGUON-GOC.md`, `THIRD-PARTY-LICENSES.md`. Câu hỏi AGPL: xem `docs/GIAY-PHEP-ZL-CRM.md`.
- `apps/agent/services/zl-crm` là **liên kết** tới thư mục này (để script của Agentic AI chạy như cũ) — chỉ còn **một** bản mã ZL CRM.
- Kéo bản mới từ repo gốc: `git subtree pull --prefix=apps/crm --squash ~/ZL-CRM <nhánh>`.
