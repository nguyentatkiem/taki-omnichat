#!/usr/bin/env python3
"""
render.py — Dựng video theo phong cách "Minimal Luxury" từ một storyboard JSON.

    python3 render.py storyboard.json

Quy trình:
  1. Lớp nền: cắt clip gốc theo từng đoạn khung hình (zoom/pan/drift), chèn B-roll
     theo mốc thời gian, chỉnh màu ấm, tối góc
  2. Chuyển cảnh zoom-blur / dip-to-black ở các mốc khai báo
  3. Lớp đồ hoạ + phụ đề nảy từng chữ: HTML, chụp từng khung qua Chromium
  4. Âm thanh: tiếng gốc chuẩn hoá + SFX sinh tự động + nhạc nền có duck
  5. (tuỳ chọn) bọc thành bố cục so sánh Before/After
"""
import json, math, os, shutil, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONTS = HERE.parent / "assets" / "fonts"
sys.path.insert(0, str(HERE))
W, H = 720, 1280


def sh(cmd, **kw):
    r = subprocess.run(cmd, shell=isinstance(cmd, str), capture_output=True, text=True, **kw)
    if r.returncode:
        sys.stderr.write((r.stderr or "")[-3000:])
        raise SystemExit(f"Lệnh thất bại: {cmd if isinstance(cmd,str) else ' '.join(map(str,cmd))}")
    return r.stdout


def probe(path):
    out = sh(["ffprobe", "-v", "error", "-show_entries", "stream=width,height,duration,codec_type",
              "-show_entries", "format=duration", "-of", "json", str(path)])
    j = json.loads(out)
    v = next((s for s in j.get("streams", []) if s.get("codec_type") == "video"), {})
    return v.get("width"), v.get("height"), float(j["format"]["duration"])


# ----------------------------------------------------------------- lớp nền
GRADE = "eq=contrast=1.07:saturation=1.04:brightness=-0.01,unsharp=5:5:0.35"


def build_base(story, root, framing, dur, fps, tmp):
    src = (root / story["source"]).resolve()
    segs, listfile = [], tmp / "segs.txt"
    for i, f in enumerate(framing):
        t0 = float(f["t"])
        t1 = float(framing[i + 1]["t"]) if i + 1 < len(framing) else dur
        L = t1 - t0
        if L < 0.04:
            continue
        s = (root / f["src"]).resolve() if f.get("src") else src
        st = float(f.get("src_t", t0 if not f.get("src") else 0))
        zoom = float(f.get("zoom", 1.0))
        drift = float(f.get("drift", 0.0))           # ví dụ 0.04 = phóng thêm 4% trong cả đoạn
        px, py = float(f.get("pan_x", 0.5)), float(f.get("pan_y", 0.45))
        n = int(round(L * fps))
        sw, shh = int(W * zoom), int(H * zoom)
        vf = (f"scale={sw}:{shh}:force_original_aspect_ratio=increase,"
              f"crop={W}:{H}:'(iw-{W})*{px}':'(ih-{H})*{py}',setsar=1,")
        if drift:
            vf += (f"zoompan=z='1+{drift}*on/{max(n,1)}':x='iw/2-(iw/zoom/2)':y='ih*{py}-(ih/zoom)*{py}'"
                   f":d=1:s={W}x{H}:fps={fps},")
        vf += GRADE
        if f.get("still"):
            vf += f",loop=loop=-1:size=1:start=0"
        seg = tmp / f"seg_{i:03d}.mp4"
        cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
        if f.get("still"):
            cmd += ["-loop", "1", "-i", str(s)]
        else:
            cmd += ["-ss", f"{st}", "-i", str(s)]
        cmd += ["-vf", vf + ",format=yuv420p", "-an", "-t", f"{L}", "-r", str(fps),
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", str(seg)]
        sh(cmd)
        segs.append(seg)
    listfile.write_text("".join(f"file '{s}'\n" for s in segs))
    base = tmp / "base.mp4"
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0",
        "-i", str(listfile), "-c", "copy", str(base)])
    return base


# ----------------------------------------------------------- chuyển cảnh
def apply_transitions(base, trans, fps, dur, tmp):
    """zoomblur: phóng + nhoè + tối nhanh rồi về lại. dip: xử lý ở lớp đồ hoạ."""
    zb = [t for t in trans if t.get("type", "zoomblur") == "zoomblur"]
    if not zb:
        return base
    from PIL import Image, ImageFilter, ImageEnhance
    fr = tmp / "bf"; fr.mkdir(exist_ok=True)
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(base),
        str(fr / "%05d.png")])
    files = sorted(fr.glob("*.png"))
    for t in zb:
        c = float(t["t"]); d = float(t.get("dur", 0.3)); strength = float(t.get("strength", 1.0))
        i0, i1 = int((c - d / 2) * fps), int((c + d / 2) * fps)
        for i in range(max(i0, 0), min(i1, len(files))):
            k = (i - i0) / max(i1 - i0 - 1, 1)             # 0→1
            p = math.sin(k * math.pi)                        # 0→1→0
            im = Image.open(files[i]).convert("RGB")
            z = 1 + 0.22 * p * strength
            nw, nh = int(W * z), int(H * z)
            im = im.resize((nw, nh), Image.BILINEAR).crop(((nw - W) // 2, (nh - H) // 2, (nw - W) // 2 + W, (nh - H) // 2 + H))
            im = im.filter(ImageFilter.GaussianBlur(14 * p * strength))
            im = ImageEnhance.Brightness(im).enhance(1 - 0.45 * p)
            im.save(files[i])
    out = tmp / "base_tr.mp4"
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-framerate", str(fps),
        "-i", str(fr / "%05d.png"), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16",
        "-pix_fmt", "yuv420p", str(out)])
    shutil.rmtree(fr, ignore_errors=True)
    return out


# ----------------------------------------------------------------- lớp đồ hoạ
def build_overlay(story, root, dur, fps, tmp):
    els = []
    th = story.get("theme", {})
    # vignette + grain nằm DƯỚI mọi cảnh toàn khung (thứ tự DOM = thứ tự lớp)
    if th.get("vignette", True):
        els.append({"module": "vignette", "t": 0, "out": dur, "opacity": th.get("vignette_opacity", 1)})
    if th.get("grain", True):
        els.append({"module": "grain", "t": 0, "out": dur, "opacity": th.get("grain_opacity", .10)})
    for e in story.get("graphics", []):
        e = dict(e)
        if e.get("img"):
            e["img"] = (root / e["img"]).resolve().as_uri()
        els.append(e)
    for tr in story.get("transitions", []):
        if tr.get("type") == "dip":
            d = float(tr.get("dur", 0.5))
            els.append({"module": "dip", "t": float(tr["t"]) - d / 2, "out": float(tr["t"]) + d / 2,
                        "dur_in": d / 2, "dur_out": d / 2})

    html = (HERE / "overlay_engine.html").read_text(encoding="utf-8")
    for k, f in [("FONT_REGULAR", "Regular"), ("FONT_MEDIUM", "Medium"), ("FONT_SEMIBOLD", "SemiBold"),
                 ("FONT_BOLD", "Bold"), ("FONT_EXTRABOLD", "ExtraBold"), ("FONT_BLACK", "Black")]:
        html = html.replace(k, (FONTS / f"Inter-{f}.otf").as_uri())
    blob = json.dumps({"els": els, "caps": story.get("captions", [])}, ensure_ascii=False)
    html = html.replace("<script>", f"<script>window.STORY={blob};</script>\n<script>", 1)
    page = tmp / "overlay.html"
    page.write_text(html, encoding="utf-8")

    frames = tmp / "ov"; frames.mkdir(exist_ok=True)
    n = int(math.ceil(dur * fps))
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--force-color-profile=srgb", "--font-render-hinting=none"])
        pg = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
        pg.goto(page.as_uri())
        pg.wait_for_selector("body[data-ready='1']")
        pg.wait_for_timeout(500)
        for i in range(n):
            pg.evaluate(f"setT({i/fps:.4f})")
            pg.screenshot(path=str(frames / f"{i:05d}.png"), omit_background=True)
            if i % 300 == 0:
                print(f"   … khung {i}/{n}", flush=True)
        b.close()
    return frames, n


# --------------------------------------------------------------------- âm thanh
def auto_sfx(story, dur):
    """Tự đặt SFX theo quy tắc đo từ video mẫu."""
    out = list(story.get("sfx", []))
    have = {(round(float(s["t"]), 1), s["type"]) for s in out}

    def add(t, k, g=1.0):
        if 0 <= t < dur and (round(t, 1), k) not in have:
            out.append({"t": round(t, 3), "type": k, "gain": g}); have.add((round(t, 1), k))

    for tr in story.get("transitions", []):
        add(float(tr["t"]) - 0.12, "impact" if tr.get("type", "zoomblur") == "zoomblur" else "whoosh", 1.0)
    for e in story.get("graphics", []):
        m = e["module"]
        if m in ("cutout", "pillars", "blackout"):
            add(float(e["t"]) - 0.05, "whoosh", 0.9)
        if m == "callout":
            add(float(e["t"]), "tick", 1.0)
        if m == "diamonds":
            for i in range(len(e.get("items", []))):
                add(float(e["t"]) + 0.1 + i * float(e.get("stagger", .6)), "pop", 0.8)
        if m == "labels":
            for it in e.get("items", []):
                add(float(e["t"]) + float(it.get("at", 0)), "tick", 0.8)
        if m == "outro":
            add(float(e["t"]) - 1.0, "riser", 1.0)
    for c in story.get("captions", []):
        for w in c.get("words", []):
            if w.get("cls") in ("big", "hero"):
                add(float(c["t"]) + float(w.get("at", 0)) - 0.03, "impact", 0.8)
    return sorted(out, key=lambda s: s["t"])


def build_audio(story, root, dur, tmp):
    import sfx as S
    import numpy as np
    src = (root / story["source"]).resolve()
    voice = tmp / "voice.wav"
    af = story.get("audio", {}).get("voice_filter", "loudnorm=I=-14:TP=-1.5:LRA=11")
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(src), "-vn",
        "-af", af, "-ar", str(S.SR), "-ac", "2", "-t", f"{dur}", str(voice)])
    sfx_list = auto_sfx(story, dur) if story.get("auto_sfx", True) else story.get("sfx", [])
    (root / "sfx_used.json").write_text(json.dumps(sfx_list, indent=1))  # để soát lại SFX đã đặt
    fx = tmp / "fx.wav"
    S.write_wav(S.mix(sfx_list, dur) * float(story.get("audio", {}).get("sfx_gain", 1.0)), fx)

    inputs = ["-i", str(voice), "-i", str(fx)]
    fc = "[1:a]aformat=channel_layouts=stereo[fx];"
    music = story.get("audio", {}).get("music")
    if music:
        inputs += ["-stream_loop", "-1", "-i", str((root / music).resolve())]
        mg = float(story.get("audio", {}).get("music_gain", 0.12))
        fc += (f"[2:a]volume={mg},aformat=channel_layouts=stereo,atrim=0:{dur}[m0];"
               f"[m0][0:a]sidechaincompress=threshold=0.05:ratio=6:attack=40:release=400[m];"
               f"[0:a][fx][m]amix=inputs=3:normalize=0:duration=first[a]")
    else:
        fc += "[0:a][fx]amix=inputs=2:normalize=0:duration=first[a]"
    out = tmp / "mix.wav"
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *inputs, "-filter_complex", fc,
        "-map", "[a]", "-t", f"{dur}", str(out)])
    return out, sfx_list


# --------------------------------------------------------------------- ghép
def compose(base, frames, audio, out, fps, dur):
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(base), "-framerate", str(fps), "-i", str(frames / "%05d.png"), "-i", str(audio),
        "-filter_complex", "[0:v][1:v]overlay=0:0:format=auto,format=yuv420p[v]",
        "-map", "[v]", "-map", "2:a", "-t", f"{dur}",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-profile:v", "high",
        "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(out)])


# ------------------------------------------------- bố cục so sánh Before/After
def compare_wrap(story, root, after, out, fps, dur, tmp):
    from PIL import Image, ImageDraw, ImageFont
    cfg = story["compare"]
    raw = (root / cfg["raw"]).resolve()
    bg = Image.new("RGB", (W, H), (242, 232, 232))
    px = bg.load()
    for y in range(H):
        k = max(0, (y - H * 0.42) / (H * 0.58))
        for x in range(W):
            kx = 0.5 + 0.5 * abs(x / W - 0.5) * 2
            r, g, b = 242, int(232 - 70 * k * kx), int(232 - 82 * k * kx)
            px[x, y] = (r, g, b)
    d = ImageDraw.Draw(bg)
    font = ImageFont.truetype(str(FONTS / "Inter-SemiBold.otf"), 26)
    lab = ImageFont.truetype(str(FONTS / "Inter-Medium.otf"), 22)
    title = cfg.get("title", "POV: your content after I edit it")
    tw = d.textlength(title, font=font)
    d.text(((W - tw) / 2, 150), title, fill=(20, 20, 20), font=font)
    # khung After (lớn, phải) và Before (nhỏ, trái)
    A = (300, 215, 390, 695); B = (30, 300, 265, 470)
    for (x, y, w, h), name in ((A, "After"), (B, "Before")):
        d.rounded_rectangle([x - 3, y - 3, x + w + 3, y + h + 3], radius=22, outline=(205, 60, 70), width=2)
        lw = d.textlength(name, font=lab) + 28
        d.rounded_rectangle([x + w / 2 - lw / 2, y - 24, x + w / 2 + lw / 2, y + 10], radius=10, fill=(20, 20, 20))
        d.text((x + w / 2 - lw / 2 + 14, y - 20), name, fill=(240, 240, 240), font=lab)
    bgp = tmp / "cmp_bg.png"; bg.save(bgp)
    vf = (f"[1:v]scale={A[2]}:{A[3]}:force_original_aspect_ratio=increase,crop={A[2]}:{A[3]},setsar=1[a];"
          f"[2:v]scale={B[2]}:{B[3]}:force_original_aspect_ratio=increase,crop={B[2]}:{B[3]},setsar=1[b];"
          f"[0:v][b]overlay={B[0]}:{B[1]}[t];[t][a]overlay={A[0]}:{A[1]},format=yuv420p[v]")
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-loop", "1", "-i", str(bgp),
        "-i", str(after), "-ss", f"{cfg.get('raw_t', 0)}", "-i", str(raw),
        "-filter_complex", vf, "-map", "[v]", "-map", "1:a", "-t", f"{dur}", "-r", str(fps),
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-c:a", "copy", "-movflags", "+faststart", str(out)])


def main():
    sb = Path(sys.argv[1]).resolve()
    story = json.loads(sb.read_text(encoding="utf-8"))
    root = sb.parent
    out = Path(story.get("output", "final.mp4"))
    if not out.is_absolute():
        out = root / out
    fps = int(story.get("fps", 30))
    _, _, sdur = probe((root / story["source"]).resolve())
    dur = float(story.get("duration") or sdur)
    framing = sorted(story.get("framing") or [{"t": 0}], key=lambda f: float(f["t"]))

    tmp = Path(tempfile.mkdtemp(prefix="mlux_"))
    try:
        print("1/5  Lớp nền + B-roll…", flush=True)
        base = build_base(story, root, framing, dur, fps, tmp)
        print("2/5  Chuyển cảnh…", flush=True)
        base = apply_transitions(base, story.get("transitions", []), fps, dur, tmp)
        print("3/5  Đồ hoạ + phụ đề…", flush=True)
        frames, n = build_overlay(story, root, dur, fps, tmp)
        print("4/5  Âm thanh + SFX…", flush=True)
        audio, used = build_audio(story, root, dur, tmp)
        print(f"     {len(used)} hiệu ứng âm thanh đã đặt")
        print("5/5  Ghép và mã hoá…", flush=True)
        out.parent.mkdir(parents=True, exist_ok=True)
        if story.get("compare"):
            after = tmp / "after.mp4"
            compose(base, frames, audio, after, fps, dur)
            compare_wrap(story, root, after, out, fps, dur, tmp)
        else:
            compose(base, frames, audio, out, fps, dur)
        print(f"Xong: {out}  ({dur:.1f}s, {n} khung)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
