import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { LayoutTemplate, RefreshCw, Users } from "lucide-react";
import { api } from "../lib/api";
import { Alert, Badge, Button, Loading, cx, useToast } from "./ui";

export type PersonaTargeting = {
  persona: string; kind: "persona" | "merged" | "open"; ageMin: number; ageMax: number; genders: number[];
  places: string[]; geo: { key: string; name: string }[]; interests: (string | { id: string; name: string })[];
  advantageAudience: boolean; rationale: string; fromDna: string[];
};
export type DnaTargetingData = {
  dnaVersion: number; source: "ai" | "dna"; model: string; resolved: boolean;
  personas: PersonaTargeting[]; merged: PersonaTargeting; open: PersonaTargeting; notes: string[];
};

/** Cùng cách chia như máy chủ (assignAudiences): 1 nhóm → tệp gộp; nhiều nhóm → mỗi nhóm 1 chân dung, thêm tệp "mở", rồi quay vòng. */
export function assignAudiences(t: DnaTargetingData, n: number): PersonaTargeting[] {
  if (n <= 1) return [t.merged];
  const pool = [...t.personas, t.open];
  return Array.from({ length: n }, (_, i) => pool[i % pool.length]);
}
export const genderText = (g: number[]) => (g.length === 1 ? (g[0] === 1 ? "Nam" : "Nữ") : "Nam + nữ");

/**
 * Tệp đối tượng Facebook theo chân dung khách hàng trong DNA, chia cho `adsets` nhóm quảng cáo.
 * `onError("NO_PERSONA")` khi DNA chưa có nhóm khách — trang gọi có thể chuyển về nhắm thủ công.
 */
export function DnaTargetingPanel({ adAccountId, adsets, objective, onTemplates }: { adAccountId: string; adsets: number; objective?: string; onTemplates?: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<DnaTargetingData | null>(null);
  const [err, setErr] = useState<{ code?: string; message: string } | null>(null);
  const [busy, setBusy] = useState<"load" | "refresh" | "tpl" | null>("load");
  const load = async (refresh = false) => {
    setBusy(refresh ? "refresh" : "load"); setErr(null);
    try { setData(await api.post<DnaTargetingData>("ads/targeting/dna", { adAccountId: adAccountId || null, refresh })); }
    catch (e: any) { setErr({ code: e.code, message: e.message }); }
    finally { setBusy(null); }
  };
  useEffect(() => { load(); }, [adAccountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveTemplates = async () => {
    setBusy("tpl");
    try {
      const list = await api.post<any[]>("ads/targeting/dna/templates", { adAccountId: adAccountId || null, objective });
      toast(`Đã lưu ${list.length} mẫu "DNA · …" — chọn ở chế độ Thủ công hoặc sửa ở Thư viện nội dung`);
      onTemplates?.();
    } catch (e: any) { toast(e.message, "err"); } finally { setBusy(null); }
  };

  if (busy === "load" && !data) return <div className="rounded-xl border border-line p-3"><Loading /><p className="mt-2 text-xs text-muted">AI đang đọc chân dung khách hàng trong DNA để soạn tệp (lần đầu có thể mất ~30 giây)…</p></div>;
  if (err) return (
    <Alert tone={err.code === "NO_PERSONA" ? "warn" : "danger"} title={err.code === "NO_PERSONA" ? "DNA chưa có chân dung khách hàng" : "Chưa soạn được tệp theo DNA"}
      action={err.code === "NO_PERSONA" ? <Link to="/dna"><Button size="sm" variant="primary">Thêm ở DNA</Button></Link> : <Button size="sm" icon={RefreshCw} onClick={() => load()}>Thử lại</Button>}>
      {err.message}
    </Alert>
  );
  if (!data) return null;
  const list = assignAudiences(data, adsets);
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <Badge tone={data.source === "ai" ? "violet" : "gray"}>{data.source === "ai" ? "AI đề xuất từ DNA" : "Theo thông tin DNA"}</Badge>
        <span>DNA phiên bản {data.dnaVersion} · {data.personas.length} nhóm khách</span>
        {data.resolved ? <Badge tone="green">Đã tra mã với Facebook</Badge> : null}
      </div>
      {list.map((p, i) => <PersonaCard key={i} p={p} label={adsets > 1 ? `Nhóm ${i + 1}` : "Tệp nhắm"} />)}
      {data.notes.length > 0 && <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">{data.notes.map((n) => <li key={n}>• {n}</li>)}</ul>}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="ghost" icon={RefreshCw} loading={busy === "refresh"} onClick={() => load(true)}>Soạn lại theo DNA</Button>
        <Link to="/dna"><Button size="sm" variant="ghost" icon={Users}>Sửa chân dung ở DNA</Button></Link>
        <Button size="sm" variant="ghost" icon={LayoutTemplate} loading={busy === "tpl"} onClick={saveTemplates}>Lưu thành mẫu để chỉnh tay</Button>
      </div>
    </div>
  );
}

export function PersonaCard({ p, label }: { p: PersonaTargeting; label?: string }) {
  const where = p.places.length ? `${p.places.join(", ")}${p.geo.length ? "" : " (chưa tra mã — đang nhắm cả nước)"}` : "Cả nước";
  return (
    <div className="rounded-xl border border-line p-3 text-sm">
      <p className="flex flex-wrap items-center gap-1.5">
        {label && <span className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</span>}
        <b className="min-w-0 break-words text-ink">{p.persona}</b>
        {p.fromDna.length > 0 && <Badge tone="blue" title="Lấy nguyên từ DNA, AI không đổi">bám DNA: {p.fromDna.join(", ")}</Badge>}
      </p>
      <p className="mt-1 text-xs text-muted">{p.ageMin}–{p.ageMax} tuổi · {genderText(p.genders)} · {where}{p.advantageAudience ? " · Advantage+" : ""}</p>
      {p.interests.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {p.interests.map((x) => typeof x === "string"
            ? <span key={x} title="Chưa có mã trên Facebook — ghi chú, không gửi" className="rounded-md border border-dashed border-line px-1.5 py-0.5 text-[11px] text-muted">{x}</span>
            : <span key={x.id} className={cx("rounded-md bg-blue-500/10 px-1.5 py-0.5 text-[11px] text-blue-700 dark:text-blue-300")}>{x.name}</span>)}
        </div>
      )}
      {p.rationale && <p className="mt-1.5 text-xs text-muted">{p.rationale}</p>}
    </div>
  );
}
