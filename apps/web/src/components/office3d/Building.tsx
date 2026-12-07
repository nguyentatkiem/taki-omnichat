import { useEffect, useMemo, useRef } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Billboard, RoundedBox, Text, useGLTF, useTexture } from "@react-three/drei";
import * as THREE from "three";
import { BUILDING, MAIN_DOOR, PARTITIONS, PART_H, ROOMS, STAFF, TABLES, TABLE_LEN, TABLE_SEATS, TABLE_W, WALL_H, roomById, roomCenter, type Rect } from "./layout";

export const FONT = "/office3d/fonts/BeVietnamPro-Bold.ttf";
const PROP = (n: string) => `/office3d/props/${n}.glb`;
["chair-q", "plant", "bookcase-q", "couch", "sofa", "coffee", "floor-lamp", "table-round"].forEach((n) => useGLTF.preload(PROP(n)));

/** Đồ nội thất CC0 (Quaternius / Kenney): nhân bản + chuẩn hoá kích thước theo cạnh lớn nhất (mét). */
export function Prop({ name, size, position, rotation = 0 }: { name: string; size: number; position: [number, number, number]; rotation?: number }) {
  const { scene } = useGLTF(PROP(name));
  const obj = useMemo(() => {
    const o = scene.clone(true);
    const b = new THREE.Box3().setFromObject(scene);
    const s = b.getSize(new THREE.Vector3());
    o.scale.setScalar(size / Math.max(s.x, s.y, s.z));
    o.position.y = -b.min.y * o.scale.y;
    o.traverse((m) => { if ((m as THREE.Mesh).isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    return o;
  }, [scene, size]);
  return <group position={position} rotation={[0, rotation, 0]}><primitive object={obj} /></group>;
}

// ---------------- Vật liệu vẽ bằng canvas (không tải ảnh ngoài) ----------------
function canvasTex(draw: (g: CanvasRenderingContext2D, s: number) => void, repeat: [number, number], size = 256) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d")!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function useFloorTextures() {
  return useMemo(() => ({
    wood: canvasTex((g, s) => {
      for (let i = 0; i < 8; i++) { g.fillStyle = ["#d9b38c", "#d2aa82", "#ddb995", "#cfa57c"][i % 4]; g.fillRect(0, (i * s) / 8, s, s / 8); }
      g.strokeStyle = "#b88f68"; g.lineWidth = 2; for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(0, (i * s) / 8); g.lineTo(s, (i * s) / 8); g.stroke(); g.beginPath(); const x = ((i * 97) % s); g.moveTo(x, (i * s) / 8); g.lineTo(x, ((i + 1) * s) / 8); g.stroke(); }
    }, [6, 6]),
    tile: canvasTex((g, s) => { g.fillStyle = "#eef2f4"; g.fillRect(0, 0, s, s); g.strokeStyle = "#cfd8dd"; g.lineWidth = 3; g.strokeRect(0, 0, s / 2, s / 2); g.strokeRect(s / 2, s / 2, s / 2, s / 2); g.strokeRect(s / 2, 0, s / 2, s / 2); g.strokeRect(0, s / 2, s / 2, s / 2); }, [8, 8]),
    hall: canvasTex((g, s) => { g.fillStyle = "#8c2f3c"; g.fillRect(0, 0, s, s); for (let i = 0; i < 1600; i++) { g.fillStyle = Math.random() > 0.5 ? "#832b37" : "#963543"; g.fillRect(Math.random() * s, Math.random() * s, 2, 2); } }, [5, 5]),
    carpet: canvasTex((g, s) => { g.fillStyle = "#5c6f86"; g.fillRect(0, 0, s, s); for (let i = 0; i < 1600; i++) { g.fillStyle = Math.random() > 0.5 ? "#566a80" : "#62768d"; g.fillRect(Math.random() * s, Math.random() * s, 2, 2); } }, [4, 4]),
  }), []);
}

function Floors() {
  const tex = useFloorTextures();
  const [x0, z0, x1, z1] = BUILDING;
  return <group>
    {/* Nền chung (hành lang) */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(x0 + x1) / 2, 0.005, (z0 + z1) / 2]} receiveShadow>
      <planeGeometry args={[x1 - x0, z1 - z0]} /><meshStandardMaterial map={tex.tile} roughness={0.55} />
    </mesh>
    {ROOMS.map((r) => {
      const [a, b, c, d] = r.rect;
      const map = tex[r.floor];
      return <group key={r.id}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(a + c) / 2, 0.01, (b + d) / 2]} receiveShadow>
          <planeGeometry args={[c - a - 0.1, d - b - 0.1]} /><meshStandardMaterial map={map} roughness={0.7} />
        </mesh>
      </group>;
    })}
    {/* Thảm màu phòng dưới mỗi bàn nhóm */}
    {TABLES.filter((t) => ["sales", "tech", "admin"].includes(t.room)).map((t) => <mesh key={t.id} rotation={[-Math.PI / 2, 0, 0]} position={[t.x, 0.02, t.z]} receiveShadow>
      <planeGeometry args={[4.2, 4.6]} /><meshStandardMaterial color={roomById(t.room).color} roughness={0.95} transparent opacity={0.45} /></mesh>)}
    {/* Bệ móng toà nhà */}
    <mesh position={[(x0 + x1) / 2, -0.25, (z0 + z1) / 2]} receiveShadow><boxGeometry args={[x1 - x0 + 0.6, 0.5, z1 - z0 + 0.6]} /><meshStandardMaterial color="#c9d2d8" /></mesh>
  </group>;
}

// ---------------- Tường ngoài: hạ xuống khi nằm giữa camera và phòng (kiểu The Sims) ----------------
type Wall = { from: [number, number]; to: [number, number]; normal: [number, number] };
const EXT_WALLS: Wall[] = (() => {
  const [x0, z0, x1, z1] = BUILDING;
  return [
    { from: [x0, z0], to: [x1, z0], normal: [0, -1] },
    // Tường đông chừa cửa ra vào chính
    { from: [x1, z0], to: [x1, MAIN_DOOR[0]], normal: [1, 0] }, { from: [x1, MAIN_DOOR[1]], to: [x1, z1], normal: [1, 0] },
    { from: [x1, z1], to: [x0, z1], normal: [0, 1] }, { from: [x0, z1], to: [x0, z0], normal: [-1, 0] },
  ];
})();

function ExteriorWall({ w, night }: { w: Wall; night: boolean }) {
  const tall = useRef<THREE.Group>(null);
  const [ax, az] = w.from, [bx, bz] = w.to;
  const len = Math.hypot(bx - ax, bz - az);
  const angle = Math.atan2(bz - az, bx - ax);
  const panes = Math.round(len / 2.5);
  useFrame(({ camera }) => {
    if (!tall.current) return;
    // Camera ở phía ngoài bức tường này → hạ tường để nhìn vào trong
    const dx = camera.position.x - (ax + bx) / 2, dz = camera.position.z - (az + bz) / 2;
    const facing = (dx * w.normal[0] + dz * w.normal[1]) / Math.max(1, Math.hypot(dx, dz));
    const target = facing > 0.15 ? 0.001 : 1;
    tall.current.scale.y += (target - tall.current.scale.y) * 0.15;
    tall.current.visible = tall.current.scale.y > 0.02;
  });
  return <group position={[(ax + bx) / 2, 0, (az + bz) / 2]} rotation={[0, -angle, 0]}>
    {/* Chân tường luôn hiện (giữ đường viền toà nhà) */}
    <mesh position={[0, 0.2, 0]} castShadow receiveShadow><boxGeometry args={[len + 0.3, 0.4, 0.3]} /><meshStandardMaterial color="#e9eef1" /></mesh>
    <group ref={tall}>
      <mesh position={[0, 0.7, 0]} castShadow><boxGeometry args={[len + 0.3, 0.6, 0.3]} /><meshStandardMaterial color="#e9eef1" /></mesh>
      {/* Kính lớn + khung nhôm */}
      <mesh position={[0, 1.95, 0]}><boxGeometry args={[len, 1.9, 0.06]} /><meshPhysicalMaterial color={night ? "#5d7fa8" : "#bfe3f2"} transparent opacity={0.28} roughness={0.05} metalness={0.1} /></mesh>
      {Array.from({ length: panes + 1 }, (_, i) => <mesh key={i} position={[-len / 2 + (i * len) / panes, 1.95, 0]} castShadow><boxGeometry args={[0.1, 1.9, 0.14]} /><meshStandardMaterial color="#5f6f7a" metalness={0.5} roughness={0.4} /></mesh>)}
      <mesh position={[0, WALL_H - 0.08, 0]} castShadow><boxGeometry args={[len + 0.3, 0.3, 0.3]} /><meshStandardMaterial color="#e9eef1" /></mesh>
    </group>
  </group>;
}

// ---------------- Vách kính trong (có cửa) ----------------
function Partition({ seg, doors }: { seg: Rect; doors: number[] }) {
  const [x0, z0, x1, z1] = seg;
  const horiz = z0 === z1;
  const a = horiz ? x0 : z0, b = horiz ? x1 : z1;
  const parts: [number, number][] = [];
  let cur = a;
  for (const d of [...doors].sort((p, q) => p - q)) { parts.push([cur, d - 0.8]); cur = d + 0.8; }
  parts.push([cur, b]);
  return <group>
    {parts.filter(([p, q]) => q - p > 0.2).map(([p, q], i) => {
      const mid = (p + q) / 2, len = q - p;
      const pos: [number, number, number] = horiz ? [mid, PART_H / 2, z0] : [x0, PART_H / 2, mid];
      const rot = horiz ? 0 : Math.PI / 2;
      return <group key={i} position={pos} rotation={[0, rot, 0]}>
        <mesh><boxGeometry args={[len, PART_H, 0.05]} /><meshPhysicalMaterial color="#d8eef7" transparent opacity={0.22} roughness={0.08} /></mesh>
        <mesh position={[0, PART_H / 2, 0]}><boxGeometry args={[len, 0.06, 0.09]} /><meshStandardMaterial color="#7a8a95" metalness={0.5} /></mesh>
        <mesh position={[0, -PART_H / 2 + 0.05, 0]}><boxGeometry args={[len, 0.1, 0.09]} /><meshStandardMaterial color="#7a8a95" metalness={0.5} /></mesh>
        <mesh position={[0, 0.25, 0]}><boxGeometry args={[len, 0.04, 0.06]} /><meshStandardMaterial color="#ffffff" transparent opacity={0.5} /></mesh>
        {[-len / 2, len / 2].map((e) => <mesh key={e} position={[e, 0, 0]}><boxGeometry args={[0.07, PART_H, 0.09]} /><meshStandardMaterial color="#7a8a95" metalness={0.5} /></mesh>)}
      </group>;
    })}
    {/* Khung cửa: dầm trên + kính phía trên cửa + 2 cánh kính mở hé, nhìn là biết lối ra vào */}
    {doors.map((d, i) => {
      const pos: [number, number, number] = horiz ? [d, 0, z0] : [x0, 0, d];
      return <group key={`d${i}`} position={pos} rotation={[0, horiz ? 0 : Math.PI / 2, 0]}>
        <mesh position={[0, 2.12, 0]}><boxGeometry args={[1.66, 0.1, 0.12]} /><meshStandardMaterial color="#4b5966" metalness={0.5} /></mesh>
        <mesh position={[0, 2.32, 0]}><boxGeometry args={[1.6, 0.3, 0.05]} /><meshPhysicalMaterial color="#d8eef7" transparent opacity={0.22} roughness={0.08} /></mesh>
        {[-1, 1].map((s) => <group key={s} position={[s * 0.8, 0, 0]} rotation={[0, s * 1.15, 0]}>
          <mesh position={[-s * 0.39, 1.03, 0]}><boxGeometry args={[0.76, 2.04, 0.035]} /><meshPhysicalMaterial color="#cfe8f3" transparent opacity={0.3} roughness={0.05} /></mesh>
          <mesh position={[-s * 0.7, 1.0, 0.04]}><boxGeometry args={[0.03, 0.4, 0.03]} /><meshStandardMaterial color="#9aa7b1" metalness={0.8} /></mesh>
        </group>)}
      </group>;
    })}
  </group>;
}

// ---------------- Biển tên phòng (chữ 3D luôn quay về camera) ----------------
export function Sign({ text, color, position, size = 0.42, onClick }: { text: string; color: string; position: [number, number, number]; size?: number; onClick?: (e: ThreeEvent<MouseEvent>) => void }) {
  const w = text.length * size * 0.66 + size * 2.0;
  const g = useRef<THREE.Group>(null);
  const at = useMemo(() => new THREE.Vector3(...position), [position]);
  // Camera tới quá gần → ẩn biển (không che tầm nhìn khi đang xem phòng bên cạnh)
  useFrame(({ camera }) => { if (g.current) g.current.visible = camera.position.distanceTo(at) > 11; });
  return <Billboard position={position} lockX lockZ>
    <group ref={g} onClick={onClick}>
      <RoundedBox args={[w, size * 2, 0.08]} radius={size * 0.5} smoothness={4}><meshBasicMaterial color="#ffffff" /></RoundedBox>
      <mesh position={[-w / 2 + size * 0.8, 0, 0.05]}><circleGeometry args={[size * 0.28, 24]} /><meshBasicMaterial color={color} /></mesh>
      <Text font={FONT} fontSize={size} color="#1f4560" anchorX="left" anchorY="middle" position={[-w / 2 + size * 1.3, -size * 0.04, 0.06]} letterSpacing={0.03}>{text}</Text>
      <mesh position={[0, -size * 1.0, -0.01]}><boxGeometry args={[w - size, 0.05, 0.05]} /><meshBasicMaterial color={color} /></mesh>
    </group>
  </Billboard>;
}

// ---------------- Bàn nhóm 6 ghế + chỗ làm (màn hình) ----------------
/** Bàn dài 6 ghế như trên sơ đồ (trục dài theo z). Ghế đặt sẵn đủ 6 chỗ; người (agent / nhân viên) ngồi lên ghế. */
export function Table6({ x, z, top = "#f7f4ef" }: { x: number; z: number; top?: string }) {
  return <group position={[x, 0, z]}>
    <RoundedBox args={[TABLE_W, 0.06, TABLE_LEN]} radius={0.025} position={[0, 0.75, 0]} castShadow receiveShadow><meshStandardMaterial color={top} roughness={0.4} /></RoundedBox>
    {[-1, 1].map((s) => <mesh key={s} position={[0, 0.37, s * (TABLE_LEN / 2 - 0.25)]} castShadow><boxGeometry args={[TABLE_W - 0.2, 0.74, 0.06]} /><meshStandardMaterial color="#4a5560" metalness={0.4} roughness={0.5} /></mesh>)}
    <mesh position={[0, 0.2, 0]}><boxGeometry args={[0.06, 0.06, TABLE_LEN - 0.5]} /><meshStandardMaterial color="#4a5560" metalness={0.4} /></mesh>
    {TABLE_SEATS.map(([dx, dz, face], i) => <Prop key={i} name="chair-q" size={1.0} position={[dx * 1.02, 0, dz * 1.02]} rotation={face} />)}
  </group>;
}

/** Chỗ làm trên bàn trước mặt người ngồi: màn hình (biểu đồ chạy khi đang làm), bàn phím, cốc. */
export function Workspot({ x, z, face, color, screen }: { x: number; z: number; face: number; color: string; screen: "busy" | "idle" | "off" }) {
  const scr = useRef<THREE.MeshStandardMaterial>(null);
  const bars = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (scr.current) scr.current.emissiveIntensity = screen === "busy" ? 1.15 + Math.sin(t * 7 + x) * 0.12 : screen === "idle" ? 0.45 : 0;
    if (bars.current) bars.current.children.forEach((b, i) => { b.scale.y = screen === "busy" ? 0.35 + Math.abs(Math.sin(t * 2.4 + i * 1.3 + z)) * 0.65 : 0.3; });
  });
  // Người ngồi ở (x,z) nhìn theo `face` → đặt đồ trên bàn cách 0,5 m về phía trước
  return <group position={[x + Math.sin(face) * 0.5, 0.78, z + Math.cos(face) * 0.5]} rotation={[0, face, 0]}>
    <mesh position={[0, 0.1, 0.12]}><cylinderGeometry args={[0.02, 0.02, 0.2, 8]} /><meshStandardMaterial color="#2c3238" /></mesh>
    <RoundedBox args={[0.5, 0.31, 0.025]} radius={0.01} position={[0, 0.33, 0.12]} castShadow><meshStandardMaterial color="#1d2328" /></RoundedBox>
    <mesh position={[0, 0.33, 0.104]} rotation={[0, Math.PI, 0]}><planeGeometry args={[0.46, 0.27]} />
      <meshStandardMaterial ref={scr} color="#0f2033" emissive={screen === "busy" ? color : "#3c79b8"} emissiveIntensity={0.45} /></mesh>
    <group ref={bars} position={[0.15, 0.24, 0.1]} rotation={[0, Math.PI, 0]}>{[0, 1, 2, 3, 4].map((i) => <mesh key={i} position={[i * 0.07, 0.08, 0]} scale={[1, 0.3, 1]}><planeGeometry args={[0.04, 0.16]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={screen === "off" ? 0 : 0.75} /></mesh>)}</group>
    <mesh position={[0, 0.005, -0.12]}><boxGeometry args={[0.38, 0.015, 0.12]} /><meshStandardMaterial color="#e6e9ec" /></mesh>
    <mesh position={[-0.3, 0.05, -0.1]} castShadow><cylinderGeometry args={[0.035, 0.03, 0.09, 12]} /><meshStandardMaterial color={color} /></mesh>
  </group>;
}

/** Màn hình treo tường (TV phòng họp / LED sảnh) có chữ 3D. */
function WallScreen({ position, rotation = 0, w = 2.6, h = 1.5, title, sub, glow = "#3f7cc4" }: { position: [number, number, number]; rotation?: number; w?: number; h?: number; title: string; sub?: string; glow?: string }) {
  return <group position={position} rotation={[0, rotation, 0]}>
    <mesh castShadow><boxGeometry args={[w, h, 0.08]} /><meshStandardMaterial color="#111a22" /></mesh>
    <mesh position={[0, 0, 0.045]}><planeGeometry args={[w - 0.15, h - 0.15]} /><meshStandardMaterial color="#0a1b2a" emissive={glow} emissiveIntensity={0.55} /></mesh>
    <Text font={FONT} fontSize={Math.min(0.26, w / 12)} color="#ffffff" position={[0, sub ? 0.18 : 0, 0.06]} anchorX="center" anchorY="middle" maxWidth={w - 0.3} textAlign="center">{title}</Text>
    {sub && <Text font={FONT} fontSize={Math.min(0.17, w / 18)} color="#bcd9f5" position={[0, -0.22, 0.06]} anchorX="center" anchorY="middle" maxWidth={w - 0.3} textAlign="center">{sub}</Text>}
  </group>;
}

function Cabinet({ position, rotation = 0 }: { position: [number, number, number]; rotation?: number }) {
  return <group position={position} rotation={[0, rotation, 0]}>
    <RoundedBox args={[0.9, 1.3, 0.5]} radius={0.02} position={[0, 0.65, 0]} castShadow receiveShadow><meshStandardMaterial color="#cfd6dc" metalness={0.3} roughness={0.5} /></RoundedBox>
    {[0.3, 0.75, 1.15].map((y) => <mesh key={y} position={[0, y, 0.26]}><boxGeometry args={[0.3, 0.04, 0.02]} /><meshStandardMaterial color="#5f6f7a" /></mesh>)}
  </group>;
}

// ---------------- Các phòng theo sơ đồ ----------------
function Sales() {
  const r = roomById("sales").rect;
  return <group>
    <Prop name="bookcase-q" size={2.1} position={[r[0] + 0.5, 0, -14.5]} rotation={Math.PI / 2} />
    <Prop name="bookcase-q" size={2.1} position={[r[0] + 0.5, 0, -12]} rotation={Math.PI / 2} />
    <Prop name="plant" size={1.2} position={[-13.3, 0, -16.2]} /><Prop name="plant" size={1.2} position={[-7, 0, -16.2]} /><Prop name="plant" size={1.0} position={[-1.3, 0, -16.2]} />
  </group>;
}
function Admin() {
  const r = roomById("admin").rect;
  return <group>
    {[1, 2.1, 3.2].map((x) => <Cabinet key={x} position={[r[0] + x, 0, r[1] + 0.35]} />)}
    <Cabinet position={[r[2] - 0.6, 0, -15.5]} rotation={-Math.PI / 2} />
    <Prop name="plant" size={1.1} position={[r[2] - 0.7, 0, -11]} />
    <group position={[6.2, 0, r[1] + 0.5]}>
      <RoundedBox args={[0.8, 0.9, 0.6]} radius={0.04} position={[0, 0.45, 0]} castShadow><meshStandardMaterial color="#e4e8eb" /></RoundedBox>
      <mesh position={[0, 0.92, 0.05]}><boxGeometry args={[0.6, 0.06, 0.4]} /><meshStandardMaterial color="#9aa5ad" /></mesh>
    </group>
  </group>;
}
function Council({ onOpen }: { onOpen: () => void }) {
  const r = roomById("council").rect;
  return <group onClick={(e) => { e.stopPropagation(); onOpen(); }}>
    {/* Sàn phòng (vô hình) để bấm vào là mở Hội đồng Agent */}
    <mesh position={[(r[0] + r[2]) / 2, 0.05, (r[1] + r[3]) / 2]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[r[2] - r[0] - 0.3, r[3] - r[1] - 0.3]} /><meshBasicMaterial transparent opacity={0} depthWrite={false} /></mesh>
    <Prop name="plant" size={1.1} position={[r[2] - 0.6, 0, r[3] - 0.7]} />
  </group>;
}
function MeetingRoom({ id, label }: { id: string; label: string }) {
  const r = roomById(id).rect;
  return <group>
    <Prop name="plant" size={1.0} position={[r[0] + 0.6, 0, r[3] - 0.6]} />
  </group>;
}
function Tech() {
  const r = roomById("tech").rect;
  const leds = useRef<THREE.Group>(null);
  useFrame(({ clock }) => { leds.current?.children.forEach((m, i) => { ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(Math.sin(clock.elapsedTime * 3 + i * 1.7) > 0.2 ? "#22d3ee" : "#0e7490"); }); });
  return <group>
    {/* Tủ máy chủ, đèn nháy */}
    {[0, 0.75].map((dx) => <group key={dx} position={[r[0] + 0.5 + dx, 0, r[1] + 0.45]}>
      <RoundedBox args={[0.65, 2, 0.7]} radius={0.02} position={[0, 1, 0]} castShadow><meshStandardMaterial color="#1f2937" metalness={0.4} roughness={0.4} /></RoundedBox>
    </group>)}
    <group ref={leds}>{Array.from({ length: 16 }, (_, i) => <mesh key={i} position={[r[0] + 0.32 + (i % 2) * 0.75 + (i % 4 > 1 ? 0.1 : 0), 0.4 + Math.floor(i / 2) * 0.2, r[1] + 0.81]}><boxGeometry args={[0.05, 0.03, 0.01]} /><meshBasicMaterial color="#22d3ee" /></mesh>)}</group>
    <Prop name="plant" size={1.0} position={[r[2] - 0.5, 0, r[3] - 0.6]} />
  </group>;
}
function Director() {
  const r = roomById("director").rect;
  const deskX = -17.6, deskZ = -1.4;
  return <group>
    {/* Bàn giám đốc gỗ tối, quay mặt ra cửa (phía đông, góc trên tường phải); ghế giám đốc sau bàn */}
    <group position={[deskX, 0, deskZ]} rotation={[0, Math.PI / 2, 0]}>
      <RoundedBox args={[2.2, 0.08, 1.0]} radius={0.03} position={[0, 0.76, 0]} castShadow receiveShadow><meshStandardMaterial color="#4a2f22" roughness={0.35} /></RoundedBox>
      <mesh position={[0, 0.38, 0.45]} castShadow><boxGeometry args={[2.1, 0.76, 0.06]} /><meshStandardMaterial color="#3a251b" /></mesh>
      <mesh position={[0.7, 0.38, 0.05]} castShadow><boxGeometry args={[0.6, 0.76, 0.7]} /><meshStandardMaterial color="#3a251b" /></mesh>
      <Workspot x={-0.3} z={-0.85} face={0} color="#b45309" screen="idle" />
      <Prop name="chair-q" size={1.15} position={[-0.3, 0, -0.95]} rotation={0} />
      <group position={[0, 0.84, 0.42]}>
        <mesh><boxGeometry args={[0.6, 0.14, 0.04]} /><meshStandardMaterial color="#b45309" /></mesh>
        <Text font={FONT} fontSize={0.08} color="#ffffff" position={[0, 0, 0.025]} anchorX="center" anchorY="middle">GIÁM ĐỐC</Text>
      </group>
    </group>
    {/* 2 ghế khách trước bàn, quay về phía bàn */}
    <Prop name="chair-q" size={1.0} position={[deskX + 1.25, 0, deskZ - 0.5]} rotation={-Math.PI / 2} />
    <Prop name="chair-q" size={1.0} position={[deskX + 1.25, 0, deskZ + 0.5]} rotation={-Math.PI / 2} />
    {/* Sau lưng bàn (tường tây): kệ sách ở giữa, 2 tủ hồ sơ 2 bên, cây góc */}
    <Prop name="bookcase-q" size={2.1} position={[r[0] + 0.4, 0, deskZ]} rotation={Math.PI / 2} />
    <Cabinet position={[r[0] + 0.3, 0, deskZ - 1.6]} rotation={Math.PI / 2} />
    <Cabinet position={[r[0] + 0.3, 0, deskZ + 1.6]} rotation={Math.PI / 2} />
    <Prop name="plant" size={1.1} position={[r[0] + 0.5, 0, r[1] + 0.5]} />
    {/* Góc tiếp khách phía nam */}
    <Prop name="sofa" size={2.2} position={[-17.5, 0, r[3] - 0.9]} rotation={Math.PI} />
    <Prop name="table-round" size={0.8} position={[-17.5, 0, r[3] - 2.1]} />
    <Prop name="plant" size={1.0} position={[r[2] - 0.5, 0, r[3] - 0.5]} />
  </group>;
}
/** Logo TAKI GROUP (ảnh gốc 2985×1553, nền trong suốt) — cắt sát phần chữ + biểu tượng. */
function useLogo() {
  const tex = useTexture("/office3d/taki-group-logo.png");
  return useMemo(() => {
    const t = tex.clone();
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    // Vùng có nội dung ≈ x 395–2727, y 529–983 (tính từ trên xuống)
    t.repeat.set((2727 - 395) / 2985, (983 - 529) / 1553);
    t.offset.set(395 / 2985, 1 - 983 / 1553);
    t.needsUpdate = true;
    return t;
  }, [tex]);
}
const LOGO_ASPECT = (2727 - 395) / (983 - 529);

/** Tường đặc sau quầy lễ tân: ốp gỗ phần dưới, dải nền sáng phía trên mang logo TAKI GROUP thật. Mặt trước quay về cửa ra vào (phía đông). */
function LogoWall({ x, z0, z1 }: { x: number; z0: number; z1: number }) {
  const len = z1 - z0, cz = (z0 + z1) / 2, H = 3.4;
  const logo = useLogo();
  const lw = Math.min(len - 0.6, 4.4), lh = lw / LOGO_ASPECT;
  return <group position={[x, 0, cz]} rotation={[0, Math.PI / 2, 0]}>
    <mesh position={[0, H / 2, 0]} castShadow receiveShadow><boxGeometry args={[len, H, 0.3]} /><meshStandardMaterial color="#eef1f3" roughness={0.6} /></mesh>
    {Array.from({ length: Math.floor(len / 0.5) }, (_, i) => <mesh key={i} position={[-len / 2 + 0.25 + i * 0.5, 0.95, 0.165]}><boxGeometry args={[0.44, 1.8, 0.03]} /><meshStandardMaterial color={i % 2 ? "#8a6a4f" : "#7d5f46"} roughness={0.7} /></mesh>)}
    <mesh position={[0, 2.62, 0.152]}><planeGeometry args={[len, 1.56]} /><meshStandardMaterial color="#f8fafc" roughness={0.4} /></mesh>
    <mesh position={[0, 1.86, 0.17]}><boxGeometry args={[len, 0.05, 0.04]} /><meshStandardMaterial color="#1aa7e8" emissive="#1aa7e8" emissiveIntensity={0.4} /></mesh>
    <mesh position={[0, 2.66, 0.16]}><planeGeometry args={[lw, lh]} /><meshBasicMaterial map={logo} transparent toneMapped={false} /></mesh>
  </group>;
}

function Lobby({ stats }: { stats: string }) {
  // Quầy lễ tân hình chữ U đúng ô "Bàn lễ tân" trên sơ đồ, mở về phía tây (nhân viên đứng trong)
  const [x0, z0, x1, z1] = [9.8, -4.3, 14.3, 1.4];
  const counter = (x: number, z: number, w: number, d: number, k: string) => <RoundedBox key={k} args={[w, 1.08, d]} radius={0.05} position={[x, 0.54, z]} castShadow receiveShadow>
    <meshStandardMaterial color="#f8fafb" roughness={0.3} /></RoundedBox>;
  return <group>
    {counter(x1 - 0.25, (z0 + z1) / 2, 0.5, z1 - z0, "e")}
    {counter((x0 + x1) / 2 + 0.6, z0 + 0.25, x1 - x0 - 1.2, 0.5, "n")}
    {counter((x0 + x1) / 2 + 0.6, z1 - 0.25, x1 - x0 - 1.2, 0.5, "s")}
    <mesh position={[x1 - 0.25, 1.1, (z0 + z1) / 2]}><boxGeometry args={[0.55, 0.04, z1 - z0]} /><meshStandardMaterial color="#32afc9" emissive="#32afc9" emissiveIntensity={0.6} /></mesh>
    <group position={[x1 + 0.27, 0.6, (z0 + z1) / 2]} rotation={[0, Math.PI / 2, 0]}>
      <Text font={FONT} fontSize={0.2} color="#1f4560" anchorX="center" anchorY="middle">LỄ TÂN · NGÂN NGUYỆT</Text>
      <Text font={FONT} fontSize={0.11} color="#32afc9" position={[0, -0.22, 0]} anchorX="center" anchorY="middle">ĐIỀU PHỐI ĐỘI AGENT</Text>
      <Text font={FONT} fontSize={0.09} color="#4a6b82" position={[0, -0.38, 0]} anchorX="center" anchorY="middle">{stats}</Text>
    </group>
    {/* Tường sau quầy lễ tân + logo Công ty TAKI Group (quay về cửa ra vào phía đông) */}
    <LogoWall x={9.25} z0={z0 - 0.1} z1={z1 + 0.1} />
    <Prop name="plant" size={1.3} position={[19.3, 0, -4]} /><Prop name="plant" size={1.3} position={[19.3, 0, 3]} />
    <Prop name="couch" size={2.6} position={[16.5, 0, 2.7]} rotation={Math.PI} />
    <Prop name="table-round" size={0.9} position={[16.5, 0, 1.5]} />
    {/* Cửa ra vào chính (tường đông): khung nhôm, mái hắt, 2 cánh kính trượt mở sang 2 bên, biển "CỬA RA VÀO" */}
    <group position={[20, 0, (MAIN_DOOR[0] + MAIN_DOOR[1]) / 2]}>
      <mesh position={[0, 2.7, 0]} castShadow><boxGeometry args={[0.32, 0.8, MAIN_DOOR[1] - MAIN_DOOR[0] + 0.3]} /><meshStandardMaterial color="#4b5966" metalness={0.5} /></mesh>
      <mesh position={[0.9, 2.45, 0]} castShadow><boxGeometry args={[1.8, 0.08, MAIN_DOOR[1] - MAIN_DOOR[0] + 1]} /><meshStandardMaterial color="#e9eef1" /></mesh>
      {[-1, 1].map((s) => <mesh key={s} position={[-0.05, 1.15, s * ((MAIN_DOOR[1] - MAIN_DOOR[0]) / 2 - 0.25)]}><boxGeometry args={[0.04, 2.3, 0.75]} /><meshPhysicalMaterial color="#cfe8f3" transparent opacity={0.3} roughness={0.05} /></mesh>)}
      <group position={[0.18, 2.7, 0]} rotation={[0, Math.PI / 2, 0]}><Text font={FONT} fontSize={0.22} color="#ffffff" anchorX="center" anchorY="middle">CỬA RA VÀO</Text></group>
    </group>
    {/* Thảm cửa ra vào chính */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[19.2, 0.025, (MAIN_DOOR[0] + MAIN_DOOR[1]) / 2]}><planeGeometry args={[1.4, MAIN_DOOR[1] - MAIN_DOOR[0]]} /><meshStandardMaterial color="#334155" /></mesh>
  </group>;
}
/** Hội trường: sân khấu + màn chiếu lớn + các dãy ghế (dựng bằng khối, gộp chung hình học để nhẹ). */
function Hall({ id, title }: { id: string; title: string }) {
  const r = roomById(id).rect;
  const cz = (r[1] + r[3]) / 2;
  const width = r[3] - r[1]; // chiều rộng (bắc–nam); chiều dài là đông–tây
  const chairs = useRef<THREE.InstancedMesh>(null);
  const backs = useRef<THREE.InstancedMesh>(null);
  // Sân khấu + màn chiếu ở TƯỜNG HẸP bên trái (phía tây); các dãy ghế xếp theo chiều dài, nhìn về phía tây.
  const rows = Math.floor((r[2] - r[0] - 6) / 1.1), cols = 8;
  useEffect(() => {
    const m = new THREE.Object3D();
    let i = 0;
    for (let rI = 0; rI < rows; rI++) for (let c = 0; c < cols; c++) {
      const x = r[0] + 4.6 + rI * 1.1;
      const z = cz + (c - (cols - 1) / 2) * 0.95 + (c >= cols / 2 ? 0.55 : -0.55); // lối đi giữa
      m.position.set(x, 0.45, z); m.rotation.set(0, 0, 0); m.scale.set(0.5, 0.08, 0.5); m.updateMatrix(); chairs.current!.setMatrixAt(i, m.matrix);
      m.position.set(x + 0.22, 0.75, z); m.scale.set(0.06, 0.55, 0.5); m.updateMatrix(); backs.current!.setMatrixAt(i, m.matrix); // lưng ghế phía đông
      i++;
    }
    chairs.current!.instanceMatrix.needsUpdate = true; backs.current!.instanceMatrix.needsUpdate = true;
    // Khung bao phải tính lại theo vị trí ghế, không thì cả dãy bị cắt khỏi khung nhìn khi camera không hướng về gốc toạ độ
    chairs.current!.computeBoundingSphere(); backs.current!.computeBoundingSphere();
  }, [r, cz, rows]);
  return <group>
    <RoundedBox args={[2.4, 0.45, width - 1.6]} radius={0.05} position={[r[0] + 1.4, 0.22, cz]} castShadow receiveShadow><meshStandardMaterial color="#3f2a2e" roughness={0.6} /></RoundedBox>
    <mesh position={[r[0] + 1.6, 0.95, cz]} castShadow><boxGeometry args={[0.5, 1.0, 0.7]} /><meshStandardMaterial color="#5b4636" /></mesh>
    <WallScreen position={[r[0] + 0.18, 2.25, cz]} rotation={Math.PI / 2} w={Math.min(7, width - 2.2)} h={2.4} title={title} sub="Sự kiện · Đào tạo · Workshop" glow="#be123c" />
    <instancedMesh ref={chairs} args={[undefined, undefined, rows * cols]} castShadow><boxGeometry /><meshStandardMaterial color="#1e3a5f" /></instancedMesh>
    <instancedMesh ref={backs} args={[undefined, undefined, rows * cols]} castShadow><boxGeometry /><meshStandardMaterial color="#1e3a5f" /></instancedMesh>
    <Prop name="plant" size={1.2} position={[r[0] + 0.7, 0, r[1] + 0.7]} /><Prop name="plant" size={1.2} position={[r[0] + 0.7, 0, r[3] - 0.7]} />
  </group>;
}

export function Building({ night, stats, onOpenCouncil }: { night: boolean; stats: string; onOpenCouncil: () => void }) {
  return <group>
    <Floors />
    {EXT_WALLS.map((w, i) => <ExteriorWall key={i} w={w} night={night} />)}
    {PARTITIONS.map((p, i) => <Partition key={i} seg={p.seg} doors={p.doors} />)}
    {TABLES.map((t) => <Table6 key={t.id} x={t.x} z={t.z} top={t.room === "council" || t.room.startsWith("meet") ? "#3d2f26" : "#f7f4ef"} />)}
    {STAFF.map((s) => { const t = TABLES.find((x) => x.id === s.table)!; const [dx, dz, face] = TABLE_SEATS[s.seat]; return <Workspot key={`${s.table}${s.seat}`} x={t.x + dx} z={t.z + dz} face={face} color="#64748b" screen="idle" />; })}
    <Sales /><Admin /><Council onOpen={onOpenCouncil} /><Director /><Tech /><Lobby stats={stats} />
    <MeetingRoom id="meet2" label="PHÒNG HỌP 2" /><MeetingRoom id="meet3" label="PHÒNG HỌP 3" />
    <Hall id="hall1" title="HỘI TRƯỜNG 1" /><Hall id="hall2" title="HỘI TRƯỜNG 2" />
    {ROOMS.map((r) => { const [cx, cz] = roomCenter(r); return <Sign key={r.id} text={r.name} color={r.color} position={[cx, WALL_H + 0.9, cz]} size={0.34} />; })}
  </group>;
}
