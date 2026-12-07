# Báo cáo Giai đoạn 1 — Channel SDK, Gateway, Zalo lên bus

Ngày: 07/12/2026 · Kế hoạch: `docs/plans/GD1.md` (đã duyệt) · Commit: `9304252` → `57ac6ff` trên `main` (**chưa push**)

## 1. Đã làm

| # | Việc | Ở đâu | Đụng mã ZL CRM cũ? |
|---|---|---|---|
| 1 | `channel-sdk`: `NormalizedMessage`, `SendRequest`, `ChannelAdapter`, schema zod, tên hàng đợi, `messageJobId` | `packages/channel-sdk` | Không |
| 2 | Prisma cộng thêm: `channel_accounts`, `contact_identities`, `agent_runs`, `channel_relay_cursors`; cột rỗng được trên `conversations`/`messages`; 2 index tạo `CONCURRENTLY` | `apps/crm/backend/prisma` (3 migration + `rollback/…_down.sql`) | Chỉ cộng thêm |
| 3 | Đồng bộ nền: mỗi nick Zalo → 1 `ChannelAccount` (mức tự động 0 = AI không được gửi), gắn hội thoại, tạo `ContactIdentity` | `modules/channels/channel-sync.ts` | Không |
| 4 | Relay "đọc sổ tin nhắn": con trỏ `(created_at, id)`, chờ 2 giây, quét bù 15 phút, khoá advisory, chống trùng bằng jobId | `modules/channels/zalo-relay.ts` | Không |
| 5 | Đường gửi nội bộ `POST /api/internal/channels/zalo/send`: token, chỉ 127.0.0.1, rate limiter Zalo có sẵn, chống gửi trùng, AI bị chặn khi mức tự động = 0 | `modules/channels/internal-send-routes.ts` | Không |
| 6 | Bật module khi khởi động (3 chỗ nhỏ, có dòng "Đã sửa bởi TAKI Academy") | `app.ts` | **Có — nhỏ** |
| 7 | Channel Gateway 127.0.0.1:3210: worker ghi sổ đối soát, `/health`, `/send`, `/ledger/:day` | `apps/gateway` | Không |
| 8 | Adapter Zalo cá nhân (gửi qua route ở bước 5, phân loại lỗi thử lại / không thử lại / không rõ) | `packages/adapters/zalo-personal` | Không |
| 9 | Đối soát "không mất tin" theo ngày giờ VN | `modules/channels/reconcile-cli.ts` | Không |
| 10 | `dev-all.mjs` bật thêm Gateway; CI thêm job `workspace`; `THIRD-PARTY-LICENSES.md` | gốc `opc` | Không |

**Đường lùi:** không đặt `CHANNEL_BUS_REDIS_URL` → module kênh tắt hẳn, ZL CRM chạy y như trước GĐ 1.

## 2. Kiểm thử

| Phần | Kết quả |
|---|---|
| ZL CRM backend — `tsc` + test | ✅ 39 file, **458/458** (418 cũ + 40 mới) |
| Workspace gốc — typecheck + test (channel-sdk, adapter, gateway, **test hợp đồng** CRM ↔ SDK) | ✅ 4 file, 30/30 |
| GitNexus `detect_changes` trước mỗi commit | Không chạm symbol đã có trong chỉ mục (mã mới) |

### Diễn tập trên bản sao dữ liệu thật (`opc_gd1_test`, đã xoá sau khi thử)

| Bước | Kết quả |
|---|---|
| Khôi phục bản sao lưu | 2 nick, 4.357 liên hệ, 483 hội thoại, 15.154 tin. Lệch so với schema trước GĐ 1: **0** |
| Áp 3 migration | 138 ms, 23 lệnh đều cộng thêm. Sau đó DB khớp schema mới (diff rỗng) |
| Đồng bộ nền | 2 `ChannelAccount`, 483 hội thoại gắn kênh, 4.019 định danh (= đúng số liên hệ đủ điều kiện), 199 ms. Chạy lần 2: 0 thay đổi |
| Relay toàn bộ lịch sử | 15.154 tin / 31 nhịp / 730 ms. Gateway nhận **15.154**, lỗi 0 |
| Đối soát | 18 ngày, DB 15.154 = Gateway 15.154, **thiếu 0, thừa 0** |
| Phát lại (lùi con trỏ về đầu) | Gateway vẫn 15.154 → chống trùng đúng |
| **Tắt Redis** giữa chừng | Relay báo lỗi kết nối, con trỏ **đứng yên**. Bật lại → phát bù đủ 3 tin; sổ Gateway còn nguyên sau khi Redis khởi động lại (AOF). Đối soát: thiếu 0 |
| **Gỡ** (`down.sql`) | 48 ms. DB về **đúng** schema trước GĐ 1 (diff rỗng), số dòng dữ liệu cũ không đổi |
| Áp lại sau khi gỡ | OK, diff rỗng |

Lỗi chỉ lộ trên dữ liệu thật và đã sửa: cột `conversations."threadType"` không có `@map` (tên khác quy ước).

## 3. Phát hiện quan trọng khi triển khai

1. **`prisma db push` (không `--accept-data-loss`) từ chối** schema GĐ 1 vì 2 ràng buộc unique mới, dù cột còn rỗng. Bản Docker dùng `--accept-data-loss` nên sẽ qua, nhưng **không nên dựa vào cờ đó**.
   → **Luôn áp 3 file SQL migration trước**, rồi mới chạy mã mới / `db push`:
   ```bash
   cd apps/crm/backend
   for f in prisma/migrations/20261207*_gd1_*/migration.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"; done
   ```
   (Đều viết `IF NOT EXISTS` → chạy lại vô hại. Index tạo `CONCURRENTLY` → không khoá bảng `messages`.)
2. DB đặt múi giờ `Asia/Ho_Chi_Minh`: giá trị mặc định `CURRENT_TIMESTAMP` của cột `timestamp(3)` ra **giờ VN**, còn Prisma ghi **UTC**. Mã ZL CRM luôn ghi qua Prisma (đã kiểm trên dữ liệu thật: `created_at` ≈ `sent_at`, lệch trung vị 0,2 giây) nên relay đúng. **Không chèn tin bằng SQL tay** mà để mặc định `created_at`.

## 4. Cách bật khi chuyển hệ thống thật sang `opc`

1. Áp 3 file migration (mục 3.1). Sao lưu DB trước.
2. `apps/crm/backend/.env` thêm:
   ```
   CHANNEL_BUS_REDIS_URL=redis://127.0.0.1:6380
   OPC_INTERNAL_TOKEN=<openssl rand -hex 32, TRÙNG với Gateway>
   CHANNEL_RELAY_START=now      # now = chỉ tin mới từ lúc bật; all = phát cả lịch sử
   ```
3. `apps/gateway/.env` chép từ `.env.example`, điền cùng `OPC_INTERNAL_TOKEN`. `AGENT_INBOUND_ENABLED=0` (GĐ 3 mới bật).
4. `node scripts/dev-all.mjs` (Redis 6380 + Gateway + Agentic AI/ZL CRM).
5. **Caddy/tunnel: chặn `/api/internal/*`** từ ngoài (route đã tự từ chối địa chỉ không phải 127.0.0.1 và mọi yêu cầu có header proxy, đây là lớp chặn thứ hai).
6. Đối soát hằng ngày:
   ```bash
   cd apps/crm/backend && npx tsx src/modules/channels/reconcile-cli.ts --days 7
   ```
   Thoát mã 0 = không thiếu tin; mã 1 = có tin thiếu (in ra id).

## 5. Cổng sang GĐ 2

- [x] Zalo chạy như cũ: không sửa đường nhận tin; module tắt được bằng 1 biến.
- [x] Test hồi quy xanh (458 + 30).
- [x] Không mất tin trên bản sao dữ liệu thật (gồm tình huống Redis sập).
- [ ] **7 ngày chạy song song trên hệ thống thật, đối soát thiếu 0** — chờ anh quyết 2 việc:
  1. Khôi phục dữ liệu thật vào DB đang dùng (anh đã hẹn để sau).
  2. Chuyển bản thật từ `~/TAKI-Agentic-AI` sang chạy từ `opc` (mục 4).

## 6. Việc còn tồn từ GĐ 0 (anh làm)

- Tạo admin Chatwoot tại http://localhost:3100.
- Đổi (rotate) API key `zcrm_…` và JWT từng lộ trong lịch sử git ZL-CRM.
- Sửa hoặc gỡ skill rỗng `taki-cafe-lai-xe-dao-ly-video` (4 test Agentic AI đỏ, có sẵn từ trước).

## 7. Để sang GĐ sau

Tin sửa/thu hồi lên bus (GĐ 2); `Handoff`, `handledBy`, kho tri thức pgvector, gộp `AutoReplyDraft` vào `AgentRun`, bật `agent-inbound` (GĐ 3); nâng `zca-js` (khi có nick phụ để thử).
