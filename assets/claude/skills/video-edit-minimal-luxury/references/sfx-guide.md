# Hướng dẫn hiệu ứng âm thanh

Đo từ video mẫu bằng phân tích năng lượng âm thanh (đỉnh vượt 2,2 lần mức trung vị):
các cú nhấn rơi vào 4,6s / 7,0s / 11,0s (đổi cảnh), 23,8s (zoom-blur vào chữ hero, mạnh
nhất giữa video), 27,0s (vào B-roll), 35,1s (riser vào outro, đỉnh cao nhất cả video).
Kết luận: phong cách này dùng SFX **thưa nhưng đúng chỗ**, không tick theo từng chữ.

## Bộ âm sinh sẵn (`sfx.py`)

| Loại | Dài | Đỉnh | Dùng khi |
|---|---|---|---|
| `whoosh` | 0,45s | −8 dB | vào/ra cảnh toàn khung, dip, đổi B-roll |
| `impact` | 0,60s | −4 dB | chữ `big`/`hero` bật, zoom-blur |
| `riser` | 1,20s | −9 dB | 1 giây trước outro; cũng dùng dẫn vào câu chốt |
| `tick` | 0,05s | −15 dB | hộp `callout` bật, mỗi nhãn `labels` |
| `pop` | 0,12s | −10 dB | mỗi hình thoi, mỗi bullet |

Nghe thử: `python3 scripts/sfx.py preview impact /tmp/x.wav`.

## Quy tắc tự động (`auto_sfx: true`)

- Mỗi `transition` → impact (zoomblur) hoặc whoosh (dip), đặt sớm 0,12s để âm đi trước hình.
- Mỗi `cutout` / `pillars` / `blackout` bắt đầu → whoosh.
- Mỗi `callout` → tick; mỗi nhãn trong `labels` → tick.
- Mỗi hình trong `diamonds` → pop theo `stagger`.
- Mỗi chữ `big` / `hero` → impact nhẹ (gain 0,8), đặt sớm 0,03s.
- `outro` → riser bắt đầu trước 1 giây.

Không bao giờ có hai impact cách nhau dưới 0,8s; nếu thấy trong `sfx_used.json`, bỏ bớt
chữ nhấn hoặc đặt `auto_sfx: false` và khai thủ công.

## Nhạc nền

Mẫu có nhạc nền rất nhỏ (gần như không nghe thấy dưới giọng). Nếu dùng:

```json
"audio": { "music": "bed.mp3", "music_gain": 0.12 }
```

`render.py` tự duck nhạc theo giọng (sidechain, ratio 6, release 400ms). Chọn nhạc không
có trống mạnh — cinematic pad, piano thưa. Nhạc có beat sẽ đánh nhau với impact.

## Giọng

Luôn chuẩn hoá −14 LUFS (`loudnorm=I=-14:TP=-1.5:LRA=11`). Nếu clip gốc có tiếng ồn nền,
thêm trước: `"voice_filter": "afftdn=nf=-25,loudnorm=I=-14:TP=-1.5:LRA=11"`.
