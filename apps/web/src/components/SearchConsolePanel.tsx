import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApi } from "../lib/api";
import { num, pct } from "../lib/format";
import { Loading, cx, inputCls } from "./ui";

type Row = { key: string; clicks: number; impressions: number; ctr: number; position: number };
type Data = { site: string; sites: string[]; days: number; startDate: string; endDate: string; totals: Row; byDate: Row[]; topQueries: Row[]; topPages: Row[] };

/** Chỉ số Google Search Console của một kết nối: tổng, biểu đồ theo ngày, từ khoá + trang top. */
export function SearchConsolePanel({ connectionId, defaultOpen }: { connectionId: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const [days, setDays] = useState(28);
  const [site, setSite] = useState("");
  const [tab, setTab] = useState<"query" | "page">("query");
  const { data, error } = useApi<Data>(open ? `connections/${connectionId}/search-console?days=${days}${site ? `&site=${encodeURIComponent(site)}` : ""}` : null);
  if (!open) return <button onClick={() => setOpen(true)} className="mt-3 text-sm font-medium text-blue-600 underline">Xem chỉ số Search Console</button>;
  const t = data?.totals;
  const rows = tab === "query" ? data?.topQueries : data?.topPages;
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-soft/60 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {data && data.sites.length > 1 && (
          <select className={cx(inputCls, "h-8 w-auto py-0 text-xs")} value={site || data.site} onChange={(e) => setSite(e.target.value)}>
            {data.sites.map((s) => <option key={s} value={s}>{s.replace(/^sc-domain:/, "")}</option>)}
          </select>
        )}
        <select className={cx(inputCls, "h-8 w-auto py-0 text-xs")} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 28, 90, 180, 365].map((d) => <option key={d} value={d}>{d} ngày qua</option>)}
        </select>
        {data && <span className="text-xs text-muted">{data.startDate} → {data.endDate}</span>}
      </div>
      {error ? <p className="rounded-lg bg-rose-500/10 px-2 py-1 text-xs text-rose-600">{error}</p> : !data || !t ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[["Lượt click", num(t.clicks), "text-blue-600"], ["Lượt hiển thị", num(t.impressions), "text-violet-600"], ["CTR", pct(t.ctr, 1), "text-emerald-600"], ["Vị trí TB", t.position ? t.position.toFixed(1) : "—", "text-orange-600"]].map(([l, v, c]) => (
              <div key={l} className="rounded-lg bg-card p-2"><p className="text-xs text-muted">{l}</p><p className={cx("text-lg font-bold", c)}>{v}</p></div>
            ))}
          </div>
          {data.byDate.length > 1 && (
            <div className="h-40 rounded-lg bg-card p-1">
              <ResponsiveContainer>
                <LineChart data={data.byDate}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.1} />
                  <XAxis dataKey="key" tick={{ fontSize: 10 }} tickFormatter={(d) => String(d).slice(5)} />
                  <YAxis yAxisId="c" tick={{ fontSize: 10 }} width={36} />
                  <YAxis yAxisId="i" orientation="right" tick={{ fontSize: 10 }} width={44} />
                  <Tooltip />
                  <Line yAxisId="c" type="monotone" dataKey="clicks" name="Click" stroke="#2563eb" dot={false} strokeWidth={2} />
                  <Line yAxisId="i" type="monotone" dataKey="impressions" name="Hiển thị" stroke="#7c3aed" dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="flex gap-1">
            {([["query", "Từ khoá top"], ["page", "Trang top"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} className={cx("rounded-lg px-2.5 py-1 text-xs font-medium", tab === k ? "bg-card text-ink shadow-sm" : "text-muted")}>{l}</button>
            ))}
          </div>
          {!rows?.length ? <p className="text-xs text-muted">Chưa có dữ liệu trong khoảng này.</p> : (
            <table className="w-full text-xs">
              <thead><tr className="text-left text-muted"><th className="py-1 font-medium">{tab === "query" ? "Từ khoá" : "Trang"}</th><th className="text-right font-medium">Click</th><th className="text-right font-medium">Hiển thị</th><th className="text-right font-medium">CTR</th><th className="text-right font-medium">Vị trí</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-line">
                    <td className="max-w-0 truncate py-1 pr-2 text-ink" title={r.key}>{tab === "page" ? r.key.replace(/^https?:\/\/[^/]+/, "") || "/" : r.key}</td>
                    <td className="text-right">{num(r.clicks)}</td><td className="text-right">{num(r.impressions)}</td><td className="text-right">{pct(r.ctr, 1)}</td><td className="text-right">{r.position.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
