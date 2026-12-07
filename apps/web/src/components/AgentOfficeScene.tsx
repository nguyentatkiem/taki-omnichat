import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Box, Eye, Maximize2, Minimize2, Minus, Plus, RotateCcw, Users, Zap } from "lucide-react";

/** Cảnh 3D thật (WebGL) tải lười; SVG bên dưới là bản dự phòng (máy không có WebGL / chọn "Đồ hoạ nhẹ" / lỗi WebGL). */
const Office3D = lazy(() => import("./office3d/Office3D"));
const GFX_KEY = "office-gfx";
function hasWebGL() { try { const c = document.createElement("canvas"); return Boolean(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } }
class Fallback3D extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

import { busyStatuses, deskKeys, deskOffsets, shortName, statusOf, waitingStatuses, zones, type Agent, type Task } from "./office3d/shared";
type Props = { agents: Agent[]; tasks: Task[] };

function OfficeDesk({ x, y, agent, status, selected, color, onSelect }: { x: number; y: number; agent: Agent; status: string; selected: boolean; color: string; onSelect: () => void }) {
  const label = shortName(agent.label);
  return <g className={`office-desk office-desk-${status}${selected ? " office-desk-selected" : ""}`} transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-label={`${agent.label}: ${status === "busy" ? "đang làm việc" : status === "waiting" ? "chờ xử lý" : status === "off" ? "đang tắt" : "sẵn sàng"}`} onClick={onSelect} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(); } }}>
    <title>{agent.label} · {status === "busy" ? "Đang làm việc" : status === "waiting" ? "Chờ xử lý" : status === "off" ? "Đang tắt" : "Sẵn sàng"}</title>
    <ellipse cx="0" cy="25" rx="44" ry="16" fill="#78a6c2" opacity=".16" />
    <path d="M-40 0 L5 -12 L43 3 L-2 16 Z" fill="#fbfeff" stroke="#a9cee0" strokeWidth="1.6" />
    <path d="M-2 16 L43 3 L43 13 L-2 27 Z" fill="#c7e0ed" stroke="#a9cee0" />
    <path d="M-40 0 L-2 16 L-2 27 L-40 11 Z" fill="#e0f0f7" stroke="#a9cee0" />
    <path d="M-27 12 L-27 31 M26 19 L26 35" stroke="#6b9ab4" strokeWidth="3" strokeLinecap="round" />
    <path d="M-14 -25 L14 -31 L25 -23 L-3 -17 Z" fill="#c3e0ed" stroke="#7cacc7" strokeWidth="1.5" />
    <path d="M-14 -25 L-14 -1 L-3 5 L-3 -17 Z" fill="#97bcd0" stroke="#6c9db8" strokeWidth="1.5" />
    <path d="M-3 -17 L25 -23 L25 1 L-3 5 Z" fill="#12365b" stroke="#638daa" strokeWidth="1.5" />
    <path className="office-screen-lines" d="M1 -11 L18 -15 M1 -6 L13 -9 M1 -1 L16 -4" stroke={status === "busy" ? "#7df5eb" : "#7ebcdb"} strokeWidth="1.8" strokeLinecap="round" opacity=".9" />
    <path d="M9 6 L11 11 L22 8" fill="none" stroke="#6b9ab4" strokeWidth="2" />
    <path d="M-4 12 L14 7 L25 11 L7 16 Z" fill="#b4d4e4" />
    <path d="M-29 17 C-37 12 -43 18 -39 28 L-31 36 L-19 32 L-19 22 Z" fill={color} stroke="#668dab" strokeWidth="1.5" />
    <g className="office-avatar">
      <path d="M-26 13 Q-13 5 -4 15 L2 26 L-20 31 Z" fill={color} stroke="#6389aa" strokeWidth="1.5" />
      <g className="office-avatar-head"><circle cx="-19" cy="4" r="10" fill="#ffd8ba" stroke="#b58576" strokeWidth="1.2" /><path d="M-29 2 Q-27 -10 -18 -8 Q-9 -9 -9 0 Q-18 -3 -29 2" fill="#385879" /></g>
      <g className="office-avatar-arms"><path d="M-8 17 L2 10 M-14 20 L-3 15" stroke="#ffd8ba" strokeWidth="3.5" strokeLinecap="round" /></g>
    </g>
    <circle cx="32" cy="-27" r="7" fill={status === "busy" ? "#2aceac" : status === "waiting" ? "#f2b34d" : status === "off" ? "#9cb2bf" : "#84c1e5"} stroke="white" strokeWidth="2.5" className={status === "busy" ? "office-pulse" : undefined} />
    <g className="office-nameplate"><rect x="-42" y="39" width="85" height="21" rx="10.5" fill={selected ? "#15599e" : "#ffffff"} stroke={selected ? "#15599e" : "#b9d7e6"} strokeWidth="1.2" /><text x="0" y="53.5" textAnchor="middle" fill={selected ? "white" : "#315875"} fontSize="10.5" fontWeight="700">{label}</text></g>
  </g>;
}

/** Một nhân viên di chuyển dọc hành lang; đường đi tăng khi khu vực có tác vụ đang chạy. */
function OfficeWalker({ path, color, delay = 0, active = false }: { path: string; color: string; delay?: number; active?: boolean }) {
  return <g className={`office-walker${active ? " office-walker-active" : ""}`} aria-hidden="true">
    <animateMotion path={path} dur={active ? "8s" : "15s"} begin={`${-delay}s`} repeatCount="indefinite" rotate="0" />
    <ellipse cx="0" cy="7" rx="17" ry="6" fill="#437f9d" opacity=".17" />
    <g className="office-walker-leg office-walker-leg-back"><path d="M-5 -3 L-8 10 L-13 14" fill="none" stroke="#3a6b92" strokeWidth="5" strokeLinecap="round" /></g>
    <g className="office-walker-leg office-walker-leg-front"><path d="M5 -3 L8 10 L13 14" fill="none" stroke="#315f85" strokeWidth="5" strokeLinecap="round" /></g>
    <path d="M-10 -26 Q0 -32 10 -26 L12 -7 Q0 0 -12 -7 Z" fill={color} stroke="#417c9c" strokeWidth="1.5" />
    <g className="office-walker-arm"><path d="M10 -23 L18 -12 L11 -7" fill="none" stroke="#ffd6b4" strokeWidth="4" strokeLinecap="round" /><rect x="9" y="-11" width="13" height="9" rx="2" fill="#f7fbff" stroke="#6aaac6" /></g>
    <circle cy="-35" r="9" fill="#ffd6b4" stroke="#b98777" strokeWidth="1.2" />
    <path d="M-9 -38 Q-7 -49 1 -46 Q9 -46 9 -36 Q3 -40 -2 -39 Q-5 -35 -9 -38" fill="#355676" />
  </g>;
}

function OfficeZone({ zone, agents, tasks, selected, onSelect }: { zone: typeof zones[number]; agents: Agent[]; tasks: Task[]; selected: string | null; onSelect: (key: string) => void }) {
  return <g transform={`translate(${zone.x} ${zone.y})`}>
    <path d="M8 36 L304 -12 L451 76 L154 125 Z" fill="#aacbdc" opacity=".22" transform="translate(0 14)" />
    <path d="M8 36 L304 -12 L451 76 L154 125 Z" fill={zone.soft} stroke={zone.color} strokeWidth="2" />
    <path d="M8 36 L154 125 L154 137 L8 48 Z" fill={zone.color} opacity=".38" />
    <path d="M154 125 L451 76 L451 88 L154 137 Z" fill={zone.color} opacity=".26" />
    <path d="M8 36 L304 -12 L304 -39 L8 9 Z" fill="#f9feff" opacity=".7" stroke="#a9d6e8" />
    <path d="M304 -39 L451 49 L451 76 L304 -12 Z" fill="#e9f7ff" opacity=".7" stroke="#a9d6e8" />
    <path d="M44 6 L79 0 M102 -4 L137 -10 M161 -14 L196 -20 M326 -23 L353 -7 M370 2 L397 18" stroke={zone.color} strokeWidth="3" opacity=".35" />
    <path d="M69 52 L365 4 M100 70 L396 22 M131 88 L427 40" stroke={zone.color} strokeWidth="1" opacity=".16" />
    <path d="M64 18 L132 59 M143 5 L211 46 M222 -8 L290 33 M301 10 L369 51" stroke={zone.color} strokeWidth="1" opacity=".16" />
    <rect x="25" y="-41" width="172" height="27" rx="12" fill="#ffffff" stroke={zone.color} strokeWidth="1.5" />
    <circle cx="43" cy="-27.5" r="5" fill={zone.color} />
    <text x="56" y="-23.5" fill="#244e6a" fontSize="11" fontWeight="800" letterSpacing="1.1">{zone.title}</text>
    {zone.keys.map((key, index) => {
      const agent = agents.find((item) => item.key === key);
      if (!agent) return null;
      const [x, y] = deskOffsets[index];
      return <OfficeDesk key={key} x={x} y={y} agent={agent} status={statusOf(agent, tasks)} selected={selected === key} color={zone.color} onSelect={() => onSelect(key)} />;
    })}
    <g transform="translate(390 40)"><ellipse cy="18" rx="15" ry="6" fill="#8cb9be" opacity=".3" /><path d="M-5 12 L5 12 L3 25 L-3 25 Z" fill="#fdfefe" stroke="#95bdc7" /><path d="M0 13 C-23 -3 -12 -19 -1 0 C0 -23 16 -17 4 2 C22 -14 23 2 4 10" fill="#50bca0" stroke="#378b78" strokeWidth="1.2" /></g>
  </g>;
}

export function AgentOfficeScene({ agents, tasks }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [resetKey, setResetKey] = useState(0);
  // Toàn màn hình: nút ⛶ cạnh +/−/↺ và phím F (trừ khi đang gõ chữ trong ô nhập)
  const viewport = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void viewport.current?.requestFullscreen?.(); };
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === viewport.current);
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyF" || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      toggleFull();
    };
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("fullscreenchange", onChange); window.removeEventListener("keydown", onKey); };
  }, []);
  const webgl = useMemo(hasWebGL, []);
  const reducedMotion = useMemo(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false, []);
  const [gfx, setGfx] = useState<"3d" | "lite">(() => { try { return localStorage.getItem(GFX_KEY) === "lite" ? "lite" : "3d"; } catch { return "3d"; } });
  const use3d = webgl && gfx === "3d";
  const toggleGfx = () => { const next = gfx === "3d" ? "lite" : "3d"; setGfx(next); try { localStorage.setItem(GFX_KEY, next); } catch { /* storage unavailable */ } };
  const [previewMotion, setPreviewMotion] = useState(false);
  const selectedAgent = agents.find((agent) => agent.key === selected);
  const selectedTasks = tasks.filter((task) => task.agent_key === selected && (busyStatuses.has(task.status) || waitingStatuses.has(task.status))).slice(0, 3);
  const counts = useMemo(() => ({ active: agents.filter((agent) => deskKeys.has(agent.key) && statusOf(agent, tasks) === "busy").length, waiting: agents.filter((agent) => deskKeys.has(agent.key) && statusOf(agent, tasks) === "waiting").length, enabled: agents.filter((agent) => deskKeys.has(agent.key) && statusOf(agent, tasks) !== "off").length }), [agents, tasks]);
  const openSelected = () => window.dispatchEvent(new CustomEvent("council:open"));

  const activeZones = zones.map((zone) => zone.keys.some((key) => agents.some((agent) => agent.key === key && statusOf(agent, tasks) === "busy")));
  const svgScene = (
<div className="office-scene-scroll"><svg className="office-scene" viewBox="0 0 1200 690" style={{ transform: `scale(${zoom})` }} role="group" aria-label="Bốn khu làm việc của đội Agent: chiến lược, studio sáng tạo, tăng trưởng, chăm sóc và kiểm duyệt">
        <defs>
          <linearGradient id="officeFloor" x2="1" y2="1"><stop stopColor="#f5fcff" /><stop offset="1" stopColor="#e5f4fc" /></linearGradient>
          <linearGradient id="officeGlass" x2="1" y2="1"><stop stopColor="#ffffff" stopOpacity=".9" /><stop offset="1" stopColor="#bfe5f8" stopOpacity=".42" /></linearGradient>
          <pattern id="officeGrid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#94c4db" strokeWidth="1" opacity=".15" /></pattern>
          <filter id="officeShadow"><feGaussianBlur stdDeviation="11" /></filter>
        </defs>
        <rect width="1200" height="690" fill="#f3fbff" />
        <path d="M0 530 L1200 290 V690 H0 Z" fill="#eaf7fc" />
        <path d="M38 173 L791 38 L1170 250 L408 666 Z" fill="#87b1c6" opacity=".22" transform="translate(0 14)" filter="url(#officeShadow)" />
        <path d="M38 173 L791 38 L1170 250 L408 666 Z" fill="url(#officeFloor)" stroke="#afd7e8" strokeWidth="3" />
        <path d="M38 173 L408 666 L408 680 L38 187 Z M408 666 L1170 250 L1170 265 L408 680 Z" fill="#a6cbdc" opacity=".72" />
        <path d="M38 173 L791 38 L1170 250 L408 666 Z" fill="url(#officeGrid)" opacity=".55" />
        <path d="M65 163 L792 33 L1170 245" fill="none" stroke="#78bde0" strokeWidth="5" strokeLinecap="round" opacity=".5" />
        <path d="M402 659 L1162 247" fill="none" stroke="#c4e8f5" strokeWidth="4" strokeDasharray="8 14" opacity=".75" />
        <path className="office-route" d="M586 329 Q470 290 408 290 M618 319 Q755 265 814 260 M578 360 Q466 431 407 465 M627 359 Q747 440 814 466" fill="none" stroke="#73c9e3" strokeWidth="3" strokeDasharray="5 11" opacity=".55" />
        <g className="office-central-hub" transform="translate(595 316)"><ellipse cy="35" rx="65" ry="27" fill="#69afd5" opacity=".22" /><path d="M-61 13 L0 -15 L62 13 L0 41 Z" fill="#ffffff" stroke="#83c6e8" strokeWidth="3" /><path d="M0 41 L62 13 L62 30 L0 58 Z M-61 13 L0 41 L0 58 L-61 30 Z" fill="#aadff1" stroke="#83c6e8" strokeWidth="2" /><circle cy="6" r="25" fill="#e4f9ff" stroke="#58b7dc" strokeWidth="2" /><path d="M-11 10 L0 -7 L11 10 L0 17 Z" fill="#37b4d4" /><text x="0" y="75" textAnchor="middle" fill="#237ba1" fontSize="11" fontWeight="900" letterSpacing="2">NGÂN NGUYỆT · ĐIỀU PHỐI</text></g>
        {zones.map((zone) => <OfficeZone key={zone.title} zone={zone} agents={agents} tasks={tasks} selected={selected} onSelect={setSelected} />)}
        <g className="office-people-layer">
          <OfficeWalker path="M495 348 Q560 322 595 349 Q620 380 555 399 Q478 398 495 348" color="#56baf0" />
          <OfficeWalker path="M694 391 Q748 373 792 412 Q773 443 710 426 Q675 412 694 391" color="#46c5b2" delay={3} />
          {activeZones.map((active, index) => active || previewMotion ? <OfficeWalker key={zones[index].title} active path={[
            "M586 329 Q500 292 412 286 Q480 293 586 329",
            "M618 319 Q714 269 812 255 Q716 272 618 319",
            "M578 360 Q490 426 407 457 Q490 421 578 360",
            "M627 359 Q724 431 814 460 Q724 424 627 359",
          ][index]} color={zones[index].color} delay={index * 1.7} /> : null)}
        </g>
        <g transform="translate(1030 140)"><path d="M-20 12 L0 -7 L20 12 L0 28 Z" fill="#fff" stroke="#afd4e4" /><path d="M-12 4 L0 -30 L12 4" fill="#77cfe3" stroke="#3aa6bf" /><path d="M-8 8 L0 -18 L8 8" fill="#d8fbf6" /><text x="0" y="48" textAnchor="middle" fill="#5c8fab" fontSize="10" fontWeight="800">LIVE OPS</text></g>
      </svg></div>
  );
  return <section className={`office-shell${previewMotion ? " office-preview" : ""}`} aria-label="Văn phòng 3D của đội Agent">
    <div className="office-topbar">
      <div><span className="office-overline"><span className="office-live-indicator" /> TAKI AGENT WORKSPACE · TRỰC TIẾP</span><h1>Văn phòng Agent <span>3D</span></h1><p>Quan sát đội AI theo từng khu vực. Chọn Agent để xem việc và mở Hội đồng để trao đổi.</p></div>
      <div className="office-top-actions"><span><strong>{counts.active}</strong> đang làm</span><span><strong>{counts.waiting}</strong> chờ xử lý</span><span><strong>{counts.enabled}</strong> đang bật</span>{webgl && <button type="button" className="office-preview-button" aria-pressed={gfx === "lite"} onClick={toggleGfx} title="Đồ hoạ nhẹ dùng cảnh 2D cho máy yếu"><Box size={15} />{gfx === "3d" ? "Đồ hoạ nhẹ" : "Đồ hoạ 3D"}</button>}<button type="button" className="office-preview-button" aria-pressed={previewMotion} onClick={() => setPreviewMotion((value) => !value)}><Eye size={15} />{previewMotion ? "Tắt xem thử" : "Xem chuyển động"}</button><Link to="/agents" className="office-team-link">Đội Agent <ArrowRight size={15} /></Link></div>
    </div>
    <div className="office-viewport" ref={viewport}>
      {use3d ? <div className="office3d-wrap"><Fallback3D fallback={svgScene}><Suspense fallback={<div className="office3d-boot">Đang dựng văn phòng 3D…</div>}>
        <Office3D agents={agents} tasks={tasks} selected={selected} onSelect={setSelected} zoom={zoom} resetKey={resetKey} preview={previewMotion} reducedMotion={reducedMotion} />
      </Suspense></Fallback3D></div> : svgScene}
      <div className="office-zoom" aria-label="Điều khiển góc nhìn"><button onClick={() => setZoom((value) => Math.min(use3d ? 1.8 : 1.4, +(value + .1).toFixed(1)))} aria-label="Phóng to" title="Phóng to"><Plus size={16} /></button><button onClick={() => setZoom((value) => Math.max(use3d ? .7 : .8, +(value - .1).toFixed(1)))} aria-label="Thu nhỏ" title="Thu nhỏ"><Minus size={16} /></button><button onClick={() => { setZoom(1); setResetKey((k) => k + 1); }} aria-label="Toàn cảnh" title="Toàn cảnh"><RotateCcw size={15} /></button><button onClick={toggleFull} aria-label={full ? "Thoát toàn màn hình" : "Toàn màn hình"} title={full ? "Thoát toàn màn hình (F)" : "Toàn màn hình (F)"}>{full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</button></div>
      <div className={`office-inspector${selectedAgent ? "" : " is-empty"}`} aria-live="polite">
        {selectedAgent ? <><div className="office-inspector-icon"><Users size={21} /></div><div className="office-inspector-copy"><span>{statusOf(selectedAgent, tasks) === "busy" ? "ĐANG LÀM VIỆC" : statusOf(selectedAgent, tasks) === "waiting" ? "CHỜ XỬ LÝ" : statusOf(selectedAgent, tasks) === "off" ? "ĐANG TẮT" : "SẴN SÀNG"}</span><strong>{selectedAgent.label}</strong><small>{selectedTasks[0]?.title ?? selectedAgent.description ?? "Chưa có tác vụ đang chạy"}</small></div><div className="office-inspector-actions"><button onClick={openSelected}>Mở Hội đồng <ArrowRight size={14} /></button><Link to="/agents">Xem tác vụ</Link></div></> : <><div className="office-inspector-icon"><Zap size={21} /></div><div className="office-inspector-copy"><span>BẢN ĐỒ LÀM VIỆC</span><strong>Chọn một bàn để xem Agent</strong><small>Trạng thái và việc đang chạy được cập nhật từ hệ thống.</small></div><Link className="office-inspector-intro" to="/agents">Xem danh sách <ArrowRight size={14} /></Link></>}
      </div>
    </div>
  </section>;
}
