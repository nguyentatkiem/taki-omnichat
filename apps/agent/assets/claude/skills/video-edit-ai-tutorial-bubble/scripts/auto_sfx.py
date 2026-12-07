"""Auto-place SFX from timeline.json scenes (the reference video's sound design rules), rotating library variants.

usage: python auto_sfx.py timeline.json [--keep-manual] [--density 1.0] [--dry]
Writes timeline.audio.sfx. Entries you add by hand with "manual": true survive with --keep-manual.
Rules = references/audio-spec.md §SFX map. Hits land 1 frame early (perceived sync), duplicates within 0.12 s are dropped.
"""
import argparse
import json
import zlib
from collections import defaultdict

ap = argparse.ArgumentParser()
ap.add_argument("timeline")
ap.add_argument("--keep-manual", action="store_true")
ap.add_argument("--density", type=float, default=1.0, help="<1 drops low-priority hits (pops/ticks), >1 keeps everything")
ap.add_argument("--dry", action="store_true")
a = ap.parse_args()

tl = json.load(open(a.timeline))
VARIANTS = {
    "whoosh": ["whoosh", "whoosh_2", "whoosh_4", "whoosh_7", "whoosh_3"],
    "impact": ["impact", "impact_3", "impact_5", "impact_2"],
    "pop": ["pop", "pop_2", "pop_3", "pop_6", "pop_4"],
    "click": ["click", "click_2", "click_3"],
    "notification": ["notification", "notification_2", "notification_4"],
    "swipe": ["swipe", "swipe_2", "swipe_3"],
    "glitch": ["glitch", "glitch_3", "glitch_5"],
    "sparkle": ["sparkle", "sparkle_2", "sparkle_3"],
    "blip": ["blip", "blip_2", "blip_4"],
}
rot = defaultdict(int)
hits = []
F = 1 / 30


def v(kind):
    """Next variant of a sound family (keeps repeated hits from sounding mechanical)."""
    if kind not in VARIANTS:
        return kind
    i = rot[kind]
    rot[kind] += 1
    return VARIANTS[kind][i % len(VARIANTS[kind])]


def add(t, name, gain, prio=1):
    if t is None or t < 0 or t > tl.get("duration", 1e9):
        return
    if prio < 1 and a.density < 1 and zlib.crc32(f"{t:.2f}{name}".encode()) % 100 / 100 > a.density:
        return
    hits.append({"t": round(max(0.0, t - F), 3), "name": v(name), "gain": gain})


for s in tl.get("scenes", []):
    ty, t0 = s.get("type"), s.get("t0", 0)
    if ty == "hud":
        add(t0, "scan", -18)
        add(s.get("face_out", t0 + 1.2) - .3, "hud_lock", -16)
    elif ty == "slam_bg":
        add(t0, "boom", -11)
    elif ty == "flash_ring":
        add(t0, "flash_pop", -12)
    elif ty == "kinetic":
        for w in s.get("label_words", []):
            add(w.get("t"), "whoosh_fast", -24, 0)
        if s.get("label_t") is not None and not s.get("label_words"):
            add(s["label_t"], "whoosh_fast", -22, 0)
        add(s.get("hero_t"), "whoosh", -13)
        add(s.get("sub_t"), "pop", -20, 0)
        add(s.get("sub2_t"), "pop", -20, 0)
        if s.get("emoji"):
            add(s.get("emoji_t", s.get("hero_t")), "pop", -16)
    elif ty == "mega":
        if s.get("behind"):
            add(t0 - .02, "whoosh_reverse", -18)
        add(t0, "impact", -10)
    elif ty == "counter":
        ta, tb = s.get("t_a", t0), s.get("t_b", t0 + 1)
        k = ta
        while k < tb - .05:
            add(k, "tick", -24, 0)
            k += .12
        add(tb, "ding" if s.get("format") != "clock" else "impact", -14)
    elif ty == "question_marks":
        for it in s.get("items", []):
            add(it.get("t"), "pop", -16)
    elif ty in ("pill",):
        add(t0, "pop", -15)
    elif ty == "stamp":
        add(t0, "stamp", -9)
    elif ty == "stickers":
        for it in s.get("items", []):
            add(it.get("t"), "pop", -17, 0)
    elif ty == "light_leak":
        add(t0, "whoosh_slow", -16)
        add(t0 + .1, "shimmer", -20, 0)
    elif ty == "iris":
        add(t0, "whoosh_deep", -14)
    elif ty == "ring":
        add(s.get("t_b"), "blip", -18)
    elif ty == "compare_bar":
        add(s.get("bottom_t"), "swoosh_up", -16)
        add(s.get("shrink_t"), "swoosh_down", -16)
    elif ty == "ui_showcase":
        add(t0, "camera_shutter", -16)
        add(s.get("chip_t"), "pop", -18, 0)
        for g in s.get("tags", []):
            add(g.get("t"), "pop", -17, 0)
    elif ty == "checklist_panel":
        add(t0, "ui_open", -18)
        items = s.get("items", [])
        for i, it in enumerate(items):
            add(it.get("t"), "click", -14)
            if i == len(items) - 1:
                add(it.get("t", 0) + .25, "success_3", -16)
    elif ty == "prompt_box":
        ta, tb = s.get("type_a", t0), s.get("type_b", t0 + 1)
        dur = max(1, min(4, round(tb - ta)))
        add(ta, f"typing_{dur if dur in (1, 2, 4) else 2}s", -18)
        add(tb, "keyboard_enter", -14)
        add(s.get("progress_b"), "success", -16)
    elif ty == "orbit":
        add(t0, "whoosh_3", -14)
        add(s.get("fill_t", t0 + .6), "sparkle", -16)
    elif ty == "mood":
        add(t0, {"sad": "downlifter", "happy": "stinger_happy", "mellow": "fairy_dust"}.get(s.get("mode"), "shimmer"), -14)
    elif ty == "mosaic":
        add(t0, "whoosh", -14)
        step = s.get("step", .35)
        k = t0 + step
        while k < s["t1"] - .1:
            add(k, "swipe", -22, 0)
            k += step * 2
    elif ty == "mosaic_wall":
        add(t0, "whoosh_2", -13)
        add(s.get("text_t"), "impact", -11)
    elif ty == "step_cards":
        for c in s.get("cards", []):
            add(c.get("t"), "swoosh_up", -16)
        add(s.get("highlight_t"), "ding", -14)
    elif ty == "end_card":
        add(t0, "cinematic_hit", -10)
        add(t0 + .3, "shimmer", -18, 0)
    elif ty == "broll":
        tp = s.get("template", "")
        add(t0, "whoosh", -14)
        d = s["t1"] - t0
        if tp in ("bar_chart", "line_chart", "kpi", "pie", "counter_big", "progress"):
            add(t0 + .25, "data_burst", -20, 0)
            add(t0 + min(2.0, d - .3), "ding", -16)
        elif tp == "notifications":
            for i in range(min(5, len(s.get("items") or [0] * 4))):
                add(t0 + .2 + i * .45, "notification", -16)
        elif tp == "chat":
            for i in range(min(5, len(s.get("items") or [0] * 4))):
                add(t0 + .2 + i * .6, "message_sent" if i % 2 else "pop", -16)
        elif tp == "money_rain":
            add(t0 + .2, "cash_register", -14)
        elif tp == "likes":
            add(t0 + .1, "pop", -15)
            add(t0 + .4, "sparkle", -20, 0)
        elif tp == "countdown":
            add(t0, "countdown_321", -14)
        elif tp == "clock":
            add(t0, "clock_ticking", -18)
        elif tp in ("typewriter", "search"):
            add(t0 + .2, "typing_2s", -18)
        elif tp in ("glitch_text", "matrix", "code_rain"):
            add(t0, "glitch", -16)
        elif tp == "rocket":
            add(t0 + .2, "riser_2s", -16)
        elif tp == "emoji_burst":
            add(t0 + .15, "impact_5", -14)
            add(t0 + .2, "sparkle", -16)
        elif tp == "versus":
            add(t0 + .05, "transition_hit", -12)
        elif tp == "checklist":
            for i in range(len(s.get("items") or [0] * 4)):
                add(t0 + .6 + i * .5, "click", -15)
        elif tp == "files":
            add(t0 + .1, "paper", -18)
        elif tp == "map_pins":
            for i in range(min(6, len(s.get("items") or [0] * 5))):
                add(t0 + .2 + i * .3, "pop", -17, 0)
        elif tp == "calendar":
            add(t0, "paper", -18)
        elif tp in ("neural", "orbit_icons", "browser", "phone_feed"):
            add(t0 + .2, "ui_open", -18)
        elif tp == "timeline_steps":
            add(t0 + .2, "swoosh_up", -18)
    # ---- vertical tutorial-bubble modules (references/modules-vertical.md) ----
    elif ty == "hook_card":
        add(t0, "whoosh_2", -15)
    elif ty == "spotlight":
        add(t0, "whoosh_deep", -15)
    elif ty == "bubble_screen":
        add(t0, {"drop": "whoosh", "push_up": "whoosh", "zoom": "whoosh_reverse", "fade": "whoosh_slow"}.get(s.get("enter"), "swipe"), -15)
        add(s.get("bubble_t", t0) + .05, "pop", -18, 0)
        chat = (s.get("screen") or {}).get("chat") or {}
        inp = chat.get("input")
        if inp:
            dur = inp["t1"] - inp["t0"]
            add(inp["t0"], f"typing_{4 if dur > 3 else 2 if dur > 1.5 else 1}s", -20)
        for m in chat.get("messages", []):
            if m.get("t", 0) > t0 + .05:
                add(m["t"], "keyboard_enter" if m.get("role") == "user" else "blip", -17 if m.get("role") == "user" else -21)
    elif ty == "icon_tap":
        add(t0, "pop", -14)
        for tp in s.get("taps", [.55, 1.15]):
            add(t0 + tp, "click", -13)
    elif ty == "follow_cta":
        add(t0, "pop", -15)
        add(t0 + .6, "click", -13)
        add(t0 + .65, "notification", -16)
        kw = s.get("keyword")
        if kw:
            add(kw.get("t"), "shimmer", -16)
            add(kw.get("t"), "impact_5", -17, 0)
    elif ty == "sticker":
        add(s.get("t", t0), "swipe", -18)
    elif ty == "black":
        pass
    # Text lines + stickers inside any vertical module: sound follows the entrance animation.
    LINE_SFX = {"slide_l": "whoosh_fast", "slide_r": "whoosh_fast", "pop": "pop", "drop": "pop", "tumble": "whoosh_2",
                "blur_zoom": "whoosh_reverse", "fly": "pop", "type": "typing_1s", "fade": None}
    for L in s.get("lines", []) if ty in ("hook_card", "spotlight", "bubble_screen", "text") else []:
        nm = LINE_SFX.get(L.get("anim", "pop"))
        if nm:
            add(L.get("t"), nm, -16 if nm != "pop" else -17)
        if L.get("anim") == "fly":
            add(L.get("t", 0) + .45, "whoosh_fast", -20, 0)
    st = s.get("sticker") if ty in ("spotlight", "bubble_screen") else None
    if st:
        add(st.get("t"), "swipe", -17)
        add(st.get("t", 0) + .3, "pop", -16)
for f in tl.get("fx", []):
    add(f.get("t"), {"shake": "impact_3", "punch": "kick", "whip": "whoosh_fast", "glitch": "glitch", "flash": "flash_pop",
                     "blur_in": "whoosh_2", "zoom_in": "whoosh_reverse"}.get(f.get("type"), "whoosh"), -14)

hits.sort(key=lambda h: h["t"])
dedup = []
for h in hits:
    if dedup and h["t"] - dedup[-1]["t"] < .12 and (h["name"].rstrip("_0123456789") == dedup[-1]["name"].rstrip("_0123456789")):
        continue
    dedup.append(h)

audio = tl.setdefault("audio", {})
manual = [s for s in audio.get("sfx", []) if s.get("manual")] if a.keep_manual else []
audio["sfx"] = sorted(manual + dedup, key=lambda h: h["t"])
print(f"{len(dedup)} auto SFX ({len(set(h['name'] for h in dedup))} distinct sounds) + {len(manual)} manual")
if not a.dry:
    json.dump(tl, open(a.timeline, "w"), ensure_ascii=False, indent=1)
