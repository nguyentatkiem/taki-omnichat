# ADR 0009 — Chuyển người (Handoff)

- Trạng thái: **Chấp nhận** (GĐ 3 bước 7, 08/12/2026). Theo `docs/plans/GD3.md` (bước 7), ADR 0004 (hợp đồng), ADR 0006 (worker), ADR 0007 (lớp kiểm tra), ADR 0008 (nháp / tự gửi).
- Mã ZL CRM:
  - `apps/crm/backend/src/modules/agent-bridge/agent-handoff.ts`: tạo, giao người, Nhận / Xong, đếm, quét quá hạn.
  - `handoff-routes.ts`: route cho nhân viên.
  - Route nội bộ trong `agent-bridge-routes.ts`.
  - Chuông thông báo: `notifications/notification-routes.ts`.
- Mã bộ AI: `omnichat/src/routes.ts` (khi nào chuyển, tóm tắt), `pipeline.ts` (gọi chuyển), `classify.ts` (2 trường mới), `crm-client.ts` (`handoff`).
- Hợp đồng: `HANDOFF_REASONS`, `agentHandoffInputSchema`, `AgentHandoffResult` (`@opc/channel-sdk/agent`) + test hợp đồng.

## 1. Khi nào chuyển người

Xét theo thứ tự (`routeFor`). Gặp điều kiện đầu tiên là chuyển, **không soạn**:

| # | Lý do (`reason`) | Khi nào |
|---|---|---|
| 1 | `customer_request` | Khách đòi gặp người thật / nhân viên / tư vấn viên |
| 2 | `complaint` | Ý định khiếu nại (đòi hoàn tiền, tố bị lừa…) |
| 3 | `negative_sentiment` | Tiêu cực **và** gấp |
| 4 | `high_value_order` | Giá trị đơn ≥ `agent_settings.handoff_order_vnd` (để trống = không xét). Giá trị đơn lấy số lớn hơn giữa hai nguồn: (1) bộ phân loại ước tính (`orderValueVnd`); (2) số tiền khách tự viết trong các tin cuối, nhưng chỉ tính nguồn này khi ý định là mua / chốt đơn |
| 5 | `repeated_question` | Bộ phân loại thấy khách hỏi lại điều đã hỏi (`repeatedQuestion`) **và** trong hội thoại đã có tin AI tự gửi. Người trả lời rồi mà khách hỏi lại thì không tính: người đang lo |
| 6 | `low_confidence` | Độ tự tin dưới 0,4 |

Sau khi soạn và lúc gọi model, còn ba trường hợp chuyển người:
- `guardrail`: lớp kiểm tra chặn câu trả lời. Lượt vẫn là `blocked` và giữ nháp cho người xem, vì khách vẫn đang chờ trả lời.
- `budget`: hết trần chi tiêu ngày.
- `ai_error`: model lỗi hẳn, đã thử hết cả model dự phòng.

Bộ phân loại có thêm 2 trường: `repeatedQuestion` (boolean) và `orderValueVnd` (số nguyên, 0 = không rõ). Bộ phân loại cũ thiếu 2 trường này thì coi như `false` / `0`.

**Chạy bóng:** chỉ ghi lượt `handoff` để đo, **không** tạo chuyển người thật.

## 2. Tạo chuyển người: `POST /api/internal/agent/handoff`

Body: `{ conversationId, agentRunId?, reason, summary (1–1000 ký tự), fromAgent }`.

Trả về `{ handoffId, status, toUserId, slaDueAt }`. `status` là một trong ba giá trị:
- `created`: tạo mới, mã 201.
- `duplicate`: lượt AI này đã chuyển rồi, mã 200.
- `already_open`: hội thoại đang có chuyển người chưa xong. Không tạo thêm, không báo thêm, mã 200.

Lỗi: **404** không có hội thoại. **422** lượt AI không thuộc hội thoại. **409** lượt chạy bóng. Bộ AI không thử lại các lỗi này. Lỗi 5xx thì thử lại cả lượt: lượt trùng id được nhận là duplicate, chuyển người trùng lượt cũng là duplicate.

Ghi vào DB:
1. Một transaction có **khoá advisory theo hội thoại**, nên một hội thoại chỉ có một chuyển người đang mở.
   - Bản thử đầu-cuối từng bắt lỗi ở chỗ này: Prisma không đọc được kết quả `void` của `pg_advisory_xact_lock`. Đã sửa bằng `::text`.
2. `Handoff`: lý do, tóm tắt, lượt AI, người nhận, `slaDueAt = bây giờ + handoff_sla_minutes` (kẹp trong 1 phút – 1 ngày, mặc định 15).
3. `conversations.handled_by = 'human'`. Bộ AI đọc trường này và **im lặng** (`skipped: human_handling`) cho tới khi người trả lại.
4. Phát Socket.IO `handoff:new` vào phòng tổ chức.

**Tóm tắt** (bộ AI dựng, không tốn thêm lần gọi model). Gồm:
- lý do bằng tiếng Việt;
- câu "khách muốn gì" của bộ phân loại (không chép SĐT / email). Không có thì trích tin cuối của khách;
- ý định và độ tự tin;
- giá trị đơn, nếu chuyển vì đơn lớn;
- luật đã chặn, nếu chuyển vì lớp kiểm tra.

**Người nhận.** Chỉ chọn người còn hoạt động và cùng tổ chức, theo thứ tự:
1. Người phụ trách khách (`contacts.assigned_user_id`).
2. Người chính (`contact_access`, role `primary`).
3. Người phụ trách khách cha (hồ sơ gộp).
4. Chủ nick Zalo của hội thoại.
5. Owner, rồi admin (ai tạo tài khoản trước được chọn trước).
6. Không còn ai → `null`. Mọi admin đều thấy việc này.

## 3. Nhân viên (giao diện ở bước 10)

| Route | Việc |
|---|---|
| `GET /api/v1/handoffs` | Việc đang chờ. Admin thấy cả tổ chức; nhân viên thấy việc giao mình và việc chưa giao ai. Có cờ `overdue` và lý do tiếng Việt |
| `GET /api/v1/handoffs/counts` | `{ open, overdue }` cho chuông / tab "Cần người" |
| `POST /api/v1/handoffs/:id/accept` | **Nhận**: ghi giờ nhận, người bấm thành người nhận. Việc đã giao người khác thì chỉ admin nhận thay được (403) |
| `POST /api/v1/handoffs/:id/resolve` `{ next: 'ai' \| 'done' }` | **Xong**: trả lại cho AI (`handled_by = ai`) hoặc đóng (`done`). Bấm lần hai → `duplicate` |

Mỗi thay đổi phát `handoff:updated`.

## 4. Thông báo và quá hạn

- Chuông thông báo (`/api/v1/notifications`) có thêm hai mục, ưu tiên cao: "N khách cần người" và "N khách chờ người quá hạn". Bảng chưa có (chưa áp migration GĐ3) thì bỏ qua, chuông vẫn chạy.
- **Báo lên**: mỗi phút ZL CRM tìm các chuyển người **vừa** quá hạn mà chưa ai nhận, chưa xong, rồi phát `handoff:overdue`.
  - Không cần thêm cột.
  - Lượt quá hạn trong lúc máy tắt không được phát lại, nhưng chuông vẫn đếm đủ.

## 5. Chạy thử đầu-cuối (08/12/2026)

Chạy trên PG tạm, Redis tạm, model giả, Gateway giả. Không gửi gì cho ai.

| Ca | Kết quả |
|---|---|
| Khách đòi gặp nhân viên, có sale phụ trách | Lượt `handoff` → Handoff `customer_request`, đúng lượt, giao **sale phụ trách**, SLA 60 giây (cài 1 phút); `handled_by = human`; `handoff:new` |
| Khách khiếu nại, không ai phụ trách | Handoff `complaint`, giao **owner** |
| Khách nhắn thêm khi đang chờ người | AI `skipped: human_handling`, không tạo chuyển người thứ hai, không gửi gì |
| Hết hạn 1 phút, chưa ai nhận | `handoff:overdue` cho cả hai |

## 6. Giới hạn đã biết

- Nhân viên trả lời tay trong hội thoại chưa tự động tính là "Nhận". Phải bấm Nhận / Xong (giao diện ở bước 10).
- `repeatedQuestion` và `orderValueVnd` do model phân loại đánh giá. Độ chính xác đo ở bộ eval (bước 12).
- Báo lên mới có sự kiện socket và chuông. Chưa gửi Zalo / Telegram cho admin.
