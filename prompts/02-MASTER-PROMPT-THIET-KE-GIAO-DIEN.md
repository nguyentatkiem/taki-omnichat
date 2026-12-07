# MASTER PROMPT 02 — THIẾT KẾ GIAO DIỆN "TAKI OMNICHAT" (gửi ChatGPT vẽ)

## Cách dùng (đọc trước)

1. Mở ChatGPT (chế độ tạo ảnh). **Tin nhắn đầu tiên**: dán nguyên khối **[A] HỆ THIẾT KẾ** và nói: *"Ghi nhớ hệ thiết kế này cho mọi màn hình tôi yêu cầu tiếp theo. Chưa vẽ gì."*
2. Mỗi tin nhắn sau: dán **một** khối màn hình (B1, B2…). Vẽ từng màn một cho nét và đúng chữ.
3. Chữ tiếng Việt có dấu hay bị vẽ sai. Nếu sai: trả lời *"Giữ nguyên bố cục, chỉ sửa chữ cho đúng chính tả tiếng Việt: …"* và dán lại đúng câu.
4. Muốn đổi tên sản phẩm hoặc màu thương hiệu: sửa trong khối [A] trước khi gửi.
5. Khi đã ưng một màn, nói *"Dùng đúng phong cách của ảnh này cho các màn tiếp theo"* để giữ đồng bộ.

---

## [A] HỆ THIẾT KẾ — dán đầu tiên

```
Bạn là nhà thiết kế UI/UX hàng đầu cho phần mềm SaaS B2B (đẳng cấp Linear, Intercom, Front, Superhuman). Hãy vẽ các màn hình giao diện độ phân giải cao, sắc nét như ảnh chụp màn hình sản phẩm thật (pixel-perfect UI mockup), KHÔNG phải tranh minh hoạ, KHÔNG có bàn tay, laptop hay phối cảnh 3D trừ khi tôi yêu cầu.

SẢN PHẨM: "TAKI OmniChat" — phần mềm gom tin nhắn khách hàng từ mọi nền tảng (Zalo, Messenger, Instagram, TikTok Shop, Shopee, Lazada, WhatsApp, Telegram, Email, Chat website) về MỘT màn hình chat. AI agent trả lời trước, nhân viên duyệt và tiếp nhận khi cần. Người dùng: nhân viên bán hàng, chăm sóc khách hàng, chủ doanh nghiệp Việt Nam. Toàn bộ chữ trên giao diện là TIẾNG VIỆT CÓ DẤU, viết đúng chính tả.

TINH THẦN: chuyên nghiệp, sang, gọn, nhiều khoảng thở, cảm giác "AI-native" hiện đại nhưng ấm áp, dễ dùng cho người không rành công nghệ. Màn hình chat là trung tâm; AI xuất hiện nhẹ nhàng ngay trong luồng chat, không chiếm chỗ.

BẢNG MÀU (chế độ sáng — mặc định):
- Nền ứng dụng: #F7F8FA · Bề mặt thẻ/cột: #FFFFFF · Viền mảnh: #E6E8EC
- Chữ chính: #0F172A · Chữ phụ: #64748B · Chữ mờ: #94A3B8
- Màu thương hiệu (nút chính, mục đang chọn): #4F46E5 (indigo)
- Màu nhận diện AI: dải chuyển sắc tím → xanh ngọc #7C3AED → #06B6D4, dùng cho viền mảnh, biểu tượng ✦ (sparkle), nhãn "AI", nền rất nhạt #F5F3FF cho thẻ nháp AI. Chỉ AI mới dùng dải màu này.
- Trạng thái: thành công #16A34A · cảnh báo #F59E0B · khẩn #DC2626 · thông tin #2563EB

CHẾ ĐỘ TỐI (khi tôi yêu cầu): nền #0B0F1A, bề mặt #111827, viền #1F2937, chữ #E5E7EB, AI giữ dải tím → xanh ngọc phát sáng nhẹ (glow), phong cách neon tinh tế, không loè loẹt.

MÀU NHẬN DIỆN KÊNH (huy hiệu tròn nhỏ 16px ở góc avatar + chip lọc):
Zalo #0068FF · Messenger chuyển sắc #0099FF→#A033FF · Instagram chuyển sắc #F58529→#DD2A7B→#8134AF · TikTok #000000 (viền #25F4EE/#FE2C55) · Shopee #EE4D2D · Lazada #0F146D→#F57224 · WhatsApp #25D366 · Telegram #229ED9 · Email #64748B · Chat website #4F46E5

CHỮ: font "Be Vietnam Pro" (hiển thị tiếng Việt đẹp). Tiêu đề 18–20 semibold, nội dung 14 regular, chữ phụ 12–13. Số liệu dùng chữ số tabular.

HÌNH KHỐI: bo góc 12px cho thẻ, 10px cho nút, 20px cho bong bóng chat; đổ bóng rất mềm (0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(15,23,42,.06)); viền 1px; icon nét mảnh kiểu Lucide 1.5px; lưới 8px.

BONG BÓNG CHAT: tin khách nền #F1F5F9 bên trái; tin nhân viên nền #4F46E5 chữ trắng bên phải; tin AI đã gửi nền trắng, viền chuyển sắc AI 1px, nhãn nhỏ "✦ AI" ở góc.

DỮ LIỆU MẪU DÙNG CHUNG (giữ nhất quán giữa các màn):
- Doanh nghiệp: "TAKI Academy" — bán khoá học AI cho chủ doanh nghiệp.
- Khách: Chị Lan (Messenger), Anh Minh (Zalo), Chị Hoa (Instagram), Anh Tuấn (Shopee), Khách mới (Chat website), Chị Ngọc (TikTok Shop), Anh Dũng (Telegram).
- Nhân viên: Mai (Sale), Hùng (CSKH).

KHÔNG ĐƯỢC: chữ tiếng Anh trên giao diện (trừ tên riêng như Zalo, Messenger), lorem ipsum, chữ vô nghĩa, chữ méo, quá nhiều màu, gradient lòe loẹt trên nền lớn, emoji tràn lan, ảnh stock người thật kích cỡ lớn.
```

---

## [B1] MÀN HÌNH CHAT CHÍNH — DESKTOP (màn quan trọng nhất)

```
Vẽ màn hình chính của TAKI OmniChat trên desktop, tỉ lệ 16:10, chế độ sáng, theo hệ thiết kế đã ghi nhớ.

THANH BÊN TRÁI HẸP (64px): logo chữ "T" trong ô vuông bo góc màu indigo; các icon dọc: Chat (đang chọn, nền indigo nhạt), Khách hàng, Tự động, Báo cáo, Cài đặt AI; dưới cùng avatar nhân viên "Mai".

CỘT 1 — HỘI THOẠI (rộng ~340px):
- Ô tìm kiếm "Tìm khách, số điện thoại, nội dung…"
- Hàng chip lọc kênh cuộn ngang có icon màu: "Tất cả" (đang chọn), Zalo, Messenger, Instagram, TikTok Shop, Shopee, Web.
- Thanh 3 tab dạng segmented: "✦ AI đang xử lý 12" · "Cần người 3" (số trong huy hiệu đỏ) · "Xong".
- Danh sách 7 hội thoại, mỗi dòng: avatar tròn có huy hiệu kênh ở góc, tên in đậm, giờ bên phải, dòng trích tin màu xám, và một trạng thái nhỏ:
  1. Chị Lan — Messenger — "Giá khoá học bao nhiêu ạ?" — nhãn tím "✦ Đang soạn nháp" — đang được chọn (nền indigo rất nhạt, vạch indigo bên trái)
  2. Anh Minh — Zalo — "Thứ 7 này có lớp không em?" — "✦ Chờ duyệt"
  3. Chị Hoa — Instagram — "Ok em, chị chuyển khoản rồi nhé" — "✦ AI đã trả lời"
  4. Anh Tuấn — Shopee — "Đơn #SP2841 bao giờ giao?" — "✦ AI đã trả lời"
  5. Khách mới — Chat website — "Cho mình hỏi học online được không" — "✦ Đang soạn nháp"
  6. Chị Ngọc — TikTok Shop — "Shop còn mã giảm giá không" — 2 tin chưa đọc
  7. Anh Dũng — Telegram — "Cảm ơn em nhiều" — "Xong"

CỘT 2 — KHUNG CHAT (chiếm phần lớn, nền #F7F8FA):
- Header: avatar Chị Lan + huy hiệu Messenger, tên "Chị Lan", dòng phụ "Messenger · Đã gộp hồ sơ với Zalo và SĐT 09•• ••• 218"; bên phải: chip "Mai phụ trách", nút công tắc "AI tự trả lời: Bật", nút "⋯".
- Dải mỏng cảnh báo vàng nhạt: "Còn 21 giờ trong cửa sổ nhắn tin 24h của Messenger".
- Luồng tin: mốc ngày "Hôm nay"; tin khách "Chào em, chị thấy quảng cáo khoá AI cho chủ doanh nghiệp" (09:12); tin AI đã gửi có nhãn "✦ AI": "Dạ em chào chị Lan! Chị đang kinh doanh lĩnh vực gì để em tư vấn lộ trình phù hợp ạ?" (09:12); tin khách "Chị bán mỹ phẩm online, 5 nhân viên" (09:15); tin khách "Giá khoá học bao nhiêu ạ?" (09:16).
- THẺ NHÁP AI nổi phía trên ô nhập (điểm nhấn của cả màn): nền #F5F3FF, viền chuyển sắc tím→xanh ngọc, góc trên trái "✦ Nháp AI · Độ tự tin 92%", nội dung: "Dạ khoá AI Business System dành cho chủ doanh nghiệp có học phí ưu đãi tháng này. Em gửi chị bảng học phí và lịch khai giảng gần nhất nhé, chị muốn học online hay trực tiếp ạ?"; dưới cùng 3 nút: "Gửi" (nút chính indigo, có phím tắt ⌘↵), "Sửa", "Bỏ"; chữ nhỏ bên phải "Dựa trên: Bảng học phí 2026, Lịch khai giảng".
- Ô nhập: placeholder "Nhập tin nhắn… gõ / để chèn mẫu", các icon đính kèm, emoji, nút "✦ AI viết lại", nút gửi.

CỘT 3 — KHÁCH 360 & TRỢ LÝ AI (rộng ~320px, nền trắng):
- Avatar lớn, "Chị Lan", nhãn "Lead nóng" màu cam, điểm lead "82/100" thanh tiến trình.
- Mục "Kênh liên hệ": icon Messenger "Lan Nguyễn", icon Zalo "Lan Mỹ Phẩm", icon điện thoại "09•• ••• 218".
- Mục "Thông tin": Nguồn "Quảng cáo Facebook", Ngành "Mỹ phẩm online", Quy mô "5 nhân viên".
- Mục "Trợ lý AI" (tiêu đề có ✦): lưới 2 cột 6 nút bo góc có icon: "Tóm tắt hội thoại", "Gợi ý bước tiếp", "Tạo đơn hàng", "Đặt lịch hẹn", "Dịch tin nhắn", "Chuyển cho người".
- Thẻ "✦ Gợi ý bước tiếp": "Khách quan tâm giá và hình thức học. Nên gửi bảng học phí + mời buổi tư vấn 15 phút."
- Mục "Dòng thời gian": 3 mục nhỏ có chấm: "Bấm quảng cáo · 08:50", "Nhắn Messenger · 09:12", "Kết bạn Zalo · hôm qua".

Tổng thể: thoáng, sang, như ảnh chụp sản phẩm SaaS cao cấp năm 2026.
```

---

## [B2] MÀN HÌNH CHAT CHÍNH — CHẾ ĐỘ TỐI

```
Vẽ lại đúng màn hình [B1] (bố cục, nội dung, dữ liệu giữ nguyên 100%) nhưng ở CHẾ ĐỘ TỐI của hệ thiết kế: nền #0B0F1A, cột #111827, viền #1F2937, chữ sáng. Thẻ nháp AI có viền chuyển sắc tím→xanh ngọc phát sáng nhẹ (soft glow), nhãn "✦ AI" phát sáng tinh tế. Cảm giác cao cấp, neon tiết chế, dễ nhìn ban đêm. Tỉ lệ 16:10.
```

---

## [B3] TAB "CẦN NGƯỜI" — AI CHUYỂN GIAO CHO NHÂN VIÊN

```
Vẽ màn hình chat desktop 16:10, chế độ sáng, cùng bố cục 3 cột như [B1], nhưng:
- Cột 1 đang chọn tab "Cần người 3" (huy hiệu đỏ). Danh sách 3 hội thoại, mỗi dòng có nhãn lý do màu đỏ/cam nhạt và đồng hồ SLA:
  1. Khách mới — Chat website — "Mình muốn hoàn tiền" — nhãn "Khiếu nại · còn 12 phút" (đang chọn)
  2. Anh Tuấn — Shopee — "Giao sai màu rồi shop ơi" — nhãn "Cảm xúc tiêu cực · còn 25 phút"
  3. Chị Ngọc — TikTok Shop — "Cho chị gặp người thật" — nhãn "Khách yêu cầu · còn 40 phút"
- Cột 2: đầu luồng chat có THẺ CHUYỂN GIAO nổi bật (viền cam, nền cam rất nhạt): tiêu đề "✦ AI đã chuyển hội thoại này cho bạn", lý do "Khách yêu cầu hoàn tiền — ngoài quyền tự xử lý của AI", mục "Tóm tắt" 3 gạch đầu dòng: "Khách đăng ký khoá online ngày 02/12", "Chưa vào học buổi nào", "Muốn hoàn 100% học phí"; mục "Gợi ý xử lý": "Kiểm tra chính sách hoàn tiền 7 ngày, xin số tài khoản qua cuộc gọi, không qua chat". Hai nút: "Nhận xử lý" (indigo), "Giao cho Hùng (CSKH)".
- Bên dưới là luồng chat bình thường giữa khách và AI.
- Cột 3: hồ sơ khách + mục "Chính sách liên quan" với thẻ "Hoàn tiền trong 7 ngày nếu chưa học".
```

---

## [B4] NGĂN KÉO "VÌ SAO AI TRẢ LỜI VẬY"

```
Vẽ màn hình chat desktop 16:10 như [B1], có một NGĂN KÉO trượt từ phải (rộng ~420px, đổ bóng, nền trắng) che cột 3, tiêu đề "✦ Chi tiết lượt AI xử lý". Nội dung:
- Dòng đầu: "Agent: Tư vấn bán hàng · Ý định: Hỏi giá · Độ tự tin 92%".
- Thanh trạng thái 4 bước nằm ngang có dấu tích: "Phân loại" → "Tra tri thức" → "Soạn trả lời" → "Kiểm duyệt an toàn".
- Mục "Nguồn tri thức đã dùng": 2 thẻ tài liệu "Bảng học phí 2026.pdf · trang 2" và "Lịch khai giảng Q1".
- Mục "Kiểm duyệt an toàn": danh sách tích xanh "Không hứa giá ngoài bảng giá", "Không chứa thông tin nhạy cảm", "Trong giờ cho phép gửi", "Đúng giọng thương hiệu".
- Mục "Công cụ AI đã gọi": "Tra hồ sơ khách", "Tra lịch khai giảng".
- Chân ngăn kéo: "Model: Claude · 1.240 token · 1,8 giây" chữ nhỏ xám; nút "Báo AI trả lời sai".
```

---

## [B5] CÀI ĐẶT AI — MỨC TỰ CHỦ THEO KÊNH

```
Vẽ trang "Cài đặt AI" desktop 16:10, chế độ sáng. Thanh bên trái như [B1], mục "Cài đặt AI" đang chọn. Menu con bên trái trang: "Mức tự chủ" (đang chọn), "Kho tri thức", "Giọng thương hiệu", "Giờ hoạt động", "Danh sách cấm", "Chất lượng AI".
Nội dung chính:
- Tiêu đề "Mức tự chủ của AI", mô tả "Chọn mức AI được tự gửi tin cho từng kênh và từng loại câu hỏi."
- Chú giải 3 mức dạng 3 thẻ ngang: "Gợi ý — AI soạn nháp, người bấm gửi" (xám), "Tự gửi có điều kiện — gửi khi độ tự tin ≥ 85%" (tím nhạt), "Tự gửi hoàn toàn — trừ danh sách cấm" (tím đậm, có khoá nhỏ "Cần đạt chất lượng ≥ 90%").
- BẢNG MA TRẬN: cột là loại câu hỏi "Hỏi giá", "Tư vấn", "Đặt lịch", "Chốt đơn", "Khiếu nại"; hàng là kênh có icon màu: Zalo cá nhân, Zalo OA, Messenger, Instagram, Chat website, TikTok Shop, Shopee. Mỗi ô là một viên chọn mức (pill) màu theo mức. Cột "Khiếu nại" toàn bộ là "Gợi ý" có biểu tượng khoá. Hàng "Zalo cá nhân" toàn bộ là "Gợi ý".
- Thanh trượt "Ngưỡng độ tự tin: 85%".
- Thẻ bên phải "Chất lượng AI tuần này": vòng tròn "91% đạt", dòng "412 tình huống kiểm thử", "Lần chạy gần nhất: 07/12/2026".
- Nút "Lưu thay đổi" góc phải trên.
```

---

## [B6] TRANG KÊNH — KẾT NỐI NỀN TẢNG & MÃ NHÚNG WEB CHAT

```
Vẽ trang "Kênh kết nối" desktop 16:10, chế độ sáng.
- Tiêu đề "Kênh kết nối", nút "+ Thêm kênh".
- Lưới thẻ 4 cột, mỗi thẻ: logo kênh lớn màu thương hiệu, tên tài khoản, chấm trạng thái, số liệu nhỏ:
  Zalo cá nhân "Lan Mỹ Phẩm" · ● Đang hoạt động · "3 nick"
  Zalo OA "TAKI Academy" · ● Đang hoạt động
  Messenger "TAKI Academy" · ● Đang hoạt động
  Instagram "@taki.academy" · ● Đang hoạt động
  TikTok Shop "TAKI Store" · ● Chờ duyệt (màu vàng)
  Shopee "TAKI Official" · ○ Chưa kết nối (nút "Kết nối")
  WhatsApp · ○ Chưa kết nối
  Chat website "taki.vn" · ● Đang hoạt động
- Bên dưới: thẻ lớn "Chat trên website" chia đôi: trái là ô mã nguồn nền tối hiển thị đoạn script nhúng (chữ mã màu dịu) và nút "Sao chép mã"; phải là bản xem trước nút chat tròn màu indigo ở góc một trang web mẫu, và các tuỳ chỉnh: "Màu chủ đạo", "Lời chào: Chào anh chị, TAKI có thể giúp gì ạ?", công tắc "Xác minh khách đã đăng nhập".
```

---

## [B7] ỨNG DỤNG ĐIỆN THOẠI (PWA) — 3 MÀN CẠNH NHAU

```
Vẽ 3 màn hình điện thoại đặt cạnh nhau trên nền xám rất nhạt, khung iPhone mỏng, chế độ sáng, cùng hệ thiết kế:
1. "Hội thoại": thanh tìm kiếm, chip kênh cuộn ngang, 3 tab "✦ AI xử lý · Cần người 3 · Xong", danh sách 6 hội thoại như [B1]; thanh điều hướng dưới: Chat, Khách hàng, Báo cáo, Tôi.
2. "Khung chat Chị Lan": header gọn có huy hiệu Messenger; luồng tin; THẺ NHÁP AI viền chuyển sắc với nút lớn dễ bấm "Gửi" "Sửa" "Bỏ"; ô nhập.
3. "Hồ sơ khách" dạng bảng trượt từ dưới lên (bottom sheet): điểm lead 82, kênh liên hệ, các nút Trợ lý AI dạng lưới 2 cột.
Chữ đủ lớn, ngón tay dễ bấm, sang và gọn.
```

---

## [B8] KHUNG CHAT TRÊN WEBSITE (WIDGET KHÁCH THẤY)

```
Vẽ một trang web bán khoá học "TAKI Academy" (mờ nhẹ phía sau, tiêu đề lớn "Ứng dụng AI cho chủ doanh nghiệp") với KHUNG CHAT mở ở góc phải dưới (rộng ~380px, bo góc 20px, đổ bóng mềm):
- Header indigo: logo TAKI, "TAKI Academy", dòng phụ "Thường trả lời trong vài phút", chấm xanh.
- Tin chào: "Chào anh chị 👋 TAKI có thể giúp gì ạ?"
- 3 nút gợi ý nhanh dạng chip: "Xem học phí", "Lịch khai giảng", "Nói chuyện với tư vấn viên".
- Một lượt hỏi đáp: khách "Học online được không ạ?"; trả lời "Dạ được ạ, lớp online học qua Zoom tối thứ 3 và thứ 5. Anh chị để lại số điện thoại để em gửi lịch chi tiết nhé!" với nhãn nhỏ "✦ Trợ lý AI".
- Ô nhập "Nhập tin nhắn…", nút gửi, dòng chữ rất nhỏ "Cuộc trò chuyện có trợ lý AI hỗ trợ".
- Nút tròn chat indigo ở góc dưới.
```

---

## [B9] BÁO CÁO — HIỆU QUẢ KÊNH & AI

```
Vẽ trang "Báo cáo" desktop 16:10, chế độ sáng, gọn và sang như dashboard SaaS cao cấp.
- Hàng 4 thẻ chỉ số: "Hội thoại hôm nay 1.284", "AI tự xử lý 68%", "Thời gian phản hồi đầu 42 giây", "Đơn chốt từ chat 37".
- Biểu đồ cột chồng "Hội thoại theo kênh — 7 ngày" với màu thương hiệu từng kênh (Zalo, Messenger, Instagram, TikTok Shop, Shopee, Web).
- Biểu đồ đường "Tỉ lệ AI tự xử lý" đi lên từ 41% đến 68%, màu chuyển sắc AI.
- Bảng "Nhân viên": Mai, Hùng, Thảo — cột "Đã xử lý", "Nhận từ AI", "Phản hồi TB", "Đơn chốt".
- Thẻ "Lý do chuyển người nhiều nhất": thanh ngang "Khiếu nại", "Hỏi ngoài tri thức", "Khách yêu cầu", "Cảm xúc tiêu cực".
Số liệu là dữ liệu mẫu minh hoạ.
```

---

## [C] MẸO LẤY KẾT QUẢ ĐẸP NHẤT

- Muốn nét hơn: thêm *"render ở độ phân giải cao nhất, chữ sắc nét, không nhoè"*.
- Muốn ra phong cách Dribbble để thuyết trình: thêm *"đặt màn hình nghiêng nhẹ trên nền gradient indigo nhạt, có bóng đổ, kiểu ảnh giới thiệu sản phẩm"* — chỉ dùng cho slide, không dùng làm bản thiết kế cho lập trình viên.
- Muốn bản cho lập trình viên dựng: yêu cầu *"vẽ thẳng, không phối cảnh, giống ảnh chụp màn hình 1440×900"*.
- Sau khi có ảnh ưng ý, gửi ảnh đó kèm file `01-MASTER-PROMPT-DAC-TA-GHEP-PHAN-MEM.md` cho Claude Code để dựng giao diện thật trên Vue 3 + Vuetify của ZL CRM.
