# ADR 0012 — Giao diện chat có AI (tab, trạng thái, thanh nháp, "Vì sao")

- Trạng thái: **Chấp nhận** (GĐ 3 bước 10, 08/12/2026). Theo `docs/plans/GD3.md` (bước 10, ảnh B1, B3, B4), ADR 0008 (nháp và tự gửi), ADR 0009 (chuyển người), ADR 0010 (kho tri thức), ADR 0011 (công cụ).
- Mã ZL CRM, backend:
  - `modules/agent-bridge/conversation-ai.ts`: chia tab, trạng thái AI từng dòng, đổi người lo hội thoại, chi tiết một lượt AI, báo AI trả lời sai.
  - `modules/agent-bridge/conversation-ai-routes.ts`: route nhân viên.
  - `modules/chat/chat-routes.ts`: danh sách hội thoại nhận thêm `handling=ai|human|done` và trả thêm `ai` mỗi dòng; tin nhắn trả thêm `agentRunId`.
  - `agent-send.ts`: sự kiện nháp có `provider: 'omnichat'`.
- Mã ZL CRM, giao diện:
  - `components/chat/ai/`: `AiHandlingTabs`, `AiStatusChip`, `AiConversationBar`, `AiRunDrawer`.
  - `composables/use-ai-handling.ts`, `use-ai-run-drawer.ts`.
  - Sửa: `ChatView`, `ConversationList`, `MessageThread`, `AutoReplyDraftBar`, `message-bubble`, `use-inbox-filters`, `use-chat`, `use-auto-reply`.
- DB: **không đổi**. Không migration.

## 1. Ba tab

Không thêm cột. Tab tính từ `conversations.handled_by` (bước 2) và `is_replied`:

| Tab | Điều kiện |
|---|---|
| **AI đang xử lý** | `handled_by` rỗng hoặc `ai`; hoặc `done` nhưng khách đã nhắn lại (`is_replied = false`) |
| **Cần người** | `handled_by = human` (AI chuyển người, hoặc nhân viên tắt AI) |
| **Xong** | `handled_by = done` và đã trả lời |

- "Xong" không cần job mở lại: khách nhắn lại thì `is_replied = false`, hội thoại tự về tab AI.
- Không có tab "Tất cả": bấm lại tab đang chọn là bỏ lọc (cột danh sách chỉ rộng 340px).
- Số đếm: `GET /api/v1/conversations/handling-counts`. Trả `{ ai, human, done, handoffs, overdue, configured, aiEnabled }`, theo đúng phạm vi nhân viên được xem (giống danh sách hội thoại) và bộ lọc kênh / nick / loại hội thoại đang chọn.
- Tab "Cần người" màu cam khi có việc, màu đỏ khi có chuyển người quá hạn. Trong tab này, dòng được **ghim đầu** theo thứ tự:
  1. chuyển người chưa ai nhận, hạn gần nhất trước;
  2. chuyển người đã nhận;
  3. các hội thoại khác.
- **Hiện lúc nào**: tổ chức đã có `AgentSettings`, hoặc có hội thoại "Cần người", hoặc đang lọc theo tab. Tổ chức chưa bật bộ AI thì màn chat **như cũ**.

## 2. Trạng thái AI trên từng dòng

Mỗi dòng có thêm `ai` (rỗng thì không hiện gì). Thứ tự xét:

1. Có chuyển người đang mở → **lý do · còn X phút / quá hạn X phút / đã nhận**.
2. `human` → **Người đang lo**. `done` → **Xong**.
3. Có nháp bộ AI đang chờ → **Chờ duyệt · độ tự tin**.
4. Lượt AI mới nhất đã gửi, sau tin khách cuối → **AI đã trả lời**.
5. **Đang soạn nháp**, khi đủ cả:
   - AI bật và không chạy bóng;
   - chat 1-1;
   - chưa trả lời;
   - chưa có lượt nào sau tin khách cuối;
   - tin khách đến dưới 10 phút.

   Đây là suy đoán, không phải trạng thái job thật. Quá 10 phút thì thôi hiện, để khỏi "đang soạn" mãi khi bộ AI tắt.

Lượt **chạy bóng không bao giờ hiện**. Cách tính:
- 4 truy vấn gom cho cả trang: chuyển người, nháp, lượt mới nhất mỗi hội thoại (`DISTINCT ON`), cài đặt.
- Tổ chức chưa có `AgentSettings` và không dòng nào có `handled_by` → không truy vấn thêm gì.
- Lỗi khi tính → danh sách vẫn trả, chỉ thiếu trạng thái.

## 3. Thanh trên khung chat và các nút

Thanh nằm ngay dưới đầu khung chat (chỉ chat 1-1). Gồm:

- Công tắc **"AI tự trả lời: Bật / Tắt"**. Zalo cá nhân ghi **"AI soạn nháp"**, vì ở đó AI không bao giờ tự gửi.
- Nút **Trả lại cho AI** và **Xong**.

`POST /api/v1/conversations/:id/handling { mode }`:

| Nút | mode | Kết quả |
|---|---|---|
| Tắt AI cho hội thoại này | `human` | `handled_by = human`, AI im lặng. Chuyển người đang mở vẫn mở |
| Trả lại cho AI | `ai` | `handled_by = ai`. Có chuyển người mở → đóng qua `resolveHandoff` (luật quyền bước 7) |
| Xong | `done` | `handled_by = done`. Có chuyển người mở → đóng như trên |

Mỗi lần đổi:
- ghi nhật ký `ai_handling_change`;
- phát `conversation:handling` cho cả tổ chức (danh sách, số đếm, thanh tự làm mới).

Quyền giống xem hội thoại; nhân viên không xem được thì nhận 404 / 403. **Không nút nào gửi tin cho khách.**

**Thẻ cam B3** (có chuyển người đang mở):
- Nội dung: "AI đã chuyển hội thoại này cho bạn / <tên>", lý do, hạn SLA, tóm tắt của AI.
- Nút: **Nhận xử lý** · **Trả lại cho AI** · **Xong** · "Vì sao AI chuyển?".
- Đã nhận thì thẻ thu gọn.

## 4. Thanh nháp AI mới (B1)

Chỉ cho nháp của bộ AI (`provider = 'omnichat'`); nháp gợi ý cũ giữ giao diện cũ. Thanh hiện:

- ✦ Nháp AI, ý định, **Độ tự tin N%** (xanh ≥ 85, vàng ≥ 60, đỏ dưới 60);
- "Vì sao?", soạn lại, nội dung;
- **Dựa trên**: tối đa 3 nguồn tri thức;
- **Để nháp vì**: lý do không tự gửi;
- nút **Gửi / Sửa / Bỏ** kèm phím tắt.

Hành vi:
- **Gửi**: nhân viên bấm → đánh dấu nháp đã dùng, lượt `approved` (như ADR 0008) → gửi bằng **đường gửi tin thường của khung chat**. Vẫn kiểm cửa sổ kênh và độ dài; quá dài thì đưa vào ô soạn thay vì gửi.
- **Sửa**: đưa nội dung vào ô soạn.
- **Bỏ**: lượt `rejected`.

Phím tắt chỉ chạy khi có nháp AI, **ô soạn tin trống**, và không đang gõ trong ô nhập khác:

| Phím (Mac / Windows) | Việc |
|---|---|
| ⌘↵ / Ctrl+↵ | Gửi |
| ⌘⇧↵ / Ctrl+⇧+↵ | Sửa |
| ⌘⌫ / Ctrl+⌫ | Bỏ |

Thanh ghi rõ "Chỉ gửi khi bạn bấm Gửi". Không có tự gửi nào từ giao diện.

## 5. Nhãn "AI" và ngăn "Vì sao AI trả lời vậy" (B4)

Bong bóng tin `origin = ai` có `agentRunId`. Nhãn **✦ AI** thành nút mở ngăn bên phải. "Vì sao?" trên thanh nháp và "Vì sao AI chuyển?" trên thẻ cam cũng mở ngăn này.

`GET /api/v1/agent-runs/:id`:
- quyền xem theo hội thoại;
- lượt chạy bóng → 404.

Ngăn hiện:
- agent, skill, ý định, độ tự tin, trạng thái;
- 4 bước: phân loại → tìm tri thức → soạn → kiểm tra;
- nguồn tri thức (gộp theo tài liệu);
- các luật kiểm tra (đạt / viết lại / chặn), "Để nháp vì", công cụ AI đã gọi;
- người duyệt ("AI tự gửi" cho `ai:auto`);
- model · token · thời gian. **Tiền chỉ owner / admin thấy.**

**⚑ Báo AI trả lời sai**: `POST /api/v1/agent-runs/:id/flag { note? }` → nhật ký `ai_reply_flagged` (lượt, hội thoại, ghi chú ≤ 1.000 ký tự). Không thêm bảng. Bước 12 lấy các lượt bị báo làm ca eval.

## 6. Làm mới

Một kết nối socket dùng chung nghe các sự kiện:
- `conversation:handling`;
- `handoff:new | updated | overdue`;
- `agent:run`;
- `autoreply:draft`.

ChatView gom 800ms rồi tải lại danh sách và số đếm. Thanh trên khung chat tự tải lại khi sự kiện đúng hội thoại đang mở. Bộ đếm SLA chạy lại mỗi 30 giây.

**Khung chat dính**: hội thoại đang mở rời tab (ví dụ vừa bấm Xong) thì khung chat và hồ sơ khách vẫn giữ, không nhảy trắng.

## 7. Không làm

- **Màn chat điện thoại** (`MobileChatView`) chưa đổi.
- Cột "Trợ lý AI" bên phải và trang cài đặt AI: bước 11.

## 8. Kiểm thử

- `tests/agent-bridge/conversation-ai.test.ts` (24 test), trên DB giả trong bộ nhớ:
  - chia tab, trạng thái từng dòng (kể cả chạy bóng, đang soạn quá 10 phút), không truy vấn thừa;
  - đổi người lo (404 / 403, đóng chuyển người);
  - chi tiết lượt (ẩn tiền với nhân viên, chạy bóng 404), báo sai;
  - route, số đếm.
- Toàn bộ backend ZL CRM: 696 test đạt. `vue-tsc -b`, `tsc --noEmit` sạch.
- **Chạy thử trên trang thật** (PG tạm, Gateway giả, backend thử, Vite, 7 hội thoại giả):
  - nhãn trạng thái đúng từng dòng; ghim đầu tab "Cần người"; số đếm khớp API;
  - thẻ cam: Nhận xử lý, Trả lại cho AI;
  - Tắt AI → sang "Cần người"; Xong → sang tab Xong;
  - thanh nháp: ⌘↵ gửi qua Gateway giả (nháp `used`, lượt `approved`), ⌘⇧↵ vào ô soạn, ⌘⌫ bỏ (`dismissed`);
  - ngăn "Vì sao", báo sai ghi nhật ký;
  - nhân viên không có quyền thấy 0 hội thoại.
