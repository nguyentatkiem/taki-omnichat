# Giai đoạn 1 — Channel SDK, Gateway, Zalo lên bus (kế hoạch — ĐÃ DUYỆT 07/12/2026, đã làm xong, xem `GD1-BAO-CAO.md`)

Ngày lập: 07/12/2026 · Theo: `prompts/01-…` mục 5, 6.1, 9 · Tuần ước tính: 3–6

**Mục tiêu:** mọi tin Zalo (vào lẫn ra) được chuẩn hoá thành `NormalizedMessage` và phát lên hàng đợi chung, **không đổi cách Zalo đang chạy**. Có bảng dữ liệu cho đa kênh (cộng thêm, không sửa cũ). Có Gateway để các GĐ sau gắn Chatwoot, sàn TMĐT và AI vào.

**Cổng sang GĐ 2 (theo đặc tả):** Zalo chạy như cũ. Không mất tin sau 7 ngày chạy song song. Test hồi quy xanh.

---

## 1. Đọc mã — điều quan trọng tìm được

| Chỗ | Thực tế | Hệ quả cho thiết kế |
|---|---|---|
| `modules/chat/message-handler.ts` → `handleIncomingMessage` | Điểm vào **duy nhất** của mọi tin Zalo (listener trực tiếp, đồng bộ, backfill lịch sử — 5 nơi gọi). Hàm dài ~370 dòng, là đường nóng của Zalo. | **Không sửa hàm này** ở GĐ 1. Rủi ro cao, đúng thứ luật cứng số 1 bảo vệ. |
| `emitWebhook` (`modules/api/webhook-service.ts`) | Một URL/tổ chức, chặn địa chỉ nội bộ (SSRF guard), bắn rồi quên, không thử lại, thiếu `zaloAccountId`/`threadId`. | Không dùng làm đường lên bus được — dễ mất tin. |
| `automationEventBus` | EventEmitter trong bộ nhớ, chỉ phát tin **vào**, không phát tin ra. | Không đủ. |
| TAKI Agentic AI (`zalo-followup.ts`) | Đang **hỏi định kỳ** `/api/public/conversations?since=` vì webhook ZL CRM chỉ nhận HTTPS công khai. | Cách "đọc theo con trỏ" đã chạy ổn trong nhà → dùng cùng ý tưởng nhưng chắc hơn. |
| `POST /api/public/messages/send` | Gửi được, nhưng **không qua bộ giới hạn tốc độ** `zaloRateLimiter`, và **không trả id tin Zalo**. | Gateway cần một đường gửi nội bộ mới có giới hạn tốc độ + trả id (file mới, không sửa route cũ). |
| `core/zalo-messaging-impl.ts` | Lớp "capability" đã bọc `zaloPool` + rate limiter cho plugin. | Đường gửi mới dùng lại đúng lớp này. |
| Prisma | 1 file `prisma/schema/schema.prisma`, 24 migration. `Message` không có `updatedAt`, không có index trên `created_at`. | Cần thêm index `(created_at, id)` cho con trỏ đọc. |
| Redis của ZL CRM | Đang chạy **chế độ bộ nhớ** (không đặt `REDIS_URL`). | Bus dùng Redis riêng 6380 qua biến **mới** `CHANNEL_BUS_REDIS_URL` → không đổi chế độ cũ. |

## 2. Thiết kế chọn: "đọc sổ tin nhắn" (outbox trên bảng `messages`)

```
Zalo ─▶ zalo-pool ─▶ handleIncomingMessage ─▶ bảng messages        (GIỮ NGUYÊN)
                                                  │ đọc theo con trỏ (created_at, id), 1 giây/lần
                                                  ▼
                       apps/crm  modules/channels/zalo-relay.ts   (MỚI)
                                                  │ NormalizedMessage, jobId = m_<sha256(kênh,nick,id tin)> (BullMQ tự chống trùng)
                                                  ▼
                              Redis 6380 · hàng đợi `channel-inbound`
                                                  ▼
                       apps/gateway (127.0.0.1:3210)               (MỚI)
                       ├─ worker: ghi sổ đối soát + chuyển tiếp `agent.inbound` (GĐ 3 dùng)
                       └─ POST /send ─▶ ZaloPersonalAdapter ─▶ POST /api/internal/channels/zalo/send (MỚI, trong CRM)
                                                                    └─ zalo-messaging-impl + rate limiter (CÓ SẴN)
```

**Vì sao không chèn móc vào `handleIncomingMessage`:**
- Không đụng đường nóng → Zalo không thể hỏng vì GĐ 1.
- Bắt được tin từ **mọi** đường (listener, đồng bộ, tin CRM gửi đi, tự động hoá), kể cả đường viết sau này.
- Không mất tin: con trỏ lưu trong DB. Redis tắt thì relay dừng, bật lại đọc tiếp từ con trỏ.
- Đánh đổi: trễ ~1 giây (đủ cho AI soạn nháp). Tin bị sửa hoặc thu hồi chưa lên bus → GĐ 2.
- Tin cũ (backfill lịch sử, `sentAt` cũ hơn lúc lưu > 10 phút) gắn cờ `historical: true` → AI bỏ qua.

**Tắt/bật:** không đặt `CHANNEL_BUS_REDIS_URL` → module tắt hẳn, ZL CRM chạy y như hôm nay. Đây là đường lùi số 1.

## 3. Việc làm (mỗi dòng = 1 commit nhỏ, có test)

| # | Việc | File | Đụng mã cũ? |
|---|---|---|---|
| 1 | **`packages/channel-sdk`**: kiểu `ChannelType`, `NormalizedMessage`, `SendRequest`, `ChannelAdapter` (đúng mục 5.1), schema zod, tên hàng đợi, hàm tạo `idempotencyKey`. Workspace pnpm ở gốc `opc` (`packages/*`, `apps/gateway`). | mới | Không |
| 2 | **Migration Prisma cộng thêm** (mục 5.2, phần GĐ 1): bảng `channel_accounts`, `contact_identities`, `agent_runs`, `channel_relay_cursors`; cột mới **có thể rỗng** trên `conversations` (`channel_account_id`, `channel_type`) và `messages` (`external_id`, `channel_type`, `origin`, `agent_run_id`, `raw`); index `messages(created_at, id)`; unique `(conversation_id, external_id)`. Kèm file **SQL gỡ** (`down.sql`). `zaloAccountId` **vẫn bắt buộc** như cũ. | `schema.prisma` (thêm), migration mới | Chỉ cộng thêm |
| 3 | **Backfill + đồng bộ nền** (`modules/channels/channel-sync.ts`): mỗi `ZaloAccount` → 1 `ChannelAccount (zalo_personal)`; điền `channel_account_id` cho hội thoại; `ContactIdentity` từ `zaloGlobalId` (ưu tiên) / `zaloUid`. Chạy theo lô, idempotent, cả khi có nick mới. | mới | Không |
| 4 | **Zalo relay** (`modules/channels/zalo-relay.ts`): con trỏ → `NormalizedMessage` → BullMQ. `origin` lấy từ `senderType` + `sentVia`. | mới | Không |
| 5 | **Đường gửi nội bộ** `POST /api/internal/channels/zalo/send`: token nội bộ, chỉ nhận từ 127.0.0.1, dùng `zalo-messaging-impl` (có rate limiter), trả `externalMessageId`. Chống gửi trùng bằng `idempotencyKey` (Redis `SET NX`, 24h). | mới | Không |
| 6 | Đăng ký module + route khi khởi động (2–3 dòng trong file khởi động backend, có dòng chú thích "Đã sửa bởi TAKI Academy"). | `app.ts` | **Có — 1 chỗ nhỏ** |
| 7 | **`apps/gateway`** (Fastify, 127.0.0.1:3210): `/health`, `/send` (token nội bộ) → registry adapter; worker `channel-inbound` → sổ đối soát theo ngày + chuyển `agent-inbound`; dead-letter sau 5 lần lỗi. | mới | Không |
| 8 | **`packages/adapters/zalo-personal`**: `ChannelAdapter` cho Zalo cá nhân — `send()` gọi route ở bước 5; `start()` là no-op (tin vào đi qua relay); capabilities như mục 6.1. | mới | Không |
| 9 | **Đối soát 7 ngày**: `npx tsx src/modules/channels/reconcile-cli.ts --days 7` (trong `apps/crm/backend`) so số tin trong DB với số tin Gateway đã nhận, theo ngày × nick; liệt kê id bị thiếu. | mới | Không |
| 10 | `dev-all.mjs` bật thêm Gateway; CI thêm job `channel-sdk` + `gateway`; cập nhật `THIRD-PARTY-LICENSES.md` gốc. | sửa file của opc | Không |

**Để sang GĐ sau (không làm ở GĐ 1):** `Handoff`, `handledBy` (GĐ 3), `KnowledgeChunk`/pgvector (GĐ 3), tin sửa/thu hồi lên bus (GĐ 2), gộp `AutoReplyDraft` vào `AgentRun` (GĐ 3 — GĐ 1 chỉ tạo bảng), nâng `zca-js` (cần nick phụ để thử — làm khi anh có nick phụ).

## 4. Kiểm thử

- Unit (vitest): channel-sdk (schema), relay (map tin Zalo → `NormalizedMessage` với payload mẫu đã ẩn danh trong `__fixtures__`), chống trùng jobId, con trỏ chạy tiếp sau khi "tắt Redis", route gửi (rate limit, idempotency, từ chối IP ngoài), gateway (`fastify.inject`).
- **Thử migration trên bản sao dữ liệu thật** (không đụng DB đang dùng): khôi phục bản sao lưu Docker vào một DB riêng `opc_gd1_test` (thực tế dùng Postgres 16 Homebrew 127.0.0.1:5432) → chạy migration → kiểm số dòng backfill (2 nick, 4.357 liên hệ, 483 hội thoại, 15.154 tin) → chạy `down.sql` → DB về đúng như trước → xoá DB thử.
- Hồi quy: toàn bộ 418 test backend ZL CRM + build frontend phải xanh sau mỗi commit đụng `apps/crm`.
- Thử đầu cuối trên máy: tin giả ghi vào DB thử → thấy trên bus → Gateway ghi sổ. **Không gửi tin thật** cho khách. Thử gửi thật chỉ trên nick phụ + khi anh cho phép.

## 5. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Migration khoá bảng `messages` lâu trên dữ liệu lớn | Cột mới đều rỗng (không ghi lại bảng); index tạo bằng `CREATE INDEX CONCURRENTLY` (migration tách riêng, không trong transaction) |
| Relay đọc DB thường xuyên | Truy vấn theo index `(created_at, id)`, giới hạn 500 tin/lần, chỉ 1 tiến trình giữ khoá (advisory lock) |
| Gửi trùng tin khi thử lại | `idempotencyKey` bắt buộc + `SET NX` |
| Hai bản ZL CRM cùng chạy relay | Advisory lock Postgres — chỉ một bản phát lên bus |
| Cổng 7 ngày không đo được | Hệ thống thật đang tắt và DB thật đang trống (đã ghi ở báo cáo GĐ 0) → xem mục 6 |

## 6. Điều kiện để qua cổng (anh làm / quyết)

Code và test GĐ 1 làm được ngay. Nhưng **cổng "7 ngày chạy song song không mất tin" cần ZL CRM chạy thật với nick Zalo đang kết nối**, mà hiện:
- hệ thống thật đang tắt, DB đang dùng trống (dữ liệu thật ở Docker cũ — anh đã hẹn quyết sau);
- bản thật vẫn chạy từ `~/TAKI-Agentic-AI`, chưa từ `opc`.

→ Cuối GĐ 1 tôi sẽ hỏi anh chốt hai việc đó rồi mới bắt đầu đếm 7 ngày.

## 7. Quyết định — anh đã chốt 07/12/2026

✅ 1. Đọc sổ tin nhắn · ✅ 2. Cài GitNexus (1.6.12, chỉ mục ở gốc `opc/.gitnexus`) · ✅ 3. Cho phép DB thử `opc_gd1_test` (đã xoá sau khi thử)

Nội dung câu hỏi ban đầu:

1. **Thiết kế "đọc sổ tin nhắn"** (mục 2) thay vì chèn móc vào hàm nhận tin Zalo.
2. **GitNexus**: `apps/crm/CLAUDE.md` bắt buộc phân tích ảnh hưởng bằng GitNexus trước khi sửa hàm, nhưng **máy chưa cài GitNexus** (không có lệnh, không có chỉ mục). Lựa chọn: cài qua `npx gitnexus analyze` (tải gói npm), hoặc thay bằng phân tích thủ công (tìm mọi nơi gọi + chạy đủ test) — GĐ 1 chỉ sửa đúng 1 chỗ nhỏ ở bước 6.
3. **DB thử từ bản sao lưu**: cho phép khôi phục bản sao lưu dữ liệu thật vào DB riêng `opc_gd1_test` (trên máy, xoá sau khi thử) để thử migration với dữ liệu thật. DB đang dùng không bị đụng.
