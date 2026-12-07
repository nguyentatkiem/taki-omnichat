# Hệ thiết kế "AI Caption Neon"

Toàn bộ con số dưới đây **đo trực tiếp từ video mẫu**, không ước lượng: tách 282 khung,
lấy mã màu bằng histogram từng vùng, đo chiều cao nét chữ bằng mặt nạ nhị phân, đo hệ
số phóng khung bằng tỷ lệ diện tích vùng tối giữa bản gốc và bản đã dựng. Bám vào
chúng thì ra đúng chất; lệch đi thì ra một video khác, thường là nhạt hơn.

## Khung hình

| Yếu tố | Chuẩn |
|---|---|
| Kích thước | 720×1280, 30 hình/giây |
| Lề an toàn | 34px hai bên cho chữ, 28px cho đồ hoạ |
| Vùng phụ đề | tâm khối ở y ≈ 780, tức **61%** chiều cao (đo được 0,60–0,62 ở mọi cảnh) |
| Âm lượng | chuẩn hoá về −14 LUFS |

Phụ đề nằm ở **61%**, không phải giữa khung và cũng không sát đáy: giữa khung thì đè
mặt, sát đáy thì rơi vào vùng nút bấm của Reels và TikTok.

## Bảng màu

Nền là **gradient chéo**, sáng dần về phía phải và hơi xuống dưới.

| Đoạn | Nền chuyển màu | Đo được |
|---|---|---|
| Tím (mở đầu, giải pháp, chốt) | `#5F4DFC` → `#9F6AFD` | trái 88,69,251 · phải 159,106,253 |
| Hồng (số liệu, bằng chứng) | `#C4226E` → `#FE2B6D` | trái 196,34,110 · phải 254,43,109 |
| Nền tối cho cảnh thẻ | `#0C0422` | viền neon lấy theo màu nhấn |
| Dự phòng, đoạn nghiêm túc | `#0B3E6F` → `#1B6FB8` | màu nhấn `#7CF5D0` |

### Màu chữ nhấn — sửa lại so với bản trước

Bản trước ghi "màu chữ nhấn đổi theo màu nền". **Đo lại thì không phải vậy.** Video mẫu
dùng hai màu nhấn và **luân phiên giữa các nhóm phụ đề**, bất kể nền đang là tím hay hồng:

| Giây | Nền | Từ khoá | Màu đo được |
|---|---|---|---|
| 1,30 | tím | adding | vàng `#FFFF6B` |
| 2,90 | tím | the best | hồng `#FFBCFF` |
| 3,70 | tím (thẻ) | crazy | hồng `#FFBDFF` |
| 5,60 | hồng | engaging | hồng `#FFC2EA` |
| 6,60 | hồng | every video | vàng `#FFFB87` |
| 8,60 | tím | automatically | hồng `#FFC2FF` |

Nguyên tắc đúng: **hai màu nhấn dùng xuyên suốt, đổi qua lại giữa nhóm này với nhóm
kế tiếp.** Hai nhóm liền nhau cùng màu thì đoạn đó phẳng; đổi màu mỗi nhóm thì mắt
luôn thấy có gì đó mới. Màu nền đổi theo đoạn nội dung, màu chữ đổi theo nhóm — hai
nhịp khác nhau chồng lên nhau, đó mới là thứ làm video không đều đều.

### Ruột nhạt, quầng đậm

Chi tiết dễ làm sai nhất. Ruột chữ của từ khoá **rất nhạt, gần trắng** (`#FFBCFF`,
`#FFFF6B`), còn độ rực nằm ở **quầng sáng** bên ngoài (`#BA50FF` quanh chữ hồng, vàng
bão hoà quanh chữ vàng). Lấy màu nhấn bão hoà tô thẳng vào ruột chữ thì ra chữ màu
đặc, không ra chữ phát sáng.

Chữ trắng luôn là `#FFFFFF` kèm đổ bóng `0 2px 14px rgba(0,0,0,.62)`.

## Cỡ chữ

| Loại | Cỡ | Độ đậm |
|---|---|---|
| Từ khoá | 92px (tự hạ xuống nếu dòng dài quá khung) | 800 |
| Từ thường | **48px** | 700 |
| Số của bộ đếm | 86px | 800 |
| Chữ lớn giữa khung | 92px | 800 |

Tỷ lệ từ khoá so với từ thường đo được là **1,9–2,0 lần**. Bản trước để 54px (tỷ lệ
1,7) — chưa đủ chênh, từ khoá không bật hẳn lên.

### Font

Video mẫu dùng **Poppins Bold**. Xác nhận bằng ba dấu hiệu: chữ `a` một tầng hình
tròn có thân thẳng, chữ `g` một tầng đuôi thẳng móc nhẹ sang trái, và tỷ lệ rộng trên
cao của từ "adding" đo được 3,35 — Poppins 700 cho 3,355, Poppins 500 cho 3,386.

Nhưng **Poppins không có bộ dấu tiếng Việt** (chỉ Latin, Latin-Ext và Devanagari).
Nên:

| Nội dung | Font |
|---|---|
| Tiếng Anh, không dấu | Poppins Bold / ExtraBold — giống hệt bản mẫu |
| Tiếng Việt | Be Vietnam Pro ExtraBold (đi kèm skill) |

Be Vietnam Pro có chữ `a` hai tầng nên nhìn kỹ sẽ khác bản mẫu một chút. Đây là đánh
đổi bắt buộc: đủ dấu quan trọng hơn giống chữ `a`. Đừng ép Poppins chạy tiếng Việt —
chữ `ế`, `ữ` sẽ vỡ hoặc mất dấu.

## Khung hình dựng sẵn

Đo bằng tỷ lệ diện tích vùng tối giữa panel gốc và panel đã dựng của video mẫu:
cảnh trung bình phóng **1,45**, cảnh cận phóng **1,70**. Không có cảnh nào để nguyên
khung gốc.

| Tên | Vùng | Phóng | Dùng khi |
|---|---|---|---|
| `full` | toàn khung | 1,00 | chỉ khi clip gốc đã quay cận sẵn |
| `wide` | toàn khung | 1,22 | đổi nhẹ cho đỡ đứng hình |
| `punch` | toàn khung | **1,45** | **mặc định của phong cách này** |
| `punch-hard` | toàn khung | **1,70** | câu cao trào, 1–2 lần mỗi video |
| `card` | 128, 292, 464×824, bo 20 | 1,06 | khoảnh khắc nhấn có emoji bay quanh |
| `card-tall` | 96, 208, 528×936, bo 22 | 1,04 | như trên nhưng cần chỗ cho chữ trong thẻ |

Mặc định là `punch`, không phải `full`. Clip quay rộng để nguyên khung sẽ ra người
nhỏ giữa khung — nhìn là biết chưa dựng.

`pan_y` mặc định 0,34 — hạ xuống 0,30 khi phóng sát mặt, nâng lên 0,45 nếu người ngồi thấp.

## Phủ màu nền

Video mẫu **không nhuộm cả khung**. Da mặt, quần jean, giày trắng giữ nguyên màu thật;
chỉ mảng tường phía sau ăn màu. Đây là khác biệt lớn nhất giữa bản dựng có nghề và
bản lắp preset.

Cách làm: tách người bằng `rembg` (`theme.matte`, mặc định bật), phủ gradient vào phần
nền, rồi thêm hai thứ nữa:

| Tham số | Mặc định | Việc nó làm |
|---|---|---|
| `wash` | 0,85 tím · 0,90 hồng | độ mạnh của lớp phủ lên nền |
| `rim` | 0,45 | hắt sáng nền lên viền người, làm lớp ghép trông như quay thật |
| `floor` | 0,60 | từ 60% chiều cao trở xuống giảm phủ màu — ghế, bàn, sàn giữ màu thật |
| `floor_keep` | 0,22 | còn giữ bao nhiêu phần phủ màu ở đáy khung |
| `grade` | contrast 1,10 · saturation 1,12 | nâng tương phản và độ rực cho da bật khỏi nền |

Máy chưa cài `rembg` thì render tự lùi về mặt nạ elip của bản cũ — vẫn chạy, nhưng
người sẽ bị nhuộm màu theo nền.

## Nhịp

Đo từ chênh lệch giữa các khung liên tiếp của video mẫu.

| Yếu tố | Chuẩn |
|---|---|
| Một nhóm phụ đề | 1,0–2,3 giây (mẫu: 1,39 · 2,26 · 0,73 · 2,06 · 0,79 · 1,07) |
| Một từ hiện ra | cách nhau 0,30–0,45 giây |
| Từ khoá gõ dần từng chữ | xong trong 0,18 giây |
| Từ thường bật vào | 0,11 giây |
| Nét khoanh vẽ xong | 0,34 giây |
| Đổi khung hình | 1,0–2,3 giây một lần (mẫu cắt ở 0,27 · 1,67 · 3,93 · 5,00 · 7,07 · 8,27) |
| Cú loá trắng | **0,27–0,33 giây**, kèm nhoè chuyển động và một khung âm bản |
| Bộ đếm chạy số | 1,4 giây rồi giữ nguyên |
| Vòng đời một cụm emoji | 0,3–1,2 giây |

Nguyên tắc chi phối: **cứ 1–1,5 giây phải có một sự kiện thị giác mới**.

Một nhóm của video mẫu có thể chứa **hai từ khoá** ("was |the best| thing i did for
|my videos|", 2,26 giây) — đừng hiểu nhầm là mỗi nhóm chỉ được một từ khoá.

## Âm thanh

Đo từ đường bao biên độ và phổ tần.

| Mốc | Việc xảy ra |
|---|---|
| 2,22 · 4,36 · 7,64 · 9,24 giây | nhịp nhạc rơi đúng chỗ đổi ý |
| 4,0–4,5 và 7,0 giây | năng lượng dải cao vọt gấp 4–8 lần — **tiếng whoosh** đúng hai cú loá |
| 2,0 · 4,5 · 5,5 giây | năng lượng dải trầm vọt — **tiếng đập trầm** theo từ khoá |

Nhạc nền chìm hẳn dưới giọng; cái tạo nhịp là whoosh và tiếng đập, không phải nhạc.
Thiếu hai lớp tiếng động này thì cú loá trông như lỗi hình chứ không ra chuyển cảnh.

## Toạ độ đồ hoạ hay dùng

| Khối | x | y |
|---|---|---|
| Bộ đếm | 430 | 330 |
| Logo chip | giữa khung | 880 |
| Chữ lớn | giữa khung | 420 |
| Emoji cụm 3 | 622/74/578 | 308/668/900 |

Biểu tượng con mắt của bộ đếm: thân trắng đặc, **con ngươi là vòng tròn rỗng màu nền**
(`#FF2B6D` trên nền hồng), có quầng trắng bên ngoài.

Emoji được phép tràn mép khung — đó là chủ ý, không phải lỗi. Chữ thì không bao giờ.
