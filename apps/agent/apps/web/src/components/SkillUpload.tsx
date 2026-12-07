import { useRef, useState } from "react";
import { FileUp, FolderUp, Loader2, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { Button, Field, Modal, cx, inputCls, useToast } from "./ui";

type Picked = { path: string; content: string };
const TEXT_RE = /\.(md|txt|json|csv|ya?ml)$/i;

/**
 * Tải skill lên cho 1 agent (hiện: Edit Video Agent). Nhận 1 tệp SKILL.md, nhiều tệp, cả thư mục skill (SKILL.md + tài liệu kèm),
 * hoặc dán thẳng nội dung. Tải lại cùng tên skill = cập nhật: lượt edit / lệnh chat kế tiếp dùng ngay bản mới.
 */
export function SkillUploadModal({ open, onClose, onDone, agentKey = "video_editor" }: { open: boolean; onClose: () => void; onDone: () => void; agentKey?: string }) {
  const toast = useToast();
  const [files, setFiles] = useState<Picked[]>([]);
  const [name, setName] = useState("");
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const folderRef = useRef<HTMLInputElement>(null);

  const read = async (list: FileList | null) => {
    if (!list?.length) return;
    setReading(true);
    const out: Picked[] = [];
    for (const f of Array.from(list)) {
      const path = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      if (!TEXT_RE.test(path)) { toast(`${path}: bỏ qua (chỉ nhận tệp chữ md, txt, json, csv, yaml)`, "info"); continue; }
      if (f.size > 300_000) { toast(`${path}: quá lớn (tối đa 300K ký tự mỗi tệp)`, "err"); continue; }
      out.push({ path, content: await f.text() });
    }
    setFiles((cur) => [...cur.filter((c) => !out.some((o) => o.path === c.path)), ...out]);
    setReading(false);
  };
  const reset = () => { setFiles([]); setName(""); setPaste(""); };
  const submit = async () => {
    setBusy(true);
    try {
      const body = files.length ? files : [{ path: "SKILL.md", content: paste }];
      const r = await api.post("skills/upload", { agentKey, name: name.trim() || undefined, files: body });
      toast(r.action === "added" ? `Đã thêm skill “${r.key}” (v${r.version}) — Edit Video Agent dùng ngay từ lượt sau`
        : r.action === "updated" ? `Đã cập nhật skill “${r.key}” lên v${r.version} — lệnh chat tiếp theo dùng bản mới`
        : `Skill “${r.key}” không đổi (nội dung giống bản đang dùng)`);
      reset(); onDone(); onClose();
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(false); }
  };
  const ready = files.length > 0 || paste.trim().length > 20;
  return (
    <Modal open={open} onClose={onClose} wide title="Tải skill edit video lên"
      footer={<><Button onClick={onClose}>Hủy</Button><Button variant="primary" icon={FileUp} loading={busy} disabled={!ready || reading} onClick={submit}>Tải lên & dùng ngay</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-muted">Skill là bản hướng dẫn phong cách / concept / hiệu ứng edit của Sếp (ví dụ: nhịp cắt, kiểu chữ phụ đề, màu thương hiệu, zoom, chuyển cảnh, nhạc). Edit Video Agent đọc skill này mỗi lần dựng và mỗi lần Sếp gõ lệnh chỉnh. <b className="text-ink">Tải lại skill cùng tên để cập nhật</b> — không cần đồng bộ gì thêm.</p>
        <div className="flex flex-wrap gap-2">
          <label className={cx("flex cursor-pointer items-center gap-1.5 rounded-xl border border-dashed border-line px-3 py-2 text-sm text-muted hover:bg-soft", reading && "pointer-events-none opacity-60")}>
            {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}Chọn tệp (SKILL.md, .md, .txt…)
            <input type="file" multiple accept=".md,.txt,.json,.csv,.yaml,.yml" className="hidden" onChange={(e) => { void read(e.target.files); e.target.value = ""; }} />
          </label>
          <label className={cx("flex cursor-pointer items-center gap-1.5 rounded-xl border border-dashed border-line px-3 py-2 text-sm text-muted hover:bg-soft", reading && "pointer-events-none opacity-60")}>
            <FolderUp className="h-4 w-4" />Chọn cả thư mục skill
            <input ref={folderRef} type="file" className="hidden" onChange={(e) => { void read(e.target.files); e.target.value = ""; }}
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} />
          </label>
        </div>
        {files.length > 0 && (
          <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-line p-2 text-xs scroll-thin">
            {files.map((f) => (
              <li key={f.path} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 hover:bg-soft">
                <span className="min-w-0 truncate">{f.path}</span><span className="shrink-0 text-muted">{(f.content.length / 1000).toFixed(1)}K ký tự</span>
                <button type="button" aria-label={`Bỏ ${f.path}`} onClick={() => setFiles(files.filter((x) => x.path !== f.path))}><Trash2 className="h-3.5 w-3.5 text-muted" /></button>
              </li>
            ))}
          </ul>
        )}
        {!files.length && (
          <Field label="Hoặc dán nội dung SKILL.md" hint="Có thể bắt đầu bằng khối --- name: … description: … --- hoặc chỉ cần viết các quy tắc edit">
            <textarea rows={8} className={cx(inputCls, "font-mono text-xs leading-relaxed")} value={paste} onChange={(e) => setPaste(e.target.value)}
              placeholder={"# Phong cách edit của em Mít\n- Mở bằng câu hỏi gây tò mò trong 3 giây đầu\n- Cắt mỗi 1.2–2 giây, zoom nhẹ 1.1 ở mỗi lần đổi cảnh\n- Phụ đề từng từ, chữ vàng #FFD400, viền đen, font Be Vietnam Pro\n- Nhạc nền nhỏ, hạ khi có giọng nói"} />
          </Field>
        )}
        <Field label="Tên skill" optional hint="Viết thường không dấu, ví dụ phong-cach-linh-mit. Để trống: lấy từ dòng name: trong SKILL.md hoặc tên tệp">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="phong-cach-linh-mit" />
        </Field>
      </div>
    </Modal>
  );
}
