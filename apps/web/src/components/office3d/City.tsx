import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { FONT } from "./Building";
import { Billboard, Text } from "@react-three/drei";

/**
 * Thành phố Hà Nội quanh toà văn phòng — dựng hoàn toàn bằng khối (không tải ảnh / mô hình ngoài):
 * phố nhà ống nhiều màu, cây xanh ven đường, đường + vỉa hè, Hồ Gươm có Tháp Rùa + cầu Thê Húc đỏ, sông Hồng với cầu Long Biên,
 * Lotte Center, Keangnam Landmark 72, Cột cờ Hà Nội. Ban đêm: cửa sổ sáng đèn, đèn đường.
 */
const rand = (seed: number) => { const x = Math.sin(seed * 127.1) * 43758.5453; return x - Math.floor(x); };
const FACADES = ["#f3d27a", "#f6e3b4", "#f2b8a2", "#e9c46a", "#f4f1de", "#d9a5b3", "#a8d5ba", "#f7c59f", "#e8d5b7", "#cfe1ef"];

type Box = { x: number; z: number; w: number; d: number; h: number; color: string; rot: number };

/** Nhà ống: mặt tiền hẹp 4–5 m, sâu, cao 3–7 tầng, sát nhau theo dãy phố. */
function tubeHouses(): Box[] {
  const out: Box[] = [];
  let seed = 1;
  const street = (x0: number, z0: number, dir: [number, number], count: number, face: number) => {
    for (let i = 0; i < count; i++) {
      const w = 4 + rand(seed++) * 1.2;
      const h = 9 + Math.floor(rand(seed++) * 5) * 3.2;
      const x = x0 + dir[0] * i * 5.2, z = z0 + dir[1] * i * 5.2;
      out.push({ x, z, w, d: 12, h, color: FACADES[Math.floor(rand(seed++) * FACADES.length)], rot: face });
    }
  };
  // 4 dãy phố bao quanh khu đất, quay mặt về phía toà nhà
  street(-40, -42, [1, 0], 16, 0);
  street(-40, 42, [1, 0], 16, Math.PI);
  street(-47, -26, [0, 1], 11, Math.PI / 2);
  street(47, -26, [0, 1], 11, -Math.PI / 2);
  // Vành ngoài thưa hơn, cao hơn
  for (let i = 0; i < 90; i++) {
    const a = rand(seed++) * Math.PI * 2, r = 70 + rand(seed++) * 70;
    out.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, w: 6 + rand(seed++) * 10, d: 6 + rand(seed++) * 10, h: 10 + rand(seed++) * 35, color: FACADES[Math.floor(rand(seed++) * FACADES.length)], rot: rand(seed++) * Math.PI });
  }
  return out.filter((b) => !(b.x > 30 && b.x < 140 && b.z > 40 && b.z < 120)); // chừa chỗ Hồ Gươm
}

function Houses({ night }: { night: boolean }) {
  const boxes = useMemo(tubeHouses, []);
  const body = useRef<THREE.InstancedMesh>(null);
  const roof = useRef<THREE.InstancedMesh>(null);
  const win = useRef<THREE.InstancedMesh>(null);
  const winCount = useMemo(() => boxes.reduce((n, b) => n + Math.floor(b.h / 3.2) * 2, 0), [boxes]);
  useLayoutEffect(() => {
    const m = new THREE.Object3D();
    const c = new THREE.Color();
    let wi = 0;
    boxes.forEach((b, i) => {
      m.position.set(b.x, b.h / 2, b.z); m.rotation.set(0, b.rot, 0); m.scale.set(b.w, b.h, b.d); m.updateMatrix();
      body.current!.setMatrixAt(i, m.matrix); body.current!.setColorAt(i, c.set(b.color));
      m.position.set(b.x, b.h + 0.3, b.z); m.scale.set(b.w + 0.4, 0.6, b.d + 0.4); m.updateMatrix();
      roof.current!.setMatrixAt(i, m.matrix); roof.current!.setColorAt(i, c.set(i % 3 ? "#8c5a44" : "#6d7b86"));
      // Cửa sổ / ban công trên mặt tiền (phía +z cục bộ)
      const floors = Math.floor(b.h / 3.2);
      for (let f = 0; f < floors; f++) for (let k = 0; k < 2; k++) {
        const lx = (k - 0.5) * b.w * 0.45, ly = 2 + f * 3.2, lz = b.d / 2 + 0.05;
        const v = new THREE.Vector3(lx, ly, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), b.rot);
        m.position.set(b.x + v.x, v.y, b.z + v.z); m.rotation.set(0, b.rot, 0); m.scale.set(b.w * 0.32, 1.5, 0.1); m.updateMatrix();
        win.current!.setMatrixAt(wi, m.matrix);
        const lit = rand(wi * 3.7) > (night ? 0.35 : 2);
        win.current!.setColorAt(wi, c.set(lit ? "#ffd27a" : night ? "#1d2836" : "#5d7a91"));
        wi++;
      }
    });
    [body, roof, win].forEach((r) => { r.current!.instanceMatrix.needsUpdate = true; if (r.current!.instanceColor) r.current!.instanceColor.needsUpdate = true; r.current!.computeBoundingSphere(); });
  }, [boxes, night]);
  return <group>
    <instancedMesh ref={body} args={[undefined, undefined, boxes.length]} castShadow receiveShadow><boxGeometry /><meshStandardMaterial roughness={0.85} /></instancedMesh>
    <instancedMesh ref={roof} args={[undefined, undefined, boxes.length]}><boxGeometry /><meshStandardMaterial roughness={0.9} /></instancedMesh>
    <instancedMesh ref={win} args={[undefined, undefined, winCount]}><boxGeometry /><meshStandardMaterial emissive={night ? "#ffb347" : "#000000"} emissiveIntensity={night ? 0.9 : 0} roughness={0.3} /></instancedMesh>
  </group>;
}

function Trees() {
  const spots = useMemo(() => {
    const s: [number, number, number][] = [];
    for (let i = -44; i <= 44; i += 6) { s.push([i, -27, 1 + rand(i) * 0.4]); s.push([i, 27, 1 + rand(i + 9) * 0.4]); }
    for (let j = -22; j <= 22; j += 6) { s.push([-31, j, 1 + rand(j) * 0.4]); s.push([31, j, 1 + rand(j + 5) * 0.4]); }
    return s;
  }, []);
  const crown = useRef<THREE.InstancedMesh>(null);
  const trunk = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = new THREE.Object3D();
    spots.forEach(([x, z, k], i) => {
      m.position.set(x, 3.2 * k, z); m.scale.setScalar(1.6 * k); m.updateMatrix(); crown.current!.setMatrixAt(i, m.matrix);
      m.position.set(x, 1.1 * k, z); m.scale.set(0.3, 2.2 * k, 0.3); m.updateMatrix(); trunk.current!.setMatrixAt(i, m.matrix);
    });
    crown.current!.instanceMatrix.needsUpdate = true; trunk.current!.instanceMatrix.needsUpdate = true;
    crown.current!.computeBoundingSphere(); trunk.current!.computeBoundingSphere();
  }, [spots]);
  return <group>
    <instancedMesh ref={crown} args={[undefined, undefined, spots.length]} castShadow><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial color="#4f9a5c" roughness={0.9} flatShading /></instancedMesh>
    <instancedMesh ref={trunk} args={[undefined, undefined, spots.length]}><cylinderGeometry args={[0.5, 0.6, 1, 8]} /><meshStandardMaterial color="#6b4b35" /></instancedMesh>
  </group>;
}

function Ground({ night }: { night: boolean }) {
  return <group>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.52, 0]} receiveShadow><circleGeometry args={[420, 64]} /><meshStandardMaterial color={night ? "#1d2a24" : "#9cc29a"} roughness={1} /></mesh>
    {/* Đường bao quanh khu đất + vạch kẻ */}
    {[[0, -31, 100, 7], [0, 31, 100, 7], [-36, 0, 7, 69], [36, 0, 7, 69]].map(([x, z, w, d], i) => <group key={i}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[x, -0.49, z]} receiveShadow><planeGeometry args={[w, d]} /><meshStandardMaterial color={night ? "#2a2f35" : "#5b6168"} roughness={0.95} /></mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[x, -0.48, z]}><planeGeometry args={[w > d ? w : 0.18, w > d ? 0.18 : d]} /><meshBasicMaterial color="#f5f1e1" /></mesh>
    </group>)}
    {/* Sân toà nhà + vỉa hè */}
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.495, 0]} receiveShadow><planeGeometry args={[64, 54]} /><meshStandardMaterial color={night ? "#3a4148" : "#d7dcd8"} roughness={0.9} /></mesh>
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.49, 0]} receiveShadow><planeGeometry args={[48, 36]} /><meshStandardMaterial color={night ? "#24392b" : "#8fc48a"} roughness={1} /></mesh>
  </group>;
}

/** Hồ Gươm: mặt hồ, Tháp Rùa trên gò nhỏ, cầu Thê Húc đỏ cong dẫn ra đền Ngọc Sơn. */
function HoGuom({ night }: { night: boolean }) {
  return <group position={[78, -0.45, 78]} rotation={[0, -0.5, 0]}>
    <mesh rotation={[-Math.PI / 2, 0, 0]} scale={[1, 1.6, 1]}><circleGeometry args={[26, 48]} /><meshStandardMaterial color={night ? "#1c3b4a" : "#5aa6a6"} roughness={0.15} metalness={0.2} /></mesh>
    {/* Tháp Rùa */}
    <group position={[2, 0, 4]}>
      <mesh position={[0, 0.4, 0]}><cylinderGeometry args={[3.2, 3.6, 0.8, 20]} /><meshStandardMaterial color="#6d8f4e" /></mesh>
      {[[3.0, 2.3, 0.8], [2.3, 1.9, 2.8], [1.6, 1.5, 4.5]].map(([w, h, y], i) => <group key={i}>
        <mesh position={[0, y + h / 2, 0]} castShadow><boxGeometry args={[w, h, w * 0.75]} /><meshStandardMaterial color="#d8cfb4" roughness={0.9} /></mesh>
        <mesh position={[0, y + h + 0.1, 0]}><boxGeometry args={[w + 0.5, 0.25, w * 0.75 + 0.5]} /><meshStandardMaterial color="#7a4b38" /></mesh>
      </group>)}
      <mesh position={[0, 6.6, 0]}><coneGeometry args={[0.5, 1.2, 4]} /><meshStandardMaterial color="#7a4b38" /></mesh>
    </group>
    {/* Cầu Thê Húc: các nhịp cong màu đỏ son */}
    <group position={[-18, 0, -26]} rotation={[0, 0.4, 0]}>
      {Array.from({ length: 14 }, (_, i) => {
        const t = i / 13, y = Math.sin(t * Math.PI) * 2.2;
        return <mesh key={i} position={[0, 0.8 + y, i * 1.2]} castShadow><boxGeometry args={[2.4, 0.3, 1.25]} /><meshStandardMaterial color="#c8312a" emissive={night ? "#c8312a" : "#000"} emissiveIntensity={night ? 0.5 : 0} /></mesh>;
      })}
      <mesh position={[0, 3, 17.5]}><boxGeometry args={[4.6, 4, 4.6]} /><meshStandardMaterial color="#d8c9a3" /></mesh>
      <mesh position={[0, 5.4, 17.5]}><coneGeometry args={[3.9, 1.6, 4]} /><meshStandardMaterial color="#7a4b38" /></mesh>
    </group>
    <Billboard position={[0, 12, 0]}><Text font={FONT} fontSize={3} color={night ? "#e8f4ff" : "#21536b"} anchorX="center">HỒ GƯƠM</Text></Billboard>
  </group>;
}

/** Sông Hồng + cầu Long Biên (dàn thép chữ X màu nâu đỏ). */
function LongBien() {
  return <group position={[-60, -0.45, -150]} rotation={[0, 0.25, 0]}>
    <mesh rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[520, 60]} /><meshStandardMaterial color="#b08a62" roughness={0.6} /></mesh>
    {Array.from({ length: 12 }, (_, i) => <group key={i} position={[-110 + i * 20, 0, 0]}>
      <mesh position={[0, 4, 0]}><boxGeometry args={[20, 0.6, 7]} /><meshStandardMaterial color="#5c4033" /></mesh>
      {[-3.4, 3.4].map((z) => <group key={z}>
        <mesh position={[0, 7.5, z]} rotation={[0, 0, 0.6]}><boxGeometry args={[13, 0.35, 0.35]} /><meshStandardMaterial color="#7b3f2a" /></mesh>
        <mesh position={[0, 7.5, z]} rotation={[0, 0, -0.6]}><boxGeometry args={[13, 0.35, 0.35]} /><meshStandardMaterial color="#7b3f2a" /></mesh>
        <mesh position={[0, 11, z]}><boxGeometry args={[20, 0.4, 0.4]} /><meshStandardMaterial color="#7b3f2a" /></mesh>
      </group>)}
      <mesh position={[10, 1.8, 0]}><cylinderGeometry args={[1.4, 1.8, 4.2, 10]} /><meshStandardMaterial color="#8a7c6c" /></mesh>
    </group>)}
    <Billboard position={[0, 18, 0]}><Text font={FONT} fontSize={5} color="#5c4033" anchorX="center">CẦU LONG BIÊN</Text></Billboard>
  </group>;
}

function Tower({ position, h, w, top, color, label, night }: { position: [number, number, number]; h: number; w: number; top: "slant" | "round"; color: string; label: string; night: boolean }) {
  return <group position={position}>
    <mesh position={[0, h / 2, 0]} castShadow><boxGeometry args={[w, h, w]} /><meshStandardMaterial color={color} metalness={0.4} roughness={0.25} emissive={night ? "#3d6a9c" : "#000"} emissiveIntensity={night ? 0.35 : 0} /></mesh>
    {/* Sọc kính theo tầng */}
    {Array.from({ length: Math.floor(h / 6) }, (_, i) => <mesh key={i} position={[0, 3 + i * 6, 0]}><boxGeometry args={[w + 0.15, 0.25, w + 0.15]} /><meshStandardMaterial color={night ? "#9fc6ff" : "#dfe8ee"} emissive={night ? "#9fc6ff" : "#000"} emissiveIntensity={night ? 0.6 : 0} /></mesh>)}
    {top === "slant"
      ? <mesh position={[0, h + w * 0.35, 0]} rotation={[0, 0, 0.45]}><boxGeometry args={[w * 0.9, w * 0.9, w]} /><meshStandardMaterial color={color} metalness={0.5} roughness={0.2} /></mesh>
      : <mesh position={[0, h, 0]}><sphereGeometry args={[w * 0.55, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2]} /><meshStandardMaterial color={color} metalness={0.5} roughness={0.2} /></mesh>}
    <Billboard position={[0, h + w + 7, 0]}><Text font={FONT} fontSize={5.5} color={night ? "#e8f4ff" : "#2c4a63"} anchorX="center">{label}</Text></Billboard>
  </group>;
}

/** Cột cờ Hà Nội: 3 tầng đế vuông + thân lục giác + lá cờ đỏ sao vàng bay. */
function CotCo() {
  const flag = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => { if (flag.current) flag.current.rotation.y = Math.sin(clock.elapsedTime * 2) * 0.15; });
  return <group position={[-95, -0.5, 60]}>
    {[[16, 3], [11, 3], [7, 3]].map(([w, h], i) => <mesh key={i} position={[0, h / 2 + i * 3, 0]} castShadow><boxGeometry args={[w, h, w]} /><meshStandardMaterial color="#c9b48f" roughness={0.9} /></mesh>)}
    <mesh position={[0, 22, 0]} castShadow><cylinderGeometry args={[2.2, 2.8, 26, 6]} /><meshStandardMaterial color="#d7c49e" /></mesh>
    <mesh position={[0, 36, 0]}><cylinderGeometry args={[3, 3, 2, 6]} /><meshStandardMaterial color="#c9b48f" /></mesh>
    <mesh position={[0, 42, 0]}><cylinderGeometry args={[0.15, 0.15, 12, 8]} /><meshStandardMaterial color="#888" /></mesh>
    <mesh ref={flag} position={[2.6, 46, 0]}><planeGeometry args={[5, 3.3]} /><meshStandardMaterial color="#da251d" side={THREE.DoubleSide} /></mesh>
    <Billboard position={[0, 55, 0]}><Text font={FONT} fontSize={4} color="#2c4a63" anchorX="center">CỘT CỜ HÀ NỘI</Text></Billboard>
  </group>;
}

export function City({ night }: { night: boolean }) {
  return <group>
    <Ground night={night} />
    <Houses night={night} />
    <Trees />
    <HoGuom night={night} />
    <LongBien />
    <CotCo />
    <Tower position={[-150, -0.5, -40]} h={95} w={13} top="slant" color="#8fb3c9" label="LOTTE CENTER" night={night} />
    <Tower position={[-120, -0.5, -95]} h={120} w={12} top="round" color="#a7b8c4" label="KEANGNAM 72" night={night} />
    <Tower position={[-104, -0.5, -110]} h={70} w={10} top="round" color="#a7b8c4" label="" night={night} />
    <Tower position={[130, -0.5, -70]} h={55} w={14} top="round" color="#b9c9d3" label="" night={night} />
  </group>;
}
