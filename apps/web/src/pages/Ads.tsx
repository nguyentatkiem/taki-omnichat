import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CalendarDays, ChevronDown, Coins, FlaskConical, Megaphone, RefreshCw, RotateCcw, ShieldAlert, Target, TrendingUp, Users, Wallet } from "lucide-react";
import { api, useApi } from "../lib/api";
import { openCouncilAudit } from "../components/AgentDialoguePanel";
import { ddmm, hhmm, num, pct, timeAgo, vnd, vndFull, type Tone } from "../lib/format";
import { Badge, Button, Card, Empty, Field, Loading, Modal, PageHeader, PlatformIcon, Stat, Toggle, cx, inputCls, platformName, useToast } from "../components/ui";
import { PlatformTabs, pfLabel, useAdsPlatform } from "../components/AdsPlatform";

const REFRESH = ["action.", "metrics.", "approval."];
const TT = { borderRadius: 12, border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)" };
const dateAgo = (days: number) => new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
const ACT_TYPE: Record<string, string> = { pause_ad: "Tạm dừng ad", resume_ad: "Bật lại ad", update_budget: "Đổi ngân sách", notify: "Thông báo" };
const ACT_STATUS: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: "Đề xuất", tone: "amber" }, approved: { label: "Đã duyệt", tone: "blue" }, queued: { label: "Trong hàng đợi", tone: "blue" },
  done: { label: "Đã thực hiện", tone: "green" }, failed: { label: "Lỗi", tone: "red" }, reverted: { label: "Đã hoàn tác", tone: "gray" }, blocked: { label: "Bị chặn", tone: "red" },
};
const CAND_STATUS: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: "Chờ Sếp duyệt", tone: "amber" }, approved: { label: "Đã duyệt", tone: "blue" }, publishing: { label: "Đang tạo ad", tone: "violet" },
  published: { label: "Đang chạy", tone: "green" }, rejected: { label: "Bị từ chối", tone: "gray" }, failed: { label: "Không tạo được", tone: "red" },
};
const showState = (s: any) => (!s ? "—" : s.daily_budget != null && s.status == null ? `${vndFull(s.daily_budget)}/ngày` : s.status != null && s.daily_budget == null ? (s.status === "active" ? "Đang chạy" : "Tạm dừng") : `${s.status === "active" ? "Đang chạy" : "Tạm dừng"} · ${vndFull(s.daily_budget)}/ngày`);

type AdAct = { ad: any; type: "pause_ad" | "resume_ad" | "update_budget" };

export function Ads() {
  const toast = useToast();
  const [pf, setPf] = useAdsPlatform(true);
  const [range, setRange] = useState({ from: dateAgo(13), to: dateAgo(0) });
  const [draft, setDraft] = useState(range);
  const [accountId, setAccountId] = useState("all");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const { data: overview, reload: reloadAds, loading: loadingAds } = useApi<any>(`ads/active-overview?from=${range.from}&to=${range.to}&platform=${pf}`, REFRESH);
  const { data: allCands } = useApi<any[]>("candidates", REFRESH);
  const cands = allCands ? allCands.filter((c) => pf === "all" || (c.platform ?? "meta") === pf) : allCands;
  const { data: rules, reload: reloadRules } = useApi<any[]>("rules", REFRESH);
  const { data: actions, reload: reloadActions } = useApi<any[]>("actions", REFRESH);
  const [act, setAct] = useState<AdAct | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [dry, setDry] = useState<{ rule: any; res: any } | null>(null);
  const [liveRule, setLiveRule] = useState<any | null>(null);
  const [revert, setRevert] = useState<any | null>(null);

  const run = async (key: string, fn: () => Promise<any>, ok?: string) => {
    setBusy(key);
    try { const r = await fn(); if (ok) toast(ok); return r; }
    catch (e: any) { toast(e.code === "CAP_EXCEEDED" ? `Vượt trần ngân sách: ${e.message}` : e.message, "err"); return undefined; }
    finally { setBusy(null); }
  };

  const accounts: any[] = overview?.accounts ?? [];
  const visibleAccounts = accountId === "all" || !accounts.some((a) => a.id === accountId) ? accounts : accounts.filter((a) => a.id === accountId);
  const camps = visibleAccounts.flatMap((a) => a.campaigns ?? []);
  const ads = camps.flatMap((c: any) => c.ads ?? []);
  const totals = visibleAccounts.reduce((sum, a) => ({
    spend: sum.spend + (a.totals?.spend ?? 0), results: sum.results + (a.totals?.results ?? 0),
    clicks: sum.clicks + (a.totals?.clicks ?? 0), impressions: sum.impressions + (a.totals?.impressions ?? 0),
  }), { spend: 0, results: 0, clicks: 0, impressions: 0 });
  const series = [] as { day: string; label: string; spend: number; results: number }[];
  for (let time = Date.parse(`${range.from}T00:00:00Z`); time <= Date.parse(`${range.to}T00:00:00Z`); time += 86400_000) {
    const day = new Date(time).toISOString().slice(0, 10);
    series.push({ day, label: ddmm(day), spend: visibleAccounts.reduce((n, a) => n + (a.daily?.[day]?.spend ?? 0), 0),
      results: visibleAccounts.reduce((n, a) => n + (a.daily?.[day]?.results ?? 0), 0) });
  }
  const applyRange = () => {
    if (!draft.from || !draft.to || draft.from > draft.to || draft.to > dateAgo(0) || Date.parse(draft.to) - Date.parse(draft.from) > 365 * 86400_000) return toast("Chọn khoảng ngày hợp lệ, tối đa 366 ngày và không vượt hôm nay", "err");
    setRange(draft);
  };
  const quickRange = (days: number) => { const next = { from: dateAgo(days - 1), to: dateAgo(0) }; setDraft(next); setRange(next); };

  const openAct = (ad: any, type: AdAct["type"]) => { setAct({ ad, type }); setAmount(String(ad.daily_budget ?? "")); };
  const submitAct = async () => {
    if (!act) return;
    const amt = Math.round(Number(amount));
    if (act.type === "update_budget" && (!amt || amt <= 0)) return toast("Ngân sách không hợp lệ", "err");
    const r = await run("act", () => api.post(`ads/${act.ad.id}/action`, { type: act.type, ...(act.type === "update_budget" ? { amount: amt } : {}) }), "Đã gửi lệnh vào hàng đợi — sẽ cập nhật sau vài giây");
    if (r) { setAct(null); reloadAds(); reloadActions(); }
  };
  const dryRun = async (rule: any) => {
    const res = await run(`dry:${rule.id}`, () => api.post(`rules/${rule.id}/dry-run`));
    if (res) { setDry({ rule, res }); reloadRules(); reloadActions(); }
  };
  const setMode = async (rule: any, mode: "live" | "dry_run") => {
    const r = await run(`mode:${rule.id}`, () => api.post(`rules/${rule.id}/mode`, mode === "live" ? { mode, confirm: true } : { mode }), mode === "live" ? `Rule "${rule.name}" đã chạy LIVE` : `Rule "${rule.name}" đã về dry-run`);
    if (r) { setLiveRule(null); reloadRules(); }
  };
  const setStatus = async (rule: any, on: boolean) => {
    const r = await run(`st:${rule.id}`, () => api.put(`rules/${rule.id}/status`, { status: on ? "active" : "paused" }), on ? "Đã bật rule" : "Đã tạm dừng rule");
    if (r) reloadRules();
  };
  const doRevert = async () => {
    const r = await run("revert", () => api.post(`actions/${revert.id}/revert`), "Đã gửi lệnh hoàn tác");
    if (r) { setRevert(null); reloadActions(); reloadAds(); }
  };

  const afterPreview = act ? (act.type === "update_budget" ? { status: act.ad.status, daily_budget: Math.round(Number(amount) || 0) } : { status: act.type === "pause_ad" ? "paused" : "active", daily_budget: act.ad.daily_budget }) : null;
  const delta = act?.type === "update_budget" && act.ad.daily_budget ? (Number(amount) - act.ad.daily_budget) / act.ad.daily_budget : null;

  return (
    <div className="space-y-6">
      <PageHeader title={`Quảng cáo đang chạy${pf === "all" ? "" : ` · ${pfLabel(pf)}`}`} subtitle="Theo dõi chi tiêu, bật/tắt, đổi ngân sách và để Ads Agent tối ưu theo rule — mọi thay đổi ngân sách đều qua xác nhận. Báo cáo đầy đủ ở mục Báo cáo."
        actions={<div className="flex flex-wrap gap-2"><Link to={`/ads/reports?pf=${pf}`}><Button icon={TrendingUp}>Xem báo cáo</Button></Link><Link to="/ads/quick"><Button icon={Megaphone}>Tạo chiến dịch</Button></Link><Button icon={RefreshCw} loading={busy === "sync"} onClick={() => run("sync", () => api.post("metrics/sync"), "Đã đồng bộ chỉ số quảng cáo").then(() => reloadAds())}>Đồng bộ chỉ số</Button></div>} />

      <PlatformTabs value={pf} onChange={setPf} allowAll />

      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-card p-4">
        <div className="mr-auto">
          <p className="flex items-center gap-2 font-semibold text-ink"><CalendarDays className="h-4 w-4 text-blue-600" /> Khoảng ngày báo cáo</p>
          <p className="mt-1 text-xs text-muted">Chỉ hiện chiến dịch đang hoạt động và đã chi tiền trong 60 ngày gần nhất.</p>
        </div>
        <label className="text-xs text-muted">Từ ngày<input aria-label="Từ ngày" type="date" max={draft.to || dateAgo(0)} className={cx(inputCls, "mt-1 block w-40")} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
        <label className="text-xs text-muted">Đến ngày<input aria-label="Đến ngày" type="date" min={draft.from} max={dateAgo(0)} className={cx(inputCls, "mt-1 block w-40")} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
        <Button variant="primary" onClick={applyRange}>Áp dụng</Button>
        <div className="flex flex-wrap gap-1.5">{[7, 14, 30, 60].map((days) => <Button key={days} size="sm" variant={range.from === dateAgo(days - 1) && range.to === dateAgo(0) ? "primary" : "soft"} onClick={() => quickRange(days)}>{days} ngày</Button>)}</div>
        <select aria-label="Tài khoản quảng cáo" className={cx(inputCls, "min-w-48")} value={accounts.some((a) => a.id === accountId) ? accountId : "all"} onChange={(e) => setAccountId(e.target.value)}>
          <option value="all">Tất cả tài khoản</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {platformName(a.platform)}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat icon={Wallet} tone="amber" label="Tổng chi trong kỳ" value={vnd(totals.spend)} sub={`${ddmm(range.from)} – ${ddmm(range.to)}`} />
        <Stat icon={Target} tone="violet" label="Số kết quả trong kỳ" value={num(totals.results)} sub={`${ads.filter((a: any) => a.status === "active").length} quảng cáo đang bật`} />
        <Stat icon={Coins} tone="green" label="CPA trung bình" value={totals.results ? vnd(totals.spend / totals.results) : "—"} sub="Chi tiêu / kết quả" />
        <Stat icon={TrendingUp} tone="blue" label="Chiến dịch đủ điều kiện" value={num(camps.length)} sub={`${visibleAccounts.length} tài khoản quảng cáo`} />
      </div>

      <div className="grid gap-6 wide:grid-cols-[minmax(0,1fr)_340px]">
        <Card title={`Chi tiêu & kết quả (${ddmm(range.from)} – ${ddmm(range.to)})`}>
          {!overview ? <Loading /> : (
            <div className="h-72">
              <ResponsiveContainer>
                <ComposedChart data={series}>
                  <CartesianGrid vertical={false} stroke="var(--line)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} />
                  <YAxis yAxisId="l" tickFormatter={(v) => num(v)} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} width={44} />
                  <YAxis yAxisId="r" orientation="right" tickFormatter={(v) => num(v)} tick={{ fontSize: 11, fill: "var(--muted)" }} axisLine={false} tickLine={false} width={44} />
                  <Tooltip contentStyle={TT} formatter={(v: any, n: any) => (n === "Kết quả" ? num(v) : vndFull(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="l" dataKey="spend" name="Chi tiêu" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  <Line yAxisId="r" dataKey="results" name="Kết quả" stroke="#2563eb" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
        <Card title="Tổng & từng tài khoản">
          {!overview ? <Loading /> : accounts.length === 0 ? <Empty>Chưa có tài khoản với chiến dịch đủ điều kiện.</Empty> : (
            <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
              <button className={cx("flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-sm", accountId === "all" ? "border-blue-500 bg-blue-500/5" : "border-line")} onClick={() => setAccountId("all")}>Tất cả tài khoản <b className="tabular-nums">{vnd(accounts.reduce((n, a) => n + a.totals.spend, 0))}</b></button>
              {accounts.map((a) => <button key={a.id} className={cx("w-full rounded-xl border px-3 py-2 text-left text-sm", accountId === a.id ? "border-blue-500 bg-blue-500/5" : "border-line hover:bg-soft")} onClick={() => setAccountId(a.id)}>
                <span className="flex items-center justify-between gap-2"><span className="min-w-0 truncate font-medium text-ink">{a.name}</span><b className="shrink-0 tabular-nums">{vnd(a.totals.spend)}</b></span>
                <span className="mt-1 flex justify-between text-xs text-muted"><span>{platformName(a.platform)} · {a.campaigns.length} chiến dịch</span><span>{num(a.totals.results)} kết quả</span></span>
              </button>)}
            </div>
          )}
        </Card>
      </div>

      <Card title={`Chiến dịch đang hoạt động · đã chi tiền từ ${ddmm(overview?.recentFrom ?? dateAgo(59))}`}>
        {!overview || loadingAds ? <Loading /> : camps.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted">
            <p>Không có chiến dịch đang hoạt động với chi tiêu trong 60 ngày gần nhất.</p>
            <p className="mt-1">Kiểm tra kết nối và đồng bộ chiến dịch tại <Link to="/ads/integrations" className="text-blue-600 underline">Trung tâm tích hợp</Link>.</p>
          </div>
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="border-b border-line text-left text-xs text-muted">
                {["Chiến dịch / quảng cáo", "Ngân sách/ngày", "Chi trong kỳ", "Kết quả", "CPA", "CTR", "Trạng thái", ""].map((h, i) => <th key={i} className={cx("py-2 font-medium", i ? "px-3" : "pr-3")}>{h}</th>)}
              </tr></thead>
              {visibleAccounts.map((account) => (
                <tbody key={account.id}>
                  <tr className="bg-blue-500/5"><td colSpan={8} className="px-3 py-2 text-xs font-semibold text-ink"><span className="inline-flex items-center gap-2"><PlatformIcon p={account.platform} size={16} />{account.name}<span className="font-normal text-muted">· {account.campaigns.length} chiến dịch · tổng chi {vnd(account.totals.spend)} · {num(account.totals.results)} kết quả</span></span></td></tr>
                  {account.campaigns.map((c: any) => <Fragment key={c.id}><tr className="border-b border-line bg-soft/40">
                    <td className="py-2.5 pr-3"><button className="flex items-center gap-2 text-left font-semibold text-ink" onClick={() => setExpanded({ ...expanded, [c.id]: !expanded[c.id] })} aria-expanded={!!expanded[c.id]}><ChevronDown className={cx("h-4 w-4 shrink-0 transition-transform", !expanded[c.id] && "-rotate-90")} /><PlatformIcon p={c.platform} size={18} /><span>{c.name}</span><Badge tone="green">Đang chạy</Badge></button><span className="ml-6 text-xs text-muted">{c.ads.length} quảng cáo · đã chi {vnd(c.recentSpend)} trong 60 ngày</span></td>
                    <td className="px-3 tabular-nums">{vnd(c.daily_budget)}</td><td className="px-3 tabular-nums font-semibold">{vnd(c.metrics.spend)}</td><td className="px-3 tabular-nums">{num(c.metrics.results)}</td>
                    <td className="px-3 tabular-nums">{c.metrics.results ? vnd(c.metrics.spend / c.metrics.results) : "—"}</td><td className="px-3 tabular-nums">{c.metrics.impressions ? pct(c.metrics.clicks / c.metrics.impressions, 2) : "—"}</td><td className="px-3"><Badge tone="green">Hoạt động</Badge></td><td />
                  </tr>
                  {expanded[c.id] && c.ads.map((a: any) => (
                    <tr key={a.id} className="border-b border-line">
                      <td className="py-2.5 pr-3 pl-7"><span className="flex items-center gap-2"><PlatformIcon p={a.platform} size={18} /><span className="font-medium text-ink">{a.name}</span></span></td>
                      <td className="px-3 tabular-nums">{vnd(a.daily_budget)}</td>
                      <td className="px-3 tabular-nums">{vnd(a.metrics.spend)}</td>
                      <td className="px-3 tabular-nums">{num(a.metrics.results)}</td>
                      <td className={cx("px-3 tabular-nums", c.target_cpa && a.cost_per_result > c.target_cpa * 1.5 && "text-rose-500")}>{a.cost_per_result == null ? "—" : vnd(a.cost_per_result)}</td>
                      <td className="px-3 tabular-nums">{pct(a.ctr, 2)}</td>
                      <td className="px-3"><span className="flex items-center gap-2"><Toggle checked={a.status === "active"} onChange={(v) => openAct(a, v ? "resume_ad" : "pause_ad")} /><span className="text-xs text-muted">{a.status === "active" ? "Bật" : "Dừng"}</span></span></td>
                      <td className="px-3 text-right"><Button size="sm" icon={Wallet} onClick={() => openAct(a, "update_budget")}>Ngân sách</Button></td>
                    </tr>
                  ))}</Fragment>)}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><Megaphone className="h-4 w-4 text-blue-600" />Gợi ý quảng cáo từ bài viết</span>}>
          {!cands ? <Loading /> : cands.length === 0 ? <Empty>Chưa có bài nào đủ điểm để đề xuất chạy ads.</Empty> : (
            <div className="space-y-3">
              {cands.map((c) => {
                const st = CAND_STATUS[c.status] ?? { label: c.status, tone: "gray" as Tone };
                return (
                  <div key={c.id} className="rounded-xl border border-line p-3">
                    <div className="flex items-start gap-3">
                      <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-xl text-sm font-bold text-white", c.score >= 70 ? "bg-emerald-500" : "bg-amber-500")}>{Math.round(c.score)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink">{c.title}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted"><PlatformIcon p={c.platform} size={14} />{platformName(c.platform)} · {vnd(c.daily_budget)}/ngày <Badge tone={st.tone}>{st.label}</Badge></p>
                      </div>
                    </div>
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted">{(c.reasons ?? []).map((r: string) => <li key={r}>{r}</li>)}</ul>
                    {c.decision_note && <p className="mt-1 text-xs text-rose-500">{c.decision_note}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {c.status === "proposed" && c.approval_id && <Link to={`/approvals?id=${c.approval_id}`}><Button size="sm" variant="primary">Xem & duyệt</Button></Link>}
                      <Button
                        size="sm"
                        variant="soft"
                        icon={Users}
                        onClick={() => openCouncilAudit({ targetType: "ad_candidate", targetId: c.id, title: c.title })}
                      >
                        Hội đồng thảo luận
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card title={<span className="flex items-center gap-2"><ShieldAlert className="h-4 w-4 text-violet-600" />Rule tự động tối ưu</span>} action={<Link to="/ads/flows?type=auto_off"><Button size="sm" variant="soft">Quản lý luồng</Button></Link>}>
          {!rules ? <Loading /> : rules.length === 0 ? <Empty>Chưa có rule nào.</Empty> : (
            <div className="space-y-3">
              {rules.map((r) => (
                <div key={r.id} className="rounded-xl border border-line p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium text-ink">{r.name}{r.mode === "live" ? <Badge tone="red">LIVE</Badge> : <Badge tone="blue">Dry-run</Badge>}<span className="text-xs font-normal text-muted">v{r.version}</span></p>
                      <p className="mt-0.5 text-xs text-muted">{r.description}</p>
                    </div>
                    <Toggle checked={r.status === "active"} disabled={busy === `st:${r.id}`} onChange={(v) => setStatus(r, v)} />
                  </div>
                  {r.lastRun && <p className="mt-2 text-xs text-muted">Lần chạy gần nhất ({r.lastRun.mode === "live" ? "live" : "dry-run"}) {timeAgo(r.lastRun.created_at)}: khớp {r.lastRun.matched}/{r.lastRun.evaluated} ad{r.lastRun.summary?.lines?.[0] ? ` — ${r.lastRun.summary.lines[0]}` : ""}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" icon={FlaskConical} loading={busy === `dry:${r.id}`} onClick={() => dryRun(r)}>Chạy thử (dry-run)</Button>
                    {r.mode === "live"
                      ? <Button size="sm" variant="ghost" loading={busy === `mode:${r.id}`} onClick={() => setMode(r, "dry_run")}>Về dry-run</Button>
                      : <Button size="sm" variant="danger" onClick={() => setLiveRule(r)}>Bật LIVE</Button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card title="Nhật ký hành động">
        {!actions ? <Loading /> : actions.length === 0 ? <Empty>Chưa có hành động nào.</Empty> : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="border-b border-line text-left text-xs text-muted">{["Thời gian", "Hành động", "Quảng cáo", "Trước → Sau", "Lý do", "Trạng thái", ""].map((h, i) => <th key={i} className="px-2 py-2 font-medium">{h}</th>)}</tr></thead>
              <tbody>
                {actions.map((a) => {
                  const st = ACT_STATUS[a.status] ?? { label: a.status, tone: "gray" as Tone };
                  return (
                    <tr key={a.id} className="border-b border-line align-top">
                      <td className="whitespace-nowrap px-2 py-2.5 text-xs text-muted">{ddmm(a.created_at)} {hhmm(a.created_at)}<p>{a.actor === "rule" ? a.params?.ruleName ?? "Rule" : a.actor}</p></td>
                      <td className="px-2 py-2.5 text-ink">{ACT_TYPE[a.type] ?? a.type}{a.params?.dryRun && <Badge tone="blue" className="ml-1">dry-run</Badge>}</td>
                      <td className="px-2 py-2.5 text-ink">{a.target_name ?? "—"}</td>
                      <td className="px-2 py-2.5 text-xs text-muted">{showState(a.before)} → <b className="text-ink">{showState(a.after)}</b></td>
                      <td className="max-w-[240px] px-2 py-2.5 text-xs text-muted">{a.reason}</td>
                      <td className="px-2 py-2.5"><Badge tone={st.tone}>{st.label}</Badge></td>
                      <td className="px-2 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {a.status === "proposed" && (
                            <Button
                              size="sm"
                              variant="soft"
                              icon={Users}
                              onClick={() => openCouncilAudit({ targetType: "action", targetId: a.id, title: a.target_name ?? a.type })}
                            >
                              Hội đồng
                            </Button>
                          )}
                          {a.status === "done" && !!a.reversible && <Button size="sm" icon={RotateCcw} onClick={() => setRevert(a)}>Hoàn tác</Button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={!!act} onClose={() => setAct(null)} title={act ? `${ACT_TYPE[act.type]}: ${act.ad.name}` : ""}
        footer={<><Button onClick={() => setAct(null)}>Hủy</Button><Button variant={act?.type === "pause_ad" ? "danger" : "primary"} loading={busy === "act"} onClick={submitAct}>Xác nhận</Button></>}>
        {act && (
          <div className="space-y-4">
            {act.type === "update_budget" && (
              <Field label="Ngân sách mới mỗi ngày (VNĐ)" hint={delta != null && Math.abs(delta) > 0.2 ? `Thay đổi ${Math.round(delta * 100)}% — lớn hơn bước an toàn 20%, thuật toán nền tảng có thể phải học lại.` : "Nên thay đổi tối đa ±20% mỗi lần để không làm reset quá trình học của nền tảng."}>
                <input type="number" min={0} step={100000} className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-soft p-3"><p className="text-xs text-muted">Hiện tại</p><p className="mt-1 font-semibold text-ink">{showState({ status: act.ad.status, daily_budget: act.ad.daily_budget })}</p></div>
              <div className="rounded-xl border border-blue-500/40 bg-blue-500/5 p-3"><p className="text-xs text-muted">Sau khi đổi</p><p className="mt-1 font-semibold text-ink">{showState(afterPreview)}</p></div>
            </div>
            <p className="text-xs text-muted">Lệnh này tác động tới tiền quảng cáo thật: được đưa vào hàng đợi, kiểm tra trần ngân sách và ghi vào nhật ký (có thể hoàn tác).</p>
          </div>
        )}
      </Modal>

      <Modal open={!!dry} onClose={() => setDry(null)} title={dry ? `Sẽ làm gì — ${dry.rule.name}` : ""} footer={<Button onClick={() => setDry(null)}>Đóng</Button>}>
        {dry && (
          <div className="space-y-3 text-sm">
            <p className="text-muted">Đã xét <b className="text-ink">{dry.res.evaluated}</b> quảng cáo, khớp điều kiện <b className="text-ink">{dry.res.matched}</b>. Chạy thử không thay đổi gì thật.</p>
            {(dry.res.lines ?? []).length === 0 ? <Empty>Không có hành động nào — tất cả quảng cáo đang ổn theo rule này.</Empty> : (
              <ul className="space-y-1.5">{dry.res.lines.map((l: string, i: number) => <li key={i} className="rounded-lg bg-soft px-3 py-2 text-ink">{l}</li>)}</ul>
            )}
            {(dry.res.skipped ?? []).length > 0 && (
              <div><p className="mb-1 text-xs font-semibold text-muted">Bỏ qua</p>{dry.res.skipped.map((s: any, i: number) => <p key={i} className="text-xs text-muted">• {s.entityName ?? ""}: {s.reason ?? String(s)}</p>)}</div>
            )}
          </div>
        )}
      </Modal>

      <Modal open={!!liveRule} onClose={() => setLiveRule(null)} title="Bật chế độ LIVE?"
        footer={<><Button onClick={() => setLiveRule(null)}>Hủy</Button><Button variant="danger" loading={busy === `mode:${liveRule?.id}`} onClick={() => setMode(liveRule, "live")}>Tôi hiểu, bật LIVE</Button></>}>
        {liveRule && (
          <div className="space-y-3 text-sm">
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-700 dark:text-rose-300">
              Khi LIVE, rule <b>"{liveRule.name}"</b> sẽ tự động tạm dừng ad hoặc đổi ngân sách thật trên nền tảng, không cần Sếp bấm duyệt từng lần (tuỳ mức tự chủ của Ads Agent).
            </div>
            <p className="text-muted">{liveRule.description}</p>
            <p className="text-xs text-muted">Yêu cầu: phiên bản v{liveRule.version} phải chạy dry-run ít nhất một lần. Giới hạn an toàn (bước tối đa, trần ngân sách, cooldown) vẫn luôn được áp dụng.</p>
          </div>
        )}
      </Modal>

      <Modal open={!!revert} onClose={() => setRevert(null)} title="Hoàn tác hành động?"
        footer={<><Button onClick={() => setRevert(null)}>Hủy</Button><Button variant="primary" icon={RotateCcw} loading={busy === "revert"} onClick={doRevert}>Hoàn tác</Button></>}>
        {revert && (
          <div className="space-y-3 text-sm">
            <p className="text-muted">{ACT_TYPE[revert.type]} trên <b className="text-ink">{revert.target_name}</b> sẽ được đảo ngược:</p>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-soft p-3"><p className="text-xs text-muted">Hiện tại</p><p className="mt-1 font-semibold text-ink">{showState(revert.after)}</p></div>
              <div className="rounded-xl border border-blue-500/40 bg-blue-500/5 p-3"><p className="text-xs text-muted">Sau hoàn tác</p><p className="mt-1 font-semibold text-ink">{showState(revert.before)}</p></div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
