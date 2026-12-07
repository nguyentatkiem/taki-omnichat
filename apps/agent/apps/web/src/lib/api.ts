import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

// ---------------- Doanh nghiệp đang chọn (nhiều doanh nghiệp) ----------------
// localStorage + cookie taki_biz (cookie để EventSource, <img>, <video>, tải tệp cũng mang theo). Máy chủ kiểm & tự về
// doanh nghiệp mặc định nếu id lạ / đã lưu trữ.
const BIZ_KEY = "taki_biz";
function bizCookie(): string | null {
  const m = document.cookie.match(/(?:^|;\s*)taki_biz=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function writeBizCookie(id: string) {
  document.cookie = `${BIZ_KEY}=${encodeURIComponent(id)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
// Mỗi TAB giữ doanh nghiệp của riêng nó (sessionStorage), chốt lúc mở trang. Trước đây đọc localStorage mỗi lần gọi API: mở tab TAKI và
// tab REMIN cùng lúc, đổi doanh nghiệp ở tab này là tab kia gửi lệnh sang doanh nghiệp vừa chọn — từng lưu hồ sơ Chrome "Duy" của TAKI
// vào REMIN. localStorage chỉ còn là mặc định cho tab MỚI.
let tabBiz: string | null = (() => {
  let id: string | null = null;
  try { id = sessionStorage.getItem(BIZ_KEY) || localStorage.getItem(BIZ_KEY); } catch { /* storage unavailable */ }
  return id || bizCookie();
})();
try { if (tabBiz) sessionStorage.setItem(BIZ_KEY, tabBiz); } catch { /* storage unavailable */ }
export function currentBizId(): string | null {
  return tabBiz;
}
function rememberBiz(id: string) {
  tabBiz = id;
  try { sessionStorage.setItem(BIZ_KEY, id); localStorage.setItem(BIZ_KEY, id); } catch { /* storage unavailable */ }
  writeBizCookie(id);
}
// Cookie dùng chung mọi tab (ảnh, video, tải tệp mang theo) → quay lại tab nào thì cookie theo doanh nghiệp của tab đó.
if (typeof document !== "undefined") {
  const syncCookie = () => { if (tabBiz && bizCookie() !== tabBiz) writeBizCookie(tabBiz); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncCookie(); });
  window.addEventListener("focus", syncCookie);
}
/** Đổi doanh nghiệp → nạp lại toàn bộ trang (mọi dữ liệu / SSE theo doanh nghiệp mới). */
export function switchBiz(id: string, to = "/") {
  rememberBiz(id);
  window.location.assign(to);
}
{
  const id = currentBizId();
  if (id && bizCookie() !== id) writeBizCookie(id);
}

/** Full API path (for <img src>, downloads…) — same base as request() below. */
export const apiUrl = (p: string) => (p.startsWith("/") ? p : `/v1/${p}`);

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {
    ...(body !== undefined ? { "content-type": "application/json" } : {}),
    ...(method !== "GET" ? { "idempotency-key": crypto.randomUUID() } : {}),
    ...(currentBizId() ? { "x-biz-id": currentBizId()! } : {}),
  };
  const payload = body !== undefined ? JSON.stringify(body) : undefined;

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(apiUrl(path), { method, headers, body: payload });
    } catch (err) {
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      throw new ApiError("API_RESTARTING", "Máy chủ đang khởi động lại — chờ vài giây rồi thử lại", err);
    }
    // Máy chủ báo doanh nghiệp thực dùng (id cũ đã lưu trữ → mặc định): ghi nhớ lại cho khớp.
    const used = res.headers.get("x-biz-id");
    if (used && used !== currentBizId()) rememberBiz(used);
    const data = await res.json().catch(() => ({}));
    // 502/503/504 không kèm JSON = proxy Vite mất kết nối tới API (máy chủ đang khởi động lại, vd. tsx watch khi mã vừa đổi).
    const offline = [502, 503, 504].includes(res.status) && !data.message;
    if (offline && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }
    if (!res.ok) throw new ApiError(data.code ?? (offline ? "API_RESTARTING" : "HTTP"), data.message ?? (offline ? "Máy chủ đang khởi động lại — chờ vài giây rồi thử lại" : `Lỗi ${res.status}`), data.details);
    return data as T;
  }
}

export const api = {
  get: <T = any>(p: string) => request<T>("GET", p),
  post: <T = any>(p: string, body: unknown = {}) => request<T>("POST", p, body),
  put: <T = any>(p: string, body: unknown = {}) => request<T>("PUT", p, body),
  del: <T = any>(p: string) => request<T>("DELETE", p),
};

// ---------------- Realtime: one SSE connection shared by all hooks ----------------
type Listener = (e: { type: string; payload: any }) => void;
const listeners = new Set<Listener>();
let es: EventSource | null = null;
function ensureStream() {
  if (es) return;
  // ?biz= của tab (máy chủ ưu tiên hơn cookie dùng chung) → tab TAKI không nhận sự kiện của REMIN và ngược lại.
  es = new EventSource(tabBiz ? `/v1/stream?biz=${encodeURIComponent(tabBiz)}` : "/v1/stream");
  const types = [
    "task.updated", "approval.created", "approval.decided", "review.completed", "post.published", "post.scored",
    "action.executed", "conversation.message_in", "conversation.message_out", "conversation.handoff", "conversation.suggestion", "lead.graded", "messenger.synced", "chat_insight.updated", "order.created", "order.updated",
    "post.comment_linked", "metrics.updated", "alert.raised", "proposal.created", "proposal.applied", "goal.created", "creative.updated", "automation.ran", "assistant.updated", "brain.updated",
    "seo.updated", // SEO Agent: R&D / xu hướng / đo hạng / spy / đề xuất vừa chạy xong
    "autopilot.ran", "autopilot.settings_changed", "autopilot.goal_created", "goal.updated", "llm.updated", "dna.updated",
    // Hội đồng Agent + Phòng tranh luận AI: mỗi lượt nói phát sự kiện để giao diện hiện ngay
    "agent_dialogue.updated", "agent_debate.updated",
    "content.image", "content.image_progress", // ảnh bài viết / ảnh bài SEO vừa tạo xong · tiến độ tạo ảnh bài SEO
    // Chăm khách từ bình luận (packages/orchestrator/src/nurture.ts + chat-engine/optout.ts)
    "nurture.comment_in", "nurture.comments_classified", "nurture.lead_created", "nurture.dm_sent", "nurture.phone", "nurture.friend_requested", "nurture.friend_accepted",
    "nurture.following_up", "nurture.started", "nurture.needs_check", "nurture.review_skipped", "optout.added", "optout.removed",
    // Kênh Email (packages/orchestrator/src/email)
    "email.sent", "email.delivered", "email.opened", "email.clicked", "email.bounced", "email.complained", "email.unsubscribed", "email.contact_created",
    "email.contact_tagged", "email.campaign_sent", "email.sequence_activated", "email.sequence_generated",
  ];
  for (const t of types) es.addEventListener(t, (ev) => {
    const data = JSON.parse((ev as MessageEvent).data);
    listeners.forEach((l) => l({ type: t, payload: data.payload ?? data }));
  });
  es.onerror = () => {
    es?.close();
    es = null;
    setTimeout(ensureStream, 3000); // reconnect; hooks refetch on their next event
  };
}
export function useEvents(fn: Listener) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ensureStream();
    const l: Listener = (e) => ref.current(e);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
}

/** Fetch + auto-refresh when any of `refreshOn` events arrive (prefix match, e.g. "conversation."). */
export function useApi<T = any>(path: string | null, refreshOn: string[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api.get<T>(path);
      setData(d);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);
  const timer = useRef<number | null>(null);
  useEvents((e) => {
    if (!refreshOn.some((p) => e.type.startsWith(p))) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void load(), 250);
  });
  return { data, error, loading, reload: load, setData };
}
