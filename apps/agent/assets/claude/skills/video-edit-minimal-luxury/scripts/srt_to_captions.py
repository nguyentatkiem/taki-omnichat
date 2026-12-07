#!/usr/bin/env python3
"""
srt_to_captions.py — Đổi file .srt thành mảng phụ đề NẢY TỪNG CHỮ cho storyboard.

    python3 srt_to_captions.py subs.srt > captions.json
    python3 srt_to_captions.py subs.srt --max 4 --hero "execution,viral" --big auto

Quy tắc đo từ video mẫu:
  - Mỗi cụm 1–4 từ, kéo dài 0,6–1,6 giây; mốc từng chữ nội suy đều trong cụm
  - Số và phần trăm (90%, 3X, 10.000) tự thành chữ `big`; từ trong --hero thành `hero`
  - Từ nối ngắn ngay trước big/hero (of, my, the, và, của…) thành `sm` để tạo phân cấp
  - Có thể đánh dấu ngay trong file srt:  *execution* = hero,  _nhỏ_ = sm
"""
import argparse, json, re, sys

SMALL = {"of", "my", "the", "a", "an", "và", "của", "là", "the", "to", "in", "on", "for", "với", "cho", "từ", "một"}


def parse(path):
    txt = open(path, encoding="utf-8-sig").read()
    out = []
    for blk in re.split(r"\n\s*\n", txt.strip()):
        lines = blk.strip().splitlines()
        if len(lines) < 2:
            continue
        m = re.search(r"(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)", lines[1] if "-->" in lines[1] else lines[0])
        if not m:
            continue
        g = list(map(int, m.groups()))
        t0 = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
        t1 = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000
        text = " ".join(l for l in lines[(2 if "-->" in lines[1] else 1):]).strip()
        out.append((t0, t1, text))
    return out


def classify(w, hero):
    raw = w.strip("*_").replace("\u2060", " ")
    if w.startswith("*") and w.endswith("*"):
        return raw, "hero"
    if w.startswith("_") and w.endswith("_"):
        return raw, "sm"
    if re.fullmatch(r"[\d.,]+\s?(%|x|X|k|K|tr|triệu|tỷ|\$)?", raw):
        return raw, "big"
    if raw.lower().strip(".,!?") in hero:
        return raw, "hero"
    return raw, ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("srt"); ap.add_argument("--max", type=int, default=4)
    ap.add_argument("--hero", default="")
    ap.add_argument("--y", type=int, default=650)
    a = ap.parse_args()
    hero = {h.strip().lower() for h in a.hero.split(",") if h.strip()}
    caps = []
    for t0, t1, text in parse(a.srt):
        # *hai từ* hoặc _hai từ_ được giữ thành một chữ
        text = re.sub(r"\*([^*]+)\*", lambda m: "*" + m.group(1).replace(" ", "\u2060") + "*", text)
        text = re.sub(r"_([^_]+)_", lambda m: "_" + m.group(1).replace(" ", "\u2060") + "_", text)
        words = text.split()
        # chia thành cụm tối đa --max từ, ưu tiên cắt tại dấu câu
        groups, cur = [], []
        for w in words:
            cur.append(w)
            if len(cur) >= a.max or re.search(r"[.,!?:;]$", w):
                groups.append(cur); cur = []
        if cur:
            groups.append(cur)
        n = sum(len(g) for g in groups)
        per = (t1 - t0) / max(n, 1)
        t = t0
        for g in groups:
            d = per * len(g)
            ws = []
            for i, w in enumerate(g):
                raw, cls = classify(w, hero)
                ws.append({"w": raw, "at": round(i * d / len(g), 2), "cls": cls})
            # cụm có chữ nhấn: mọi chữ còn lại co thành sm để tạo phân cấp (như "more than / 90% / of my students")
            if any(x["cls"] in ("big", "hero") for x in ws):
                for x in ws:
                    if not x["cls"]:
                        x["cls"] = "sm"
            layout = "stack" if any(x["cls"] in ("big", "hero") for x in ws) else "row"
            caps.append({"t": round(t, 2), "d": round(d, 2), "y": a.y, "layout": layout,
                         "words": [{k: v for k, v in x.items() if v != ""} for x in ws]})
            t += d
    json.dump(caps, sys.stdout, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
