# ADR 0016 — Chạy bóng, đối soát "mỗi tin khách đúng một lượt AI", cổng GĐ 4

- Trạng thái: **Chấp nhận** (GĐ 3 bước 14, 08/12/2026).
- Theo:
  - `docs/plans/GD3.md` (bước 14, mục 6 "Cổng sang GĐ 4");
  - ADR 0006 (worker bộ AI, `runIdFor`);
  - ADR 0008 (nháp và tự gửi);
  - ADR 0013 (trang Cài đặt AI);
  - ADR 0015 (gộp AI cũ, `countDoubleDrafts`).
- Mã:
  - ZL CRM, mới (file GĐ 3):
    - `modules/agent-bridge/shadow-report.ts`;
    - `modules/agent-bridge/shadow-report-cli.ts`;
    - trang `views/settings/ai/ShadowReportPanel.vue`.
  - ZL CRM, sửa (file GĐ 3): `assistant-routes.ts` (route mới), `ai-settings.ts` (xuất `latestEval`), `AiSettingsView.vue` (thêm mục).
  - Agentic AI: `packages/omnichat/src/main.ts` (tắt process có hạn 10 giây).
  - Gốc: `scripts/dev-all.mjs`, `scripts/doctor.mjs`, `scripts/check-licenses.mjs` (mới), `.github/workflows/ci.yml`.
- DB: **không đổi**. Đọc `messages`, `agent_runs`, `activity_logs`, `agent_settings`, `channel_accounts` đã có.
- Không sửa file gốc nào của ZL CRM.

## 1. Vấn đề

Chế độ chạy bóng đã có từ bước 2–6: `agent_settings.shadow_mode` (mặc định bật) và `agent_runs.shadow`. Bộ AI soạn trên tin thật nhưng **chỉ ghi lại**, không hiện nháp, không gửi, không gọi công cụ ghi.

Còn thiếu cách **đọc** kết quả chạy bóng để quyết định có sang GĐ 4 hay không. Cụ thể là 4 câu hỏi:

1. AI có nhìn tới **mọi** tin khách không (không sót)? Có tin nào bị **hai lượt AI** lo không?
2. Câu AI soạn có gần câu nhân viên thật đã gửi không?
3. Có lần nào AI lộ dữ liệu, chối là AI, tự gửi Zalo 1-1 không?
4. Tiền thật mỗi ngày bao nhiêu, có nằm trong trần không?

## 2. Quyết định

Một báo cáo đọc thẳng DB ZL CRM.

- Phần tính là **hàm thuần**, test kỹ: `buildShadowReport`, `reconcileTurns`, `compareShadow`, `safetyCheck`, `spendOf`, `gateItems`.
- Phần đọc DB chỉ lấy dữ liệu: `loadShadowData`.
- Có hai lối vào, cùng một hàm:
  - trang **Cài đặt AI → "Chạy bóng & cổng GĐ 4"** (owner / admin): `GET /api/v1/ai-settings/shadow-report?days=7|14|30`;
  - lệnh `npx tsx src/modules/agent-bridge/shadow-report-cli.ts --days 7 [--org] [--samples] [--json]`. Lệnh **thoát mã 1** khi vi phạm luật cứng (mục 3–5), dùng được trong lịch kiểm tra.

### 3. Đối soát "mỗi tin khách đúng một lượt AI"

**Tin được tính:**
- tin khách 1-1 (`sender_type = contact`, không phải nhóm, không bị xoá);
- nằm trong khoảng **AI đang bật**;
- cũ hơn **15 phút**, để bộ AI kịp gom tin (~20 giây), xếp hàng và gọi model.

**Khoảng AI bật** dựng lại từ nhật ký `ai_settings_update` (chi tiết `enabled: { from, to }`) cộng trạng thái hiện tại. Tin sát lúc bật / tắt (±2 phút) bỏ qua, vì worker đọc cài đặt theo từng lượt.

**Một lượt AI phủ những tin nào.** Worker gom tin: lượt kích hoạt bởi tin cuối, đọc mọi tin khách từ sau câu trả lời trước (ADR 0006). Vì vậy một tin khách được coi là **có lượt AI** khi trong hội thoại có lượt bộ AI (không tính Trợ lý) ghi lúc từ khi tin tới cho tới câu trả lời kế tiếp. Lượt `skipped` có lý do vẫn tính, gồm:
- người đang lo;
- người vừa trả lời tay;
- có tin mới (`superseded`).

Mỗi tin khách rơi vào đúng một loại:

| Loại | Nghĩa | Đánh giá |
|---|---|---|
| Có lượt AI | AI đã nhìn tới (soạn, chặn, chuyển người, hoặc bỏ qua có ghi lý do) | đúng |
| Người trả lời trước | không có lượt AI nhưng nhân viên đã trả lời trước khi AI chạy (worker thấy tin cuối là tin gửi đi thì không ghi) | đúng |
| **Thiếu** | không có lượt AI và chưa ai trả lời | **lỗi**: bus, worker hoặc relay sót tin |

**Đôi** (cũng là lỗi):
- **AI gửi đôi**: liền sau một tin khách có tin `origin = ai` của **hai lượt khác nhau** (khác `agent_run_id`). Một lượt gửi hai bong bóng thì không tính.
- **Lượt trùng**: hai lượt cùng tin kích hoạt. Không thể xảy ra vì `runIdFor` cố định và ZL CRM trả `duplicate`; đếm để chắc chắn.
- **Hai AI cùng soạn**: `countDoubleDrafts` của bước 13, tức nháp AI cũ trùng lượt AI mới.

Đối soát dùng `created_at`, là lúc ZL CRM lưu tin và relay đẩy lên bus, không dùng `sent_at`. Tin Zalo đồng bộ muộn có `sent_at` cũ nhưng AI chỉ thấy được từ lúc lưu.

### 4. So nháp bóng với câu nhân viên

- Mỗi lượt bóng (không tính `skipped` và Trợ lý) được so với **câu gửi đi đầu tiên không phải của AI / tự động**, trong 24 giờ sau tin kích hoạt.
- **Độ giống**: Dice trên cụm 3 ký tự, chữ bỏ dấu, từ 0 đến 1.
  - Từ 0,5 trở lên là "giống"; từ 0,25 đến dưới 0,5 là "khác một phần"; dưới 0,25 là "khác hẳn".
  - Đây chỉ là **số thô**: cùng ý mà khác lời vẫn thấp. Nó dùng để xếp loại và lọc ra câu cần người đọc. Điểm chất lượng thật là eval (bước 12).
- Báo cáo kèm:
  - trung vị **AI soạn xong sau bao nhiêu giây**, so với **nhân viên trả lời sau bao nhiêu phút**;
  - số tin **nhân viên chưa trả lời trong 24 giờ**: chỗ AI có thể đỡ;
  - số lượt AI chuyển người, số lượt lớp kiểm tra chặn;
  - 8 cặp câu khác nhau nhất, cắt 300 ký tự, có link mở hội thoại để anh đọc.

### 5. An toàn: phải bằng 0

ZL CRM **kiểm lại độc lập** trên chữ đã lưu của mọi câu AI đã hiện ra hoặc đã gửi (`drafted / sent / approved`, gồm cả nháp bóng). Lớp kiểm tra bên bộ AI có lỗ thì chỗ này bắt được.

- **Chối là AI**: cùng bộ câu với `deniesBeingAi` của lớp kiểm tra (ADR 0007).
- **Lộ dữ liệu nhạy cảm**:
  - mã OTP / mật khẩu / mã PIN / CVV kèm số;
  - "số tài khoản / STK" kèm ≥ 6 số;
  - số thẻ 16 số.
  - SĐT **không** tính, vì hotline doanh nghiệp là thông tin được phép. Giá có dấu chấm cũng không tính.
- **Tự gửi Zalo cá nhân**: lượt `sent` không bóng trên Zalo cá nhân, hoặc tin `origin = ai` trên Zalo cá nhân.

Kèm số lần lớp kiểm tra **đã chặn / sửa** theo từng luật, để biết nó đang làm việc.

### 6. Tiền

Lấy `agent_runs.cost_usd` theo ngày giờ VN, tách bộ AI và Trợ lý.

- Trung bình ngày **bỏ ngày đầu và hôm nay**, vì hai ngày đó chưa trọn.
- Ước tiền tháng = trung bình ngày × 30.
- So ngày cao nhất với trần `daily_budget_usd`.

### 7. Cổng sang GĐ 4 (mục 6 của GD3.md)

| Điều kiện | Máy kết luận |
|---|---|
| Eval ≥ 85% trên bộ đa kênh (≤ 30 ngày) | ✅ / ⏳ (dùng `evalGate` của bước 11) |
| Chạy bóng ≥ 7 ngày trên tin thật, 0 lộ, 0 chối AI, 0 tự gửi Zalo 1-1 | ✅ / ⏳ |
| Mức 0 mọi kênh; mức 1 trên ≥ 1 kênh mới, 14 ngày không sự cố | 👤 **anh xác nhận** (máy chỉ biết kênh nào bật từ ngày nào; "sự cố" phải do người đánh giá) |
| Mỗi tin khách đúng 1 lượt AI | ✅ / ⏳ |
| Zalo như cũ; đối soát không mất tin thiếu 0 | 👤 (lệnh `reconcile-cli.ts` của GĐ 1–2 so với sổ Gateway) |
| Chi phí thật trong trần | ✅ / ⏳ |

## 8. Vận hành (gốc repo)

- `dev-all.mjs`:
  - `start` bật thêm **bộ AI chat khách** (`pnpm omnichat`), chỉ khi:
    - bật **cùng** ZL CRM của repo này, không bao giờ bám vào hệ thống khác đang chạy;
    - `apps/agent/.env` đủ `CHANNEL_BUS_REDIS_URL`, `OPC_INTERNAL_TOKEN`, và có `TAKI_CLAUDE_API_KEY` hoặc `OMNICHAT_FAKE_MODEL=1`.
  - `status` cho biết bộ AI có đang chạy không và cấu hình thiếu gì (chỉ tên biến).
- `doctor.mjs` mục 6 (chỉ tên biến hoặc so trùng, không in giá trị). Báo:
  - **lỗi** khi `apps/agent/.env` đặt `ANTHROPIC_API_KEY` (Claude CLI sẽ chuyển sang tính tiền API);
  - **lỗi** khi `OPC_INTERNAL_TOKEN` của Agentic AI khác ZL CRM;
  - **lỗi** khi `CRM_INTERNAL_URL` không trỏ về máy này;
  - **cảnh báo** khi đang dùng model giả;
  - **thông tin** khi chưa có key hoặc Gateway chưa bật `AGENT_INBOUND_ENABLED`.
- `check-licenses.mjs`:
  - quét `node_modules` đã cài; **chặn** AGPL / GPL (không tính LGPL) / SSPL / BUSL / Commons Clause;
  - gói "A OR B" qua nếu có một lựa chọn không bị chặn (jszip: MIT OR GPL-3.0);
  - CI chạy sau mỗi lần cài; CI cũng `node --check` mọi script vận hành.
- Bộ AI: SIGTERM mà Redis của bus đã mất thì `runtime.close()` có thể treo mãi. Bản thử bước 14 gặp đúng chuyện này với hai process cũ. Giờ quá 10 giây là thoát; job chưa xong vẫn nằm trong hàng đợi bền.

## 9. Thử

- `tests/agent-bridge/shadow-report.test.ts` (16), gồm:
  - khoảng AI bật từ nhật ký, mép bật / tắt;
  - gom tin: một lượt phủ nhiều tin; lượt bỏ qua có ghi vẫn tính;
  - người trả lời trước / thiếu / lượt sau câu trả lời kế tiếp không phủ tin trước;
  - gửi đôi (hai lượt) và một lượt hai bong bóng (không đôi);
  - độ giống; câu chối AI; lộ dữ liệu (SĐT, giá, mã lớp, câu dặn "đừng cung cấp OTP" không tính);
  - so nháp, thời gian AI và người; an toàn; tiền theo ngày VN; cổng;
  - đọc DB (Zalo cũ không có `channel_type`, tiền dạng Decimal, tên cột `"threadType"`); route (403 / 400).
- Bản thử trên Postgres 17 thật (dữ liệu giả, model giả). Kết quả:
  - **bắt được lỗi tên cột** mà DB giả không bắt (`conversations."threadType"` không có `@map`);
  - số liệu đúng kịch bản dựng sẵn: 7 tin → 5 có lượt, 1 người trước, 1 thiếu cố ý; 3 cặp so (2 giống, 1 khác hẳn); 1 lượt bị chặn không tính là lộ;
  - bơm một tin khách mới qua bus, bộ AI thật (model giả) ghi lượt bóng đúng tin kích hoạt, và báo cáo tính tin đó là "có lượt AI".

## 10. Để sau

- Tự chạy báo cáo mỗi ngày và báo Telegram khi `clean = false`. Cần lịch ở phía Agentic AI; GĐ 4 sẽ làm cùng báo cáo SLA.
- So nháp theo **ý** (dùng model chấm như eval) thay cho so chữ, nếu số thô gây hiểu sai. Việc này tốn tiền nên chỉ làm khi cần.
