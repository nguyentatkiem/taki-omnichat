"""Synthesize the full SFX library (~170 sounds, 100% generated, royalty-free) + catalog.json.

usage: python gen_sfx.py <out_dir> [--only whoosh,impact] [--ext flac]
Each sound: <out_dir>/<name>.<ext>. Catalog: <out_dir>/catalog.json [{name, cat, dur, tags, use}].
Deterministic: same seed -> same files.
"""
import argparse
import json
import os
import sys
import zlib

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from dsp import (SR, autopan, bp, chirp, env_adsr, exp_dec, fade, fm, hp, karplus, lp, noise, normalize, osc, place,
                 reverb, soft_clip, supersaw, sweep_filter, to_stereo, tt)

REG = []


def sfx(name, cat, tags, use):
    def deco(fn):
        REG.append((name, cat, tags, use, fn))
        return fn
    return deco


def rng(seed):
    return np.random.default_rng(zlib.crc32(repr(seed).encode()))


# ---------------------------------------------------------------- transitions: whoosh / swoosh / swipe
def whoosh(d=.6, f0=500, f1=3500, peak=.55, pan=True, color="pink", r=None, tail=.0):
    r = r or rng(("wh", d, f0, f1))
    n = noise(d, color, r)
    x = sweep_filter(n, f0, f1, "band", q=.9, blocks=48)
    t = tt(d)
    env = np.where(t < d * peak, (t / (d * peak)) ** 2.2, np.exp(-(t - d * peak) / (d * (1 - peak) * .35)))
    x = fade(x * env, .002, .03)
    out = autopan(x, rate=1 / d, depth=.9, start=-.9) if pan else to_stereo(x)
    return reverb(out, wet=tail, length=.8) if tail else out


for i, (d, f0, f1, pk, tail) in enumerate([(.55, 400, 3200, .55, 0), (.35, 800, 5000, .6, 0), (.8, 300, 2500, .5, .15),
                                           (.45, 1200, 6000, .5, 0), (1.1, 200, 1800, .6, .2), (.6, 3000, 600, .45, 0),
                                           (.25, 1500, 7000, .7, 0), (.7, 500, 4000, .65, .25)]):
    sfx("whoosh" if i == 0 else f"whoosh_{i + 1}", "transition", ["whoosh", "vút", "chuyển cảnh", "chữ bay vào"],
        "chữ hero/mega vào, đổi cảnh, card trượt")(lambda d=d, f0=f0, f1=f1, pk=pk, tail=tail: whoosh(d, f0, f1, pk, tail=tail))

sfx("whoosh_fast", "transition", ["whoosh", "nhanh", "cut"], "jump cut nhanh, pill bật")(lambda: whoosh(.18, 2000, 8000, .6))
sfx("whoosh_slow", "transition", ["whoosh", "chậm", "fade"], "light leak, chuyển mood chậm")(lambda: whoosh(1.6, 150, 1500, .55, tail=.3))
sfx("whoosh_deep", "transition", ["whoosh", "trầm"], "iris tối mở ra, vào panel")(lambda: whoosh(.9, 80, 700, .55, color="brown", tail=.2))
sfx("whoosh_reverse", "transition", ["reverse", "hút vào"], "trước khi chữ lớn đập vào (đặt kết thúc đúng frame)")(
    lambda: whoosh(.7, 400, 4000, .95, tail=.1))


def swoosh(up=True, d=.4):
    f0, f1 = (300, 2400) if up else (2400, 300)
    x = chirp(f0, f1, d) * .25 + sweep_filter(noise(d, "white", rng(("sw", up, d))), f0 * 2, f1 * 2, "band", .6) * .8
    return autopan(fade(x * env_adsr(len(x), .05, d * .5, .4, d * .4)), 1 / d, .7, -.7)


for d in (.3, .5):
    sfx(f"swoosh_up{'' if d == .3 else '_2'}", "transition", ["swoosh", "lên", "bay lên"], "chữ/thẻ bay lên, số tăng")(lambda d=d: swoosh(True, d))
    sfx(f"swoosh_down{'' if d == .3 else '_2'}", "transition", ["swoosh", "xuống", "rơi"], "chữ rơi xuống, rời cảnh")(lambda d=d: swoosh(False, d))


def swipe(d=.22, f=4000, s=0):
    x = bp(noise(d, "white", rng(("swipe", d, f, s))), f * .5, f * 1.6) * env_adsr(int(d * SR), .01, d * .3, .5, d * .6)
    return autopan(fade(x), 1 / d, .8, -.8)


for i, (d, f) in enumerate([(.22, 4000), (.16, 6000), (.3, 2500), (.2, 8000)]):
    sfx("swipe" if i == 0 else f"swipe_{i + 1}", "ui", ["vuốt", "swipe", "lướt"], "vuốt màn hình điện thoại, lật thẻ")(lambda d=d, f=f, i=i: swipe(d, f, i))
for i, d in enumerate((.35, .55)):
    sfx(f"slide{'' if i == 0 else '_2'}", "ui", ["trượt", "slide", "panel"], "panel/thẻ trượt vào")(
        lambda d=d: autopan(fade(lp(noise(d, "pink", rng(("slide", d))), 1800) * env_adsr(int(d * SR), .03, .1, .7, d * .5)), 1 / d, .5, -.5))


# ---------------------------------------------------------------- impacts / booms / hits
def impact(f=70, d=.7, click=.8, body=1.0, seed=0, verb=.18, drop=2.5):
    t = tt(d)
    sub = np.sin(2 * np.pi * (f * t + f * drop * (1 - np.exp(-t * 18)) / 18)) * np.exp(-t * 5) * body
    cl = hp(noise(.06, "white", rng(("imp", seed))), 1500) * exp_dec(.06, 70) * click
    x = sub.copy()
    x[:len(cl)] += cl
    x += lp(noise(d, "brown", rng(("imp2", seed))), 300) * np.exp(-t * 9) * .6
    return reverb(soft_clip(normalize(x), 1.6), wet=verb, length=1.4)


for i, (f, d, c, v, dr) in enumerate([(70, .7, .8, .18, 2.5), (55, .9, .5, .25, 3), (90, .5, 1, .1, 2), (45, 1.2, .4, .3, 4),
                                      (110, .4, 1.2, .08, 1.5), (65, .8, .7, .35, 3.5)]):
    sfx("impact" if i == 0 else f"impact_{i + 1}", "impact", ["impact", "đập", "hit", "dấu"], "stamp, chữ mega đập, 100%, kết luận")(
        lambda f=f, d=d, c=c, v=v, dr=dr, i=i: impact(f, d, c, 1, i, v, dr))


def boom(f=42, d=1.6, seed=0):
    t = tt(d)
    x = np.sin(2 * np.pi * (f * t + 60 * (1 - np.exp(-t * 8)) / 8)) * np.exp(-t * 2.2)
    x += lp(noise(d, "brown", rng(("boom", seed))), 160) * np.exp(-t * 3) * .9
    return reverb(soft_clip(normalize(x), 2.2), wet=.3, length=2.4, damp=2)


for i, (f, d) in enumerate([(42, 1.6), (35, 2.2), (50, 1.2), (38, 3.0)]):
    sfx("boom" if i == 0 else f"boom_{i + 1}", "impact", ["boom", "nổ trầm", "bass"], "slam_bg hook, mở màn, con số lớn")(lambda f=f, d=d, i=i: boom(f, d, i))
for i, (f0, f1, d) in enumerate([(120, 28, 1.5), (90, 22, 2.5), (160, 35, 1.0)]):
    sfx(f"sub_drop{'' if i == 0 else '_' + str(i + 1)}", "impact", ["sub drop", "bass drop", "rơi"], "ngay sau riser, cảnh chuyển lớn")(
        lambda f0=f0, f1=f1, d=d: to_stereo(soft_clip(chirp(f0, f1, d) * np.exp(-tt(d) * 1.6), 1.5)))


def cine_hit(seed=0, d=2.5):
    a = boom(40 + seed * 4, d, seed)
    m = len(a)
    met = sum(np.sin(2 * np.pi * f * tt(d)) * np.exp(-tt(d) * (2 + k)) for k, f in enumerate([233, 351, 523, 787]))
    met = hp(met, 200) * .25
    b = reverb(met[:m] + hp(noise(d, "white", rng(("ch", seed))), 3000)[:m] * np.exp(-tt(d)[:m] * 12) * .5, .5, 3)
    return a + b[:m] * .7


for i in range(3):
    sfx(f"cinematic_hit{'' if i == 0 else '_' + str(i + 1)}", "impact", ["cinematic", "điện ảnh", "trailer"], "câu chốt, tiết lộ, title lớn")(lambda i=i: cine_hit(i))


def braam(d=2.8, f=55, seed=0):
    x = sum(supersaw(f * m, d, 5, .01, rng(("br", seed, m))) * g for m, g in [(1, 1), (2, .6), (1.5, .3)])
    x = lp(x, 900) * env_adsr(len(x), .04, .4, .7, 1.4)
    return reverb(soft_clip(normalize(x), 2.5), .35, 3)


sfx("braam", "impact", ["braam", "kèn đồng", "trailer", "căng"], "tuyên bố lớn kiểu trailer")(lambda: braam())
sfx("braam_2", "impact", ["braam", "trầm"], "tuyên bố lớn kiểu trailer")(lambda: braam(3.5, 41, 1))
sfx("transition_hit", "transition", ["whoosh+impact", "chuyển cảnh mạnh"], "đổi cảnh lớn có đập")(
    lambda: _combo(whoosh(.45, 400, 4000, .9), impact(), .4))


def _combo(a, b, at):
    n = max(len(a), int(at * SR) + len(b))
    out = np.zeros((n, 2))
    place(out, a, 0)
    place(out, b, at * SR)
    return out


sfx("transition_hit_2", "transition", ["whoosh+boom"], "đổi cảnh lớn có boom")(lambda: _combo(whoosh(.7, 300, 3000, .92, tail=.1), boom(48, 1.4, 5), .65))
sfx("transition_hit_3", "transition", ["riser+impact"], "build up ngắn rồi đập")(lambda: _combo(riser(1.0, 0), impact(80, .6, 1, 1, 9, .2), 1.0))
sfx("transition_hit_4", "transition", ["swoosh+pop"], "chuyển nhẹ vui")(lambda: _combo(swoosh(True, .3), pop(900, 0), .26))


# ---------------------------------------------------------------- risers / downlifters / reverse
def riser(d=1.0, seed=0, f0=180, f1=2400):
    t = tt(d)
    tone = sum(chirp(f0 * m, f1 * m, d) * g for m, g in [(1, .4), (1.5, .2), (2, .15)])
    nz = sweep_filter(noise(d, "white", rng(("ris", seed, d))), 800, 9000, "high", blocks=40) * .5
    x = (tone + nz) * (t / d) ** 2.2
    return reverb(to_stereo(fade(x, .01, .01)), .2, 1.2)


for i, d in enumerate([.5, 1.0, 2.0, 3.0, 4.0]):
    sfx(f"riser_{d:g}s" if i else "riser", "build", ["riser", "dâng lên", "build up", "căng dần"], f"dồn trước khoảnh khắc lớn {d:g}s (kết thúc đúng frame đập)")(lambda d=d, i=i: riser(d, i))


def downlifter(d=1.5, seed=0):
    t = tt(d)
    x = chirp(1800, 90, d) * .3 + sweep_filter(noise(d, "white", rng(("dl", seed))), 7000, 300, "low", blocks=40) * .7
    return reverb(to_stereo(fade(x * np.exp(-t * 1.8), .002, .05)), .25, 1.5)


for i, d in enumerate([1.0, 1.6, 2.5]):
    sfx(f"downlifter{'' if i == 0 else '_' + str(i + 1)}", "build", ["downlifter", "hạ xuống", "xả"], "sau cú đập, rời cảnh căng")(lambda d=d, i=i: downlifter(d, i))


def rev_cymbal(d=1.5, seed=0):
    x = hp(noise(d, "white", rng(("rc", seed))), 5000) * np.exp(-tt(d) * 3)
    x = reverb(x, .4, 1.6)[::-1]
    return fade(x, .01, .005)


for i, d in enumerate([.8, 1.5, 2.5]):
    sfx(f"reverse_cymbal{'' if i == 0 else '_' + str(i + 1)}", "build", ["reverse cymbal", "hút ngược", "dồn"], "đặt sao cho kết thúc đúng lúc chữ xuất hiện")(lambda d=d, i=i: rev_cymbal(d, i))


# ---------------------------------------------------------------- pops / blips / bubbles / ticks
def pop(f=900, seed=0, d=.12):
    t = tt(d)
    x = np.sin(2 * np.pi * (f * t - f * 2.2 * t * t)) * np.exp(-t * 38)
    return to_stereo(fade(x, .0005, .01))


for i, f in enumerate([900, 650, 1200, 500, 1600, 780]):
    sfx("pop" if i == 0 else f"pop_{i + 1}", "ui", ["pop", "bật", "emoji", "tag"], "emoji/pill/tag/chip bật ra")(lambda f=f, i=i: pop(f, i))


def bubble(f=400, d=.18):
    t = tt(d)
    x = np.sin(2 * np.pi * np.cumsum(f * (1 + 3 * t / d)) / SR) * env_adsr(len(t), .003, .05, .4, d * .6)
    return to_stereo(x)


for i, f in enumerate([400, 600, 300]):
    sfx(f"bubble{'' if i == 0 else '_' + str(i + 1)}", "ui", ["bong bóng", "bubble", "vui"], "sticker vui, chat bubble")(lambda f=f: bubble(f))


def blip(f=1500, d=.07, kind="square"):
    return to_stereo(lp(osc(f, d, kind), 6000) * exp_dec(d, 30) * .5)


for i, (f, k) in enumerate([(1500, "square"), (2200, "sine"), (900, "square"), (3000, "tri"), (1200, "saw")]):
    sfx("blip" if i == 0 else f"blip_{i + 1}", "ui", ["blip", "bíp", "số", "HUD"], "HUD/số nhảy/icon nhỏ")(lambda f=f, k=k: blip(f, .07, k))


def tick(f=3200, rate=180, d=.05, s=0):
    x = np.sin(2 * np.pi * f * tt(d)) * exp_dec(d, rate) + hp(noise(d, "white", rng(("tk", s))), 4000) * exp_dec(d, 400) * .4
    return to_stereo(x * .8)


for i, (f, r) in enumerate([(3200, 180), (2400, 220), (4200, 260)]):
    sfx("tick" if i == 0 else f"tick_{i + 1}", "ui", ["tick", "đồng hồ", "đếm"], "counter mỗi bước, kim đồng hồ")(lambda f=f, r=r, i=i: tick(f, r, .05, i))


def clock_loop(d=4.0, bpm=120, tock=True):
    out = np.zeros((int(d * SR), 2))
    step = 60 / bpm
    for k in range(int(d / step)):
        place(out, tick(3200 if (k % 2 == 0 or not tock) else 2300, 200), k * step * SR)
    return out


sfx("clock_ticking", "ui", ["tích tắc", "đồng hồ chạy", "thời gian"], "nói về thời gian, deadline (4s loop)")(lambda: clock_loop())
sfx("clock_ticking_fast", "ui", ["tích tắc nhanh", "gấp"], "áp lực thời gian")(lambda: clock_loop(3, 240))


def countdown_beep():
    out = np.zeros((int(3.4 * SR), 2))
    for k in range(3):
        place(out, to_stereo(osc(880, .15, "sine") * env_adsr(int(.15 * SR), .002, .05, .6, .08) * .6), k * SR)
    place(out, to_stereo(osc(1760, .5, "sine") * env_adsr(int(.5 * SR), .002, .1, .6, .3) * .7), 3 * SR)
    return out


sfx("countdown_321", "ui", ["đếm ngược", "3 2 1"], "đếm ngược 3-2-1 (beep cuối ở 3.0s)")(countdown_beep)


# ---------------------------------------------------------------- clicks / typing / keyboard
def click(f=4000, s=0, d=.03):
    x = bp(noise(d, "white", rng(("ck", s, f))), f * .6, f * 1.6) * exp_dec(d, 160)
    x += np.sin(2 * np.pi * f * .4 * tt(d)) * exp_dec(d, 300) * .4
    return to_stereo(x)


for i, f in enumerate([4000, 3000, 5200, 2500, 6000]):
    sfx("click" if i == 0 else f"click_{i + 1}", "ui", ["click", "bấm", "chuột"], "bấm nút, chọn mục")(lambda f=f, i=i: click(f, i))
sfx("mouse_click", "ui", ["chuột", "click đôi"], "bấm chuột trên UI showcase")(lambda: _combo(click(3500, 11), click(2800, 12), .08))


def typing(d=2.0, cps=11, s=0):
    r = rng(("type", s, d))
    out = np.zeros((int(d * SR), 2))
    tpos = 0.0
    while tpos < d - .05:
        f = r.uniform(2500, 5500)
        place(out, click(f, int(r.integers(1e6)), .035) * r.uniform(.4, 1), tpos * SR)
        tpos += r.exponential(1 / cps) + .025
    return out


for d in (1, 2, 4):
    sfx(f"typing_{d}s", "ui", ["gõ phím", "typing", "bàn phím"], "prompt_box gõ chữ, search bar")(lambda d=d: typing(d, 11, d))
sfx("keyboard_enter", "ui", ["enter", "gửi lệnh"], "gõ xong bấm Enter")(lambda: _combo(click(2200, 30, .05), click(1500, 31, .05), .012))


# ---------------------------------------------------------------- chimes / notifications / success / error
def bell(f=1320, d=1.2, partials=((1, .4, 4), (2, .25, 6), (3, .15, 8), (4.2, .08, 10))):
    t = tt(d)
    return sum(g * np.sin(2 * np.pi * f * m * t) * np.exp(-r * t) for m, g, r in partials)


for i, f in enumerate([1320, 1046, 1568, 880]):
    sfx("ding" if i == 0 else f"ding_{i + 1}", "chime", ["ding", "chuông", "kết luận"], "kết luận, đáp án, check ✅")(lambda f=f: reverb(bell(f), .2, 1.2))


def arp_chime(notes, step=.08, d=1.4, kind="bell"):
    out = np.zeros((int((len(notes) * step + d) * SR), 2))
    for k, f in enumerate(notes):
        tone = bell(f, d) if kind == "bell" else fm(f, d, 3.5, 1.5, 6) * np.exp(-tt(d) * 3) * .5
        place(out, tone, k * step * SR)
    return reverb(out, .25, 1.4)


N = lambda m: 440 * 2 ** ((m - 69) / 12)
sfx("success", "chime", ["thành công", "success", "hoàn thành"], "hoàn tất, kết quả tốt")(lambda: arp_chime([N(72), N(76), N(79), N(84)]))
sfx("success_2", "chime", ["thành công", "level up"], "đạt mục tiêu")(lambda: arp_chime([N(67), N(72), N(76), N(79), N(84)], .06, 1.2, "fm"))
sfx("success_3", "chime", ["hoàn thành nhẹ"], "check mục cuối checklist")(lambda: arp_chime([N(76), N(83)], .1, 1.0))
sfx("level_up", "chime", ["lên cấp", "game"], "nâng cấp, mở khoá")(lambda: _seq([blip(N(m), .09, "square") for m in [60, 64, 67, 72, 76, 79, 84]], .07))


def _mix(parts):
    out = np.zeros((max(len(p) for p in parts), 2))
    for p in parts:
        place(out, p, 0)
    return out


def _seq(parts, step):
    out = np.zeros((int((len(parts) * step + .3) * SR), 2))
    for k, p in enumerate(parts):
        place(out, p, k * step * SR)
    return out


for i, notes in enumerate([[N(84), N(88)], [N(79), N(84), N(91)], [N(88), N(84)], [N(76), N(81)], [N(91), N(91)]]):
    sfx("notification" if i == 0 else f"notification_{i + 1}", "chime", ["thông báo", "notification", "tin nhắn", "đơn hàng"],
        "thông báo đẩy, tin nhắn mới, đơn hàng")(lambda notes=notes: arp_chime(notes, .11, .7, "fm"))
sfx("message_sent", "chime", ["gửi tin", "send"], "gửi tin nhắn, gửi prompt")(lambda: to_stereo(chirp(600, 1400, .18) * env_adsr(int(.18 * SR), .005, .05, .5, .1) * .5))
sfx("error", "chime", ["lỗi", "sai", "error", "buzz"], "sai lầm, ❌, cách cũ")(lambda: to_stereo(lp(osc(150, .45, "saw") + osc(155, .45, "saw"), 1200) * env_adsr(int(.45 * SR), .005, .05, .8, .1) * .4))
sfx("error_2", "chime", ["lỗi", "từ chối"], "sai lầm nhẹ")(lambda: _seq([to_stereo(osc(330, .12, "square") * .25), to_stereo(osc(220, .2, "square") * .25)], .14))
sfx("wrong_buzzer", "chime", ["sai", "buzzer", "gameshow"], "câu trả lời sai kiểu gameshow")(lambda: to_stereo(soft_clip(lp(osc(110, .8, "square") * osc(5, .8, "square") * .5 + osc(116, .8, "saw") * .4, 2500), 1.5) * .6))
sfx("correct", "chime", ["đúng", "chính xác", "gameshow"], "đáp án đúng")(lambda: arp_chime([N(76), N(80), N(83)], .09, .9, "fm"))
sfx("coin", "chime", ["xu", "tiền", "coin"], "tiền, doanh thu, giá")(lambda: _seq([to_stereo(osc(N(83), .08, "square") * .25), to_stereo(osc(N(88), .5, "square") * np.exp(-tt(.5) * 6) * .25)], .07))
sfx("coin_2", "chime", ["tiền rơi", "xu"], "tiền rơi, nhận thưởng")(lambda: reverb(bell(2400, .6, ((1, .4, 9), (2.7, .2, 14), (5.1, .1, 18))), .15, .8))


def cash_register():
    out = np.zeros((int(1.4 * SR), 2))
    place(out, click(1800, 51, .05), 0)
    place(out, click(1500, 52, .05), .09 * SR)
    place(out, to_stereo(bell(2637, 1.2, ((1, .5, 3), (2.4, .2, 5), (3.9, .1, 7)))), .2 * SR)
    place(out, to_stereo(lp(noise(.4, "pink", rng("drawer")), 1500) * env_adsr(int(.4 * SR), .02, .1, .5, .2) * .5), .25 * SR)
    return out


sfx("cash_register", "chime", ["ka-ching", "bán hàng", "doanh thu", "tiền"], "chốt đơn, doanh thu tăng")(cash_register)
sfx("money_count", "chime", ["đếm tiền", "tiền"], "tiền, lương, thu nhập")(lambda: _seq([swipe(.06, 5000 + 300 * k, k) for k in range(12)], .07))
sfx("alarm", "chime", ["báo thức", "cảnh báo"], "cảnh báo, deadline")(lambda: to_stereo(np.concatenate([osc(1000, .12, "square") * .25 if k % 2 == 0 else np.zeros(int(.08 * SR)) for k in range(12)])))
sfx("phone_vibrate", "chime", ["rung điện thoại", "vibrate"], "điện thoại rung, có cuộc gọi")(lambda: to_stereo(np.concatenate([lp(osc(170, .4, "saw"), 400) * .7, np.zeros(int(.25 * SR))] * 2)))
sfx("phone_ring", "chime", ["chuông điện thoại"], "cuộc gọi")(lambda: _seq([to_stereo((osc(N(81), .09) + osc(N(85), .09)) * .25) for _ in range(10)], .1))


# ---------------------------------------------------------------- tech / glitch / HUD / sci-fi
def glitch(d=.4, seed=0):
    r = rng(("gl", seed))
    out = np.zeros(int(d * SR))
    p = 0
    while p < len(out):
        seglen = int(r.uniform(.01, .06) * SR)
        kind = r.integers(4)
        if kind == 0:
            seg = osc(r.uniform(200, 3000), seglen / SR, "square") * .4
        elif kind == 1:
            seg = noise(seglen / SR, "white", r) * .5
        elif kind == 2:
            seg = np.round(osc(r.uniform(60, 400), seglen / SR, "saw") * 3) / 3 * .5
        else:
            seg = np.zeros(seglen)
        seg = np.resize(seg, seglen)[:len(out) - p]
        out[p:p + len(seg)] = seg
        p += seglen
    return to_stereo(fade(out, .001, .01))


for i, d in enumerate([.3, .5, .2, .8, .4, 1.2]):
    sfx("glitch" if i == 0 else f"glitch_{i + 1}", "tech", ["glitch", "nhiễu", "lỗi số", "AI"], "glitch cut, chữ RGB split, AI")(lambda d=d, i=i: glitch(d, i))
sfx("static", "tech", ["nhiễu TV", "static"], "TV nhiễu, mất tín hiệu")(lambda: to_stereo(bp(noise(1.0, "white", rng("st")), 1000, 9000) * .35 * fade(np.ones(SR), .05, .2)))
sfx("static_burst", "tech", ["nhiễu ngắn"], "cắt glitch")(lambda: to_stereo(hp(noise(.15, "white", rng("stb")), 2000) * .6))


def data_burst(d=.6, seed=0):
    r = rng(("db", seed))
    return _seq([blip(r.uniform(800, 4000), .03, "square") for _ in range(int(d / .035))], .035)


for i, d in enumerate([.6, 1.0, 1.6]):
    sfx(f"data_burst{'' if i == 0 else '_' + str(i + 1)}", "tech", ["dữ liệu", "data", "xử lý", "computer"], "dashboard, số liệu chạy, AI xử lý")(lambda d=d, i=i: data_burst(d, i))


def scan(d=1.2, seed=0):
    t = tt(d)
    x = np.sin(2 * np.pi * np.cumsum(800 + 600 * np.sin(2 * np.pi * 2.5 * t)) / SR) * .25
    x += bp(noise(d, "white", rng(("scan", seed))), 3000, 6000) * .15 * (.5 + .5 * np.sin(2 * np.pi * 10 * t))
    return autopan(fade(x * env_adsr(len(t), .05, .1, .8, .2)), 1 / d, .8, -.8)


sfx("scan", "tech", ["quét", "scan", "nhận diện"], "HUD quét mặt, AI phân tích")(lambda: scan())
sfx("scan_2", "tech", ["quét nhanh"], "quét ngắn")(lambda: scan(.6, 1))
sfx("hud_lock", "tech", ["khoá mục tiêu", "lock", "HUD"], "HUD khoá mặt xong")(lambda: _seq([blip(2000, .05, "sine"), blip(2000, .05, "sine"), blip(3000, .15, "sine")], .09))
sfx("hud_lock_2", "tech", ["lock on"], "khoá mục tiêu")(lambda: _combo(blip(1500, .04), to_stereo(chirp(1200, 2400, .25) * env_adsr(int(.25 * SR), .005, .05, .6, .15) * .4), .05))
for i, (f0, f1) in enumerate([(400, 1600), (1600, 400)]):
    nm = "ui_open" if i == 0 else "ui_close"
    sfx(nm, "tech", ["mở UI", "đóng UI", "cửa sổ"], "mở/đóng cửa sổ, panel")(lambda f0=f0, f1=f1: to_stereo((chirp(f0, f1, .2) * .3 + bp(noise(.2, "white", rng((f0,))), 2000, 8000) * .2) * env_adsr(int(.2 * SR), .005, .05, .6, .1)))
for i, f in enumerate([1000, 1500, 700, 2000]):
    sfx(f"beep_computer{'' if i == 0 else '_' + str(i + 1)}", "tech", ["beep", "máy tính", "robot"], "AI/robot trả lời")(lambda f=f, i=i: _seq([blip(f * (1 + .25 * (k % 3)), .06, "sine") for k in range(3 + i)], .08))
sfx("power_up", "tech", ["khởi động", "power up", "sạc"], "bật lên, kích hoạt AI")(lambda: reverb(to_stereo(chirp(80, 1600, 1.0) * (tt(1.0) ** .5) * .4 + 0), .2, 1))
sfx("power_down", "tech", ["tắt", "power down"], "tắt, thất bại, hết pin")(lambda: reverb(to_stereo(chirp(1600, 50, 1.0) * np.exp(-tt(1.0) * 1.5) * .45), .2, 1))
sfx("laser", "tech", ["laser", "bắn"], "tia sáng, chữ bắn ra")(lambda: to_stereo(chirp(3000, 300, .25) * exp_dec(.25, 8) * .4))
sfx("teleport", "tech", ["dịch chuyển", "xuất hiện"], "đối tượng xuất hiện thần kỳ")(lambda: reverb(to_stereo(fm(600, .8, 3.01, 6, 2) * np.sin(np.pi * tt(.8) / .8) * .4), .4, 1.5))
sfx("hologram", "tech", ["hologram", "ảo"], "UI nổi, hologram")(lambda: reverb(to_stereo(sum(osc(f, 1.5, "sine") for f in (520, 523.5, 780)) * env_adsr(int(1.5 * SR), .3, .2, .7, .8) * .2 * (1 + .3 * np.sin(2 * np.pi * 6 * tt(1.5)))), .4, 2))
sfx("drone_tech", "tech", ["drone", "nền căng", "công nghệ"], "nền căng dưới cảnh tech (3s)")(lambda: to_stereo(lp(supersaw(55, 3, 5, .006, rng("dt")), 500) * env_adsr(int(3 * SR), .8, .2, .8, 1) * .5))


# ---------------------------------------------------------------- magic / sparkle / shimmer
def sparkle(d=1.2, n=14, seed=0):
    r = rng(("sp", seed))
    out = np.zeros((int(d * SR), 2))
    for k in range(n):
        f = r.uniform(3000, 8000)
        place(out, to_stereo(np.sin(2 * np.pi * f * tt(.15)) * exp_dec(.15, 30) * r.uniform(.1, .3), r.uniform(-1, 1)), r.uniform(0, d * .7) * SR)
    return reverb(out, .4, 1.2)


for i in range(4):
    sfx("sparkle" if i == 0 else f"sparkle_{i + 1}", "magic", ["lấp lánh", "sparkle", "phép màu", "✨"], "✨ xuất hiện, highlight, đẹp")(lambda i=i: sparkle(1.0 + .3 * i, 10 + 4 * i, i))
for i in range(3):
    sfx("shimmer" if i == 0 else f"shimmer_{i + 1}", "magic", ["shimmer", "lung linh", "ánh sáng"], "light leak, mood happy, end card")(
        lambda i=i: reverb(to_stereo(hp(noise(1.6, "white", rng(("sh", i))), 6000 + 1000 * i) * env_adsr(int(1.6 * SR), .6, .2, .6, .8) * .5), .3, 1.5))
for i, root in enumerate([72, 76, 69]):
    sfx("magic" if i == 0 else f"magic_{i + 1}", "magic", ["phép thuật", "magic", "biến hoá", "🪄"], "biến hoá, trước→sau, AI làm phép")(
        lambda root=root, i=i: _combo(arp_chime([N(root + s) for s in (0, 4, 7, 11, 14, 19)], .05, 1.2, "fm"), sparkle(1.2, 12, i + 10), .1))
sfx("fairy_dust", "magic", ["bụi tiên", "nhẹ nhàng"], "mood mellow, chuyển nhẹ")(lambda: sparkle(2.0, 30, 99))


# ---------------------------------------------------------------- camera / paper / stamp / misc foley-ish
def shutter(s=0):
    out = np.zeros((int(.35 * SR), 2))
    place(out, click(2500, 70 + s, .04) * 1.2, 0)
    place(out, to_stereo(bp(noise(.08, "white", rng(("sh2", s))), 1000, 5000) * exp_dec(.08, 40) * .6), .02 * SR)
    place(out, click(1800, 80 + s, .04), .12 * SR)
    return out


sfx("camera_shutter", "foley", ["chụp ảnh", "camera", "shutter"], "ảnh chụp màn hình xuất hiện, flash")(lambda: shutter())
sfx("camera_shutter_2", "foley", ["chụp liên tiếp"], "nhiều ảnh xuất hiện")(lambda: _seq([shutter(k) for k in range(3)], .18))
sfx("flash_pop", "foley", ["flash", "chớp sáng"], "flash trắng")(lambda: _combo(impact(150, .3, 1.5, .3, 77, .05, 1), sparkle(.6, 6, 5), 0))
sfx("paper", "foley", ["giấy", "lật trang"], "lật trang, tài liệu")(lambda: to_stereo(bp(noise(.4, "white", rng("pp")), 1500, 7000) * env_adsr(int(.4 * SR), .03, .1, .4, .25) * (1 + .5 * np.sin(2 * np.pi * 23 * tt(.4))) * .5))
sfx("paper_2", "foley", ["vò giấy"], "bỏ đi, gạch bỏ")(lambda: to_stereo(bp(noise(.7, "white", rng("pp2")), 800, 6000) * np.abs(noise(.7, "white", rng("pp3"))) ** 2 * .4))
for i in range(2):
    sfx(f"stamp{'' if i == 0 else '_2'}", "foley", ["đóng dấu", "stamp", "duyệt"], "stamp ĐÃ DUYỆT/100%")(lambda i=i: _combo(impact(95 + 20 * i, .35, 1.4, .8, 90 + i, .06, 1.2), click(1200, 95 + i, .05), 0))
sfx("pen_scribble", "foley", ["viết", "gạch"], "gạch bỏ chữ, viết tay")(lambda: to_stereo(bp(noise(.6, "white", rng("pen")), 2500, 6000) * (.5 + .5 * np.sign(np.sin(2 * np.pi * 9 * tt(.6)))) * .35))
sfx("zipper", "foley", ["kéo khoá", "mở"], "mở ra, tiết lộ")(lambda: to_stereo(hp(noise(.5, "white", rng("zip")), 2000) * (np.sin(2 * np.pi * np.cumsum(60 + 140 * tt(.5)) / SR) > .6) * .5))
sfx("heartbeat", "foley", ["nhịp tim", "hồi hộp"], "hồi hộp, căng thẳng (2 nhịp)")(lambda: _seq([impact(50, .3, 0, 1, 60, .05, .5), impact(45, .3, 0, .7, 61, .05, .5), np.zeros((int(.4 * SR), 2))], .25))
sfx("heartbeat_loop", "foley", ["nhịp tim", "loop"], "nền hồi hộp 4s")(lambda: _seq([impact(50, .3, 0, 1, 62 + k, .05, .5) if k % 3 != 2 else np.zeros((10, 2)) for k in range(12)], .33))
sfx("door_knock", "foley", ["gõ cửa"], "có người đến, cơ hội")(lambda: _seq([impact(140, .2, 1.2, .6, 63 + k, .08, .3) for k in range(3)], .16))
sfx("footsteps", "foley", ["bước chân"], "bước tiếp, hành trình")(lambda: _seq([to_stereo(lp(noise(.08, "pink", rng(("fs", k))), 900) * exp_dec(.08, 40)) for k in range(6)], .4))
sfx("water_drop", "foley", ["giọt nước", "drop"], "nhẹ nhàng, tinh tế")(lambda: reverb(to_stereo(np.sin(2 * np.pi * np.cumsum(800 + 1600 * tt(.12) / .12) / SR) * exp_dec(.12, 30) * .6), .35, 1.2))
sfx("rubber_band", "foley", ["bật dây", "boing"], "hài hước, bật lại")(lambda: to_stereo(np.sin(2 * np.pi * np.cumsum(220 + 80 * np.sin(2 * np.pi * 14 * tt(.6)) * np.exp(-tt(.6) * 4)) / SR) * exp_dec(.6, 5) * .5))
sfx("cartoon_slip", "foley", ["trượt", "hài"], "fail hài hước")(lambda: to_stereo(chirp(1800, 200, .4) * .4 * exp_dec(.4, 2)))
sfx("balloon_pop", "foley", ["nổ bóng"], "phá vỡ niềm tin sai")(lambda: to_stereo(hp(noise(.12, "white", rng("bp")), 500) * exp_dec(.12, 45)))
sfx("crowd_cheer", "foley", ["vỗ tay", "cổ vũ", "đám đông"], "thành tựu, ăn mừng (tổng hợp)")(
    lambda: reverb(sum(to_stereo(bp(noise(2.5, "white", rng(("cr", k))), 500 + 300 * k, 2000 + 800 * k) * env_adsr(int(2.5 * SR), .3, .4, .7, 1.2), (k - 2) / 3) for k in range(5)) * .25, .3, 1.5))


def clap(seed=0, gain=1.0):
    r = rng(("clap", seed))
    out = np.zeros(int(.3 * SR))
    for k in range(3):
        b = bp(noise(.3, "white", r), 900, 4000) * exp_dec(.3, 25 if k == 2 else 120)
        out[int(k * .01 * SR):] += b[:len(out) - int(k * .01 * SR)]
    return to_stereo(out * .5 * gain)


sfx("applause", "foley", ["vỗ tay", "applause"], "kết thúc, chúc mừng")(lambda: reverb(_mix([_seq([clap(s * 100 + k, rng(("ap", s, k)).uniform(.3, 1)) for k in range(16)], .14 + .013 * s) for s in range(6)])[:int(2.6 * SR)] * .5, .35, 1.5))


# ---------------------------------------------------------------- drums / musical stingers
def kick(f=55, d=.5):
    t = tt(d)
    x = np.sin(2 * np.pi * (f * t + 140 * (1 - np.exp(-t * 30)) / 30)) * np.exp(-t * 7)
    x[:int(.01 * SR)] += hp(noise(.01, "white", rng("kc")), 2000) * .3
    return to_stereo(x)


def snare(d=.3, s=0):
    t = tt(d)
    x = np.sin(2 * np.pi * 190 * t) * np.exp(-t * 25) * .6 + bp(noise(d, "white", rng(("sn", s))), 1500, 9000) * np.exp(-t * 14)
    return to_stereo(x * .6)


sfx("kick", "drum", ["kick", "trống", "nhịp"], "nhấn nhịp từ khoá")(lambda: kick())
sfx("kick_2", "drum", ["kick", "trống"], "nhấn nhịp")(lambda: kick(45, .7))
sfx("snare", "drum", ["snare", "trống"], "nhấn chữ")(lambda: reverb(snare(), .2, 1))
sfx("clap", "drum", ["clap", "vỗ tay đơn"], "pop hero vui")(lambda: reverb(clap(1), .25, 1))
sfx("clap_2", "drum", ["clap"], "pop hero vui")(lambda: reverb(clap(2), .15, .8))
sfx("drum_roll", "drum", ["trống dồn", "drum roll", "hồi hộp"], "chuẩn bị công bố (2s)")(lambda: _combo(_seq([snare(.12, k) * (.3 + .7 * k / 40) for k in range(40)], .05), cine_hit(2)[:int(1.2 * SR)] * .6, 2.0))
sfx("tom_hits", "drum", ["trống trận", "epic"], "epic, tuyên bố")(lambda: reverb(_seq([to_stereo(np.sin(2 * np.pi * (f * tt(.6))) * np.exp(-tt(.6) * 6)) for f in (110, 90, 70)], .18), .35, 2))
sfx("cymbal_crash", "drum", ["chập chõa", "crash"], "mở đầu đoạn mới")(lambda: reverb(to_stereo(hp(noise(2.0, "white", rng("cc")), 4000) * np.exp(-tt(2.0) * 2.2) * .6), .3, 1.5))
sfx("tape_stop", "drum", ["tape stop", "dừng băng", "khựng"], "khựng lại, 'nhưng mà…'")(lambda: to_stereo(np.sin(2 * np.pi * np.cumsum(220 * (1 - tt(.8) / .8) ** 2) / SR) * .4 + lp(osc(110, .8, "saw"), 600) * (1 - tt(.8) / .8) ** 2 * .3))
sfx("record_scratch", "drum", ["scratch", "cắt ngang", "khoan đã"], "phủ định bất ngờ, 'khoan đã'")(lambda: to_stereo(bp(noise(.5, "white", rng("rs")), 600, 3500) * np.abs(np.sin(2 * np.pi * np.cumsum(4 + 10 * tt(.5)) / SR)) * .8))
sfx("vinyl_rewind", "drum", ["tua lại", "rewind"], "quay về quá khứ, 'trước đây'")(lambda: to_stereo(np.sin(2 * np.pi * np.cumsum(np.linspace(200, 2000, int(1.2 * SR)) * (1 + .3 * np.sin(2 * np.pi * 7 * tt(1.2)))) / SR) * .25 * fade(np.ones(int(1.2 * SR)), .05, .2)))


def stinger(chord, kind="pluck", d=1.6):
    out = np.zeros((int(d * SR), 2))
    for k, m in enumerate(chord):
        if kind == "pluck":
            tone = karplus(N(m), d, .998, .6, rng(("st", m)))
        elif kind == "pad":
            tone = lp(supersaw(N(m), d, 5, .01, rng(("stp", m))), 2500) * env_adsr(int(d * SR), .02, .3, .5, .8)
        else:
            tone = fm(N(m), d, 1, 2, 3) * np.exp(-tt(d) * 2.5)
        place(out, to_stereo(tone * .3, (k / max(1, len(chord) - 1) - .5)), k * .015 * SR)
    return reverb(out, .3, 1.8)


for nm, ch, kind, use in [("stinger_happy", [60, 64, 67, 72], "pluck", "kết câu vui"), ("stinger_sad", [57, 60, 64, 69], "fm", "câu buồn, thất bại"),
                          ("stinger_epic", [50, 57, 62, 65, 69], "pad", "tuyên bố lớn"), ("stinger_mystery", [59, 62, 65, 68], "fm", "bí mật, hé lộ"),
                          ("stinger_win", [65, 69, 72, 77], "pluck", "chiến thắng"), ("stinger_tension", [48, 49, 55, 56], "pad", "căng thẳng, rủi ro")]:
    sfx(nm, "stinger", ["stinger", "nhạc ngắn"] + nm.split("_")[1:], use)(lambda ch=ch, kind=kind: stinger(ch, kind))


# ---------------------------------------------------------------- atmos / beds (short loops)
sfx("tension_drone", "atmos", ["căng thẳng", "drone", "suspense"], "nền căng dưới con số đau (4s)")(lambda: reverb(to_stereo(lp(sum(osc(f, 4, "saw") for f in (55, 58.3, 82.4)) / 3, 400) * env_adsr(int(4 * SR), 1, .2, .9, 1.2) * .5), .4, 2))
sfx("tension_drone_2", "atmos", ["căng", "rủi ro"], "nền căng (6s)")(lambda: reverb(to_stereo(lp(supersaw(41, 6, 7, .02, rng("td2")), 300) * env_adsr(int(6 * SR), 1.5, .2, .9, 2) * .6), .4, 2.5))
sfx("wind", "atmos", ["gió", "trống trải"], "cô đơn, trống rỗng (4s)")(lambda: to_stereo(sweep_filter(noise(4, "pink", rng("wd")), 300, 900, "band", .5, 32) * env_adsr(int(4 * SR), 1, .2, .8, 1.5) * .6))
sfx("vinyl_crackle", "atmos", ["vinyl", "lofi", "hoài niệm"], "mood mellow/hoài niệm (5s loop)")(lambda: to_stereo((noise(5, "white", rng("vc")) * (rng("vc2").random(5 * SR) > .9993) * .6) + lp(noise(5, "pink", rng("vc3")), 3000) * .03))
sfx("rain", "atmos", ["mưa", "buồn"], "mood sad (5s)")(lambda: to_stereo(bp(noise(5, "white", rng("rn")), 800, 8000) * .2 + (noise(5, "white", rng("rn2")) * (rng("rn3").random(5 * SR) > .997)) * .3))
sfx("office_room", "atmos", ["văn phòng", "room tone"], "cảnh làm việc (5s)")(lambda: to_stereo(lp(noise(5, "brown", rng("of")), 500) * .3 + typing(5, 4, 77)[:, 0] * .15))
sfx("crowd_murmur", "atmos", ["đám đông", "ồn ào"], "sự kiện, đông người (4s)")(lambda: to_stereo(sum(bp(noise(4, "white", rng(("cm", k))), 300 + 120 * k, 900 + 200 * k) * (.6 + .4 * np.sin(2 * np.pi * (1.5 + k * .7) * tt(4))) for k in range(6)) * .15))


# ----------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--only", default="")
    ap.add_argument("--ext", default="wav")
    a = ap.parse_args()
    from dsp import write
    os.makedirs(a.out, exist_ok=True)
    only = set(filter(None, a.only.split(",")))
    cat = []
    for name, c, tags, use, fn in REG:
        if only and name not in only:
            continue
        x = fn()
        x = to_stereo(np.asarray(x, dtype=float))
        x = normalize(np.nan_to_num(x), .9)
        x = fade(x, .0005, .01)
        write(os.path.join(a.out, f"{name}.{a.ext}"), x)
        cat.append({"name": name, "cat": c, "dur": round(len(x) / SR, 2), "tags": tags, "use": use})
    if not only:
        json.dump(cat, open(os.path.join(a.out, "catalog.json"), "w"), ensure_ascii=False, indent=1)
    print(f"{len(cat)} sfx -> {a.out}")


if __name__ == "__main__":
    main()
