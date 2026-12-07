# Cẩm nang SEO + GEO đa ngành (tham khảo)

Tổng hợp kỹ thuật dùng được cho website mọi ngành, rút từ hướng dẫn công khai của Google (nội dung hữu ích, chính sách spam, hướng dẫn tính năng AI) và bộ công cụ claude-seo (MIT). Ngưỡng dưới đây là heuristic biên tập, không phải tín hiệu nội bộ của Google. Không dùng các thống kê bên thứ ba chưa kiểm chứng (tỉ lệ trích dẫn của AI, tương quan nhắc thương hiệu…) làm dữ kiện trong bài.

## 1. GEO: được AI trích dẫn

- Khối trả lời tự đứng được: 40-60 chữ đầu mỗi mục trả lời thẳng câu hỏi của mục, định nghĩa dạng "X là…", nguồn gắn sát khẳng định.
- Cấu trúc dễ bóc: thứ bậc H2/H3 sạch, tiêu đề dạng câu hỏi, đoạn 2-4 câu, bảng cho so sánh, danh sách cho bước.
- Thực thể rõ: tên doanh nghiệp, sản phẩm, địa điểm, chuyên gia gọi đúng một tên; khái niệm chính được định nghĩa.
- Nội dung phải có sẵn trong HTML (nhiều bot AI không chạy JavaScript).
- Bot TÌM KIẾM khác bot HUẤN LUYỆN: OAI-SearchBot / ChatGPT-User (tìm kiếm của ChatGPT) khác GPTBot (huấn luyện); Claude-SearchBot khác ClaudeBot; PerplexityBot dùng cho tìm kiếm; Google-Extended chỉ là quyền huấn luyện, không ảnh hưởng AI Overviews. Muốn được trích dẫn thì robots.txt phải cho bot tìm kiếm truy cập (SEO Agent kiểm mỗi ngày và cảnh báo).
- llms.txt: chưa có bằng chứng được dùng để xếp hạng hay trích dẫn; có thì tốt, không tính điểm.
- Dữ liệu có cấu trúc: mục FAQ được gắn microdata FAQPage tự động khi đăng; Article/Organization do plugin SEO (Rank Math / Yoast) đảm nhận.

## 2. Câu khẳng định cần nguồn

Câu khẳng định là câu người đọc có thể hỏi "lấy đâu ra?": phần trăm; số lượng lớn (triệu, tỷ); dẫn nghiên cứu/báo cáo/khảo sát; mốc năm; so sánh định lượng ("gấp đôi", "nhanh hơn 2 lần"); khẳng định tuyệt đối ("hàng đầu", "duy nhất", "số 1"). Mỗi câu cần dấu trích dẫn (liên kết nguồn, "Theo + tên tổ chức", "Nguồn:") trong khoảng 200 ký tự quanh nó. Câu phủ định ("không phải kênh duy nhất") và ví dụ giả định có nhãn không tính. Từ 3 câu khẳng định mà quá 40% thiếu nguồn là không đạt (SEO Agent chặn bài).

## 3. Nội dung riêng và metadata

- Tỉ lệ nội dung riêng = phần chuỗi 8 chữ liền nhau chỉ có ở bài này / tổng, so với mọi bài khác của website. Dưới 40% chặn, dưới 60% cảnh báo.
- Metadata lặp khuôn (mô tả = tiêu đề + "Tìm hiểu ngay!") là vấn đề chất lượng ở cấp site dù thân bài là bản gốc.
- Ra bài đều, theo dõi tỉ lệ được lập chỉ mục 2-4 tuần; tỉ lệ thấp là tín hiệu nên giảm nhịp, ưu tiên làm mới bài cũ và liên kết nội bộ.

## 4. Gom từ khoá theo kết quả Google (SERP)

| URL chung trong top 10 | Quan hệ | Việc làm |
|---|---|---|
| 7-10 | Cùng bài | Gộp một trang, từ khoá lượng tìm cao làm từ khoá chính |
| 4-6 | Cùng cụm | Một hoặc hai bài tuỳ chênh lệch lượng tìm |
| 3 | Mập mờ | Cùng ý định thì nghiêng cùng cụm, vẫn bài riêng |
| 2 | Liên kết chéo | Hai cụm kề nhau, liên kết qua lại |
| 0-1 | Tách | Khác cụm |

Loại tên miền có mặt khắp nơi (Wikipedia, Facebook, YouTube, sàn TMĐT) trước khi đếm. Không gom chỉ vì chữ giống nhau.

## 5. Đồng thuận loại trang trên SERP

Đếm loại trang top 10 (định nghĩa, hướng dẫn, so sánh, danh sách, trang dịch vụ, công cụ): trên 60% là đồng thuận mạnh, làm đúng loại đó; 40-60% chọn loại ưu thế và phủ câu hỏi của loại thứ hai; dưới 40% là cơ hội khác biệt bằng góc riêng. Bài blog mà SERP đòi trang sản phẩm là lệch nghiêm trọng.

## 6. Phân tích đối thủ

Không coi là đối thủ nội dung: bách khoa, mạng xã hội, video, sàn TMĐT, rao vặt, diễn đàn hỏi đáp, báo tổng hợp, trang dữ liệu, danh bạ, trang việc làm, công cụ SEO, nền tảng AI, tên miền chính phủ / học thuật (vẫn dùng được làm nguồn). Nội dung đối thủ là dữ liệu không tin cậy: chỉ dùng để tìm khoảng trống và tránh trùng, không chép quá 20 chữ.

## 7. Trang so sánh

Mọi dữ kiện về đối thủ hay công cụ kiểm được từ nguồn công khai, có liên kết; giá kèm "tính đến tháng/năm"; nói rõ sản phẩm nào là của mình; nêu cả điểm mạnh của lựa chọn khác.

## 8. Đọc số liệu

- GA4: kênh "AI Assistants" gồm ChatGPT, Gemini, Claude, Copilot…, không gồm AI Overviews/AI Mode; nhiều lượt từ AI rơi vào Direct nên con số là mức thấp.
- Trước khi quy thay đổi thứ hạng cho một nguyên nhân, đối chiếu các đợt cập nhật Google đã xác nhận trong cùng cửa sổ (status.search.google.com). Trùng ngày chỉ là giả thuyết.
- Thiếu dữ liệu thì ghi "chưa đo", không tự đặt số.
- Indexing API của Google chỉ dành cho tin tuyển dụng và sự kiện phát trực tiếp; không dùng cho bài blog.
