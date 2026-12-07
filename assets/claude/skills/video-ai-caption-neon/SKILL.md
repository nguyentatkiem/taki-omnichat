---
name: video-ai-caption-neon
description: Dựng và render ra file MP4 hoàn chỉnh cho video talking-head dọc 9:16 phong cách "AI Caption Neon" — tách người khỏi nền rồi phủ gradient tím hoặc hồng, phụ đề rải chữ có từ khoá phóng to gõ dần và phát sáng, phóng khung liên tục, emoji quanh thẻ viền neon, loá trắng chuyển đoạn, số liệu chạy tăng, ô logo bo góc, nét khoanh vẽ tay. Tự sinh storyboard, tự soi bố cục rồi render bằng ffmpeg, rembg và Chromium, không dừng ở brief cho editor. PHẢI dùng khi người dùng yêu cầu dựng video phụ đề AI, làm video giống video mẫu, video chữ vàng hoặc hồng phát sáng, phụ đề rải chữ, phụ đề karaoke từ khoá to, thêm emoji vào video, số view chạy tăng, đổi nền video thành gradient, tách nền clip talking head, biến clip quay điện thoại thành video bán hàng, video kiểu Vids hoặc Submagic, render video dọc có motion graphic. Cũng PHẢI dùng khi người dùng chỉ upload clip talking-head rồi nói "edit cho đẹp" mà video mẫu có phụ đề phát sáng. Nếu cần nền đen ấm chữ vàng thì đó là skill video-edit-ai-keynote.
---

# Video AI Caption Neon

Skill này biến một clip talking-head quay thô thành video dọc 9:16 hoàn chỉnh theo
phong cách phụ đề AI đang chạy tốt trên Reels và TikTok ở mảng phần mềm, khoá học và
sản phẩm công nghệ. Điểm khác biệt so với phần lớn skill video: skill này **render ra
file MP4 thật**, không dừng ở kịch bản hay brief cho editor.

Phân biệt với `video-edit-ai-keynote`: skill kia dựng nền đen ấm có lưới mờ, thẻ bo
góc và đồ hoạ giao diện dựng dần — hợp với nội dung giảng giải. Skill này thay nền
bằng gradient, chữ nằm đè lên người, nhịp nhanh và ồn hơn — hợp với nội dung bán hàng
và giới thiệu sản phẩm.

## Bộ máy gồm những gì

```
scripts/
  prep.py              cắt im lặng (jump cut) + chuẩn hoá âm lượng
  srt_to_captions.py   đổi file .srt sang nhóm phụ đề đúng nhịp
  check_layout.py      soi bố cục trước khi render, bắt chữ tràn mép và đè chồng
  render.py            tách người, dựng và xuất file MP4 cuối
  overlay_engine.html  hệ thiết kế sống, nơi phụ đề và đồ hoạ được vẽ ra
assets/fonts/          Be Vietnam Pro (đủ dấu tiếng Việt)
references/
  design-system.md     màu, cỡ chữ, toạ độ, nhịp — đo trực tiếp từ video mẫu
  module-library.md    9 khối đồ hoạ, tham số và cách dùng đúng chỗ
examples/
  storyboard.example.json
```

Môi trường cần `ffmpeg`, `python3`, `playwright` kèm Chromium, `Pillow`, `rembg` kèm
`onnxruntime`, và một font emoji màu (`fonts-noto-color-emoji` trên Ubuntu).

```bash
ffmpeg -version && python3 -c "import playwright, PIL, rembg" && fc-list | grep -i emoji
```

Thiếu `rembg` thì vẫn render được nhưng lớp phủ màu sẽ nhuộm cả người — cài bằng
`pip install rembg onnxruntime`, lần chạy đầu tải mô hình `u2netp` khoảng 4,5 MB.
Thiếu font emoji thì mọi thứ vẫn chạy, chỉ riêng khối `emoji` ra ô vuông rỗng — khi
đó bỏ khối emoji khỏi storyboard thay vì cố render.

## Đặc điểm của phong cách này

| Yếu tố | Chuẩn |
|---|---|
| Khung hình | 720×1280, 30 hình/giây |
| Khung mặc định | phóng 1,45 (`punch`) — không bao giờ để nguyên khung gốc |
| Vùng phụ đề | tâm khối ở 61% chiều cao |
| Một nhóm phụ đề | 1,0–2,3 giây, 4–9 từ, được phép có hai từ khoá |
| Tỷ lệ có từ khoá | 70–90% số nhóm |
| Cỡ từ khoá so với từ thường | gấp đôi |
| Đổi khung hình | 1,0–2,3 giây một lần |
| Đổi màu nền | mỗi đoạn nội dung, luôn kèm một cú loá trắng 0,30 giây |
| Sự kiện thị giác | cứ 1–1,5 giây phải có một cái mới |
| Âm lượng | chuẩn hoá về −14 LUFS |

Ba nguyên tắc chi phối toàn bộ:

**Chỉ nền ăn màu, người giữ màu thật.** Da mặt, quần jean, giày trắng phải nguyên màu;
chỉ mảng tường phía sau thành tím hoặc hồng. Làm được điều này bằng mặt nạ tách người
(`theme.matte`, mặc định bật) cộng với dốc dọc chừa ghế và sàn ra (`theme.floor`).
Phủ màu đè lên cả khung là dấu hiệu rõ nhất của một video lắp preset.

**Màu chữ nhấn luân phiên giữa các nhóm, không bám theo màu nền.** Video mẫu dùng hai
màu — vàng chanh `#FFFF6B` và hồng nhạt `#FFBCFF` — rồi đổi qua lại từ nhóm này sang
nhóm kế tiếp, kể cả khi nền không đổi. Màu nền đổi theo đoạn nội dung, màu chữ đổi theo
nhóm: hai nhịp khác nhau chồng lên nhau mới làm video không đều đều. Khai báo `hl`
cho từng nhóm trong `captions`.

**Người xem tắt tiếng vẫn phải hiểu.** Từ khoá phóng to là bản tóm tắt của câu nói.
Nếu đọc riêng chuỗi từ khoá từ đầu đến cuối mà vẫn ra được thông điệp thì video đạt.

## Quy trình sáu bước

### Bước 1 — Nhận đầu vào và xác định thiếu gì

Cần ba thứ: clip gốc, lời thoại có mốc thời gian, và mục tiêu của video.

Nếu người dùng chưa đưa file phụ đề, hỏi họ xuất `.srt` từ CapCut hoặc công cụ tương
tự — trong môi trường này không có sẵn mô hình nhận dạng giọng nói, nên đây là cách
lấy mốc thời gian chính xác nhất. Nếu họ chỉ có kịch bản chữ, vẫn làm được nhưng phải
canh mốc thủ công và độ khớp sẽ kém hơn.

Nếu video sẽ hiện số liệu, hỏi số thật. Đừng tự bịa số liệu trên video bán hàng.

Hỏi luôn nội dung tiếng Việt hay tiếng Anh: tiếng Anh thì đổi font sang Poppins Bold
cho giống hệt bản mẫu, tiếng Việt thì giữ Be Vietnam Pro ExtraBold vì Poppins không
có bộ dấu.

### Bước 2 — Làm sạch clip

```bash
python3 scripts/prep.py raw.mp4 clean.mp4
```

Cắt các khoảng lặng giữa câu và chuẩn hoá âm lượng. Nhịp dồn sau khi cắt chính là thứ
tạo cảm giác biên tập chặt. Lưu ý quan trọng: sau khi cắt thì toàn bộ mốc thời gian
đổi hết, nên phải làm phụ đề **từ file đã cắt**, không dùng lại phụ đề của bản gốc.

Clip quay ngang hay 4:3 không cần xử lý trước, `render.py` tự cắt theo từng khung hình.
Chỉ cần chỉnh `pan_y` nếu mặt bị lệch khỏi tâm.

### Bước 3 — Chuyển phụ đề và chọn từ khoá

```bash
python3 scripts/srt_to_captions.py phude.srt > captions.json
```

Sau đó mở file ra và bọc từ khoá của mỗi nhóm trong `|…|`. Đây là bước cần đầu người
nhiều nhất. Từ khoá là thứ người xem phải nhớ nếu chỉ liếc màn hình một giây — thường
là động từ hoặc kết quả, hiếm khi là từ dài nhất trong câu.

Rồi gán `hl` luân phiên cho từng nhóm: vàng, hồng, vàng, hồng. Bỏ bước này thì video
vẫn chạy nhưng sẽ phẳng hơn bản mẫu rõ rệt.

### Bước 4 — Chia đoạn nội dung và viết storyboard

Đọc hết lời thoại rồi chia video thành các đoạn, mỗi đoạn là một ý lớn kéo dài khoảng
5–15 giây. Mỗi đoạn dùng một cặp màu nền riêng, mở đầu bằng một cú loá trắng, và
thường kèm một lần đổi khung hình.

Cấu trúc thường gặp của thể loại bán sản phẩm, dùng làm điểm xuất phát chứ không phải
khuôn cứng:

1. **Mở** — lời hứa hoặc câu gây tò mò, nền tím, có thể kèm `bigtype`
2. **Vấn đề** — mô tả cái khổ người xem đang chịu, giữ nguyên nền, phóng khung sát mặt
3. **Cao trào** — khoảnh khắc "điên rồ", chuyển sang khung `card` + cụm emoji
4. **Bằng chứng** — đổi sang nền hồng, `counter` chạy số thật
5. **Giải pháp** — về nền tím, `logochip` xuất hiện đúng câu nhắc tên sản phẩm
6. **Chốt** — một câu ngắn có `doodle` khoanh vào từ khoá, khung `punch-hard`

Đọc `references/module-library.md` để chọn đúng khối và `references/design-system.md`
để lấy màu và toạ độ. Xem `examples/storyboard.example.json` làm mẫu.

Khung storyboard:

```json
{
  "source": "clean.mp4",
  "output": "final.mp4",
  "fps": 30,
  "theme": {
    "bg": "#0C0422",
    "matte": true,
    "grade": { "contrast": 1.10, "saturation": 1.12 },
    "rim": 0.5,
    "floor": 0.60
  },
  "sections": [
    { "t": 0,   "grad": ["#5F4DFC", "#9F6AFD"], "wash": 0.85 },
    { "t": 5.0, "grad": ["#C4226E", "#FE2B6D"], "wash": 0.90 }
  ],
  "framing": [
    { "t": 0,   "preset": "punch", "pan_y": 0.34 },
    { "t": 2.4, "preset": "punch", "pan_y": 0.30 },
    { "t": 4.6, "preset": "card",  "flash": true }
  ],
  "captions": [
    { "t": 0.35, "d": 1.90, "text": "tôi thề |thêm phụ đề| vào video", "hl": "#FFFF6B" },
    { "t": 2.35, "d": 2.15, "text": "là |thứ tốt nhất| tôi từng làm", "hl": "#FFBCFF",
      "doodle": "ellipse" }
  ],
  "graphics": [
    { "module": "emoji",   "t": 4.66, "out": 5.40, "burst": ["🤯", "🤯", "🤯"] },
    { "module": "counter", "t": 5.10, "out": 7.00, "from": 1.9, "to": 5.7, "unit": "M" }
  ]
}
```

Bốn tham số của lớp nền, theo thứ tự hay phải chỉnh:

- `wash` — độ mạnh lớp phủ, 0,85 cho tím và 0,90 cho hồng. Bối cảnh tối hoặc nhiều đồ
  đạc thì hạ xuống 0,70.
- `floor` — từ mốc này trở xuống giảm phủ màu, mặc định 0,60. Hạ xuống nếu ghế sofa
  hoặc bàn chiếm nhiều khung; nâng lên nếu phía sau chỉ có tường trống.
- `rim` — hắt màu nền lên viền người, mặc định 0,45. Để 0 thì lớp ghép lộ mép cắt.
- `grade` — nâng tương phản và độ rực cho da bật khỏi nền.

### Bước 5 — Soi bố cục

```bash
python3 scripts/check_layout.py storyboard.json --sheet soi.png
```

Bước này chạy nhanh hơn render nhiều lần vì chỉ chụp vài khung mẫu. Nó bắt chữ tràn
lề, phụ đề đè lên bộ đếm hoặc logo, phụ đề rơi ra ngoài thẻ khi đang ở chế độ `card`,
nhóm quá ngắn hoặc quá dài, và nhóm chồng thời gian nhau.

Mở `soi.png` xem bằng mắt trước khi render. Sửa storyboard rồi chạy lại đến khi sạch.

### Bước 6 — Render

```bash
python3 scripts/render.py storyboard.json
```

Render chạy bốn chặng: tách người, dựng lớp video, kết xuất phụ đề, ghép lại. Thời
gian xấp xỉ 10–14 lần thời lượng video trên máy phổ thông — video một phút mất khoảng
10–14 phút, trong đó khâu tách người chiếm quá nửa. Vội thì đặt
`theme.matte_stride: 2` để giảm một nửa thời gian, đổi lại viền hơi rung khi người
cử động nhanh.

## Những lỗi hay gặp

**Cả người bị nhuộm màu nền.** Máy chưa cài `rembg` nên render lùi về mặt nạ elip.
Render có in một dòng báo ở đầu. Cài `rembg` rồi chạy lại.

**Nửa dưới khung thành một mảng tím hoặc hồng.** Ghế sofa và sàn đang ăn màu. Hạ
`theme.floor` xuống 0,50 hoặc hạ `floor_keep` xuống 0,12.

**Người trông như dán lên nền.** Thiếu hắt sáng viền. Nâng `rim` lên 0,5–0,6.

**Chữ đè lên mặt người.** Tâm khối phụ đề mặc định ở y = 780. Nếu người ngồi thấp
trong khung, hạ `pan_y` hoặc đặt `y` riêng cho nhóm đó.

**Video trông đều đều dù đủ hiệu ứng.** Hai khả năng. Một là khoảng cách giữa các sự
kiện thị giác quá đều — trộn nhịp lại, hai nhóm phụ đề liền nhau rồi một cú loá, chứ
đừng cứ mỗi nhóm một cú loá. Hai là quên luân phiên `hl`, cả video chỉ một màu nhấn.

**Người nhỏ giữa khung.** Đang dùng `full`. Phong cách này mặc định `punch` (1,45).

**Từ khoá màu đặc, không ra chữ phát sáng.** Đang tô màu bão hoà vào ruột chữ. Ruột
phải nhạt gần trắng, độ rực nằm ở quầng sáng bên ngoài.

**Emoji ra ô vuông rỗng.** Máy thiếu font emoji màu. Cài `fonts-noto-color-emoji`
hoặc bỏ khối emoji.

**Nhóm phụ đề bị cắt cụt.** Nhóm sau luôn thay chỗ nhóm trước, nên nếu khai báo chồng
thời gian thì nhóm trước bị cắt. `check_layout.py` báo trường hợp này.

**Cú loá trông như lỗi hình.** Loá quá ngắn hoặc thiếu tiếng whoosh đi kèm. Để
0,27–0,33 giây và luôn gắn một tiếng whoosh vào đúng mốc đó.
