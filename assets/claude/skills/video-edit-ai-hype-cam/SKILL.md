---
name: video-edit-ai-hype-cam
description: "Dựng video talking-head ngang 16:9 (hoặc dọc) theo phong cách 'AI HYPE CAM' — tái tạo 1:1 video mẫu 'Video này được edit 100% bởi AI': cắt lặng tuyệt đối, phụ đề karaoke vàng, chữ hero cam Be Vietnam Pro nghiêng, nền tech đỏ tách người, HUD khoá mặt, panel checklist tối, orbit chữ sau đầu, đổi grade + đổi nhạc theo cảm xúc, mosaic b-roll, end card gradient. Kèm sẵn thư viện: 191 SFX + 20 track nhạc nền 10 mood (tự sinh, không bản quyền), 4.232 preset b-roll động (43 template, 139 chủ đề tiếng Việt), 1.524 emoji 3D, bộ tải stock Pexels/Pixabay/Commons, tự đặt SFX theo cảnh, hiệu ứng chuyển cảnh punch/whip/glitch/flash. Engine HTML→video (headless Chrome + ffmpeg) render thật ra MP4. Dùng khi người dùng đưa clip quay người nói và muốn edit 'giống video mẫu AI edit 100%', 'style cam đỏ', 'hype cam', cần b-roll/nhạc/SFX cho video, hoặc gọi tên skill."
---

# AI HYPE CAM — video editor (v2)

Skill này **render thật** ra MP4 và **mang theo toàn bộ tài sản**: âm thanh, nhạc, b-roll, emoji. Thông số đo từ video mẫu: `references/decode-timeline.md`.

| File | Đọc khi |
|---|---|
| `references/decode-timeline.md` | cần biết video mẫu làm gì ở giây nào |
| `references/style-bible.md` | màu, font, cỡ chữ, easing, phụ đề, grade |
| `references/modules.md` | viết `timeline.json` (API từng module + `fx`) |
| `references/broll-library.md` | chọn b-roll: preset procedural, stock thật, emoji 3D |
| `references/sound-library.md` | tên 191 SFX + 20 track nhạc + luật tự đặt SFX |
| `references/audio-spec.md` | chuỗi xử lý giọng, mood → nhạc, loudness |
| `examples/timeline.reference.json` | **công thức gốc** — copy rồi sửa |

## 0. Chuẩn bị (1 lần)
```bash
bash <skill>/scripts/setup.sh          # .venv (faster-whisper, rembg, numpy, scipy), puppeteer-core; kiểm tra thư viện âm thanh/b-roll
```
Cần: `ffmpeg` ≥ 6, Google Chrome, Node ≥ 18, Python 3.10+. Có mạng khi render (Google Fonts + emoji 3D; offline xem broll-library §4).
`PY=<skill>/scripts/.venv/bin/python`. Làm việc trong thư mục dự án riêng (`project/`), gọi script bằng đường dẫn tuyệt đối.

## 1. Pipeline

```
raw.mp4 ─transcribe→ words_raw.json ─(Claude đọc, chọn câu lặp)→ cut.py → work/aroll.mp4 + work/words.json
        → captions.py (--fix lỗi whisper) → work/captions.json → ffmpeg frames → work/frames/%05d.jpg
        → (Claude viết timeline.json: module + b-roll + fx + mood nhạc)
        → segment.py (đoạn cần tách người) → render --still (QC)
        → auto_sfx.py → mix_audio.py → render.mjs → final.mp4
```

1. **Transcribe**: `$PY -I scripts/transcribe.py raw.mp4 work/words_raw.json --model small` (máy mạnh: `large-v3`).
2. **Đọc transcript, quyết định cắt**: câu lặp / nói hỏng → giữ lần ổn nhất (thường là lần cuối); từ đệm đầu câu → drop.
   `$PY -I scripts/cut.py raw.mp4 work/words_raw.json work --drop 12-30,88-95` (khoảng trống còn lại ≤ 0.16 s như mẫu).
3. **Phụ đề**: `$PY -I scripts/captions.py work/words.json work/captions.json --fix "chơi biết=chưa biết;rưu rương=du dương"`. Kiểm tra 3–6 từ/khối.
4. **Frames**: `ffmpeg -i work/aroll.mp4 -q:v 2 work/frames/%05d.jpg`.
5. **Viết `timeline.json`** theo mục 2 (copy `examples/timeline.reference.json`). Với mỗi câu cần minh hoạ:
   - `node scripts/broll.mjs search "<câu nói>"` → chọn preset, chép vào scene `broll`, sửa `text/num/items` đúng lời;
   - cảnh đời thực → `$PY scripts/broll_fetch.py "<câu>" broll --n 3` (stock thật, kèm credits);
   - gán `audio.music` theo mood câu (`"mood": "hype"` …) và `fx` ở các cú chuyển lớn.
6. **Tách người** cho các khoảng có `slam_bg`, `orbit`, `mood happy`, `mega behind`, `broll person:true`:
   `$PY -I scripts/segment.py work/frames work/cutouts --ranges 0-2.6,43-45.8` (~0.3 s/frame; thiếu cutout → elip mềm).
7. **QC tĩnh**: `node scripts/render.mjs timeline.json x --still 12.3 qc/12.3.jpg` tại **mọi** điểm vào cảnh; xem ảnh, sửa chồng chữ / che mặt.
8. **Âm thanh**: `$PY scripts/auto_sfx.py timeline.json` (đặt ~1.5 SFX/giây theo module, xoay biến thể) →
   `$PY -I scripts/mix_audio.py timeline.json` → `work/mix.wav` (-14 LUFS). Nhạc + SFX lấy từ thư viện skill theo tên.
9. **Render**: `node scripts/render.mjs timeline.json final.mp4` (~20 frame/s trên Mac M-series; 71 s ≈ 2 phút). Thử đoạn: `--from 40 --to 48`.

## 2. Bộ não dựng — ánh xạ câu nói → module

Đi qua transcript **từng câu**, gán **nhịp** rồi module. Mỗi câu = 1 trạng thái hình mới; không để talking-head trơn > 3 s.

| Nhịp trong câu nói | Dấu hiệu | Module | Nhạc / fx |
|---|---|---|---|
| **Hook / tuyên bố** (0–3 s) | khẳng định mạnh, có số | `slam_bg` + `hud` + `counter` + `kinetic(label_words, hero)` + `stickers` + `waveform_strip` + `flash_ring` ×2 | `hype`, fx `shake` lúc 100% |
| Nói về **người xem / nỗi đau** | "nhiều anh chị em", "chưa biết", "khó" | `kinetic` label + hero cam (từ khoá phủ định) + sub | |
| **Nghi ngờ / câu hỏi** | "hoài nghi", "liệu", "có… không" | `mega` center (`<em>` dấu ?) + `question_marks` + `pill` | fx `punch` |
| **Bằng chứng / hậu trường** | "mình sẽ làm", "đây là", tên công cụ | `ui_showcase` (ảnh chụp thật) + chip + `pip`; thiếu ảnh → broll `browser`/`search`/`chat` | fx `whip` khi vào |
| **Quá khứ tốn kém** | "trước đây", "mất rất nhiều" | `kinetic` + emoji ⏰⌛ + broll `clock` card/pip | |
| **Con số đau** | "3–4 tiếng" | `light_leak` → `grade bw` + `counter clock` + `mega` white | `sad`/`suspense` |
| **Giải pháp + con số tốt** | "bây giờ", "tự động", "chỉ còn" | `kinetic` hero + `ring` → `compare_bar` → `slam_bg` + `mega glow behind` | `hype`, `punch` |
| **Số liệu kinh doanh** | doanh thu, %, khách, đơn | broll `bar_chart` / `line_chart` / `counter_big` / `kpi` (`num` = số trong câu) | |
| **Liệt kê** (≥ 3 thứ) | "nhạc, hiệu ứng, cắt…" | `iris` → `checklist_panel` (mỗi mục `t` = lúc nói) hoặc broll `checklist` / `timeline_steps` | `tech` |
| **Hành động đơn giản** | "chỉ cần", "ra lệnh", "bấm" | `kinetic` + `prompt_box` + `stamp` | `punch` lúc stamp |
| **Khoe năng lực thị giác** | "bay quanh", "hiệu ứng" | `orbit` (chữ outline → fill sau đầu) | `flash` khi vào |
| **Cảm xúc** | buồn / vui / du dương / căng | `mood` + grade | **đổi nhạc đúng mood** |
| **Mạng xã hội / phản hồi** | like, view, bình luận, tin nhắn | broll `likes` / `notifications` / `chat` / `phone_feed` | |
| **Cảnh đời thực** | khách hàng, cửa hàng, thành phố, đồ ăn | stock thật (`broll_fetch.py`) trong `mosaic`/card | |
| **"Rất nhiều" / sinh động** | cảnh trám, đa dạng | `mosaic` 3 cột → `mosaic_wall` (tiles = preset `--frames` + stock) | |
| **Chuỗi nhân quả** | "để… mà… thì…" | `step_cards` + highlight thẻ cuối + `hero` | |
| **Công nghệ / AI** | AI, tự động, code, dữ liệu | broll `neural` / `code_rain` / `glitch_text` | fx `glitch` |
| **Recap** | "tất cả những…" | `ui_showcase` + `tags` | |
| **Chốt** | "100%", câu cuối | `slam_bg` + `mega` + `kinetic` + `stamp` → `black` → `end_card` | `hype` outro, `shake` |

Quy tắc thời gian & bố cục:
- Chữ vào **đúng lúc từ đó được nói** (`*_t` = `word.s` trong `work/words.json`), không sớm hơn 0.1 s.
- Hero = 1–3 từ khoá cam, UPPERCASE; label = nửa câu dẫn, trắng. Chữ trên màn **không lặp nguyên văn phụ đề cùng lúc**.
- Mỗi jump cut trên talking-head: đổi `zoom` 1.00 ↔ 1.05–1.06. Đổi "cảnh lớn" mỗi 3–8 s; xen kẽ sáng (A-roll) ↔ tối (panel/slam/broll).
- B-roll full 1.5–3.5 s, card/pip 3–6 s, **không che mặt**; tối đa 2 b-roll full liền nhau. 1 palette chính (`ember`).
- `fx` chỉ ở cú chuyển lớn (≤ 1 mỗi 4 s), không đặt cùng lúc với `flash_ring`.

Thiếu tài sản thì tự xoay: không có ảnh UI → broll `browser`/`search`/`chat` hoặc chụp màn hình công cụ thật; không có stock → preset procedural; không mạng → `--src` rỗng + preset; không nhạc riêng → thư viện mood.

## 3. QC trước khi giao
- [ ] Không chữ nào tràn safe area 40 px; ≤ 3 lớp chữ cùng lúc; b-roll card không che mặt.
- [ ] Phụ đề khớp từ (vàng đúng từ đang nói), sửa hết lỗi whisper.
- [ ] Mọi cảnh `behind`/`slam_bg`/`person:true` có cutout sạch viền (xem still).
- [ ] Không còn khoảng lặng > 0.2 s; không câu lặp.
- [ ] Nhạc đổi đúng đầu câu cảm xúc; SFX không dồn > 1 hit nổi bật / 0.5 s.
- [ ] `ffmpeg -i final.mp4 -af ebur128=peak=true -f null -` → I ≈ -14 LUFS, peak ≤ -1 dBFS.
- [ ] Stock CC BY/BY-SA: đưa `broll/credits.json` vào mô tả video.
- [ ] Xem 3 still: hook, giữa, end card — so với `references/decode-timeline.md`.
