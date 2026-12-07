# Thư viện module

Storyboard là một file JSON với các khoá: `source`, `output`, `fps`, `duration`, `theme`,
`framing`, `transitions`, `graphics`, `captions`, `sfx`, `auto_sfx`, `audio`, `compare`.
Mọi mốc `t` tính bằng giây trên file **đã cắt** (`clean.mp4`).

## 1. `framing` — lớp nền, zoom, B-roll clip

Mảng các đoạn, mỗi đoạn kéo dài tới `t` của đoạn kế tiếp.

```json
{ "t": 0.0, "zoom": 1.0, "pan_x": 0.5, "pan_y": 0.42, "drift": 0.04 }
{ "t": 27.0, "src": "broll.mp4", "src_t": 0, "zoom": 1.0, "drift": 0.05 }
{ "t": 31.0, "src": "product.jpg", "still": true, "zoom": 1.1, "drift": 0.06 }
```

| Tham số | Ý nghĩa |
|---|---|
| `zoom` | 1,0 = vừa khung; 1,05–1,1 = cắt gần hơn. Đổi zoom tại ranh giới câu tạo "jump cut" nhẹ |
| `drift` | phóng thêm bao nhiêu phần trong cả đoạn (0,03–0,05 là chuẩn) |
| `pan_y` | tâm ngắm dọc, 0,4–0,45 để mặt nằm ở phần ba trên |
| `src` | clip/ảnh B-roll thay nền trong đoạn này; `src_t` = bắt đầu đọc từ giây nào |
| `still` | true nếu `src` là ảnh |

Tiếng luôn lấy từ `source`, không lấy từ B-roll.

## 2. `transitions`

```json
{ "t": 29.6, "type": "zoomblur", "dur": 0.35, "strength": 1.0 }
{ "t": 27.0, "type": "dip", "dur": 0.4 }
```

`zoomblur` xử lý trên lớp nền — chỉ thấy khi mặt người hoặc B-roll clip đang hiện. Đặt
đúng lúc chữ `hero` bật (ví dụ "execution", "kết quả"). `dip` vẽ ở lớp đồ hoạ, dùng khi
vào/ra B-roll clip. Mỗi transition tự kèm SFX (impact cho zoomblur, whoosh cho dip).

## 3. `captions` — phụ đề nảy từng chữ

```json
{ "t": 3.4, "d": 1.2, "y": 650, "layout": "stack",
  "words": [ {"w":"một","at":0,"cls":"sm"}, {"w":"phong cách","at":0.25,"cls":"hero"}, {"w":"edit","at":0.7,"cls":"sm"} ] }
```

| Khoá | Ý nghĩa |
|---|---|
| `t`, `d` | mốc bắt đầu và thời lượng cụm; hết `d` thì cụm biến mất tức thì |
| `y` | tâm dọc; mặc định 650 |
| `layout` | `row` (mặc định, chữ xếp ngang và xuống dòng) · `stack` (xếp dọc, dùng khi có `big`/`hero`) · `wide` (chữ nhỏ cách xa, dùng trên `blackout`) |
| `words[].w` | chữ hoặc cụm 2 từ đi liền (ví dụ "phong cách") |
| `words[].at` | giây hiện tính từ `t`, lấy từ mốc nói thật |
| `words[].cls` | `big` · `hero` · `sm` · `muted` · bỏ trống |

Mẫu phân cấp đúng chất: `sm` + `big` + `sm` ("more than / **90%** / of my students"),
`sm` + `hero` + `sm` ("one / **editing** / style"). Một cụm chỉ có **một** chữ `big`/`hero`.

## 4. `graphics` — 8 module

Mỗi phần tử có `module`, `t`, và `out` (hoặc `dur`). Các module toàn khung che hết nền.

### `cutout` — chân dung cắt nền trên nền giấy (toàn khung)

Dùng khi nhắc tên người / thương hiệu. Ảnh chuẩn bị bằng `cutout.py person`.

```json
{ "module": "cutout", "t": 11.0, "out": 16.5, "img": "person.png",
  "pos": {"x":150,"y":250,"w":420}, "circle": {"x":360,"y":410,"r":170}, "circle_at": 0.6,
  "bullets": ["tối giản","sang trọng"], "bullets_pos": {"x":470,"y":380}, "bullets_at": 1.1,
  "shrink_at": 2.4, "shrink_to": 0.68,
  "title": "Iman Gadzhi", "title_y": 880, "title_at": 2.6,
  "subtitle": "phong cách edit video dài", "subtitle_at": 3.3 }
```

Trình tự đúng mẫu: ảnh hiện → vòng đỏ nở sau đầu → bullet trượt vào từng dòng → cả cụm
thu nhỏ → tiêu đề blur-in từng từ → phụ đề từng từ. Tổng 4,5–5,5 giây. Không có phụ đề
thường trong cảnh này.

### `labels` — nhãn hai dòng bật lên trên B-roll clip

```json
{ "module": "labels", "t": 27.3, "out": 31.0, "items": [
  { "x": 70,  "y": 700, "l1": "ý tưởng",  "l2": "sáng tạo", "at": 0.5 },
  { "x": 650, "y": 700, "l1": "hình ảnh", "l2": "cao cấp",  "at": 1.6, "align": "r" } ] }
```

Đi cùng đoạn `framing` có `src` là clip đã chạy `cutout.py outline`. Nhãn đặt hai bên
thân người, không che mặt. Phụ đề đồng thời dời lên `y: 560`.

### `callout` — hộp chú thích có icon

```json
{ "module": "callout", "t": 17.2, "out": 21.6, "x": 110, "y": 600, "icon": "chest",
  "l1": "bí mật", "l2": "đằng sau phong cách", "l1_at": 0.4, "l2_at": 1.0 }
```

Icon có sẵn: `chest` (rương — bí mật, kho), `key` (chìa khoá), `bolt` (tốc độ), `star`,
`eye` (nhìn thấy), `check` (xong, đúng), `money`, `brain` (ý tưởng), `clock` (thời gian).
Hộp hiện 3–5 giây, trôi nhẹ. Trong lúc hộp hiện **không có** phụ đề (mẫu làm vậy).

### `pillars` — nền đen, hai đĩa nâu đỏ, cung trắng có chấm chạy (toàn khung)

```json
{ "module": "pillars", "t": 21.6, "out": 24.1 }
```

Phụ đề vẫn hiện ở giữa (`y: 640`). Dùng khi lời thoại bắt đầu liệt kê ("một trong những
trụ cột", "có hai yếu tố"). Thường nối sang `diamonds`. Tuỳ chỉnh `discs: [{x,y,r},…]`.

### `diamonds` — hình thoi viền đỏ xếp ngang (toàn khung)

```json
{ "module": "diamonds", "t": 24.1, "out": 25.6, "items": ["sang trọng","tối giản"], "stagger": 0.7, "y": 560 }
```

Tối đa 3 hình. Mỗi hình bật lên đúng lúc từ đó được nói (chỉnh `stagger`). Phụ đề đặt
dưới ở `y: 700` hoặc bỏ.

### `blackout` — nền đen chỉ chữ (toàn khung)

```json
{ "module": "blackout", "t": 25.6, "out": 27.0 }
```

Đi cùng một cụm phụ đề `layout: "wide"`. Dùng cho câu kết luận ngắn ngay sau zoom-blur.
1–2 giây là đủ.

### `outro` — kết video (toàn khung)

```json
{ "module": "outro", "t": 33.2, "out": 35.0, "logo": "TAKI", "handle": "@nguyentatkiem", "cta": "Theo dõi để xem phần tiếp" }
```

Cần tối thiểu 1,8 giây. Tự kèm `riser` 1 giây trước đó. Thanh handle có bóng hai màu
xanh/hồng kiểu TikTok nhưng không dùng logo của nền tảng.

### `dip`, `vignette`, `grain`

Không khai báo trực tiếp — `transitions` và `theme` sinh ra. `theme`:

```json
"theme": { "vignette": true, "vignette_opacity": 1, "grain": true, "grain_opacity": 0.10 }
```

## 5. `sfx`, `auto_sfx`, `audio`

Xem `sfx-guide.md`. Mặc định `auto_sfx: true`. Thêm thủ công:

```json
"sfx": [ { "t": 5.2, "type": "whoosh", "gain": 0.8 } ],
"audio": { "sfx_gain": 1.0, "music": "bed.mp3", "music_gain": 0.12 }
```

## 6. `compare`

```json
"compare": { "raw": "clean.mp4", "raw_t": 0, "title": "POV: video của bạn sau khi tôi edit" }
```

Bọc bản render thành bố cục Before/After trên nền hồng nhạt như video mẫu.

## Chuỗi mẫu 35 giây (đúng cấu trúc video gốc)

| Giây | Nền | Đồ hoạ | Phụ đề |
|---|---|---|---|
| 0–4,6 | mặt, drift | — | "Hơn **90%** / học viên" (big) |
| 4,6–11 | mặt, zoom 1,08 | — | câu hỏi dẫn, chữ thường |
| 11–16,5 | — | `cutout` tên người | không |
| 16,5–21,6 | mặt | `callout` "bí mật" | không (trong lúc hộp hiện) |
| 21,6–24,1 | — | `pillars` | "bạn thấy đấy / hai trụ cột" |
| 24,1–25,6 | — | `diamonds` | "sang trọng / tối giản" |
| 25,6–27 | — | `blackout` | wide |
| 27–31 | B-roll viền đỏ, dip vào | `labels` hai bên | y 560 |
| 31–33,2 | mặt, zoomblur ra | — | câu chốt, có `hero` |
| 33,2–35 | — | `outro` | không |
