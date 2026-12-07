# Giấy phép ZL CRM — việc cần làm rõ

## Tình trạng
- `~/ZL-CRM` là bản phát triển tiếp của `dmman16pn/ZaloCRM`, ghi **Apache License 2.0** (`LICENSE`, `LICENSING.md`, `NOTICE`).
- `THIRD-PARTY-LICENSES.md` ghi nguồn gốc ý tưởng/kiến trúc từ `vuongnguyenbinh/ZaloCRM` (MIT) và `darkamenosa/openzca` (MIT).
- `NGUON-GOC.md` ghi nhận: kho `locphamnguyen/ZaloCRM` có **cùng codebase** nhưng phát hành **AGPL-3.0**; hai kho không có commit chung; quan hệ và quyền đổi giấy phép **chưa được làm rõ**.

## Vì sao quan trọng
- **Chỉ dùng nội bộ cho TAKI:** rủi ro thấp.
- **Bán hoặc cho doanh nghiệp khác dùng qua mạng:** nếu phần gốc thực ra thuộc AGPL-3.0, phải công bố mã nguồn ZL CRM đã sửa cho người dùng. Phần mới (Gateway, adapter, agent) viết thành dịch vụ riêng nói chuyện qua API để giữ là tác phẩm độc lập.

## Việc cần làm
1. Gửi thư (dưới đây) cho người duy trì `dmman16pn/ZaloCRM` và tác giả `locphamnguyen/ZaloCRM`.
2. Lưu thư trả lời vào thư mục `docs/legal/` (không commit thông tin cá nhân nếu repo công khai).
3. Nếu chưa có câu trả lời rõ trước GĐ 5: hỏi luật sư về sở hữu trí tuệ trước khi bán.

## Thư nháp

> Chủ đề: Xác nhận giấy phép ZaloCRM cho mục đích thương mại
>
> Chào anh/chị,
>
> Tôi là Nguyễn Tất Kiểm (TAKI Academy). Chúng tôi đang phát triển tiếp dự án dựa trên `github.com/dmman16pn/ZaloCRM` (Apache License 2.0), giữ nguyên LICENSE, NOTICE và lịch sử commit.
>
> Chúng tôi thấy kho `github.com/locphamnguyen/ZaloCRM` có mã nguồn tương tự, phát hành theo AGPL-3.0. Để sử dụng đúng giấy phép cho mục đích thương mại, mong anh/chị xác nhận giúp:
> 1. Mã nguồn trong kho dmman16pn/ZaloCRM có được phát hành hợp lệ theo Apache License 2.0 không?
> 2. Quan hệ giữa hai kho, và phần nào (nếu có) chịu AGPL-3.0?
>
> Cảm ơn anh/chị đã chia sẻ dự án với cộng đồng.
>
> Trân trọng,
> Nguyễn Tất Kiểm
