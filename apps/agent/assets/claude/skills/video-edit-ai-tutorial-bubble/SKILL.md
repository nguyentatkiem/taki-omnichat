---
name: video-edit-ai-tutorial-bubble
description: "Dựng video dọc 9:16 (Reels/TikTok/Shorts) kiểu 'hướng dẫn AI' như video mẫu '3 mã lệnh ép ChatGPT viết như người thật': nền lưới đỏ-cam-vàng, mặt người trong bubble tròn vàng phía trên + thẻ màn hình (chat/quay màn hình/b-roll) phía dưới, cảnh spotlight làm mờ camera + camera tròn + chữ hero vàng lật 3D + sticker die-cut, logo + bàn tay pixel bấm, chữ ink/lửa/glow/neon đúng lúc nói, CTA nút Follow + từ khoá phát sáng. Có giao diện chat dựng sẵn (gõ prompt, trả lời hiện dần), tự tạo sticker từ người nói, tự tìm vị trí mặt, kèm 191 SFX + 20 nhạc nền 10 mood, 4.232 b-roll động, 1.524 emoji 3D, 3.000+ logo thương hiệu, tải stock miễn phí, tự đặt SFX. Engine HTML→MP4 render thật; vẫn giữ đủ module ngang 16:9 của AI Hype Cam. Dùng khi người dùng muốn edit video dọc hướng dẫn AI/ChatGPT/công cụ, 'video kiểu bubble mặt tròn', 'giống video 3 mã lệnh', video tip/thủ thuật dạng reel, hoặc gọi tên skill."
---

# AI TUTORIAL BUBBLE — video dọc hướng dẫn (v1, nền engine AI Hype Cam v2)

Skill này render thật ra MP4 và mang theo đủ tài sản: âm thanh, nhạc, b-roll, emoji, logo. Toàn bộ số đo lấy từ video mẫu, xem `references/decode-bubble.md`.

| File | Đọc khi |
|---|---|
| `references/decode-bubble.md` | cần biết video mẫu làm gì ở giây nào, màu, font, nhịp, âm thanh |
| `references/modules-vertical.md` | viết `timeline.json` dọc (bố cục, dòng chữ, chat, sticker, CTA) |
| `examples/timeline.bubble.json` | **công thức gốc 45 s**: copy rồi sửa |
| `references/broll-library.md` | chọn b-roll cho thẻ màn hình, stock thật, emoji 3D |
| `references/sound-library.md`, `audio-spec.md` | tên SFX/nhạc, mood, loudness |
| `references/modules.md`, `style-bible.md`, `decode-hype-cam.md`, `examples/timeline.hype-cam.json` | khi cần video **ngang 16:9** style AI Hype Cam (engine dùng chung) |

## 0. Chuẩn bị (1 lần)
```bash
bash <skill>/scripts/setup.sh
```
Cần `ffmpeg` ≥ 6, Google Chrome, Node ≥ 18, Python 3.10+, có mạng khi render (Google Fonts, emoji, logo). `PY=<skill>/scripts/.venv/bin/python`. Làm việc trong thư mục dự án riêng và gọi script bằng đường dẫn tuyệt đối.

## 1. Pipeline
```
raw.mp4 ─transcribe→ cut.py (bỏ lặng/câu hỏng) → work/aroll.mp4 + words.json
  → frames 720x1280 → find_face.py → segment.py (cutout cho bubble/hook)
  → (Claude viết timeline.json: bố cục + chữ + chat/màn hình + sticker + CTA)
  → render --still QC → auto_sfx.py → mix_audio.py → render.mjs → final.mp4
```
1. `$PY -I scripts/transcribe.py raw.mp4 work/words_raw.json --model small`, sau đó `$PY -I scripts/cut.py raw.mp4 work/words_raw.json work --drop …`. Style này cắt sát, khoảng lặng ≤ 0.15 s.
2. Trích frame dọc: `ffmpeg -i work/aroll.mp4 -vf "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280" -q:v 2 work/frames/%05d.jpg`.
3. `$PY -I scripts/find_face.py work/frames`, chép kết quả vào `timeline.face`.
4. Viết `timeline.json` theo mục 2 (copy `examples/timeline.bubble.json`). Mọi `t` của chữ lấy từ `word.s` trong `work/words.json`.
5. Tách người cho mọi khoảng `hook_card` và `bubble_screen`: `$PY -I scripts/segment.py work/frames work/cutouts --ranges 0-1.8,5.2-24.2`. Tốc độ khoảng 0.2 s/frame; frame thiếu cutout sẽ dùng frame gốc.
6. Tài sản:
   - Sticker: `$PY -I scripts/make_sticker.py work/frames/00150.jpg work/sticker_win.png --disc "#FFD84A" --emojis "📈,🎵,💰"`.
   - Quay màn hình thật: `ffmpeg -i rec.mp4 -vf scale=704:-1 rec/%05d.jpg`.
   - B-roll: `node scripts/broll.mjs search "<câu>"`.
   - Stock: `$PY scripts/broll_fetch.py "<câu>" broll --vertical`.
7. QC: `node scripts/render.mjs timeline.json x --still 12.3 qc/12.3.jpg` tại mọi điểm vào cảnh.
8. Âm thanh: `$PY scripts/auto_sfx.py timeline.json` (whoosh mỏng, pop, click, ding, theo đúng chuyển động), sau đó `$PY -I scripts/mix_audio.py timeline.json`. Nhạc mặc định `"mood": "happy"` (118 bpm, khớp video mẫu), gain −12 (mixer duck thêm khi có giọng → nền ≈ −30 dB như mẫu).
9. `node scripts/render.mjs timeline.json final.mp4`. Đặt `width/height` 1080×1920 để xuất Full HD.

## 2. Bộ não dựng: câu nói → bố cục

| Nhịp | Dấu hiệu trong lời | Bố cục / module | Chữ |
|---|---|---|---|
| **Hook** (0–2 s) | "Đây là cách…", con số, lời hứa | `hook_card` (thẻ hiện kết quả cuối cùng) | dòng 1 trắng `slide_l` = chủ đề + số; dòng 2 vàng `fly` = lợi ích |
| **Móc / hứa hẹn / nhấn** | "qua mặt", "cực đỉnh", "bí mật", "ít ai biết" | `spotlight` + sticker | hero vàng `tumble` (1–2 từ) + label trắng `slide_r`; `fx punch .06` |
| **Nhắc tên công cụ** | "vô ChatGPT", "mở Canva"… | camera + `icon_tap` (`si:<slug>`) | — |
| **Thao tác từng bước** | "đầu tiên", "thứ 2", "gõ", "dán" | `bubble_screen` + `screen.chat` (input gõ đúng lúc nói, rồi trả lời hiện dần) hoặc `screen.media`; `pan` zoom vào dòng đang nói | ít chữ, chỉ cụm từ khoá |
| **Cảnh báo / điều cần tránh** | "đừng", "không", "tránh" | trên `bubble_screen` | `fire` 2 dòng |
| **Kết quả / tên gọi** | "đặt tên là…", "từ nay…" | trên `bubble_screen` | khối `ink` 1–3 dòng, mỗi dòng vào đúng lúc nói |
| **Số liệu / minh hoạ** | %, doanh thu, so sánh | `bubble_screen` + `screen.broll` (4.232 preset) | `ink` con số |
| **Phản ứng / quay lại người nói** | "nghe vô lý mà có thật" | camera trơn ≤ 2 s | — |
| **CTA** | "muốn lấy trọn bộ…", "follow", "bình luận chữ…" | `text` glow `blur_zoom` → `follow_cta` + `keyword` neon | |

Quy tắc:
- Xoay vòng 3 bố cục A/B/C cùng camera trơn. Mỗi bố cục giữ 1.3–19 s; không để camera trơn quá 2.5 s nếu không có chi tiết gì.
- Bubble luôn ở cùng một chỗ. Vào `bubble_screen` lần đầu bằng `drop`, những lần sau bằng `fade`.
- Chữ chỉ là từ khoá, không chép lại nguyên câu. Mỗi cảnh tối đa 3 dòng, không đặt chữ đè lên mặt (trên camera trơn: y ≥ 860).
- Sticker: 1 cái cho mỗi spotlight, chủ đề khớp lời nói (kính lúp + ✔ = "qua mặt kiểm tra", ăn mừng + 📈💰 = "đỉnh / kết quả").
- Không có phụ đề chạy chữ (đúng như video mẫu). Chỉ bật `caption_style:"tiktok"` khi người dùng yêu cầu.

Thiếu tài sản thì tự xoay:
- Không có bản quay màn hình → dùng `screen.chat` dựng lại prompt và câu trả lời thật.
- Không có hình minh hoạ → dùng `screen.broll`.
- Không có ảnh sticker → dùng `make_sticker.py` từ frame của người nói, hoặc emoji 3D (`src:"🚀"`).
- Không có logo → dùng `si:<slug>` hoặc emoji.

## 3. QC trước khi giao
- [ ] `face` đúng: mặt nằm giữa bubble và PIP (xem still), cutout sạch viền.
- [ ] Chữ vào đúng từ (±0.1 s), không tràn mép (lề 24 px), không che mặt.
- [ ] Chat trong thẻ đọc được (font ≥ 15) và có zoom `pan` vào đoạn đang nói.
- [ ] Mỗi cảnh có ≥ 1 sự kiện mỗi 2 s; tổng cộng ≥ 6 lần đổi bố cục mỗi 45 s.
- [ ] SFX nhẹ, không có boom (style tutorial); nhạc −12 dB có ducking; `ffmpeg -i final.mp4 -af ebur128=peak=true -f null -` → khoảng −14 LUFS, peak ≤ −1 dBFS.
- [ ] Logo thương hiệu chỉ dùng để nhắc tới sản phẩm thật, không làm như video chính chủ của hãng. Stock CC BY cần ghi credits.
