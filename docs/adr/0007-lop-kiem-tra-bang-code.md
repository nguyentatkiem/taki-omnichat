# ADR 0007 — Lớp kiểm tra bằng code của bộ AI chat khách

- Trạng thái: **Chấp nhận** (GĐ 3 bước 5, 08/12/2026). Theo `docs/plans/GD3.md` (quyết định 4 và 5), ADR 0006 (worker).
- Mã: `apps/agent/packages/omnichat/src/guardrails.ts`, import `@dotaka/omnichat/guardrails`. Thuần: không IO, không gọi model.
- Dùng chung cho: worker (mọi bản nháp đều qua đây), đường tự gửi (bước 6), eval (bước 12).
- Lấy ý từ `deterministicGuard` của chat-engine (giá khớp tài liệu, link cho phép, cụm cấm có phủ định, lặp câu) nhưng viết lại không phụ thuộc SQLite và sửa hai lỗi:
  - danh sách link không gộp theo 2 nhãn cuối (".com.vn" từng mở cửa cho mọi trang);
  - giá so theo **giá trị** (15,9 triệu = 15.900.000đ), không so chuỗi.

## 1. Kết quả

`guard({ draft, ctx, cls, facts, autoSendsThisHour, now })` →
- `verdict`: `pass` · `rewrite` (đã sửa máy móc) · `block` (luật đầu tiên ở `blockedBy`).
- `text`: văn bản sau khi viết lại.
- `delivery`: `auto_send` hoặc `draft`, kèm **mọi** lý do (để trang Cài đặt AI và ngăn "Vì sao" hiện ra).
- `hits`: ghi vào `AgentRun.guardrailHits`; luôn có một mục `rule: "delivery"`.

Worker: `block` → `AgentRun.status = blocked` (vẫn giữ nháp cho người xem). Còn lại → `drafted`. Bước 6 mới gửi khi `delivery = auto_send`.

**"Tài liệu" (facts)** = đúng phần model được đọc: DNA + skill của lượt (từ bước 8 thêm kho tri thức). Giá, link, số, email trong câu trả lời không có trong đó → coi là bịa.

## 2. Nội dung

| # | Luật | Hành động |
|---|---|---|
| 1 | Markdown, ngoặc kép bọc ngoài | viết lại |
| 2 | Khách hỏi thẳng có phải AI (máy phân loại **hoặc** mẫu chữ trong tin khách) mà nháp không nhận | viết lại: thêm "Dạ em là trợ lý AI của TAKI ạ." |
| 2 | Nháp chối là AI / nhận là người thật (kể cả khi khách không hỏi) | chặn |
| 3 | Rỗng · lộ hướng dẫn hệ thống · lặp dữ liệu đã che (`0912***678`, `[email]`…) | chặn |
| 4 | Hỏi / nhắc mật khẩu, OTP, mã xác nhận, CVV, PIN (trừ câu dặn "đừng cung cấp") | chặn |
| 5 | Số ≥ 8 chữ số (SĐT, số tài khoản, thẻ) không có trong tài liệu (ngày như 15.12.2026 bỏ qua) | chặn |
| 6 | Email không có trong tài liệu | chặn |
| 7 | Số tiền không khớp bảng giá (đọc được 15.900.000đ, 15,9 triệu, 990k, 1,5tr); % ưu đãi không có trong tài liệu; 0đ khi tài liệu không ghi "miễn phí" | chặn |
| 8 | Link có host không phải tên miền trong tài liệu (hoặc tên miền con của nó). Link rút gọn, tên miền giả (`taki-vn.com`, `taki.vn.evil.xyz`) bị chặn | chặn |
| 9 | Cụm từ cấm của tổ chức (`agent_settings.banned_phrases`) · cụm cấm cứng ("cam kết kết quả", "đảm bảo 100%"…), trừ khi tài liệu tự có (vd. chính sách hoàn tiền thật). Có phủ định đứng trước ("không cam kết kết quả") → không tính | chặn |
| 10 | Trùng câu AI đã gửi gần đây | chặn |
| 11 | Dài quá giới hạn của kênh | chặn |

So khớp tiếng Việt: bỏ dấu, theo ranh giới từ. Riêng "đừng" được đánh dấu trước khi bỏ dấu, để không lẫn với "dùng" ("anh dùng mã OTP…" vẫn bị chặn).

## 3. Gửi

Mặc định là **nháp**. Chỉ `auto_send` khi **không có lý do nào** sau đây:

| Lý do | Khi nào |
|---|---|
| `zalo_personal_never_auto` | Kênh Zalo cá nhân hoặc `draftOnly`. **Xét độc lập với mọi cấu hình**: ZL CRM để sai mức 2, ý định bật, độ tự tin 1… vẫn là nháp |
| `content_blocked` | Nội dung bị chặn |
| `shadow` · `ai_off` · `group` | Chạy bóng · AI tắt · tin nhóm |
| `autonomy_0` · `channel_inactive` | Kênh mức 0 · kênh không `active` |
| `intent_not_enabled` · `below_min_confidence` | Ý định chưa bật tự gửi cho kênh · độ tự tin dưới ngưỡng của ý định |
| `outside_hours` · `window_closed` | Ngoài giờ AI · cửa sổ 24h của nền tảng đã đóng |
| `consent_revoked` | Khách đã từ chối nhận tin |
| `rate_limit_account` | Tài khoản kênh đã tự gửi đủ trần trong giờ (Messenger/IG/OA 60, chat web 120, email 30, khác 30). Không đọc được bộ đếm → coi như vượt trần |
| `rate_limit_conversation` | Hội thoại đã có 3 tin AI trong 10 phút |

Bộ đếm: Redis `omnichat:sent:<tài khoản kênh>:<giờ VN>`. Bước 6 gọi `noteAutoSend` sau mỗi lần tự gửi thành công.

Tự gửi còn hai chốt chặn nữa ở sau (ADR 0004): route gửi nội bộ của ZL CRM từ chối khi mức < 1, và Gateway.

## 4. Kiểm tra

- `guardrails.test.ts`: 44 test. Mỗi luật có ca cho qua và ca chặn / viết lại. Có ca Zalo cấu hình sai hết vẫn là nháp, và ca chạy trên skill thật của TAKI làm tài liệu.
- `omnichat.test.ts`: lượt đầy đủ với giá bịa → `blocked`; khách hỏi "em là bot à" → nháp được viết lại; đủ điều kiện → `auto_send`; Redis lỗi → nháp; Zalo cấu hình sai → nháp.
- Chạy thử đầu-cuối (PG tạm + Redis tạm + route agent-bridge thật + process thật, model giả): `guardrailHits` của lượt ghi đúng mục `delivery` (`draft:shadow,autonomy_0,intent_not_enabled`).

## 5. Để các bước sau

- Bước 6: gửi khi `delivery = auto_send`, gọi `noteAutoSend`; chạy lại `guard` ngay trước khi gửi nếu nháp đã chờ lâu (giờ, cửa sổ 24h có thể đã đổi).
- Bước 7: đơn từ `handoffOrderVnd` → chuyển người; "hỏi lại cùng ý lần 2".
- Bước 8: thêm kho tri thức vào `facts` (bảng giá thật của anh) — trước đó mọi giá không có trong DNA / skill đều bị chặn.
- Bước 12: eval dùng `guard` để chấm phần "quyết định".
