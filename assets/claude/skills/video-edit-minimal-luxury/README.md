# video-edit-minimal-luxury

Skill render video talking-head dọc theo phong cách Minimal Luxury: phụ đề trắng nảy từng
chữ (tự tách lời tiếng Việt), B-roll cắt nền tự động, viền đỏ rotoscope, chuyển cảnh
zoom-blur, SFX sinh tự động, tự dò mặt để chữ không đè mặt.

Chạy nhanh:

```bash
python3 scripts/prep.py raw.mov clean.mp4                       # chuẩn hoá + jump cut + đuôi outro
python3 scripts/transcribe.py clean.mp4 --captions captions.json --hero "từ,khoá" --y 900
python3 scripts/face_y.py clean.mp4                             # y khuyến nghị cho phụ đề
python3 scripts/cutout.py person photo.jpg person.png           # B-roll chân dung
python3 scripts/cutout.py outline clip.mp4 broll.mp4            # B-roll viền đỏ
# viết storyboard.json theo examples/storyboard.example.json, dán captions.json vào
python3 scripts/check_layout.py storyboard.json
python3 scripts/render.py storyboard.json
```

Yêu cầu: ffmpeg, python3, playwright (Chromium), Pillow, numpy, rembg, onnxruntime,
sherpa-onnx, opencv-python-headless. Mô hình tải từ GitHub (không cần Hugging Face).
Đọc SKILL.md để biết quy trình và references/ để biết hệ thiết kế.
