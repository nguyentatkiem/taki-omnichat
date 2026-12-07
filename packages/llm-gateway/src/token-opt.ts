/**
 * Tối ưu token (PLAN-TOI-UU-TOKEN.md): cờ bật/tắt từng tối ưu, chính sách model Opus/Sonnet, kho kết quả chấm dùng lại.
 *
 * Mỗi tối ưu có 1 cờ trong `biz.settings.tokenOpt.flags[key]`: off → shadow → canary → on.
 *  - off: hành vi cũ, không chạy gì thêm.
 *  - shadow: chạy song song, CHỈ ghi log (bảng token_opt_log), không đổi kết quả.
 *  - canary: áp dụng thật cho kênh / dòng autopilot nằm trong `tokenOpt.canary`, phần còn lại như shadow.
 *  - on: áp dụng thật cho mọi nơi.
 * Tắt cờ là quay về hành vi cũ ngay, không cần sửa code.
 */
import { createHash } from "node:crypto";
import { bizSettings, insert, q, update } from "@dotaka/db";
import { logger } from "@dotaka/shared";

export type OptMode = "off" | "shadow" | "canary" | "on";
export type OptKey =
  | "modelPolicy" // chính sách model Opus (chất lượng) / Sonnet (còn lại), effort high
  | "judgeReuse" // 1.3 dùng lại kết quả CHẤM khi đầu vào trùng hệt trong 24 giờ
  | "hardRules" // 1.1 luật cứng DNA kiểm tra bằng code trong review
  | "autoFix" // 1.1 tự sửa lỗi chắc chắn đúng (SĐT, link, hashtag thừa, ô CTA trống)
  | "hardRulesPrompt" // 1.2 khối LUẬT CỨNG trong prompt agent viết
  | "dnaIntakeSequential" // 1.4 đọc DNA 2 lượt tuần tự, chung tiền tố để trúng cache
  | "chatPromptCache" // 1.4 dời tên/xưng hô khách khỏi system prompt chat
  | "chatInsightSkip" // 1.3 phân tích hội thoại chỉ chạy lại khi dữ liệu đổi
  | "chatVisionSkip" // 1.3 bỏ qua sticker / ảnh quá nhỏ, ảnh trùng dùng lại kết quả
  | "autopilotBrief" // 2.1 brief bằng code cho goal tự động
  | "layoutCheck" // 2.3 soát bố cục ảnh bài đăng bằng đo vị trí
  | "handoffSummary" // 2.4 tóm tắt chuyển nhân viên bằng mẫu
  | "followupPrefilter"; // 2.5 follow-up Zalo lọc trước bằng tín hiệu chắc chắn

/**
 * Mặc định theo kế hoạch: việc không đổi chất lượng → on; việc có rủi ro → shadow (chỉ ghi log) chờ Sếp bật canary;
 * thay đổi prompt không chạy song song được → off chờ Sếp bật canary.
 */
export const OPT_DEFAULTS: Record<OptKey, OptMode> = {
  modelPolicy: "on",
  judgeReuse: "on",
  hardRules: "shadow",
  autoFix: "shadow",
  hardRulesPrompt: "off",
  dnaIntakeSequential: "on",
  chatPromptCache: "off",
  chatInsightSkip: "on",
  chatVisionSkip: "on",
  autopilotBrief: "shadow",
  layoutCheck: "shadow",
  handoffSummary: "shadow",
  followupPrefilter: "shadow",
};

export interface TokenOptSettings {
  flags?: Partial<Record<OptKey, OptMode>>;
  /** Kênh (channel id) hoặc dòng autopilot (params.autopilot.key) được áp dụng khi cờ ở chế độ canary. */
  canary?: string[];
  /** Ngày bật canary/on của từng cờ — để cổng chất lượng so trước/sau. */
  since?: Partial<Record<OptKey, string>>;
  /** Chính sách model cho Claude CLI. */
  models?: { quality?: string; standard?: string; effort?: "low" | "medium" | "high" };
}

const MODES: OptMode[] = ["off", "shadow", "canary", "on"];

export function tokenOptSettings(bizId: string): TokenOptSettings {
  try {
    return ((bizSettings(bizId) as unknown as { tokenOpt?: TokenOptSettings }).tokenOpt ?? {}) as TokenOptSettings;
  } catch {
    return {};
  }
}

export function optMode(bizId: string, key: OptKey): OptMode {
  const m = tokenOptSettings(bizId).flags?.[key];
  return m && MODES.includes(m) ? m : OPT_DEFAULTS[key];
}

/** Áp dụng thật ở phạm vi này không (on, hoặc canary và phạm vi nằm trong danh sách canary). */
export function optActive(bizId: string, key: OptKey, scope?: (string | null | undefined)[]): boolean {
  const m = optMode(bizId, key);
  if (m === "on") return true;
  if (m !== "canary") return false;
  const list = tokenOptSettings(bizId).canary ?? [];
  return (scope ?? []).some((s) => s && list.includes(s));
}

/** Có cần chạy phần tối ưu để ghi log không (shadow / canary ngoài phạm vi / on đều cần tính). */
export function optComputes(bizId: string, key: OptKey): boolean {
  return optMode(bizId, key) !== "off";
}

/** Đổi chế độ 1 cờ (ghi ngày bật để cổng chất lượng so trước/sau). */
export function setOptMode(bizId: string, key: OptKey, mode: OptMode, canary?: string[]) {
  const raw = (q.get<{ settings: Record<string, unknown> }>("SELECT settings FROM biz WHERE id = ?", bizId)?.settings ?? {}) as Record<string, unknown>;
  const cur = (raw.tokenOpt ?? {}) as TokenOptSettings;
  const next: TokenOptSettings = {
    ...cur,
    flags: { ...(cur.flags ?? {}), [key]: mode },
    since: { ...(cur.since ?? {}), [key]: new Date().toISOString() },
    ...(canary ? { canary } : {}),
  };
  update("biz", bizId, { settings: { ...raw, tokenOpt: next } });
  return next;
}

/** Ghi 1 dòng so sánh shadow (phần tối ưu tính ra gì so với cách cũ) — dùng để quyết định bật canary / on. */
export function optLog(bizId: string, key: OptKey, data: { scope?: string | null; agree?: boolean | null; detail?: unknown }) {
  try {
    insert("token_opt_log", {
      biz_id: bizId, opt_key: key, mode: optMode(bizId, key), scope: data.scope ?? null,
      agree: data.agree == null ? null : data.agree ? 1 : 0, detail: data.detail ?? {},
    });
  } catch (e) {
    logger.warn("token_opt.log_failed", { key, error: String(e).slice(0, 200) });
  }
}

// ---------------- Chính sách model ----------------

/**
 * Việc ẢNH HƯỞNG TRỰC TIẾP chất lượng → Opus 5.5 high: viết bài / kịch bản / SEO, chiến lược, nghiên cứu, kiểm duyệt MKT,
 * mọi việc video (lập cảnh, soát hình, edit), ảnh (hướng ảnh, chấm ảnh, dựng & soát bố cục), đọc DNA, tranh luận, email, quảng cáo Google.
 * Còn lại (brief, trợ lý, báo cáo ads, đăng bài, định vị kênh, bộ não, chat) → Sonnet 5.5 high.
 * Nơi gọi có thể ghi đè bằng `quality: true/false` (vd. định vị kênh dùng agentKey "strategy" nhưng là việc phân tích → false).
 */
export const QUALITY_AGENTS = new Set([
  "content", "video_script", "seo_web", "strategy", "market_research", "review", "creative", "video_editor", "dna_intake", "debate", "email",
]);

export function isQualityCall(agentKey: string, quality?: boolean): boolean {
  return quality ?? QUALITY_AGENTS.has(agentKey);
}

export const POLICY_MODELS = { quality: "claude-opus-5-5", standard: "claude-sonnet-5-5", effort: "high" as const };

export function policyFor(bizId: string): { quality: string; standard: string; effort: "low" | "medium" | "high" } {
  const m = tokenOptSettings(bizId).models ?? {};
  return { quality: m.quality || POLICY_MODELS.quality, standard: m.standard || POLICY_MODELS.standard, effort: m.effort || POLICY_MODELS.effort };
}

// ---------------- Đo prompt + hash ----------------

export function inputHash(parts: { system: string; user: string; images?: { path: string }[]; schemaName?: string }, imageDigests: string[] = []): string {
  const h = createHash("sha256");
  h.update(parts.system);
  h.update("\u0000");
  h.update(parts.user);
  for (const d of imageDigests) h.update(`\u0000img:${d}`);
  if (parts.schemaName) h.update(`\u0000schema:${parts.schemaName}`);
  return h.digest("hex").slice(0, 32);
}

// ---------------- Kho kết quả chấm dùng lại (1.3) ----------------

const REUSE_HOURS = 24;

export function cachedJudgment<T>(bizId: string, hash: string, hours = REUSE_HOURS): { output: T; model: string } | null {
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const row = q.get<{ output: T; model: string }>("SELECT output, model FROM llm_cache WHERE biz_id = ? AND input_hash = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1", bizId, hash, since);
  return row ?? null;
}

export function storeJudgment(bizId: string, hash: string, purpose: string | undefined, model: string, output: unknown) {
  try {
    insert("llm_cache", { biz_id: bizId, input_hash: hash, purpose: purpose ?? null, model, output: output as Record<string, unknown> });
  } catch (e) {
    logger.warn("llm_cache.store_failed", { error: String(e).slice(0, 200) });
  }
}
