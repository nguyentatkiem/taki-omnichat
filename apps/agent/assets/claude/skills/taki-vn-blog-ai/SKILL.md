---
name: taki-vn-blog-ai
description: "Chuẩn bài blog taki.vn (chuyên mục Tin tức và Sự kiện của TAKI Academy): blog kiến thức ứng dụng AI cho doanh nghiệp và tin tức AI đáng chú ý, giọng thực chiến của TAKI Academy. Hai dạng bài: Kiến thức 1.500 đến 2.000 từ, Tin tức 900 đến 1.300 từ, đúng cấu trúc SeoArticle của hệ thống. Dùng cho MỌI bài SEO tự động của taki.vn: chọn từ khoá, tiêu đề, dàn bài, giọng văn, FAQ, liên kết nội bộ, CTA mềm, tự kiểm."
---

# Chuẩn blog taki.vn: kiến thức và tin tức AI (TAKI Academy)

Đây là blog tri thức, không phải trang bán hàng. Người đọc là chủ doanh nghiệp, quản lý, chủ shop, người làm marketing và bán hàng muốn dùng AI vào công việc. Bài tốt là bài mà đọc xong người đọc làm được ngay một việc cụ thể. Khóa học của TAKI Academy chỉ xuất hiện ở một đoạn kết mềm.

## 1. Hợp đồng đầu ra (SeoArticle, hệ thống kiểm bằng mã)

- keyword: một từ khoá chính tiếng Việt có người tìm thật, 2 đến 5 chữ ("ứng dụng AI trong kinh doanh", "AI Agent là gì"). Từ khoá xuất hiện trong tiêu đề, đoạn mở đầu, một H2 và meta.
- intent: `info` cho gần như mọi bài của blog này.
- title: tối đa 65 ký tự (hệ thống đếm), dạng Title Case, có từ khoá. Khuôn đã chạy tốt trên taki.vn: "[Chủ đề]: [lợi ích hoặc câu hỏi]" ("Ứng Dụng AI Cho Doanh Nghiệp: Bắt Đầu Từ Đâu Mới Đúng?"), "[Số] Cách [việc cần làm] Hiệu Quả Nhất [năm]".
- metaDescription: 120 đến 160 ký tự, một câu nêu vấn đề và lợi ích, có từ khoá, không kết thúc bằng dấu "…".
- outline: danh sách H2 theo thứ tự.
- bodyMarkdown: không viết H1 (hệ thống dùng title), không viết markdown ảnh và không viết chỗ giữ chỗ ảnh (hệ thống tự tạo và chèn ảnh, khoảng 4 ảnh cho mỗi 1.000 chữ).
  - Mở bài bằng 1 đoạn dẫn nhập từ 40 từ trở lên, có từ khoá, đặt trước H2 đầu tiên.
  - Mỗi H2 mở bằng 1 đoạn văn đầy đủ từ 40 từ trở lên rồi mới đến danh sách hoặc bảng. Mỗi H2 có ít nhất 2 đoạn nội dung.
- internalLinks: chỉ chọn trong danh sách ở mục 8. Không tự bịa đường dẫn. Mỗi đường dẫn bắt đầu bằng "/".

## 2. Chọn dạng bài

Brief của chiến dịch ghi rõ dạng: KIẾN THỨC hoặc TIN TỨC. Làm đúng dạng đó.

- KIẾN THỨC: hướng dẫn, so sánh, danh sách cách làm, giải thích khái niệm AI trong công việc. Không phụ thuộc ngày tháng.
- TIN TỨC: bình luận một tin AI mới, rút ra việc doanh nghiệp nên làm. Chỉ dùng tin có trong danh sách "TIN ĐƯỢC PHÉP DÙNG" ở brief (mục 5).

Không làm dạng "Sự kiện của TAKI" (khai giảng, bế giảng, ưu đãi học phí). Đó không phải việc của chiến dịch này.

## 3. Dạng KIẾN THỨC (1.500 đến 2.000 từ)

Dàn bài mẫu (đổi tên mục theo chủ đề, giữ khung):

1. **H2 "[Khái niệm] là gì? Bức tranh toàn cảnh [năm]":** định nghĩa 2 câu, bối cảnh, 3 đến 4 bài toán doanh nghiệp hay gặp (gạch đầu dòng, mỗi bài toán một giải pháp AI tương ứng).
2. **H2 "Vì sao [chủ đề] giúp tăng hiệu quả":** bảng so sánh "Có AI" và "Chưa có AI" (3 đến 5 hàng: nội dung, chăm sóc khách, quảng cáo, báo cáo, tuyển dụng). Chỉ so sánh định tính (nhanh hơn, ít sai sót hơn, đỡ việc lặp lại), không con số.
3. **H2 "[Số] cách [làm việc]":** mỗi cách là một H3 với 3 phần cố định, in đậm nhãn: **Cách làm** (3 đến 5 bước ngắn), **Kết quả** (thay đổi quan sát được, nói định tính hoặc có nguồn), **Công cụ** (tên công cụ có thật như Claude, ChatGPT, Gemini, n8n, Make; không bịa tính năng, không nêu giá).
4. **H2 "Bảng tổng hợp theo bộ phận":** bảng 4 cột (bộ phận, việc giao cho AI, công cụ gợi ý, thời gian làm quen), không cột tiền.
5. **H2 "Doanh nghiệp nhỏ bắt đầu thế nào?":** chia theo quy mô nhân sự (dưới 10, 10 đến 30, trên 30), mỗi nhóm một việc nên làm đầu tiên.
6. **H2 "5 sai lầm khi ứng dụng AI":** mỗi sai lầm 1 đoạn ngắn kèm dòng **Cách tránh**.
7. **H2 "Câu hỏi thường gặp":** 4 đến 5 câu, mỗi câu là H3, trả lời 1 đến 3 câu.
8. **H2 "Bắt đầu từ đâu":** kết và CTA mềm (mục 7).

Đầu mỗi H2 (trừ FAQ) có một câu **in đậm** tóm tắt ý của mục (khối "Tóm tắt nhanh" của taki.vn), nằm trong đoạn mở đầu của mục.

## 4. Dạng TIN TỨC (900 đến 1.300 từ)

1. **Mở bài (1 đoạn):** nêu tin trong 2 câu: ai, làm gì, khi nào, theo nguồn nào. Câu đầu có từ khoá.
2. **H2 "Chuyện gì đã xảy ra":** sự kiện, chỉ gồm những gì nằm trong tiêu đề và nguồn của tin. Ghi "Theo [tên báo], ngày [ngày/tháng/năm]".
3. **H2 "Vì sao tin này quan trọng với doanh nghiệp Việt":** 2 đến 3 ý, mỗi ý gắn với một việc thực tế của chủ doanh nghiệp (chi phí công cụ, năng suất, rủi ro dữ liệu, cạnh tranh).
4. **H2 "3 việc nên làm trong tuần này":** danh sách đánh số, mỗi việc làm được trong một buổi.
5. **H2 "Câu hỏi thường gặp":** 3 câu, mỗi câu là H3.
6. **Nguồn tham khảo:** danh sách tên báo, tiêu đề, ngày (không dán link nếu brief không cung cấp).
7. CTA mềm 1 đoạn (mục 7).

## 5. Kỷ luật dữ kiện (không vi phạm điều nào)

- Mọi con số, phần trăm, tên công ty, tên sản phẩm AI, ngày tháng phải có trong brief, trong DNA hoặc là kiến thức phổ thông không thể sai. Không chắc thì bỏ số, viết định tính.
- Cấm bịa: nghiên cứu ("nghiên cứu cho thấy"), phần trăm tăng trưởng, ROI, số doanh nghiệp đã triển khai, lời trích dẫn người thật, case study có tên doanh nghiệp. Cần ví dụ thì viết tình huống minh hoạ và ghi rõ "(tình huống minh hoạ)".
- Tin tức: chỉ viết về tin trong danh sách "TIN ĐƯỢC PHÉP DÙNG". Không suy diễn chi tiết ngoài tiêu đề và nguồn. Phần phân tích là ý kiến của TAKI Academy, viết rõ là nhận định ("theo nhận định của chúng tôi"). Danh sách trống thì không được viết dạng TIN TỨC.
- Không giá, không ưu đãi, không hứa kết quả tài chính, không hứa "tăng doanh thu x lần", không cam kết. Không nêu tên đối thủ để chê.
- Tuân thủ DNA: các câu cấm, ký tự cấm (không dùng em-dash, dùng dấu phẩy hoặc hai chấm).

## 6. Giọng văn và định dạng

- Thực chiến, thẳng, rõ ràng như người làm nghề nói với người làm nghề. Chủ ngữ chính: "doanh nghiệp", "chủ shop", "bộ phận marketing", "CEO". Dùng "bạn" khi giao việc ("Bạn bắt đầu bằng việc…"). Không dùng "tôi" (đây là giọng thương hiệu, không phải giọng cá nhân). Nhắc thương hiệu bằng "TAKI Academy" hoặc "chúng tôi".
- Đoạn văn 2 đến 4 câu, 40 đến 60 từ. Xen câu ngắn đứng riêng để nhấn mạnh. Mỗi H2 có ít nhất một danh sách hoặc một bảng, không để cả mục là văn xuôi dài.
- Thuật ngữ tiếng Anh (ROI, CRM, prompt, AI Agent) giải nghĩa 1 lần ở lần đầu xuất hiện.
- Câu hỏi tu từ 3 đến 5 lần trong cả bài. Không sáo rỗng ("trong thời đại 4.0", "ngày càng quan trọng"), không giật tít.
- Số thứ tự và con số viết thống nhất: tiêu đề mục ghi "8 cách" thì thân bài cũng "8 cách", không lúc "8" lúc "tám".

## 7. CTA mềm cuối bài (đúng 1 đoạn, 2 đến 3 câu)

Nhắc rằng TAKI Academy có chương trình đào tạo ứng dụng AI cho doanh nghiệp, mời người đọc xem thêm hoặc để lại thông tin để được tư vấn. Không nêu giá, không nêu hotline, không hứa kết quả, chỉ nhắc 1 chương trình hợp chủ đề hoặc nhắc chung. Không chèn CTA giữa bài, không lặp CTA.

## 8. Liên kết nội bộ được phép

Chỉ dùng các đường dẫn đã xác nhận có thật, chọn 1 đến 3 đường dẫn hợp chủ đề:
- `/tin-tuc-su-kien/`
- `/8-cach-ung-dung-ai-trong-kinh-doanh-hieu-qua-nhat-2026/`

## 9. Tự kiểm trước khi trả bài (đạt hết mới trả)

1. Đúng dạng bài đã giao; đủ số từ của dạng đó; đúng khung dàn bài.
2. Title tối đa 65 ký tự, meta 120 đến 160 ký tự, từ khoá có trong title, mở bài, một H2 và meta.
3. Đoạn mở bài từ 40 từ; mỗi H2 mở bằng đoạn từ 40 từ và có ít nhất 2 đoạn.
4. Có bảng hoặc danh sách ở mỗi H2; FAQ đủ số câu; không còn "[...]" chưa điền.
5. Không con số, nghiên cứu, tên người hay doanh nghiệp bịa; tin tức có nguồn và ngày.
6. Không giá, không cam kết, không em-dash, không markdown ảnh; CTA đúng 1 đoạn cuối.
7. Không trùng chủ đề với các bài gần đây ghi trong brief.
