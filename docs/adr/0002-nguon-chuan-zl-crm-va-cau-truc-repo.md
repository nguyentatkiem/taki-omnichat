# ADR 0002 — Một nguồn chuẩn cho ZL CRM và cấu trúc repo

- Trạng thái: **Đã chấp nhận (07/12/2026)** — monorepo `opc` bằng git subtree; thực hiện với `--squash` (xem mục Cập nhật cuối file)

## Vấn đề
Có hai bản ZL CRM lệch nhau hai chiều (khảo sát 07/12/2026):

| | `~/ZL-CRM` (git, remote `nguyentatkiem/ZL-CRM`) | `~/TAKI-Agentic-AI/services/zl-crm` (bản đang chạy thật) |
|---|---|---|
| Gốc | nhánh `feat/claude-cli-docker`, HEAD `3dd46c0` (24/10/2026) | chép từ commit `398a170` + bản vá ghi trong `UPSTREAM.md` |
| Chỉ có ở bản này | commit `3dd46c0` (sửa nhận diện câu hỏi danh tính); 2 file sửa chưa commit | huỷ phiên QR treo (`zalo-pool.ts` +49 dòng), `zalo-socket.ts`, `public-friend-routes.ts` (mới), mở rộng `public-api-routes.ts`, `zalo-operations.ts`, `claude-cli.ts`, `.env.taki.example` |
| Dữ liệu | — | Postgres `~/.taki-zlcrm/pgdata`, file `services/zl-crm/data/files` |

Sửa ở một bản sẽ không sang bản kia → lỗi đã sửa có thể quay lại.

## Đề xuất
1. **`~/ZL-CRM` (có lịch sử git) là nguồn chuẩn.** Đưa bản vá của `services/zl-crm` vào thành commit trên nhánh `merge/taki-patches`, kiểm thử, rồi gộp.
2. **Cấu trúc repo — khuyến nghị monorepo `~/Projects/opc`:**
   - `apps/crm` ← `~/ZL-CRM` bằng `git subtree add` (giữ toàn bộ lịch sử, vẫn kéo được bản mới từ upstream ZaloCRM).
   - `apps/agent` ← `~/TAKI-Agentic-AI` bằng `git subtree add`.
   - `apps/gateway`, `packages/channel-sdk`, `packages/adapters/*`, `infra/` mới.
   - TAKI bỏ bản chép `services/zl-crm`, trỏ sang `apps/crm`.
   - Dữ liệu (`pgdata`, `data/files`) **không** đưa vào git, giữ nguyên chỗ cũ, cấu hình đường dẫn qua `.env`.
3. **Phương án thay thế — giữ hai repo riêng:** ít xáo trộn hơn, nhưng mỗi thay đổi xuyên hệ thống (schema + adapter + UI + AI) phải làm ở 2–3 repo và đồng bộ phiên bản bằng tay.

## Điều kiện trước khi làm
- Hai repo không còn thay đổi chưa commit (commit vào nhánh `wip/…` hoặc chủ dự án tự xử lý).
- Sao lưu `~/.taki-zlcrm/pgdata` bằng `pg_dump` trước mọi bước đụng tới ZL CRM.


## Cập nhật 07/12/2026 — thực hiện

- `apps/crm` ← `~/ZL-CRM` nhánh `merge/taki-patches` (`bf8ab0f`), `apps/agent` ← `~/TAKI-Agentic-AI` nhánh `wip/truoc-gd0-20261207` (`eaa102f`), cả hai bằng `git subtree add --squash`.
- **Vì sao squash thay vì giữ toàn bộ lịch sử:** (1) lịch sử `~/ZL-CRM` có lộ một API key `zcrm_…` và một JWT trong tài liệu/script cũ — đưa nguyên lịch sử vào sẽ mang theo bí mật nếu sau này đẩy repo lên GitHub; (2) lịch sử TAKI nặng 140 MB. Lịch sử đầy đủ vẫn nằm ở hai repo gốc; `git subtree pull --squash` vẫn kéo được bản mới.
- `apps/agent/services/zl-crm` đã thay bằng **liên kết** tới `apps/crm` → chỉ còn một bản mã ZL CRM trong repo.
- Hệ thống đang chạy thật vẫn ở `~/TAKI-Agentic-AI` cho tới khi chuyển (việc riêng, cần anh duyệt — đụng phiên Zalo).
