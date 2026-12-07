# @dotaka/reel — dựng reel repo GitHub / tool AI

Bộ máy của **Edit video AI · kiểu "Repo / tool AI"**: Sếp dán link GitHub (hoặc "repo hot tuần này", hoặc chủ đề gói câu lệnh) → Edit Video Agent chạy lệnh `taki-reel` để nghiên cứu repo, tự viết `script.json` theo skill `video-edit-reel-repo`, rồi dựng ra `v<N>.mp4` trong phiên edit (chat sửa tiếp, gửi duyệt, đăng nháp như mọi phiên edit khác).

## Luồng trong hệ

```
Edit video (apps/web EditVideo.tsx, mode "repo")
  → edit-video.ts: phiên tool remotion-edit, renderer "reel", skill video-edit-reel-repo, lệnh Bash chỉ taki-reel/ffmpeg/ffprobe
  → agent: taki-reel repo → Read research.json + ảnh → Write script.json → taki-reel lint → [taki-reel clips] → taki-reel render --qa → render --out v<N>.mp4
Người dẫn (tuỳ chọn): taki-reel flow-script → flow/prompts.txt (mỗi cảnh 1 prompt "@me … lời thoại") → tạo clip trên Google Flow (nhân vật @me = mặt + giọng anh Kiểm) → chọn các clip làm nguồn phiên
  → clip đặt ở <phiên>/nguon/c01.mp4… → taki-reel clips chép lời từng clip và tự ghép đúng cảnh
```

## Lệnh (`data/bin/taki-reel`, do `ensureVideoBins()` tạo)

| Lệnh | Việc |
|---|---|
| `taki-reel discover` | GitHub Trending tuần, chấm điểm độ hợp chủ đề AI/tool, đánh dấu repo đã làm (`data/reel/history.json`) |
| `taki-reel repo <link> <phiên>` | `research.json` (thông tin, README đã làm sạch, sao tăng tuần) + `assets/` (trang GitHub giao diện tối, ảnh OG, README chụp dài, trang chủ, ảnh/GIF/video trong README → chuỗi khung) |
| `taki-reel lint <phiên>` | kiểm `script.json` (cấu trúc zod + nhịp, asset, quy tắc người dẫn) |
| `taki-reel render <phiên> [--qa] [--out f.mp4] [--music f\|auto\|none]` | giọng máy (edge-tts, có mốc từng từ) hoặc clip người dẫn → HTML từng khung → Chrome chạy ngầm → FFmpeg; xuất ảnh bìa, `qa/contact.jpg`, `caption.txt`, `captions.srt/.ass` |
| `taki-reel clips <phiên>` | ghép clip người dẫn ↔ cảnh theo lời thoại (faster-whisper), chuẩn hoá 1080×1920 |
| `taki-reel flow-script <phiên>` | `flow/prompts.txt`: mỗi cảnh 1 prompt `@me … "lời thoại"` dán vào Google Flow (mẫu prompt: `flow.prompt` trong `kenh.json`) |
| `taki-reel cards <phiên>` | mỗi cảnh thành ảnh PNG 1080×1920 (carousel) |
| `taki-reel phude <video> [--script-file f] [--burn]` | phụ đề karaoke cho video bất kỳ |

Clip người dẫn (`timeline.ts`): bỏ lặng đầu/cuối + cắt khoảng ngập ngừng > 0,32 s (jump cut), phát nhanh 1,1× (tiếng + hình cùng tốc độ, khẩu hình vẫn khớp), đổi khung zoom in/out ở mỗi chỗ cắt và ~2 s một lần (`punches`) — chỉnh trong `kenh.json` → `presenter: {speed, cut_gaps, gap}`. `--music auto` = beat 120 BPM tự tạo bằng ffmpeg (không bản quyền) khi thư viện nhạc trống.

Âm thanh (`render/audio.ts`): giọng chuẩn −16 LUFS → nhạc nền (bất kỳ bài nào cũng chuẩn −16 LUFS) đặt `music.bed_db` = −8 LU dưới giọng, khi đang nói tự hạ thêm ~3–4 dB → master −14 LUFS. Hiệu ứng tự tổng hợp (`assets/sfx`: whoosh, pop, hit, riser, ding, type) đặt theo đúng hình (`sfxEvents`): whoosh đỉnh trùng khung cắt, "bùm" khi chữ to / dấu đỏ đập vào, riser kết thúc đúng lúc bung "1 REPO" và CTA, pop khi nhãn / tin nhắn hiện, ting khi tick xanh, tiếng gõ khi terminal / ô bình luận tự gõ; mức đỉnh theo vai trò và nhịp ≤ 8 âm / 10 giây khi có giọng nói — số đo học từ skill sound-design của EditAtlas (Apache-2.0; KHÔNG dùng kho âm thanh EditAtlas/sfx vì không có giấy phép). Cả bus hiệu ứng chỉnh bằng `sfx_db`.

Phong cách (theo video mẫu Mem0/CrewAI): bố cục người dẫn `full` / `split` / `pip` / `none` (`schema.ts` → `layoutFor`), chữ to khối 3D, nhãn nghiêng, emoji 3D (Microsoft Fluent Emoji, MIT — `assets/emoji/<mã>.webp`), phụ đề in hoa trong hộp đen viền vàng; cảnh `chat`, `cards`, `chips`, `tasks`, `contrast`, `cta` (ô bình luận tự gõ từ khoá).

Môi trường: lệnh dùng Python của venv MoneyPrinterTurbo (edge-tts) và `tools/video` (faster-whisper) qua `REEL_TTS_PY` / `REEL_STT_PY`; máy chưa cài video AI thì tự dùng `uv`. Trình duyệt: Google Chrome cài trên máy (`REEL_CHROME` để chỉ định khác). Font Be Vietnam Pro / Playfair Display / JetBrains Mono (OFL), icon Lucide (ISC), emoji 3D Fluent (MIT) nằm trong `assets/`.

## Mã

`src/research` GitHub + chụp trang · `src/voice` Edge TTS + căn mốc từ · `src/captions` chép lời + SRT/ASS · `src/flow/clips.ts` ghép clip người dẫn · `src/timeline.ts` dòng thời gian · `src/render` HTML/CSS (runtime chuyển động theo thời gian, tua `<video>` từng khung) → chụp song song → FFmpeg · `src/schema.ts` cấu trúc `script.json` + lint.

Hướng dẫn viết kịch bản (agent đọc): `assets/claude/skills/video-edit-reel-repo/references/kich-ban.md`. Test: `pnpm exec vitest run packages/reel`.
