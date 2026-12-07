---
name: "video-edit-minimal-luxury"
description: "Dựng và RENDER RA FILE MP4 hoàn chỉnh cho video talking-head dọc 9:16 theo phong cách \"Minimal Luxury\" (kiểu edit Iman Gadzhi cho short-form): TỰ TÁCH LỜI tiếng Việt thành phụ đề trắng nảy từng chữ (không cần file .srt), số và từ khoá phóng to, tự dò mặt để chữ không đè mặt, B-roll tự động (chân dung cắt nền đen trắng + vòng tròn đỏ, clip viền đỏ phát sáng, hộp chú thích, nền đen vòng cung), chuyển cảnh zoom-blur, SFX whoosh/impact/riser sinh tự động, render bằng ffmpeg + Chromium. PHẢI dùng skill này khi người dùng yêu cầu \"edit video kiểu minimal\", \"phụ đề trắng nảy chữ\", \"video kiểu Iman Gadzhi\", \"edit video sang trọng tối giản\", \"tự chèn phụ đề\", \"thêm B-roll tự động\", \"cắt nền người đưa vào video\", \"video nền đen chữ trắng\", \"edit video talking head cho đẹp\", hoặc upload một clip rồi nói \"edit theo skill minimal luxury\" / \"edit video full theo skill\"."
---

# Video Minimal Luxury

> **Lưu ý cài đặt.** Skill này cần thư mục `scripts/`, `assets/fonts/`, `references/` và `examples/` đi kèm. Nếu bên cạnh SKILL.md không thấy các thư mục này, hãy nói với người dùng tải file `video-edit-minimal-luxury.skill` (đã gửi trong cuộc trò chuyện tạo skill) lên mục Skills trong Settings để thay thế bản chỉ có SKILL.md. Khi thiếu font Inter trong `assets/fonts/`, `render.py` có thể dùng font Inter hệ thống tại `/usr/share/fonts/opentype/inter/`.

Skill này biến một clip talking-head quay thô thành video dọc 9:16 hoàn chỉnh theo phong
cách đang chạy mạnh trên TikTok và Reels ở mảng creator, coaching và kinh doanh. Phong cách
này được bóc tách từ video mẫu "POV: your content after I edit it" (jp.edits25): tối giản,
sang trọng, chữ trắng, nền tối, B-roll đen trắng, điểm nhấn đỏ. Khác với skill
`video-edit-ai-keynote` (nền đen có lưới, chữ vàng, thẻ bo góc), skill này **không đóng
khung mặt người** — mặt người chiếm toàn khung và mọi đồ hoạ xuất hiện giữa khung hoặc thay
hẳn khung hình trong vài giây.

Skill **render ra file MP4 thật**, kèm SFX đã trộn sẵn, không dừng ở brief cho editor.

## Bộ máy gồm những gì

```
scripts/
  prep.py              chuẩn hoá 720×1280/30fps + cắt im lặng (jump cut) + chuẩn hoá âm lượng
                       + nối thêm khung cuối cho outro (--tail)
  transcribe.py        TỰ TÁCH LỜI tiếng Việt (không cần .srt): mốc từng từ, file .srt,
                       và mảng captions nảy chữ đã phân hero/big/sm — mô hình tải từ GitHub
  face_y.py            dò vị trí mặt → y khuyến nghị cho phụ đề/hộp để chữ không đè mặt
  srt_to_captions.py   đổi .srt (nếu người dùng đưa sẵn) thành phụ đề nảy từng chữ
  cutout.py            B-ROLL TỰ ĐỘNG: cắt nền ảnh chân dung (đen trắng, mờ đáy)
                       và vẽ viền đỏ phát sáng bám theo người trong clip (rotoscope)
  sfx.py               sinh whoosh / impact / riser / tick / pop bằng thuật toán, trộn vào tiếng
  check_layout.py      soi storyboard trước khi render
  render.py            dựng và xuất MP4 (nền → chuyển cảnh → đồ hoạ → âm thanh → ghép)
  overlay_engine.html  hệ thiết kế sống: phụ đề + 8 module đồ hoạ
assets/fonts/          Inter (đủ dấu tiếng Việt, đúng chất chữ của phong cách)
assets/models/         YuNet (dò mặt, 232 KB) — đóng gói sẵn, không cần mạng
references/
  design-system.md     màu, cỡ chữ, toạ độ, nhịp — đo trực tiếp từ video mẫu
  module-library.md    8 module đồ hoạ, tham số, khi nào dùng
  sfx-guide.md         quy tắc đặt hiệu ứng âm thanh và nhạc nền
examples/storyboard.example.json
```

Môi trường cần `ffmpeg`, `python3`, `playwright` kèm Chromium, `Pillow`, `numpy`,
`rembg` + `onnxruntime` cho cắt nền, `sherpa-onnx` cho tách lời, `opencv-python-headless`
cho dò mặt. Thiếu gói nào thì `pip install --break-system-packages <gói>`; các script tự
cài khi thiếu. Mọi mô hình đều lấy từ **GitHub releases** (u2net ~176 MB, zipformer
tiếng Việt ~70 MB) vì Hugging Face thường bị chặn trong môi trường đóng — nên không
dùng whisper. Kiểm tra: `python3 -c "import playwright, PIL, numpy, rembg, sherpa_onnx, cv2"`.
Lưu ý `rembg` bản mới mặc định tải model bria 1 GB và dễ hết RAM — `cutout.py` đã ép
dùng `u2net`; nếu tự gọi rembg ở chỗ khác, luôn truyền `session=new_session("u2net")`.

## Đặc điểm của phong cách này

Các con số dưới đây đo trực tiếp từ video mẫu. Bám vào chúng thì ra đúng chất.

| Yếu tố | Chuẩn |
|---|---|
| Khung hình | 720×1280, 30 hình/giây, mặt người toàn khung, không viền |
| Màu nền quay | Ấm, tối, tương phản vừa; thêm vignette và hạt film nhẹ (10%) |
| Phụ đề | Trắng, Inter 600, 38px, ở ngang ngực (y ≈ 650/1280), 1–4 từ một cụm, mỗi cụm 0,6–1,6 giây |
| Cách hiện chữ | Từng chữ nảy lên cách nhau 0,15–0,4 giây; chữ cũ GIỮ NGUYÊN, chữ mới cộng dồn; hết cụm thì cắt |
| Chữ nhấn | Số và phần trăm phóng 104px (`big`); từ khoá 72px đậm 800 (`hero`); từ nối co 24px (`sm`) |
| Tỷ lệ cụm có chữ nhấn | 15–25% số cụm |
| B-roll | 35–45% thời lượng rời khỏi mặt người, mỗi cảnh 2,5–5,5 giây |
| Kiểu B-roll | Chân dung cắt nền đen trắng trên nền giấy #F2F2F2 + vòng tròn đỏ #A8203A; clip nhân vật có viền đỏ; nền đen #0C0B0B với vòng cung trắng và đĩa nâu đỏ #4D3025; hình thoi viền đỏ |
| Chuyển cảnh | Zoom-blur 0,3 giây (phóng 22%, nhoè 14px, tối 45%) tại từ khoá mạnh; dip-to-black 0,4 giây vào B-roll clip |
| Chuyển động máy | Drift phóng chậm 3–5% suốt mỗi đoạn; cắt đổi zoom 1,0 ↔ 1,08 tại ranh giới câu |
| Âm thanh | Giọng −14 LUFS; whoosh khi đổi cảnh, impact khi chữ hero/zoom-blur, tick khi hộp bật, riser 1 giây trước outro |

Nguyên tắc chi phối: **mỗi 3–5 giây phải có một thứ mới bật lên** — chữ nhấn, hộp chú
thích, hoặc đổi hẳn cảnh. Người xem tắt tiếng vẫn hiểu được, nhưng bật tiếng thì mỗi lần
hình đổi đều có âm thanh đi kèm.

## Quy trình bảy bước

### Bước 1 — Nhận đầu vào

Chỉ cần **clip gốc** — thường là một file .mov/.mp4 quay điện thoại, không gì khác. Lời
thoại skill tự tách ở bước 2; **không hỏi người dùng xuất .srt** nữa (chỉ dùng
`srt_to_captions.py` khi họ tự đưa .srt sẵn). Nếu kịch bản nhắc đến **tên người,
thương hiệu hay sản phẩm**, có thể xin một ảnh chân dung/sản phẩm để làm B-roll cắt nền;
không có thì dùng chính khung hình đẹp nhất của người nói (`ffmpeg -ss T -frames:v 1`,
chọn lúc tay không che mặt). Mục tiêu video và tên kênh cho outro: nếu người dùng không
nói, lấy mặc định của họ (với Steve: logo `TAKI`, handle `@nguyentatkiem`) và cứ làm,
không dừng lại hỏi — họ muốn nhận file.

### Bước 2 — Làm sạch clip, tách lời, dò mặt

```bash
python3 scripts/prep.py raw.mov clean.mp4            # 720×1280, 30fps, jump cut, −14 LUFS, +2.3s đuôi cho outro
python3 scripts/transcribe.py clean.mp4 --captions captions.json --hero "từ,khoá" --y 900
python3 scripts/face_y.py clean.mp4                  # → caption_y / callout_y / labels_y
```

`prep.py` ghi `clean.mp4.cuts.json` (các đoạn giữ lại) và in mốc lời nói kết thúc —
sau mốc đó là 2,3 giây khung đóng băng dành cho `outro`. Sau bước này mọi mốc thời gian
đổi, nên lời thoại **phải tách từ clean.mp4**, không tách từ clip gốc.

`transcribe.py` in ra toàn bộ lời thoại và ghi `clean.srt`, `clean.words.json` (mốc
thật từng từ) cùng `captions.json`. **Đọc lại lời thoại một lượt** trước khi đi tiếp:
mô hình nghe tiếng Việt tốt nhưng hay sai từ tiếng Anh và tên riêng (bảng `FIXES` trong
script đã sửa sẵn AI / edit / Claude / feedback loop / ChatGPT / TikTok…). Thấy từ nào
sai thì chạy lại với `--fix "nghe sai=đúng,…"`. Chọn `--hero` sau khi đọc lời thoại:
3–4 từ mang thông điệp (động từ mạnh, từ khoá chủ đề), không chọn từ lặp nhiều lần —
script tự giãn chữ nhấn cách nhau ≥ 3 cụm.

`face_y.py` trả lời câu hỏi "chữ đặt ở đâu thì không đè mặt". Video mẫu quay mặt ở
phần ba trên nên y=650 là ngang ngực; clip điện thoại thường quay mặt **giữa khung**
(cằm ở y≈850–900) và y=650 sẽ đè thẳng vào miệng. Lấy `caption_y` của nó làm `--y`
cho transcribe và cho `callout.y`, `labels_y` cho nhãn trên B-roll clip.

### Bước 3 — Chia đoạn nội dung và chọn B-roll

Đọc hết lời thoại, chia thành các đoạn 3–6 giây, mỗi đoạn trả lời hai câu hỏi:
*chữ nào là chữ nhấn?* và *có cần rời mặt người không?* Quy tắc chọn B-roll tự động:

| Lời thoại có | Module dùng | Chuẩn bị |
|---|---|---|
| Tên người / thương hiệu / sản phẩm | `cutout` | `cutout.py person photo.jpg person.png` |
| Khái niệm trừu tượng (ý tưởng, hình ảnh, kết quả) | B-roll clip + `labels` | `cutout.py outline clip.mp4 broll.mp4` |
| "bí mật", "công thức", "chìa khoá", "lưu ý" | `callout` (hộp icon) | không cần |
| Liệt kê "hai/ba trụ cột", "những yếu tố" | `pillars` rồi `diamonds` | không cần |
| Câu kết luận ngắn, mang tính tuyên bố | `blackout` + phụ đề `wide` | không cần |
| Con số, phần trăm | phụ đề `big` (không rời mặt) | không cần |
| Kết video | `outro` | tên kênh, handle |

Không rời mặt người quá 5,5 giây liên tục, và không để hai cảnh toàn khung dính nhau
mà không có 1–2 giây mặt người ở giữa (trừ cặp `pillars → diamonds → blackout`, đó là
chuỗi được thiết kế đi liền).

### Bước 4 — Viết storyboard

Bắt đầu từ `examples/storyboard.example.json`, dán `captions.json` của bước 2 vào
khoá `captions`, đặt `source` là `clean.mp4` và `duration` bằng thời lượng clean.mp4
(đã gồm đuôi outro). Rồi sửa tay theo lời thoại: gộp cụm 1 từ lẻ, tách cụm quá 4 từ,
bỏ phụ đề trong khoảng `cutout`/`callout` (mẫu không có chữ ở đó), dời `y` lên ~640 cho
cụm nằm trên `pillars`/`diamonds`/`blackout` (nền đen thì chữ ở giữa đẹp hơn), dời
xuống `labels_y − 150` cho cụm trên B-roll clip. Người dùng đưa `.srt` sẵn thì
`srt_to_captions.py subs.srt --hero … --y …` (trong .srt đánh dấu `*từ*` = hero,
`_từ_` = sm).

Đồ hoạ, framing, transitions xem `references/module-library.md`. Mốc của mọi thứ phải
khớp **từ được nói** chứ không khớp đầu câu — xem mốc từng chữ trong `captions`.

### Bước 5 — Kiểm tra

```bash
python3 scripts/check_layout.py storyboard.json
```

Sửa cho tới khi "OK — không thấy lỗi". Script tự gọi `face_y.py` và báo cụm phụ đề hay
`callout` nào nằm trong vùng mặt lúc mặt đang hiện — đây là lỗi hay gặp nhất, sửa trước.
Cảnh báo về tỷ lệ chữ nhấn và tỷ lệ rời mặt là cảnh báo chất lượng, không phải lỗi
kỹ thuật, nhưng vẫn nên nghe.

### Bước 6 — Render

```bash
python3 scripts/render.py storyboard.json
```

Khoảng 6–8 phút cho 35 giây (phần chụp khung Chromium chiếm nhiều nhất). File
`sfx_used.json` ghi lại toàn bộ SFX đã đặt tự động để soát lại.

### Bước 7 — Soát sản phẩm

Trích 10–14 khung ở các mốc quan trọng (`ffmpeg -ss T -frames:v 1`), ghép thành một
tấm bằng `hstack` rồi **nhìn bằng mắt** (Read ảnh): chữ có đè lên mặt không, chữ nhấn có đúng từ không, B-roll có vào đúng mốc không, outro có
đủ thời gian hiện hết không. Nghe lại 10 giây đầu và đoạn có zoom-blur để chắc SFX
không quá to (hạ `audio.sfx_gain` xuống 0,7 nếu cần). Sửa storyboard và render lại.

## Bố cục so sánh Before/After (tuỳ chọn)

Video mẫu được bọc trong bố cục "POV: your content after I edit it": nền hồng nhạt,
thẻ After lớn bên phải, thẻ Before nhỏ bên trái. Muốn làm đúng kiểu này để khoe tay nghề
edit, thêm vào storyboard:

```json
"compare": { "raw": "clean.mp4", "raw_t": 0, "title": "POV: video của bạn sau khi tôi edit" }
```

`render.py` sẽ render bản After trước rồi tự bọc. Không dùng khi làm video nội dung bình thường.

## Những lỗi hay gặp

- **Dừng lại hỏi .srt.** Skill tự tách lời; hỏi người dùng xuất phụ đề là làm họ mất
  một vòng chờ vô ích. Chỉ hỏi khi `transcribe.py` thật sự thất bại.
- **Chữ đè mặt.** Clip quay mặt giữa khung là chuyện thường; luôn chạy `face_y.py` và
  dùng `caption_y` của nó thay vì 650 mặc định. Soát bằng mắt ở bước 7.
- **Clip iPhone .mov có track phụ.** ffmpeg báo "no decoder found" — `prep.py` đã map
  `0:v:0`/`0:a:0`; nếu tự gọi ffmpeg thì nhớ `-map 0:a:0`.
- **Outro không có chỗ.** Clip nói xong là hết thì `outro` (cần ≥ 1,8 s) sẽ đè lên câu
  chốt. `prep.py --tail 2.3` nối thêm khung cuối; đặt outro bắt đầu sau mốc lời nói
  kết thúc mà prep in ra.

- **Phụ đề quá nhiều chữ một cụm.** Phong cách này sống nhờ nhịp 1–3 từ. Năm từ trở lên là sai chất.
- **Chữ nhấn tràn lan.** Mỗi 4–6 cụm mới có một `big`/`hero`. Nhiều hơn là mất trọng tâm.
- **Quên `y` khi có `callout`.** Hộp chú thích ở y≈600–700 trùng vị trí phụ đề mặc định; trong lúc hộp hiện thì **không có phụ đề** (video mẫu làm vậy) hoặc dời phụ đề lên y=520.
- **Zoom-blur đặt vào lúc đang rời mặt người.** Hiệu ứng này xử lý ở lớp nền, bị cảnh toàn khung che mất. Chỉ đặt khi mặt người đang hiện.
- **Ảnh cắt nền có nền phức tạp.** rembg tách tốt với ảnh người rõ nét; ảnh mờ, nhiều người, hay tay che mặt sẽ ra viền xấu. Chọn khung khác.
- **Clip B-roll khác tỷ lệ.** `render.py` tự scale-cover và crop, chỉ cần chỉnh `pan_y` nếu mặt lệch.
- **Font.** Inter đã có đủ dấu tiếng Việt; không đổi sang font khác vì chữ đậm nén chữ chính là chất của phong cách.
