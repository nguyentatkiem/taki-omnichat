#!/usr/bin/env python3
"""
face_y.py — Dò vị trí mặt trong clip để đặt phụ đề / hộp chú thích KHÔNG đè lên mặt.

    python3 face_y.py clean.mp4            # in JSON: hộp mặt trung bình + y khuyến nghị
    python3 face_y.py clean.mp4 --samples 12

Vì sao cần: video mẫu quay mặt ở phần ba trên, nên phụ đề mặc định y=650 nằm ngang
ngực. Nhưng rất nhiều clip điện thoại quay mặt ở GIỮA khung (cằm ở y≈700–750), khi đó
y=650 đè thẳng vào miệng. Script lấy ~10 khung rải đều, dò mặt bằng OpenCV YuNet (model 232 KB đóng gói sẵn trong assets/models/),
quy về toạ độ 720×1280 rồi khuyến nghị:
  caption_y = cằm + 30  (kẹp trong 650–920; hộp YuNet đã rộng hơn cằm thật một chút)   → dùng cho captions[].y và callout.y
  labels_y  = caption_y + 130                   → dùng cho labels[].items[].y
Kết quả chỉ là khuyến nghị; nếu người nói hay đưa tay lên ngực thì đặt chữ cao hơn.
"""
import argparse, json, subprocess, sys, tempfile
from pathlib import Path

W, H = 720, 1280


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("clip"); ap.add_argument("--samples", type=int, default=10)
    a = ap.parse_args()
    try:
        import cv2
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--break-system-packages",
                        "opencv-python-headless"], check=False)
        import cv2
    try:
        cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_SILENT)
    except Exception:
        pass
    import numpy as np
    dur = float(json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                           "-of", "json", a.clip], capture_output=True, text=True).stdout)["format"]["duration"])
    tmp = Path(tempfile.mkdtemp())
    model = Path(__file__).resolve().parent.parent / "assets" / "models" / "face_detection_yunet_2023mar.onnx"
    det = cv2.FaceDetectorYN.create(str(model), "", (W, H), 0.6, 0.3, 5000)
    boxes = []
    for i in range(a.samples):
        t = dur * (i + 0.5) / a.samples
        f = tmp / f"f{i}.jpg"
        subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", f"{t}", "-i", a.clip,
                        "-frames:v", "1", "-vf", f"scale={W}:{H}", str(f)], check=False)
        im = cv2.imread(str(f))
        if im is None:
            continue
        im = cv2.resize(im, (W, H))
        _, fs = det.detect(im)
        if fs is not None and len(fs):
            x, y, w, h = max(fs, key=lambda b: b[2] * b[3])[:4]
            boxes.append((int(x), int(y), int(w), int(h)))
    if not boxes:
        print(json.dumps({"found": False, "caption_y": 650, "labels_y": 780,
                          "note": "không dò được mặt — giữ mặc định, tự soát khung"}))
        return
    arr = np.array(boxes)
    x, y, w, h = map(int, np.median(arr, axis=0))
    chin = y + h
    cap_y = int(min(920, max(650, chin + 30)))
    out = {"found": True, "frames_with_face": len(boxes), "face": {"x": x, "y": y, "w": w, "h": h, "chin": chin},
           "face_center_ratio": round((y + h / 2) / H, 2),
           "caption_y": cap_y, "callout_y": cap_y, "labels_y": min(1050, cap_y + 130),
           "note": "mặt ở giữa khung — hạ phụ đề" if (y + h / 2) / H > 0.42 else "mặt ở phần ba trên — mặc định ổn"}
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
