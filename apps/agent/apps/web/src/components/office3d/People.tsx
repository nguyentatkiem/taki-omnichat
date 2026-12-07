import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useAnimations, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { Status } from "./shared";

/**
 * Nhân viên văn phòng 3D: bộ "Ultimate Animated Character Pack" của Quaternius (CC0) — 3 nam, 4 nữ, chung khung xương HumanArmature,
 * hoạt ảnh Idle / Sitting / Standing / Walk / Clapping. Mọi người đều da sáng + đồ công sở (đổi màu vật liệu lúc nạp):
 * sơ mi trắng / xanh nhạt / hồng nhạt, quần âu tối, vest / áo khoác navy · xám than, váy công sở; bỏ kiểu áo ba lỗ.
 */
export const PEOPLE = ["man-suit", "woman-office", "man-shirt", "woman-dress", "man-casual", "woman-casual"] as const;
export type PersonKind = typeof PEOPLE[number];
const url = (k: PersonKind) => `/office3d/people/${k}.glb`;
const HEIGHT = 1.72; // mét
PEOPLE.forEach((k) => useGLTF.preload(url(k)));

/** Mỗi agent luôn là cùng 1 người (theo thứ tự bàn), xen kẽ nam / nữ. */
export const personFor = (index: number): PersonKind => PEOPLE[index % PEOPLE.length];

// Bảng màu công sở (sRGB). `look` chọn 1 tổ hợp cố định cho mỗi người → đa dạng nhưng luôn chỉn chu.
const SKIN = ["#f2d0b8", "#ecc3a6", "#f6dac6", "#e9bd9d"];
const SHIRT = ["#f8fafc", "#dbeafe", "#f1f5f9", "#fce7f3", "#e0f2fe"];
const PANTS = ["#1f2937", "#111827", "#273449", "#2d2a32"];
const JACKET = ["#1e2a44", "#2b2f36", "#3b4252", "#25324d"];
const DRESS = ["#1e2a44", "#2b2f36", "#5b1f2e"];
function officeColor(name: string, look: number): string | null {
  const pick = (a: string[], k = 0) => a[(look + k) % a.length];
  if (name === "Skin") return pick(SKIN);
  if (name === "Shirt") return pick(SHIRT, 1);
  if (name === "Pants") return pick(PANTS, 2);
  if (name === "Jacket" || name === "LightJacket") return pick(JACKET, 3);
  if (name === "Dress") return pick(DRESS);
  if (name === "Shoes" || name === "Socks") return "#1a1a1a";
  return null;
}

function usePerson(kind: PersonKind, look = 0) {
  const { scene, animations } = useGLTF(url(kind));
  return useMemo(() => {
    const root = cloneSkinned(scene) as THREE.Group;
    const box = new THREE.Box3().setFromObject(scene);
    root.scale.setScalar(HEIGHT / Math.max(0.001, box.max.y - box.min.y));
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.frustumCulled = false; // xương di chuyển ra ngoài khung bao gốc khi ngồi
      const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((mt) => {
        const c = (mt as THREE.MeshStandardMaterial).clone();
        const col = officeColor(c.name, look);
        if (col) { c.color.set(col); if (c.name !== "Skin") c.map = null; }
        c.roughness = Math.max(0.55, c.roughness ?? 0.8);
        return c;
      });
      m.material = Array.isArray(m.material) ? mats : mats[0];
    });
    const clip = (suffix: string) => animations.find((a) => a.name.endsWith(`_${suffix}`) || a.name.endsWith(`|${suffix}`))?.name;
    return {
      root, animations, clip,
    };
  }, [scene, animations, look]);
}

export type Pose = "sit" | "type" | "stand" | "raise" | "clap" | "walk";
/** Trạng thái agent → tư thế. `done` = vừa xong việc (vỗ tay vài giây). */
export function poseOf(status: Status, selected: boolean, done: boolean): Pose {
  if (done) return "clap";
  if (selected) return "stand";
  if (status === "busy") return "type";
  if (status === "waiting") return "raise";
  return "sit";
}

type PersonProps = { kind: PersonKind; look?: number; pose: Pose; lookAt?: THREE.Vector3 | null; phase?: number };
export function Person(props: PersonProps) {
  const p = usePerson(props.kind, props.look ?? 0);
  // Bộ chạy hoạt ảnh (useAnimations) gắn cứng vào bộ xương lúc tạo. Mô hình được nhân bản lại (đổi kiểu người / màu, nạp lại code)
  // thì PHẢI tạo bộ chạy mới theo — không thì hoạt ảnh vẫn chạy trên bộ xương cũ, nhân vật mới đứng im tư thế gốc.
  return <AnimatedPerson key={p.root.uuid} p={p} {...props} />;
}

function AnimatedPerson({ p, pose, lookAt, phase = 0 }: PersonProps & { p: ReturnType<typeof usePerson> }) {
  const group = useRef<THREE.Group>(null);
  const { actions } = useAnimations(p.animations, group);
  const name = p.clip(pose === "type" || pose === "sit" ? "Sitting" : pose === "clap" ? "Clapping" : pose === "walk" ? "Walk" : "Idle");
  useEffect(() => {
    const a = name ? actions[name] : undefined;
    if (!a) return;
    a.reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.35).play();
    a.time = (phase * 7.31) % a.getClip().duration; // lệch pha: không ai cử động y hệt ai
    return () => void a.fadeOut(0.35);
  }, [actions, name, phase]);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  // Chỉ dùng đúng hoạt ảnh gốc của nhân vật — KHÔNG chỉnh tay vào xương: xoay cộng thêm bị dồn tích qua từng khung hình
  // (thành quay tay / quay đầu vòng tròn). Trạng thái agent thể hiện bằng tư thế (ngồi / đứng / vỗ tay), màn hình và dấu "!".
  // Chỉ xoay cả người (nhóm ngoài, không phải xương) để quay mặt về camera khi được chọn.
  useFrame(() => {
    if (group.current && lookAt) {
      group.current.getWorldPosition(tmp);
      const want = Math.atan2(lookAt.x - tmp.x, lookAt.z - tmp.z) - (group.current.parent ? new THREE.Euler().setFromQuaternion(group.current.parent.getWorldQuaternion(new THREE.Quaternion())).y : 0);
      let d = want - group.current.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      group.current.rotation.y += d * 0.12;
    } else if (group.current) group.current.rotation.y *= 0.88;
  });
  return <group ref={group}><primitive object={p.root} /></group>;
}

/** Người đi lại theo vòng đường (đi bộ thật, xoay mặt theo hướng đi). */
export function Walker({ kind, look = 0, path, speed = 1.1, offset = 0 }: { kind: PersonKind; look?: number; path: [number, number][]; speed?: number; offset?: number }) {
  const curve = useMemo(() => new THREE.CatmullRomCurve3(path.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, "catmullrom", 0.1), [path]);
  const len = useMemo(() => curve.getLength(), [curve]);
  const g = useRef<THREE.Group>(null);
  const tan = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }) => {
    if (!g.current) return;
    const u = ((clock.elapsedTime * speed) / len + offset) % 1;
    curve.getPointAt(u, g.current.position);
    curve.getTangentAt(u, tan);
    g.current.rotation.y = Math.atan2(tan.x, tan.z);
  });
  return <group ref={g}><Person kind={kind} look={look} pose="walk" phase={offset * 10} /></group>;
}
