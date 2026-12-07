"""Voice chain + mood music (ducked) + SFX hits + loudnorm -14 LUFS. Reads timeline.json "audio".

usage: python mix_audio.py <timeline.json>
timeline.audio = {
  "voice": "work/aroll.mp4",
  "music": [{"t0": 0, "t1": 27.7, "mood": "hype", "gain": -16, "offset": 0}],   # or "file": "my.mp3"
  "sfx":   [{"t": 1.38, "name": "impact_3", "gain": -10}],
  "mix": "work/mix.wav", "duck": true
}
Paths are relative to the timeline file. "mood"/"name" resolve to the skill's own library
(assets/music/<mood>.mp3, assets/sfx/<name>.flac|wav) unless "music_dir"/"sfx_dir" point elsewhere.
Library beds are all -16 LUFS, so gain -16…-20 dB sits under the voice like the reference.
"""
import json
import os
import subprocess
import sys

tl_path = sys.argv[1]
base = os.path.dirname(os.path.abspath(tl_path))
tl = json.load(open(tl_path))
A = tl["audio"]
P = lambda p: p if os.path.isabs(p) else os.path.join(base, p)
dur = tl["duration"]
SKILL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def find(d, stem):
    for ext in ("", ".flac", ".wav", ".mp3", ".m4a"):
        f = os.path.join(d, stem + ext)
        if os.path.isfile(f):
            return f
    return None

# No voice (b-roll montage, music-only piece): a silent bed keeps the graph identical.
inputs = ["-i", P(A["voice"])] if A.get("voice") else ["-f", "lavfi", "-t", str(dur), "-i", "anullsrc=r=48000:cl=stereo"]
n_in = 1
graph = ["[0:a]highpass=f=80,afftdn=nf=-25,acompressor=threshold=-20dB:ratio=4:attack=5:release=80:makeup=4,"
         "equalizer=f=3500:t=q:w=1:g=2.5,equalizer=f=250:t=q:w=1:g=-2,alimiter=limit=0.89,aresample=48000[voice0]"]
music_labels = []
for i, m in enumerate(A.get("music", [])):
    f = P(m["file"]) if "file" in m else find(P(A.get("music_dir", os.path.join(SKILL, "assets/music"))), m["mood"])
    if not f or not os.path.exists(f):
        print("skip missing music", m)
        continue
    inputs += ["-stream_loop", "-1", "-i", f]
    idx, n_in = n_in, n_in + 1
    d = m["t1"] - m["t0"]
    xf = m.get("xfade", 0.12)
    graph.append(f"[{idx}:a]atrim=start={m.get('offset', 0)}:duration={d + xf},asetpts=PTS-STARTPTS,aresample=48000,"
                 f"afade=t=in:d={xf},afade=t=out:st={d}:d={xf},volume={m.get('gain', -20)}dB,adelay={int(m['t0'] * 1000)}:all=1[m{i}]")
    music_labels.append(f"[m{i}]")
sfx_labels = []
for i, s in enumerate(A.get("sfx", [])):
    f = find(P(A.get("sfx_dir", os.path.join(SKILL, "assets/sfx"))), s["name"]) or find(os.path.join(SKILL, "assets/sfx"), s["name"])
    if not f:
        print("skip missing sfx", s["name"])
        continue
    inputs += ["-i", f]
    idx, n_in = n_in, n_in + 1
    graph.append(f"[{idx}:a]aresample=48000,volume={s.get('gain', -14)}dB,adelay={int(max(0, s['t']) * 1000)}:all=1[s{i}]")
    sfx_labels.append(f"[s{i}]")

mix_in = ["[voice]"]
duck = bool(music_labels) and A.get("duck", True) and bool(A.get("voice"))
graph.append("[voice0]asplit=2[voice][vkey]" if duck else "[voice0]anull[voice]")
if music_labels:
    graph.append(f"{''.join(music_labels)}amix=inputs={len(music_labels)}:normalize=0:duration=longest[mus]")
    if duck:
        graph.append("[mus][vkey]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=300[musd]")
        mix_in.append("[musd]")
    else:
        mix_in.append("[mus]")
mix_in += sfx_labels
graph.append(f"{''.join(mix_in)}amix=inputs={len(mix_in)}:normalize=0:duration=longest,apad=whole_dur={dur},atrim=duration={dur},"
             "loudnorm=I=-14:TP=-1.0:LRA=4,aresample=48000[out]")
out = P(A.get("mix", "work/mix.wav"))
script = out + ".filter.txt"
open(script, "w").write(";\n".join(graph))
subprocess.run(["ffmpeg", "-v", "error", "-y", *inputs, "-/filter_complex", script, "-map", "[out]", "-ac", "2", out], check=True)
print("mix ->", out)
