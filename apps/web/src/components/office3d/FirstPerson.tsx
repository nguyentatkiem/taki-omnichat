import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { PointerLockControls } from "@react-three/drei";
import * as THREE from "three";
import { BUILDING, PARTITIONS, TABLES, TABLE_LEN, TABLE_W, roomById, type Rect } from "./layout";

/**
 * Đi bộ góc nhìn thứ nhất trong văn phòng: WASD / phím mũi tên để đi, Shift để chạy, chuột để nhìn (khoá con trỏ),
 * E hoặc bấm chuột để chọn agent ở giữa tầm nhìn, Esc nhả chuột. Va chạm: tường ngoài, vách kính (chừa cửa), cụm bàn,
 * bàn họp, quầy lễ tân — không đi xuyên.
 */
const EYE = 1.62, RADIUS = 0.32, WALK = 2.6, RUN = 5, JUMP = 4.6, GRAVITY = 14;

/** Các đoạn vách thật (đã trừ khoảng cửa 1,6 m) để kiểm va chạm. */
function wallSegments(): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (const { seg: [x0, z0, x1, z1], doors } of PARTITIONS) {
    const horiz = z0 === z1;
    const a = horiz ? x0 : z0, b = horiz ? x1 : z1;
    let cur = a;
    for (const d of [...doors].sort((p, q) => p - q)) { if (d - 0.8 > cur) out.push(horiz ? [cur, z0, d - 0.8, z0] : [x0, cur, x0, d - 0.8]); cur = d + 0.8; }
    if (b > cur) out.push(horiz ? [cur, z0, b, z0] : [x0, cur, x0, b]);
  }
  return out;
}
/** Vật cản dạng hộp [x0,z0,x1,z1]. */
function obstacles(): Rect[] {
  const out: Rect[] = TABLES.map((t) => [t.x - TABLE_W / 2 - 0.45, t.z - TABLE_LEN / 2 - 0.45, t.x + TABLE_W / 2 + 0.45, t.z + TABLE_LEN / 2 + 0.45] as Rect); // bàn + ghế
  out.push([9.8, -4.3, 14.3, -3.8], [13.8, -4.3, 14.3, 1.4], [9.8, 0.9, 14.3, 1.4]); // quầy lễ tân chữ U (mở phía tây)
  out.push([-18.2, -2.55, -17.05, -0.25]); // bàn giám đốc (quay mặt ra cửa phía đông)
  for (const id of ["hall1", "hall2"]) { const r = roomById(id).rect; out.push([r[0], r[1] + 0.7, r[0] + 2.7, r[3] - 0.7]); } // sân khấu (tường hẹp phía tây)
  out.push([9.05, -4.45, 9.45, 1.55]); // tường logo sau lễ tân
  const tch = roomById("tech").rect;
  out.push([tch[0], tch[1], tch[0] + 1.6, tch[1] + 0.85]); // tủ máy chủ
  return out;
}

export function FirstPerson({ start, look, onPick, onLockChange, onExit }: { start: [number, number, number]; look: [number, number]; onPick: (key: string | null) => void; onLockChange: (locked: boolean) => void; onExit: () => void }) {
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const keys = useRef(new Set<string>());
  const walls = useMemo(wallSegments, []);
  const boxes = useMemo(obstacles, []);
  const ray = useMemo(() => new THREE.Raycaster(), []);
  const bob = useRef(0);
  // Nhảy: độ cao trên mặt đất + vận tốc thẳng đứng
  const air = useRef({ h: 0, v: 0 });
  const wasLocked = useRef(false);
  // Bật / tắt toàn màn hình làm trình duyệt tự nhả khoá chuột — lần nhả đó KHÔNG phải người dùng muốn thoát
  const fsAt = useRef(0);
  useEffect(() => { const on = () => { fsAt.current = Date.now(); }; document.addEventListener("fullscreenchange", on); return () => document.removeEventListener("fullscreenchange", on); }, []);

  // Vào chế độ: đặt mắt ở cửa sảnh, nhìn vào trong
  useEffect(() => {
    camera.position.set(...start);
    camera.rotation.set(0, 0, 0, "YXZ");
    camera.lookAt(start[0] + look[0] * 10, EYE, start[2] + look[1] * 10);
    (camera as THREE.PerspectiveCamera).fov = 70;
    (camera as THREE.PerspectiveCamera).updateProjectionMatrix();
    return () => { (camera as THREE.PerspectiveCamera).fov = 35; (camera as THREE.PerspectiveCamera).updateProjectionMatrix(); };
  }, [camera, start, look]);

  // Chọn agent ở tâm màn hình: tìm userData.agentKey từ vật trúng tia lên các cha
  const pick = () => {
    ray.setFromCamera(new THREE.Vector2(0, 0), camera);
    ray.far = 9;
    for (const hit of ray.intersectObjects(scene.children, true)) {
      let o: THREE.Object3D | null = hit.object;
      while (o) { if (o.userData.agentKey) { onPick(o.userData.agentKey); return; } o = o.parent; }
    }
    onPick(null);
  };

  useEffect(() => {
    const MOVE = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "ShiftLeft", "ShiftRight"]);
    // Đang đi bộ: MỌI phím thuộc về chế độ này (không cuộn trang, không kích hoạt nút…) — trừ Esc (thoát), F (toàn màn hình, xử lý ở trên)
    // và tổ hợp Ctrl / Cmd / Alt (phím tắt của trình duyệt).
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "Escape") { e.preventDefault(); onExit(); return; }
      if (e.code === "KeyF") return;
      e.preventDefault();
      if (MOVE.has(e.code)) keys.current.add(e.code);
      if (e.code === "Space" && air.current.h <= 0.001) air.current.v = JUMP;
      if (e.code === "KeyE" && !e.repeat) pick();
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const click = () => { if (document.pointerLockElement === gl.domElement) pick(); };
    const blur = () => keys.current.clear();
    window.addEventListener("keydown", down, { capture: true });
    window.addEventListener("keyup", up, { capture: true });
    window.addEventListener("blur", blur);
    gl.domElement.addEventListener("mousedown", click);
    return () => { window.removeEventListener("keydown", down, { capture: true }); window.removeEventListener("keyup", up, { capture: true }); window.removeEventListener("blur", blur); gl.domElement.removeEventListener("mousedown", click); };
  }, [gl, onExit]);

  const fwd = useMemo(() => new THREE.Vector3(), []);
  const side = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const k = keys.current;
    const f = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
    const s = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
    const speed = (k.has("ShiftLeft") || k.has("ShiftRight") ? RUN : WALK) * Math.min(dt, 0.05);
    camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    side.crossVectors(fwd, camera.up).normalize();
    const p = camera.position;
    let nx = p.x + (fwd.x * f + side.x * s) * speed, nz = p.z + (fwd.z * f + side.z * s) * speed;
    // Va chạm: đẩy ra khỏi vách (đoạn thẳng) và hộp vật cản
    for (let it = 0; it < 2; it++) {
      for (const [ax, az, bx, bz] of walls) {
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
        const t = Math.max(0, Math.min(1, ((nx - ax) * dx + (nz - az) * dz) / l2));
        const cx = ax + dx * t, cz = az + dz * t, ex = nx - cx, ez = nz - cz, d = Math.hypot(ex, ez);
        if (d < RADIUS) { const push = (RADIUS - d) / Math.max(d, 1e-4); nx += ex * push; nz += ez * push; }
      }
      for (const [x0, z0, x1, z1] of boxes) {
        const cx = Math.max(x0, Math.min(nx, x1)), cz = Math.max(z0, Math.min(nz, z1)), ex = nx - cx, ez = nz - cz, d = Math.hypot(ex, ez);
        if (d < RADIUS) {
          if (d < 1e-4) { const l = nx - x0, r = x1 - nx, t = nz - z0, b = z1 - nz, m = Math.min(l, r, t, b); if (m === l) nx = x0 - RADIUS; else if (m === r) nx = x1 + RADIUS; else if (m === t) nz = z0 - RADIUS; else nz = z1 + RADIUS; }
          else { const push = (RADIUS - d) / d; nx += ex * push; nz += ez * push; }
        }
      }
    }
    const [bx0, bz0, bx1, bz1] = BUILDING;
    nx = Math.max(bx0 + 0.5, Math.min(bx1 - 0.5, nx));
    nz = Math.max(bz0 + 0.5, Math.min(bz1 - 0.5, nz));
    const moved = Math.hypot(nx - p.x, nz - p.z);
    p.x = nx; p.z = nz;
    // Nhảy (trọng lực) + nhún nhẹ theo bước chân khi đang trên mặt đất
    const a = air.current;
    if (a.v !== 0 || a.h > 0) { a.v -= GRAVITY * Math.min(dt, 0.05); a.h = Math.max(0, a.h + a.v * Math.min(dt, 0.05)); if (a.h === 0) a.v = 0; }
    bob.current += moved * 7;
    p.y = EYE + a.h + (a.h === 0 && moved > 0.0005 ? Math.sin(bob.current) * 0.035 : 0);
  });

  return <PointerLockControls makeDefault selector=".office3d-canvas canvas" onLock={() => { wasLocked.current = true; onLockChange(true); }}
    onUnlock={() => { onLockChange(false); if (wasLocked.current && document.hasFocus() && Date.now() - fsAt.current > 800) onExit(); }} />;
}
