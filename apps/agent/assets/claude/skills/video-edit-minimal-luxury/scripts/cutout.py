#!/usr/bin/env python3
"""
cutout.py — Tạo B-roll cắt nền tự động theo hai kiểu của phong cách này.

  Kiểu 1: ảnh chân dung → PNG trong suốt, đen trắng, mờ dần ở đáy (dùng cho module `cutout`)
      python3 cutout.py person photo.jpg out.png [--fade 0.38]

  Kiểu 2: clip/ảnh nhân vật → thêm VIỀN ĐỎ phát sáng bám theo đường bao người (rotoscope)
      python3 cutout.py outline clip.mp4 out.mp4 [--color 200,30,50] [--width 4] [--fps 30]
      python3 cutout.py outline photo.jpg out.png

Dùng rembg (u2net) để tách người khỏi nền. Lần chạy đầu tiên sẽ tải model (~176 MB).
"""
import argparse, subprocess, sys, tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter, ImageOps


def session():
    from rembg import new_session
    return new_session("u2net")


def remove_bg(im, sess):
    from rembg import remove
    return remove(im.convert("RGBA"), session=sess)


# ------------------------------------------------------------------ kiểu 1
def person(src, dst, fade=0.38):
    sess = session()
    im = remove_bg(Image.open(src), sess)
    rgb = ImageOps.grayscale(im.convert("RGB"))
    rgb = ImageOps.autocontrast(rgb, cutoff=1)
    a = np.array(im.split()[-1]).astype(np.float32)
    h = a.shape[0]
    # mờ dần từ (1-fade) chiều cao xuống đáy, cho "tan" vào nền giấy
    y0 = int(h * (1 - fade))
    ramp = np.ones(h, dtype=np.float32)
    ramp[y0:] = np.linspace(1, 0, h - y0)
    a = a * ramp[:, None]
    out = Image.merge("RGBA", (rgb, rgb, rgb, Image.fromarray(a.astype(np.uint8))))
    bbox = out.getbbox()
    if bbox:
        out = out.crop(bbox)
    out.save(dst)
    print(f"Xong: {dst}  ({out.size[0]}x{out.size[1]})")


# ------------------------------------------------------------------ kiểu 2
def outline_frame(im, sess, color, width):
    rgba = remove_bg(im, sess)
    a = rgba.split()[-1]
    big = a.filter(ImageFilter.MaxFilter(width * 2 + 1))
    ring = Image.fromarray(np.clip(np.array(big).astype(int) - np.array(a).astype(int), 0, 255).astype(np.uint8))
    glow = ring.filter(ImageFilter.GaussianBlur(6))
    base = im.convert("RGBA")
    col = Image.new("RGBA", base.size, color + (255,))
    base = Image.composite(col, base, glow.point(lambda v: int(v * .7)))
    base = Image.composite(col, base, ring)
    return base.convert("RGB")


def outline(src, dst, color, width, fps):
    sess = session()
    src, dst = Path(src), Path(dst)
    if src.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"):
        outline_frame(Image.open(src), sess, color, width).save(dst)
        print(f"Xong: {dst}"); return
    tmp = Path(tempfile.mkdtemp())
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-vf", f"fps={fps}",
                    str(tmp / "f%05d.png")], check=True)
    frames = sorted(tmp.glob("f*.png"))
    for i, f in enumerate(frames):
        outline_frame(Image.open(f), sess, color, width).save(f)
        if i % 30 == 0:
            print(f"   … khung {i}/{len(frames)}", flush=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(fps), "-i", str(tmp / "f%05d.png"),
                    "-i", str(src), "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-crf", "17",
                    "-pix_fmt", "yuv420p", "-c:a", "copy", "-shortest", str(dst)], check=True)
    print(f"Xong: {dst}  ({len(frames)} khung)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["person", "outline"])
    ap.add_argument("src"); ap.add_argument("dst")
    ap.add_argument("--fade", type=float, default=0.38)
    ap.add_argument("--color", default="200,30,50")
    ap.add_argument("--width", type=int, default=4)
    ap.add_argument("--fps", type=int, default=30)
    a = ap.parse_args()
    if a.mode == "person":
        person(a.src, a.dst, a.fade)
    else:
        outline(a.src, a.dst, tuple(int(x) for x in a.color.split(",")), a.width, a.fps)


if __name__ == "__main__":
    main()
