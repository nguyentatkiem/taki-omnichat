# Báo cáo Giai đoạn 0 — Nền móng

Ngày: 07/12/2026 · Kế hoạch: `docs/plans/GD0.md`

## 1. Đã làm

| # | Việc | Kết quả |
|---|---|---|
| 1 | Giữ an toàn việc đang dở | `~/ZL-CRM` nhánh `wip/truoc-gd0-20261207` (`4bd5f7e`); `~/TAKI-Agentic-AI` nhánh `wip/truoc-gd0-20261207` (`eaa102f`). Không đụng `main`, **không push**. |
| 2 | Sao lưu dữ liệu ZL CRM | `~/Backups/taki-omnichat/` (thư mục 700, file 600): DB đang chạy 5434, DB Docker cũ (dữ liệu thật), bản `.sql.gz` 22/11. |
| 3 | Công cụ | Node 24.23 (`brew node@24`), pnpm 12.8.1 (corepack), Docker Desktop đang chạy. |
| 4 | Hợp nhất hai bản ZL CRM | Nhánh `merge/taki-patches` (`bf8ab0f`) trong `~/ZL-CRM`. Backend: `tsc` ✅, **418/418 test** ✅. Frontend: `vue-tsc + vite build` ✅. |
| 5 | Monorepo `opc` | `~/Projects/opc` (git, nhánh `main`): `apps/crm`, `apps/agent` bằng `git subtree --squash`; `apps/agent/services/zl-crm` → liên kết tới `apps/crm` (chỉ còn **một** bản mã). Quét cây mã: không còn API key / JWT lộ. |
| 6 | Chatwoot ẩn | v4.20.3 chạy ở `127.0.0.1:3100`, `/api` báo `queue_services: ok`, `data_services: ok`. Tắt đăng ký. Postgres/Redis của Chatwoot không mở cổng ra máy. |
| 6b | Redis cho Gateway | `127.0.0.1:6380` (`infra/gateway`), `noeviction` + `appendonly` cho BullMQ. |
| 6c | Một lệnh chạy tất cả | `node scripts/dev-all.mjs [start\|stop\|status]`. Tự bỏ qua phần Agentic AI/ZL CRM nếu cổng đang có hệ thống khác hoặc thiếu `.env`. |
| 7 | CI | `.github/workflows/ci.yml` (crm: build + test + build web; agent: `pnpm verify`; infra: kiểm tra compose). Đã chạy tương đương trên máy, **chưa push**. |

## 2. Kết quả CI trên máy

| Phần | Kết quả |
|---|---|
| ZL CRM backend — build + test | ✅ 35 file, 418 test |
| ZL CRM frontend — build | ✅ (cảnh báo chunk > 500 kB, không chặn) |
| Agentic AI — typecheck | ✅ |
| Agentic AI — test | ⚠️ **1713 đạt, 4 lỗi** — đều ở `packages/skills/src/skills.test.ts`: skill `taki-cafe-lai-xe-dao-ly-video` đã khai báo trong `packages/skills/src/index.ts` (thay đổi đang dở trước GĐ 0) nhưng **thư mục skill rỗng** ở cả `assets/claude/skills/` lẫn `~/.claude/skills/`. Lỗi có sẵn, không do GĐ 0. |
| Agentic AI — build web | ✅ |

## 3. Cổng sang GĐ 1

- [x] Một nguồn mã ZL CRM (`apps/crm`).
- [x] Chatwoot + Redis Gateway bật bằng một lệnh.
- [ ] **Anh tạo tài khoản admin Chatwoot**: mở `http://localhost:3100` → trang cài đặt lần đầu → tự đặt email + mật khẩu.
- [ ] Agentic AI + ZL CRM chạy từ `opc` (cần chép `.env` và chuyển hệ thống thật — xem mục 4).
- [ ] Zalo gửi/nhận bình thường (anh xác nhận trên 1 nick).
- [ ] CI xanh hoàn toàn (cần xử lý skill rỗng ở mục 2).
- [ ] Hồ sơ nền tảng mức "Gấp" (`docs/HO-SO-NEN-TANG.md`), thư hỏi giấy phép (`docs/GIAY-PHEP-ZL-CRM.md`).

## 4. Việc cần anh quyết / làm (quan trọng)

1. **Dữ liệu ZL CRM thật không nằm ở DB đang dùng.** DB 5434 (`~/.taki-zlcrm/pgdata`) mà bản chạy ở `zalo.takiuni.com` đang dùng **trống**. Dữ liệu thật (2 nick Zalo, 4.357 liên hệ, 483 hội thoại, 15.154 tin nhắn, tin cuối 22/11/2026) nằm ở Postgres Docker cũ `zalo-crm-db` (cổng 5433) và đã sao lưu. Cần anh chốt: khôi phục vào DB 5434 hay chuyển hẳn sang DB khác. **Tôi chưa khôi phục gì.**
2. **Xoay vòng (đổi) khoá bị lộ trong lịch sử git `~/ZL-CRM`:** một API key dạng `zcrm_…` và một JWT nằm trong tài liệu/script cũ (đã gỡ khỏi bản hiện tại nhưng vẫn trong lịch sử). Nếu repo `ZL-CRM` từng/đang công khai trên GitHub → đổi ngay.
3. **Container Docker cũ:** `zalo-crm-app` đã được tôi dừng ngay khi Docker bật (nó tự khởi động lại và thử đăng nhập Zalo — thất bại, không gửi gì). `zalo-crm-db`, `zalo-crm-redis`, `zalo-crm-minio`, `zalo-crm-backup` vẫn chạy. Muốn tắt hẳn: `docker update --restart=no zalo-crm-app`.
4. **Chuyển hệ thống thật sang `opc`:** hiện bản thật vẫn chạy từ `~/TAKI-Agentic-AI` (đang tắt — 3000/5174/8787 đều đóng, log ZL CRM dừng 07:08 sáng 07/12). `run-taki.sh` cần `node@24` (nay đã cài) → có thể đây là lý do dịch vụ ngừng. Chuyển sang `opc` = chép `.env`, cài `node_modules`, đổi đường dẫn launchd `vn.taki.agentic` — đụng phiên Zalo nên chờ anh duyệt.
5. `node@24` cài dạng keg-only (chưa link toàn máy). Các script dùng `PATH=/opt/homebrew/opt/node@24/bin:$PATH`.
