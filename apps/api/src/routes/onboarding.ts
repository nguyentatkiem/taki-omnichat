import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { activeDna, audit, bizSettings, getAppSetting, q, setAppSetting, type OwnerProfile, type Row } from "@dotaka/db";
import { cliInfo, effectiveProvider } from "@dotaka/llm-gateway";
import { FLOW_TOOLS, fbBoxesOfBiz, flowSettings } from "@dotaka/orchestrator";
import { AppError, nowIso } from "@dotaka/shared";
import { routes, type Ctx } from "../http.ts";

/**
 * Hướng dẫn sử dụng lần đầu (onboarding). Trạng thái gắn với TÀI KHOẢN chủ sở hữu (app_setting "onboarding", cạnh "profile"),
 * KHÔNG lưu ở trình duyệt → mở trên máy / trình duyệt khác, xoá cache hay đăng nhập lại đều không phải làm lại.
 * Thứ tự bước do máy chủ giữ: bước bắt buộc không bỏ qua được, chỉ đánh dấu hoàn thành khi đã đi hết các bước bắt buộc.
 * Web giữ nội dung từng bước theo id (apps/web/src/pages/Onboarding.tsx) — thêm bước mới thì thêm ở cả hai nơi.
 */
export const ONBOARDING_STEPS = [
  { id: "welcome", required: true },
  { id: "profile", required: true }, // phải lưu họ tên + cách gọi trong hồ sơ
  { id: "map", required: true },
  { id: "approvals", required: true },
  // Thiết lập thật để ứng dụng chạy được: máy chủ kiểm trạng thái thật (setupChecks) trước khi cho qua.
  { id: "ai", required: true }, // đã đăng nhập 1 tài khoản AI (không còn chạy Sandbox)
  { id: "dna", required: true }, // DNA tối thiểu: tên, ngành, định vị, khách hàng, sản phẩm
  { id: "facebook", required: false }, // tuỳ chọn (làm sau được): hộp Chrome Facebook đã chọn Fanpage, hoặc Fanpage nối bằng token
  { id: "settings", required: true },
  { id: "caps", required: true }, // đã xem & lưu Trần & chính sách ngay trong hướng dẫn
  { id: "autopilot", required: true },
  { id: "agent_config", required: true },
  { id: "flow_remix", required: false }, // tuỳ chọn: đã lưu link bản Remix (bản sao) của 1 Tool Flow trong project Google Flow của mình
  { id: "edit_video", required: false }, // tuỳ chọn: làm quen Edit video AI (skill edit, nguồn video, chat chỉnh, gửi duyệt)
  { id: "safety", required: true }, // phải xác nhận đã hiểu cơ chế duyệt & dừng khẩn cấp
  { id: "assistant", required: true },
] as const;
type StepId = (typeof ONBOARDING_STEPS)[number]["id"];

export interface OnboardingState { done: string[]; skipped: string[]; completedAt: string | null }
const KEY = "onboarding";
const load = (): OnboardingState => {
  const s = getAppSetting<Partial<OnboardingState>>(KEY) ?? {};
  return { done: Array.isArray(s.done) ? s.done : [], skipped: Array.isArray(s.skipped) ? s.skipped : [], completedAt: s.completedAt ?? null };
};
const requiredLeft = (s: OnboardingState) => ONBOARDING_STEPS.filter((x) => x.required && !s.done.includes(x.id)).map((x) => x.id);
/**
 * Hoàn thành = đã bấm hoàn tất (chỉ bấm được khi đi hết bước bắt buộc). Thêm bước bắt buộc mới sau này: ai đã xong KHÔNG phải học lại,
 * ai đang học dở phải qua cả bước mới mới hoàn tất được.
 */
export const onboardingCompleted = (s: OnboardingState = load()) => Boolean(s.completedAt);
const view = (bizId: string, s: OnboardingState) => ({ steps: ONBOARDING_STEPS, done: s.done, skipped: s.skipped, completedAt: s.completedAt, completed: onboardingCompleted(s), checks: setupChecks(bizId) });

/** Trạng thái thật của các bước thiết lập: `missing` = những thứ còn thiếu (web hiện cho người dùng biết cần điền gì). */
export function setupChecks(bizId: string) {
  const eff = effectiveProvider(bizId);
  // Như huy hiệu LIVE ở /v1/system: Claude CLI có lệnh nhưng hết phiên đăng nhập thì chưa tính.
  const claudeOut = eff.provider === "claude_cli" && cliInfo().loggedIn === false;
  const ai = eff.provider !== "sandbox" && eff.ready !== false && !claudeOut;
  const d: Row = activeDna(bizId)?.data ?? {};
  const has = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  const dnaMissing = [
    !has(d.company?.name) && !has(d.company?.brand) && "Tên doanh nghiệp / thương hiệu",
    !has(d.company?.industry) && !has(d.company?.industryKey) && "Ngành nghề",
    !has(d.positioning) && "Định vị",
    !(d.audience ?? []).some((a: Row) => has(a?.name)) && "Ít nhất 1 nhóm khách hàng mục tiêu",
    !(d.products ?? []).some((p: Row) => has(p?.name)) && "Ít nhất 1 sản phẩm / dịch vụ",
  ].filter((x): x is string => Boolean(x));
  const fbBox = fbBoxesOfBiz(bizId).some((b) => b.selectedPage?.id);
  const fbToken = q.scalar<number>("SELECT COUNT(*) FROM connection WHERE biz_id = ? AND platform = 'meta' AND mode = 'live' AND status = 'active'", bizId) > 0;
  // Bản Remix = link Tool khác link dùng chung mặc định (FLOW_TOOLS) — Sếp dán ở Sản xuất video → "Dùng link bản sao".
  const remix = Object.entries(flowSettings(bizId).toolUrls ?? {}).some(([k, v]) => !!v && v !== (FLOW_TOOLS as Record<string, { toolUrl?: string | null }>)[k]?.toolUrl);
  return {
    ai: { ok: ai, missing: ai ? [] : [claudeOut ? "Claude CLI hết phiên đăng nhập — đăng nhập lại" : eff.reason ?? "Chưa đăng nhập tài khoản AI nào"] },
    dna: { ok: dnaMissing.length === 0, missing: dnaMissing },
    facebook: { ok: fbBox || fbToken, missing: fbBox || fbToken ? [] : ["Đăng nhập Chrome Facebook và chọn Fanpage"] },
    flow_remix: { ok: remix, missing: remix ? [] : ["Chưa lưu link bản Remix Tool Flow của bạn (Sản xuất video → Dùng link bản sao)"] },
  };
}

const StepBody = z.object({ skipped: z.boolean().optional(), ack: z.boolean().optional() });
/** Công cụ của trợ lý / MCP / thẻ xác nhận đều ký x-taki-actor → chặn: hướng dẫn chỉ người dùng tự đi trên giao diện. */
function selfOnly(c: Ctx) {
  if (c.req.headers["x-taki-actor"] !== undefined) throw new AppError("FORBIDDEN", "Hướng dẫn sử dụng chỉ bạn tự làm trên giao diện — trợ lý không làm hộ được", 403);
}

export function onboardingRoutes(app: FastifyInstance) {
  const r = routes(app);

  r.get("/v1/onboarding", ({ bizId }) => view(bizId, load()));

  r.post("/v1/onboarding/steps/:id", (c) => {
    selfOnly(c);
    const { bizId, params, body, actor } = c;
    const idx = ONBOARDING_STEPS.findIndex((x) => x.id === params.id);
    if (idx < 0) throw new AppError("NOT_FOUND", "Không có bước hướng dẫn này", 404);
    const step = ONBOARDING_STEPS[idx];
    const b = StepBody.parse(body);
    const s = load();
    const before = ONBOARDING_STEPS.slice(0, idx).filter((x) => x.required && !s.done.includes(x.id));
    if (before.length) throw new AppError("VALIDATION", "Cần làm xong các bước trước đó", 400, { missing: before.map((x) => x.id) });
    if (b.skipped) {
      if (step.required) throw new AppError("VALIDATION", "Bước này bắt buộc, không bỏ qua được", 400);
      if (!s.skipped.includes(step.id)) s.skipped.push(step.id);
    } else {
      checkStep(bizId, step.id, b);
      if (!s.done.includes(step.id)) s.done.push(step.id);
      s.skipped = s.skipped.filter((x) => x !== step.id);
    }
    setAppSetting(KEY, s);
    audit(bizId, actor, b.skipped ? "onboarding.step_skipped" : "onboarding.step_done", { type: "onboarding", id: step.id }, {});
    return view(bizId, s);
  });

  // Làm lại từ đầu (Cài đặt): xoá tiến độ → cổng chặn bật lại tới khi đi hết lần nữa. Hồ sơ tài khoản giữ nguyên.
  r.post("/v1/onboarding/reset", (c) => {
    selfOnly(c);
    if (!z.object({ confirm: z.literal(true) }).safeParse(c.body).success) throw new AppError("VALIDATION", "Cần xác nhận làm lại hướng dẫn từ đầu", 400);
    const s: OnboardingState = { done: [], skipped: [], completedAt: null };
    setAppSetting(KEY, s);
    audit(c.bizId, c.actor, "onboarding.reset", { type: "onboarding", id: "owner" }, {});
    return view(c.bizId, s);
  });

  r.post("/v1/onboarding/complete", (c) => {
    selfOnly(c);
    const { bizId, actor } = c;
    const s = load();
    const left = requiredLeft(s);
    if (left.length) throw new AppError("VALIDATION", "Chưa đi hết các bước bắt buộc", 400, { missing: left });
    if (!s.completedAt) {
      s.completedAt = nowIso();
      setAppSetting(KEY, s);
      audit(bizId, actor, "onboarding.completed", { type: "onboarding", id: "owner" }, {});
    }
    return view(bizId, s);
  });
}

/** Điều kiện riêng của bước có thao tác thật (không chỉ bấm "Tiếp tục"). */
function checkStep(bizId: string, id: StepId, b: z.infer<typeof StepBody>) {
  if (id === "profile") {
    // Hồ sơ ĐÃ LƯU (không lấy ownerProfile() vì nó tự điền tên mặc định).
    // Bước giới thiệu: mọi ô đều bắt buộc (web kiểm cùng điều kiện ở ProfileStep).
    const p = getAppSetting<Partial<OwnerProfile>>("profile") ?? {};
    const digits = (p.phone ?? "").replace(/\D/g, "").length;
    const missing = [
      !p.name?.trim() && "name", !p.title?.trim() && "title", !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email?.trim() ?? "") && "email",
      (digits < 9 || digits > 15) && "phone", !p.addressAs?.trim() && "addressAs",
    ].filter(Boolean);
    if (missing.length) throw new AppError("VALIDATION", "Cần lưu đủ họ tên, chức danh, email, số điện thoại và cách trợ lý gọi bạn", 400, { missing });
  }
  if (id === "ai" || id === "dna" || id === "facebook" || id === "flow_remix") {
    const c = setupChecks(bizId)[id];
    if (!c.ok) throw new AppError("VALIDATION", `Chưa thiết lập xong: ${c.missing.join(", ")}`, 400, { missing: c.missing });
  }
  // Trần & chính sách: web lưu qua PUT /v1/settings rồi mới gọi bước này (ack = đã xem & lưu); trần phải là số hợp lệ.
  if (id === "caps") {
    const c = bizSettings(bizId).caps;
    if (!b.ack) throw new AppError("VALIDATION", "Cần xem và lưu Trần & chính sách", 400);
    if (!(c?.maxTotalDailyAdBudget > 0) || !(c.maxAdsCreatedPerDay >= 0) || !(c.maxPostsPerDayPerChannel >= 0)) throw new AppError("VALIDATION", "Trần & chính sách chưa hợp lệ", 400);
  }
  if (id === "safety" && !b.ack) throw new AppError("VALIDATION", "Cần xác nhận đã hiểu cơ chế duyệt & dừng khẩn cấp", 400);
}
