import { zones } from "./shared";

/**
 * Mặt bằng văn phòng (mét) — dựng theo sơ đồ của Sếp (1 px sơ đồ ≈ 0,075 m). x: tây → đông, z: bắc → nam.
 *   Hàng trên:  Sales & marketing (mở, 3 bàn 6 ghế) · Hành chính & kế toán (2 bàn) · Phòng họp (Hội đồng Agent)
 *   Hàng giữa:  Giám đốc · Phòng họp · Công nghệ · Phòng họp · Bàn lễ tân · cửa ra vào phía đông
 *   Hàng dưới:  2 Phòng hội trường
 * Hai hành lang ngang (z ≈ -7 và z ≈ 5,5) nối các phòng.
 */
export type Rect = [x0: number, z0: number, x1: number, z1: number];
export type Room = { id: string; name: string; short: string; rect: Rect; color: string; floor: "wood" | "tile" | "carpet" | "hall" };

export const BUILDING: Rect = [-20, -17, 20, 17];
export const WALL_H = 3.1;
export const PART_H = 2.5;

export const ROOMS: Room[] = [
  { id: "sales", name: "SALES & MARKETING", short: "Sales & Marketing", rect: [-20, -17, -0.5, -10], color: "#9d83ed", floor: "wood" },
  { id: "admin", name: "HÀNH CHÍNH · KẾ TOÁN", short: "Hành chính", rect: [-0.5, -17, 13.5, -10], color: "#64748b", floor: "wood" },
  { id: "council", name: "HỘI ĐỒNG AGENT", short: "Hội đồng", rect: [13.5, -17, 20, -10], color: "#3f7cc4", floor: "carpet" },
  { id: "director", name: "GIÁM ĐỐC", short: "Giám đốc", rect: [-20, -4.5, -15, 3.5], color: "#b45309", floor: "wood" },
  { id: "meet2", name: "PHÒNG HỌP 2", short: "Họp 2", rect: [-13, -4.5, -6.6, 3.5], color: "#3f7cc4", floor: "carpet" },
  { id: "tech", name: "CÔNG NGHỆ", short: "Công nghệ", rect: [-6.6, -4.5, -0.2, 3.5], color: zones[0].color, floor: "wood" },
  { id: "meet3", name: "PHÒNG HỌP 3", short: "Họp 3", rect: [-0.2, -4.5, 8, 3.5], color: "#3f7cc4", floor: "carpet" },
  { id: "lobby", name: "LỄ TÂN", short: "Lễ tân", rect: [8, -4.5, 20, 3.5], color: "#32afc9", floor: "tile" },
  { id: "hall1", name: "HỘI TRƯỜNG 1", short: "Hội trường 1", rect: [-20, 7.6, -0.2, 17], color: "#be123c", floor: "hall" },
  { id: "hall2", name: "HỘI TRƯỜNG 2", short: "Hội trường 2", rect: [-0.2, 7.6, 20, 17], color: "#be123c", floor: "hall" },
];
export const roomCenter = (r: Room): [number, number] => [(r.rect[0] + r.rect[2]) / 2, (r.rect[1] + r.rect[3]) / 2];
export const roomById = (id: string) => ROOMS.find((r) => r.id === id)!;

/** Bàn họp / bàn nhóm 6 ghế (2 mỗi cạnh dài + 1 mỗi đầu), trục dài theo z như trên sơ đồ. */
export type Table = { id: string; x: number; z: number; room: string };
export const TABLES: Table[] = [
  // Phòng sales & marketing: 4 bộ bàn 6 ghế xếp đều theo chiều dài phòng
  { id: "sales1", x: -17.0, z: -13.4, room: "sales" }, { id: "sales2", x: -12.5, z: -13.4, room: "sales" },
  { id: "sales3", x: -8.0, z: -13.4, room: "sales" }, { id: "sales4", x: -3.5, z: -13.4, room: "sales" },
  { id: "admin1", x: 2.8, z: -13.4, room: "admin" }, { id: "admin2", x: 9.6, z: -13.4, room: "admin" },
  { id: "council", x: 16.75, z: -13.4, room: "council" },
  { id: "meet2", x: -9.8, z: -0.5, room: "meet2" }, { id: "tech", x: -3.4, z: -0.5, room: "tech" }, { id: "meet3", x: 3.9, z: -0.5, room: "meet3" },
];
export const TABLE_LEN = 2.3, TABLE_W = 1.1;
/** 6 chỗ ngồi quanh bàn: [dx, dz, hướng nhìn]. 4 chỗ đầu (2 cạnh dài) dành cho agent / nhân viên; 2 chỗ đầu bàn. */
export const TABLE_SEATS: [number, number, number][] = [
  [-0.95, -0.55, Math.PI / 2], [-0.95, 0.55, Math.PI / 2], [0.95, -0.55, -Math.PI / 2], [0.95, 0.55, -Math.PI / 2],
  [0, -1.6, 0], [0, 1.6, Math.PI],
];

/** Agent nào ngồi bàn nào: mỗi khu (zone) một bàn. */
const ZONE_TABLE = ["tech", "sales1", "sales2", "sales3"]; // Chiến lược · Studio · Tăng trưởng · Chăm sóc

export type Seat = { key: string; zone: number; table: string; x: number; z: number; face: number };
export function seats(): Seat[] {
  const out: Seat[] = [];
  zones.forEach((zone, zi) => {
    const t = TABLES.find((x) => x.id === ZONE_TABLE[zi])!;
    zone.keys.forEach((key, i) => {
      const [dx, dz, face] = TABLE_SEATS[i];
      out.push({ key, zone: zi, table: t.id, x: t.x + dx, z: t.z + dz, face });
    });
  });
  return out;
}
/** Nhân viên thường (không phải agent): bàn sales thứ 4 + phòng hành chính & kế toán. */
export const STAFF: { table: string; seat: number }[] = [
  { table: "sales4", seat: 0 }, { table: "sales4", seat: 1 }, { table: "sales4", seat: 2 }, { table: "sales4", seat: 3 },
  { table: "admin1", seat: 0 }, { table: "admin1", seat: 3 }, { table: "admin2", seat: 1 }, { table: "admin2", seat: 2 },
];

/** Vách trong: đoạn [x0,z0,x1,z1] + vị trí cửa (khoảng trống 1,6 m) theo toạ độ dọc vách. */
export const PARTITIONS: { seg: Rect; doors: number[] }[] = [
  // Hàng trên: Sales mở ra hành lang; Hành chính + Phòng họp có vách phía nam (có cửa)
  { seg: [-0.5, -10, 13.5, -10], doors: [3.6] }, { seg: [13.5, -10, 20, -10], doors: [14.4] },
  { seg: [-0.5, -17, -0.5, -10], doors: [] }, { seg: [13.5, -17, 13.5, -10], doors: [] },
  // Hàng giữa — đúng sơ đồ: chừa lối đi giữa Giám đốc và Phòng họp 2; cửa Phòng họp 2 + Công nghệ ở góc trên bên phải, Phòng họp 3 ở góc trên bên trái
  // (mở ra hành lang trên); Phòng giám đốc mở cửa ra lối đi (phía trên tường phải = bên trái khi nhìn từ trong ra)
  { seg: [-20, -4.5, -15, -4.5], doors: [] }, { seg: [-13, -4.5, 8, -4.5], doors: [-7.45, -1.05, 0.75] },
  { seg: [-20, 3.5, -15, 3.5], doors: [] }, { seg: [-13, 3.5, 8, 3.5], doors: [] },
  { seg: [-15, -4.5, -15, 3.5], doors: [-3.55] }, { seg: [-13, -4.5, -13, 3.5], doors: [] },
  { seg: [-6.6, -4.5, -6.6, 3.5], doors: [] }, { seg: [-0.2, -4.5, -0.2, 3.5], doors: [] }, { seg: [8, -4.5, 8, 3.5], doors: [] },
  // Hội trường: vách phía bắc có cửa ra vào ở cuối phòng (phía đông, đối diện sân khấu), vách ngăn giữa 2 hội trường
  { seg: [-20, 7.6, 20, 7.6], doors: [-3.4, 17.3] }, { seg: [-0.2, 7.6, -0.2, 17], doors: [] },
];
/** Cửa ra vào chính ở tường ngoài phía đông (z từ … đến …). */
export const MAIN_DOOR: [number, number] = [-2.6, 0.6];

/** Đường đi trên sàn cho người đi lại (hành lang, không xuyên vách). */
export const WALK_LOOPS: [number, number][][] = [
  [[-14, -7], [17, -7], [17, 5.5], [-14, 5.5]],
  [[-18, -10.4], [-1.8, -10.4], [-1.8, -9.2], [-18, -9.2]],
  [[16, 5.5], [18.5, 5.5], [18.5, -3.5], [16, -3.5]],
];

/** Điểm nhìn camera cho thanh chọn phòng: [tâm x, tâm z, khoảng cách]. */
export const VIEWS: { id: string; label: string; target: [number, number]; dist: number }[] = [
  { id: "all", label: "Toàn cảnh", target: [0, 0], dist: 58 },
  ...ROOMS.map((r) => ({ id: r.id, label: r.short, target: roomCenter(r), dist: Math.max(11, Math.min(20, (r.rect[2] - r.rect[0]) * 0.9)) })),
];

/** Điểm bắt đầu đi bộ: ngay trong cửa ra vào phía đông, nhìn vào trong. */
export const WALK_START: { pos: [number, number, number]; look: [number, number] } = { pos: [18.6, 1.62, -1], look: [-1, 0] };
