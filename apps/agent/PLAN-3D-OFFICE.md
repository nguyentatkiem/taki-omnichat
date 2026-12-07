# Plan v2: Văn phòng Agent 3D — văn phòng thật, nhân viên thật

> v1 (robot trên 4 bục trôi giữa nền trắng, xoay được ±37°) bị loại: nhân vật xấu, không giống văn phòng, nhãn là lớp 2D đè lên, không xoay vòng được.
> v2 làm lại theo yêu cầu: **nhân viên văn phòng nam + nữ**, **mọi thứ là 3D trong cảnh**, **xoay tròn 360° đi từ phòng này sang phòng khác**,
> **một toà văn phòng kín màn hình, không còn nền trắng**.

## 1. Mục tiêu nhìn thấy được

| Yêu cầu | Cách làm |
|---|---|
| Nhân viên văn phòng thật, đủ nam / nữ | Bộ nhân vật người low-poly của Quaternius (CC0, có xương + hoạt ảnh **Ngồi / Đứng / Đi / Vỗ tay / Idle**): nam vest, nam thường phục, nữ công sở, nữ thường phục, nữ đeo tai nghe… — ≥ 6 kiểu người, 16 agent không ai trùng hệt nhau |
| 3D tuyệt đối | Tên khu, tên agent, dấu "!", số liệu trên màn hình… đều là **vật thể trong cảnh** (biển treo, bảng tên trên bàn, chữ 3D, màn hình phát sáng). Chỉ ô thông tin agent + nút điều khiển là giao diện ngoài cảnh |
| Xoay tròn đi phòng này sang phòng khác | Camera **quỹ đạo 360°** quanh toà nhà + **bay tới từng phòng** (thanh chọn phòng / bấm vào phòng / bấm agent). Tường phía camera **tự trong suốt** (kiểu The Sims) để nhìn vào trong khi xoay |
| Văn phòng thật, full map | Một tầng văn phòng hoàn chỉnh: sàn gỗ / thảm, tường, cửa kính, hành lang, sảnh lễ tân, phòng họp, pantry, sofa, cây, kệ sách, bảng trắng, máy in, đèn trần; **ngoài cửa sổ là trời + thành phố**, mặt đất kéo tới chân trời — không còn khoảng trắng |

## 2. Tài nguyên (đã kiểm tra tải được)

- **Nhân vật**: Quaternius "Ultimate Animated Character Pack" trên poly.pizza — tải thẳng GLB, **CC0**. Đã thử tải và đọc:
  - `Man in Suit`, `Woman Casual`: cùng khung xương `HumanArmature`, hoạt ảnh `Idle, Sitting, Standing, Walk, Clapping, Run…` → dùng làm bộ chính (cùng xương → dùng chung hoạt ảnh, đổi người dễ).
  - Bộ `Business Man` / `Animated Woman` (khung `CharacterArmature`, có `Wave, Interact, Walk, Idle`) → dùng cho người đi lại / lễ tân nếu cần thêm động tác.
  - Tìm thêm cùng bộ: nam thường phục, nữ công sở / nữ đeo tai nghe. Mỗi file ~0,6–1,5 MB → nén lại (xem §6).
- **Nội thất**: bàn làm việc, ghế xoay, màn hình đôi, laptop, bàn phím, cốc, giấy, máy in, bảng tin, cây, sofa, kệ — nguồn CC0 trên poly.pizza (Quaternius / Kenney / nhiều tác giả). Chỉ lấy món **CC0** (hoặc CC-BY thì ghi công); ghi từng món vào `apps/web/public/office3d/CREDITS.md`.
- **Toà nhà** (sàn, tường, kính, cửa, trần đèn): dựng bằng khối trong code (kiểm soát kích thước, tường tự trong suốt, nhẹ).
- **Bầu trời / thành phố**: trời gradient + mây vẽ bằng shader; dãy nhà cao tầng low-poly phía ngoài (khối + cửa sổ phát sáng ban đêm). Không tải HDRI từ CDN ngoài.
- Bỏ robot của v1.

## 3. Bố cục toà văn phòng (1 tầng, ~40 × 28 m)

```
┌──────────────── cửa sổ kính · nhìn ra thành phố ────────────────┐
│ PHÒNG CHIẾN LƯỢC     │ HÀNH │ STUDIO SÁNG TẠO                   │
│ DNA · Brief ·        │ LANG │ Content · Video · SEO · Creative  │
│ Research · Strategy  │      │ (+ góc quay video, đèn studio)    │
│ (+ bảng trắng KPI)   │      │                                   │
├───────────┬──────────┴──────┴──────────┬───────────────────────┤
│ PHÒNG HỌP │ SẢNH · NGÂN NGUYỆT ĐIỀU PHỐI │ PANTRY · SOFA         │
│ HỘI ĐỒNG  │ quầy lễ tân + màn hình lớn   │ máy cà phê, cây       │
├───────────┴──────────┬──────┬──────────┴───────────────────────┤
│ TĂNG TRƯỞNG          │ HÀNH │ CHĂM SÓC & KIỂM DUYỆT             │
│ Publishing · Scanner │ LANG │ Chat · Follow-up · Feedback ·     │
│ Ads · Analytics      │      │ Review (+ tai nghe, điện thoại)   │
│ (+ màn hình số liệu) │      │                                   │
└──────────────── cửa sổ kính · nhìn ra thành phố ────────────────┘
```

- Mỗi phòng có **màu nhấn riêng** (thảm, vách, biển tên) như 4 màu hiện tại; vách kính mờ giữa các phòng; cửa có khung.
- **Phòng họp Hội đồng**: bấm vào → mở Hội đồng Agent (nút sẵn có). **Live Ops / Máy chủ**: tủ rack đèn nháy ở góc.
- Ghế xoay đúng hướng bàn; mỗi bàn: màn hình (2 màn với vai trò cần), bàn phím, cốc, giấy tờ, **bảng tên 3D** của agent.

## 4. Nhân vật & hoạt ảnh theo trạng thái thật

| Trạng thái | Nhân viên làm gì | Hiệu ứng trong cảnh |
|---|---|---|
| Đang làm | **Ngồi** ghế xoay, gõ phím (tay chuyển động thêm bằng code), thỉnh thoảng nghiêng đầu nhìn màn | màn hình sáng, chữ / biểu đồ chạy trên màn |
| Chờ duyệt | **Đứng dậy** cạnh bàn, giơ tay | biển "!" 3D vàng nổi trên đầu, nảy nhẹ |
| Sẵn sàng | ngồi thư giãn, xoay ghế nhẹ, uống cà phê | màn hình chế độ chờ |
| Tắt | ghế trống (người đi pantry / sofa) | màn hình tắt, đèn bàn tắt |
| Xong việc | **vỗ tay** 2 giây | pháo giấy 3D trên bàn |
| Được chọn | quay ghế về phía camera | viền sáng quanh người + vòng sàn, camera bay tới |

- **Người đi lại thật**: Ngân Nguyệt đi giữa sảnh và các phòng khi có tác vụ mới; nhân viên khu có việc mang hồ sơ đi qua hành lang; 1–2 người ở pantry.
  Đi theo **đường đi trên sàn** (nút hành lang → cửa → bàn), không xuyên tường.
- Đổi kiểu người theo agent (cố định theo key: luôn cùng 1 người cho 1 agent), áo / thẻ đeo màu theo phòng.

## 5. Camera & điều khiển

- **Quỹ đạo 360°** quanh toà nhà (kéo trái / phải xoay vòng tròn hết cỡ), nghiêng 25°–70°, zoom từ toàn cảnh tới cận mặt bàn, kéo chuột phải để trượt.
- **Thanh phòng** (Toàn cảnh · Chiến lược · Studio · Sảnh · Phòng họp · Tăng trưởng · Chăm sóc · Pantry): bấm → camera **bay mượt** tới phòng đó.
  Bấm thẳng vào một phòng trong cảnh cũng bay tới.
- **Tường tự trong suốt**: vách / tường nằm giữa camera và phòng đang xem mờ đi khi xoay → luôn nhìn được bên trong.
- Bấm nhân viên → camera bay tới bàn, mở ô thông tin agent (như hiện tại). Esc / nút "Toàn cảnh" quay lại.
- Phím: ← → xoay, + − zoom, số 1–8 chọn phòng.

## 6. Ánh sáng, chất liệu, hiệu năng

- Đèn trần (khu vực sáng ấm), ánh nắng qua cửa sổ đổ bóng mềm, **bóng tiếp xúc** dưới bàn ghế người, **SSAO** cho góc khuất, tone mapping ACES, tán xạ nhẹ.
- **Ngày / đêm theo giờ thật** (hoặc theo chế độ tối của web): đêm → trời tối, đèn thành phố, màn hình + đèn bàn phát sáng (bloom).
- Hiệu năng: nén GLB (Meshopt + texture WebP/KTX2), **instancing** cho bàn / ghế / màn hình / cây, chung 1 bộ hoạt ảnh cho mọi người, bóng tĩnh "nướng sẵn" một lần, tự hạ chất lượng khi FPS < 45.
  Mục tiêu: tổng tài nguyên ≤ 8 MB tải lần đầu (có màn hình chờ tải % ), sau đó cache; ≥ 50 FPS trên laptop GPU tích hợp.
- Vẫn giữ: tải lười (trang khác không nặng thêm), nút "Đồ hoạ nhẹ" → cảnh 2D cũ, tự dùng 2D khi máy không có WebGL.

## 7. Các bước

| Bước | Nội dung | Xong khi |
|---|---|---|
| 1. Tài nguyên | Chọn + tải 6–8 nhân vật CC0, 25–35 món nội thất; nén; CREDITS | Xem được từng món trong trang thử, tổng ≤ 8 MB |
| 2. Toà nhà | Sàn, tường, kính, cửa, hành lang, 7 phòng, cửa sổ + trời + thành phố, không còn nền trắng | Ảnh chụp toàn cảnh kín khung hình từ mọi góc |
| 3. Camera | Quỹ đạo 360°, bay tới phòng, tường tự trong suốt, phím tắt | Xoay hết vòng, đi qua đủ 8 điểm nhìn mượt |
| 4. Nhân viên | 16 agent đúng bàn, đổi người / màu, máy trạng thái hoạt ảnh, người đi theo đường | Trạng thái đổi theo tác vụ thật trong vài giây |
| 5. Hiệu ứng | Màn hình động, "!" 3D, pháo giấy, vỗ tay, bảng tên 3D, ngày / đêm | So sánh ảnh trước / sau |
| 6. Hiệu năng + dự phòng | Instancing, nén, tự hạ chất lượng, 2D dự phòng, reduced-motion | Đo FPS, không lỗi console khi đổi 2D / 3D / rời trang |
| 7. Kiểm thử | Chụp màn hình tự động các góc (sáng / tối), test layout + máy trạng thái, build | Build xanh, gửi ảnh trước khi commit |

## 8. Cần chốt

1. Ngoài cửa sổ: **thành phố** (đề xuất) hay vườn cây / bầu trời?
2. Có trần nhà không? Đề xuất **không trần** (nhìn từ trên xuống như mô hình nhà búp bê), đèn treo lơ lửng.
3. Thêm chế độ **đi bộ góc nhìn thứ nhất** (WASD) trong văn phòng không? Đề xuất: để sau.

## 9. Đã chốt & trạng thái (2026-10-28)

Chốt: ngoài cửa sổ là **Hà Nội** · **không trần** · đi bộ góc nhìn thứ nhất **để sau**.

Đã làm (bước 1–5, một phần 6):
- 7 nhân viên CC0 (3 nam, 4 nữ — Quaternius), 8 món nội thất CC0, font Be Vietnam Pro (OFL); tổng tài nguyên 4,9 MB — `apps/web/public/office3d/CREDITS.md`.
- Toà văn phòng 40 × 28 m, 7 phòng, vách kính có cửa, tường ngoài tự hạ khi camera ở phía đó; bàn + màn hình (biểu đồ chạy khi đang làm) dựng trong code.
- Camera quỹ đạo 360°, thanh 8 điểm nhìn bay mượt, chọn agent bay tới bàn, giới hạn không chui vào nhà dân.
- Nhân viên ngồi gõ phím / ngồi chờ / đứng giơ tay + "!" / đứng quay về camera khi chọn / vỗ tay + pháo giấy khi xong việc; 4 người đi lại theo đường hành lang; Ngân Nguyệt ở quầy lễ tân; màn LED sảnh hiện số liệu thật.
- Hà Nội: phố nhà ống nhiều màu, cây, đường; Hồ Gươm + Tháp Rùa + cầu Thê Húc, sông Hồng + cầu Long Biên, Lotte Center, Keangnam 72, Cột cờ. Ngày / đêm theo chế độ tối (đêm: cửa sổ phố sáng đèn, đèn phòng).
- Mọi chữ trong cảnh là chữ 3D; nhãn tên tự quay về camera; biển phòng tự ẩn khi camera tới quá gần.

Đi bộ góc nhìn thứ nhất: nút "Đi bộ (WASD)" — WASD / mũi tên đi, Shift chạy, chuột nhìn (khoá con trỏ), E / bấm chọn agent giữa tầm nhìn, va chạm tường ngoài / vách kính (chừa cửa) / cụm bàn / bàn họp / quầy lễ tân (`components/office3d/FirstPerson.tsx`).

Chưa làm: nén GLB bằng Meshopt (tài nguyên hiện đã dưới mục tiêu 8 MB), test tự động cho layout.

### Cập nhật: mặt bằng theo sơ đồ của Sếp (2026-10-28)
`layout.ts` dựng lại đúng sơ đồ: Sales & marketing (3 bàn 6 ghế: Studio · Tăng trưởng · Chăm sóc), Hành chính & kế toán (2 bàn, nhân viên thường),
Phòng họp Hội đồng Agent, Phòng giám đốc, 2 phòng họp, Phòng công nghệ (Chiến lược), quầy lễ tân chữ U (Ngân Nguyệt) + cửa ra vào phía đông,
2 phòng hội trường (sân khấu, màn chiếu, dãy ghế). Đi bộ bắt đầu ở cửa ra vào phía đông.

### Cập nhật 2026-10-29 (theo góp ý)
- Cửa theo đúng sơ đồ: 3 phòng giữa mở cửa ở góc trên bên phải ra hành lang trên; Phòng giám đốc mở cửa ra lối đi bên phải; cửa có dầm + 2 cánh kính mở; cửa chính phía đông có khung, mái hắt, biển "CỬA RA VÀO".
- Ghế và màn hình quay vào bàn (trước đó quay ra ngoài). Phòng sales & marketing 4 bộ bàn 6 ghế (bàn 4 là nhân viên sales).
- Hội trường: sân khấu + màn chiếu ở tường hẹp bên trái (phía tây), ghế quay về sân khấu, có lối đi giữa; cửa vào ở cuối phòng.
- Tường sau quầy lễ tân: ốp gỗ + logo TAKI GROUP; tên Ngân Nguyệt ghi trên mặt quầy.
- Nhân vật: da sáng, đồ công sở (sơ mi, quần âu, vest / áo khoác, váy công sở); bỏ áo ba lỗ.
