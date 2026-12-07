"""Đọc nhiều đoạn bằng Microsoft Edge TTS, kèm mốc thời gian từng từ.

Chạy: uv run --with 'edge-tts>=7,<8' python -I edge_tts_batch.py jobs.json
jobs.json: {"out_dir": "...", "jobs": [{"id": "s01", "text": "...", "voice": "vi-VN-HoaiMyNeural",
            "rate": "+10%", "pitch": "+0Hz"}]}
Ghi <out_dir>/<id>.mp3 và <out_dir>/<id>.words.json = [{"text", "start", "end"}] (giây).
Tiến độ in ra stdout, mỗi dòng 1 JSON: {"ok": id} | {"retry": id, "attempt": n, "error": "..."} | {"split": id, "parts": n}
| {"fail": id, "error": "..."}.

Dịch vụ miễn phí hay trả rỗng ("No audio was received") khi gọi dồn dập → đọc TUẦN TỰ, nghỉ giữa các lần,
thử lại có giãn cách; câu vẫn lỗi thì tách theo dấu phẩy/chấm, đọc từng đoạn rồi ghép (giữ mốc thời gian từng từ).
Dịch vụ cũng có lúc treo kết nối không trả gì: mỗi lần thử có hạn chờ, mỗi cảnh có hạn tổng, hai cảnh liền lỗi
thì dừng cả lượt (dịch vụ đang chết — chạy lại sau, cảnh đã đọc xong được giữ lại).
"""
import asyncio
import json
import os
import re
import subprocess
import sys
import tempfile
import time

import edge_tts

BACKOFF_FULL = [1, 2, 3, 5, 8]
BACKOFF_PART = [1, 1.5, 2, 3, 4, 6, 8, 10]
GAP = 0.6  # nghỉ giữa các yêu cầu
ATTEMPT_TIMEOUT = 40  # giây cho 1 lần đọc (bình thường 1–5 giây)
RECEIVE_TIMEOUT = 15  # giây không nhận được gói nào → coi là treo
JOB_BUDGET = 180  # giây cho 1 cảnh, kể cả thử lại và tách đoạn
MAX_FAIL_STREAK = 2  # số cảnh liền nhau lỗi thì dừng cả lượt


def emit(**kw):
    print(json.dumps(kw, ensure_ascii=False), flush=True)


async def read_once(text, job):
    c = edge_tts.Communicate(text, job["voice"], rate=job.get("rate", "+0%"), pitch=job.get("pitch", "+0Hz"),
                             boundary="WordBoundary", connect_timeout=10, receive_timeout=RECEIVE_TIMEOUT)
    audio = bytearray()
    words = []
    async for ch in c.stream():
        if ch["type"] == "audio":
            audio += ch["data"]
        elif ch["type"] == "WordBoundary":
            s = ch["offset"] / 1e7
            words.append({"text": ch["text"], "start": round(s, 3), "end": round(s + ch["duration"] / 1e7, 3)})
    return audio, words


async def speak(text, job, backoff, deadline):
    last = None
    for attempt in range(len(backoff) + 1):
        left = deadline - time.monotonic()
        if left <= 1:
            raise RuntimeError(f"hết {JOB_BUDGET} giây cho cảnh này (lỗi cuối: {last})")
        try:
            audio, words = await asyncio.wait_for(read_once(text, job), timeout=min(ATTEMPT_TIMEOUT, left))
            if len(audio) < 2000 or not words:
                raise RuntimeError("không nhận được audio / mốc từ")
            await asyncio.sleep(GAP)
            return bytes(audio), words
        except Exception as e:  # noqa: BLE001 — dịch vụ trả rỗng / mạng chập chờn / treo
            last = "quá thời gian chờ" if isinstance(e, asyncio.TimeoutError) else (str(e) or type(e).__name__)
            if attempt < len(backoff):
                emit(retry=job["id"], attempt=attempt + 1, error=last[:120])
                await asyncio.sleep(min(backoff[attempt], max(0, deadline - time.monotonic())))
    raise RuntimeError(str(last))


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip() or 0)


async def synth(job, out_dir):
    mp3 = os.path.join(out_dir, job["id"] + ".mp3")
    deadline = time.monotonic() + JOB_BUDGET
    try:
        audio, words = await speak(job["text"], job, BACKOFF_FULL, deadline)
        with open(mp3, "wb") as f:
            f.write(audio)
    except RuntimeError as first_err:
        parts = [p.strip() for p in re.split(r"(?<=[,.;:!?…])\s+", job["text"]) if p.strip()]
        if len(parts) < 2 or deadline - time.monotonic() <= 1:
            raise RuntimeError(f"TTS lỗi ở {job['id']}: {first_err}")
        emit(split=job["id"], parts=len(parts))
        words, files, offset = [], [], 0.0
        with tempfile.TemporaryDirectory() as tmp:
            for k, p in enumerate(parts):
                try:
                    a, w = await speak(p, job, BACKOFF_PART, deadline)
                except RuntimeError as e:
                    raise RuntimeError(f"TTS lỗi ở {job['id']} (đoạn {k + 1}/{len(parts)}: {p[:40]}…): {e}")
                f = os.path.join(tmp, f"{k:02d}.mp3")
                with open(f, "wb") as fh:
                    fh.write(a)
                files.append(f)
                words += [{**x, "start": round(x["start"] + offset, 3), "end": round(x["end"] + offset, 3)} for x in w]
                offset += duration(f)
            lst = os.path.join(tmp, "list.txt")
            with open(lst, "w", encoding="utf-8") as fh:
                fh.write("".join(f"file '{f}'\n" for f in files))
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c:a", "libmp3lame",
                            "-b:a", "96k", mp3], check=True)
    with open(os.path.join(out_dir, job["id"] + ".words.json"), "w", encoding="utf-8") as f:
        json.dump(words, f, ensure_ascii=False)
    emit(ok=job["id"])


async def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        spec = json.load(f)
    failed = []
    streak = 0
    for i, j in enumerate(spec["jobs"]):  # tuần tự: gọi dồn dập là bị trả rỗng
        try:
            await synth(j, spec["out_dir"])
            streak = 0
        except RuntimeError as e:
            failed.append(str(e))
            emit(fail=j["id"], error=str(e)[:200])
            streak += 1
            rest = spec["jobs"][i + 1:]
            if streak >= MAX_FAIL_STREAK and rest:
                failed.append(f"Edge TTS không phản hồi ({streak} cảnh liền lỗi) — dừng, chưa đọc: "
                              f"{', '.join(x['id'] for x in rest)}. Chạy lại lệnh sau ít phút (cảnh đã đọc xong được giữ).")
                break
    if failed:
        raise SystemExit("\n".join(failed))


asyncio.run(main())
