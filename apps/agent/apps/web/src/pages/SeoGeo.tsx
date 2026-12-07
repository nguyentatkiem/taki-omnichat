import { useState } from "react";
import { ArrowRight, CheckCircle2, ExternalLink, FileSearch, Globe, LayoutGrid, Link2, Plus, RefreshCw, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { api, useApi } from "../lib/api";
import { timeAgo } from "../lib/format";
import { Badge, Button, Card, Empty, Field, Loading, Modal, cx, inputCls, useToast } from "../components/ui";

/**
 * Tab "GEO & Kiểm chứng" của SEO Agent: cho Sếp THẤY từng tính năng đang chạy thế nào.
 *  - Luồng 1 bài đi qua những bước nào (lời dặn GEO → tự vá → luật code → AI chấm + kiểm chứng → viết lại → đăng có schema).
 *  - Website có cho bot tìm kiếm AI (ChatGPT, Perplexity, Claude…) đọc không.
 *  - Điểm GEO + câu thiếu nguồn + tỉ lệ nội dung riêng của từng bài đã đăng (kiểm bằng code, 0 token, chạy lại mỗi lần mở).
 *  - Lượt chấm gần nhất: lỗi luật, điểm GEO của AI, câu AI gắn cờ kiểm chứng.
 *  - Sổ lỗi: lỗi bản nháp hay mắc (≥ 3 lần thành chỉ dẫn) + quy tắc thay chữ / cụm phải tránh.
 *  - Dán một bài bất kỳ để kiểm thử ngay.
 */
type Run = (k: string, fn: () => Promise<any>, ok?: string) => Promise<any>;
const SEV: Record<string, { label: string; tone: "red" | "amber" | "blue" | "gray" }> = {
  fatal: { label: "Chặn", tone: "red" }, major: { label: "Chặn đăng", tone: "red" }, minor: { label: "Trừ điểm", tone: "amber" }, hint: { label: "Gợi ý", tone: "blue" },
};
const CLAIM: Record<string, { label: string; tone: "red" | "amber" | "gray" }> = {
  invented: { label: "Nghi bịa", tone: "red" }, contradicts_dna: { label: "Trái DNA", tone: "red" }, unsourced: { label: "Thiếu nguồn", tone: "amber" }, outdated: { label: "Có thể cũ", tone: "gray" },
};
const OUT: Record<string, string> = { published: "Đã đăng", refreshed: "Đã làm mới", held: "Giữ lại", refresh_held: "Làm mới chưa đạt", unavailable: "Chưa chấm được" };
const BOT_NOTE: Record<string, string> = {
  Googlebot: "Google Search + AI Overviews", Bingbot: "Bing + Copilot", "OAI-SearchBot": "ChatGPT Search", "ChatGPT-User": "ChatGPT mở link khi trả lời",
  PerplexityBot: "Perplexity", "Claude-SearchBot": "Claude tìm kiếm",
};
const PTYPE: Record<string, { label: string; tone: "blue" | "red" | "violet" }> = { knowledge: { label: "Kiến thức", tone: "blue" }, news: { label: "Tin tức · luật nguồn chặt", tone: "red" }, guide: { label: "Hướng dẫn", tone: "violet" } };
const SRC: Record<string, { label: string; tone: "green" | "red" | "amber" | "gray" }> = { ok: { label: "Khớp nguồn", tone: "green" }, mismatch: { label: "Nguồn không có số này", tone: "red" }, dead: { label: "Link hỏng", tone: "amber" }, blocked: { label: "Trang chặn máy đọc", tone: "gray" } };
const scoreTone = (n: number | null | undefined) => (n == null ? "gray" : n >= 85 ? "green" : n >= 65 ? "amber" : "red");

const FLOW: { t: string; d: string; token: boolean }[] = [
  { t: "Chọn pillar + viết", d: "Bài theo chuyên mục (pillar) của website; tự lập brief 3-5 câu hỏi + tài sản riêng rồi viết theo chuẩn GEO", token: true },
  { t: "Tự vá bằng code", d: "Xoá ký tự vô hình, thay chữ theo Sổ lỗi, bỏ ký tự cấm", token: false },
  { t: "Kiểm luật + GEO + mở nguồn", d: "Answer-first, nguồn, chống trùng, brief; bài tin tức luật nguồn chặt; tải trang nguồn đối chiếu số liệu", token: false },
  { t: "AI chấm + kiểm chứng", d: "1 lượt: tiêu chí (có GEO) + phản biện + gắn cờ câu bịa / thiếu nguồn", token: true },
  { t: "Viết lại nếu chưa đạt", d: "Sửa đúng các lỗi tìm được, tối đa N vòng; câu bịa = không đăng", token: true },
  { t: "Đăng đúng chuyên mục", d: "WordPress vào chuyên mục của pillar; FAQ gắn schema FAQPage; lỗi bản nháp ghi Sổ lỗi", token: false },
];

export function SeoGeo({ busy, run }: { busy: string | null; run: Run }) {
  const { data: g, reload } = useApi<any>("seo/geo", ["seo.", "task."]);
  const [open, setOpen] = useState<string | null>(null);
  const [paste, setPaste] = useState<null | { keyword: string; title: string; metaDescription: string; bodyMarkdown: string }>(null);
  const [pasteResult, setPasteResult] = useState<any>(null);
  const [rule, setRule] = useState({ find: "", replace: "", message: "", avoid: false });
  if (!g) return <Loading />;
  const go: Run = async (k, fn, ok) => { await run(k, fn, ok); reload(); };
  const saveRules = (rules: any[], ok: string) => go("rules", () => api.put("seo/settings", { errorRules: rules }), ok);
  const s = g.summary;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {([["Điểm GEO TB", s.avgGeo ?? "—", scoreTone(s.avgGeo)], ["Bài đã kiểm", `${s.checked}/${s.articles}`, "gray"], ["Câu thiếu nguồn", s.uncited, s.uncited ? "amber" : "green"],
          ["Bài trùng nội dung", s.duplicates, s.duplicates ? "red" : "green"], ["Câu AI gắn cờ bịa/sai", s.flaggedClaims, s.flaggedClaims ? "red" : "green"]] as const).map(([l, v, t]) => (
          <div key={l} className="rounded-2xl border border-line bg-card p-4"><div className={cx("text-2xl font-bold", t === "red" ? "text-red-600" : t === "amber" ? "text-amber-600" : t === "green" ? "text-emerald-600" : "text-ink")}>{v}</div><div className="text-sm text-muted">{l}</div></div>))}
      </div>

      <Card title="Một bài đi qua những bước nào" icon={ShieldCheck} description="Luồng tự động 100% hiện tại. Bước xanh lá chạy bằng code (không tốn token); bước tím dùng AI.">
        <ol className="grid gap-2 md:grid-cols-3 xl:grid-cols-6">
          {FLOW.map((f, i) => (
            <li key={f.t} className="relative rounded-xl border border-line p-3">
              <div className="flex items-center gap-2"><span className={cx("grid h-6 w-6 place-items-center rounded-full text-xs font-bold text-white", f.token ? "bg-violet-500" : "bg-emerald-500")}>{i + 1}</span><b className="text-sm text-ink">{f.t}</b></div>
              <p className="mt-1 text-xs text-muted">{f.d}</p>
              <Badge tone={f.token ? "violet" : "green"} className="mt-2">{f.token ? "AI" : "0 token"}</Badge>
              {i < FLOW.length - 1 && <ArrowRight className="absolute -right-3 top-1/2 hidden h-4 w-4 -translate-y-1/2 text-muted xl:block" />}
            </li>))}
        </ol>
        {g.rubricGeo && <p className="mt-3 text-xs text-muted">Tiêu chí GEO trong bộ chấm: <b className="text-ink">{g.rubricGeo.weight}%</b> — {g.rubricGeo.description}</p>}
      </Card>

      <Card title="Content pillar từng website" icon={LayoutGrid} description="Kế hoạch ngày chia bài theo tỉ trọng chuyên mục; lời dặn viết đổi theo dạng bài (tin tức bật luật nguồn chặt); bài đăng vào đúng chuyên mục WordPress. Số bài: 30 ngày gần nhất, xếp bằng code.">
        {g.pillars.length === 0 ? <Empty>Chưa có website nào.</Empty> : <div className="grid gap-4 lg:grid-cols-2">{g.pillars.map((w: any) => (
          <div key={w.host} className="rounded-xl border border-line p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2"><b className="text-ink">{w.host}</b>{w.primary && <Badge tone="blue">website chính · tự lên kế hoạch</Badge>}
              <Badge tone="gray">{w.source === "curated" ? "pillar biên tập sẵn" : w.source === "wordpress" ? "tự đọc từ chuyên mục WordPress" : "chưa có pillar"}</Badge><span className="ml-auto text-xs text-muted">{w.total} bài / 30 ngày</span></div>
            {w.source === "none" ? <p className="text-sm text-muted">Chưa đọc được chuyên mục. Hệ thống tự đọc mỗi sáng cùng lượt đo hạng (website WordPress công khai).</p> : (
              <ul className="space-y-2">{w.pillars.map((p: any) => {
                const pct = w.total ? Math.round((p.count / w.total) * 100) : 0, target = Math.round(p.share * 100);
                return (
                  <li key={p.key} className="text-sm" title={p.note ?? undefined}>
                    <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate text-ink">{p.label}</span><Badge tone={PTYPE[p.type]?.tone ?? "gray"}>{PTYPE[p.type]?.label ?? p.type}</Badge><span className="w-24 text-right text-xs text-muted">{p.count} bài · {pct}%/{target}%</span></div>
                    <div className="relative mt-1 h-1.5 rounded-full bg-soft"><div className={cx("h-1.5 rounded-full", pct + 10 < target ? "bg-amber-500" : "bg-emerald-500")} style={{ width: `${Math.min(100, pct)}%` }} /><div className="absolute top-[-2px] h-2.5 w-0.5 bg-ink/50" style={{ left: `${Math.min(100, target)}%` }} /></div>
                  </li>);
              })}</ul>)}
          </div>))}</div>}
        <p className="mt-3 text-xs text-muted">Vạch đen = tỉ trọng mục tiêu; thanh vàng = chuyên mục đang thiếu bài so với mục tiêu.</p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Website có cho AI đọc không" icon={Globe} description="Kiểm robots.txt mỗi sáng cùng lượt đo hạng. Bot bị chặn thì bài hay mấy cũng không được AI đó trích dẫn. Chặn bot huấn luyện (GPTBot, ClaudeBot) không ảnh hưởng."
          action={<Button size="sm" icon={RefreshCw} loading={busy === "geo-site"} onClick={() => go("geo-site", () => api.post("seo/geo/site"), "Đã kiểm robots.txt")}>Kiểm ngay</Button>}>
          {!g.site ? <Empty>Chưa kiểm lần nào. Bấm “Kiểm ngay”.</Empty> : (
            <>
              <p className="mb-3 text-sm text-muted"><b className="text-ink">{g.site.domain}</b> · {g.site.robots ? "có robots.txt" : "không đọc được robots.txt (coi như cho phép)"} · llms.txt: {g.site.llmsTxt ? "có" : "không có (không bắt buộc)"} · {timeAgo(g.site.at)}</p>
              {g.site.error && <p className="mb-3 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink">Lỗi khi đọc: {g.site.error}</p>}
              <ul className="grid gap-1.5 sm:grid-cols-2">{Object.keys(BOT_NOTE).map((b) => {
                const blocked = g.site.blocked.includes(b);
                return <li key={b} className="flex items-center gap-2 text-sm">{blocked ? <XCircle className="h-4 w-4 text-red-600" /> : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}<span className="text-ink">{b}</span><span className="truncate text-xs text-muted">{BOT_NOTE[b]}</span></li>;
              })}</ul>
            </>)}
        </Card>

        <Card title="Kiểm thử một bài" icon={FileSearch} description="Dán bài bất kỳ (markdown hoặc chữ thường) để xem hệ thống chấm luật + GEO + nguồn + chống trùng thế nào. Chạy bằng code, không tốn token.">
          <p className="text-sm text-muted">Dùng để thử bài của người viết, bài cũ chưa đăng qua hệ thống, hoặc bài đối thủ (để so).</p>
          <Button className="mt-3" variant="primary" icon={FileSearch} onClick={() => { setPasteResult(null); setPaste({ keyword: "", title: "", metaDescription: "", bodyMarkdown: "" }); }}>Dán bài để kiểm</Button>
        </Card>
      </div>

      <Card title={`Điểm GEO từng bài đã đăng (${g.articles.length} bài mới nhất)`} description="Kiểm lại bằng code mỗi lần mở trang, theo đúng luật hiện hành. Bấm một bài để xem từng mục đạt / chưa đạt và câu nào thiếu nguồn.">
        {g.articles.length === 0 ? <Empty>Chưa có bài SEO nào được duyệt.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs uppercase text-muted"><tr><th className="p-2">Bài</th><th className="p-2">Pillar</th><th className="p-2 text-right">GEO</th><th className="p-2 text-right">Nội dung riêng</th><th className="p-2 text-right">Thiếu nguồn</th><th className="p-2 text-right">FAQ</th><th className="p-2">Vấn đề</th></tr></thead>
              <tbody>{g.articles.map((a: any) => (
                <tr key={a.id} onClick={() => setOpen(a.id)} className="cursor-pointer border-b border-line/60 last:border-0 hover:bg-soft">
                  <td className="max-w-[320px] p-2"><div className="truncate font-medium text-ink">{a.title}</div><div className="truncate text-xs text-muted">{a.keyword} · {a.words} chữ · {timeAgo(a.updatedAt)}</div></td>
                  <td className="p-2">{a.pillar ? <Badge tone={PTYPE[a.pillar.type]?.tone ?? "gray"} title={a.pillar.host}>{a.pillar.label}</Badge> : <span className="text-muted">—</span>}</td>
                  <td className="p-2 text-right"><Badge tone={scoreTone(a.geoScore)}>{a.geoScore}</Badge></td>
                  <td className="p-2 text-right">{a.uniqueness == null ? "—" : <span className={a.uniqueness < 0.4 ? "text-red-600" : a.uniqueness < 0.6 ? "text-amber-600" : "text-ink"}>{Math.round(a.uniqueness * 100)}%</span>}</td>
                  <td className="p-2 text-right">{a.uncited ? <span className="text-amber-600">{a.uncited}/{a.claims}</span> : <span className="text-muted">0/{a.claims}</span>}</td>
                  <td className="p-2 text-right text-muted">{a.faq}</td>
                  <td className="p-2 text-xs">{a.blocking.length ? <span className="text-red-600">{a.blocking[0]}{a.blocking.length > 1 ? ` +${a.blocking.length - 1}` : ""}</span> : a.minor ? <span className="text-amber-600">{a.minor} lỗi nhẹ</span> : a.hints ? <span className="text-muted">{a.hints} gợi ý</span> : <span className="text-emerald-600">Đạt hết</span>}</td>
                </tr>))}</tbody>
            </table>
          </div>)}
        <p className="mt-3 text-xs text-muted">Bài đăng trước khi có GEO không bị sửa tự động; chỉ bài làm mới (theo thứ hạng) hoặc viết mới mới đi qua chuẩn này.</p>
      </Card>

      <Card title="Lượt chấm gần nhất (thật, từ luồng tự động)" description="Mỗi dòng là kết quả cuối của một bài: điểm, điểm GEO do AI chấm, lỗi luật còn lại và các câu AI gắn cờ khi kiểm chứng.">
        {g.evals.length === 0 ? <Empty>Chưa có lượt chấm nào. Lượt viết tự động chạy 07:30 mỗi sáng, hoặc bấm “Chạy lượt viết ngay” ở tab Tự động.</Empty> : (
          <ul className="divide-y divide-line/60">{g.evals.map((e: any) => (
            <li key={e.id} className="py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2"><Badge tone={scoreTone(e.score)}>{e.score}</Badge>{e.geo != null && <Badge tone={scoreTone(e.geo)}>GEO {Math.round(e.geo)}</Badge>}<Badge tone="gray">{OUT[e.outcome] ?? e.outcome}</Badge>
                <b className="min-w-0 flex-1 truncate text-ink">{e.keyword}</b><span className="text-xs text-muted">{e.rounds} vòng · {timeAgo(e.at)}</span></div>
              {e.failed.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1.5">{e.failed.slice(0, 6).map((c: any, i: number) => <Badge key={i} tone={SEV[c.severity]?.tone ?? "gray"} wrap title={c.detail}>{c.check}</Badge>)}</div>}
              {e.claims.length > 0 && <ul className="mt-1.5 space-y-1">{e.claims.slice(0, 4).map((c: any, i: number) => <li key={i} className="text-xs text-muted"><Badge tone={CLAIM[c.problem]?.tone ?? "gray"}>{CLAIM[c.problem]?.label ?? c.problem}</Badge> “{c.quote}” → {c.fix}</li>)}</ul>}
            </li>))}</ul>)}
      </Card>

      <Card title="Sổ lỗi" description="Lỗi bản nháp đầu hay mắc: từ 3 lần trở lên tự thành chỉ dẫn cho lần viết sau (đỡ một vòng AI viết lại). Quy tắc của Sếp: có chữ thay thế thì code tự sửa; để trống thì là cụm phải tránh (bài có cụm này không được đăng).">
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <h4 className="mb-2 text-sm font-semibold text-ink">Lỗi bản nháp hay mắc</h4>
            {g.ledger.counts.length === 0 ? <p className="text-sm text-muted">Chưa ghi lỗi nào — sổ tự đầy dần sau mỗi bài viết tự động.</p> : (
              <ul className="space-y-1.5">{g.ledger.counts.slice(0, 12).map((c: any) => (
                <li key={c.check} className="flex items-center gap-2 text-sm"><Badge tone={c.directive ? "violet" : "gray"}>{c.hits} lần</Badge><span className="min-w-0 flex-1 truncate text-ink" title={c.check}>{c.check}</span>{c.directive && <span className="text-xs text-violet-600">đang thành chỉ dẫn</span>}</li>))}</ul>)}
            {g.ledger.directives.length > 0 && <div className="mt-3 rounded-xl bg-soft p-3 text-xs text-muted"><b className="text-ink">Đang đính vào lời dặn viết:</b>{g.ledger.directives.map((d: string) => <p key={d} className="mt-1">{d}</p>)}</div>}
          </div>
          <div>
            <h4 className="mb-2 text-sm font-semibold text-ink">Quy tắc của Sếp ({g.ledger.rules.length})</h4>
            {g.ledger.rules.length > 0 && <ul className="mb-3 space-y-1.5">{g.ledger.rules.map((r: any, i: number) => (
              <li key={i} className="flex items-start gap-2 rounded-xl border border-line p-2 text-sm">
                <Badge tone={r.replace === null ? "red" : "green"}>{r.replace === null ? "Tránh" : "Tự sửa"}</Badge>
                <span className="min-w-0 flex-1 break-words text-ink">“{r.find}”{r.replace !== null && <> → “{r.replace}”</>}{r.message && <span className="block text-xs text-muted">{r.message}</span>}</span>
                <Button size="sm" variant="ghost" icon={Trash2} aria-label="Bỏ quy tắc" onClick={() => saveRules(g.ledger.rules.filter((_: any, j: number) => j !== i), "Đã bỏ quy tắc")} />
              </li>))}</ul>}
            <div className="space-y-2 rounded-xl border border-dashed border-line p-3">
              <input className={inputCls} placeholder="Cụm chữ (vd: cam kết 100%)" value={rule.find} onChange={(e) => setRule({ ...rule, find: e.target.value })} />
              <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" checked={rule.avoid} onChange={(e) => setRule({ ...rule, avoid: e.target.checked })} />Cụm phải tránh (không tự sửa được — bài có cụm này không đăng)</label>
              {!rule.avoid && <input className={inputCls} placeholder="Thay bằng (để trống = xoá cụm)" value={rule.replace} onChange={(e) => setRule({ ...rule, replace: e.target.value })} />}
              <input className={inputCls} placeholder="Lý do (để AI hiểu khi viết lại)" value={rule.message} onChange={(e) => setRule({ ...rule, message: e.target.value })} />
              <Button size="sm" variant="primary" icon={Plus} disabled={!rule.find.trim()} loading={busy === "rules"} onClick={() => saveRules([...g.ledger.rules, { find: rule.find.trim(), replace: rule.avoid ? null : rule.replace, message: rule.message.trim() }], "Đã thêm vào Sổ lỗi").then(() => setRule({ find: "", replace: "", message: "", avoid: false }))}>Thêm quy tắc</Button>
            </div>
          </div>
        </div>
      </Card>

      <ArticleModal id={open} onClose={() => setOpen(null)} />

      <Modal open={!!paste} onClose={() => setPaste(null)} size="xl" title="Kiểm thử một bài (0 token)"
        footer={<><Button onClick={() => setPaste(null)}>Đóng</Button><Button variant="primary" icon={FileSearch} loading={busy === "audit"} disabled={(paste?.bodyMarkdown.trim().length ?? 0) < 50}
          onClick={() => run("audit", async () => setPasteResult(await api.post("seo/geo/audit", paste)))}>Kiểm</Button></>}>
        {paste && <div className="space-y-3">
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Từ khoá chính"><input className={inputCls} value={paste.keyword} onChange={(e) => setPaste({ ...paste, keyword: e.target.value })} /></Field>
            <Field label="Tiêu đề"><input className={inputCls} value={paste.title} onChange={(e) => setPaste({ ...paste, title: e.target.value })} /></Field>
            <Field label="Meta description"><input className={inputCls} value={paste.metaDescription} onChange={(e) => setPaste({ ...paste, metaDescription: e.target.value })} /></Field>
          </div>
          <Field label="Thân bài" hint="Markdown: ## cho H2, ### cho H3/câu hỏi FAQ, - cho danh sách"><textarea className={cx(inputCls, "h-56 font-mono text-xs")} value={paste.bodyMarkdown} onChange={(e) => setPaste({ ...paste, bodyMarkdown: e.target.value })} /></Field>
          {pasteResult && <AuditDetail r={pasteResult} />}
        </div>}
      </Modal>
    </div>
  );
}

function ArticleModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data } = useApi<any>(id ? `seo/geo/articles/${id}` : null, []);
  const toast = useToast();
  const [src, setSrc] = useState<{ id: string; items: any[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const openSources = async () => { setLoading(true); try { const r = await api.post(`seo/geo/articles/${id}/sources`); setSrc({ id: id!, items: r.items }); } catch (e: any) { toast(e.message, "err"); } finally { setLoading(false); } };
  return (
    <Modal open={!!id} onClose={onClose} size="xl" title={data?.title ?? "Đang kiểm…"} description={data ? `Từ khoá: ${data.keyword || "—"} · Meta: ${data.meta || "—"}` : undefined} footer={<Button onClick={onClose}>Đóng</Button>}>
      {!data ? <Loading /> : (
        <div className="space-y-4">
          <AuditDetail r={data} />
          <div className="rounded-xl border border-line p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2"><b className="text-ink">Mở nguồn đối chiếu số liệu</b><span className="text-xs text-muted">Tải từng trang nguồn bài dẫn, kiểm con số / năm có thật trong trang không. Chạy bằng code, không tốn token.</span>
              <Button size="sm" className="ml-auto" icon={Link2} loading={loading} onClick={openSources}>Mở nguồn</Button></div>
            {src?.id === id && (src.items.length === 0 ? <p className="mt-2 text-xs text-muted">Bài không có câu số liệu nào kèm liên kết nguồn để mở.</p> : (
              <ul className="mt-2 space-y-1.5">{src.items.map((x: any, i: number) => (
                <li key={i} className="text-xs"><Badge tone={SRC[x.status]?.tone ?? "gray"}>{SRC[x.status]?.label ?? x.status}</Badge> <span className="text-ink">{x.sentence}</span>
                  {x.missing?.length ? <span className="text-red-600"> — thiếu {x.missing.join(", ")}</span> : null}{x.detail ? <span className="text-muted"> ({x.detail})</span> : null}
                  <a href={x.url} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-0.5 text-blue-600 hover:underline">nguồn<ExternalLink className="h-3 w-3" /></a></li>))}</ul>))}
          </div>
          {data.lastEval && <div className="rounded-xl border border-line p-3 text-sm">
            <b className="text-ink">Lần chấm AI gần nhất:</b> {data.lastEval.score} điểm · {data.lastEval.rounds} vòng · {OUT[data.lastEval.outcome] ?? data.lastEval.outcome} · {timeAgo(data.lastEval.at)}
            {data.lastEval.claims.length > 0 ? <ul className="mt-2 space-y-1">{data.lastEval.claims.map((c: any, i: number) => <li key={i} className="text-xs text-muted"><Badge tone={CLAIM[c.problem]?.tone ?? "gray"}>{CLAIM[c.problem]?.label ?? c.problem}</Badge> “{c.quote}” → {c.fix}</li>)}</ul> : <p className="mt-1 text-xs text-muted">AI không gắn cờ câu nào (hoặc bài chấm trước khi có kiểm chứng).</p>}
          </div>}
        </div>)}
    </Modal>
  );
}

function AuditDetail({ r }: { r: any }) {
  const groups: [string, (c: any) => boolean][] = [["Chưa đạt", (c) => !c.passed], ["Đạt", (c) => c.passed]];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone={scoreTone(r.geoScore)}>Điểm GEO {r.geoScore}</Badge>
        <Badge tone={r.cap >= 95 ? "green" : r.cap >= 90 ? "amber" : "red"}>Trần điểm luật {r.cap}{r.cap < 90 ? " · không được đăng" : ""}</Badge>
        {r.uniqueness != null && <Badge tone={r.uniqueness < 0.4 ? "red" : r.uniqueness < 0.6 ? "amber" : "green"}>Nội dung riêng {Math.round(r.uniqueness * 100)}%</Badge>}
        <Badge tone="gray">{r.words} chữ</Badge><Badge tone="gray">FAQ {r.faq.length} câu</Badge>
        {r.pillar && <Badge tone={PTYPE[r.pillar.type]?.tone ?? "gray"}>{r.pillar.host} · {r.pillar.label} · {PTYPE[r.pillar.type]?.label}</Badge>}
      </div>
      {r.brief && (r.brief.questions?.length || r.brief.asset) ? <div className="rounded-xl bg-soft p-3 text-xs"><b className="text-ink">Brief người viết tự lập:</b>
        {r.brief.questions?.length ? <ul className="mt-1 list-disc pl-5 text-muted">{r.brief.questions.map((q: string) => <li key={q}>{q}</li>)}</ul> : null}
        {r.brief.asset && <p className="mt-1 text-muted">Tài sản riêng: <span className="text-ink">{r.brief.asset}</span></p>}</div> : null}
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map(([label, f]) => {
          const list = r.checks.filter(f);
          return (
            <div key={label}>
              <h4 className="mb-2 text-sm font-semibold text-ink">{label} ({list.length})</h4>
              <ul className="space-y-1">{list.map((c: any, i: number) => (
                <li key={i} className="flex items-start gap-2 text-sm">{c.passed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className={cx("mt-0.5 h-4 w-4 shrink-0", c.severity === "hint" ? "text-blue-500" : c.severity === "minor" ? "text-amber-500" : "text-red-600")} />}
                  <span className="min-w-0 flex-1"><span className="text-ink">{c.check}</span>{!c.passed && <Badge tone={SEV[c.severity]?.tone ?? "gray"} className="ml-1.5">{SEV[c.severity]?.label}</Badge>}{c.detail && <span className="block text-xs text-muted">{c.detail}</span>}</span></li>))}</ul>
            </div>);
        })}
      </div>
      {r.claims.length > 0 && <div>
        <h4 className="mb-2 text-sm font-semibold text-ink">Câu khẳng định trong bài ({r.claims.filter((c: any) => !c.cited).length} thiếu nguồn / {r.claims.length})</h4>
        <ul className="space-y-1">{r.claims.map((c: any, i: number) => <li key={i} className="flex items-start gap-2 text-xs">{c.cited ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <XCircle className="h-3.5 w-3.5 shrink-0 text-amber-500" />}<span className={c.cited ? "text-muted" : "text-ink"}>{c.sentence}</span></li>)}</ul>
      </div>}
      {r.faq.length > 0 && <div>
        <h4 className="mb-2 text-sm font-semibold text-ink">FAQ sẽ được gắn schema FAQPage</h4>
        <ul className="space-y-1">{r.faq.map((f: any, i: number) => <li key={i} className="text-xs"><b className="text-ink">{f.q}</b> <span className="text-muted">{f.a.slice(0, 140)}{f.a.length > 140 ? "…" : ""}</span></li>)}</ul>
      </div>}
    </div>
  );
}
