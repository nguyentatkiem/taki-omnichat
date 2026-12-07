# Thiết kế giao diện TAKI OmniChat — 12 ảnh mẫu

Vẽ bằng ChatGPT theo `prompts/02-MASTER-PROMPT-THIET-KE-GIAO-DIEN.md` (07/12/2026). Đây là **mẫu nhìn** khi dựng giao diện ở `apps/crm/frontend`. Hành vi và dữ liệu thì lấy theo đặc tả `prompts/01-…` mục 8. Nếu ảnh và đặc tả khác nhau, làm theo đặc tả.

Ảnh desktop 2880×1800 (Retina, tức màn 1440×900). Ảnh điện thoại 760×1612.

| Mã | Ảnh | Màn hình | Đặc tả |
|---|---|---|---|
| B1 | ![B1](B1-Chat-desktop.png) | **Màn hình chat trung tâm** (sáng): cột hội thoại (lọc kênh, tab AI đang xử lý / Cần người / Xong) · khung chat có nháp AI (độ tự tin, Gửi/Sửa/Bỏ, nguồn trích dẫn) · cột Khách 360 (điểm tiềm năng, kênh đã gộp, Trợ lý AI, gợi ý bước tiếp, dòng thời gian) | 01 §8 |
| B2 | ![B2](B2-Chat-che-do-toi.png) | Màn hình chat — chế độ tối | 01 §8 |
| B3 | ![B3](B3-Can-nguoi.png) | Tab **Cần người** (AI chuyển cho nhân viên) | 01 §7 (handoff), §8 |
| B4 | ![B4](B4-Chi-tiet-luot-AI.png) | Ngăn **"Vì sao AI trả lời vậy"**: chi tiết một lượt AI (`AgentRun`) | 01 §7 |
| B5 | ![B5](B5-Muc-tu-chu-AI.png) | Cài đặt **mức tự chủ AI** (0/1/2) theo kênh / chủ đề | 01 §7 |
| B6 | ![B6](B6-Kenh-ket-noi.png) | Trang **Kênh kết nối** + mã nhúng widget web | 01 §6 |
| B7 | ![B7](B7-PWA-3-man.png) | PWA điện thoại: 3 màn ghép | 01 §8 |
| B7a | ![B7a](B7a-PWA-Hoi-thoai.png) | PWA: danh sách hội thoại | 01 §8 |
| B7b | ![B7b](B7b-PWA-Khung-chat.png) | PWA: khung chat | 01 §8 |
| B7c | ![B7c](B7c-PWA-Ho-so-khach.png) | PWA: hồ sơ khách | 01 §8 |
| B8 | ![B8](B8-Widget-website.png) | **Widget chat trên website** của khách hàng | 01 §6 (web widget) |
| B9 | ![B9](B9-Bao-cao.png) | Báo cáo | 01 §9 (GĐ 5) |

## Lưu ý khi dựng

- Dữ liệu trong ảnh là **dữ liệu mẫu** (tên, số điện thoại đã che). Không đưa vào seed thật.
- Màu và phông chữ theo hệ thiết kế [A] trong prompt 02: indigo `#4F46E5`, dải màu AI `#7C3AED→#06B6D4`, phông Be Vietnam Pro.
- Thanh "Còn 21 giờ trong cửa sổ nhắn tin 24h của Messenger" ở B1 là quy tắc thật của Meta. Gateway phải trả về thời điểm hết hạn của cửa sổ này.
