import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useApi } from "../lib/api";
import { num, pct } from "../lib/format";
import { Loading, cx, inputCls } from "./ui";

type Row = { key: string; sessions: number; totalUsers: number; newUsers: number; screenPageViews: number; engagementRate: number; averageSessionDuration: number; keyEvents: number };
type Data = { propertyId: string | null; propertyName: string | null; days: number; startDate: string; endDate: string; totals: Row; byDate: Row[]; channels: Row[]; sources: Row[]; pages: Row[] };

const CHANNEL_VI: Record<string, string> = {
  "Organic Search": "Tìm kiếm tự nhiên", "Organic Social": "Mạng xã hội (tự nhiên)", Direct: "Truy cập trực tiếp", Referral: "Trang giới thiệu",
  "Paid Social": "Mạng xã hội (quảng cáo)", "Paid Search": "Tìm kiếm (quảng cáo)", Email: "Email", "Organic Video": "Video (tự nhiên)", Unassigned: "Chưa phân loại", Display: "Hiển thị",
};
const dur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} phút ${Math.round(s % 60)} giây` : `${Math.round(s)} giây`);

/** Chỉ số Google Analytics 4 của một kết nối: tổng, biểu đồ theo ngày, kênh / nguồn / trang top. */
export function Ga4Panel({ connectionId, defaultOpen }: { connectionId: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const [days, setDays] = useState(28);
  const [tab, setTab] = useState<"channel" | "source" | "page">("channel");
  const { data, error } = useApi<Data>(open ? `connections/${connectionId}/ga4?days=${days}` : null);
  if (!open) return <button onClick={() => setOpen(true)} className="mt-3 text-sm font-medium text-blue-600 underline">Xem số liệu Google Analytics</button>;
  const t = data?.totals;
  const rows = tab === "channel" ? data?.channels : tab === "source" ? data?.sources : data?.pages;
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-soft/60 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <select className={cx(inputCls, "h-8 w-auto py-0 text-xs")} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {[7, 28, 90, 180, 365].map((d) => <option key={d} value={d}>{d} ngày qua</option>)}
        </select>
        {data && <span className="text-xs text-muted">{data.startDate} → {data.endDate}</span>}
      </div>
      {error ? <p className="rounded-lg bg-rose-500/10 px-2 py-1 text-xs text-rose-600">{error}</p> : !data || !t ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[["Phiên", num(t.sessions), "text-blue-600"], ["Người dùng", num(t.totalUsers), "text-violet-600"], ["Lượt xem trang", num(t.screenPageViews), "text-emerald-600"], ["Sự kiện chính", num(t.keyEvents), "text-orange-600"],
              ["Người dùng mới", num(t.newUsers), "text-ink"], ["Tỉ lệ tương tác", pct(t.engagementRate, 1), "text-ink"], ["Thời gian / phiên", dur(t.averageSessionDuration), "text-ink"]].map(([l, v, c]) => (
              <div key={l} className="rounded-lg bg-card p-2"><p className="text-xs text-muted">{l}</p><p className={cx("text-lg font-bold", c)}>{v}</p></div>
            ))}
          </div>
          {data.byDate.length > 1 && (
            <div className="h-40 rounded-lg bg-card p-1">
              <ResponsiveContainer>
                <LineChart data={data.byDate}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" strokeOpacity={0.1} />
                  <XAxis dataKey="key" tick={{ fontSize: 10 }} tickFormatter={(d) => String(d).slice(5)} />
                  <YAxis tick={{ fontSize: 10 }} width={40} />
                  <Tooltip />
                  <Line type="monotone" dataKey="sessions" name="Phiên" stroke="#2563eb" dot={false} strokeWidth={2} />
                  <Line type="monotone" dataKey="totalUsers" name="Người dùng" stroke="#7c3aed" dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="flex gap-1">
            {([["channel", "Kênh"], ["source", "Nguồn / phương tiện"], ["page", "Trang xem nhiều"]] as const).map(([k, l]) => (
              <button key={k} onClick={() => setTab(k)} className={cx("rounded-lg px-2.5 py-1 text-xs font-medium", tab === k ? "bg-card text-ink shadow-sm" : "text-muted")}>{l}</button>
            ))}
          </div>
          {!rows?.length ? <p className="text-xs text-muted">Chưa có dữ liệu trong khoảng này.</p> : (
            <table className="w-full text-xs">
              <thead><tr className="text-left text-muted"><th className="py-1 font-medium">{tab === "channel" ? "Kênh" : tab === "source" ? "Nguồn / phương tiện" : "Trang"}</th><th className="text-right font-medium">{tab === "page" ? "Lượt xem" : "Phiên"}</th><th className="text-right font-medium">Người dùng</th><th className="text-right font-medium">Tương tác</th><th className="text-right font-medium">Sự kiện chính</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-line">
                    <td className="max-w-0 truncate py-1 pr-2 text-ink" title={r.key}>{tab === "channel" ? CHANNEL_VI[r.key] ?? r.key : r.key || "/"}</td>
                    <td className="text-right">{num(tab === "page" ? r.screenPageViews : r.sessions)}</td><td className="text-right">{num(r.totalUsers)}</td><td className="text-right">{pct(r.engagementRate, 0)}</td><td className="text-right">{num(r.keyEvents)}</td>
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
