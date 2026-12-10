# Báo cáo tinh gọn TAKI OmniChat · 09/12/2026

Nhánh `tinh-gon`, **chưa push**. 19 commit từ `5278959` (lô 1a) tới `810eec5` (lô 5a).
Mục tiêu Sếp chốt: gom chat mọi kênh về một nơi, một não AI, chỉ giữ **Chat · Flow · Não · AI Agent chat · CRM nhỏ**, giao diện theo 12 ảnh B1–B9 (`docs/design/ui/`).

## 1. Kết luận

- Giao diện đã theo đủ 12 ảnh: màn Chat 3 cột (B1–B4), Cài đặt AI (B5), Kênh kết nối (B6), điện thoại (B7), khung chat website ở dạng xem trước (B8), Báo cáo (B9). Có chế độ sáng và tối.
- Phần thừa đã cắt (lô 1): nền marketing `apps/agent`, các trang và module không thuộc 5 khối.
- Mới thêm phần chạy thật tới não AI: **Giọng thương hiệu** (Cài đặt AI → não AI) và **Báo cáo số thật** (API mới).
- AI **chưa chạy với tài khoản thật lần nào**: thiếu key Claude, Zalo chưa quét QR, Chatwoot chưa có admin. Đây là việc của Sếp (mục 4).

## 2. Đã làm theo lô

| Lô | Commit | Nội dung |
|---|---|---|
| 1a, 1b | `5278959`, `df0bbf3` | Tách não AI ra `apps/brain`; bỏ `apps/agent` marketing; cắt trang và module thừa |
| 2 → 2e | `3fa559e` … `0dce1c8` | Nền thiết kế (màu, phông Be Vietnam Pro cục bộ, sáng/tối); vỏ thanh icon trái; màn Chat B1; thẻ chuyển người B3 + giao việc; ngăn "Vì sao AI trả lời vậy" B4; seed demo |
| 3a | `6325e6b` | Cài đặt AI theo B5 (menu riêng, mức tự chủ theo kênh × loại câu hỏi, chất lượng AI); Kho tri thức nằm trong Cài đặt AI; Kênh kết nối theo B6 |
| 3b | `e2c4053` | Giọng thương hiệu: CSDL → hợp đồng → não AI. Chỉ là văn phong, không phải nguồn sự thật (giá ghi trong giọng vẫn bị chặn) |
| 4a | `5332900` | Báo cáo B9 bằng số thật: hội thoại theo kênh, tỉ lệ AI tự xử lý, phản hồi đầu, đơn chốt từ chat, nhân viên, lý do chuyển người. Có mục "Cách tính" |
| 4b | `2c8d290` | Điện thoại B7: dùng chung logic bản máy tính, khung chat toàn màn, tấm Hồ sơ khách; tin lúc mất mạng tự gửi lại; PWA mang tên TAKI OmniChat |
| 4c | `10d538f` | Khung xem trước chat website B8 + `docs/guides/CHAT-WEB-WIDGET.md` |
| 5a | `810eec5` | Bỏ tên ZaloCRM còn lộ ra người dùng (trang đăng nhập…). Dòng ghi công Apache 2.0 vẫn giữ ở Báo cáo + NOTICE |
| demo | `6ee6116` | Link demo một chạm `/demo` và nút "Vào thử" (chỉ máy local, tắt ở production) |
| sửa | `66c9d63` | Hàng lọc kênh có mũi tên + lăn chuột; tab AI không còn khuất chữ |
| 6 | `40161dd` | Vòng học: bảng `ai_feedback`; gắn tin nhân viên gửi với nháp AI (nguyên văn / sửa ít / viết lại, đo mức sửa); bấm Bỏ hỏi lý do (4 nút); "Báo sai" vào vòng học; khối "Nháp AI: nhân viên dùng thế nào" ở Báo cáo (chủ, quản trị) |
| 9 | `31321ca` | Tổng quan quản trị `/admin` (chỉ chủ, quản trị): hàng cảnh báo bấm tới chỗ xử lý (kênh mất kết nối, tin gửi lỗi, việc quá hạn, khách bực, chi phí sát trần, nháp bị bỏ nhiều, báo sai, AI tắt hoặc chạy bóng); 7 khối: sức khoẻ kênh, chất lượng AI + lần bị chốt chặn theo luật, chi phí AI theo ngày và loại, đội ngũ, khách và đơn, vòng học theo ngày, nhật ký thay đổi não. API `GET /admin/overview` |
| 7a | `3dc3cc8` | Bộ não biết học, CÓ DUYỆT (Sếp chốt 09/12): bảng `ai_lessons`; đề xuất tự rút từ vòng học (nháp bị sửa đáng kể → câu mẫu; bỏ / báo sai CÓ ghi chú → điều cần nhớ), ẩn danh trước khi lưu, bỏ trùng; Cài đặt AI → "Bài học của AI" để duyệt (sửa chữ được), bỏ, gỡ, tự thêm. Chỉ bài đã duyệt vào não: điều cần nhớ ở phần prompt dùng chung, tối đa 3 câu mẫu đúng loại câu hỏi mỗi lượt. Không phải nguồn sự thật: giá trong câu mẫu vẫn bị lớp kiểm tra chặn |
| 7b | `6f2020e` | Trí nhớ theo khách (Sếp chốt "Bật nhớ" 09/12): bộ phân loại của não AI rút 0–3 điều khách TỰ KỂ mỗi lượt (ngành, quy mô, nhu cầu, khoá quan tâm…), ZL CRM lưu vào hồ sơ gốc (bảng `contact_memories`, chống trùng, tối đa 30 điều), 10 điều mới nhất vào ngữ cảnh AI. Lọc SĐT, email, số tài khoản, chỗ đã che ở cả hai đầu; chat nhóm không nhớ. Hồ sơ khách có thẻ "AI nhớ về khách" (xoá từng điều / xoá hết, xoá thật, có nhật ký). Cài đặt AI có công tắc "Nhớ khách" (mặc định bật) |
| 8 | `1efc694` | Trợ lý tổng kết gửi trong app (Sếp chốt "gửi app" 09/12, không Telegram): bản tin sáng 08:00 (hôm qua), chiều 18:00 (hôm nay), tuần 08:00 thứ Hai (so tuần trước). Số lấy từ Tổng quan quản trị bằng khuôn cố định, không gọi AI viết nên không bịa số, không tốn tiền. Lịch quét 10 phút/lần, máy tắt đúng giờ thì bật lại vẫn tạo bù; mỗi (tổ chức, loại, ngày) một bản (bảng `ai_digests`). Chủ và quản trị thấy trên chuông thông báo, trang /ban-tin có nút tạo ngay. Mục "Cần để ý" bấm được tới chỗ xử lý |
| 10 | `7614b76` | Chat website qua Chatwoot chạy thật trên máy (Sếp cho làm 09/12): Chatwoot 4.20.3 cổng 3100, hàng đợi riêng 6390, Gateway, não AI (model giả). Thử trọn vòng widget → OmniChat → nháp AI → Gửi → khách nhận. Sửa 5 lỗi chỉ lộ ra khi chạy thật (docs/guides/CHAT-WEB-WIDGET.md mục 4): tin Chatwoot không tới não AI; tin mẫu Chatwoot tính là nhân viên; lộ tên tài khoản quản trị với khách (nay bot "TAKI Academy" / "✦ Trợ lý AI"); gửi nguyên văn nháp làm AI im 30 phút; mất tin khách bấm nút gợi ý. Nút gợi ý đã nhận được, CHƯA tự gửi tin chào kèm nút (chờ Sếp duyệt chữ) |
| 10b | `6d7a73f` | Tin chào kèm 3 nút (Sếp duyệt chữ 09/12): khách mở khung chat → "Chào anh chị 👋 TAKI có thể giúp gì ạ?" + Xem học phí · Lịch khai giảng · Nói chuyện với tư vấn viên. Nút tư vấn viên → chuyển người ngay, không gọi model. Công tắc ở Kênh kết nối (mặc định bật). Tin chào không tạo hội thoại rỗng trong OmniChat |
| 11 | `6245bed` | Xưởng DNA cho từng doanh nghiệp (Sếp duyệt 09/12): Cài đặt AI → "DNA doanh nghiệp", 8 mục (tên thương hiệu, một câu bán gì cho ai, giới thiệu, khách hàng, sản phẩm, giọng nói, chính sách, điều cấm nói). Chủ dán giới thiệu → AI soạn các mục CHƯA duyệt từ giới thiệu + Kho tri thức (không bịa, thiếu thì để trống) → sửa, duyệt TỪNG mục (sửa chữ thì về chưa duyệt) → CHỦ kích hoạt thành phiên bản mới (bảng `ai_dna_versions`, bản cũ lưu trữ). Kích hoạt tắt mọi ô tự gửi; muốn bật lại phải chạy bóng đủ 7 ngày / 10 lượt và eval đạt, cả hai tính SAU mốc kích hoạt. Tổ chức có DNA: luật nền, bộ phân loại, câu nhận là AI, Trợ lý nhân viên đổi sang tên thương hiệu đó; không nạp `taki-dna` và kịch bản bán hàng riêng của TAKI. Chưa có DNA → y như cũ (chữ TAKI không đổi một ký tự, khoá eval giữ nguyên). Thử trọn vòng trên máy: AI soạn → duyệt → kích hoạt → khách nhắn widget → nháp "trợ lý AI của Spa Hoa Mai"; xong trả dữ liệu demo về như cũ |
| Gộp 1 | `e69e4d0` | Gộp hộp thư web vào OmniChat bước 1 (Sếp duyệt 09/12): Kênh kết nối → Thêm kênh → form "Chat trên website" (tên, địa chỉ website, lời chào, màu) tạo kênh NGAY TRONG OmniChat (CRM `POST /api/v1/channels/webchat` → Gateway `POST /chatwoot/inboxes/web` → hộp thư ẩn) rồi tự đồng bộ, hiện mã nhúng. Mã nhúng và widget đi qua địa chỉ OmniChat (`WIDGET_PUBLIC_URL`; dev: proxy Vite, chạy thật: `infra/chatwoot/omnichat-app-widget.caddy`). Giao diện bỏ hết đường dẫn localhost:3100 và chữ "Chatwoot". Thử trên máy: tạo kênh từ giao diện, widget tải qua 5310, khách nhắn → nháp AI → gửi → khách nhận qua kết nối thời gian thực; kênh thử đã xoá |
| Gộp 2 | `b3a0eac` | Nút "Kết nối Facebook" ngay trong OmniChat (Sếp chọn dựng giả lập trước, 09/12): đăng nhập Facebook bằng app Meta chung → chọn Trang → nối thành hộp thư Messenger (Trang có Instagram liên kết nhận luôn tin Instagram). Token Facebook chỉ ở Gateway (bộ nhớ 10 phút, gắn tổ chức, dùng một lần). `META_CONNECT=off/mock/live`, giả lập tự tắt ở production. Thử trên máy chế độ giả lập: bấm nút → 2 Trang giả → nối → thẻ Messenger mới hiện; kênh giả đã xoá. Chạy thật cần app Meta + tester, xem `docs/guides/KET-NOI-FACEBOOK.md` |
| Gộp 3 | `2e1f20c` | Sếp duyệt 10/12. (1) **Chỉnh khung chat** ngay trong OmniChat: tên, website, màu, lời chào, câu phụ, "thường trả lời trong…", giờ làm việc giờ Việt Nam (ngày mở + một khung giờ chung) và tin tự động ngoài giờ. (2) **Gỡ kênh** chat web / Messenger / Instagram: hộp xác nhận ghi rõ không hoàn tác; hộp thư ẩn bị xoá, kênh chuyển "Ngừng dùng", hội thoại cũ giữ nguyên trong OmniChat. (3) **Kết nối lại** Trang Facebook khi Meta đòi đăng nhập lại, ngay trên thẻ kênh. Thử trên máy: lưu khung chat vào hộp thư "Website TAKI" thật (đã kiểm 7 ngày, múi giờ, tin ngoài giờ, rồi trả về như gốc); Trang giả lập cần kết nối lại → bấm → hết cảnh báo → gỡ kênh. Lỗi tìm được khi thử: hộp thư ẩn báo 500 nếu gửi `channel.type` lúc sửa, đã bỏ |
| Sửa mốc chờ | (commit này) | Lần gọi đầu tới hộp thư ẩn có thể quá 15 giây → CRM báo nhầm "phản hồi chậm" dù Gateway vẫn nhận được. Nay CRM chờ Gateway 25 giây (Gateway chờ hộp thư ẩn 20 giây), các thao tác kênh trên giao diện chờ 60 giây (tạo kênh = 2 lượt gọi). Có test giữ thứ tự 20 < 25 < 60 |

## 3. Kiểm thử lần cuối (09/12/2026)

| Phần | Kết quả |
|---|---|
| `apps/crm/backend` | 859/859 đạt, `tsc` sạch |
| `apps/brain` (não AI) | 271 đạt, 3 bỏ qua (cần Redis thật) |
| `packages/channel-sdk` | 109/109 |
| `apps/gateway` | 38/38 |
| `packages/adapters/chatwoot` | 25/25 |
| `apps/crm/frontend` | `vue-tsc` sạch, `npm run build` đạt; kiểm bằng trình duyệt ở 1440×900 và 375×812, sáng và tối |

Ghi chú: 1 test `profile-media` chập chờn khi chạy cả bộ song song (chạy riêng 3 lần đều đạt, chạy lại cả bộ đạt). 1 test `assist` hỏng sau nửa đêm do phụ thuộc giờ thật, đã sửa trong lô 3b.

## 4. Việc chỉ Sếp làm được (để bật thật)

1. **Key Claude**: đã tạo sẵn `apps/brain/.env` (không commit), Sếp dán key vào dòng `TAKI_CLAUDE_API_KEY=`, không dán vào chat. Cùng lúc cần đặt `OPC_INTERNAL_TOKEN` (giống ở backend) và một Redis riêng cho `CHANNEL_BUS_REDIS_URL` (không dùng Redis cổng 6380 của ZL CRM bản dmman).
2. **Quét QR Zalo** cho nick bán hàng.
3. **Tạo admin Chatwoot**, rồi đặt widget theo `docs/guides/CHAT-WEB-WIDGET.md`.
4. **Nộp duyệt Meta** (Messenger + Instagram) theo `docs/guides/META-NOP-DUYET.md`.
5. **Đổi key `zcrm_…` và JWT đã lộ** từ trước.
6. **Làm rõ giấy phép ZL CRM** (Apache 2.0 hay AGPL-3.0) theo `docs/GIAY-PHEP-ZL-CRM.md`, trước khi bán cho doanh nghiệp khác.
7. **Mở địa chỉ chat công khai** ra internet (chỉ các đường dẫn widget, ADR 0003).
8. **Chốt bảng giá**: Kho tri thức demo để trống bảng giá có chủ đích; AI sẽ chặn mọi câu có giá cho tới khi có bảng giá thật.

## 5. Khoảng trống còn lại (đã biết, chưa làm)

| Chỗ | Vì sao chưa làm | Cách làm |
|---|---|---|
| Nhãn "✦ Trợ lý AI" riêng trong widget website | Mọi tin gửi qua một token Chatwoot; cần Chatwoot chạy thật để thử | Thêm `origin` vào `SendRequest`, token Agent Bot riêng cho tin AI |
| 3 nút gợi ý trong widget (B8) | Cần kiểu tin `input_select` và nội dung Sếp duyệt | Như trên, sau khi có Chatwoot |
| Service worker PWA | Tắt từ gốc vì `vite-plugin-pwa` chưa hợp Vite 8 | Cài lên màn hình chính vẫn được (manifest + biểu tượng); chế độ offline đầy đủ chờ plugin |
| Lịch hẹn trên thanh dưới điện thoại | B7 chỉ có 4 mục (Chat, Khách hàng, Báo cáo, Tôi) | Vẫn đặt lịch được trong tấm Hồ sơ khách → Trợ lý AI |
| AI nháp cũ `ai/auto-reply` | Đã có cơ chế "mỗi tin khách chỉ một AI lo" (GĐ3 bước 13), chọn ở Cài đặt AI theo từng nick Zalo | Xoá hẳn AI cũ khi não mới chạy thật ổn qua chạy bóng |
| DNA: chi phí lần "AI soạn" chưa tính vào trần chi tiêu ngày | Trần ngày đọc `agent_runs`, mà bảng này bắt buộc có hội thoại; lần soạn DNA không thuộc hội thoại nào | Chặn 5 lần/giờ mỗi tổ chức; tiền ghi ở nhật ký `ai_dna_update`. Muốn tính vào trần: cho `agent_runs.conversation_id` được rỗng |
| DNA: kịch bản bán hàng theo ngành | Tổ chức có DNA riêng chỉ dùng DNA + Kho tri thức, chưa có skill bán hàng riêng | Lô 12: mẫu ngành (chờ Sếp chọn 2 ngành) |
| DNA: AI chưa đọc thẳng website, fanpage | Chủ dán chữ vào ô giới thiệu; tải trang về cần chống SSRF và xin quyền đọc fanpage | Thêm bước tải trang công khai qua `safe-fetch` sẵn có |
| Báo cáo: "Phản hồi TB" của nhân viên | Là **trung vị** (ít bị vài ca để quá đêm kéo lệch), không phải trung bình cộng | Ghi rõ ở mục "Cách tính" trên trang |

## 6. Chạy bản demo trên máy

- Backend cổng 3300, frontend cổng 5310, CSDL Docker `omnichat-demo-db` cổng 5610.
- Nạp lại dữ liệu mẫu (chỉ chạy được trên CSDL có chữ `demo`): `cd apps/crm/backend && npx tsx --env-file=.env src/dev/seed-demo-cli.ts`.
- Tài khoản demo ở `DEMO-LOCAL.txt` (không commit).
- Vào thẳng không mật khẩu: http://localhost:5310/demo (cần `DEMO_AUTOLOGIN_PHONE` trong `apps/crm/backend/.env`; chỉ nhận yêu cầu từ chính máy).
