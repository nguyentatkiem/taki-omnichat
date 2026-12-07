import { fmt, money, type ReportData, type Tone } from "./daily-report.ts";

/**
 * Báo cáo vận hành dạng HTML (file đính kèm Telegram): 1 file tự chứa — CSS nội tuyến, biểu đồ SVG thuần, không JS,
 * không tải gì từ mạng → mở được ngay trong Telegram (iPhone xem trước) hoặc trình duyệt (Android), có chế độ tối.
 */
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2).replace(".", ",")} tỷ` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace(".", ",")} tr` : n >= 1e4 ? `${(n / 1e3).toFixed(1).replace(".", ",")}k` : fmt(n));
/** Tiền: từ 1 triệu ghi "4,2 triệu" (dễ đọc trên điện thoại), dưới 1 triệu ghi đủ "54.401đ". */
const shortMoney = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2).replace(".", ",")} tỷ` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace(".", ",")} triệu` : money(n));

/** Nhãn kỳ trước của báo cáo đang dựng ("hôm kia" / "tuần trước"); đặt ở đầu renderReportHtml. */
let PREV = "hôm kia";
/** Chip thay đổi so với kỳ trước. invert: tăng là xấu (chi phí). neutral: không tô màu (chi tiêu). */
function delta(cur: number | undefined, prev: number | undefined, mode: "normal" | "invert" | "neutral" = "normal") {
  if (cur === undefined || prev === undefined || prev === 0) return `<span class="chip muted">chưa có số liệu ${PREV}</span>`;
  const p = Math.round(((cur - prev) / prev) * 100);
  const up = p > 0, flat = p === 0;
  const tone = flat || mode === "neutral" ? "muted" : (up !== (mode === "invert")) ? "good" : "bad";
  return `<span class="chip ${tone}">${flat ? "=" : up ? "▲" : "▼"} ${Math.abs(p)}%</span>`;
}

/** Cột theo ngày (có thể chồng 2 lớp). Giá trị trên đầu cột, nhãn ngày dưới chân. */
function bars(days: string[], series: { values: number[]; cls: string; label: string }[], fmtTop: (n: number) => string = fmt) {
  // viewBox hẹp (~bề rộng điện thoại) → chữ trên biểu đồ không bị thu nhỏ quá mức.
  const W = 360, H = 180, top = 26, bottom = 26, n = days.length, gap = 8;
  const bw = (W - gap * (n + 1)) / n;
  const tot = days.map((_, i) => series.reduce((s, x) => s + (x.values[i] ?? 0), 0));
  const max = Math.max(1, ...tot);
  const ch = H - top - bottom;
  let out = `<line x1="0" y1="${H - bottom}" x2="${W}" y2="${H - bottom}" class="axis"/>`;
  days.forEach((d, i) => {
    const x = gap + i * (bw + gap);
    let y = H - bottom;
    for (const s of series) {
      const h = ((s.values[i] ?? 0) / max) * ch;
      if (h > 0) { y -= h; out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="5" class="${s.cls}"/>`; }
    }
    const last = i === n - 1;
    out += `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 7).toFixed(1)}" class="val${last ? " strong" : ""}">${tot[i] ? esc(fmtTop(tot[i])) : ""}</text>`;
    out += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" class="lbl${last ? " strong" : ""}">${esc(d)}</text>`;
  });
  const legend = series.length > 1 ? `<div class="legend">${series.map((s) => `<span><i class="${s.cls}"></i>${esc(s.label)}</span>`).join("")}</div>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Biểu đồ 7 ngày">${out}</svg>${legend}`;
}

/** Đường xu hướng nhỏ (reach 7 ngày), điểm cuối = hôm qua được nhấn. */
function spark(values: (number | null)[]) {
  const pts = values.map((v, i) => ({ v, i })).filter((p) => p.v !== null) as { v: number; i: number }[];
  if (pts.length < 2) return `<div class="spark-empty">Chưa đủ số liệu 7 ngày</div>`;
  const W = 300, H = 64, pad = 6, n = values.length;
  const max = Math.max(...pts.map((p) => p.v)), min = Math.min(...pts.map((p) => p.v));
  const X = (i: number) => pad + (i / (n - 1)) * (W - pad * 2);
  const Y = (v: number) => H - pad - ((v - min) / Math.max(1, max - min)) * (H - pad * 2);
  const line = pts.map((p, k) => `${k ? "L" : "M"}${X(p.i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ");
  const area = `${line} L${X(pts.at(-1)!.i).toFixed(1)},${H} L${X(pts[0].i).toFixed(1)},${H} Z`;
  const e = pts.at(-1)!;
  return `<svg viewBox="0 0 ${W} ${H}" class="spark" preserveAspectRatio="none" aria-hidden="true"><path d="${area}" class="spark-area"/><path d="${line}" class="spark-line"/><circle cx="${X(e.i).toFixed(1)}" cy="${Y(e.v).toFixed(1)}" r="4" class="spark-dot"/></svg>`;
}

const TONE: Record<Tone, { label: string; icon: string; order: number }> = {
  bad: { label: "Cần xử lý", icon: "!", order: 0 },
  warn: { label: "Cần chú ý", icon: "◐", order: 1 },
  good: { label: "Tốt", icon: "✓", order: 2 },
  info: { label: "Thông tin", icon: "i", order: 3 },
};

export function renderReportHtml(d: ReportData): string {
  PREV = d.prevWord;
  const week = d.period === "week";
  const p = d.production, a = d.ads.cur, ap = d.ads.prev, r = d.results;
  const kpiPct = p.kpiSum ? Math.round((p.kpiDone / p.kpiSum) * 100) : null;
  const measured = d.channels.filter((c) => c.o.reach !== undefined);
  const reachSum = measured.reduce((s, c) => s + (c.o.reach ?? 0), 0);
  type K = "views" | "engagement" | "likes";
  const sumOf = (k: K) => measured.reduce((s, c) => s + (c.o[k] ?? 0), 0);
  const prevSumOf = (k: K) => (measured.every((c) => c.prev[k] !== undefined) ? measured.reduce((s, c) => s + (c.prev[k] ?? 0), 0) : undefined);
  const reachPrev = measured.every((c) => c.prev.reach !== undefined) ? measured.reduce((s, c) => s + (c.prev.reach ?? 0), 0) : undefined;
  const cpr = a.results ? a.spend / a.results : undefined, cprPrev = ap.results ? ap.spend / ap.results : undefined;
  const gen = new Date(Date.parse(d.generatedAt) + 7 * 3600_000).toISOString();
  const genLabel = `${gen.slice(11, 16)} ${gen.slice(8, 10)}/${gen.slice(5, 7)}`;
  const notes = [...d.notes].sort((x, y) => TONE[x.tone].order - TONE[y.tone].order);
  const headline = notes.find((n) => n.tone === "bad") ?? notes.find((n) => n.tone === "warn") ?? notes[0];

  const tile = (label: string, value: string, sub: string, tone = "") => `<div class="tile ${tone}"><div class="t-label">${label}</div><div class="t-value">${value}</div><div class="t-sub">${sub}</div></div>`;

  // ---- 1. Sản lượng
  const prodRows = p.rows.map((row) => {
    const ok = row.kpi ? row.done >= row.kpi : null;
    const w = row.kpi ? Math.min(100, Math.round((row.done / row.kpi) * 100)) : 100;
    const status = ok === null ? `<span class="pill muted">Không đặt KPI</span>` : ok ? `<span class="pill good">✓ Đạt</span>` : `<span class="pill bad">Thiếu ${row.kpi! - row.done}</span>`;
    const titles = row.titles.length ? `<details><summary>${row.titles.length} ${row.kind === "seo" ? "bài" : "video"} đã đăng</summary><ol>${row.titles.map((t) => `<li>${esc(t)}</li>`).join("")}</ol></details>` : "";
    return `<div class="prod">
      <div class="prod-head"><div><div class="name">${esc(row.name)}</div><div class="kind">${row.kind === "seo" ? "Bài SEO website" : "Video Facebook"} · ${esc(d.prevWord)} ${row.prev}</div></div>
        <div class="prod-num"><b>${row.done}</b>${row.kpi ? `<span>/${row.kpi}</span>` : ""}</div></div>
      <div class="bar"><span class="${ok === false ? "bad" : "good"}" style="width:${w}%"></span></div>
      <div class="prod-foot">${status}</div>${titles}
    </div>`;
  }).join("");

  // ---- 2. Kênh
  const maxReach = Math.max(1, ...measured.map((c) => c.o.reach ?? 0));
  const compare = measured.length >= 2 ? `<div class="card"><h3>So sánh reach các Trang (${esc(d.curWord)})</h3>${[...measured].sort((x, y) => (y.o.reach ?? 0) - (x.o.reach ?? 0)).map((c) =>
    `<div class="hbar"><div class="hbar-top"><span>${esc(c.name)}</span><b>${fmt(c.o.reach!)}</b></div><div class="bar"><span class="brand" style="width:${Math.max(2, Math.round(((c.o.reach ?? 0) / maxReach) * 100))}%"></span></div></div>`).join("")}</div>` : "";
  const metric = (label: string, v: number | undefined, prev?: number) => v === undefined ? "" : `<div class="m"><div class="m-label">${label}</div><div class="m-value">${fmt(v)}</div>${prev !== undefined ? delta(v, prev) : ""}</div>`;
  const pages = d.channels.map((c) => {
    if (!c.measured) return `<div class="card page"><div class="page-head"><div class="name">${esc(c.name)}</div><span class="pill warn">Chưa đo được</span></div><p class="hint">Trang chưa cấp quyền API đọc chỉ số → kết nối lại Facebook và chọn Trang này.</p></div>`;
    const o = c.o;
    return `<div class="card page">
      <div class="page-head"><div><div class="name">${esc(c.name)}</div>${o.followers !== undefined ? `<div class="kind">${fmt(o.followers)} người theo dõi${o.newFollows ? ` · <b class="good-t">+${fmt(o.newFollows)}</b> ${esc(d.curWord)}` : ""}</div>` : ""}</div>
        <div class="page-reach"><div class="m-label">Reach</div><div class="big">${o.reach !== undefined ? fmt(o.reach) : "—"}</div>${delta(o.reach, c.prev.reach)}</div></div>
      ${spark(c.reachSeries)}<div class="spark-cap"><span>${esc(d.days[0])}</span><span>Reach 7 ngày</span><span>${esc(d.days.at(-1))}</span></div>
      <div class="metrics">${metric("Lượt xem", o.views, c.prev.views)}${metric("View video", o.videoViews, c.prev.videoViews)}${metric("Tương tác", o.engagement, c.prev.engagement)}${metric("Like", o.likes, c.prev.likes)}${metric("Bình luận", o.comments)}${metric("Share", o.shares)}</div>
    </div>`;
  }).join("");

  // ---- 4. Quảng cáo
  const adsBlock = !a.count ? `<div class="card"><p class="hint">${d.ads.accounts.length ? `Tài khoản <b>${esc(d.ads.accounts.join(", "))}</b>: không có quảng cáo chi tiêu trong ${esc(d.curWord)}.` : "Không có quảng cáo chạy trên tài khoản đang bật."}</p></div>` : `
    <p class="hint" style="margin:0 0 10px">Gộp toàn bộ <b>${d.ads.campaigns} chiến dịch</b> (${a.count} quảng cáo có chi tiêu) · ${esc(d.ads.accounts.join(", "))}</p>
    <div class="tiles six">
      ${tile("Chi tiêu", shortMoney(a.spend), delta(a.spend, ap.spend, "neutral"))}
      ${tile("Kết quả", fmt(a.results), delta(a.results, ap.results))}
      ${tile("Chi phí / kết quả", cpr ? shortMoney(cpr) : "—", delta(cpr, cprPrev, "invert"))}
      ${tile("CTR", `${a.impressions ? ((a.clicks / a.impressions) * 100).toFixed(2).replace(".", ",") : "0"}%`, `${fmt(a.clicks)} click`)}
      ${tile("CPC", a.clicks ? shortMoney(a.spend / a.clicks) : "—", delta(a.clicks ? a.spend / a.clicks : undefined, ap.clicks ? ap.spend / ap.clicks : undefined, "invert"))}
      ${tile("Hiển thị", short(a.impressions), `reach ~${short(a.reach)}`)}
    </div>
    <div class="card"><h3>Chi tiêu 7 ngày</h3>${bars(d.days, [{ values: d.ads.trend.spend, cls: "brand", label: "Chi tiêu" }], (n) => short(n))}
      <div class="mini-row">${d.days.map((day, i) => `<div><span>${esc(day)}</span><b>${fmt(d.ads.trend.results[i])}</b><em>kết quả</em></div>`).join("")}</div></div>`;

  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Báo cáo ${week ? "tuần" : "vận hành"} ${esc(d.dayLabel)}${d.bizName ? ` · ${esc(d.bizName)}` : ""}</title>
<style>
:root{--bg:#f4f6fb;--card:#fff;--ink:#0f172a;--ink2:#334155;--muted:#64748b;--line:#e6e9f0;--brand:#4f46e5;--brand2:#7c3aed;--teal:#0d9488;
--good:#047857;--good-bg:#ecfdf5;--bad:#b91c1c;--bad-bg:#fef2f2;--warn:#b45309;--warn-bg:#fffbeb;--info:#1d4ed8;--info-bg:#eff6ff;--soft:#f1f3f9;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0b1020;--card:#131a2e;--ink:#e8ecf6;--ink2:#c3cadb;--muted:#8b95ad;--line:#232c45;--brand:#818cf8;--brand2:#a78bfa;--teal:#2dd4bf;
--good:#34d399;--good-bg:rgba(52,211,153,.12);--bad:#f87171;--bad-bg:rgba(248,113,113,.12);--warn:#fbbf24;--warn-bg:rgba(251,191,36,.12);--info:#60a5fa;--info-bg:rgba(96,165,250,.12);--soft:#1a2238;color-scheme:dark}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-variant-numeric:tabular-nums}
.wrap{max-width:900px;margin:0 auto;padding:16px 16px 40px}
.hero{background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff;border-radius:22px;padding:22px 22px 20px;box-shadow:0 10px 30px -12px rgba(79,70,229,.55)}
.eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;opacity:.85;font-weight:600}
.hero h1{margin:6px 0 2px;font-size:28px;line-height:1.2;letter-spacing:-.01em}
.hero p{margin:0;opacity:.88;font-size:13px}
.verdict{margin-top:14px;background:rgba(255,255,255,.14);border-radius:14px;padding:10px 12px;font-size:14px;display:flex;gap:8px;align-items:flex-start}
.verdict b{white-space:nowrap}
h2{display:flex;align-items:center;gap:10px;margin:30px 0 12px;font-size:18px;letter-spacing:-.01em}
h2 .no{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:9px;background:var(--brand);color:#fff;font-size:13px;font-weight:700}
h3{margin:0 0 12px;font-size:14px;color:var(--ink2)}
.tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px}
.tiles.six{margin-top:0;margin-bottom:12px}
.chart{max-height:260px}
@media (min-width:720px){.tiles{grid-template-columns:repeat(4,minmax(0,1fr))}.tiles.six{grid-template-columns:repeat(3,minmax(0,1fr))}}
.tile{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px 14px}
.hero .tile{background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.18);color:#fff}
.hero .tile .t-label,.hero .tile .t-sub{color:rgba(255,255,255,.82)}
.t-label{font-size:12px;color:var(--muted);font-weight:600}
.t-value{font-size:24px;font-weight:750;letter-spacing:-.02em;margin:2px 0 4px;line-height:1.15}
.t-sub{font-size:12px;color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px;margin-bottom:12px}
.chip{display:inline-block;font-size:12px;font-weight:650;padding:1px 8px;border-radius:999px;background:var(--soft);color:var(--muted)}
.chip.good{background:var(--good-bg);color:var(--good)}.chip.bad{background:var(--bad-bg);color:var(--bad)}
.hero .chip{background:rgba(255,255,255,.2);color:#fff}.hero .chip.good{background:#10b981;color:#fff}.hero .chip.bad{background:#ef4444;color:#fff}
.pill{display:inline-block;font-size:12px;font-weight:650;padding:3px 10px;border-radius:999px;background:var(--soft);color:var(--muted)}
.pill.good{background:var(--good-bg);color:var(--good)}.pill.bad{background:var(--bad-bg);color:var(--bad)}.pill.warn{background:var(--warn-bg);color:var(--warn)}
.grid2{display:grid;gap:12px}@media (min-width:720px){.grid2{grid-template-columns:1fr 1fr}}
.prod{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px}
.prod-head{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}
.name{font-weight:700;font-size:15px;word-break:break-word}.kind{font-size:12px;color:var(--muted)}
.prod-num b{font-size:26px;letter-spacing:-.02em}.prod-num span{color:var(--muted);font-size:16px;font-weight:600}
.bar{height:8px;border-radius:99px;background:var(--soft);overflow:hidden;margin:10px 0 8px}
.bar span{display:block;height:100%;border-radius:99px}
.bar .good{background:var(--good)}.bar .bad{background:var(--bad)}.bar .brand{background:linear-gradient(90deg,var(--brand),var(--brand2))}
details{margin-top:8px;font-size:13px;color:var(--ink2)}summary{cursor:pointer;color:var(--brand);font-weight:600}
details ol{margin:6px 0 0;padding-left:20px}details li{margin:2px 0}
.chart{width:100%;height:auto;display:block}
.chart .axis{stroke:var(--line)}.chart .brand{fill:var(--brand)}.chart .teal{fill:var(--teal)}
.chart .val{font-size:11px;fill:var(--ink2);text-anchor:middle;font-weight:600}.chart .lbl{font-size:10.5px;fill:var(--muted);text-anchor:middle}
.chart .strong{fill:var(--ink);font-weight:800}
.legend{display:flex;gap:16px;font-size:12px;color:var(--muted);margin-top:6px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.legend i.brand{background:var(--brand)}.legend i.teal{background:var(--teal)}
.hbar{margin-bottom:10px}.hbar-top{display:flex;justify-content:space-between;font-size:14px}.hbar .bar{margin:6px 0 0}
.page-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.page-reach{text-align:right}.big{font-size:28px;font-weight:800;letter-spacing:-.02em;line-height:1.1}
.spark{width:100%;height:64px;display:block;margin-top:12px}
.spark-area{fill:var(--brand);opacity:.12}.spark-line{fill:none;stroke:var(--brand);stroke-width:2.5;vector-effect:non-scaling-stroke}.spark-dot{fill:var(--brand)}
.spark-cap{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:2px}
.spark-empty{font-size:12px;color:var(--muted);margin-top:10px}
.metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:12px}
.m{background:var(--soft);border-radius:12px;padding:8px 10px}.m-label{font-size:11px;color:var(--muted);font-weight:600}.m-value{font-size:17px;font-weight:750}
.hint{margin:8px 0 0;color:var(--muted);font-size:13px}
.good-t{color:var(--good)}.muted-t{color:var(--muted);font-weight:500}
.mini-row{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px;margin-top:10px;text-align:center}
.mini-row div{background:var(--soft);border-radius:10px;padding:6px 2px}.mini-row span{display:block;font-size:10px;color:var(--muted)}
.mini-row b{display:block;font-size:14px}.mini-row em{display:block;font-size:9px;color:var(--muted);font-style:normal}
.ad{border-top:1px solid var(--line);padding:12px 0}.ad:first-of-type{border-top:0;padding-top:0}
.ad-name{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;margin-bottom:8px}.ad-name span:not(.pill){font-size:12px;color:var(--muted)}
.ad-cells{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.ad-cells div{background:var(--soft);border-radius:10px;padding:6px 8px}.ad-cells span{display:block;font-size:11px;color:var(--muted)}.ad-cells b{font-size:14px}
.ad.best .ad-cells div{background:var(--good-bg)}.ad.waste .ad-cells div{background:var(--bad-bg)}
.note{display:flex;gap:12px;align-items:flex-start;background:var(--card);border:1px solid var(--line);border-left:4px solid var(--muted);border-radius:14px;padding:12px 14px;margin-bottom:8px}
.note .ic{flex:none;display:grid;place-items:center;width:26px;height:26px;border-radius:50%;font-weight:800;font-size:13px}
.note .lab{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
.note p{margin:2px 0 0;font-size:14px;color:var(--ink2)}
.note.bad{border-left-color:var(--bad)}.note.bad .ic{background:var(--bad-bg);color:var(--bad)}.note.bad .lab{color:var(--bad)}
.note.warn{border-left-color:var(--warn)}.note.warn .ic{background:var(--warn-bg);color:var(--warn)}.note.warn .lab{color:var(--warn)}
.note.good{border-left-color:var(--good)}.note.good .ic{background:var(--good-bg);color:var(--good)}.note.good .lab{color:var(--good)}
.note.info{border-left-color:var(--info)}.note.info .ic{background:var(--info-bg);color:var(--info)}.note.info .lab{color:var(--info)}
footer{margin-top:28px;text-align:center;font-size:12px;color:var(--muted)}
@media (max-width:420px){.hero h1{font-size:24px}.t-value{font-size:21px}.big{font-size:24px}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.ad-cells{grid-template-columns:repeat(2,minmax(0,1fr))}.mini-row b{font-size:12px}}
</style></head>
<body><div class="wrap">

<header class="hero">
  <div class="eyebrow">${esc(d.bizName || "Báo cáo")} · Báo cáo ${week ? "tuần" : "vận hành ngày"}</div>
  <h1>${week ? "Tuần" : "Ngày"} ${esc(d.dayLabel)}</h1>
  <p>${week ? "Số liệu 7 ngày thứ 2 → chủ nhật (giờ Việt Nam), so với tuần trước" : "Số liệu cả ngày hôm qua (giờ Việt Nam)"} · tạo lúc ${esc(genLabel)}</p>
  <div class="tiles">
    ${tile("Sản lượng", `${p.totalVideo + p.totalSeo}${p.kpiSum ? `<span style="font-size:15px;opacity:.8">/${p.kpiSum}</span>` : ""}`, kpiPct !== null ? `${kpiPct}% KPI · ${p.totalVideo} video, ${p.totalSeo} SEO` : `${p.totalVideo} video, ${p.totalSeo} SEO`)}
    ${tile("Reach tự nhiên", measured.length ? short(reachSum) : "—", measured.length ? `${delta(reachSum, reachPrev)} ${measured.length} Trang` : "chưa đo được")}
    ${d.ads.included ? `${tile("Chi tiêu QC", a.count ? shortMoney(a.spend) : "—", a.count ? delta(a.spend, ap.spend, "neutral") : "không chạy")}
    ${tile("Chi phí / kết quả", cpr ? shortMoney(cpr) : "—", cpr ? `${delta(cpr, cprPrev, "invert")} ${fmt(a.results)} kết quả` : "—")}`
    : `${tile("Lượt xem", measured.length ? short(sumOf("views")) : "—", measured.length ? delta(sumOf("views"), prevSumOf("views")) : "chưa đo được")}
    ${tile("Tương tác", measured.length ? short(sumOf("engagement")) : "—", measured.length ? `${delta(sumOf("engagement"), prevSumOf("engagement"))} like ${fmt(sumOf("likes"))}` : "chưa đo được")}`}
  </div>
  ${headline ? `<div class="verdict"><b>${TONE[headline.tone].label}:</b><span>${esc(headline.text)}</span></div>` : ""}
</header>

<h2><span class="no">1</span>Sản lượng &amp; KPI</h2>
<div class="grid2">${prodRows || `<div class="card"><p class="hint">Không có kênh nào đăng bài ${esc(d.curWord)}.</p></div>`}</div>
<div class="card" style="margin-top:12px"><h3>Sản lượng 7 ngày</h3>${bars(d.days, [{ values: p.trend.video, cls: "brand", label: "Video" }, { values: p.trend.seo, cls: "teal", label: "Bài SEO" }])}</div>

<h2><span class="no">2</span>Chỉ số từng kênh</h2>
${compare}
<div class="grid2">${pages || `<div class="card"><p class="hint">Chưa có Trang Facebook nào.</p></div>`}</div>
<p class="hint">Reach = số người xem nội dung của Trang. Số liệu Trang tính theo ngày của Facebook.</p>

<h2><span class="no">3</span>Kết quả thu về</h2>
<div class="tiles" style="margin-top:0">
  ${tile("Hội thoại mới", fmt(r.cur.conversations), delta(r.cur.conversations, r.prev.conversations))}
  ${tile("Tin nhắn khách gửi", fmt(r.cur.inbound), delta(r.cur.inbound, r.prev.inbound))}
  ${tile("Khách tiềm năng", fmt(r.cur.leads), delta(r.cur.leads, r.prev.leads))}
  ${tile("Đơn hàng", fmt(r.cur.orders), r.cur.revenue ? shortMoney(r.cur.revenue) : delta(r.cur.orders, r.prev.orders))}
</div>

${d.ads.included ? `<h2><span class="no">4</span>Quảng cáo</h2>
${adsBlock}
` : ""}
<h2><span class="no">${d.ads.included ? 5 : 4}</span>Phân tích &amp; hướng tối ưu</h2>
${notes.map((n) => `<div class="note ${n.tone}"><span class="ic">${TONE[n.tone].icon}</span><div><div class="lab">${TONE[n.tone].label}</div><p>${esc(n.text)}</p></div></div>`).join("") || `<div class="card"><p class="hint">Không có ghi chú.</p></div>`}

<footer>Ngân Nguyệt · TAKI Agentic AI tự tạo báo cáo này lúc ${esc(genLabel)}</footer>
</div></body></html>`;
}
