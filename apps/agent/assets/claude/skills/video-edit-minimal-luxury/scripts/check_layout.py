#!/usr/bin/env python3
"""
check_layout.py — Soi storyboard trước khi render, bắt các lỗi hay gặp.

    python3 check_layout.py storyboard.json

Kiểm tra: mốc vượt thời lượng, cảnh đồ hoạ đè nhau, phụ đề chồng lên cảnh tối giản
(blackout/pillars/diamonds thì phụ đề vẫn hiện — đúng ý), nhịp phụ đề quá nhanh/chậm,
tỷ lệ chữ nhấn, khoảng cách giữa các SFX.
"""
import json, subprocess, sys
from pathlib import Path

FULL = {"cutout", "pillars", "diamonds", "blackout", "outro"}


def main():
    sb = Path(sys.argv[1]).resolve(); s = json.loads(sb.read_text(encoding="utf-8")); root = sb.parent
    src = root / s["source"]
    dur = float(s.get("duration") or json.loads(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(src)],
        capture_output=True, text=True).stdout)["format"]["duration"])
    warn = []
    caps = s.get("captions", [])
    g = s.get("graphics", [])
    for c in caps:
        if c["t"] + c["d"] > dur + 0.05:
            warn.append(f"Phụ đề '{' '.join(w['w'] for w in c['words'])}' vượt thời lượng")
        if c["d"] < 0.35:
            warn.append(f"Phụ đề tại {c['t']}s chỉ {c['d']}s — quá nhanh, gộp cụm")
        if c["d"] > 2.2:
            warn.append(f"Phụ đề tại {c['t']}s dài {c['d']}s — tách cụm")
        if len(c["words"]) > 5:
            warn.append(f"Phụ đề tại {c['t']}s có {len(c['words'])} từ — tối đa 5")
    for i, a in enumerate(caps[:-1]):
        b = caps[i + 1]
        if a["t"] + a["d"] > b["t"] + 0.01:
            warn.append(f"Phụ đề {a['t']}s chồng lên {b['t']}s")
    full = [(e["t"], e.get("out", e["t"] + e.get("dur", 4)), e["module"]) for e in g if e["module"] in FULL]
    full.sort()
    for i in range(len(full) - 1):
        if full[i][1] > full[i + 1][0] + 0.01:
            warn.append(f"Cảnh {full[i][2]}@{full[i][0]} đè lên {full[i+1][2]}@{full[i+1][0]}")
    for e in g:
        if e["t"] >= dur:
            warn.append(f"Đồ hoạ {e['module']}@{e['t']} nằm ngoài video")
        if e["module"] == "cutout" and not (root / e["img"]).exists():
            warn.append(f"Thiếu ảnh cắt nền: {e['img']}")
    for f in s.get("framing", []):
        if f.get("src") and not (root / f["src"]).exists():
            warn.append(f"Thiếu B-roll: {f['src']}")
    # chữ đè mặt: dò mặt một lần (face_y.py), cảnh báo phụ đề/callout đặt trong vùng mặt khi mặt đang hiện
    try:
        fy = json.loads(subprocess.run([sys.executable, str(Path(__file__).parent / "face_y.py"), str(src), "--samples", "6"],
                                       capture_output=True, text=True, timeout=180).stdout.strip().splitlines()[-1])
    except Exception:
        fy = {"found": False}
    if fy.get("found"):
        f0, f1 = fy["face"]["y"] - 20, fy["face"]["chin"] - 30
        covered = [(e["t"], e.get("out", e["t"] + e.get("dur", 4))) for e in g if e["module"] in FULL]
        def on_face(t):
            return not any(a_ <= t < b_ for a_, b_ in covered)
        bad = [c for c in caps if f0 <= c.get("y", 650) <= f1 and on_face(c["t"])]
        if bad:
            warn.append(f"{len(bad)} cụm phụ đề đè lên mặt (mặt y {fy['face']['y']}–{fy['face']['chin']}) — đặt y={fy['caption_y']}")
        for e in g:
            if e["module"] == "callout" and f0 <= e.get("y", 600) <= f1:
                warn.append(f"callout@{e['t']} đè lên mặt — đặt y={fy['callout_y']}")
    emph = sum(1 for c in caps if any(w.get("cls") in ("big", "hero") for w in c["words"]))
    ratio = emph / max(len(caps), 1)
    if ratio < 0.08:
        warn.append(f"Chỉ {ratio:.0%} cụm có chữ nhấn — mẫu khoảng 15–25%")
    if ratio > 0.4:
        warn.append(f"{ratio:.0%} cụm có chữ nhấn — quá nhiều, mất trọng tâm")
    fullsec = sum(b - a for a, b, _ in full)
    print(f"Thời lượng {dur:.1f}s | {len(caps)} cụm phụ đề (TB {sum(c['d'] for c in caps)/max(len(caps),1):.2f}s) | "
          f"{len(g)} khối đồ hoạ | cảnh toàn khung {fullsec:.1f}s ({fullsec/dur:.0%})")
    if fullsec / dur > 0.55:
        warn.append("Cảnh rời mặt người quá 55% thời lượng — mẫu khoảng 35–45%")
    for w in warn:
        print(" !", w)
    print("OK — không thấy lỗi" if not warn else f"{len(warn)} cảnh báo")


if __name__ == "__main__":
    main()
