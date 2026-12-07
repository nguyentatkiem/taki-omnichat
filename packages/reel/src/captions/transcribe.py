"""Chép lời từng từ (có mốc thời gian) cho nhiều file audio/video, chạy hoàn toàn trên máy.

Chạy: uv run --with mlx-whisper python -I transcribe.py jobs.json        (Mac chip Apple)
      uv run --with faster-whisper python -I transcribe.py jobs.json     (Windows / Linux / Mac Intel)
jobs.json: {"engine": "mlx" | "faster", "model": "large-v3-turbo", "language": "vi", "files": [{"in": "...", "out": "...json"}]}
Mỗi out: {"text": "...", "words": [{"text", "start", "end"}], "duration": giây}
"""
import json
import sys


def run_mlx(spec):
    import mlx_whisper

    repo = spec["model"] if "/" in spec["model"] else f"mlx-community/whisper-{spec['model']}"
    for f in spec["files"]:
        r = mlx_whisper.transcribe(
            f["in"], path_or_hf_repo=repo, word_timestamps=True, language=spec.get("language") or None,
            condition_on_previous_text=False, verbose=None,
        )
        words = [
            {"text": w["word"].strip(), "start": round(float(w["start"]), 3), "end": round(float(w["end"]), 3)}
            for s in r.get("segments", []) for w in s.get("words", []) if w.get("word", "").strip()
        ]
        dump(f["out"], r.get("text", "").strip(), words)


def run_faster(spec):
    from faster_whisper import WhisperModel

    model = WhisperModel(spec["model"], device="auto", compute_type="int8")
    for f in spec["files"]:
        segs, info = model.transcribe(f["in"], language=spec.get("language") or None, word_timestamps=True, vad_filter=True,
                                      condition_on_previous_text=False)
        words, texts = [], []
        for s in segs:
            texts.append(s.text.strip())
            for w in (s.words or []):
                if w.word.strip():
                    words.append({"text": w.word.strip(), "start": round(float(w.start), 3), "end": round(float(w.end), 3)})
        dump(f["out"], " ".join(texts), words)


def dump(path, text, words):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"text": text, "words": words}, fh, ensure_ascii=False)
    print(json.dumps({"out": path, "words": len(words)}, ensure_ascii=False), flush=True)


def main():
    with open(sys.argv[1], encoding="utf-8") as fh:
        spec = json.load(fh)
    (run_mlx if spec["engine"] == "mlx" else run_faster)(spec)


main()
