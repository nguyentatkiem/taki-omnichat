import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Billboard, OrbitControls, PerformanceMonitor, RoundedBox, Sky, Stars, Text } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import * as THREE from "three";
import { shortName, statusOf, zones, type Agent, type Status, type Task } from "./shared";
import { ROOMS, STAFF, TABLES, TABLE_SEATS, VIEWS, WALK_LOOPS, WALK_START, seats, type Seat } from "./layout";
import { Building, FONT, Workspot } from "./Building";
import { City } from "./City";
import { Person, Walker, personFor, poseOf } from "./People";
import { FirstPerson } from "./FirstPerson";

/**
 * Văn phòng Agent 3D v2 (PLAN-3D-OFFICE.md): một tầng văn phòng thật giữa phố Hà Nội. Nhân viên nam / nữ (Quaternius, CC0) ngồi đúng bàn,
 * làm theo trạng thái tác vụ THẬT; camera xoay tròn 360° quanh toà nhà, thanh phòng bay tới từng phòng; tường phía camera tự hạ.
 * Mọi chữ trong cảnh là chữ 3D (font Be Vietnam Pro, OFL). Ngày / đêm theo chế độ tối của web.
 */
export type Office3DProps = {
  agents: Agent[]; tasks: Task[]; selected: string | null; onSelect: (key: string | null) => void;
  zoom: number; resetKey: number; preview: boolean; reducedMotion: boolean;
};
const STATUS_COLOR: Record<Status, string> = { busy: "#2aceac", waiting: "#f2b34d", ready: "#84c1e5", off: "#9cb2bf" };

function useDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const mo = new MutationObserver(() => setDark(document.documentElement.classList.contains("dark")));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

type View = { target: [number, number]; dist: number };
const SEATS = seats();

export default function Office3D(p: Office3DProps) {
  const night = useDark();
  const [high, setHigh] = useState(true);
  const [view, setView] = useState<{ v: View; n: number }>({ v: VIEWS[0], n: 0 });
  const [room, setRoom] = useState("all");
  // Đi bộ góc nhìn thứ nhất (WASD); locked = chuột đang bị khoá để nhìn quanh
  const [walk, setWalk] = useState(false);
  const [locked, setLocked] = useState(false);
  const exitWalk = () => { if (document.pointerLockElement) document.exitPointerLock(); setWalk(false); setLocked(false); fly("all"); };
  const fly = (id: string) => { const v = VIEWS.find((x) => x.id === id) ?? VIEWS[0]; setRoom(id); setView((s) => ({ v, n: s.n + 1 })); };
  // Nút "Toàn cảnh" ngoài cảnh → bay về toàn cảnh
  useEffect(() => { if (p.resetKey) fly("all"); }, [p.resetKey]);
  // Chọn agent → bay tới bàn
  useEffect(() => {
    const s = SEATS.find((x) => x.key === p.selected);
    if (s && !walk) setView((st) => ({ v: { target: [s.x, s.z], dist: 7.5 }, n: st.n + 1 }));
  }, [p.selected]);
  const counts = useMemo(() => ({
    busy: p.agents.filter((a) => statusOf(a, p.tasks) === "busy").length,
    waiting: p.agents.filter((a) => statusOf(a, p.tasks) === "waiting").length,
    on: p.agents.filter((a) => statusOf(a, p.tasks) !== "off").length,
  }), [p.agents, p.tasks]);
  const stats = `${counts.busy} đang làm · ${counts.waiting} chờ xử lý · ${counts.on} đang bật`;

  return <div className="office3d-stage">
    <Canvas className="office3d-canvas" shadows={high} dpr={high ? [1, 1.75] : 1} frameloop={p.reducedMotion ? "demand" : "always"}
      camera={{ fov: 35, near: 0.5, far: 900, position: [16, 34, 44] }} gl={{ antialias: true, powerPreference: "high-performance", toneMapping: THREE.ACESFilmicToneMapping }}
      onPointerMissed={(e) => { if ((e.target as HTMLElement | null)?.tagName === "CANVAS") p.onSelect(null); }}>
      <PerformanceMonitor onDecline={() => setHigh(false)} onIncline={() => setHigh(true)} />
      {night ? <><color attach="background" args={["#0b1322"]} /><Stars radius={300} depth={60} count={2500} factor={5} fade /><fog attach="fog" args={["#0b1322", 160, 520]} /></>
        : <><Sky distance={4500} sunPosition={[120, 70, 80]} turbidity={6} rayleigh={1.2} mieCoefficient={0.004} /><fog attach="fog" args={["#cfe3ee", 180, 620]} /></>}
      <hemisphereLight args={[night ? "#6d86b5" : "#ffffff", night ? "#151b22" : "#b9cbbd", night ? 0.45 : 1.0]} />
      <directionalLight castShadow={high} position={night ? [-30, 40, 20] : [40, 55, 30]} intensity={night ? 0.35 : 2.4} color={night ? "#a9bfff" : "#fff2dc"}
        shadow-mapSize={[2048, 2048]} shadow-camera-left={-30} shadow-camera-right={30} shadow-camera-top={24} shadow-camera-bottom={-24} shadow-camera-far={150} shadow-bias={-0.0003} />
      {night && ROOMS.map((r) => <pointLight key={r.id} position={[(r.rect[0] + r.rect[2]) / 2, 2.8, (r.rect[1] + r.rect[3]) / 2]} intensity={14} distance={13} color="#ffe2b0" />)}
      {walk ? <FirstPerson start={WALK_START.pos} look={WALK_START.look} onPick={(k) => p.onSelect(k)} onLockChange={setLocked} onExit={exitWalk} /> : <Rig view={view} zoom={p.zoom} />}
      <Suspense fallback={null}>
        <City night={night} />
        <Building night={night} stats={stats} onOpenCouncil={() => window.dispatchEvent(new CustomEvent("council:open"))} />
        {SEATS.map((s, i) => <AgentDesk key={s.key} seat={s} index={i} {...p} />)}
        <Receptionist />
        {/* Nhân viên phòng hành chính & kế toán (không phải agent) */}
        {STAFF.map((s, i) => { const t = TABLES.find((x) => x.id === s.table)!; const [dx, dz, face] = TABLE_SEATS[s.seat];
          return <group key={i} position={[t.x + dx * 1.02, 0.08, t.z + dz * 1.02]} rotation={[0, face, 0]}><Person kind={personFor(i + 3)} look={i + 5} pose={i % 2 ? "type" : "sit"} phase={20 + i} /></group>; })}
        {!p.reducedMotion && <>
          <Walker kind="man-shirt" path={WALK_LOOPS[0]} speed={1.15} offset={0} />
          <Walker kind="woman-casual" path={WALK_LOOPS[0]} speed={1.05} offset={0.5} />
          <Walker kind="man-casual" path={WALK_LOOPS[2]} speed={0.7} offset={0.2} />
          {(counts.busy > 0 || p.preview) && <Walker kind="woman-dress" path={WALK_LOOPS[1]} speed={1.3} offset={0.7} />}
        </>}
      </Suspense>
      {high && !p.reducedMotion && <EffectComposer multisampling={0}><Bloom luminanceThreshold={0.85} luminanceSmoothing={0.25} intensity={night ? 0.9 : 0.35} mipmapBlur /></EffectComposer>}
    </Canvas>
    {/* Thanh phòng: bay camera tới từng phòng */}
    {walk ? <>
      <div className="office3d-cross" aria-hidden />
      <div className="office3d-walkbar"><span><b>WASD</b> / mũi tên: đi · <b>Shift</b>: chạy · <b>Space</b>: nhảy · <b>chuột</b>: nhìn · <b>E</b> / bấm: chọn agent · <b>F</b>: toàn màn hình · <b>Esc</b>: thoát</span>
        <button type="button" onClick={exitWalk}>Thoát đi bộ</button></div>
      {!locked && <button type="button" className="office3d-lockhint" onClick={() => (document.querySelector(".office3d-canvas canvas") as HTMLCanvasElement | null)?.requestPointerLock()}>Bấm vào đây để nhìn quanh bằng chuột</button>}
    </> : <>
      <div className="office3d-rooms" role="toolbar" aria-label="Chọn phòng">
        {VIEWS.map((v) => <button key={v.id} type="button" aria-pressed={room === v.id} onClick={() => fly(v.id)}>{v.label}</button>)}
        <button type="button" className="office3d-walk" onClick={() => setWalk(true)}>🚶 Đi bộ (WASD)</button>
      </div>
      <div className="office3d-hint">Kéo để xoay 360° · cuộn để phóng to · chuột phải để trượt</div>
    </>}
  </div>;
}

// ---------------- Camera: quỹ đạo 360°, bay mượt tới phòng / bàn ----------------
function Rig({ view, zoom }: { view: { v: View; n: number }; zoom: number }) {
  const controls = useRef<any>(null);
  const camera = useThree((s) => s.camera);
  const goal = useRef<{ target: THREE.Vector3; dist: number; t: number } | null>(null);
  useEffect(() => {
    goal.current = { target: new THREE.Vector3(view.v.target[0], 0.8, view.v.target[1]), dist: view.v.dist / zoom, t: 0 };
  }, [view.n]);
  // Nút +/−: chỉ đổi khoảng cách, giữ tâm nhìn hiện tại
  useEffect(() => { if (controls.current) goal.current = { target: controls.current.target.clone(), dist: view.v.dist / zoom, t: 0 }; }, [zoom]);
  useFrame((_, dt) => {
    const c = controls.current, g = goal.current;
    if (!c || !g) return;
    g.t += dt;
    const k = 1 - Math.exp(-dt * 3.2);
    c.target.lerp(g.target, k);
    // Giữ hướng nhìn hiện tại (người dùng đã xoay tới đâu thì bay tới đó), chỉ đổi khoảng cách
    const dir = camera.position.clone().sub(c.target).normalize();
    const cur = camera.position.distanceTo(c.target);
    camera.position.copy(c.target).add(dir.multiplyScalar(cur + (g.dist - cur) * k));
    c.update();
    if (g.t > 2.2) goal.current = null; // trả quyền điều khiển cho chuột
  });
  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} minDistance={5} maxDistance={85}
    minPolarAngle={0.25} maxPolarAngle={1.18} target={[0, 0.8, 0]} screenSpacePanning={false} />;
}

// ---------------- Bàn + nhân viên của 1 agent ----------------
function AgentDesk({ seat, index, agents, tasks, selected, onSelect, preview }: Office3DProps & { seat: Seat; index: number }) {
  const agent = agents.find((a) => a.key === seat.key);
  const zone = zones[seat.zone];
  const st0: Status = agent ? statusOf(agent, tasks) : "off";
  const status: Status = preview && st0 !== "off" ? "busy" : st0;
  const isSel = selected === seat.key;
  const [hover, setHover] = useState(false);
  // Vừa xong việc (đang làm → hết làm): vỗ tay 3 giây + pháo giấy
  const prev = useRef(status);
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (prev.current === "busy" && status !== "busy" && status !== "off") { prev.current = status; setDone((n) => n + 1); const t = setTimeout(() => setDone(0), 3000); return () => clearTimeout(t); }
    prev.current = status;
  }, [status]);
  const camera = useThree((s) => s.camera);
  if (!agent) return null;
  const pose = poseOf(status, isSel, done > 0);
  const standing = pose === "stand" || pose === "raise" || pose === "clap";
  const name = shortName(agent.label);
  const w = name.length * 0.13 + 0.55;
  const select = (e: { stopPropagation: () => void }) => { e.stopPropagation(); onSelect(isSel ? null : seat.key); };
  return <group userData={{ agentKey: seat.key }}>
    <Workspot x={seat.x} z={seat.z} face={seat.face} color={zone.color} screen={status === "busy" ? "busy" : status === "off" ? "off" : "idle"} />
    <group position={[seat.x, 0, seat.z]} rotation={[0, seat.face, 0]} onClick={select}
      onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = "pointer"; }} onPointerOut={() => { setHover(false); document.body.style.cursor = ""; }}>
      {status !== "off" && <group position={[0, standing ? 0 : 0.08, standing ? -0.65 : 0]}>
        <Person kind={personFor(index)} look={index} pose={pose} phase={index} lookAt={pose === "stand" ? camera.position : null} />
      </group>}
      {/* Vòng sáng dưới chân khi rê chuột / được chọn */}
      {(hover || isSel) && <mesh position={[0, 0.03, -0.2]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.55, 0.7, 40]} /><meshBasicMaterial color={isSel ? "#1b8fd8" : zone.color} transparent opacity={0.9} /></mesh>}
    </group>
    {/* Bảng tên 3D luôn quay về camera + đèn trạng thái */}
    <Billboard position={[seat.x, 2.15, seat.z]}>
      <group onClick={select}>
        <RoundedBox args={[w, 0.32, 0.04]} radius={0.15} smoothness={4}><meshBasicMaterial color={isSel ? "#15599e" : "#ffffff"} /></RoundedBox>
        <mesh position={[-w / 2 + 0.17, 0, 0.03]}><circleGeometry args={[0.06, 20]} />
          <meshStandardMaterial color={STATUS_COLOR[status]} emissive={STATUS_COLOR[status]} emissiveIntensity={status === "busy" ? 1.6 : 0.4} /></mesh>
        <Text font={FONT} fontSize={0.17} color={isSel ? "#ffffff" : "#1f4560"} position={[0.07, -0.01, 0.03]} anchorX="center" anchorY="middle">{name}</Text>
      </group>
    </Billboard>
    {status === "waiting" && <WaitSign position={[seat.x, 2.75, seat.z]} />}
    {done > 0 && <Confetti key={done} position={[seat.x + Math.sin(seat.face) * 0.5, 1.2, seat.z + Math.cos(seat.face) * 0.5]} />}
  </group>;
}

function WaitSign({ position }: { position: [number, number, number] }) {
  const g = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { if (g.current) g.current.position.y = position[1] + Math.abs(Math.sin(clock.elapsedTime * 3)) * 0.15; });
  return <group ref={g} position={position}><Billboard>
    <mesh><circleGeometry args={[0.26, 32]} /><meshStandardMaterial color="#f2b34d" emissive="#f2b34d" emissiveIntensity={0.8} /></mesh>
    <Text font={FONT} fontSize={0.36} color="#ffffff" position={[0, 0, 0.01]} anchorX="center" anchorY="middle">!</Text>
  </Billboard></group>;
}

/** Ngân Nguyệt đứng sau quầy lễ tân, luôn quay về phía khách (camera). Tên ghi trên mặt quầy (không che logo TAKI GROUP phía sau). */
function Receptionist() {
  const camera = useThree((s) => s.camera);
  return <group position={[12.4, 0, -1.45]}>
    <Person kind="woman-office" look={1} pose="stand" lookAt={camera.position} phase={3} />
  </group>;
}

function Confetti({ position }: { position: [number, number, number] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const N = 40;
  const parts = useMemo(() => Array.from({ length: N }, () => ({ v: new THREE.Vector3((Math.random() - 0.5) * 2, 2.6 + Math.random() * 1.8, (Math.random() - 0.5) * 2), r: Math.random() * 6 })), []);
  const start = useRef<number | null>(null);
  const m = useMemo(() => new THREE.Object3D(), []);
  useEffect(() => {
    const colors = ["#f97316", "#2aceac", "#56baf0", "#9d83ed", "#f2b34d"];
    parts.forEach((_, i) => ref.current?.setColorAt(i, new THREE.Color(colors[i % colors.length])));
    if (ref.current?.instanceColor) ref.current.instanceColor.needsUpdate = true;
  }, [parts]);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    start.current ??= clock.elapsedTime;
    const t = clock.elapsedTime - start.current;
    ref.current.visible = t < 2;
    parts.forEach((p, i) => {
      m.position.set(p.v.x * t, p.v.y * t - 4.9 * t * t, p.v.z * t);
      m.rotation.set(p.r + t * 6, p.r * 2 + t * 4, 0);
      m.updateMatrix();
      ref.current!.setMatrixAt(i, m.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={ref} position={position} args={[undefined, undefined, N]}><boxGeometry args={[0.07, 0.07, 0.015]} /><meshBasicMaterial /></instancedMesh>;
}
