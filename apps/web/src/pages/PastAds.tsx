import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Check, ChevronDown, Copy, ExternalLink, Link2, MousePointerClick, RefreshCw, Repeat, Search } from "lucide-react";
import { api, useApi } from "../lib/api";
import { ddmm, num, vndFull } from "../lib/format";
import { Badge, Button, Card, Empty, Field, Loading, Modal, PageHeader, Toggle, cx, inputCls, useToast } from "../components/ui";
import { PlatformNotReady, PlatformTabs, pfLabel, useAdsPlatform, type AdsPf } from "../components/AdsPlatform";

/**
 * Quảng cáo ĐÃ CHẠY (kể cả bài chạy ẩn): xem nút + URL của từng quảng cáo cũ, chép mã (creative / bài / quảng cáo), chọn để CHẠY LẠI.
 * Chạy lại dùng đúng creative cũ nên nút + URL đi theo và Meta không tạo thêm bài mới (không vướng lỗi ứng dụng ở chế độ Phát triển).
 */
const CTA_LABEL: Record<string, string> = {
  SIGN_UP: "Đăng ký", LEARN_MORE: "Tìm hiểu thêm", SHOP_NOW: "Mua ngay", MESSAGE_PAGE: "Nhắn tin", SEND_MESSAGE: "Nhắn tin", CONTACT_US: "Liên hệ", GET_OFFER: "Nhận ưu đãi",
  DOWNLOAD: "Tải xuống", WATCH_MORE: "Xem thêm", APPLY_NOW: "Đăng ký ngay", SUBSCRIBE: "Đăng ký theo dõi", ORDER_NOW: "Đặt hàng", BOOK_TRAVEL: "Đặt ngay", GET_QUOTE: "Nhận báo giá",
};
const OBJ_LABEL: Record<string, string> = { messages: "Tin nhắn", engagement: "Tương tác", sales: "Chuyển đổi", traffic: "Truy cập" };
const STATUS: Record<string, { label: string; tone: "green" | "gray" | "amber" | "red" }> = {
  ACTIVE: { label: "Đang chạy", tone: "green" }, PAUSED: { label: "Tạm dừng", tone: "gray" }, CAMPAIGN_PAUSED: { label: "Tạm dừng", tone: "gray" }, ADSET_PAUSED: { label: "Tạm dừng", tone: "gray" },
  ARCHIVED: { label: "Lưu trữ", tone: "gray" }, WITH_ISSUES: { label: "Có vấn đề", tone: "amber" }, DISAPPROVED: { label: "Bị từ chối", tone: "red" }, PENDING_REVIEW: { label: "Chờ duyệt", tone: "amber" },
};
const PAGE_SIZE = 40;
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
type Filter = "all" | "ready" | "missing";
type Targeting = "dna" | "template";

export function PastAds() {
  const [pf, setPf] = useAdsPlatform();
  const tabs = <PlatformTabs value={pf} onChange={setPf} />;
  if (pf !== "meta") return (
    <div className="space-y-6">
      <PageHeader title={`Quảng cáo đã chạy · ${pfLabel(pf)}`} subtitle="Xem lại quảng cáo đã chạy và chạy lại." />
      {tabs}
      <PlatformNotReady pf={pf as AdsPf} what="đọc quảng cáo đã chạy" />
    </div>
  );
  return <PastAdsMeta tabs={tabs} />;
}

function PastAdsMeta({ tabs }: { tabs: ReactNode }) {
  const toast = useToast();
  const { data: opts } = useApi<any>("automation-options", ["alert."]);
  const accounts = (opts?.adAccounts ?? []).filter((a: any) => a.platform === "meta" && a.whitelisted);
  const pages = (opts?.adPages ?? opts?.channels ?? []).filter((c: any) => c.platform === "facebook" && c.kind === "page" && c.whitelisted && c.connection_id);
  const templates = (opts?.templates ?? []).filter((t: any) => t.platform === "meta");
  const [accountId, setAccountId] = useState("");
  const [data, setData] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [onlyRunnable, setOnlyRunnable] = useState(false);
  const [shown, setShown] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);
  const [result, setResult] = useState<any | null>(null);

  useEffect(() => { if (!accountId && accounts[0]) setAccountId(accounts[0].id); }, [accounts, accountId]);
  const load = (refresh = false) => {
    if (!accountId) return;
    setLoading(true); setErr(null);
    api.get<any>(`ads/past?adAccountId=${encodeURIComponent(accountId)}${refresh ? "&refresh=1" : ""}`)
      .then((d) => { setData(d); if (refresh) setSelected((cur) => cur.filter((id) => d.creatives.some((c: any) => c.id === id))); })
      .catch((e) => { setData(null); setErr(e instanceof Error ? e.message : String(e)); })
      .finally(() => setLoading(false));
  };
  useEffect(() => { setData(null); setSelected([]); setShown(PAGE_SIZE); load(); }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps

  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); toast(`Đã chép ${what}`); } catch { toast("Không chép được — hãy bôi đen và chép tay", "err"); }
  };

  const creatives: any[] = data?.creatives ?? [];
  const ready = (c: any) => !!c.cta && !!c.link;
  const list = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return creatives.filter((c) => {
      if (filter === "ready" && !ready(c)) return false;
      if (filter === "missing" && ready(c)) return false;
      if (onlyRunnable && !c.runnable) return false;
      if (!needle) return true;
      return [c.message, c.headline, c.link, c.id, c.storyId, c.name, ...c.ads.flatMap((a: any) => [a.adId, a.name, a.campaignName])].some((v) => String(v ?? "").toLowerCase().includes(needle));
    });
  }, [creatives, search, filter, onlyRunnable]);
  useEffect(() => setShown(PAGE_SIZE), [search, filter, onlyRunnable]);
  const readyCount = creatives.filter(ready).length;
  const runnableCount = creatives.filter((c) => c.runnable).length;
  // Bài không chạy lại được vì Trang chưa bật whitelist / chưa nối: gom theo Trang để Sếp biết cần bật Trang nào.
  const blockedPages = useMemo(() => {
    const m = new Map<string, { label: string; n: number; ready: number }>();
    for (const c of creatives) {
      if (c.runnable) continue;
      const key = c.pageId ?? "?";
      const cur = m.get(key) ?? { label: c.page?.name ?? `Trang ${key}`, n: 0, ready: 0 };
      cur.n++; if (ready(c)) cur.ready++;
      m.set(key, cur);
    }
    return [...m.values()].sort((a, b) => b.ready - a.ready || b.n - a.n);
  }, [creatives]);
  const chosen = selected.map((id) => creatives.find((c) => c.id === id)).filter(Boolean);
  const toggle = (id: string) => setSelected((cur) => cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 10 ? cur : [...cur, id]);
  const acc = accounts.find((a: any) => a.id === accountId);

  if (opts && !accounts.length) {
    return (
      <div className="space-y-6">
        <PageHeader title="Quảng cáo đã chạy · Facebook" subtitle="Xem lại quảng cáo đã chạy, lấy mã và chạy lại." />
        {tabs}
        <Card><div className="py-10 text-center">
          <p className="font-medium text-ink">Cần liên kết tài khoản quảng cáo Facebook trước</p>
          <p className="mt-1 text-sm text-muted">Cần ít nhất 1 tài khoản quảng cáo Meta nằm trong whitelist.</p>
          <Link to="/ads/integrations?p=meta" className="mt-4 inline-block"><Button variant="primary">Mở Trung tâm tích hợp</Button></Link>
        </div></Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Quảng cáo đã chạy · Facebook" subtitle="Các quảng cáo đã từng chạy (kể cả bài chạy ẩn) cùng nút và URL đã dùng. Chọn để chạy lại: nút + URL đi theo nguyên vẹn, không tạo thêm bài mới." />
      {tabs}
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Tài khoản quảng cáo" className="w-full sm:w-72">
            <select className={inputCls} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a: any) => <option key={a.id} value={a.id}>{a.name}{a.mode === "sandbox" ? " (demo)" : ""}</option>)}
            </select>
          </Field>
          <Field label="Tìm" className="min-w-[200px] flex-1">
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input className={cx(inputCls, "pl-9")} placeholder="Chữ quảng cáo, URL, mã creative / bài / quảng cáo…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </span>
          </Field>
          <div role="radiogroup" aria-label="Lọc" className="flex gap-1.5">
            {([["all", `Tất cả ${creatives.length}`], ["ready", `Có nút + URL ${readyCount}`], ["missing", `Thiếu nút / URL ${creatives.length - readyCount}`]] as const).map(([k, label]) => (
              <button key={k} type="button" role="radio" aria-checked={filter === k} onClick={() => setFilter(k)}
                className={cx("rounded-full border px-3 py-1.5 text-xs font-medium transition", filter === k ? "border-blue-500 bg-blue-500/10 text-blue-700 dark:text-blue-300" : "border-line text-muted hover:border-blue-300")}>{label}</button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-xs text-muted"><Toggle size="sm" checked={onlyRunnable} onChange={setOnlyRunnable} label="Chỉ hiện bài chạy lại được" />Chỉ bài chạy lại được ({runnableCount})</label>
          <Button icon={RefreshCw} loading={loading} onClick={() => load(true)}>Đọc lại từ Facebook</Button>
        </div>
        {data && <p className="mt-3 text-xs text-muted">{data.creatives.length} creative từ {data.adCount} quảng cáo của {data.account.name} · cập nhật {new Date(data.cachedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}{!data.statsOk && " · Facebook chưa cho đọc số liệu (thiếu quyền) nên cột chi tiêu để trống"}</p>}
        {data && blockedPages.length > 0 && (
          <p className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            Chỉ chạy lại được bài của Trang đã bật trong whitelist ({runnableCount}/{creatives.length} creative). Phần còn lại thuộc: {blockedPages.slice(0, 4).map((b) => `${b.label} (${b.n}${b.ready ? `, ${b.ready} có nút + URL` : ""})`).join("; ")}{blockedPages.length > 4 ? "…" : ""}. Muốn chạy lại, bật Trang đó ở <Link to="/ads/integrations?p=meta" className="underline">Trung tâm tích hợp</Link> — vẫn xem và chép mã được bình thường.
          </p>
        )}
      </Card>

      {err && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-500/10 p-4 text-sm text-rose-700 dark:border-rose-500/30 dark:text-rose-300">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 shrink-0" />Không đọc được quảng cáo đã chạy</p>
          <p className="mt-1 whitespace-pre-line">{err}</p>
          <div className="mt-3"><Button size="sm" icon={RefreshCw} onClick={() => load(true)}>Thử lại</Button></div>
        </div>
      )}
      {loading && !data && <Loading label="Đang đọc quảng cáo từ Facebook (có thể mất 10–30 giây)…" />}

      {result && (
        <Card title="Đã tạo chiến dịch từ quảng cáo cũ" action={<Button size="sm" onClick={() => setResult(null)}>Đóng</Button>}>
          <div className="space-y-2 text-sm">
            <p className="text-ink"><b>{result.name}</b> · {result.status === "paused" ? "đang tạm dừng — vào Facebook Ads Manager kiểm tra rồi bật" : "đang chạy"}</p>
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted">Mã chiến dịch <code className="rounded bg-soft px-1.5 py-0.5 text-ink">{result.campaignExternalId}</code><button type="button" className="text-blue-600" onClick={() => copy(result.campaignExternalId, "mã chiến dịch")}><Copy className="h-3.5 w-3.5" /></button></p>
            <div className="space-y-1">
              {result.adsets.map((s: any) => (
                <p key={s.externalId} className="text-xs text-muted"><b className="text-ink">{s.name}</b> · {vndFull(s.dailyBudget)}/ngày · mã quảng cáo: {s.ads.map((a: any) => a.externalId).join(", ")}</p>
              ))}
            </div>
            {result.note && <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">{result.note}</p>}
            <Link to="/ads/stats" className="inline-block text-xs text-blue-600">Xem ở “Quảng cáo đang chạy” →</Link>
          </div>
        </Card>
      )}

      {data && (
        <Card title="Chọn quảng cáo để chạy lại" action={<Badge tone={selected.length ? "blue" : "gray"}>Đã chọn {selected.length}/10</Badge>}>
          {list.length === 0 ? <Empty>{creatives.length ? "Không có quảng cáo khớp bộ lọc." : "Tài khoản chưa có quảng cáo nào đã chạy."}</Empty> : (
            <div className="grid gap-3 lg:grid-cols-2">
              {list.slice(0, shown).map((c) => {
                const on = selected.includes(c.id);
                const full = !on && selected.length >= 10;
                const blocked = !c.runnable;
                const open = expanded === c.id;
                return (
                  <div key={c.id} className={cx("rounded-xl border p-3 transition", on ? "border-blue-500 bg-blue-500/[0.04] ring-2 ring-blue-500/20" : "border-line", blocked && "bg-soft/40")}>
                    <div className="flex gap-3">
                      <button type="button" onClick={() => toggle(c.id)} disabled={full || blocked} aria-pressed={on} aria-label={on ? "Bỏ chọn" : "Chọn để chạy lại"} title={blocked ? c.blockedReason : full ? "Đã chọn đủ 10 — bỏ một cái để đổi" : undefined}
                        className={cx("mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-bold", on ? "border-blue-600 bg-blue-600 text-white" : "border-line-strong bg-card text-transparent hover:border-blue-400", (full || blocked) && "cursor-not-allowed opacity-40")}>
                        {on ? selected.indexOf(c.id) + 1 : <Check className="h-3.5 w-3.5" />}
                      </button>
                      {c.image ? <img src={c.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} className="h-16 w-16 shrink-0 rounded-lg object-cover" /> : <span className="grid h-16 w-16 shrink-0 place-items-center rounded-lg bg-soft text-xl">{c.kind === "video" ? "🎬" : "📝"}</span>}
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-3 text-sm text-ink">{c.message || c.headline || c.name || "(không có chữ)"}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {c.cta ? <Badge tone="green"><MousePointerClick className="h-3 w-3" />Nút: {CTA_LABEL[c.cta] ?? c.cta}</Badge> : <Badge tone="amber">Không có nút</Badge>}
                          {c.link ? <a href={c.link} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-300" title={c.link}><Link2 className="h-3 w-3 shrink-0" /><span className="truncate">{hostOf(c.link)}{new URL(c.link).pathname.replace(/\/$/, "")}</span></a> : c.fromPost && !c.linkChecked ? <Badge tone="gray" title="Creative trỏ tới 1 bài có sẵn; link nằm trong bài. Chưa đọc được vì Trang chưa nối / chưa bật whitelist.">URL nằm trong bài (chưa đọc)</Badge> : <Badge tone="amber">Không có URL</Badge>}
                          <Badge tone="gray">{OBJ_LABEL[c.objective] ?? c.objective}</Badge>
                          {c.kind === "video" && <Badge tone="violet">Video</Badge>}
                        </div>
                        {blocked && <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">Chưa chạy lại được: {c.blockedReason}</p>}
                      </div>
                    </div>
                    <dl className="mt-3 grid grid-cols-4 gap-2 text-xs">
                      <div><dt className="text-muted">Chi tiêu</dt><dd className="font-medium tabular-nums text-ink">{data.statsOk ? vndFull(c.stats.spend) : "—"}</dd></div>
                      <div><dt className="text-muted">Kết quả</dt><dd className="font-medium tabular-nums text-ink">{data.statsOk ? num(c.stats.results) : "—"}</dd></div>
                      <div><dt className="text-muted">CPA</dt><dd className="font-medium tabular-nums text-ink">{c.stats.cpa ? vndFull(c.stats.cpa) : "—"}</dd></div>
                      <div><dt className="text-muted">Chạy lần cuối</dt><dd className="font-medium text-ink">{c.lastRun ? ddmm(c.lastRun) : "—"}</dd></div>
                    </dl>
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                      <button type="button" onClick={() => copy(c.id, "mã creative")} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-muted hover:border-blue-300 hover:text-ink"><Copy className="h-3 w-3" />Creative {c.id}</button>
                      {c.storyId && <button type="button" onClick={() => copy(c.storyId, "mã bài")} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-muted hover:border-blue-300 hover:text-ink"><Copy className="h-3 w-3" />Bài {c.storyId}</button>}
                      {c.page ? <Badge tone="blue">{c.page.name}</Badge> : c.pageId ? <Badge tone="gray">Trang {c.pageId}</Badge> : null}
                      <button type="button" onClick={() => setExpanded(open ? null : c.id)} aria-expanded={open} className="ml-auto inline-flex items-center gap-1 text-blue-600">{c.ads.length} quảng cáo<ChevronDown className={cx("h-3.5 w-3.5 transition", open && "rotate-180")} /></button>
                    </div>
                    {open && (
                      <ul className="mt-2 divide-y divide-line rounded-lg border border-line text-xs">
                        {c.ads.map((a: any) => (
                          <li key={a.adId} className="flex flex-wrap items-center gap-2 px-2.5 py-1.5">
                            <Badge tone={STATUS[a.status]?.tone ?? "gray"}>{STATUS[a.status]?.label ?? a.status}</Badge>
                            <span className="min-w-0 flex-1 truncate text-ink" title={`${a.campaignName} · ${a.adsetName} · ${a.name}`}>{a.campaignName} · {a.name}</span>
                            <button type="button" onClick={() => copy(a.adId, "mã quảng cáo")} className="inline-flex items-center gap-1 text-muted hover:text-ink"><Copy className="h-3 w-3" />{a.adId}</button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {list.length > shown && <div className="mt-4 text-center"><Button onClick={() => setShown((n) => n + PAGE_SIZE)}>Hiện thêm ({list.length - shown} còn lại)</Button></div>}
        </Card>
      )}

      {selected.length > 0 && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-blue-500/40 bg-card p-3 shadow-card">
          <span className="text-sm text-ink">Đã chọn <b>{selected.length}</b> quảng cáo đã chạy{chosen.some((c: any) => !ready(c)) && <span className="text-amber-700 dark:text-amber-300"> · có cái thiếu nút / URL</span>}</span>
          <Button className="ml-auto" onClick={() => setSelected([])}>Bỏ chọn</Button>
          <Button variant="primary" icon={Repeat} onClick={() => setDialog(true)}>Chạy lại {selected.length} quảng cáo</Button>
        </div>
      )}

      <ReuseDialog open={dialog} onClose={() => setDialog(false)} chosen={chosen} pages={pages} templates={templates} acc={acc} accountId={accountId} ready={ready}
        onDone={(r) => { setDialog(false); setResult(r); setSelected([]); toast(`Đã tạo chiến dịch ${r.name}`); }} />
    </div>
  );
}

function ReuseDialog({ open, onClose, chosen, pages, templates, acc, accountId, ready, onDone }: {
  open: boolean; onClose: () => void; chosen: any[]; pages: any[]; templates: any[]; acc: any; accountId: string; ready: (c: any) => boolean; onDone: (r: any) => void;
}) {
  const toast = useToast();
  const [channelId, setChannelId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [groups, setGroups] = useState(1);
  const [budget, setBudget] = useState(300_000);
  const [targeting, setTargeting] = useState<Targeting>("dna");
  const [name, setName] = useState("");
  const [startPaused, setStartPaused] = useState(true);
  const [busy, setBusy] = useState(false);
  const objOf = (t: any) => String(t?.definition?.objective ?? "messages");
  // Mở hộp thoại: Trang theo bài đầu tiên; mẫu cùng mục tiêu với quảng cáo cũ (nhiều nhất).
  useEffect(() => {
    if (!open) return;
    setChannelId(chosen.find((c) => c.page)?.page?.channelId ?? pages[0]?.id ?? "");
    const count: Record<string, number> = {};
    for (const c of chosen) count[c.objective] = (count[c.objective] ?? 0) + 1;
    const main = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
    setTemplateId(templates.find((t) => objOf(t) === main)?.id ?? "");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const tpl = templates.find((t) => t.id === templateId);
  const objective = objOf(tpl);
  const mismatch = chosen.filter((c) => c.objective !== objective);
  const offPage = chosen.filter((c) => c.page && c.page.channelId !== channelId);
  const total = budget * groups;
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api.post<any>("ads/reuse", {
        adAccountId: accountId, channelId, templateId: templateId || null, dailyBudget: budget, targeting,
        creatives: chosen.map((c) => ({ creativeId: c.id, storyId: c.storyId })),
        adsets: Array.from({ length: groups }, () => ({ dailyBudget: budget })),
        name: name.trim() || undefined, startPaused, confirm: true,
      });
      onDone(r);
    } catch (e: any) {
      toast(e.code === "HTTP" || e instanceof TypeError ? `Máy chủ hệ thống không phản hồi (${e.message}) — kiểm tra trên Facebook Ads Manager trước khi bấm lại, tránh tạo trùng.` : e.message, "err");
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Chạy lại quảng cáo đã chạy"
      footer={<><Button onClick={onClose}>Hủy</Button><Button variant="primary" icon={Repeat} loading={busy} disabled={!channelId || !chosen.length || offPage.length > 0} onClick={submit}>Xác nhận tạo</Button></>}>
      <div className="space-y-4 text-sm">
        <div className="space-y-1.5">
          {chosen.map((c, i) => (
            <div key={c.id} className="flex items-start gap-2 rounded-xl bg-soft p-2.5">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-blue-600 text-[11px] font-bold text-white">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-ink">{c.message || c.headline || c.name || c.id}</p>
                <p className="mt-0.5 text-xs text-muted">{c.cta ? `Nút ${CTA_LABEL[c.cta] ?? c.cta}` : "Không có nút"} · {c.link ? c.link : c.fromPost && !c.linkChecked ? "URL nằm trong bài (chưa đọc được)" : "Không có URL"}</p>
              </div>
              {c.link && <a href={c.link} target="_blank" rel="noreferrer" className="shrink-0 text-blue-600" aria-label="Mở URL"><ExternalLink className="h-3.5 w-3.5" /></a>}
            </div>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Fanpage"><select className={inputCls} value={channelId} onChange={(e) => setChannelId(e.target.value)}>{pages.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Mẫu quảng cáo (mục tiêu)"><select className={inputCls} value={templateId} onChange={(e) => setTemplateId(e.target.value)}><option value="">Mặc định: Tin nhắn Messenger</option>{templates.map((t: any) => <option key={t.id} value={t.id}>{t.name} · {OBJ_LABEL[objOf(t)] ?? objOf(t)}</option>)}</select></Field>
          <Field label="Số nhóm quảng cáo" hint="Mỗi nhóm chạy tất cả quảng cáo đã chọn"><input type="number" min={1} max={10} className={inputCls} value={groups} onChange={(e) => setGroups(Math.min(10, Math.max(1, Number(e.target.value) || 1)))} /></Field>
          <Field label="Ngân sách/ngày mỗi nhóm (VNĐ)" hint={`${vndFull(budget)} × ${groups} = ${vndFull(total)}/ngày`}><input type="number" step={50000} min={50000} className={inputCls} value={budget} onChange={(e) => setBudget(Number(e.target.value) || 0)} /></Field>
          <Field label="Nhắm mục tiêu"><select className={inputCls} value={targeting} onChange={(e) => setTargeting(e.target.value as Targeting)}><option value="dna">Tự động theo DNA</option><option value="template">Theo mẫu</option></select></Field>
          <Field label="Tên chiến dịch (tuỳ chọn)"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Mặc định: {ngày}_{page}_chaylai_…" /></Field>
        </div>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-line p-3"><span><b className="text-ink">Tạo ở trạng thái tạm dừng</b><span className="block text-xs text-muted">An toàn: kiểm tra trên Facebook rồi mới bật.</span></span><Toggle checked={startPaused} onChange={setStartPaused} label="Tạo ở trạng thái tạm dừng" /></label>
        <dl className="grid grid-cols-2 gap-2">
          <dt className="text-muted">Tài khoản</dt><dd className="text-ink">{acc?.name}{acc?.mode === "sandbox" && <Badge tone="amber" className="ml-1">demo</Badge>}</dd>
          <dt className="text-muted">Cấu trúc</dt><dd className="text-ink">1 chiến dịch · {groups} nhóm × {chosen.length} quảng cáo = {groups * chosen.length}</dd>
          <dt className="text-muted">Vị trí hiển thị</dt><dd className="text-ink">Chỉ Facebook <span className="text-muted">(không Instagram, Threads, WhatsApp…)</span></dd>
          <dt className="text-muted">Nội dung</dt><dd className="text-ink">Dùng lại đúng quảng cáo cũ — giữ nguyên nút + URL, không tạo bài mới</dd>
        </dl>
        {offPage.length > 0 && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">{offPage.length} quảng cáo là bài của Trang khác ({offPage.map((c) => c.page.name).join(", ")}) — chọn đúng Fanpage hoặc bỏ chọn chúng.</p>}
        {mismatch.length > 0 && <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">{mismatch.length} quảng cáo cũ chạy mục tiêu {[...new Set(mismatch.map((c) => OBJ_LABEL[c.objective] ?? c.objective))].join(", ")} nhưng mẫu đang chọn là {OBJ_LABEL[objective] ?? objective}. Nút / URL kiểu website không chạy với mục tiêu Tin nhắn (và ngược lại) nên Facebook có thể từ chối — chọn mẫu cùng mục tiêu.</p>}
        {objective === "sales" && chosen.some((c: any) => c.conversion) && <p className="rounded-xl bg-blue-500/10 p-3 text-xs text-blue-700 dark:text-blue-300">Giữ đúng sự kiện tối ưu của quảng cáo gốc: {(() => { const cv = chosen.find((c: any) => c.conversion)!.conversion; return cv.customConversionId ? `chuyển đổi tùy chỉnh ${cv.customConversionId}` : cv.conversionEvent; })()} (không lấy sự kiện của mẫu).</p>}
        {objective === "sales" && !tpl?.definition?.pixelId && !chosen.some((c: any) => c.conversion) && <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">Mục tiêu Chuyển đổi cần mẫu có pixel và sự kiện chuyển đổi.</p>}
        {chosen.some((c) => !ready(c)) && <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">Có quảng cáo cũ chưa xác nhận được nút hoặc URL — chạy lại sẽ y như cũ. Muốn chắc có nút + URL, chọn quảng cáo có cả huy hiệu “Nút …” và URL màu xanh.</p>}
        {acc?.mode === "live" && !startPaused && <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-700 dark:text-rose-300">Quảng cáo sẽ chạy và tiêu tiền thật ngay khi tạo xong.</p>}
      </div>
    </Modal>
  );
}
