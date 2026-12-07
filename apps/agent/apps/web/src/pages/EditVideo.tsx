import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bot, CheckCircle2, Eye, FileUp, Film, Loader2, Music, Play, Scissors, Send, Sparkles, Square, Trash2, User } from "lucide-react";
import { api, useApi } from "../lib/api";
import type { Tone } from "../lib/format";
import { timeAgo } from "../lib/format";
import { Alert, Badge, Button, Card, ConfirmDialog, Empty, Field, Fold, Loading, Modal, PageHeader, Toggle, cx, inputCls, useToast } from "../components/ui";
import { SkillUploadModal } from "../components/SkillUpload";
import { MusicPicker, type MusicValue } from "../components/MusicPicker";
import { VideoSectionTabs } from "../components/VideoSectionTabs";
import { PlatformPicker, putVideoStream } from "./VideoFlow";

/**
 * EDIT VIDEO AI — tách riêng khỏi "Tạo video Flow". Sếp tải video của mình (hoặc chọn video Flow đã làm), tải SKILL edit của mình lên,
 * AI (Edit Video Agent) viết code Remotion dựng video theo skill; sau đó Sếp gõ lệnh ở ô chat để chỉnh tiếp (v2, v3…) và gửi duyệt khi ưng ý.
 */
const SESSION_STATUS: Record<string, [string, Tone]> = {
  queued: ["Chờ máy rảnh", "gray"], running: ["Đang dựng", "blue"], editing: ["Chờ lệnh của Sếp", "violet"], done: ["Đã gửi duyệt", "green"],
  failed: ["Lỗi", "red"], blocked: ["Bị chặn", "amber"], cancelled: ["Đã hủy", "gray"],
};
const QUICK_COMMANDS = [
  "Cắt bớt 3 giây đầu để vào hook nhanh hơn",
  "Phụ đề to hơn, chữ vàng viền đen",
  "Thêm zoom mạnh ở câu hook",
  "Nhạc nền nhỏ hơn, hạ xuống khi có giọng nói",
  "Rút video còn khoảng 30 giây, giữ ý chính",
];
const NEWS_URL_RE = /https?:\/\/\S+/;
const RENDERER_LABEL: Record<string, string> = { remotion: "Remotion", hyperframes: "HyperFrames", engine: "engine của skill", reel: "taki-reel" };
const MODE_LABEL: Record<string, string> = { video: "Edit từ video", news: "Video tin tức", repo: "Video repo / tool AI" };
const secs = (n: number | null | undefined) => (n ? `${Math.round(n)}s` : "");

export function EditVideo() {
  const [params, setParams] = useSearchParams();
  const status = useApi<any>("edit-video/status", ["creative.", "llm."]);
  const { data: sys } = useApi<any>("system", ["llm."]);
  const skills = useApi<any[]>("edit-video/skills");
  const flowVideos = useApi<any[]>("edit-video/flow-videos", ["creative."]);
  const sessions = useApi<any[]>("edit-video/sessions", ["creative.", "approval."]);
  const toast = useToast();
  const current = params.get("s") ?? sessions.data?.[0]?.id ?? null;
  const select = (id: string | null) => setParams(id ? { s: id } : {}, { replace: true });

  const [form, setForm] = useState({
    mode: "video" as "video" | "news" | "repo", title: "", brief: "", aspect: "9:16", music: { mode: "auto" } as MusicValue, brand: "other",
    channels: [] as string[], materials: [] as { path: string; name: string }[], flow: {} as Record<string, "final" | "clips">,
    skillMode: "auto" as "auto" | "pick", picked: [] as string[],
    /** null = tự chọn (Remotion nếu đã cài, không thì HyperFrames) */ renderer: null as "remotion" | "hyperframes" | "engine" | null,
    /** null = mặc định theo công cụ (HyperFrames: bật) */ approvePlan: null as boolean | null,
    /** Phiên Repo: tự tạo clip người dẫn @me trên Google Flow rồi dựng bản có người dẫn (tốn tín dụng Flow). */ presenterMe: false,
  });
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }));
  const [upPct, setUpPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadSkill, setUploadSkill] = useState(false);
  const [allFlow, setAllFlow] = useState(false);
  const [allSessions, setAllSessions] = useState(false);

  const st = status.data;
  const cliOk = !!st?.cliReady && sys?.llm?.loggedIn !== false && !sys?.llm?.authError;
  const hfReady = !!st?.hyperframes?.ready;
  const renderer: "remotion" | "hyperframes" | "engine" | "reel" = form.mode === "news" ? "remotion" : form.mode === "repo" ? "reel" : form.renderer ?? (st?.remotion ? "remotion" : "hyperframes");
  const approvePlan = form.mode === "video" ? form.approvePlan ?? renderer === "hyperframes" : false;
  // Có clip người dẫn rồi thì không tự tạo thêm trên Flow.
  const presenterMe = form.mode === "repo" && form.presenterMe && !form.materials.length && !Object.keys(form.flow).length;
  // Phiên repo chỉ dùng skill reel (+ skill Sếp tải lên); phiên khác không nạp skill reel.
  const enabledSkills = (skills.data ?? []).filter((s) => s.enabled && (form.mode === "repo" ? s.repoOnly || s.custom : !s.repoOnly && (form.mode === "news" ? true : !s.newsOnly) && (renderer === "engine" ? s.renderer === "engine" : !s.renderer || s.renderer === renderer)));
  // Engine của skill: dựng theo đúng 1 skill có bộ dựng riêng (Sếp chọn; chỉ có 1 thì tự chọn).
  const engineSkills = (skills.data ?? []).filter((s) => s.enabled && s.renderer === "engine");
  const engineKey = form.picked.find((k) => engineSkills.some((s) => s.key === k)) ?? (engineSkills.length === 1 ? engineSkills[0].key : null);
  const engineReady = !!st?.engine?.ready;
  const hasSources = form.materials.length > 0 || Object.keys(form.flow).length > 0;
  const whyNot = [
    st && renderer === "remotion" && !st.remotion && (form.mode === "news" ? "Video tin tức cần Remotion — chạy lệnh: pnpm video-ai:install" : "Remotion chưa cài — chạy pnpm video-ai:install, hoặc chọn công cụ HyperFrames"),
    st && renderer === "hyperframes" && !hfReady && (!st.hyperframes?.node ? "HyperFrames cần Node.js 22 trở lên" : "Chưa có FFmpeg trên máy (Windows: winget install Gyan.FFmpeg)"),
    st && renderer === "engine" && !engineReady && (!st.engine?.chrome ? "Engine của skill cần Google Chrome trên máy" : "Engine của skill cần uv để cài môi trường Python (macOS: brew install uv)"),
    renderer === "engine" && !engineKey && (engineSkills.length ? "Chọn 1 skill có engine riêng ở mục Skill dùng cho phiên này" : "Chưa có skill nào có engine riêng đang bật"),
    st && renderer === "reel" && st.reel && !st.reel.ready && "Chưa có FFmpeg trên máy (Windows: winget install Gyan.FFmpeg)",
    st && !cliOk && "Cần chế độ Tài khoản Claude (CLI) đã đăng nhập — vào Cài đặt / Trình duyệt & tài khoản AI",
    st && !st.agentEnabled && "Edit Video Agent đang tắt — bật ở Agent & Tác vụ",
    form.title.trim().length < 2 && "Nhập tên video",
    form.mode === "video" && !hasSources && "Tải video của Sếp lên hoặc chọn video Flow đã làm",
    form.mode === "video" && form.brief.trim().length < 5 && "Ghi yêu cầu edit (vd: cắt còn 45 giây, mở bằng câu hook, phụ đề vàng)",
    form.mode === "news" && !NEWS_URL_RE.test(form.brief) && "Dán link bài báo (http…) vào ô yêu cầu",
    form.mode === "repo" && form.brief.trim().length < 5 && "Dán link GitHub, gõ “repo hot tuần này”, hoặc chủ đề gói câu lệnh",
    upPct !== null && "Đang tải video lên…",
    form.music.mode === "pick" && !form.music.trackId && "Chọn bài nhạc nền (hoặc để AI tự chọn)",
    !form.channels.length && "Chọn ít nhất 1 nền tảng đăng",
    renderer !== "engine" && form.skillMode === "pick" && !form.picked.length && "Chọn ít nhất 1 skill (hoặc chuyển về “Tự động”)",
  ].filter(Boolean) as string[];

  const uploadSources = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      if (!/\.(mp4|mov|m4v|webm|mkv|avi|mp3|m4a|wav)$/i.test(f.name)) { toast(`${f.name}: chỉ nhận video / âm thanh`, "err"); continue; }
      try {
        const r = await putVideoStream(f, setUpPct);
        setForm((x) => ({ ...x, materials: [...x.materials, { path: r.path, name: `${f.name} · ${(f.size / 1048576).toFixed(0)} MB` }] }));
      } catch (e: any) { toast(`${f.name}: ${e.message}`, "err"); }
    }
  };
  const start = async () => {
    setBusy(true);
    try {
      const v = await api.post("edit-video/sessions", {
        title: form.title.trim(), brief: form.brief.trim(), mode: form.mode, aspect: form.mode === "repo" ? "9:16" : form.aspect, music: form.music.mode, musicId: form.music.mode === "pick" ? form.music.trackId : undefined, brand: form.brand, channels: form.channels,
        materials: form.mode !== "news" ? form.materials.map((m) => m.path) : [],
        flowSources: form.mode !== "news" ? Object.entries(form.flow).map(([jobId, use]) => ({ jobId, use })) : [],
        skills: renderer === "engine" ? (engineKey ? [engineKey] : []) : form.skillMode === "pick" ? form.picked : undefined,
        renderer, approvePlan,
        presenter: presenterMe ? "me" : "none",
      });
      toast(presenterMe ? "Đã tạo phiên — AI dựng bản giọng máy trước, rồi tự tạo clip người dẫn @me trên Google Flow và dựng bản có người dẫn. Xong sẽ báo." : approvePlan ? "Đã tạo phiên edit — AI đang soi clip và lập bảng cắt, xong sẽ gửi vào khung chat để Sếp duyệt." : "Đã tạo phiên edit — AI bắt đầu dựng bản v1. Xong sẽ báo, Sếp gõ lệnh ở khung chat để chỉnh tiếp.", "info");
      set({ title: "", brief: "", materials: [], flow: {} });
      sessions.reload();
      select(v.id);
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };

  const flowList = flowVideos.data ?? [];
  const shownFlow = allFlow ? flowList : flowList.slice(0, 5);
  const sessionList = sessions.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Sản xuất video" subtitle="Edit video AI: Sếp đưa video của mình (hoặc video Flow đã làm) và skill edit của mình — AI viết code Remotion dựng video theo đúng phong cách đó. Sau mỗi bản dựng, gõ lệnh ở khung chat để chỉnh tiếp." />
      <VideoSectionTabs />

      {st && ((!st.remotion && !hfReady) || !cliOk || !st.agentEnabled) && (
        <Alert tone="warn" title="Edit video AI chưa sẵn sàng">
          <ul className="list-disc space-y-0.5 pl-5">
            {!st.remotion && !hfReady && <li>Remotion chưa cài trên máy này: chạy <code className="rounded bg-soft px-1">pnpm video-ai:install</code> (một lần, vài phút). Remotion miễn phí cho cá nhân / công ty ≤ 3 người, công ty lớn hơn cần Remotion Company License.</li>}
            {!cliOk && <li>Cần chế độ <b>Tài khoản Claude (CLI)</b> đã đăng nhập để Edit Video Agent viết code dựng video.</li>}
            {!st.agentEnabled && <li>Edit Video Agent đang tắt — bật lại ở <Link to="/agents" className="underline">Agent & Tác vụ</Link>.</li>}
          </ul>
        </Alert>
      )}

      <Fold icon={Sparkles} tone="blue" title="Cách hoạt động" summary="skill của Sếp → AI dựng v1 → chat chỉnh → gửi duyệt" defaultOpen={false} persistKey="editvideo.how" bodyClass="px-4 pb-4 pt-1 text-sm text-muted">
        <ol className="list-decimal space-y-1 pl-5">
          <li><b className="text-ink">Tải skill edit của Sếp</b> (phong cách, concept, hiệu ứng) hoặc dùng skill có sẵn. Cập nhật skill = tải lại cùng tên; lượt dựng / lệnh chat sau đó dùng ngay bản mới.</li>
          <li><b className="text-ink">Chọn nguồn</b>: video Sếp tải lên, video Flow đã tạo (thành phẩm hoặc từng clip), hoặc link bài báo → video tin tức. Ghi yêu cầu edit.</li>
          <li>AI xem video, lập kế hoạch dựng rồi viết code <b className="text-ink">Remotion</b> để dựng bản <b className="text-ink">v1</b> (cắt cảnh, chuyển cảnh, zoom, chữ động, phụ đề từng từ, âm thanh).</li>
          <li><b className="text-ink">Gõ lệnh ở khung chat</b> để chỉnh (“cắt bớt 3 giây đầu”, “đổi phụ đề sang chữ vàng”…) → AI sửa đúng phần đó ra v2, v3… Xem lại bất kỳ bản nào.</li>
          <li>Ưng ý thì bấm <b className="text-ink">Gửi duyệt</b>: video vào hộp Duyệt, sau khi duyệt mới đăng bản nháp lên kênh.</li>
        </ol>
      </Fold>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 space-y-6">
          <SkillsPanel skills={skills.data} onUpload={() => setUploadSkill(true)} onChanged={skills.reload} />

          <Card title="Phiên edit mới">
            <div className="space-y-4">
              <div data-coach="edit-mode" className="grid grid-cols-3 gap-2">
                {([["video", "Edit từ video", "Video của Sếp / video Flow"], ["news", "Video tin tức", "Từ link bài báo"], ["repo", "Repo / tool AI", "Link GitHub · gói câu lệnh"]] as const).map(([k, l, d]) => (
                  <button key={k} type="button" aria-pressed={form.mode === k} onClick={() => set({ mode: k })}
                    className={cx("rounded-xl border px-3 py-2 text-left", form.mode === k ? "border-blue-500 bg-blue-500/5 ring-2 ring-blue-500/15" : "border-line hover:bg-soft")}>
                    <span className="block text-sm font-semibold text-ink">{l}</span><span className="block text-xs text-muted">{d}</span>
                  </button>
                ))}
              </div>
              {form.mode === "video" && (
                <div data-coach="edit-renderer" className="space-y-2 rounded-xl border border-line p-3">
                  <p className="text-xs font-medium text-ink">Công cụ dựng</p>
                  <div className={cx("grid gap-2", engineSkills.length ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                    {([["hyperframes", "HyperFrames", "Video viết bằng HTML · skill “Dựng video thô” · chỉ cần Node + FFmpeg", hfReady ? "sẵn sàng · lần đầu tự tải (cần mạng)" : "thiếu Node 22 / FFmpeg", hfReady],
                      ["remotion", "Remotion", "Video viết bằng React · skill Remotion có sẵn", st?.remotion ? "đã cài" : "chưa cài — pnpm video-ai:install", !!st?.remotion],
                      ...(engineSkills.length ? [["engine", "Engine của skill", "Bộ dựng riêng đi kèm skill — ra đúng phong cách video mẫu của skill", engineReady ? "sẵn sàng · lần đầu tự cài vài phút" : !st?.engine?.chrome ? "thiếu Chrome" : "thiếu uv", engineReady] as const] : [])] as const).map(([k, l, d, stt, ok]) => (
                      <button key={k} type="button" aria-pressed={renderer === k} onClick={() => set({ renderer: k, picked: [] })}
                        className={cx("rounded-lg border px-2.5 py-1.5 text-left", renderer === k ? "border-blue-500 bg-blue-500/5" : "border-line hover:bg-soft")}>
                        <span className="block text-xs font-semibold text-ink">{l}</span><span className="block text-[11px] text-muted">{d}</span>
                        <span className={cx("mt-0.5 block text-[11px]", ok ? "text-emerald-600" : "text-amber-700 dark:text-amber-300")}>{stt}</span>
                      </button>
                    ))}
                  </div>
                  <label className="flex items-start gap-2 text-xs text-muted"><input type="checkbox" className="mt-0.5" checked={approvePlan} onChange={(e) => set({ approvePlan: e.target.checked })} />
                    <span><b className="text-ink">Duyệt bảng cắt trước khi dựng</b> — AI soi clip rồi gửi bảng cắt (hook, đoạn lấy, chữ trên hình) vào khung chat; Sếp gõ “ok” hoặc chỗ cần sửa thì AI mới dựng.</span></label>
                </div>
              )}
              <Field label="Tên video"><input className={inputCls} value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="Cắt livestream 45 giây — 3 sai lầm khi dùng AI" /></Field>

              {form.mode === "repo" && (
                <label className="flex items-start gap-2 rounded-xl border border-violet-500/30 bg-violet-500/5 p-3 text-xs text-ink">
                  <input type="checkbox" className="mt-0.5" checked={form.presenterMe} disabled={form.materials.length > 0 || Object.keys(form.flow).length > 0} onChange={(e) => set({ presenterMe: e.target.checked })} />
                  <span><b>Có người dẫn @me</b> — AI dựng bản giọng máy trước, rồi <b>tự tạo clip anh Kiểm nói từng câu</b> trên Google Flow (hình đại diện “Me”) và dựng lại bản có người dẫn.
                    <span className="block text-muted">Tốn khoảng 24 tín dụng Flow mỗi cảnh (~10 cảnh). Cần Chrome Flow đã chọn profile có avatar “Me” (Sản xuất video › Trình duyệt &amp; tài khoản AI). Đã tải clip người dẫn bên dưới thì không cần chọn.</span></span>
                </label>
              )}
              {form.mode !== "news" && (
                <div data-coach="edit-sources" className="space-y-3 rounded-xl border border-line p-3">
                  {form.mode === "repo"
                    ? <p className="text-xs font-medium text-ink">Clip người dẫn <span className="font-normal text-muted">— tuỳ chọn. Bỏ trống = giọng máy, không mặt người. Có người dẫn: tạo clip trên Google Flow bằng prompt <b>@me</b> (agent gửi sẵn mỗi cảnh 1 prompt sau lượt giọng máy) rồi chọn các clip đó, hoặc tải clip Sếp tự quay (mỗi clip 1 câu thoại).</span></p>
                    : <p className="text-xs font-medium text-ink">Nguồn video <span className="font-normal text-muted">— quay điện thoại, livestream, bài giảng, cảnh sản phẩm… tải nhiều file được (tối đa 4 GB/file) và/hoặc chọn video Flow đã làm</span></p>}
                  <div className="flex flex-wrap gap-2 text-xs">
                    {form.materials.map((m, i) => <span key={m.path} className="flex items-center gap-1 rounded-lg border border-line px-2 py-1">{m.name}<button type="button" aria-label="Bỏ video" onClick={() => set({ materials: form.materials.filter((_, j) => j !== i) })}><Trash2 className="h-3 w-3 text-muted" /></button></span>)}
                    <label className={cx("flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-line px-3 py-1 text-muted hover:bg-soft", upPct !== null && "pointer-events-none opacity-60")}>
                      {upPct !== null ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Đang tải {upPct}%</> : <><Film className="h-3.5 w-3.5" />Tải video của Sếp</>}
                      <input type="file" accept="video/*,audio/*" multiple className="hidden" onChange={(e) => { void uploadSources(e.target.files); e.target.value = ""; }} />
                    </label>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-ink">Video Flow đã làm {flowList.length > 0 && <span className="font-normal text-muted">({flowList.length})</span>}</p>
                    {!flowVideos.data ? <p className="text-xs text-muted">Đang tải…</p> : !flowList.length ? <p className="text-xs text-muted">Chưa có video Flow nào xong — làm ở mục “Tạo video Flow”.</p> : (
                      <ul className="space-y-1">
                        {shownFlow.map((v) => {
                          const on = v.jobId in form.flow;
                          return (
                            <li key={v.jobId} className={cx("flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs", on ? "border-blue-500 bg-blue-500/5" : "border-line")}>
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                                <input type="checkbox" className="accent-blue-600" checked={on} onChange={(e) => { const f = { ...form.flow }; if (e.target.checked) f[v.jobId] = "final"; else delete f[v.jobId]; set({ flow: f }); }} />
                                <span className="min-w-0 truncate font-medium text-ink">{v.title}</span>
                                <span className="shrink-0 text-muted">{secs(v.durationSec)} · {timeAgo(v.createdAt)}</span>
                              </label>
                              {on && v.clips > 0 && (
                                <select aria-label="Dùng thành phẩm hay từng clip" className="h-7 rounded-lg border border-line bg-card px-1.5 text-xs" value={form.flow[v.jobId]} onChange={(e) => set({ flow: { ...form.flow, [v.jobId]: e.target.value as "final" | "clips" } })}>
                                  <option value="final">Dùng video thành phẩm</option><option value="clips">Dùng {v.clips} clip từng cảnh</option>
                                </select>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {flowList.length > 5 && <button type="button" className="text-xs font-medium text-blue-600" onClick={() => setAllFlow((v) => !v)}>{allFlow ? "Thu gọn" : `Xem tất cả ${flowList.length}`}</button>}
                  </div>
                </div>
              )}

              <div data-coach="edit-brief"><Field label={form.mode === "news" ? "Link bài báo + ghi chú" : form.mode === "repo" ? "Link GitHub / chủ đề + ghi chú" : "Yêu cầu edit"} hint={form.mode === "news" ? "Dán link bài báo; ghi chú tuỳ chọn: giọng nam/nữ, nhấn mạnh ý nào" : form.mode === "repo" ? "Link repo GitHub, hoặc “repo hot tuần này”, hoặc “6 câu lệnh ChatGPT viết content bán hàng”. AI tự nghiên cứu README, chụp trang GitHub, lấy GIF demo, viết kịch bản và dựng." : "Càng rõ càng tốt: độ dài, đoạn cần lấy, câu mở đầu, chữ trên màn hình, nhạc… Phong cách chung nằm trong skill."}>
                <textarea rows={5} className={inputCls} value={form.brief} onChange={(e) => set({ brief: e.target.value })}
                  placeholder={form.mode === "news" ? "https://vnexpress.net/...\nGiọng nữ, nhấn mạnh số liệu" : form.mode === "repo" ? "https://github.com/owner/repo\nNhấn mạnh cách cài 1 lệnh, CTA comment TOOL nhận link" : "Vd: Cắt 1 video 45 giây từ buổi livestream, lấy đoạn nói về 3 sai lầm khi dùng AI, mở đầu bằng câu gây tò mò nhất, bỏ đoạn đọc bình luận, phụ đề từng từ."} />
              </Field></div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Khung hình">
                  <select className={inputCls} disabled={form.mode === "repo"} title={form.mode === "repo" ? "Video repo luôn dọc 9:16" : undefined} value={form.mode === "repo" ? "9:16" : form.aspect} onChange={(e) => set({ aspect: e.target.value })}><option value="9:16">Dọc 9:16 (TikTok/Reels/Shorts)</option><option value="1:1">Vuông 1:1</option><option value="16:9">Ngang 16:9 (YouTube)</option></select>
                </Field>
                <Field label="Thương hiệu / kênh" hint={form.brand === "taki" ? "Review chấm theo DNA thương hiệu của Sếp" : "Kênh khác / khách hàng: không áp giọng thương hiệu"}>
                  <select className={inputCls} value={form.brand} onChange={(e) => set({ brand: e.target.value })}><option value="other">Kênh khác / khách hàng</option><option value="taki">Thương hiệu của Sếp (áp DNA)</option></select>
                </Field>
              </div>
              <div data-coach="edit-music"><MusicPicker value={form.music} onChange={(music) => set({ music })} /></div>

              <div className="space-y-2 rounded-xl border border-line p-3">
                <p className="text-xs font-medium text-ink">Skill dùng cho phiên này</p>
                {renderer === "engine" ? (
                  <div className="space-y-0.5">
                    <p className="text-[11px] text-muted">Engine của skill dựng theo đúng <b>1 skill</b> có bộ dựng riêng:</p>
                    {engineSkills.map((s) => (
                      <label key={s.key} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1 text-xs hover:bg-soft">
                        <input type="radio" name="engine-skill" className="mt-0.5 accent-blue-600" checked={engineKey === s.key} onChange={() => set({ picked: [s.key] })} />
                        <span className="min-w-0"><span className="font-medium">{s.key}</span><span className="block truncate text-[11px] text-muted">{s.description}</span></span>
                      </label>
                    ))}
                  </div>
                ) : <>
                <div className="grid gap-2 sm:grid-cols-2">
                  {([["auto", "Tự động", "Mọi skill đang bật — skill mới tải lên cũng được dùng"], ["pick", "Chọn skill", "Chỉ các skill Sếp tick bên dưới"]] as const).map(([k, l, d]) => (
                    <button key={k} type="button" aria-pressed={form.skillMode === k} onClick={() => set({ skillMode: k, picked: k === "pick" && !form.picked.length ? enabledSkills.filter((s) => !s.newsOnly).map((s) => s.key) : form.picked })}
                      className={cx("rounded-lg border px-2.5 py-1.5 text-left", form.skillMode === k ? "border-blue-500 bg-blue-500/5" : "border-line hover:bg-soft")}>
                      <span className="block text-xs font-semibold text-ink">{l}</span><span className="block text-[11px] text-muted">{d}</span>
                    </button>
                  ))}
                </div>
                {form.skillMode === "pick" && (
                  <div className="max-h-40 space-y-0.5 overflow-y-auto scroll-thin">
                    {enabledSkills.map((s) => (
                      <label key={s.key} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-soft">
                        <input type="checkbox" className="accent-blue-600" checked={form.picked.includes(s.key)} onChange={(e) => set({ picked: e.target.checked ? [...form.picked, s.key] : form.picked.filter((k) => k !== s.key) })} />
                        <span className="min-w-0 truncate font-medium">{s.key}</span>{s.custom && <Badge tone="violet" className="px-1.5 text-[10px]">Sếp tải lên</Badge>}
                      </label>
                    ))}
                  </div>
                )}
                </>}
                {form.mode === "news" && <p className="text-[11px] text-muted">Kiểu video tin tức luôn dùng thêm skill <b>news-to-video</b>.</p>}
                {form.mode === "repo" && <p className="text-[11px] text-muted">Kiểu video repo luôn dùng skill <b>video-edit-reel-repo</b> (dựng bằng taki-reel).</p>}
              </div>

              <PlatformPicker value={form.channels} onChange={(channels) => set({ channels })} />
              <div className="flex flex-col items-end gap-2">
                {whyNot.length > 0 && <ul className="w-full list-disc rounded-lg bg-amber-500/10 py-2 pl-7 pr-3 text-xs text-amber-800 dark:text-amber-200">{whyNot.map((w) => <li key={w}>{w}</li>)}</ul>}
                <Button data-coach="edit-start" variant="primary" icon={Play} loading={busy} disabled={whyNot.length > 0} onClick={start}>Bắt đầu edit</Button>
              </div>
            </div>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card id="coach-edit-sessions" title="Các phiên edit">
            {!sessions.data ? <Loading /> : !sessionList.length ? <Empty icon={Scissors}>Chưa có phiên edit nào. Tạo phiên đầu tiên ở khung bên trái.</Empty> : (
              <div className="space-y-1">
                {(allSessions ? sessionList : sessionList.slice(0, 4)).map((s) => {
                  const [label, tone] = SESSION_STATUS[s.status] ?? [s.status, "gray" as Tone];
                  return (
                    <button key={s.id} type="button" onClick={() => select(s.id)} className={cx("flex w-full items-center justify-between gap-2 rounded-xl p-2.5 text-left", s.id === current ? "bg-blue-500/10" : "hover:bg-soft")}>
                      <div className="min-w-0"><p className="truncate text-sm font-medium">{s.title}</p><p className="truncate text-xs text-muted">{s.versions ? `${s.versions} bản dựng · ` : ""}{s.mode === "news" ? "tin tức · " : s.mode === "repo" ? "repo · " : ""}{timeAgo(s.createdAt)}</p></div>
                      <Badge tone={tone}>{s.status === "running" && <Loader2 className="h-3 w-3 animate-spin" />}{label}</Badge>
                    </button>
                  );
                })}
                {sessionList.length > 4 && <button type="button" onClick={() => setAllSessions((v) => !v)} className="w-full rounded-xl p-2 text-center text-xs font-medium text-blue-600 hover:bg-soft">{allSessions ? "Thu gọn" : `Xem tất cả (${sessionList.length})`}</button>}
              </div>
            )}
          </Card>
          {current && <Workspace key={current} id={current} onChanged={() => sessions.reload()} />}
        </div>
      </div>

      <SkillUploadModal open={uploadSkill} onClose={() => setUploadSkill(false)} onDone={() => skills.reload()} />
    </div>
  );
}

/** Skill của Edit Video Agent: có sẵn + Sếp tải lên. Bật/tắt từng skill, xem nội dung, xoá skill của Sếp. */
function SkillsPanel({ skills, onUpload, onChanged }: { skills: any[] | null; onUpload: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [view, setView] = useState<string | null>(null);
  const [del, setDel] = useState<string | null>(null);
  const list = skills ?? [];
  const custom = list.filter((s) => s.custom);
  const toggle = async (key: string, enabled: boolean) => {
    try { await api.put("agent-skills", { agentKey: "video_editor", skillKey: key, enabled }); onChanged(); } catch (e: any) { toast(e.message, "err"); }
  };
  const remove = async () => {
    if (!del) return;
    try { await api.del(`skills/custom/video_editor/${del}`); toast("Đã xoá skill"); setDel(null); onChanged(); } catch (e: any) { toast(e.message, "err"); }
  };
  // Mặc định thu gọn mỗi lần mở trang (không nhớ lần mở trước); nút Tải skill lên vẫn hiện trên tiêu đề.
  return (
    <Card id="coach-edit-skills" title="Skill edit của Sếp" action={<Button data-coach="edit-skill-upload" size="sm" variant="primary" icon={FileUp} onClick={onUpload}>Tải skill lên</Button>}
      collapsible defaultOpen={false} summary={skills ? `${list.filter((s) => s.enabled).length}/${list.length} đang bật · ${custom.length} của Sếp` : "đang tải…"}>
      {!skills ? <Loading /> : (
        <div className="space-y-3">
          <p className="text-xs text-muted">Edit Video Agent đọc các skill <b className="text-ink">đang bật</b> mỗi lần dựng và mỗi lần Sếp gõ lệnh. Skill của Sếp được ưu tiên hơn skill có sẵn khi khác nhau. <b className="text-ink">Cập nhật skill</b> = tải lại cùng tên → phiên bản tăng, lệnh chat kế tiếp dùng ngay bản mới. Skill cũng hiện ở trang <Link to="/skills" className="text-blue-600 underline">Skill & Nhân viên MKT</Link>.</p>
          {!custom.length && <p className="rounded-xl border border-dashed border-line p-3 text-xs text-muted">Sếp chưa tải skill nào. Bấm <b>Tải skill lên</b> để đưa phong cách / concept / hiệu ứng edit riêng của Sếp vào — hoặc dùng các skill có sẵn bên dưới.</p>}
          <ul className="divide-y divide-line rounded-xl border border-line">
            {list.map((s) => (
              <li key={s.key} className="flex items-center gap-2 px-3 py-2">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setView(s.key)} title="Xem nội dung skill">
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px]">
                    <span className="truncate font-medium text-ink">{s.key}</span>
                    {s.custom ? <Badge tone="violet" className="px-1.5 text-[10px]">Sếp tải lên</Badge> : <Badge tone="green" className="px-1.5 text-[10px]" title="Skill có sẵn trong hệ thống, do TAKI làm">Made by TAKI</Badge>}
                    {s.newsOnly && <Badge tone="amber" className="px-1.5 text-[10px]">chỉ video tin tức</Badge>}
                    {s.repoOnly && <Badge tone="amber" className="px-1.5 text-[10px]">chỉ video repo</Badge>}
                    {s.renderer && !s.newsOnly && !s.repoOnly && <Badge tone="blue" className="px-1.5 text-[10px]">chỉ {RENDERER_LABEL[s.renderer]}</Badge>}
                  </span>
                  <span className="block truncate text-[11px] text-muted">v{s.version} · {(s.size / 1000).toFixed(1)}K ký tự{s.refs ? ` · ${s.refs} tài liệu` : ""} · {s.description}</span>
                </button>
                <button type="button" aria-label={`Xem ${s.key}`} onClick={() => setView(s.key)} className="shrink-0 rounded-lg p-1.5 text-muted hover:bg-soft"><Eye className="h-4 w-4" /></button>
                {s.custom && <button type="button" aria-label={`Xoá ${s.key}`} onClick={() => setDel(s.key)} className="shrink-0 rounded-lg p-1.5 text-muted hover:bg-soft hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>}
                <Toggle size="sm" checked={s.enabled} onChange={(v) => toggle(s.key, v)} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {view && <SkillViewer skillKey={view} onClose={() => setView(null)} />}
      <ConfirmDialog open={!!del} title="Xoá skill này?" tone="danger" confirmLabel="Xoá skill" onConfirm={remove} onCancel={() => setDel(null)}>
        Skill “{del}” sẽ bị xoá khỏi Edit Video Agent (các video đã dựng không đổi). Muốn dùng lại thì tải lên lần nữa.
      </ConfirmDialog>
    </Card>
  );
}

function SkillViewer({ skillKey, onClose }: { skillKey: string; onClose: () => void }) {
  const { data } = useApi<any>(`skills/${skillKey}`);
  return (
    <Modal open onClose={onClose} wide title={`Skill: ${skillKey}`}>
      {!data ? <Loading /> : (
        <div className="space-y-2">
          <p className="text-xs text-muted">v{data.version} · {data.description}</p>
          <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-xl bg-soft p-4 text-xs leading-relaxed scroll-thin">{data.body}</pre>
          {data.refs?.length > 0 && <p className="text-xs text-muted">Tài liệu kèm: {data.refs.map((r: any) => r.path).join(", ")}</p>}
        </div>
      )}
    </Modal>
  );
}

/** Không gian làm việc của 1 phiên: xem từng phiên bản, ô CHAT LỆNH để chỉnh tiếp, gửi duyệt. */
function Workspace({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data: s, reload, setData } = useApi<any>(`edit-video/sessions/${id}`, ["creative.", "approval."]);
  const toast = useToast();
  const [ver, setVer] = useState<number | null>(null); // null = luôn xem bản mới nhất
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [confirm, setConfirm] = useState<"send" | "cancel" | null>(null);
  const [musicOpen, setMusicOpen] = useState<MusicValue | null>(null);
  const [acting, setActing] = useState(false);
  const chat = useRef<HTMLDivElement>(null);
  const latest: number | null = s?.versions?.at(-1)?.n ?? null;
  const shown = useMemo(() => (s?.versions ?? []).find((v: any) => v.n === (ver ?? latest)), [s, ver, latest]);

  useEffect(() => { chat.current?.scrollTo({ top: chat.current.scrollHeight, behavior: "smooth" }); }, [s?.messages?.length, s?.busy]);
  useEffect(() => { // dự phòng khi luồng sự kiện chập chờn: đang dựng thì hỏi lại mỗi 6 giây
    if (!s?.busy) return;
    const t = window.setInterval(() => void reload(), 6000);
    return () => window.clearInterval(t);
  }, [s?.busy]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s) return <Loading />;
  const [label, tone] = SESSION_STATUS[s.status] ?? [s.status, "gray" as Tone];
  const act = async (path: string, body?: unknown, ok?: string) => {
    setActing(true);
    try { const v = await api.post(`edit-video/sessions/${id}/${path}`, body ?? {}); setData(v); if (ok) toast(ok); onChanged(); }
    catch (e: any) { toast(e.message, "err"); } finally { setActing(false); setConfirm(null); }
  };
  const send = async (t = text) => {
    const cmd = t.trim();
    if (cmd.length < 2 || sending) return;
    setSending(true);
    try { const v = await api.post(`edit-video/sessions/${id}/command`, { text: cmd }); setData(v); setText(""); onChanged(); }
    catch (e: any) { toast(e.message, "err"); } finally { setSending(false); }
  };
  const ended = s.status === "done" || s.status === "cancelled";

  return (
    <Card title={s.title} action={
      <span className="flex flex-wrap items-center gap-1.5">
        {s.busy && <Button size="sm" variant="danger" icon={Square} loading={acting} onClick={() => act("stop", {}, "Đã dừng lượt đang chạy")}>Dừng</Button>}
        {s.canFinalize && <Button data-coach="edit-send" size="sm" variant="primary" icon={CheckCircle2} onClick={() => setConfirm("send")}>Gửi duyệt{shown ? ` v${shown.n}` : ""}</Button>}
        {!ended && s.canCommand && <Button size="sm" variant="ghost" icon={Music} onClick={() => setMusicOpen({ mode: s.music?.mode ?? "auto", trackId: s.music?.trackId })}>Đổi nhạc</Button>}
        {!ended && <Button size="sm" variant="ghost" onClick={() => setConfirm("cancel")}>Hủy phiên</Button>}
      </span>
    }>
      <div className="space-y-4 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone={tone}>{s.status === "running" && <Loader2 className="h-3 w-3 animate-spin" />}{label}</Badge>
          <span className="text-xs text-muted">{MODE_LABEL[s.mode] ?? "Edit từ video"} · {RENDERER_LABEL[s.renderer] ?? s.renderer} · {s.aspect} · {s.sources.length ? `${s.sources.length} ${s.mode === "repo" ? "clip người dẫn" : "nguồn"}` : s.mode === "repo" ? "giọng máy" : "từ link bài báo"} · ♪ {s.music?.mode === "none" ? "không nhạc" : s.music?.mode === "pick" ? s.music.name : "AI tự chọn nhạc"}</span>
          {s.step && <span className="min-w-0 truncate text-xs text-muted">· {s.step}</span>}
        </p>
        {s.error && <p className="rounded-xl bg-rose-500/10 p-3 text-rose-700 dark:text-rose-300">{s.error}</p>}

        {s.versions.length > 0 ? (
          <div className="space-y-2">
            <video key={shown?.url} src={shown?.url} controls playsInline className="mx-auto max-h-[460px] w-full rounded-xl bg-black object-contain" />
            <div className="flex flex-wrap items-center gap-1.5">
              {s.versions.map((v: any) => (
                <button key={v.n} type="button" onClick={() => setVer(v.n === latest ? null : v.n)} aria-pressed={shown?.n === v.n}
                  className={cx("rounded-full border px-2.5 py-1 text-xs font-medium", shown?.n === v.n ? "border-blue-500 bg-blue-600 text-white" : "border-line hover:bg-soft")}>v{v.n} · {secs(v.durationSec)}</button>
              ))}
              {shown && <a className="ml-auto text-xs text-blue-600" href={`${shown.url}?download=1`}>Tải MP4 v{shown.n}</a>}
            </div>
            {shown && (
              <div className="rounded-xl bg-soft p-3 text-xs">
                {shown.command && <p className="text-muted">Lệnh: <span className="text-ink">{shown.command.slice(0, 220)}</span></p>}
                <p className="mt-1 whitespace-pre-wrap text-ink">{shown.summary}</p>
                <p className="mt-1 text-muted">♪ Nhạc nền: {shown.music ? <><span className="text-ink">{shown.music.name}</span>{shown.music.reason ? ` — ${shown.music.reason}` : ""}</> : "không có"}</p>
                {shown.skills.length > 0 && <p className="mt-1.5 flex flex-wrap gap-1">{shown.skills.map((k: any) => <Badge key={k.key} tone={k.custom ? "violet" : "gray"} className="px-1.5 text-[10px]">{k.key} v{k.version}</Badge>)}</p>}
              </div>
            )}
          </div>
        ) : (
          <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-line px-4 py-8 text-center text-muted">
            {s.awaitingPlan ? <p className="text-sm">Bảng cắt đã sẵn sàng ở khung chat bên dưới — Sếp gõ “ok” để AI dựng bản v1, hoặc gõ chỗ cần sửa.</p>
              : ["queued", "running"].includes(s.status) ? <><Loader2 className="h-6 w-6 animate-spin text-blue-600" /><p className="text-sm">{s.approvePlan && s.plan?.status === "pending" ? "AI đang soi clip và lập bảng cắt… xong sẽ gửi vào khung chat để Sếp duyệt." : "AI đang dựng bản v1… (thường 10–25 phút). Có thể làm việc khác, xong sẽ báo."}</p></> : <p className="text-sm">Chưa có bản dựng nào.</p>}
          </div>
        )}

        {s.presenterJob && (
          <p className={cx("flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs", s.presenterJob.status === "failed" ? "bg-rose-500/10 text-rose-700 dark:text-rose-300" : "bg-violet-500/10 text-violet-700 dark:text-violet-300")}>
            {s.presenterJob.status === "running" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Người dẫn @me: {s.presenterJob.status === "running" ? `đang tạo ${s.presenterJob.scenes ?? ""} clip trên Google Flow — xong sẽ tự dựng bản có người dẫn` : s.presenterJob.status === "done" ? `đã có ${s.presenterJob.scenes ?? ""} clip — đang / đã dựng bản có người dẫn` : `chưa tạo được clip — ${s.presenterJob.error ?? "xem khung chat"}`}
          </p>
        )}
        {s.approval && <p className="text-xs">Duyệt: <Badge tone={s.approval.status === "pending" ? "amber" : s.approval.status === "approved" ? "green" : "gray"}>{s.approval.status === "pending" ? "đang chờ Sếp duyệt" : s.approval.status}</Badge> <Link to={`/approvals?id=${s.approval.id}`} className="text-blue-600 underline">Mở hộp Duyệt</Link></p>}

        {/* Ô chat lệnh: điều hướng AI chỉnh tiếp trên chính phiên này */}
        <div className="overflow-hidden rounded-xl border border-line">
          <div className="flex items-center gap-2 border-b border-line bg-soft px-3 py-2 text-xs font-semibold text-ink"><Bot className="h-4 w-4 text-blue-600" />Chat lệnh với Edit Video Agent<span className="font-normal text-muted">· gõ yêu cầu chỉnh, AI sửa đúng phần đó ra bản mới</span></div>
          <div ref={chat} className="max-h-72 min-h-24 space-y-2 overflow-y-auto px-3 py-3 scroll-thin" aria-live="polite">
            {s.messages.map((m: any) => m.role === "system"
              ? <p key={m.id} className="text-center text-[11px] text-muted">{m.text}</p>
              : (
                <div key={m.id} className={cx("flex gap-2", m.role === "user" && "flex-row-reverse")}>
                  <span className={cx("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full", m.role === "user" ? "bg-blue-600 text-white" : "bg-violet-500/15 text-violet-700 dark:text-violet-300")}>{m.role === "user" ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}</span>
                  <div className={cx("max-w-[85%] rounded-2xl px-3 py-2 text-[13px] leading-relaxed", m.role === "user" ? "bg-blue-600 text-white" : "bg-soft text-ink")}>
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    <p className={cx("mt-1 flex items-center gap-1.5 text-[10px]", m.role === "user" ? "text-white/70" : "text-muted")}>
                      {timeAgo(m.at)}
                      {m.role === "user" && m.status === "queued" && <span>· đang xếp hàng → v{m.version}</span>}
                      {m.role === "user" && m.status === "running" && <span className="flex items-center gap-1">· <Loader2 className="h-3 w-3 animate-spin" />đang dựng v{m.version}</span>}
                      {m.role === "user" && m.status === "failed" && <span>· chưa làm được</span>}
                      {m.role === "agent" && m.version && <button type="button" className="rounded bg-violet-500/15 px-1.5 py-0.5 font-semibold text-violet-700 dark:text-violet-300" onClick={() => setVer(m.version === latest ? null : m.version)}>xem v{m.version}</button>}
                    </p>
                  </div>
                </div>
              ))}
            {s.plan?.text && (
              <details open={s.awaitingPlan} className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-2.5">
                <summary className="cursor-pointer text-xs font-semibold text-ink">Bảng cắt (KE-HOACH.md){s.awaitingPlan ? " — chờ Sếp duyệt" : " — đã duyệt"}</summary>
                <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-[12px] leading-relaxed text-ink scroll-thin">{s.plan.text}</pre>
              </details>
            )}
            {s.busy && <p className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />AI đang làm… {s.step ? <span className="truncate">{s.step}</span> : null}</p>}
          </div>
          <div className="space-y-2 border-t border-line p-3">
            {!ended && s.awaitingPlan && !s.busy && (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="primary" icon={CheckCircle2} loading={sending} onClick={() => send("ok, dựng theo bảng cắt")}>Duyệt bảng cắt → dựng</Button>
                <span className="self-center text-[11px] text-muted">hoặc gõ chỗ cần sửa (đổi hook, bỏ đoạn, đổi chữ…)</span>
              </div>
            )}
            {!ended && s.canCommand && s.versions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">{QUICK_COMMANDS.map((c) => <button key={c} type="button" onClick={() => setText(c)} className="rounded-full border border-line px-2.5 py-1 text-[11px] text-muted hover:bg-soft hover:text-ink">{c}</button>)}</div>
            )}
            {ended || !s.canCommand ? (
              <p className="rounded-lg bg-soft px-3 py-2 text-xs text-muted">{s.status === "done" ? "Phiên đã gửi duyệt nên khoá chat. Muốn edit tiếp từ video này, tạo phiên mới (chọn video này ở “Video Flow đã làm” hoặc tải lên lại)." : "Phiên đã hủy."}</p>
            ) : (
              <div data-coach="edit-chat" className="flex items-end gap-2">
                <textarea rows={2} className={cx(inputCls, "min-h-[2.75rem] flex-1 resize-y text-sm")} value={text} disabled={sending} aria-label="Lệnh cho AI"
                  placeholder={s.versions.length ? "Gõ lệnh: “cắt bớt 3 giây đầu”, “đổi phụ đề sang chữ vàng”, “thêm zoom ở câu hook”… (Enter để gửi, Shift+Enter xuống dòng)" : s.status === "failed" || s.status === "blocked" ? "Gõ lệnh bất kỳ để thử dựng lại…" : "Có thể gõ thêm lệnh — sẽ chạy ngay sau khi bản v1 xong"}
                  onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
                <Button variant="primary" icon={Send} loading={sending} disabled={text.trim().length < 2} onClick={() => send()}>Gửi</Button>
              </div>
            )}
          </div>
        </div>

        {s.sources.length > 0 && (
          <Fold flat title="Video nguồn" summary={`${s.sources.length} nguồn`} defaultOpen={false}>
            <ul className="space-y-0.5 pb-2 text-xs">{s.sources.map((x: any) => <li key={x.n} className="flex justify-between gap-2"><span className="min-w-0 truncate">#{x.n} {x.name}</span><span className="shrink-0 text-muted">{x.origin === "flow" ? "Flow · " : ""}{secs(x.durationSec)}{x.width ? ` · ${x.width}x${x.height}` : ""}</span></li>)}</ul>
          </Fold>
        )}
        {s.log?.length > 0 && (
          <details open={s.status === "running"}>
            <summary className="cursor-pointer text-xs font-medium">Nhật ký agent ({s.log.length} bước)</summary>
            <ol className="mt-2 max-h-64 space-y-1 overflow-auto text-[11px] scroll-thin">{[...s.log].reverse().map((l: any, i: number) => <li key={i} className={l.kind === "text" ? "text-ink" : "font-mono text-muted"}>{new Date(l.at).toLocaleTimeString("vi-VN")} · {l.text}</li>)}</ol>
          </details>
        )}
      </div>

      <ConfirmDialog open={confirm === "send"} title={`Gửi duyệt v${shown?.n ?? ""}?`} confirmLabel="Gửi duyệt" loading={acting} onConfirm={() => act("finalize", { version: shown?.n }, "Đã gửi duyệt — xem ở Duyệt & Phê duyệt")} onCancel={() => setConfirm(null)}>
        Video v{shown?.n} ({secs(shown?.durationSec)}) sẽ được chấm Review và vào hộp Duyệt. Sau khi Sếp duyệt mới đăng <b>bản nháp</b> lên {s.channels?.join(", ")}. Gửi rồi thì phiên khoá chat.
      </ConfirmDialog>
      <Modal open={!!musicOpen} onClose={() => setMusicOpen(null)} title="Đổi nhạc nền" wide
        footer={<><Button onClick={() => setMusicOpen(null)}>Hủy</Button><Button variant="primary" icon={Music} loading={acting} disabled={musicOpen?.mode === "pick" && !musicOpen.trackId}
          onClick={async () => { await act("music", musicOpen, "Đã đổi nhạc — AI đang dựng lại bản mới"); setMusicOpen(null); }}>Áp dụng & dựng lại</Button></>}>
        <p className="mb-3 text-sm text-muted">AI dựng bản mới chỉ thay nhạc nền (giữ nguyên cắt cảnh, chữ, hiệu ứng). Lệnh này hiện trong khung chat như mọi lệnh khác.</p>
        {musicOpen && <MusicPicker value={musicOpen} onChange={setMusicOpen} />}
      </Modal>
      <ConfirmDialog open={confirm === "cancel"} title="Hủy phiên edit này?" tone="danger" confirmLabel="Hủy phiên" loading={acting} onConfirm={() => act("cancel", {}, "Đã hủy phiên")} onCancel={() => setConfirm(null)}>
        Phiên sẽ dừng hẳn và không gõ lệnh thêm được nữa. Các bản đã dựng vẫn còn trong thư mục data/creative.
      </ConfirmDialog>
    </Card>
  );
}
