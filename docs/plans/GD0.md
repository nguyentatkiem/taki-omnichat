# Giai đoạn 0 — Nền móng (đã duyệt 07/12/2026 · kết quả: `GD0-BAO-CAO.md`)

Ngày lập: 07/12/2026 · Theo: `prompts/01-MASTER-PROMPT-DAC-TA-GHEP-PHAN-MEM.md` mục 9–11.

**Mục tiêu GĐ 0:** chạy được toàn bộ hệ thống (ZL CRM + TAKI Agentic AI + Chatwoot ẩn) trên máy bằng **một lệnh**, có CI, có quyết định kiến trúc bằng văn bản, và anh có danh sách hồ sơ nền tảng cần nộp. **Chưa đụng tới logic Zalo và chưa đổi schema.**

---

## 1. Kết quả khảo sát (07/12/2026)

| Hạng mục | Thực tế | Ảnh hưởng |
|---|---|---|
| **Bản ZL CRM đang chạy thật** | `~/TAKI-Agentic-AI/services/zl-crm` (vite 5174 → Caddy 8099 → `zalo.takiuni.com`), DB riêng `~/.taki-zlcrm/pgdata` | Không phải `~/ZL-CRM` |
| **Hai bản ZL CRM đã lệch hai chiều** | `services/zl-crm` có bản vá chưa nằm trong `~/ZL-CRM`: huỷ phiên QR treo trong `zalo-pool.ts` (+49 dòng), `zalo-socket.ts`, `public-friend-routes.ts` (mới), `public-api-routes.ts`, `zalo-operations.ts`, `claude-cli.ts`. Ngược lại `~/ZL-CRM` có commit mới hơn `3dd46c0` trên nhánh `feat/claude-cli-docker` | Phải hợp nhất về **một nguồn chuẩn** trước khi làm gì khác (ADR 0002) |
| Git `~/ZL-CRM` | Nhánh `feat/claude-cli-docker`, **2 file sửa chưa commit** (`group-service.ts`, `GroupAutoReplySettingsView.vue`) | Không được làm mất |
| Git `~/TAKI-Agentic-AI` | Nhánh `main`, **34 file sửa chưa commit** + 1 stash | Không được làm mất |
| Trạng thái chạy | ZL CRM (3000/5174), Agentic AI (8787/5173), Postgres 5433 **đều đang tắt**; log Postgres ZL CRM dừng từ 26/11/2026 | `zalo.takiuni.com` nhiều khả năng đang không vào được |
| Node | Máy có **Node 22.23**, **pnpm 9.15**; TAKI yêu cầu **Node 24**, **pnpm 12.8.1** | Cần cài Node 24 |
| Docker | Đã cài 29.6, **daemon đang tắt** | Cần bật Docker Desktop để chạy Chatwoot |
| Redis | Chưa cài trên máy (ZL CRM đang chạy chế độ in-memory) | Gateway cần Redis thật → chạy bằng Docker |
| Postgres Homebrew | Đang chạy ở 5432 | Chatwoot không được chiếm 5432 |
| Phần cứng | RAM 48 GB, ổ trống 160 GB | Đủ cho cả stack + Chatwoot |
| Chatwoot | Bản mới nhất **v4.20.3** (02/12/2026) | Ghim đúng bản này |

## 2. Bảng cổng (port) đề xuất

| Dịch vụ | Cổng | Trạng thái |
|---|---|---|
| ZL CRM backend / frontend | 3000 / 5174 | có sẵn |
| ZL CRM Postgres riêng (`~/.taki-zlcrm`) | 5434 | có sẵn |
| Postgres Docker cũ `zalo-crm-db` (dữ liệu thật) | 5433 | có sẵn |
| TAKI Agentic AI API / web / public | 8787 / 5173 / 8788 | có sẵn |
| Caddy (opc-auth) | 8099 | có sẵn |
| AI Video Studio | 5186 | có sẵn, không đụng |
| **Chatwoot (ẩn)** | **127.0.0.1:3100** | mới |
| **Channel Gateway** | **127.0.0.1:3210** (3200 đang là PostAI) | mới (GĐ 1) |
| **Redis cho Gateway** | **127.0.0.1:6380** | mới |

## 3. Đã làm trong bước lập kế hoạch (không ảnh hưởng hệ thống đang có)

- `docs/adr/0001-kien-truc-gop-a-b.md` — chốt kiến trúc gộp A+B.
- `docs/adr/0002-nguon-chuan-zl-crm-va-cau-truc-repo.md` — vấn đề hai bản ZL CRM + phương án repo.
- `docs/HO-SO-NEN-TANG.md` — danh sách hồ sơ anh cần nộp, xếp theo độ gấp.
- `docs/GIAY-PHEP-ZL-CRM.md` — câu hỏi giấy phép + thư nháp gửi tác giả gốc.
- `infra/chatwoot/docker-compose.yml` + `.env.example` — Chatwoot ẩn, ghim v4.20.3, cổng không đụng hệ thống cũ. **Chưa chạy.**
- `scripts/doctor.mjs` — kiểm tra máy đủ điều kiện chạy (`node scripts/doctor.mjs`).

## 4. Việc làm sau khi anh duyệt (theo thứ tự)

1. **Giữ an toàn việc đang dở**: anh tự commit 2 repo, hoặc cho phép tôi commit toàn bộ thay đổi đang dở vào nhánh riêng `wip/truoc-gd0-20261207` ở mỗi repo (không đụng `main`, không push).
2. **Hợp nhất ZL CRM về một nguồn** (ADR 0002): tạo nhánh `merge/taki-patches` trong `~/ZL-CRM`, đưa 8 file lệch từ `services/zl-crm` vào thành commit có ghi rõ nguồn, chạy `npm run build` + `npm test` backend, build frontend.
3. **Cài Node 24 + pnpm 12.8.1** (`brew install node@24`, `corepack enable`), kiểm tra `pnpm verify` của TAKI vẫn xanh.
4. **Khởi tạo monorepo `~/Projects/opc`** theo phương án anh chọn ở ADR 0002 (mặc định: git subtree, giữ lịch sử).
5. **Bật Docker, chạy Chatwoot ẩn** ở 3100: tạo `.env` với khoá ngẫu nhiên, `db:chatwoot_prepare`, tạo 1 tài khoản admin kỹ thuật, tắt đăng ký.
6. **Một lệnh chạy tất cả**: `scripts/dev-all.mjs` bật Postgres ZL CRM, ZL CRM, Agentic AI, Redis, Chatwoot; `scripts/dev-all.mjs stop` để tắt.
7. **CI GitHub Actions**: typecheck + test cho ZL CRM backend, build frontend, `pnpm verify` cho Agentic AI. Chạy trên máy trước (không push).
8. Cập nhật ADR, viết báo cáo GĐ 0.

## 5. Cổng để sang GĐ 1

- [ ] `node scripts/dev-all.mjs` bật đủ stack; đăng nhập được ZL CRM, Agentic AI, Chatwoot admin.
- [ ] Zalo trên ZL CRM gửi/nhận như trước (anh xác nhận trên 1 nick).
- [ ] Chỉ còn **một** nguồn mã ZL CRM; `services/zl-crm` lấy từ nguồn đó.
- [ ] CI xanh trên máy.
- [ ] Anh đã nộp (hoặc lên lịch nộp) các hồ sơ mức "Gấp" trong `docs/HO-SO-NEN-TANG.md`.
- [ ] Câu hỏi giấy phép đã gửi đi (nếu định bán sản phẩm).

## 6. Quyết định cần anh chốt

1. Bước 1: anh tự commit, hay cho phép tôi commit vào nhánh `wip/…`?
2. Cấu trúc repo (ADR 0002): **monorepo `opc` bằng git subtree** (khuyến nghị) hay giữ hai repo riêng?
3. Cho phép cài Node 24 qua Homebrew và bật Docker Desktop?
