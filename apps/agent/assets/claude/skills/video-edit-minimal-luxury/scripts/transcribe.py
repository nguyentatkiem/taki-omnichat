#!/usr/bin/env python3
"""
transcribe.py — TỰ TÁCH LỜI tiếng Việt từ clip, ra mốc từng từ, file .srt và phụ đề nảy chữ.

    python3 transcribe.py clean.mp4                       # → clean.words.json + clean.srt
    python3 transcribe.py clean.mp4 --captions captions.json --hero "AI,kỹ năng" --y 870
    python3 transcribe.py clean.mp4 --fix "cho i=Claude,fid loup=feedback loop"

Không cần người dùng xuất .srt từ CapCut nữa. Mô hình nhận dạng tiếng Việt (zipformer,
sherpa-onnx, ~70 MB) tải từ GitHub releases — nơi duy nhất thường mở trong môi trường
đóng; Hugging Face hay bị chặn nên không dùng whisper. Lần đầu chạy sẽ tải mô hình vào
~/.cache/mlux-asr/ và tự `pip install sherpa-onnx` nếu thiếu.

Đầu ra:
  <clip>.words.json   [{"w":"xin","s":0.00,"e":0.22}, …]  mốc thật từng từ
  <clip>.srt          cụm 1–4 từ, cắt tại chỗ ngắt hơi — để người dùng soát lại nếu muốn
  --captions          mảng captions cho storyboard, `at` lấy từ mốc nói thật, tự phân
                      hero/big/sm, layout stack khi có chữ nhấn

Mô hình nghe sai các từ tiếng Anh hay dùng trong giới AI (AI, edit, Claude, feedback
loop, content…). Bảng sửa mặc định FIXES đã bao quát những lỗi gặp nhiều; thêm --fix
cho từng clip. Sau khi chạy LUÔN đọc lại <clip>.srt một lượt: tên riêng, thuật ngữ và
số liệu phải đúng, vì phụ đề sai một từ là mất uy tín của cả video.
"""
import argparse, json, re, subprocess, sys, wave
from pathlib import Path

MODEL = "sherpa-onnx-zipformer-vi-int8-2025-04-20"
URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/{MODEL}.tar.bz2"
CACHE = Path.home() / ".cache" / "mlux-asr"

# Lỗi nghe hay gặp (chuỗi nhiều từ được ghép trước, từ đơn sau). Khoá viết thường.
FIXES = {
    "a i": "AI", "ây ai": "AI", "ê ai": "AI", "e i": "AI",
    "ex": "edit", "e x": "edit", "a x": "edit", "ax": "edit", "ét": "edit", "ét đít": "edit", "ê đít": "edit",
    "cho i": "Claude", "cờ lâu": "Claude", "cờ lốt": "Claude", "cờ lao": "Claude",
    "fid loup": "feedback loop", "f i d lo u p": "feedback loop", "phít bách lúp": "feedback loop",
    "phít bách": "feedback", "lúp": "loop",
    "cà i": "cài",
    "chát gi pi ti": "ChatGPT", "chat gpt": "ChatGPT", "gi pi ti": "GPT",
    "ti tóc": "TikTok", "tik tok": "TikTok", "phây búc": "Facebook", "diu túp": "YouTube",
    "công ten": "content", "công tent": "content", "cần ten": "content",
    "mác két ting": "marketing", "mác kịt ting": "marketing", "ma két ting": "marketing",
    "ô tô mây sần": "automation", "ốt tô mây sần": "automation",
    "prom": "prompt", "prôm": "prompt", "prompt": "prompt",
    "a gân": "agent", "ây gần": "agent", "ây dần": "agent",
    "kiu": "Q", "ca i": "KOL", "ki ô eo": "KOL",
}


def sh(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        sys.stderr.write(r.stderr[-2000:])
        raise SystemExit("lỗi: " + " ".join(map(str, cmd[:3])))
    return r.stdout


def ensure_model():
    d = CACHE / MODEL
    if (d / "tokens.txt").exists():
        return d
    CACHE.mkdir(parents=True, exist_ok=True)
    tgz = CACHE / f"{MODEL}.tar.bz2"
    print(f"Tải mô hình nhận dạng tiếng Việt (~70 MB) từ GitHub…", flush=True)
    sh(["curl", "-sSL", "--retry", "3", "-o", str(tgz), URL])
    sh(["tar", "xjf", str(tgz), "-C", str(CACHE)])
    tgz.unlink(missing_ok=True)
    return d


def ensure_lib():
    try:
        import sherpa_onnx  # noqa
    except ImportError:
        print("Cài sherpa-onnx…", flush=True)
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--break-system-packages", "sherpa-onnx"],
                       check=False)
    import sherpa_onnx
    return sherpa_onnx


def recognize(wav, d, threads=4):
    so = ensure_lib()
    import numpy as np
    rec = so.OfflineRecognizer.from_transducer(
        encoder=str(d / "encoder-epoch-12-avg-8.int8.onnx"),
        decoder=str(d / "decoder-epoch-12-avg-8.onnx"),
        joiner=str(d / "joiner-epoch-12-avg-8.int8.onnx"),
        tokens=str(d / "tokens.txt"), num_threads=threads, decoding_method="greedy_search")
    w = wave.open(str(wav)); sr = w.getframerate()
    a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    s = rec.create_stream(); s.accept_waveform(sr, a); rec.decode_stream(s)
    r = s.result
    toks = list(zip(r.tokens, r.timestamps))
    # ghép token BPE thành từ (token đầu từ bắt đầu bằng khoảng trắng hoặc ▁)
    words = []
    for tok, ts in toks:
        first = tok.startswith(" ") or tok.startswith("▁")
        tok = tok.lstrip(" ▁")
        if not tok:
            continue
        if first or not words:
            words.append({"w": tok, "s": float(ts), "e": float(ts)})
        else:
            words[-1]["w"] += tok; words[-1]["e"] = float(ts)
    # ước lượng mốc kết thúc = mốc bắt đầu từ sau (trừ chút hơi), từ cuối + 0,35s
    for i, wd in enumerate(words):
        nxt = words[i + 1]["s"] if i + 1 < len(words) else wd["s"] + 0.35
        wd["e"] = max(wd["e"] + 0.08, min(nxt - 0.02, wd["s"] + 0.9))
    return words


def apply_fixes(words, extra):
    fixes = dict(FIXES); fixes.update(extra)
    # ghép chuỗi nhiều từ trước (dài → ngắn)
    keys = sorted(fixes, key=lambda k: -len(k.split()))
    out = [dict(w, w=w["w"].lower()) for w in words]
    for k in keys:
        kk = k.split(); n = len(kk)
        i = 0
        while i <= len(out) - n:
            if [x["w"] for x in out[i:i + n]] == kk:
                out[i:i + n] = [{"w": fixes[k], "s": out[i]["s"], "e": out[i + n - 1]["e"]}]
            i += 1
    # viết hoa đầu câu (sau ngắt ≥ 0,6s)
    for i, w in enumerate(out):
        if i == 0 or w["s"] - out[i - 1]["e"] >= 0.6:
            if w["w"].islower():
                w["w"] = w["w"][0].upper() + w["w"][1:]
    return out


# Từ ghép hai âm tiết hay gặp: giữ liền thành một "chữ" trong phụ đề (như "phong cách" trong mẫu)
# Từ ghép hai âm tiết hay gặp: giữ liền thành một "chữ" trong phụ đề (như "phong cách" trong mẫu)
def _build_compounds():
    out = set()
    for line in """xin chào|tất cả|mọi người|bây giờ|thực sự|hoàn toàn|có thể|tự động|hiệu ứng|kỹ năng|nhân viên|
mạnh mẽ|hệ thống|phát triển|thành công|máy tính|chắc chắn|thất bại|cuộc chơi|hành động|quyết liệt|trở thành|
sự thật|kịch bản|xây dựng|cũng như|bước ra|đi vào|các bạn|chúng ta|chúng tôi|doanh nghiệp|kinh doanh|
khách hàng|sản phẩm|dịch vụ|thương hiệu|nội dung|công ty|công việc|thời gian|kết quả|vấn đề|giải pháp|
cách làm|bí mật|công thức|chìa khoá|chìa khóa|lưu ý|đầu tiên|cuối cùng|quan trọng|đơn giản|hiệu quả|
nhanh chóng|dễ dàng|miễn phí|tiết kiệm|lợi nhuận|doanh thu|chi phí|ngân sách|quảng cáo|bán hàng|tiếp thị|
nền tảng|ứng dụng|phần mềm|công cụ|công nghệ|trí tuệ|nhân tạo|học viên|chương trình|khoá học|khóa học|
bài học|kiến thức|kinh nghiệm|thành thạo|chuyên gia|chuyên nghiệp|tương lai|hiện tại|hôm nay|ngày mai|
rất nhiều|một chút|một số|nhiều hơn|tốt hơn|lớn hơn|mạnh hơn|làm việc|nỗ lực|kiên trì|kỷ luật|thói quen|
mục tiêu|kế hoạch|chiến lược|tư duy|suy nghĩ|cảm xúc|quyết định|lựa chọn|cơ hội|rủi ro|thử thách|khó khăn|
thành tựu|giá trị|ý nghĩa|cuộc sống|cuộc đời|gia đình|bạn bè|đồng nghiệp|đối tác|đầu tư|thị trường|
cạnh tranh|đối thủ|xu hướng|tiềm năng|hình ảnh|âm thanh|giọng nói|phụ đề|chuyển cảnh|biên tập|dựng phim|
quay phim|lớn lên|tiếp theo|đang xem|đó là|như vậy|ví dụ|thế nào|tại sao|bao nhiêu|ở đâu|hãy nhớ|
feedback loop""".replace("\n", "").split("|"):
        c = tuple(line.strip().lower().split())
        if len(c) == 2:
            out.add(c)
    return out


COMPOUNDS = _build_compounds()

# Bắt đầu cụm mới TRƯỚC các từ này (từ nối, chủ ngữ, mở mệnh đề)…
BREAK_BEFORE = {"nếu", "thì", "hãy", "và", "với", "bạn", "các bạn", "cũng như", "trong", "bây giờ", "ngay",
                "khi", "nhưng", "vì", "để", "mà", "là", "rồi", "sau", "trước", "hoặc", "còn", "tôi", "chúng ta",
                "chúng tôi", "mình", "nên", "đó là", "vậy", "thế", "nhé", "cho", "từ", "đến", "về", "theo"}
# …và kết thúc cụm SAU các từ này (trợ từ cuối mệnh đề)
BREAK_AFTER = {"này", "đó", "nhé", "nha", "ạ", "nữa", "thôi", "đi", "rồi", "không", "chứ", "đấy", "đây", "kia"}
# Luôn mở cụm mới trước các từ này, kể cả cụm trước mới có 1 đơn vị
BREAK_HARD = {"nếu", "hãy", "thì", "nhưng", "vì", "vậy"}
# Không bao giờ để cụm kết thúc bằng các từ này (chúng "đòi" từ đi sau)
NO_END = {"ngay", "rất", "quá", "không", "chưa", "đã", "đang", "sẽ", "cứ", "vẫn", "cũng", "các", "những",
          "một", "mỗi", "nhiều", "của", "và", "với", "cho", "từ", "để", "mà", "là", "bị", "được", "thêm", "khỏi"}


def units(words):
    """Ghép từ ghép hai âm tiết thành một đơn vị (một `w` trong phụ đề)."""
    out, i = [], 0
    while i < len(words):
        if i + 1 < len(words) and (words[i]["w"].lower(), words[i + 1]["w"].lower()) in COMPOUNDS \
                and words[i + 1]["s"] - words[i]["s"] < 0.6:
            out.append({"w": words[i]["w"] + " " + words[i + 1]["w"], "s": words[i]["s"], "e": words[i + 1]["e"]})
            i += 2
        else:
            out.append(dict(words[i])); i += 1
    return out


def group(words, max_words=4, gap=0.5):
    """Chia thành cụm 1–4 đơn vị: cắt khi ngắt hơi, trước từ nối / chủ ngữ, sau trợ từ, hoặc đủ từ.
    Người nói nhanh gần như không ngắt hơi, nên dựa vào từ nối là chính."""
    us = units(words)
    groups, cur = [], []
    for u in us:
        w = u["w"].lower()
        prev = cur[-1]["w"].lower() if cur else ""
        pause = cur and (u["s"] - cur[-1]["s"]) >= gap + 0.25
        full = len(cur) >= max_words and not (w in BREAK_AFTER and len(cur) == max_words)
        want = pause or w in BREAK_HARD or (w in BREAK_BEFORE and len(cur) >= 2) or full
        if cur and want and (prev not in NO_END or len(cur) >= max_words + 1 or pause):
            groups.append(cur); cur = []
        cur.append(u)
        if w in BREAK_AFTER and len(cur) >= 2:
            groups.append(cur); cur = []
    if cur:
        groups.append(cur)
    # cụm 1 đơn vị lẻ loi: nhập vào cụm trước nếu còn chỗ và không có ngắt hơi
    merged = []
    for g in groups:
        if merged and len(g) == 1 and len(merged[-1]) < max_words and g[0]["s"] - merged[-1][-1]["s"] < gap + 0.25:
            merged[-1] += g
        else:
            merged.append(g)
    return merged


def fmt(t):
    h = int(t // 3600); m = int(t % 3600 // 60); s = t % 60
    return f"{h:02d}:{m:02d}:{int(s):02d},{int(round((s - int(s)) * 1000)):03d}"


def write_srt(groups, path):
    lines = []
    for i, g in enumerate(groups, 1):
        lines.append(f"{i}\n{fmt(g[0]['s'])} --> {fmt(g[-1]['e'])}\n{' '.join(w['w'] for w in g)}\n")
    Path(path).write_text("\n".join(lines), encoding="utf-8")


def classify(w, hero):
    raw = w.strip(".,!?")
    if re.fullmatch(r"[\d.,]+\s?(%|x|X|k|K|tr|triệu|tỷ|\$)?", raw):
        return "big"
    if raw.lower() in hero:
        return "hero"
    return ""


SMALL = {"và", "của", "là", "với", "cho", "từ", "một", "các", "những", "thì", "mà", "để", "rất", "này"}


def captions(groups, hero, y, max_emph_ratio=0.25):
    caps = []
    for g in groups:
        t0 = g[0]["s"]; t1 = g[-1]["e"]
        ws = []
        for w in g:
            cls = classify(w["w"], hero)
            ws.append({"w": w["w"], "at": round(w["s"] - t0, 2), "cls": cls})
        emph = any(x["cls"] in ("big", "hero") for x in ws)
        # chữ nhấn thưa thôi: cách cụm nhấn trước ít nhất 3 cụm, không thì mất trọng tâm
        if emph and caps and any(c["layout"] == "stack" for c in caps[-3:]):
            for x in ws:
                if x["cls"] == "hero":
                    x["cls"] = ""
            emph = any(x["cls"] == "big" for x in ws)
        if emph:
            for x in ws:
                if not x["cls"]:
                    x["cls"] = "sm"
        else:
            for x in ws:
                if x["w"].lower() in SMALL and len(ws) > 2:
                    x["cls"] = "sm"
        caps.append({"t": round(t0, 2), "d": round(max(t1 - t0, 0.5), 2), "y": y,
                     "layout": "stack" if emph else "row",
                     "words": [{k: v for k, v in x.items() if v != ""} for x in ws]})
    # không để cụm chồng nhau
    for a, b in zip(caps, caps[1:]):
        if a["t"] + a["d"] > b["t"]:
            a["d"] = round(b["t"] - a["t"], 2)
    n_emph = sum(1 for c in caps if c["layout"] == "stack")
    if caps and n_emph / len(caps) > max_emph_ratio:
        print(f"  ! {n_emph}/{len(caps)} cụm có chữ nhấn — nhiều hơn 25%, bớt từ trong --hero", file=sys.stderr)
    return caps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("clip")
    ap.add_argument("--captions", help="ghi mảng captions cho storyboard ra file này")
    ap.add_argument("--hero", default="", help="từ khoá thành chữ hero, cách nhau bằng dấu phẩy")
    ap.add_argument("--fix", default="", help='sửa nghe sai: "sai=đúng,sai2=đúng2"')
    ap.add_argument("--y", type=int, default=650, help="tâm dọc phụ đề (xem face_y.py)")
    ap.add_argument("--max", type=int, default=4)
    ap.add_argument("--threads", type=int, default=4)
    a = ap.parse_args()
    clip = Path(a.clip).resolve()
    stem = clip.with_suffix("")

    wav = clip.with_suffix(".asr16.wav")
    sh(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(clip),
        "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", str(wav)])
    d = ensure_model()
    print("Nhận dạng giọng nói…", flush=True)
    words = recognize(wav, d, a.threads)
    wav.unlink(missing_ok=True)
    extra = {}
    for p in a.fix.split(","):
        if "=" in p:
            k, v = p.split("=", 1); extra[k.strip().lower()] = v.strip()
    words = apply_fixes(words, extra)
    Path(f"{stem}.words.json").write_text(json.dumps(words, ensure_ascii=False, indent=1), encoding="utf-8")
    gs = group(words, a.max)
    write_srt(gs, f"{stem}.srt")
    print(f"{len(words)} từ, {len(gs)} cụm → {stem}.words.json, {stem}.srt")
    print("Lời thoại:", " ".join(w["w"] for w in words))
    if a.captions:
        hero = {h.strip().lower() for h in a.hero.split(",") if h.strip()}
        caps = captions(gs, hero, a.y)
        Path(a.captions).write_text(json.dumps(caps, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{len(caps)} cụm phụ đề → {a.captions}")
    print("Đọc lại .srt: sửa tên riêng / thuật ngữ nghe sai bằng --fix rồi chạy lại nếu cần.")


if __name__ == "__main__":
    main()
