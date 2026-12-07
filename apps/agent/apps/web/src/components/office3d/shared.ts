/** Dữ liệu dùng chung cho văn phòng Agent (cảnh SVG và cảnh 3D): khu, bàn, trạng thái agent. */
export type Agent = { key: string; label: string; description?: string; config?: { enabled?: number | boolean }; tasks?: number; done?: number };
export type Task = { id: string; agent_key: string; title: string; status: string };

export const zones = [
  { title: "CHIẾN LƯỢC", subtitle: "Nghĩ trước khi làm", color: "#56baf0", soft: "#dff5ff", x: 98, y: 152, keys: ["dna_intake", "brief", "market_research", "strategy"] },
  { title: "STUDIO SÁNG TẠO", subtitle: "Ý tưởng thành sản phẩm", color: "#9d83ed", soft: "#f0eaff", x: 622, y: 132, keys: ["content", "video_script", "seo_web", "creative"] },
  { title: "TĂNG TRƯỞNG", subtitle: "Xuất bản · Quảng cáo · Đo lường", color: "#46c5b2", soft: "#dffbf4", x: 132, y: 390, keys: ["publishing", "post_scanner", "ads", "analytics"] },
  { title: "CHĂM SÓC & KIỂM DUYỆT", subtitle: "Giữ nhịp vận hành", color: "#f3a76b", soft: "#fff0de", x: 656, y: 370, keys: ["chat", "follow_up", "feedback", "review"] },
] as const;
export const deskOffsets = [[90, 71], [197, 46], [299, 91], [193, 137]] as const;
export const deskKeys = new Set<string>(zones.flatMap((zone) => [...zone.keys]));
export const busyStatuses = new Set(["running", "executing", "in_review", "revising"]);
export const waitingStatuses = new Set(["awaiting_approval", "blocked"]);

export function shortName(label: string) { return label.replace(/ Agent$/, "").replace("Post Scanner", "Scanner"); }
export function statusOf(agent: Agent, tasks: Task[]) {
  if (agent.config?.enabled === 0 || agent.config?.enabled === false) return "off";
  const own = tasks.filter((task) => task.agent_key === agent.key);
  if (own.some((task) => busyStatuses.has(task.status))) return "busy";
  if (own.some((task) => waitingStatuses.has(task.status))) return "waiting";
  return "ready";
}

export type Status = ReturnType<typeof statusOf>;
