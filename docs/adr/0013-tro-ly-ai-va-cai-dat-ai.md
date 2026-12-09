# ADR 0013 — Trợ lý AI cho nhân viên và trang Cài đặt AI

- Trạng thái: **Chấp nhận** (GĐ 3 bước 11, 08/12/2026). Theo `docs/plans/GD3.md` (bước 11, ảnh B5), ADR 0004 (hợp đồng bộ AI), ADR 0008 (nháp và tự gửi), ADR 0009 (chuyển người), ADR 0011 (công cụ), ADR 0012 (giao diện chat).
- Quyết định đã duyệt áp dụng ở đây:
  - **5**: Zalo cá nhân luôn chỉ nháp; kênh mới bắt đầu mức 0; mức 1 cần eval ≥ 85% + chạy bóng + anh tự bật từng kênh × ý định; không có mức 2.
  - **2**: trần chi tiêu 5 USD/ngày; Haiku cho việc nhẹ, Opus (effort thấp) cho câu trả lời.
- Mã:
  - Bộ AI `apps/agent`: `packages/omnichat/src/assist.ts` (mới), `queue.ts` (worker thứ hai), `fake-model.ts`.
  - Hợp đồng `packages/channel-sdk`: `agent.ts` thêm việc Trợ lý; `index.ts` thêm hàng đợi `agent-assist`.
  - ZL CRM, backend `modules/agent-bridge/`:
    - mới: `assistant-validate.ts` (thuần), `assistant.ts`, `ai-settings.ts`, `assistant-routes.ts`;
    - sửa: `agent-handoff.ts` (`toUserId`), `conversation-ai.ts` (bỏ lượt Trợ lý khỏi trạng thái dòng), `agent-bridge-routes.ts` (`POST /evals`), `app.ts`.
  - ZL CRM, giao diện:
    - mới: `components/chat/ai/AiAssistantPanel.vue`, `views/settings/ai/AiSettingsView.vue`, `composables/use-ai-assistant.ts`, `use-composer-bridge.ts`;
    - sửa: `ChatContactPanel` (tab "✦ Trợ lý AI"), `ChatView`, `MessageThread` (nối ô soạn), `AiConversationBar` (thẻ "Đã chuyển tay"), `use-ai-handling` (sự kiện), `router`, `use-settings-nav`.
- DB: **không đổi**. Không migration.

## 1. Trợ lý AI (tab bên phải khung chat)

Năm việc, mọi nhân viên xem được hội thoại đều dùng được (theo đúng phạm vi danh sách chat):

| Việc | Model | Ra |
|---|---|---|
| **Tóm tắt** | Haiku | gạch đầu dòng |
| **Gợi ý bước tiếp** | Opus, có kho tri thức | lời khuyên + **câu trả lời gợi ý** |
| **Dịch** | Haiku | mặc định: tin khách vừa gửi → tiếng Việt; có câu đang soạn: câu đó → tiếng của khách (hoặc tiếng chọn) |
| **Tạo đơn nháp** | Haiku | các dòng (tên, số lượng, đơn giá hoặc để trống) + ghi chú |
| **Đặt lịch nháp** | Haiku | ngày, giờ, loại, nội dung |

- **Không gì tự gửi cho khách.** Câu chữ chỉ được "Đưa vào ô soạn" (thay chữ đang có); nhân viên tự bấm gửi.
- Đơn / lịch là **nháp**: nhân viên sửa trong cột rồi bấm lưu. Lưu đi qua đúng luật công cụ bước 9 (ADR 0011):
  - đơn → `draft_order`, trạng thái **chờ xác nhận**;
  - lịch → `create_appointment`: phải ở tương lai, ≤ 90 ngày, không trùng.
- **Chuyển cho người**: chọn người nhận + nhắn kèm.
  - Chỉ liệt kê người **xem được** hội thoại (quản trị / chủ; nhân viên đã được cấp nick hoặc kênh).
  - Tạo chuyển người lý do `manual`, AI im lặng.
  - Đã có chuyển người đang mở → giao lại cho người mới (bỏ "đã nhận").
  - Thẻ cam ghi "Đã chuyển tay…" thay vì "AI đã chuyển…".
- "Việc AI đề xuất / đã làm": 10 việc gần nhất của hội thoại; đơn nháp có nút **Xác nhận / Bỏ** (route bước 9).
- Tab chỉ hiện khi tổ chức đã cài bộ AI (`handling-counts.configured`). Chưa bật bộ AI → 409 "Trợ lý AI chưa bật".

### Đường đi

```
Nhân viên ──POST /api/v1/conversations/:id/assist──► ZL CRM ──BullMQ "agent-assist" (jobId a_…, 1 lần)──► bộ AI omnichat
          ◄──────────── kết quả (chờ tối đa 75 s) ◄──── waitUntilFinished ◄──── runAssist: đọc ngữ cảnh, gọi Claude, trả kết quả
```

- Bộ AI **không ghi gì** vào ZL CRM ở đường này: chỉ trả kết quả trong job. ZL CRM kiểm kết quả (`validateAssistResult`, khớp `agentAssistResultSchema`), rồi ghi một dòng `agent_runs`:
  - `agent = 'assistant'`, `status = 'assist'`, `intent = <việc>`, `reviewed_by = nhân viên`;
  - có tiền ⇒ tính vào chi tiêu trong ngày (trần 5 USD dùng chung với bộ AI chat khách);
  - bị loại khỏi trạng thái AI trên dòng hội thoại, thống kê tuần và thống kê chạy bóng.
- Bộ AI tắt (không có worker) → 503 "Bộ AI đang tắt". Quá 75 s → 504. Kết quả sai dạng → 502.
- Mỗi nhân viên tối đa **20 việc / 5 phút** (giữ trong bộ nhớ) → 429.
- Bản ghi chép hội thoại gửi model nằm trong **một** tin người dùng, nên lớp che SĐT / số tài khoản của `claude-api` vẫn chạy.
- Mỗi việc có nhãn `[TRỢ LÝ NHÂN VIÊN]` + `[việc: …]` trong lời dặn; model giả của bản thử nhận theo nhãn này.
- Hợp đồng nằm ở `channel-sdk` (zod); ZL CRM kiểm tay trong `assistant-validate.ts` (không kéo prisma). Test hợp đồng so hai bên: cùng tên hàng đợi, cùng tập giá trị, 13 mẫu kết quả nhận / loại giống nhau.

### Nhật ký

| Hành động | Khi nào |
|---|---|
| `ai_assist_use` | mỗi lần chạy (việc, ok, tiền) |
| `ai_assist_order_draft` | lưu đơn nháp |
| `ai_assist_appointment` | lưu lịch |
| `ai_handoff_manual` | chuyển tay |

## 2. Trang Cài đặt AI (Cài đặt → CRM Config → Cài đặt AI)

Chỉ chủ tài khoản và quản trị (`GET/PUT /api/v1/ai-settings`, `PUT /api/v1/ai-settings/autonomy`). Bố cục theo ảnh B5:

- **Đầu trang**: công tắc **Bật AI** và **Chạy bóng** (hỏi lại trước khi đổi).
- **Mục bên trái**: Mức tự chủ · Kho tri thức (mở trang bước 8) · Giờ hoạt động & chuyển người · Danh sách cấm · Chất lượng & chi tiêu. Bỏ "Giọng thương hiệu" (không có trong kế hoạch).
- **Cột phải**: vòng **Chất lượng AI** (eval gần nhất: % đạt, số tình huống, ngày) và **Chi tiêu** (hôm nay so với trần, tháng này).

### Mức tự chủ

- Chỉ **2 thẻ chọn được**: Mức 0 "Gợi ý", Mức 1 "Tự gửi có điều kiện". Thẻ Mức 2 để mờ, ghi "chưa có ở giai đoạn này".
- **Bảng kênh × ý định**:
  - ý định: hỏi giá · tư vấn · đặt lịch · muốn đăng ký · chốt đơn · do dự · sau bán · chào hỏi · khác;
  - ô chọn "Gợi ý" / "Có điều kiện";
  - cột **Khiếu nại 🔒** luôn "Chuyển người";
  - dòng **Zalo cá nhân 🔒** luôn "Chỉ soạn nháp" (không có ô).
- **Bật một ô** (Gợi ý → Có điều kiện), máy chủ kiểm lại cả bốn:
  1. **chỉ chủ tài khoản**;
  2. kênh không phải Zalo cá nhân, đang hoạt động;
  3. **eval gần nhất ≥ 85%** và không quá 30 ngày;
  4. **chạy bóng trên chính kênh đó ≥ 7 ngày và ≥ 10 lượt**.
  - Thiếu điều kiện → ô khoá, di chuột thấy lý do; gửi thẳng API → 422 kèm lý do.
- **Tắt một ô**: quản trị cũng làm được.
- **Ngưỡng độ tự tin** 60–99% (mặc định 85%): áp cho mọi dòng chính sách.
- `channel_accounts.autonomy_level` = 1 nếu kênh còn ít nhất một ô bật, ngược lại 0. Dòng Zalo không bao giờ bị ghi.
- Lưu trong một giao dịch; nhật ký `ai_autonomy_update { on, off, threshold }`; phát `agent:settings` (trang đang mở tự tải lại nếu không sửa dở).

### Cài đặt chung

- Giờ hoạt động: hai giờ bằng nhau = cả ngày.
- Số phút AI im sau khi người trả lời.
- Hạn xử lý chuyển người.
- Ngưỡng đơn phải chuyển người: để trống = không áp dụng.
- Trần chi tiêu ngày: 0–100 USD.
- Danh sách cấm: ≤ 200 cụm, mỗi cụm ≤ 200 ký tự.
- Nhật ký `ai_settings_update`: ghi khoá đã đổi; danh sách cấm chỉ ghi **số cụm**, không ghi nội dung.

### Chất lượng và chi tiêu

- **Eval**: không thêm bảng.
  - Bộ eval (bước 12) gọi `POST /api/internal/agent/evals` `{ orgId, score, total, passed, suite?, model?, ranAt?, note? }`.
  - ZL CRM ghi vào `activity_logs` (`action = ai_eval_run`, `actor_type = system`, `system_source = omnichat_eval`).
  - Trang đọc dòng mới nhất.
- **Tuần này** (7 ngày, không tính chạy bóng, không tính Trợ lý): số lượt theo trạng thái + số lần nhân viên "Báo AI trả lời sai".
- **Chi tiêu**: tổng `agent_runs.cost_usd` theo ngày / tháng giờ Việt Nam. Phần của Trợ lý nhân viên hôm nay ghi riêng.

## 3. Đã chạy thử

Bản thử: PG tạm, Redis tạm, Gateway giả, model giả. Không Zalo, không gửi gì.

- **5 việc Trợ lý** trên trang thật:
  - Gợi ý bước tiếp → Đưa vào ô soạn: chữ vào ô soạn, không gửi.
  - Dịch câu đang soạn sang tiếng Anh.
  - Tạo đơn nháp 2 × 15.900.000 → lưu → Xác nhận.
  - Đặt lịch nháp → lưu.
  - Chuyển cho người: chỉ liệt kê người xem được hội thoại; chuyển xong AI tắt, thẻ "Đã chuyển tay", hội thoại sang tab Cần người.
- **Trang Cài đặt AI**:
  - bật "Fanpage × Hỏi giá" (đủ điều kiện) → lưu, kênh lên mức 1;
  - "Chat web" (mới chạy bóng 2 ngày / 3 lượt) bị khoá kèm lý do;
  - gửi thẳng API bật Zalo cá nhân → 422;
  - nhân viên gọi `/ai-settings` → 403.
- Gateway giả nhận **0** tin.

## 4. Để bước sau

- **Bước 12**: bộ eval gọi `POST /evals`. Chưa có eval thì không ô nào bật được, đúng quyết định 5.
- Màn chat điện thoại chưa có tab Trợ lý.
- Bảng 9 ý định cần cuộn ngang ở màn hẹp; cột Kênh được ghim.
