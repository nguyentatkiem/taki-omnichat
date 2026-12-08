# Giấy phép bên thứ ba — TAKI OmniChat (monorepo `opc`)

Cập nhật: 08/12/2026 (GĐ 3 bước 9). Quy tắc: **không dùng mã AGPL**, **không dùng thư mục `enterprise/` của Chatwoot**.
Mỗi thư viện mới đưa vào phải thêm dòng ở đây trong cùng commit.

## Mã nguồn đưa vào repo

| Thành phần | Vị trí | Nguồn | Giấy phép | Ghi chú |
|---|---|---|---|---|
| ZL CRM | `apps/crm` | github.com/dmman16pn/ZaloCRM (nhánh TAKI, git subtree squash) | Apache-2.0 (`apps/crm/LICENSE`) | File sửa có dòng `// Đã sửa bởi TAKI Academy — <ngày> — <lý do>` |
| TAKI Agentic AI | `apps/agent` | Nội bộ TAKI Academy | Độc quyền | — |

## Dịch vụ chạy kèm (ảnh Docker, không sửa mã)

| Thành phần | Ảnh | Giấy phép | Ghi chú |
|---|---|---|---|
| Chatwoot (ẩn) | `chatwoot/chatwoot:v4.20.3` | MIT (phần lõi) | Không bật/không dùng tính năng `enterprise/` (giấy phép riêng) |
| Postgres + pgvector | `pgvector/pgvector:pg16` | PostgreSQL License | Chỉ cho Chatwoot |
| Redis | `redis:7-alpine` | BSD-3-Clause | Bus Gateway (6380) + Chatwoot |

## Thư viện workspace gốc (`packages/*`, `apps/gateway`) — GĐ 1

| Gói | Phiên bản | Giấy phép | Dùng ở |
|---|---|---|---|
| bullmq | 5.81 | MIT | Gateway (hàng đợi `channel-inbound`) |
| ioredis | 5.11 | MIT | Gateway, sổ đối soát |
| fastify | 5.12 | MIT | Gateway HTTP |
| zod | 4.6 | MIT | channel-sdk (hợp đồng tin chuẩn hoá) |
| tsx | 4.23 | MIT | chạy TypeScript (dev) |
| typescript | 5.9 | Apache-2.0 | dev |
| vitest | 5.1 | MIT | test (dev) |

## GĐ 2 — không thêm thư viện bên thứ ba

- Gói mới duy nhất: `@opc/adapter-chatwoot` (nội bộ, `packages/adapters/chatwoot`) — chỉ phụ thuộc `@opc/channel-sdk`. Gọi API Chatwoot bằng `fetch` có sẵn của Node.
- Chatwoot chỉ dùng phần lõi MIT: kênh `web_widget`, `facebook_page`, `instagram`, API inbox / hội thoại / tin, webhook. **Không** dùng gì trong `enterprise/` (Captain AI, SLA, phân quyền tuỳ biến…). Ảnh Docker chính thức, không sửa mã.
- Mã nhúng chat web (`/packs/js/sdk.js`) là tệp của chính Chatwoot (MIT), tải từ Chatwoot của mình qua `chat.takiuni.com`.

## Công cụ chạy trên máy (không phân phối kèm repo)

| Công cụ | Giấy phép | Dùng cho |
|---|---|---|
| Caddy 2 | Apache-2.0 | Proxy :8099 trước các trang *.takiuni.com; luật công khai `infra/chatwoot/chat.takiuni.com.caddy` |
| cloudflared | Apache-2.0 | Tunnel `opc` ra internet |

## Thư viện chính ZL CRM liên quan GĐ 1 (đã có sẵn trong `apps/crm/backend`)

| Gói | Phiên bản | Giấy phép |
|---|---|---|
| zca-js | 2.1 | MIT |
| @prisma/client | 7.5 | Apache-2.0 |
| bullmq | 5.76 | MIT |
| ioredis | 5.10 | MIT |
| fastify | 5.8 | MIT |

Danh sách đầy đủ theo cây phụ thuộc: `pnpm licenses list` (gốc), `npx license-checker --summary` (trong `apps/crm/backend`).

## GĐ 3 bước 8 — kho tri thức (08/12/2026, `apps/crm/backend`)

Đọc chữ từ tệp tải lên. Cả hai gói đều đã phát hành hơn một tháng (theo `minimumReleaseAge`).

| Gói | Phiên bản | Giấy phép | Dùng cho |
|---|---|---|---|
| mammoth | 1.13.0 | BSD-2-Clause | Lấy chữ từ .docx |
| pdfjs-dist | 6.4.299 | Apache-2.0 | Lấy lớp chữ từ .pdf (bản `legacy`, chạy Node, không cần trình duyệt) |

Phụ thuộc kéo theo (đều cho phép dùng thương mại):
- MIT: `@xmldom/xmldom`, `bluebird`, `underscore`, `base64-js`, `argparse`, `xmlbuilder`, `path-is-absolute`, `@napi-rs/canvas` (tuỳ chọn, chỉ dùng khi vẽ trang — ở đây không dùng).
- BSD: `lop`, `dingbat-to-unicode`, `option`, `duck`.
- `jszip`: hai giấy phép, MIT hoặc GPL-3.0. TAKI dùng theo **MIT**. Test cũng dùng gói này để dựng tệp .docx mẫu.

## GĐ 3 bước 9 — công cụ cho AI (08/12/2026) — không thêm thư viện

- Tra đơn Pancake POS gọi bằng `fetch` có sẵn của Node (`apps/agent/packages/omnichat/src/pancake.ts`), không thêm gói.
