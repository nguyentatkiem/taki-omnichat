---
name: video-edit-reel-repo
description: Dựng reel dọc 9:16 chia sẻ tool AI / repo GitHub / gói câu lệnh / mẹo theo phong cách video mẫu Mem0/CrewAI — người dẫn (clip Google Flow nhân vật @me) kín khung / chia đôi / khung tròn, chữ to in hoa khối 3D, nhãn nghiêng, emoji 3D, điện thoại chat, thẻ agent, checklist, ô bình luận tự gõ từ khoá, phụ đề in hoa hộp đen — hoặc bản giọng máy khi chưa có clip — bằng lệnh taki-reel. Chỉ dùng cho phiên Edit video kiểu "Repo GitHub / tool AI".
---

# Reel chia sẻ tool AI / repo GitHub (taki-reel)

Phong cách = video mẫu Mem0 / CrewAI: người dẫn nói gần như suốt video, đổi bố cục mỗi cảnh (mặt kín khung + chữ to 3D + nhãn nghiêng → đồ hoạ nửa trên/mặt nửa dưới → đồ hoạ kín khung/mặt trong vòng tròn viền cầu vồng), emoji 3D, phụ đề in hoa trong hộp đen viền vàng (từ đang nói nền vàng), kết bằng ô bình luận tự gõ từ khoá. Toàn bộ dựng bằng `taki-reel` (HTML → Chrome chạy ngầm chụp từng khung → FFmpeg) — **không viết code Remotion/HyperFrames cho phiên này**.

## Lượt đầu

1. **Xác định video** từ yêu cầu của Sếp:
   - có link GitHub → định dạng `repo` (1 repo);
   - "repo hot / trending tuần này" → `taki-reel discover`, chọn repo điểm cao nhất hợp khán giả của doanh nghiệp (ghi lý do vào notes), rồi coi như có link;
   - "top N repo tuần" → `top` (nghiên cứu từng repo vào cùng thư mục phiên không được — chọn 1 repo chính, các repo còn lại nói qua trong cảnh `rank` không ảnh);
   - "N câu lệnh / prompt …" → `prompts`; "N cách / mẹo …" → `tips` (không cần repo).
   - Phiên **có video nguồn** (clip người dẫn: clip Google Flow nhân vật `@me`, hoặc clip Sếp tự quay) → video có người dẫn (`"presenter": true`).
   - Phiên **chưa có clip** → bản giọng máy (`"presenter": false`), nhưng vẫn viết lời như người dẫn nói (mỗi cảnh 8–28 từ) để dùng nguyên văn cho Flow.
2. **Nghiên cứu repo**: `taki-reel repo "<link>" "<thư mục phiên>"` → Read `research.json` (README, sao, sao tăng tuần, license…) và Read các ảnh asset chính (`assets/page.jpg`, `assets/og.png`, `assets/img1.jpg`…; asset ĐỘNG là GIF/video demo — ưu tiên dùng). Chỉ nói điều có trong dữ liệu này.
3. **Viết kịch bản**: Read toàn bộ `references/kich-ban.md` trong thư mục skill này → Write `<thư mục phiên>/script.json` → `taki-reel lint "<thư mục phiên>"` đến khi hết lỗi.
4. **Người dẫn** (chỉ khi phiên có video nguồn): `taki-reel clips "<thư mục phiên>"` (chép lời từng clip trong `nguon/`, tự ghép đúng cảnh). Cảnh nào báo thiếu / khớp < 60% → sửa `narration` của cảnh cho đúng lời người dẫn đã nói trong clip (không bịa lời khác), chạy lại `clips`. Clip thừa thì bỏ.
5. **Nhạc nền** theo `music.json` của phiên (lời dặn nhạc ở phần môi trường): `--music "<file>"`; thư viện trống → `--music auto` (beat 120 BPM tự tạo, không bản quyền); Sếp không muốn nhạc → `--music none`.
   Clip người dẫn được taki-reel tự cắt khoảng ngập ngừng (jump cut), phát nhanh 1,1× và đổi khung zoom in/out ở mỗi chỗ cắt; nhạc tự đặt 8 LU dưới giọng; hiệu ứng (whoosh, bùm, riser, pop, ting, gõ phím) tự đặt đúng lúc hình xuất hiện — không cần làm tay, không thêm âm thanh ngoài (bản quyền).
6. **Soát nhanh**: `taki-reel render "<thư mục phiên>" --qa --music …` → Read `qa/contact.jpg` (mỗi cảnh 1 khung) + đọc các dòng ⚠. Sửa script.json khi chữ tràn/nhỏ, hình không hợp lời, chữ/emoji che mặt người dẫn (đổi `layout` hoặc bớt `emoji`), 3 cảnh liền cùng bố cục, cần thời gian đọc (`hold`).
7. **Dựng thật**: `taki-reel render "<thư mục phiên>" --out "<thư mục phiên>/v<N>.mp4" --music …` → Read `cover.jpg` và 1–2 ảnh `qa/s0*.jpg` để QC lần cuối.

## Lượt sửa tiếp

Sửa đúng chỗ Sếp yêu cầu trong `script.json` (đổi chữ, đổi cảnh, đổi thứ tự, đổi giọng/nhạc, thêm `hold`…), giữ nguyên phần khác → `taki-reel lint` → `taki-reel render … --out "<thư mục phiên>/v<N>.mp4"`. Cảnh không đổi lời được giữ nguyên giọng đọc nên lượt sửa nhanh.

## Kết quả (result)

- `caption` = nội dung `caption.txt` (bài đăng + hashtag; ≤ 300 ký tự thì rút gọn, giữ link repo).
- `script` = mỗi cảnh `{ canh, loi_thoai }` lấy từ `narration` (bỏ `[n]`, lấy chữ hiển thị trong `{hiển thị|cách đọc}`).
- `notes` = định dạng đã chọn, repo nào (vì sao), asset dùng, cảnh báo còn lại, phần chưa chắc (tên riêng máy đọc có thể sai).

## Người dẫn chưa có clip

Sếp tích **"Có người dẫn @me"** khi tạo phiên → lượt đầu vẫn dựng bản giọng máy (lời viết kiểu người dẫn), **không** gửi prompt Flow: xong lượt đó HỆ THỐNG tự tạo clip @me trên Google Flow (job "Người dẫn @me") rồi tự gửi lệnh dựng lại bản có người dẫn — lượt đó clip đã nằm sẵn ở `nguon/`, làm như phiên có video nguồn.

Không tích:
Phiên chưa có video nguồn → dựng bản giọng máy để Sếp duyệt lời, và trong `summary` gửi Sếp **prompt Flow cho từng cảnh**: `taki-reel flow-script "<thư mục phiên>"` → `flow/prompts.txt` (mỗi dòng 1 prompt `@me … "lời thoại"` — `@me` là nhân vật trên Google Flow đã quét mặt + giọng anh Kiểm). Sếp dán từng prompt vào Flow (mỗi prompt ra 1 clip ~8 giây, **tốn tín dụng — không tự tạo**), tải clip về, rồi mở phiên Edit mới kiểu Repo, chọn các clip đó làm "Clip người dẫn" → `taki-reel clips` tự ghép đúng cảnh theo lời.

## Không làm

- Không dựng mặt/giọng người khác ngoài clip nguồn của phiên; không lấy ảnh người từ mạng.
- Không bịa tính năng, số liệu, lệnh cài; lệnh trong cảnh `terminal` phải có trong README.
- Không xoá hay sửa video nguồn, không ghi đè `v<số nhỏ hơn>.mp4`.
