---
name: "flow-nguoi-dan-me"
description: "Tạo clip người dẫn nói đúng từng câu thoại bằng Google Flow với hình đại diện \"Me\" (mặt + giọng người dẫn đã quét sẵn trên Flow, gọi bằng @me) — mỗi câu 1 clip 9:16 ~8 giây, lưu clip theo thứ tự câu. Chỉ tạo clip, không hậu kỳ: clip dùng cho phiên Edit video kiểu Repo / tool AI (taki-reel tự ghép thành video có người dẫn)."
---

# Clip người dẫn @me trên Google Flow

Kết quả: thư mục `clips/` có `scene_01.mp4`, `scene_02.mp4`… — mỗi file là người dẫn (hình đại diện "Me") nói ĐÚNG 1 câu thoại trong brief, theo đúng thứ tự câu. **Không ghép, không phụ đề, không hậu kỳ** — hệ thống tự dựng sau.

## Đầu vào (brief)

Danh sách đánh số, mỗi dòng là 1 cảnh = 1 prompt đã viết sẵn, dạng:

```
1. @me khung dọc 9:16 cận trung…, mặc áo sơ mi trắng trơn…, nói tiếng Việt bằng đúng giọng Hà Nội…: "Lời thoại cảnh 1."
2. @me …: "Lời thoại cảnh 2."
```

Dùng NGUYÊN VĂN từng prompt (không viết lại lời thoại, không thêm câu).

## Bước 1 — Kiểm hình đại diện "Me"

Trên trang dự án Flow: bấm vào ô câu lệnh, gõ `@` → hộp chọn thành phần mở ra → bấm mục **Avatars** (Hình đại diện) → phải thấy **Me**.
Mục Avatars chỉ có màn giới thiệu / nút "Bắt đầu" (= tài khoản chưa có hình đại diện) → DỪNG, status "blocked", notes bắt đầu `NO_AVATAR:` + email tài khoản Flow. **Không bấm "Bắt đầu"** (đó là tạo hình đại diện mới, phải chính người dẫn tự quay selfie).

## Bước 2 — Cài đặt (1 lần cho cả dự án)

Chip cài đặt cạnh ô câu lệnh: **Video · Thành phần (Ingredients) · 9:16 · Omni 1.2 Flash · 720p · 8 giây · x1** (khoảng 24 tín dụng / clip). Không chọn 4K, không x2–x4.

## Bước 3 — Tạo từng cảnh (theo thứ tự)

Với cảnh k:
1. Xoá câu lệnh cũ (nút **Clear prompt** / dấu × ở góc ô câu lệnh).
2. Bấm vào ô, gõ `@` → **Avatars** → chọn **Me** → **Add to prompt** (Thêm vào câu lệnh). Chọn qua mục Avatars, KHÔNG chọn theo vị trí trong danh sách "Recent" (danh sách đó đổi sau mỗi clip).
3. Bấm cuối ô (sau chip "Me"), phím End, gõ phần còn lại của prompt cảnh k — tức là mọi chữ SAU `@me ` (chip "Me" đã thay cho `@me`).
4. Đọc lại ô câu lệnh (snapshot / phóng to): đúng lời thoại cảnh k → bấm gửi (→).
Có thể gửi liên tiếp các cảnh, Flow tự xếp hàng; clip mới nhất nằm góc trên trái lưới.

## Bước 4 — Chờ và lưu clip

Chờ đủ số video (khoảng 1 phút / clip). Mở từng clip theo THỨ TỰ CÂU (đọc tiêu đề / câu lệnh của thẻ để biết là cảnh nào, đừng dựa vào vị trí trên lưới — lưới có thể xô lệch) và lưu thành `scene_0k.mp4` bằng cách lấy clip mà phần MÔI TRƯỜNG CHẠY chỉ định.

## Lỗi hay gặp

- Thẻ báo **"Failed — might violate our policies"** (Flow hoàn tín dụng): bỏ từ nhạy cảm trong lời cảnh đó (vd "mật khẩu", "thanh toán", "chuyển tiền", "hack") bằng cách nói chung hơn, giữ nguyên ý, tạo lại 1 lần; ghi lời đã đổi vào `redoneScenes` + notes. Vẫn lỗi → bỏ cảnh đó, ghi notes.
- Clip ra **giọng miền Nam**, **áo in logo/chữ**, sai lời hoặc méo mặt (kiểm bằng `taki-video-stt` / xem khung hình đúng file vừa lưu) → tạo lại cảnh đó 1 lần bằng "Reuse prompt" (Sử dụng lại câu lệnh).
- Lưới bỗng có thẻ lạ (vd "Untitled collection") → chụp lại / snapshot trước khi bấm tiếp, không bấm theo vị trí cũ.
- Hết tín dụng / chưa đăng nhập → status "blocked". Không mua tín dụng, không đăng nhập hộ, không xoá gì.

## Kết thúc

status "done" khi đủ `scene_NN.mp4` cho MỌI câu (hoặc mọi câu trừ câu bị chính sách chặn, ghi rõ). finalPath = "" (không hậu kỳ). scenes = số câu. script = [{"canh": k, "loi_thoai": "<lời thoại đã dùng>"}]. caption = "". notes = link dự án Flow + model + cảnh đã làm lại / bị chặn.
