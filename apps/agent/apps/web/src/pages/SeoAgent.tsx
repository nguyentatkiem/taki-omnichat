import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, BarChart3, Bot, ExternalLink, Eye, Lightbulb, Pause, Play, Plus, RefreshCw, Search, Send, Settings2, ShieldCheck, Trash2, TrendingUp } from "lucide-react";
import { api, useApi } from "../lib/api";
import { num, timeAgo } from "../lib/format";
import { Badge, Button, Card, Empty, Field, Loading, Modal, PageHeader, Toggle, cx, inputCls, useToast } from "../components/ui";
import { SeoGeo } from "./SeoGeo";

/**
 * SEO Agent: R&D từ khoá (7 nhóm) → đề xuất 2-5 bài mỗi ngày → thứ hạng + tối ưu → spy đối thủ.
 * Phần lớn chạy bằng code (Google Autocomplete / Trends / sitemap / luật), AI chỉ dùng 2 chỗ nhỏ — xem packages/orchestrator/src/seo-intel.ts.
 */
type View = "auto" | "geo" | "today" | "keywords" | "trends" | "rank" | "spy";
const INTENT: Record<string, { label: string; tone: "green" | "blue" | "gray" | "violet" }> = {
  transactional: { label: "Sắp mua", tone: "green" }, commercial: { label: "So sánh", tone: "blue" }, info: { label: "Tìm hiểu", tone: "gray" }, navigational: { label: "Thương hiệu", tone: "violet" },
};
const SG_KIND: Record<string, { label: string; tone: "green" | "amber" | "blue" | "red" }> = {
  write: { label: "Viết bài", tone: "green" }, optimize: { label: "Tối ưu", tone: "amber" }, update: { label: "Rà lại bài", tone: "blue" }, traffic: { label: "Kéo traffic", tone: "red" },
};
const SG_SOURCE: Record<string, string> = { plan: "Kế hoạch hôm nay", rank: "Thứ hạng", competitor: "Đối thủ" };
const JOB_LABEL: Record<string, string> = { rd: "R&D từ khoá", trends: "Xu hướng", rank: "Đo hạng", spy: "Spy đối thủ", auto: "Tự viết bài", report: "Báo cáo Telegram" };
const OUTCOME: Record<string, { label: string; tone: "green" | "red" | "amber" | "blue" }> = {
  published: { label: "Đã duyệt + đăng", tone: "green" }, refreshed: { label: "Đã làm mới bài", tone: "blue" }, held: { label: "Giữ lại, không đăng", tone: "red" }, refresh_held: { label: "Làm mới chưa đạt", tone: "red" }, unavailable: { label: "Chưa chấm được (CLI)", tone: "amber" },
};

export function SeoAgent() {
  const toast = useToast();
  const [view, setView] = useState<View>("auto");
  const [directive, setDirective] = useState("");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [settings, setSettings] = useState<any | null>(null);
  const [adding, setAdding] = useState<null | "keyword" | "competitor">(null);
  const [form, setForm] = useState({ text: "", name: "", kind: "long_tail" });
  const { data: d, reload } = useApi<any>("seo", ["seo.", "task."]);
  const { data: auto, reload: reloadAuto } = useApi<any>("seo/auto", ["seo.", "task."]);
  const kwPath = view === "keywords" ? `seo/keywords?${new URLSearchParams({ ...(kind ? { kind } : {}), ...(search ? { q: search } : {}) })}` : null;
  const { data: kw, reload: reloadKw } = useApi<any>(kwPath, ["seo."]);
  const { data: rank, reload: reloadRank } = useApi<any>(view === "rank" ? "seo/rank" : null, ["seo."]);

  const run = async (key: string, fn: () => Promise<any>, ok?: string) => {
    setBusy(key);
    try { await fn(); if (ok) toast(ok); reload(); reloadAuto(); reloadKw(); reloadRank(); } catch (e: any) { toast(e.message, "err"); } finally { setBusy(null); }
  };
  const queue = (job: string, ok: string, competitorId?: string) => run(`job:${job}${competitorId ?? ""}`, () => api.post("seo/run", { job, competitorId }), ok);
  if (!d || !auto) return <Loading />;

  const lastRun = (job: string) => d.runs?.[job];
  const tabs: [View, string, typeof Lightbulb][] = [
    ["auto", auto.state.paused ? "Tự động · đang dừng" : "Tự động", Bot], ["geo", "GEO & Kiểm chứng", ShieldCheck], ["today", `Đề xuất · ${d.suggestions.length}`, Lightbulb], ["keywords", `Từ khoá · ${d.kinds.reduce((a: number, k: any) => a + k.count, 0)}`, Search],
    ["trends", `Xu hướng · ${d.trends.length}`, TrendingUp], ["rank", `Thứ hạng · ${d.rank.tracked}`, BarChart3], ["spy", `Đối thủ · ${d.competitors.length}`, Eye],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="SEO Agent"
        subtitle="Tự động 100%: mỗi ngày tự lên và viết từ 5 bài, tự chấm + phản biện + hoàn thiện, chỉ đăng bài từ 95 điểm, tự đo hạng, tự tối ưu và tự học. Sếp chỉ cần dừng hoặc sửa khi muốn."
        actions={<div className="flex flex-wrap gap-2">
          {auto.state.paused
            ? <Button variant="success" icon={Play} loading={busy === "resume"} onClick={() => run("resume", () => api.post("seo/auto/resume"), "SEO Agent chạy lại, tự động 100%")}>Chạy lại</Button>
            : <Button variant="dangerSoft" icon={Pause} loading={busy === "pause"} onClick={() => run("pause", () => api.post("seo/auto/pause"), "Đã dừng: không viết, không đăng thêm bài nào")}>Dừng</Button>}
          <Button icon={Settings2} onClick={() => setSettings({ ...d.settings, citiesText: d.settings.cities.join(", ") })}>Cài đặt</Button>
          <Button variant="primary" icon={RefreshCw} loading={busy === "job:rd"} onClick={() => queue("rd", "Đã xếp việc R&D từ khoá + xu hướng — vài phút nữa có kết quả")}>Chạy R&D ngay</Button>
        </div>}
        meta={<>
          {Object.keys(JOB_LABEL).map((j) => { const r = lastRun(j); return <Badge key={j} tone={!r ? "gray" : r.ok ? "green" : "red"} dot title={r?.error}>{JOB_LABEL[j]}: {r ? timeAgo(r.at) : "chưa chạy"}</Badge>; })}
        </>}
      />

      <div className="inline-flex flex-wrap rounded-full bg-soft p-1.5 text-base">
        {tabs.map(([k, l, I]) => (
          <button key={k} onClick={() => setView(k)} className={cx("flex items-center gap-2 rounded-full px-5 py-2.5 transition", view === k ? "bg-card font-semibold text-ink shadow-sm" : "text-muted hover:text-ink")}><I className="h-5 w-5" />{l}</button>
        ))}
      </div>

      {view === "auto" && (
        <div className="space-y-6">
          {auto.warnings.map((w: string) => <p key={w} className="rounded-xl bg-warn-soft p-3 text-sm text-warn-ink">⚠️ {w}</p>)}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[["Trạng thái", auto.state.paused ? "Đang dừng" : auto.state.on ? "Tự chạy 100%" : "Tắt"], ["Bài mỗi ngày", `≥ ${auto.settings.dailyArticles}`], ["Chỉ đăng từ", `${auto.settings.passScore} điểm`], ["Điểm TB 14 ngày", auto.avg14 ?? "—"]].map(([l, v]) => (
              <div key={l as string} className="rounded-2xl border border-line bg-card p-4"><div className="text-xl font-bold text-ink">{v}</div><div className="text-sm text-muted">{l}</div></div>))}
          </div>
          <Card title={`Kết quả hôm nay (${auto.today.length} lượt)`} description={`Mỗi bài: tự chấm theo tiêu chí tự đặt → tự phản biện → tự viết lại tối đa ${auto.settings.maxRounds} lần. Chưa đạt ${auto.settings.passScore} điểm thì KHÔNG đăng.`}
            action={<div className="flex gap-2"><Button size="sm" icon={RefreshCw} loading={busy === "job:auto"} onClick={() => run("job:auto", () => api.post("seo/auto/run"), "Đã xếp lượt viết bài ngay")}>Chạy lượt viết ngay</Button><Button size="sm" icon={Send} loading={busy === "report"} onClick={() => run("report", () => api.post("seo/auto/report"), "Đã gửi báo cáo lên Telegram")}>Gửi báo cáo</Button></div>}>
            {auto.inProgress.length > 0 && <p className="mb-3 text-sm text-muted">⏳ Đang viết/chấm: {auto.inProgress.length} bài</p>}
            {auto.today.length === 0 ? <Empty>Hôm nay chưa có bài nào hoàn tất. Hệ thống tự chạy lúc 07:30 (giờ VN), hoặc bấm “Chạy lượt viết ngay”.</Empty> : (
              <ul className="divide-y divide-line/60">{auto.today.map((r: any) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                  <Badge tone={r.score >= auto.settings.passScore ? "green" : "red"}>{r.score}</Badge><Badge tone={OUTCOME[r.outcome]?.tone ?? "gray"}>{OUTCOME[r.outcome]?.label ?? r.outcome}</Badge>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">{r.title ?? r.keyword}</span><span className="text-xs text-muted">{r.round} vòng · {timeAgo(r.created_at)}</span>
                </li>))}</ul>
            )}
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Chỉ dẫn của Sếp" description="Sếp chỉ cần nói khi muốn sửa. Chỉ dẫn được đính vào MỌI bài viết và làm mới từ lượt kế tiếp. Cũng nhắn được qua Telegram: /seo sửa …">
              {auto.directives.length === 0 ? <p className="text-sm text-muted">Chưa có chỉ dẫn riêng — agent tự quyết hoàn toàn.</p> : (
                <ol className="space-y-2">{auto.directives.map((t: string, i: number) => (
                  <li key={i} className="flex items-start gap-2 rounded-xl border border-line p-3 text-sm"><span className="font-semibold text-muted">{i + 1}.</span><span className="min-w-0 flex-1 break-words text-ink">{t}</span>
                    <Button size="sm" variant="ghost" icon={Trash2} aria-label="Bỏ chỉ dẫn" onClick={() => run(`d${i}`, () => api.del(`seo/directives/${i}`), "Đã bỏ chỉ dẫn")} /></li>))}</ol>
              )}
              <div className="mt-3 flex gap-2"><input className={inputCls} value={directive} onChange={(e) => setDirective(e.target.value)} placeholder="Ví dụ: giọng văn gần gũi hơn, mỗi bài có 1 ví dụ thực tế" />
                <Button variant="primary" disabled={directive.trim().length < 3} loading={busy === "dir"} onClick={() => run("dir", async () => { await api.post("seo/directives", { text: directive }); setDirective(""); }, "Đã ghi chỉ dẫn")}>Thêm</Button></div>
            </Card>
            <Card title={`Tiêu chí chấm điểm (v${auto.rubric.version} · ${auto.rubric.source === "default" ? "mặc định" : auto.rubric.source === "ai" ? "AI tự đặt" : "tự tiến hoá"})`} description="AI tự đặt tiêu chí theo ngành của Sếp và tự điều chỉnh mỗi tuần theo kết quả thứ hạng thật.">
              <ul className="space-y-2">{auto.rubric.criteria.map((c: any) => (
                <li key={c.key} className="text-sm"><div className="flex justify-between"><b className="text-ink">{c.label}</b><span className="text-muted">{c.weight}%</span></div><p className="text-xs text-muted">{c.description}</p></li>))}</ul>
              {auto.rubric.rationale && <p className="mt-3 text-xs text-muted">Lý do điều chỉnh: {auto.rubric.rationale}</p>}
            </Card>
          </div>
          <Card title="Bài học đã tự rút (nối Feedback loop)" description="Rút từ kết quả thứ hạng thật và điểm yếu lặp lại; agent viết bài đọc các bài học này ở lượt sau. Không cần Sếp duyệt.">
            {auto.lessons.length === 0 ? <Empty>Chưa có. Cần bài đã lên mạng ≥ 7 ngày và có số đo hạng để rút kết luận.</Empty> : <ul className="space-y-2">{auto.lessons.map((l: any) => <li key={l.id} className="rounded-xl border border-line p-3 text-sm text-ink">{l.statement}<span className="ml-2 text-xs text-muted">{timeAgo(l.updated_at)}</span></li>)}</ul>}
          </Card>
          <p className="text-xs text-muted">AI dùng tài khoản CLI đang chọn ({auto.ai.provider}){auto.ai.ready ? "" : " — chưa dùng được, hệ thống chưa viết/chấm/đo hạng"}. Trần đăng website/ngày hiện là {auto.cap} bài.</p>
        </div>
      )}

      {view === "geo" && <SeoGeo busy={busy} run={run} />}

      {view === "today" && (
        <div className="space-y-6">
          <Card title={`Bài nên viết hôm nay (${d.today.length}/${d.settings.dailyArticles})`} action={<Button size="sm" icon={RefreshCw} loading={busy === "job:plan"} onClick={() => queue("plan", "Đã xếp việc lập đề xuất hôm nay")}>Lập đề xuất</Button>}
            description="Đang bật tự động: hệ thống tự giao viết lúc 07:30. Sếp vẫn bấm giao tay được (viết xong chờ Sếp duyệt như cũ).">
            {d.today.length === 0 ? <Empty>Chưa có đề xuất hôm nay. Chạy R&D từ khoá trước, rồi bấm “Lập đề xuất”.</Empty> : <div className="space-y-3">{d.today.map((s: any) => <Suggestion key={s.id} s={s} busy={busy} run={run} />)}</div>}
          </Card>
          <Card title="Việc nên làm khác" description="Từ thứ hạng (tối ưu, kéo traffic) và từ đối thủ (bài mới / bài sửa).">
            {d.suggestions.filter((s: any) => s.source !== "plan").length === 0
              ? <Empty>Chưa có. Thêm đối thủ ở tab “Đối thủ”{d.provider.rank ? "" : " và đăng nhập tài khoản CLI để đo thứ hạng"} để có đề xuất.</Empty>
              : <div className="space-y-3">{d.suggestions.filter((s: any) => s.source !== "plan").map((s: any) => <Suggestion key={s.id} s={s} busy={busy} run={run} />)}</div>}
          </Card>
        </div>
      )}

      {view === "keywords" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setKind("")} className={chip(kind === "")}>Tất cả</button>
            {d.kinds.map((k: any) => <button key={k.key} onClick={() => setKind(k.key)} className={chip(kind === k.key)}>{k.label} · {k.count}</button>)}
            <input className={cx(inputCls, "ml-auto w-56")} placeholder="Tìm từ khoá…" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Button size="sm" icon={Plus} onClick={() => { setForm({ text: "", name: "", kind: kind || "long_tail" }); setAdding("keyword"); }}>Thêm tay</Button>
          </div>
          {!kw ? <Loading /> : kw.rows.length === 0 ? <Card><Empty>Chưa có từ khoá. Bấm “Chạy R&D ngay”.</Empty></Card> : (
            <div className="overflow-x-auto rounded-2xl border border-line bg-card">
              <table className="w-full text-sm">
                <thead className="border-b border-line text-left text-xs uppercase text-muted"><tr><th className="p-3">Từ khoá</th><th className="p-3">Nhóm</th><th className="p-3">Ý định</th><th className="p-3 text-right">Điểm</th><th className="p-3">Trạng thái</th><th className="p-3" /></tr></thead>
                <tbody>{kw.rows.map((r: any) => (
                  <tr key={r.id} className="border-b border-line/60 last:border-0">
                    <td className="p-3"><span className="font-medium text-ink">{r.keyword}</span>{r.meta?.verified === false && <span className="ml-2 text-xs text-muted" title="Suy ra từ DNA, chưa thấy Google gợi ý">chưa kiểm chứng</span>}</td>
                    <td className="p-3 text-muted">{kw.labels[r.kind]}</td>
                    <td className="p-3"><Badge tone={INTENT[r.intent]?.tone ?? "gray"}>{INTENT[r.intent]?.label ?? "—"}</Badge></td>
                    <td className="p-3 text-right font-semibold tabular-nums">{Math.round(r.score)}</td>
                    <td className="p-3 text-muted">{r.status === "queued" ? "Đã đề xuất" : r.status === "new" ? "Mới" : r.status}{r.tracked ? " · đang theo dõi" : ""}</td>
                    <td className="p-3"><div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => run(`t${r.id}`, () => api.put(`seo/keywords/${r.id}`, { tracked: !r.tracked }))}>{r.tracked ? "Bỏ theo dõi" : "Theo dõi hạng"}</Button>
                      <Button size="sm" variant="ghost" icon={Trash2} aria-label="Bỏ từ khoá" onClick={() => run(`x${r.id}`, () => api.put(`seo/keywords/${r.id}`, { status: "dismissed" }))} />
                    </div></td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-muted">Điểm 0-100 là điểm ưu tiên (nhóm từ khoá, ý định mua, độ phổ biến trong gợi ý Google, độ liên quan DNA), không phải lượng tìm kiếm thật: nguồn miễn phí không có số này.</p>
        </div>
      )}

      {view === "trends" && (
        <Card title="Xu hướng tìm kiếm 24-72h liên quan ngành" action={<Button size="sm" icon={RefreshCw} loading={busy === "job:trends"} onClick={() => queue("trends", "Đã xếp việc làm mới xu hướng")}>Làm mới</Button>}
          description={`Lấy từ Google Trends (${d.settings.trendGeo}), cập nhật 6 giờ/lần; bỏ tin nhạy cảm (tai nạn, thiên tai, án hình sự…). Xu hướng quá 72 giờ tự hết hạn.`}>
          {d.trends.length === 0 ? <Empty>Hiện chưa có xu hướng nào liên quan ngành của Sếp. Hệ thống tự thử lại mỗi 6 giờ.</Empty> : (
            <div className="space-y-3">{d.trends.map((t: any) => (
              <div key={t.id} className="rounded-2xl border border-line p-4">
                <div className="flex flex-wrap items-center gap-2"><b className="text-ink">{t.keyword}</b>{t.trend_traffic ? <Badge tone="red">{num(t.trend_traffic)}+ lượt tìm</Badge> : null}<Badge tone="gray">điểm {Math.round(t.score)}</Badge><span className="ml-auto text-xs text-muted">{t.trend_at ? timeAgo(t.trend_at) : ""}</span></div>
                {t.meta?.angle && <p className="mt-1 text-sm text-muted">Góc viết: {t.meta.angle}</p>}
                {t.meta?.news?.length ? <p className="mt-1 text-xs text-muted">Tin liên quan: {t.meta.news.slice(0, 2).join(" · ")}</p> : null}
              </div>))}</div>
          )}
          {!d.ai.enabled && <p className="mt-3 text-xs text-muted">Chưa có AI chấm lại: đang lọc bằng từ điển ngành nên chỉ giữ xu hướng chạm cụm từ ngành rõ ràng. Nối Claude/ChatGPT trong Cài đặt → AI để chấm độ liên quan chính xác hơn.</p>}
        </Card>
      )}

      {view === "rank" && (
        <div className="space-y-4">
          {d.provider.gsc.connected ? (
            <Card title={`Google Search Console · ${d.provider.gsc.siteUrl}`} description="Dữ liệu thật của Google (trễ 2-3 ngày). Thứ hạng là hạng trung bình 28 ngày, không phải một lần tra cụ thể." action={<Button size="sm" icon={RefreshCw} loading={busy === "job:rank"} onClick={() => queue("rank", "Đã xếp việc kéo Search Console + đo hạng")}>Kéo dữ liệu ngay</Button>}>
              {d.provider.gsc.snapshot ? <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted"><span><b className="text-ink">{num(d.provider.gsc.snapshot.clicks)}</b> lượt bấm</span><span><b className="text-ink">{num(d.provider.gsc.snapshot.impressions)}</b> lượt hiển thị</span><span>CTR <b className="text-ink">{(d.provider.gsc.snapshot.ctr * 100).toFixed(1)}%</b></span><span>Hạng TB <b className="text-ink">{d.provider.gsc.snapshot.avgPosition ?? "—"}</b></span><span><b className="text-ink">{num(d.provider.gsc.snapshot.queries)}</b> từ khoá có hiển thị</span><span>{timeAgo(d.provider.gsc.snapshot.at)}</span></div> : <p className="text-sm text-muted">Chưa kéo dữ liệu lần nào — bấm “Kéo dữ liệu ngay”.</p>}
              {d.provider.gsc.snapshot?.top?.length ? <div className="mt-3 flex flex-wrap gap-2">{d.provider.gsc.snapshot.top.slice(0, 6).map((t: any) => <Badge key={t.query} tone="blue" title={`${t.impressions} hiển thị`}>{t.query} · {t.clicks} bấm · hạng {t.position}</Badge>)}</div> : null}
            </Card>
          ) : (
            <Card title="Nối Google Search Console để đo hạng chính xác" description="Hiện chưa nối nên chỉ đo được qua tài khoản CLI + Chrome (chậm, dễ bị Google chặn).">
              <p className="text-sm text-muted">Search Console cho số liệu thật của Google: thứ hạng, lượt hiển thị, lượt bấm theo từng từ khoá + trang, và SEO Agent dùng nó để tự tìm từ khoá đã có khách và tự tối ưu bài. Cần khoá service account và thêm email của nó vào website trong Search Console.</p>
              <Link to="/ads/integrations?p=search_console" className="mt-3 inline-block"><Button variant="primary">Nối ở Trung tâm tích hợp → Google Search Console</Button></Link>
            </Card>
          )}
          {d.provider.ga4?.connected ? (
            <Card title="Google Analytics · lượng truy cập 28 ngày" description="Số phiên và người dùng thật trên website (mọi nguồn), kéo cùng lượt đo hạng mỗi ngày.">
              {d.provider.ga4.snapshot ? (
                <>
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted"><span><b className="text-ink">{num(d.provider.ga4.snapshot.sessions)}</b> phiên</span><span><b className="text-ink">{num(d.provider.ga4.snapshot.users)}</b> người dùng</span><span><b className="text-ink">{num(d.provider.ga4.snapshot.organicSessions)}</b> phiên từ Google tìm kiếm</span><span>Tương tác <b className="text-ink">{(d.provider.ga4.snapshot.engagementRate * 100).toFixed(0)}%</b></span><span><b className="text-ink">{num(d.provider.ga4.snapshot.keyEvents)}</b> sự kiện chính</span><span>{timeAgo(d.provider.ga4.snapshot.at)}</span></div>
                  {d.provider.ga4.snapshot.channels?.length ? <div className="mt-3 flex flex-wrap gap-2">{d.provider.ga4.snapshot.channels.slice(0, 6).map((c: any) => <Badge key={c.channel} tone="amber">{c.channel} · {num(c.sessions)} phiên</Badge>)}</div> : null}
                </>
              ) : <p className="text-sm text-muted">Chưa kéo dữ liệu lần nào — bấm “Kéo dữ liệu ngay” ở thẻ Search Console (hoặc “Đo hạng ngay”).</p>}
            </Card>
          ) : (
            <Card title="Nối Google Analytics để biết lượng truy cập thật" description="Search Console chỉ cho lượt bấm từ Google; GA4 cho số phiên, người dùng và nguồn truy cập (Google, Facebook, trực tiếp…).">
              <Link to="/ads/integrations?p=ga4" className="inline-block"><Button variant="primary">Nối ở Trung tâm tích hợp → Google Analytics</Button></Link>
            </Card>
          )}
          {(d.provider.sites?.sites?.length ?? 0) > 0 && (
            <Card title="Các website đã nối · 28 ngày" description={`Số liệu thật từ Search Console + Google Analytics cho từng website. Website "chính" (trong DNA) được R&D, viết bài và đo hạng; website khác chỉ theo dõi số liệu. Cập nhật ${timeAgo(d.provider.sites.at)}.`}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Website</th><th className="text-right font-medium">Lượt bấm</th><th className="text-right font-medium">Hiển thị</th><th className="text-right font-medium">Hạng TB</th><th className="text-right font-medium">Phiên</th><th className="text-right font-medium">Từ Google</th></tr></thead>
                  <tbody>
                    {d.provider.sites.sites.map((s: any) => (
                      <tr key={s.host} className="border-t border-line">
                        <td className="py-1.5 pr-2 text-ink">{s.host}{s.primary && <Badge tone="blue" className="ml-2">chính</Badge>}{s.errors?.length ? <p className="text-xs text-rose-600" title={s.errors.join("\n")}>⚠️ {String(s.errors[0]).slice(0, 90)}</p> : null}</td>
                        <td className="text-right">{s.gsc ? num(s.gsc.clicks) : "—"}</td><td className="text-right">{s.gsc ? num(s.gsc.impressions) : "—"}</td><td className="text-right">{s.gsc?.avgPosition ?? "—"}</td>
                        <td className="text-right">{s.ga4 ? num(s.ga4.sessions) : "—"}</td><td className="text-right">{s.ga4 ? num(s.ga4.organicSessions) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {!d.provider.rank ? (
            <Card title="Chưa đo được thứ hạng"><p className="text-sm text-muted">Chưa nối Google Search Console và tài khoản CLI (Claude Code / Codex) cũng chưa dùng được. Nối một trong hai ở trên; chưa đo được thì không đoán số.</p></Card>
          ) : !d.provider.ownDomain ? (
            <Card title="Thiếu website"><p className="text-sm text-muted">DNA chưa có địa chỉ website nên chưa biết đo hạng cho tên miền nào. Bổ sung ở Mục tiêu & DNA.</p></Card>
          ) : null}
          {!rank ? <Loading /> : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {[["Theo dõi", rank.summary.tracked], ["Top 3", rank.summary.top3], ["Top 10", rank.summary.top10], ["Top 30", rank.summary.top30], ["Chưa có hạng", rank.summary.outside]].map(([l, v]) => (
                  <div key={l as string} className="rounded-2xl border border-line bg-card p-4"><div className="text-2xl font-bold text-ink">{v}</div><div className="text-sm text-muted">{l}</div></div>))}
              </div>
              <div className="flex justify-end"><Button icon={RefreshCw} loading={busy === "job:rank"} disabled={!d.provider.rank} onClick={() => queue("rank", "Đã xếp việc đo hạng")}>Đo hạng ngay</Button></div>
              {rank.items.length === 0 ? <Card><Empty>Chưa theo dõi từ khoá nào. Từ khoá được đề xuất hằng ngày tự vào danh sách; hoặc bấm “Theo dõi hạng” ở tab Từ khoá.</Empty></Card> : (
                <div className="overflow-x-auto rounded-2xl border border-line bg-card">
                  <table className="w-full text-sm">
                    <thead className="border-b border-line text-left text-xs uppercase text-muted"><tr><th className="p-3">Từ khoá</th><th className="p-3 text-right">Hạng</th><th className="p-3 text-right">Đổi</th><th className="p-3 text-right">Tốt nhất</th><th className="p-3">Xu hướng 14 lần đo</th><th className="p-3">Bài đang xếp hạng</th></tr></thead>
                    <tbody>{rank.items.map((i: any) => (
                      <tr key={i.id} className="border-b border-line/60 last:border-0">
                        <td className="p-3 font-medium text-ink">{i.keyword}<div className="text-xs font-normal text-muted">{i.checkedAt ? `đo ${timeAgo(i.checkedAt)}` : "chưa đo"}</div></td>
                        <td className="p-3 text-right">{i.position === undefined ? "—" : i.position == null ? <span className="text-muted">&gt; 30</span> : <Badge tone={i.position <= 3 ? "green" : i.position <= 10 ? "blue" : i.position <= 30 ? "amber" : "gray"}>{i.position}</Badge>}</td>
                        <td className="p-3 text-right">{i.delta == null ? "—" : i.delta === 0 ? "=" : <span className={cx("inline-flex items-center", i.delta > 0 ? "text-emerald-600" : "text-red-600")}>{i.delta > 0 ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}{Math.abs(i.delta)}</span>}</td>
                        <td className="p-3 text-right text-muted">{i.best ?? "—"}</td>
                        <td className="p-3"><Spark h={i.history} /></td>
                        <td className="p-3">{i.url ? <a href={i.url} target="_blank" rel="noreferrer" className="inline-flex max-w-[260px] items-center gap-1 truncate text-blue-600 hover:underline"><span className="truncate">{i.url.replace(/^https?:\/\//, "")}</span><ExternalLink className="h-3 w-3 shrink-0" /></a> : <span className="text-muted">—</span>}</td>
                      </tr>))}</tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {view === "spy" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted">Đọc sitemap công khai của đối thủ mỗi ngày: bài mới, bài vừa sửa, nhịp đăng, chủ đề đang đẩy. Lần quét đầu chỉ lấy nền, từ lần sau mới báo “mới / sửa”.</p>
            <div className="flex shrink-0 gap-2">
              <Button icon={RefreshCw} loading={busy === "job:spy"} disabled={!d.competitors.length} onClick={() => queue("spy", "Đã xếp việc quét đối thủ")}>Quét tất cả</Button>
              <Button variant="primary" icon={Plus} onClick={() => { setForm({ text: "", name: "", kind: "" }); setAdding("competitor"); }}>Thêm đối thủ</Button>
            </div>
          </div>
          {d.competitors.length === 0 ? <Card><Empty>Chưa có đối thủ. Thêm tên miền (vd funix.edu.vn) để theo dõi.</Empty></Card> : d.competitors.map((c: any) => (
            <Card key={c.id} title={<span className="flex items-center gap-2">{c.name}<a href={`https://${c.domain}`} target="_blank" rel="noreferrer" className="text-xs font-normal text-muted hover:underline">{c.domain}</a>{!c.enabled && <Badge tone="gray">tạm ngưng</Badge>}</span>}
              action={<div className="flex items-center gap-1">
                <Toggle size="sm" checked={c.enabled} onChange={(v) => run(`e${c.id}`, () => api.put(`seo/competitors/${c.id}`, { enabled: v }))} />
                <Button size="sm" icon={RefreshCw} loading={busy === `job:spy${c.id}`} onClick={() => queue("spy", `Đã xếp việc quét ${c.domain}`, c.id)}>Quét</Button>
                <Button size="sm" variant="ghost" icon={Trash2} aria-label="Xoá đối thủ" onClick={() => { if (confirm(`Xoá ${c.domain} và dữ liệu đã quét?`)) void run(`d${c.id}`, () => api.del(`seo/competitors/${c.id}`), "Đã xoá"); }} />
              </div>}>
              {c.latestLastmod && Date.now() - Date.parse(c.latestLastmod) > 90 * 86400_000 && <p className="mb-3 rounded-xl bg-warn-soft p-3 text-sm text-warn-ink">Bài mới nhất theo sitemap là {new Date(c.latestLastmod).toLocaleDateString("vi-VN")} ({timeAgo(c.latestLastmod)}): website này có vẻ không còn đăng bài mới, hoặc sitemap không được cập nhật. Danh sách dưới là các bài gần nhất họ có.</p>}
              {c.lastError && <p className="mb-3 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">Lần quét gần nhất lỗi: {c.lastError}</p>}
              <div className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
                <span><b className="text-ink">{num(c.pageCount)}</b> bài trong sitemap</span><span>Đăng 7 ngày: <b className="text-ink">{c.publishedLast7}</b></span><span>30 ngày: <b className="text-ink">{c.publishedLast30}</b></span>
                <span>Mới phát hiện: <b className="text-ink">{c.newDetected30}</b></span><span>Vừa sửa: <b className="text-ink">{c.updatedDetected30}</b></span><span>{c.lastScanAt ? `Quét ${timeAgo(c.lastScanAt)}` : "Chưa quét"}</span>
              </div>
              {c.topics.length > 0 && <div className="mb-4 flex flex-wrap gap-2"><span className="text-sm text-muted">Đang đẩy chủ đề:</span>{c.topics.map((t: any) => <Badge key={t.phrase} tone="violet">{t.phrase} · {t.count}</Badge>)}</div>}
              {c.recent.length === 0 ? <p className="text-sm text-muted">Chưa đọc được bài nào.</p> : (
                <ul className="divide-y divide-line/60">{c.recent.map((r: any) => (
                  <li key={r.url} className="flex items-start gap-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1"><a href={r.url} target="_blank" rel="noreferrer" className="font-medium text-ink hover:underline">{r.title}</a>
                      {r.h2?.length ? <p className="truncate text-xs text-muted">{r.h2.join(" · ")}</p> : null}</div>
                    {r.change && <Badge tone={r.change === "new" ? "green" : "amber"}>{r.change === "new" ? "Mới" : "Vừa sửa"}</Badge>}
                    <span className="w-24 shrink-0 text-right text-xs text-muted">{r.words ? `${num(r.words)} chữ` : ""}{r.lastmod ? ` · ${timeAgo(r.lastmod)}` : ""}</span>
                  </li>))}</ul>
              )}
            </Card>))}
        </div>
      )}

      <Modal open={adding !== null} onClose={() => setAdding(null)} title={adding === "competitor" ? "Thêm đối thủ" : "Thêm từ khoá"}
        footer={<><Button onClick={() => setAdding(null)}>Huỷ</Button><Button variant="primary" loading={busy === "add"} disabled={form.text.trim().length < 3} onClick={() => run("add", async () => {
          if (adding === "competitor") await api.post("seo/competitors", { domain: form.text, name: form.name || undefined });
          else await api.post("seo/keywords", { keyword: form.text, kind: form.kind });
          setAdding(null);
        }, adding === "competitor" ? "Đã thêm — đang quét lần đầu" : "Đã thêm từ khoá")}>Thêm</Button></>}>
        <div className="space-y-4">
          <Field label={adding === "competitor" ? "Tên miền website" : "Từ khoá"} hint={adding === "competitor" ? "Ví dụ: funix.edu.vn (chỉ website công khai)" : undefined}>
            <input className={inputCls} autoFocus value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} placeholder={adding === "competitor" ? "funix.edu.vn" : "học quản trị doanh nghiệp online"} />
          </Field>
          {adding === "competitor" ? <Field label="Tên gọi" optional><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="FUNIX" /></Field>
            : <Field label="Nhóm"><select className={inputCls} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{d.kinds.map((k: any) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></Field>}
        </div>
      </Modal>

      <Modal open={!!settings} onClose={() => setSettings(null)} title="Cài đặt SEO Agent"
        footer={<><Button onClick={() => setSettings(null)}>Huỷ</Button><Button variant="primary" loading={busy === "settings"} onClick={() => run("settings", async () => {
          await api.put("seo/settings", { enabled: settings.enabled, auto: settings.auto, report: settings.report, dailyArticles: Number(settings.dailyArticles), passScore: Number(settings.passScore), maxRounds: Number(settings.maxRounds), useAi: settings.useAi, trendGeo: settings.trendGeo, maxTracked: Number(settings.maxTracked), cities: settings.citiesText.split(",").map((x: string) => x.trim()).filter(Boolean) });
          setSettings(null);
        }, "Đã lưu cài đặt")}>Lưu</Button></>}>
        {settings && <div className="space-y-4">
          <label className="flex items-center justify-between gap-3"><span><b className="text-ink">Bật SEO Agent</b><span className="block text-sm text-muted">R&D 05:30 · đo hạng 06:30 · spy 07:00 · tự viết bài 07:30 · tự học 20:30 · báo cáo 21:00 (giờ VN); xu hướng 6 giờ/lần</span></span><Toggle checked={settings.enabled} onChange={(v) => setSettings({ ...settings, enabled: v })} /></label>
          <label className="flex items-center justify-between gap-3"><span><b className="text-ink">Tự động 100%</b><span className="block text-sm text-muted">Tự lên bài, viết, chấm, hoàn thiện và đăng bài đạt ngưỡng. Tắt: chỉ đề xuất, Sếp giao và duyệt tay.</span></span><Toggle checked={settings.auto} onChange={(v) => setSettings({ ...settings, auto: v })} /></label>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Bài/ngày (≥ 5)"><input type="number" min={5} max={10} className={inputCls} value={settings.dailyArticles} onChange={(e) => setSettings({ ...settings, dailyArticles: e.target.value })} /></Field>
            <Field label="Điểm tối thiểu để đăng"><input type="number" min={90} max={100} className={inputCls} value={settings.passScore} onChange={(e) => setSettings({ ...settings, passScore: e.target.value })} /></Field>
            <Field label="Số lần tự viết lại"><input type="number" min={1} max={5} className={inputCls} value={settings.maxRounds} onChange={(e) => setSettings({ ...settings, maxRounds: e.target.value })} /></Field>
          </div>
          <label className="flex items-center justify-between gap-3"><span><b className="text-ink">Báo cáo Telegram hằng ngày</b><span className="block text-sm text-muted">Kế hoạch lúc 07:30 và báo cáo kết quả lúc 21:00 (giờ VN).</span></span><Toggle checked={settings.report} onChange={(v) => setSettings({ ...settings, report: v })} /></label>
          <label className="flex items-center justify-between gap-3"><span><b className="text-ink">Dùng AI cho ý tưởng từ khoá và chấm xu hướng</b><span className="block text-sm text-muted">Tắt: phần này chỉ dùng luật. Phần tự viết, tự chấm, đo hạng luôn dùng tài khoản CLI.</span></span><Toggle checked={settings.useAi} onChange={(v) => setSettings({ ...settings, useAi: v })} /></label>
          <Field label="Thành phố cho từ khoá địa lý" hint="Cách nhau bằng dấu phẩy. Trống = Hà Nội, TP.HCM, Đà Nẵng, Hải Phòng, Cần Thơ"><input className={inputCls} value={settings.citiesText} onChange={(e) => setSettings({ ...settings, citiesText: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quốc gia xu hướng"><input className={inputCls} maxLength={2} value={settings.trendGeo} onChange={(e) => setSettings({ ...settings, trendGeo: e.target.value.toUpperCase() })} /></Field>
            <Field label="Tối đa từ khoá theo dõi hạng"><input type="number" min={10} max={200} className={inputCls} value={settings.maxTracked} onChange={(e) => setSettings({ ...settings, maxTracked: e.target.value })} /></Field>
          </div>
        </div>}
      </Modal>
    </div>
  );
}

const chip = (on: boolean) => cx("rounded-full border px-3.5 py-1.5 text-sm transition", on ? "border-transparent bg-ink text-card" : "border-line text-muted hover:text-ink");

function Suggestion({ s, busy, run }: { s: any; busy: string | null; run: (k: string, fn: () => Promise<any>, ok?: string) => Promise<any> }) {
  const k = SG_KIND[s.kind] ?? SG_KIND.write;
  return (
    <div className="rounded-2xl border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={k.tone}>{k.label}</Badge><Badge tone="gray">{SG_SOURCE[s.source] ?? s.source}</Badge>
        {s.status === "assigned" && <Badge tone="blue">Đã giao Agent SEO</Badge>}
        <b className="min-w-0 break-words text-ink">{s.title}</b><span className="ml-auto text-xs text-muted">ưu tiên {Math.round(s.priority)}</span>
      </div>
      <p className="mt-1.5 text-sm text-muted">{s.reason}</p>
      {s.meta?.url && <a href={s.meta.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-blue-600 hover:underline">Bài đối thủ <ExternalLink className="h-3 w-3" /></a>}
      {s.status === "open" && <div className="mt-3 flex gap-2">
        <Button size="sm" variant="primary" loading={busy === `a${s.id}`} onClick={() => run(`a${s.id}`, () => api.post(`seo/suggestions/${s.id}/assign`), "Đã giao Agent SEO — theo dõi ở Duyệt & Phê duyệt")}>Giao Agent SEO viết</Button>
        <Button size="sm" variant="ghost" loading={busy === `x${s.id}`} onClick={() => run(`x${s.id}`, () => api.post(`seo/suggestions/${s.id}/dismiss`))}>Bỏ qua</Button>
      </div>}
    </div>
  );
}

/** Đường thứ hạng mini: hạng càng cao (số nhỏ) càng lên trên; điểm rỗng = ngoài top 30. */
function Spark({ h }: { h: { pos: number | null; at: string }[] }) {
  if (!h?.length) return <span className="text-muted">—</span>;
  const W = 90, H = 24, pts = h.map((p, i) => [h.length === 1 ? W / 2 : (i / (h.length - 1)) * W, H - 2 - ((51 - Math.min(51, p.pos ?? 51)) / 50) * (H - 4)]);
  return <svg width={W} height={H} className="text-blue-500" aria-label="Biểu đồ thứ hạng"><polyline fill="none" stroke="currentColor" strokeWidth="1.5" points={pts.map((p) => p.join(",")).join(" ")} />{pts.length === 1 && <circle cx={pts[0][0]} cy={pts[0][1]} r="2.5" fill="currentColor" />}</svg>;
}
