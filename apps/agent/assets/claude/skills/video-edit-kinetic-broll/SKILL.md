---
name: "video-edit-kinetic-broll"
description: "Dựng video talking-head 9:16 kiểu Before/After: phụ đề từng từ nhiều cỡ, thẻ chân dung, cảnh nền đen cung tròn đỏ, hình thoi, ảnh chèn, cú trầm tại điểm cắt."
---

# Video edit kinetic + cảnh chèn (bản giải mã từ video "POV: your content after I edit it")

Skill này dựng lại bản **After** của một video so sánh Before / After trên TikTok. Video mẫu dài 35,1 giây (chưa tính màn hình kết của TikTok), gồm 10 cảnh, khoảng 40 mục chữ và 7 cú tiếng trầm.

## Điều cần xác nhận trước khi làm

Trong video mẫu, **tấm bên phải mang nhãn "After" mới là bản đã dựng**, còn tấm bên trái mang nhãn "Before" là cảnh quay thô, không có phụ đề hay hiệu ứng nào. Nếu người dùng nói bản tham chiếu là tấm bên trái, hãy nói rõ nhãn trên video và làm theo tấm "After", rồi hỏi lại một câu nếu người dùng vẫn muốn tấm kia.

## Bộ file đi kèm (lấy từ file zip skill-kinetic-broll.zip)

```
scripts/render.py               dựng video: nền, chữ, chuyển cảnh, âm thanh (ffmpeg + OpenCV + Pillow)
scripts/srt_to_captions.py      đổi .srt thành bản nháp phụ đề từng từ có phân hạng cỡ chữ
examples/storyboard.example.json    storyboard dựng lại đúng từng mốc của video mẫu
references/decode-timeline.md   bảng giải mã từng giây
references/design-system.md     cỡ chữ, màu, toạ độ, chuyển cảnh, âm thanh
assets/fonts/                   Inter Display (đủ dấu tiếng Việt)
```

Nếu thư mục skill chưa có các file trên, yêu cầu người dùng giải nén file zip vào thư mục skill trước khi dựng. Môi trường cần `ffmpeg`, `python3`, `opencv-python`, `numpy`, `Pillow`.

## Quy trình

1. Lấy lời thoại có mốc thời gian: dùng file `.srt` nếu có; nếu không thử `faster-whisper`; nếu môi trường chặn tải mô hình thì nhờ người dùng đưa phụ đề. Không tự bịa lời thoại.
2. Chia nội dung thành các cảnh theo cấu trúc nhịp bên dưới, chạy `srt_to_captions.py` lấy bản nháp chữ rồi chỉnh tay từ nhấn.
3. Chuẩn bị ảnh chèn do người dùng cung cấp hoặc tạo bằng công cụ ảnh.
4. Viết storyboard dựa trên `examples/storyboard.example.json`, đổi mốc thời gian, chữ và đường dẫn ảnh.
5. Dựng thử: `python3 scripts/render.py in.mp4 storyboard.json out.mp4 --width 540`.
6. Lấy 12 khung ở các mốc đổi cảnh, kiểm tra chữ không tràn mép, không đè lên mặt, mỗi cảnh có một sự kiện thị giác mới trong 1,0–1,5 giây.
7. Dựng bản cuối `--width 1080`; kiểm tra thời lượng hình bằng thời lượng tiếng (`ffprobe`) và đỉnh âm lượng dưới −1 dB.

## Cấu trúc nhịp (35 giây, sáu chặng)

| Chặng | Tỷ lệ | Cảnh | Vai trò |
|---|---|---|---|
| Mở đầu | 0–18% | talk | câu hỏi hoặc con số gây chú ý, một từ nhấn rất lớn |
| Dẫn chứng | 18–31% | portrait | thẻ chân dung người hoặc thương hiệu được nhắc tên, kèm hai từ khoá |
| Chuyển ý | 31–42% | talk có thẻ biểu tượng | chủ đề của đoạn |
| Giải thích | 42–58% | kinetic rồi diamonds | khái niệm đứng riêng trên nền đen; hai khái niệm đối lập thành hai hình thoi |
| Nhấn mạnh | 58–74% | talk, rồi kinetic | câu kết luận, từ nhấn cuối cỡ l |
| Minh hoạ và kết | 74–100% | broll rồi talk | ảnh chèn minh hoạ, quay lại người nói để kết |

Quay lại cảnh người nói luôn vào bằng chuyển cảnh mờ nét; cảnh đồ hoạ vào bằng cắt cứng; mỗi điểm cắt có một cú trầm; cảnh đồ hoạ không dài quá 4,5 giây.

## Quy tắc phụ đề

- Mỗi nhóm 1–3 từ, thay thế nhóm trước.
- Cỡ chữ theo chiều rộng khung W: từ nối xs 0,038; cụm vừa s 0,050; từ khoá m 0,072 hoặc l 0,094; con số xl 0,130. Từ khoá nét Bold, từ nối Regular hoặc Medium, chữ trắng, viết thường.
- Khối nhiều tầng: số lớn kèm từ nhỏ ở trên và bên phải ("more than / 90% / of my students"); từ lớn kèm từ nhỏ ở trên trái và dưới phải ("one / editing / style").
- Từ hiện trong 0,2 giây (mờ nét giảm dần, độ đục tăng, trồi nhẹ), biến mất tức thì.
- Vị trí: 54,5% chiều cao ở cảnh người nói; 49,5% ở cảnh nền đen.

## Số đo chính

- Nền đen 10,10,10; cung tròn góc tô 68,20,14, viền trắng dày 0,007 W có quầng sáng, bán kính 0,546 W, lớn dần 0,45 giây, chấm trắng chạy trên cung 1,0 giây.
- Hình thoi nửa đường chéo 0,105 W, tô 60,20,16, viền 190,72,62.
- Thẻ chân dung nền 243,243,243; vòng tròn 163,46,64; ảnh xám mờ dần 34% phía dưới, rộng 0,43 W; mở đầu phóng 2,35 lần rồi thu nhỏ trong 0,6 giây.
- Thẻ biểu tượng rộng 0,70 W thu về 0,60 W sau 1,5 giây; dòng phụ hiện từng từ cách 0,28 giây.
- Chuyển cảnh blur: mờ sigma 0,022 W, phóng 1,10 về 1,0 trong 0,3 giây.
- Âm thanh: giọng chuẩn hoá −14 LUFS; cú trầm tổng hợp hạ tần 93 xuống 38 Hz dài 0,55 giây tại điểm cắt (cú mạnh nhất ở cảnh nền đen chữ "by utilizing editing programs"); tiếng dâng 0,5–0,65 giây trước cú trầm ở cảnh chân dung và cảnh hình thoi; bộ giới hạn 0,89; không có nhạc nền.

## Ảnh chèn

- Chân dung: PNG tách nền, chỉ dùng ảnh của chính người dùng, người đã đồng ý hoặc ảnh có giấy phép; không tải ảnh người nổi tiếng từ web.
- Ảnh chèn minh hoạ tỷ lệ 9:16, đối tượng ở giữa, chừa viền để phóng 1,85 lần.

## Giới hạn cần nói thật

- Lời thoại video mẫu được đọc từ phụ đề từng từ trên hình, mốc thời gian có sai số khoảng ±0,15 giây.
- Âm thanh hiệu ứng là âm tổng hợp bám theo vị trí và dải tần đo được, nghe gần chứ không trùng từng mẫu âm của bản gốc.
- Ảnh chân dung, ảnh hình nộm, biểu tượng rương và phông Helvetica Neue của video mẫu không có trong bộ file; bản dựng dùng ảnh người dùng cung cấp và phông Inter Display.