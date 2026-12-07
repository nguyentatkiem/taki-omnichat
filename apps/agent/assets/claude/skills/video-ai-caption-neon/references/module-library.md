# Thư viện khối đồ hoạ

Mọi khối đều nằm trong mảng `graphics` của storyboard, trừ phụ đề nằm riêng ở
`captions`. Tham số chung cho mọi khối:

| Tham số | Ý nghĩa |
|---|---|
| `t` | giây bắt đầu |
| `out` | giây kết thúc (bỏ trống thì chạy đến hết) |
| `color` | ghi đè màu nhấn; bỏ trống thì lấy màu nhấn của đoạn đang chạy |
| `dur_in` | thời gian hiện vào, mặc định 0,22 giây |

---

## 1. `captions` — phụ đề rải chữ

Đây là khối làm nên nhận diện của phong cách. Một phần tử = một nhóm = một câu ngắn.

```json
{ "t": 2.35, "d": 2.15, "text": "là |thứ tốt nhất| tôi từng làm", "doodle": "ellipse" }
```

| Tham số | Ý nghĩa |
|---|---|
| `text` | câu; từ khoá bọc trong `\|…\|` sẽ thành dòng lớn màu nhấn |
| `d` | thời lượng nhóm, 1,5–2,4 giây |
| `y` | tâm khối theo chiều dọc, mặc định 700 |
| `hl` | ghi đè màu nhấn cho riêng nhóm này |
| `doodle` | `"ellipse"`, `"strike"` hoặc `"underline"` — nét vẽ tay tự bám vào từ khoá |
| `seed` | đổi số này nếu muốn xáo lại thế nằm của các dòng |

Nét `ellipse` vẽ **hai vòng**: vòng một khép lại, vòng hai vọt lên cắt chéo qua đỉnh
rồi buông — đúng kiểu khoanh bằng tay của video mẫu, không phải hình bầu dục của máy.
Khung nét rộng hơn từ khoá khoảng 7% mỗi bên và **dẹt hơn chiều cao chữ 13%**.

Cách chia dòng: mỗi cụm `|…|` thành một dòng lớn, phần chữ thường được cắt **2 từ một
dòng**. Các dòng hiện lần lượt và cùng biến mất khi hết nhóm.

Từ khoá **gõ dần từng chữ** trong 0,18 giây, mọc về bên phải — video mẫu làm vậy ở mọi
từ khoá (`a` → `adding`, `m` → `my videos`). Tắt bằng `caption_style.type_on: false`,
đổi tốc độ bằng `caption_style.type_dur`.

Một nhóm được phép có **hai từ khoá**. Video mẫu có nhóm "was |the best| thing i did
for |my videos|" dài 2,26 giây.

**Màu từ khoá luân phiên giữa các nhóm**, không bám theo màu nền. Khai báo `hl` cho
từng nhóm, đổi qua lại giữa vàng chanh và hồng nhạt. Hai nhóm liền nhau cùng màu thì
đoạn đó phẳng.

Chọn từ khoá là việc cần đầu người. Từ khoá là thứ người xem phải nhớ nếu chỉ liếc
màn hình một giây — thường là động từ hoặc kết quả, không phải từ dài nhất trong câu.
Khoảng 70–90% số nhóm nên có từ khoá; nhóm nào cũng trắng trơn thì mất chất, nhóm nào
cũng tô màu thì không còn gì nổi bật.

Chữ dài quá khung sẽ tự hạ cỡ, nên không cần đếm ký tự bằng tay. Nhưng dòng bị hạ cỡ
nhiều lần liền nhau là dấu hiệu câu quá dài, nên tách nhóm.

---

## 2. `flash` — cú loá trắng

```json
{ "module": "flash", "t": 4.57, "dur": 0.30, "peak": 0.94 }
```

Dùng để cắt giữa hai đoạn nội dung. Đặt loá **ngay trước** thời điểm đổi khung hoặc
đổi màu nền khoảng 0,05 giây thì mắt không kịp thấy đường cắt.

Video mẫu để loá **0,27–0,33 giây**, không phải 0,16 — đủ dài để kịp nhoè chuyển động
và lọt một khung âm bản vào giữa. Loá quá ngắn thì trông như lỗi hình.

Cú loá phải đi kèm **tiếng whoosh**, nếu không mắt thấy chớp mà tai không thấy gì.

Cách nhanh hơn: thêm `"flash": true` vào phần tử `framing`, render tự chèn cú loá
đúng chỗ. Đừng dùng quá 3–4 lần trong một video một phút, nếu không sẽ thành nhấp nháy.

---

## 3. `emoji` — cụm sticker

```json
{ "module": "emoji", "t": 4.66, "out": 5.40, "burst": ["🤯", "🤯", "🤯"] }
```

`burst` nhận danh sách ký tự emoji và tự xếp vào ba vị trí quanh khung với ba cỡ và
ba góc nghiêng khác nhau. Muốn đặt tay thì truyền danh sách đối tượng:

```json
"burst": [{ "char": "🔥", "x": 600, "y": 320, "size": 150, "rot": 12 }]
```

Emoji hiện lần lượt cách nhau 0,07 giây và trôi nhẹ, không đứng chết. Cụm emoji sống
ngắn — quá 1,2 giây là thành rối.

---

## 4. `counter` — số liệu chạy tăng

```json
{ "module": "counter", "t": 5.10, "out": 7.00, "from": 1.2, "to": 5.7,
  "unit": "M", "icon": "eye", "x": 430, "y": 330, "dur_roll": 1.0, "decimals": 1 }
```

Biểu tượng có sẵn: `eye`, `play`, `heart`, `up`. Con mắt vẽ thân trắng đặc, con ngươi
là **vòng tròn rỗng màu nền** — trên nền hồng là `#FF2B6D`. Con ngươi trắng đặc sẽ mất
hút vào thân mắt.

Con số phải là số thật của người dùng hoặc của khách. Bịa số liệu trên video bán hàng
là rủi ro pháp lý, không phải chuyện thẩm mỹ — hỏi lại người dùng nếu họ chưa đưa số.

---

## 5. `logochip` — ô logo bo góc

```json
{ "module": "logochip", "t": 7.35, "out": 8.20, "text": "REMIN", "size": 120, "y": 880 }
```

Đặt đúng câu nhắc tên sản phẩm, không đặt sớm hơn. Chip xuất hiện trước khi người
xem hiểu vấn đề thì thành quảng cáo; xuất hiện đúng lúc họ đang muốn giải pháp thì
thành câu trả lời.

---

## 6. `bigtype` — chữ lớn giữa khung

```json
{ "module": "bigtype", "t": 0.2, "out": 1.6, "text": "3 PHÚT", "size": 108, "y": 420 }
```

Dùng cho con số hoặc lời hứa ở đầu video. Không dùng cùng lúc với phụ đề ở cùng vùng —
`check_layout.py` sẽ báo nếu hai thứ đè nhau.

---

## 7. `doodle` — nét vẽ tay độc lập

```json
{ "module": "doodle", "t": 8.4, "kind": "ellipse", "x": 150, "y": 640,
  "w": 430, "h": 104, "stroke": "#FFFFFF", "draw": 0.38 }
```

Phần lớn trường hợp nên gắn nét vẽ thẳng vào phụ đề bằng tham số `doodle` của nhóm
thay vì canh toạ độ bằng tay. Khối độc lập chỉ dùng khi cần khoanh vào một vật trong
khung hình, ví dụ khoanh vào màn hình điện thoại người nói đang cầm.

---

## 8. `cardframe` — viền neon quanh thẻ video

Render tự thêm khối này cho mọi đoạn dùng khung hình `card` hoặc `card-tall`, nên
thường không phải khai báo. Chỉ khai báo tay khi muốn đổi màu viền:

```json
{ "module": "cardframe", "t": 4.62, "out": 5.02,
  "x": 128, "y": 292, "w": 464, "h": 824, "r": 20, "color": "#B388FF" }
```

Thêm `"no_frame": true` vào phần tử `framing` nếu muốn thẻ không có viền.


---

## 9. Lớp nền: tách người, hắt sáng viền, chừa ghế sàn

Không phải một khối trong `graphics` mà là thuộc tính của `theme` và từng `sections`.
Đây là phần quyết định video trông có nghề hay trông như lắp preset.

```json
"theme": {
  "bg": "#0C0422",
  "matte": true,
  "matte_stride": 1,
  "matte_width": 320,
  "grade": { "contrast": 1.10, "saturation": 1.12 },
  "rim": 0.5,
  "floor": 0.60,
  "floor_keep": 0.22
}
```

| Tham số | Mặc định | Việc nó làm |
|---|---|---|
| `matte` | `true` | tách người bằng rembg; phủ màu chỉ ăn vào nền |
| `matte_stride` | 1 | 2 thì nhanh gấp đôi nhưng viền rung khi cử động nhanh |
| `matte_width` | 320 | độ rộng khung đưa vào mô hình; 320 là điểm cân bằng tốt nhất |
| `grade` | contrast 1,10 · saturation 1,12 | nâng tương phản và độ rực cho da bật khỏi nền |
| `rim` | 0,45 | hắt màu nền lên viền người; để 0 thì lớp ghép lộ mép cắt |
| `floor` | 0,60 | từ 60% chiều cao trở xuống giảm phủ màu, giữ ghế bàn sàn màu thật |
| `floor_keep` | 0,22 | còn giữ bao nhiêu phần phủ màu ở đáy khung |

`floor` và `floor_keep` là thứ hay bị bỏ qua nhất. Bối cảnh thật hiếm khi chỉ có tường:
ghế sofa, bàn, sàn nằm ở nửa dưới khung. Không chừa chúng ra thì cả nửa dưới thành một
mảng tím hoặc hồng, nhìn là biết phủ màu bằng máy.

Mỗi `sections` ghi đè được cả bốn tham số này. Đoạn nền hồng thường cần `floor` thấp
hơn một chút vì màu hồng ăn mạnh hơn màu tím.

Máy chưa cài `rembg` thì render tự lùi về mặt nạ elip của bản cũ và báo một dòng ở
đầu. Cài bằng `pip install rembg onnxruntime` — lần chạy đầu tải mô hình `u2netp`
khoảng 4,5 MB.
