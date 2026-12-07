#!/usr/bin/env python3
"""
render.py — Dựng video theo phong cách "AI Caption Neon" từ một storyboard JSON.

    python3 render.py storyboard.json

Quy trình:
  1. Gộp mốc đổi khung hình và mốc đổi màu nền thành một trục thời gian chung
  2. Với mỗi đoạn: cắt clip, phóng khung, phủ màu nền, bo góc nếu ở chế độ thẻ
  3. Sinh lớp phụ đề rải chữ + đồ hoạ bằng HTML, chụp từng khung qua Chromium
  4. Ghép lại bằng ffmpeg, giữ nguyên tiếng gốc
"""
import json, math, shutil, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONTS = HERE.parent / "assets" / "fonts"
W, H = 720, 1280

# Khung hình dựng sẵn: (x, y, w, h, bo góc, độ phóng)
PRESETS = {
    "full":       (0,   0,   720, 1280, 0,  1.00),
    "wide":       (0,   0,   720, 1280, 0,  1.22),
    "punch":      (0,   0,   720, 1280, 0,  1.45),
    "punch-hard": (0,   0,   720, 1280, 0,  1.70),
    "card":       (128, 292, 464, 824,  20, 1.06),
    "card-tall":  (96,  208, 528, 936,  22, 1.04),
}


def sh(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.stderr.write((r.stderr or "")[-3000:])
        raise SystemExit(f"Lệnh thất bại: {' '.join(str(c) for c in cmd)}")
    return r.stdout


def probe(path):
    out = sh(["ffprobe", "-v", "error", "-select_streams", "v:0",
              "-show_entries", "stream=width,height",
              "-show_entries", "format=duration", "-of", "json", str(path)])
    j = json.loads(out)
    st = (j.get("streams") or [{}])[0]
    return st.get("width"), st.get("height"), float(j["format"]["duration"])


def has_audio(path):
    out = sh(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries",
              "stream=index", "-of", "csv=p=0", str(path)])
    return bool(out.strip())


def hex2rgb(s):
    s = s.lstrip("#")
    return tuple(int(s[i:i+2], 16) for i in (0, 2, 4))


# ------------------------------------------------------------- ảnh phụ trợ
def make_canvas(out, bg):
    from PIL import Image
    Image.new("RGB", (W, H), hex2rgb(bg)).save(out)


def make_mask(w, h, r, out):
    """Mặt nạ bo góc cho chế độ thẻ."""
    from PIL import Image, ImageDraw
    S = 4
    m = Image.new("L", (w * S, h * S), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w * S - 1, h * S - 1], radius=r * S, fill=255)
    m.resize((w, h), Image.LANCZOS).save(out)


def make_gradient(w, h, c1, c2, out):
    """Nền chuyển màu chéo, dùng làm lớp phủ màu cho bức tường phía sau."""
    from PIL import Image
    a, b = hex2rgb(c1), hex2rgb(c2)
    im = Image.new("RGB", (w, h))
    px = im.load()
    for y in range(h):
        for x in range(w):
            k = (x / max(1, w - 1) * 0.45 + y / max(1, h - 1) * 0.55)
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * k) for i in range(3))
    im.save(out)


def make_floor_ramp(w, h, floor, keep, out):
    """Dốc dọc: phủ màu đủ mạnh ở mảng tường phía trên, nhạt dần xuống ghế và sàn.

    Bối cảnh thật hiếm khi chỉ có tường — ghế, bàn, sàn nằm ở nửa dưới khung và
    phải giữ màu thật, nếu không cả khung sẽ thành một mảng tím hoặc hồng.
    """
    from PIL import Image
    im = Image.new("L", (1, h))
    px = im.load()
    y0, y1 = int(h * floor), int(h * min(1.0, floor + 0.22))
    for y in range(h):
        if y <= y0:
            v = 255
        elif y >= y1:
            v = int(255 * keep)
        else:
            k = (y - y0) / max(1, y1 - y0)
            v = int(255 * (1 - k * (1 - keep)))
        px[0, y] = v
    im.resize((w, h)).save(out)


def make_wash_mask(w, h, strength, out, protect=0.88):
    """Trắng ở rìa (phủ màu mạnh), tối ở giữa (chừa mặt người ra).

    Chế độ hoà trộn overlay đã tự giữ vùng tối của áo và tóc, mặt nạ này lo
    phần còn lại: da mặt nằm giữa khung nên không bị nhuộm theo nền.
    """
    from PIL import Image, ImageDraw, ImageFilter
    m = Image.new("L", (w, h), 255)
    d = ImageDraw.Draw(m)
    cx, cy = w * 0.50, h * 0.60
    rx, ry = w * 0.42, h * 0.44
    d.ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=int(255 * (1 - protect)))
    m = m.filter(ImageFilter.GaussianBlur(int(min(w, h) * 0.17)))
    m.point(lambda v: int(v * strength)).save(out)


# ------------------------------------------------------------- mặt nạ người
def build_matte(src, tmp, fps, dur, stride=1, width=320):
    """Tách người ra khỏi nền bằng rembg, xuất thành video xám cùng nhịp hình.

    Trắng là người, đen là bối cảnh. Lớp phủ màu chỉ ăn vào phần đen, nên da
    mặt, quần áo và giày giữ nguyên màu thật — đây là thứ phân biệt bản dựng
    có nghề với bản phủ màu đè lên cả người.

    Trả về None nếu máy chưa có rembg; khi đó render tự lùi về mặt nạ elip.
    """
    try:
        from rembg import new_session, remove
    except Exception:
        return None
    from PIL import Image, ImageFilter

    raw = tmp / "mf"; raw.mkdir(exist_ok=True)
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src),
        "-vf", f"fps={fps},scale={width}:-2", "-t", f"{dur}", str(raw / "%05d.png")])
    files = sorted(raw.glob("*.png"))
    if not files:
        return None

    sess = new_session("u2netp")
    out = tmp / "mk"; out.mkdir(exist_ok=True)
    last = None
    total = len(files)
    for i, f in enumerate(files):
        if i % stride == 0 or last is None:
            m = remove(Image.open(f).convert("RGB"), session=sess, only_mask=True)
            last = m.filter(ImageFilter.GaussianBlur(2))
            if i and i % (60 * stride) == 0:
                print(f"   … mặt nạ {i}/{total}", flush=True)
        last.save(out / f.name)

    mv = tmp / "matte.mp4"
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-framerate", str(fps),
        "-i", str(out / "%05d.png"), "-c:v", "libx264", "-preset", "veryfast",
        "-crf", "14", "-pix_fmt", "yuv420p", str(mv)])
    return mv


# ------------------------------------------------------------- lớp video
def active(items, t, default=None):
    cur = default
    for it in items:
        if float(it["t"]) <= t + 1e-6:
            cur = it
    return cur


def build_base(src, framing, sections, dur, fps, theme, tmp, matte=None):
    cuts = sorted({0.0} | {float(f["t"]) for f in framing} | {float(s["t"]) for s in sections})
    cuts = [c for c in cuts if c < dur - 0.04] + [dur]

    canvas = tmp / "canvas.png"
    make_canvas(canvas, theme.get("bg", "#0C0422"))

    segs = []
    for i in range(len(cuts) - 1):
        t0, t1 = cuts[i], cuts[i + 1]
        if t1 - t0 < 0.05:
            continue
        f = active(framing, t0, framing[0])
        s = active(sections, t0, sections[0] if sections else {})

        p = f.get("preset", "full")
        x, y, w, h, r, z = PRESETS[p]
        z = float(f.get("zoom", z))
        px, py = float(f.get("pan_x", 0.5)), float(f.get("pan_y", 0.38))
        w, h = w - w % 2, h - h % 2

        wash = float(s.get("wash", 0)) if s else 0.0
        grad = s.get("grad") if s else None

        ins = ["-loop", "1", "-i", str(canvas),
               "-ss", f"{t0}", "-t", f"{t1-t0}", "-i", str(src)]
        # cắt theo tâm ngắm, phóng theo hệ số khung hình
        gr = s.get("grade", theme.get("grade")) if s else theme.get("grade")
        gfx = ""
        if gr:
            gfx = (",eq=contrast={c}:saturation={st}:brightness={b}"
                   .format(c=float(gr.get("contrast", 1.08)),
                           st=float(gr.get("saturation", 1.10)),
                           b=float(gr.get("brightness", 0.0))))
        chain = (f"[1:v]scale={int(w*z)}:{int(h*z)}:force_original_aspect_ratio=increase,"
                 f"crop={w}:{h}:'(iw-{w})*{px}':'(ih-{h})*{py}'{gfx},setsar=1[c];")
        last = "c"
        n = 2

        if wash > 0.01 and grad:
            g = tmp / f"grad_{i}.png"; make_gradient(w, h, grad[0], grad[1], g)
            ins += ["-i", str(g)]
            gi = n; n += 1
            if matte:
                # mặt nạ người: phủ màu chỉ ăn vào nền, người giữ nguyên màu thật
                ins += ["-ss", f"{t0}", "-t", f"{t1-t0}", "-i", str(matte)]
                feather = float(s.get("feather", 2.0))
                chain += (f"[{n}:v]scale={int(w*z)}:{int(h*z)}:force_original_aspect_ratio=increase,"
                          f"crop={w}:{h}:'(iw-{w})*{px}':'(ih-{h})*{py}',format=gray,"
                          f"negate,gblur=sigma={feather},"
                          f"lutyuv='y=val*{wash:.3f}'[wmr];")
                n += 1
                floor = float(s.get("floor", theme.get("floor", 0.60)))
                keep = float(s.get("floor_keep", theme.get("floor_keep", 0.22)))
                if floor < 0.99:
                    fr = tmp / f"floor_{i}.png"; make_floor_ramp(w, h, floor, keep, fr)
                    ins += ["-i", str(fr)]
                    chain += (f"[{n}:v]format=gray[fr];"
                              f"[wmr][fr]blend=all_mode=multiply,format=gray[wm];")
                    n += 1
                else:
                    chain += "[wmr]copy[wm];"
            else:
                wm = tmp / f"wash_{i}.png"
                make_wash_mask(w, h, wash, wm, float(s.get("protect", 0.88)))
                ins += ["-i", str(wm)]
                chain += f"[{n}:v]format=gray[wm];"
                n += 1
            rim = float(s.get("rim", theme.get("rim", 0.45))) if matte else 0.0
            chain += (f"[{last}]split=2[ca][cb];"
                      f"[cb][{gi}:v]blend=all_mode=overlay:all_opacity=1[tint];"
                      f"[tint][wm]alphamerge[tinta];"
                      f"[ca][tinta]overlay=0:0:format=auto[washed];")
            last = "washed"
            if rim > 0.01:
                ins += ["-ss", f"{t0}", "-t", f"{t1-t0}", "-i", str(matte)]
                chain += (f"[{n}:v]scale={int(w*z)}:{int(h*z)}:force_original_aspect_ratio=increase,"
                          f"crop={w}:{h}:'(iw-{w})*{px}':'(ih-{h})*{py}',format=gray,"
                          f"split=2[r1][r2];"
                          f"[r1]gblur=sigma=13[rb];"
                          f"[rb][r2]blend=all_mode=difference,"
                          f"lutyuv='y=val*{rim:.3f}'[rm];")
                n += 1
                chain += (f"[{gi}:v]format=rgba,split=2[g1][g2];[g1]nullsink;"
                          f"[g2][rm]alphamerge[rimlay];"
                          f"[{last}][rimlay]overlay=0:0:format=auto[rimmed];")
                last = "rimmed"

        if r > 0:
            mk = tmp / f"mask_{i}.png"; make_mask(w, h, r, mk)
            ins += ["-i", str(mk)]
            chain += f"[{n}:v]format=gray,scale={w}:{h}[mk];[{last}][mk]alphamerge[rounded];"
            last = "rounded"; n += 1

        chain += f"[0:v][{last}]overlay={x}:{y}:format=auto,format=yuv420p[v]"

        seg = tmp / f"seg_{i:03d}.mp4"
        sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"] + ins +
           ["-filter_complex", chain, "-map", "[v]", "-t", f"{t1-t0}",
            "-r", str(fps), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
            "-pix_fmt", "yuv420p", str(seg)])
        segs.append(seg)

    lst = tmp / "segs.txt"
    lst.write_text("".join(f"file '{s}'\n" for s in segs))
    base = tmp / "base.mp4"
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "concat",
        "-safe", "0", "-i", str(lst), "-c", "copy", str(base)])
    return base


# ------------------------------------------------------------- lớp đồ hoạ
def make_page(story, framing, sections, dur, tmp):
    els = list(story.get("graphics", []))

    # thẻ nào cũng cần viền neon, và mỗi lần đổi khung có thể kèm một cú loá
    for i, f in enumerate(framing):
        t0 = float(f["t"])
        t1 = float(framing[i + 1]["t"]) if i + 1 < len(framing) else dur
        p = f.get("preset", "full")
        x, y, w, h, r, _ = PRESETS[p]
        if r > 0 and not f.get("no_frame"):
            els.append({"module": "cardframe", "t": t0, "out": t1 - 0.03,
                        "x": x, "y": y, "w": w, "h": h, "r": r})
        if f.get("flash") and t0 > 0.05:
            els.append({"module": "flash", "t": round(t0 - 0.05, 3),
                        "dur": float(f.get("flash_dur", 0.16))})

    html = (HERE / "overlay_engine.html").read_text(encoding="utf-8")
    for key, name in [("FONT_MEDIUM", "Medium"), ("FONT_SEMIBOLD", "SemiBold"),
                      ("FONT_BOLD", "Bold"), ("FONT_EXTRABOLD", "ExtraBold")]:
        html = html.replace(key, (FONTS / f"BeVietnamPro-{name}.ttf").as_uri())

    blob = json.dumps({"els": els,
                       "captions": story.get("captions", []),
                       "sections": sections,
                       "caption_style": story.get("caption_style", {})}, ensure_ascii=False)
    html = html.replace("<script>", f"<script>window.STORY={blob};</script>\n<script>", 1)
    page = tmp / "overlay.html"
    page.write_text(html, encoding="utf-8")
    return page


def build_overlay(page, dur, fps, tmp):
    frames = tmp / "ov"
    frames.mkdir(exist_ok=True)
    n = int(math.ceil(dur * fps))
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=["--force-color-profile=srgb", "--font-render-hinting=none"])
        pg = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
        pg.goto(page.as_uri())
        pg.wait_for_selector("body[data-ready='1']")
        pg.wait_for_timeout(400)
        for i in range(n):
            pg.evaluate(f"setT({i/fps:.4f})")
            pg.screenshot(path=str(frames / f"{i:05d}.png"), omit_background=True)
            if i and i % 300 == 0:
                print(f"   … khung {i}/{n}", flush=True)
        b.close()
    return frames, n


def compose(base, frames, src, out, fps, dur, audio):
    args = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(base), "-framerate", str(fps), "-i", str(frames / "%05d.png")]
    fc = "[0:v][1:v]overlay=0:0:format=auto,format=yuv420p[v]"
    maps = ["-map", "[v]"]
    if has_audio(src):
        af = audio.get("filter", "loudnorm=I=-14:TP=-1.5:LRA=11")
        args += ["-i", str(src)]
        fc += f";[2:a]{af}[a]"
        maps += ["-map", "[a]", "-c:a", "aac", "-b:a", "160k"]
    sh(args + ["-filter_complex", fc] + maps +
       ["-t", f"{dur}", "-c:v", "libx264", "-preset", "medium", "-crf", "19",
        "-profile:v", "high", "-movflags", "+faststart", str(out)])


def main():
    sb = Path(sys.argv[1]).resolve()
    story = json.loads(sb.read_text(encoding="utf-8"))
    root = sb.parent
    src = (root / story["source"]).resolve()
    out = Path(story.get("output", "final.mp4"))
    if not out.is_absolute():
        out = root / out
    fps = int(story.get("fps", 30))

    _, _, sdur = probe(src)
    dur = float(story.get("duration") or sdur)
    framing = sorted(story.get("framing") or [{"t": 0, "preset": "full"}],
                     key=lambda f: float(f["t"]))
    sections = sorted(story.get("sections") or [], key=lambda s: float(s["t"]))
    if not sections:
        sections = [{"t": 0, "hl": "#EFFF5A"}]

    tmp = Path(tempfile.mkdtemp(prefix="aicap_"))
    try:
        theme = story.get("theme", {})
        matte = None
        if theme.get("matte", True) and any(float(x.get("wash", 0)) > 0.01 for x in sections):
            print("1/4  Tách người khỏi nền…", flush=True)
            matte = build_matte(src, tmp, fps, dur,
                                stride=int(theme.get("matte_stride", 1)),
                                width=int(theme.get("matte_width", 320)))
            if matte is None:
                print("     (chưa có rembg — lùi về mặt nạ elip)", flush=True)

        print("2/4  Dựng lớp video (khung hình + phủ màu nền)…", flush=True)
        base = build_base(src, framing, sections, dur, fps, theme, tmp, matte)

        print("3/4  Kết xuất phụ đề + đồ hoạ…", flush=True)
        page = make_page(story, framing, sections, dur, tmp)
        frames, n = build_overlay(page, dur, fps, tmp)

        print("4/4  Ghép và mã hoá…", flush=True)
        out.parent.mkdir(parents=True, exist_ok=True)
        compose(base, frames, src, out, fps, dur, story.get("audio", {}))
        print(f"Xong: {out}  ({dur:.1f}s · {n} khung · {fps}fps)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
