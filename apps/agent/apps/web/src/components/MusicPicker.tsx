import { useState } from "react";
import { Loader2, Music, Pause, Play, Trash2, Upload } from "lucide-react";
import { api, useApi } from "../lib/api";
import { Badge, ConfirmDialog, cx, inputCls, useToast } from "./ui";
import { putVideoStream } from "../pages/VideoFlow";

export type MusicValue = { mode: "auto" | "pick" | "none"; trackId?: string };
const MODES: [MusicValue["mode"], string, string][] = [
  ["auto", "AI tự chọn nhạc", "Chọn bài hợp nội dung, nhịp và skill trong thư viện"],
  ["pick", "Nhạc của Sếp", "Đúng 1 bài Sếp tải lên / chọn"],
  ["none", "Không nhạc", "Giữ âm thanh gốc / giọng đọc"],
];
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/**
 * Nhạc nền cho Edit video AI: AI tự chọn trong thư viện, hoặc đúng bài Sếp tải lên / chọn, hoặc không nhạc.
 * Thư viện = nhạc Sếp tải lên (kèm mood để AI hiểu bài hợp video nào) + nhạc có sẵn của hệ thống.
 */
export function MusicPicker({ value, onChange }: { value: MusicValue; onChange: (v: MusicValue) => void }) {
  const lib = useApi<any[]>("edit-video/music");
  const toast = useToast();
  const [pct, setPct] = useState<number | null>(null);
  const [meta, setMeta] = useState({ name: "", mood: "" });
  const [playing, setPlaying] = useState<string | null>(null);
  const [del, setDel] = useState<any | null>(null);
  const tracks = lib.data ?? [];
  const mine = tracks.filter((t) => t.source === "sep");

  const upload = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    if (!/\.(mp3|m4a|wav)$/i.test(f.name)) { toast("Nhạc nền chỉ nhận mp3, m4a hoặc wav", "err"); return; }
    try {
      const up = await putVideoStream(f, setPct);
      const t = await api.post("edit-video/music", { path: up.path, name: meta.name.trim() || undefined, mood: meta.mood.trim() || undefined });
      toast(`Đã thêm “${t.name}” vào thư viện nhạc`);
      setMeta({ name: "", mood: "" });
      await lib.reload();
      if (value.mode !== "auto") onChange({ mode: "pick", trackId: t.id }); // đang chọn nhạc riêng → dùng luôn bài vừa tải
    } catch (e: any) { toast(e.message, "err"); }
  };
  const remove = async () => {
    try {
      await api.del(`edit-video/music/${encodeURIComponent(del.id)}`);
      if (value.trackId === del.id) onChange({ mode: "pick" });
      setDel(null); lib.reload();
    } catch (e: any) { toast(e.message, "err"); }
  };
  const toggle = (id: string, url: string) => {
    const el = document.getElementById("music-preview") as HTMLAudioElement | null;
    if (!el) return;
    if (playing === id) { el.pause(); setPlaying(null); return; }
    el.src = url; void el.play(); setPlaying(id);
  };

  const list = value.mode === "pick" ? tracks : mine;
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-ink"><Music className="h-3.5 w-3.5 text-blue-600" />Nhạc nền</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {MODES.map(([k, l, d]) => (
          <button key={k} type="button" aria-pressed={value.mode === k} onClick={() => onChange(k === "pick" ? { mode: "pick", trackId: value.trackId ?? mine[0]?.id } : { mode: k })}
            className={cx("rounded-lg border px-2.5 py-1.5 text-left", value.mode === k ? "border-blue-500 bg-blue-500/5" : "border-line hover:bg-soft")}>
            <span className="block text-xs font-semibold text-ink">{l}</span><span className="block text-[11px] text-muted">{d}</span>
          </button>
        ))}
      </div>

      {value.mode !== "none" && (
        <>
          {value.mode === "auto" && (
            <p className="text-[11px] text-muted">{!lib.data ? "Đang đọc thư viện nhạc…" : tracks.length
              ? <>AI xem nội dung video, skill và mood Sếp ghi cho từng bài rồi chọn 1 trong <b className="text-ink">{tracks.length} bài</b> của thư viện ({mine.length} bài Sếp tải lên, ưu tiên khi hợp). Lượt sửa sau giữ bài đã chọn trừ khi Sếp bảo đổi.</>
              : <span className="text-amber-700 dark:text-amber-300">Thư viện nhạc đang trống — tải vài bài lên bên dưới để AI có nhạc mà chọn (không có thì video không có nhạc nền).</span>}</p>
          )}
          {list.length > 0 && (
            <ul className="max-h-48 space-y-0.5 overflow-y-auto scroll-thin">
              {list.map((t) => (
                <li key={t.id} className={cx("flex items-center gap-2 rounded-lg px-2 py-1 text-xs", value.mode === "pick" && value.trackId === t.id ? "bg-blue-500/10" : "hover:bg-soft")}>
                  {value.mode === "pick" && <input type="radio" name="music-pick" className="accent-blue-600" checked={value.trackId === t.id} onChange={() => onChange({ mode: "pick", trackId: t.id })} aria-label={`Chọn ${t.name}`} />}
                  <button type="button" aria-label={playing === t.id ? "Dừng nghe" : `Nghe thử ${t.name}`} onClick={() => toggle(t.id, t.url)} className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-soft text-ink hover:bg-blue-500/10">{playing === t.id ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}</button>
                  <span className="min-w-0 flex-1 truncate"><span className="font-medium text-ink">{t.name}</span>{t.mood && <span className="text-muted"> · {t.mood}</span>}</span>
                  <span className="shrink-0 tabular-nums text-muted">{mmss(t.durationSec)}</span>
                  {t.source === "sep" ? <button type="button" aria-label={`Xoá ${t.name}`} onClick={() => setDel(t)} className="shrink-0 text-muted hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button> : <Badge tone="gray" className="shrink-0 px-1.5 text-[10px]">có sẵn</Badge>}
                </li>
              ))}
            </ul>
          )}
          {value.mode === "pick" && !tracks.length && lib.data && <p className="text-[11px] text-muted">Chưa có bài nào — tải nhạc của Sếp lên bên dưới.</p>}
          <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto] sm:items-center">
            <input className={cx(inputCls, "h-9 py-1 text-xs")} placeholder="Tên bài (tuỳ chọn)" value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
            <input className={cx(inputCls, "h-9 py-1 text-xs")} placeholder="Mood: sôi động, truyền cảm hứng, nhẹ nhàng…" value={meta.mood} onChange={(e) => setMeta({ ...meta, mood: e.target.value })} />
            <label className={cx("flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-line px-3 text-xs text-muted hover:bg-soft", pct !== null && "pointer-events-none opacity-60")}>
              {pct !== null ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />{pct}%</> : <><Upload className="h-3.5 w-3.5" />Tải nhạc lên</>}
              <input type="file" accept="audio/*,.mp3,.m4a,.wav" className="hidden" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
            </label>
          </div>
          <p className="text-[11px] text-muted">mp3 / m4a / wav. Chỉ dùng nhạc Sếp có quyền sử dụng — nhạc có bản quyền có thể bị TikTok / Facebook tắt tiếng hoặc gỡ video.</p>
        </>
      )}
      <audio id="music-preview" className="hidden" onEnded={() => setPlaying(null)} />
      <ConfirmDialog open={!!del} title="Xoá bài nhạc này khỏi thư viện?" tone="danger" confirmLabel="Xoá" onConfirm={remove} onCancel={() => setDel(null)}>
        “{del?.name}” sẽ bị xoá khỏi thư viện nhạc. Video đã dựng không bị ảnh hưởng.
      </ConfirmDialog>
    </div>
  );
}
