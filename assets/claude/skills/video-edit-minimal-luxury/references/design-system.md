# Hệ thiết kế Minimal Luxury

Mọi giá trị đo từ video mẫu (576×1024 gốc, quy về 720×1280). Toạ độ tính theo khung 720×1280.

## Màu

| Tên | Mã | Dùng cho |
|---|---|---|
| white | #F5F5F5 | phụ đề, nhãn, viền hộp chú thích, vòng cung |
| ink | #0C0B0B | nền cảnh `pillars`, `diamonds`; blackout dùng #0E0D0D |
| paper | #F2F2F2 | nền cảnh `cutout` |
| red | #A8203A | vòng tròn sau đầu, hình thoi, chấm bullet, viền outline (viền dùng 200,30,50) |
| maroon-deep | #3A2219 | đĩa tròn lớn trong `pillars` (trên nền đen nhìn ra #4D3025) |
| outro | #0E0E1A | nền kết video |

Không có màu thứ ba. Toàn bộ phong cách chỉ gồm trắng, đen, giấy và một sắc đỏ.
Icon trong `callout` là ngoại lệ duy nhất có màu (vàng kim của rương, xanh của tick).

## Chữ

Font: Inter (Regular 400 → Black 900). Phong cách dùng chữ đậm nén, khoảng cách chữ âm nhẹ.

| Vai trò | Cỡ | Đậm | Letter-spacing | Ghi chú |
|---|---|---|---|---|
| Phụ đề thường (`.w`) | 38px | 600 | −0,005em | bóng đổ 0 2px 14px rgba(0,0,0,.65) |
| Từ nối (`sm`) | 24px | 500 | 0 | opacity 0,9; đứng cạnh chữ lớn |
| Số (`big`) | 104px | 700 | −0,03em | line-height 0,95 |
| Từ khoá (`hero`) | 72px | 800 | −0,025em | |
| Phụ đề `wide` | 28px | 500 | 0 | mỗi từ cách nhau 0,35em, dùng trên blackout |
| Tiêu đề cutout | 64px | 800 | −0,02em | màu #111 trên nền giấy |
| Phụ đề cutout | 30px | 500 | 0 | #333 |
| Bullet cutout | 30px | 500 | 0 | #1A1A1A, chấm thoi đỏ 12px |
| Nhãn B-roll (`labels`) dòng 1 | 40px | 800 | −0,02em | dòng 2: 28px / 500 |
| Hộp chú thích dòng 1 | 38px | 800 | −0,015em | dòng 2: 24px / 500 |
| Hình thoi | 22px | 600 | 0 | |
| Outro logo | 64px | 900 | −0,03em | handle 30px / 600, CTA 26px / 500 |

## Vị trí

| Thứ | Toạ độ |
|---|---|
| Phụ đề mặc định | tâm dọc y = 650 (ngang ngực, ngay trên mic); lề ngang 40px |
| Phụ đề khi có đồ hoạ giữa khung | y = 560 (trên nhãn) hoặc 640 (cảnh đen) |
| Hộp chú thích | x = 110, y = 600; rộng tự theo chữ, tối đa ~500px |
| Vòng tròn đỏ cutout | tâm (360, 410), bán kính 170 |
| Ảnh cutout | x = 150, y = 250, rộng 420 (người chiếm ~60% bề ngang) |
| Bullet cutout | x = 470, y = 380, cách dòng 52px |
| Tiêu đề cutout | y = 880, phụ đề y = 950 |
| Đĩa pillars | (60,140) r300 và (660,1140) r300 — hai góc đối |
| Hình thoi | y = 560, cách nhau 210px, 150×150 mỗi hình |
| Nhãn B-roll | trái x=70 / phải x=650 (căn phải), y = 700 |

## Nhịp chuyển động

| Chuyển động | Thời lượng | Easing |
|---|---|---|
| Chữ phụ đề nảy lên | 0,16s | ease-out cubic, translateY 8→0, scale 0,92→1,08→1 |
| Chữ kế tiếp trong cụm | cách 0,15–0,45s | theo mốc nói thật |
| Cutout: ảnh hiện | 0,35s | fade + scale 1,08→1 |
| Cutout: vòng đỏ nở | 0,45s từ mốc +0,5s | scale 0→1 |
| Cutout: bullet trượt vào | 0,35s, mỗi bullet cách 0,5s | translateX 26→0 |
| Cutout: cả cụm thu nhỏ | 0,5s, về 0,68–0,72 | để nhường chỗ tiêu đề |
| Cutout: tiêu đề | mỗi từ cách 0,22s | blur 10→0 + fade |
| Callout: hộp bật | 0,35s | scale 0,6→1, rồi trôi sin ±4px |
| Callout: chữ | mỗi từ cách 0,14s | fade + translateY 5→0 |
| Pillars: đĩa nở | 0,6s, đĩa 2 trễ 0,25s | scale 0→1 |
| Pillars: cung vẽ + chấm chạy | 1,4s | nửa vòng, chấm có glow |
| Diamonds | 0,4s mỗi hình, cách 0,6–0,7s | scale 0,4→1 |
| Labels | 0,3s mỗi nhãn | translateY 10→0 |
| Zoom-blur | 0,3–0,35s | sin, phóng 22%, blur 14px, tối 45% |
| Dip | 0,4s | đen ở giữa, fade đều hai chiều |
| Outro | logo 0,4s → thanh handle +0,35s → CTA +0,9s | |

## Lớp chồng (từ dưới lên)

1. Lớp nền video (đã grade màu, zoom, drift, zoom-blur)
2. Vignette (radial, tối 55% ở mép) và hạt film (overlay 10%)
3. Các module đồ hoạ theo thứ tự khai báo trong `graphics`
4. Dip-to-black
5. Phụ đề — luôn trên cùng

Cảnh toàn khung (`cutout`, `pillars`, `diamonds`, `blackout`, `outro`) che hết lớp 1–2,
nên không bị vignette làm tối nền giấy.
