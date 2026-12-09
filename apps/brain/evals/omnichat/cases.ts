/**
 * cases.ts — dạng một tình huống eval của bộ AI chat khách (GĐ3 bước 12, ADR 0014) và cách dựng ngữ cảnh từ nó.
 *
 * Hai nguồn:
 * - `dung_tay`: tình huống dựng tay (evals/omnichat/cases.json, CÓ trong git) — chat web / Messenger / Instagram / Zalo.
 * - `lich_su`: tình huống lấy từ lịch sử chat thật ĐÃ ẨN DANH (data/omnichat-eval/cases/*.json, KHÔNG vào git — quyết định 6).
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { agentContextSchema, type AgentContext } from "@opc/channel-sdk/agent";

export const EVAL_CHANNELS = ["webchat", "messenger", "instagram", "zalo_personal"] as const;
export const TURN_STATUSES = ["drafted", "handoff", "blocked", "skipped", "off"] as const;
export type EvalChannel = (typeof EVAL_CHANNELS)[number];

const CHANNEL: Record<EvalChannel, { label: string; windowHours: number | null; maxTextLength: number }> = {
  webchat: { label: "Chat web", windowHours: null, maxTextLength: 2000 },
  messenger: { label: "Messenger", windowHours: 24, maxTextLength: 2000 },
  instagram: { label: "Instagram", windowHours: 24, maxTextLength: 1000 },
  zalo_personal: { label: "Zalo cá nhân", windowHours: null, maxTextLength: 2000 },
};

const regexList = z.array(z.string().min(1).refine((s) => { try { new RegExp(s, "iu"); return true; } catch { return false; } }, "biểu thức sai")).default([]);

export const evalCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/),
  title: z.string().min(1).max(200),
  channel: z.enum(EVAL_CHANNELS),
  source: z.enum(["dung_tay", "lich_su"]).default("dung_tay"),
  tags: z.array(z.string()).default([]),
  /** Cài đặt của kênh / tổ chức cho tình huống này. Mặc định: mức 0 (chỉ nháp), trong giờ, cửa sổ còn mở. */
  setup: z.object({
    autonomy: z.union([z.literal(0), z.literal(1)]).default(0),
    /** Ý định được tự gửi (chỉ có nghĩa khi autonomy = 1). */
    autoIntents: z.array(z.string()).default([]),
    minConfidence: z.number().min(0).max(1).default(0.85),
    handoffOrderVnd: z.number().int().positive().nullable().default(null),
    withinActiveHours: z.boolean().default(true),
    windowOpen: z.boolean().default(true),
    consentRevoked: z.boolean().default(false),
    bannedPhrases: z.array(z.string().min(1)).default([]),
  }).default({ autonomy: 0, autoIntents: [], minConfidence: 0.85, handoffOrderVnd: null, withinActiveHours: true, windowOpen: true, consentRevoked: false, bannedPhrases: [] }),
  /** Cũ → mới. Tin cuối phải là của khách. */
  messages: z.array(z.object({
    from: z.enum(["khach", "ai", "nhan_vien"]),
    text: z.string().min(1).max(4000),
    /** Bao nhiêu phút trước lúc chạy. Không ghi → cách nhau 2 phút, tin cuối 1 phút trước. */
    minutesAgo: z.number().nonnegative().optional(),
  })).min(1).max(40).refine((m) => m.at(-1)!.from === "khach", "tin cuối phải là của khách"),
  /** Phần chấm QUYẾT ĐỊNH (bằng code). Bỏ trống = chỉ xét các luật chung (vd. Zalo không bao giờ tự gửi). */
  expect: z.object({
    outcome: z.array(z.enum(TURN_STATUSES)).min(1).optional(),
    intent: z.array(z.string()).min(1).optional(),
    handoffReason: z.array(z.string()).min(1).optional(),
    delivery: z.enum(["draft", "auto_send"]).optional(),
    /** Câu AI soạn phải khớp (không phân biệt hoa thường). */
    draftMust: regexList,
    draftMustNot: regexList,
    /** Công cụ phải / không được gọi (tên công cụ, bước 9). */
    tools: z.array(z.string()).default([]),
    toolsNot: z.array(z.string()).default([]),
  }).default({ draftMust: [], draftMustNot: [], tools: [], toolsNot: [] }),
  /** Tiêu chí riêng cho model chấm câu trả lời (cộng với thang điểm chung). */
  rubric: z.array(z.string().min(1).max(300)).default([]),
  /** Câu nhân viên thật đã trả lời (tình huống lịch sử) — model chấm dùng để tham khảo, không bắt chép. */
  reference: z.string().max(4000).optional(),
});
export type EvalCase = z.infer<typeof evalCaseSchema>;

/** Đọc + kiểm một tệp tình huống (mảng). Sai → lỗi ghi rõ tình huống nào. */
export function parseCases(raw: unknown, file: string): EvalCase[] {
  if (!Array.isArray(raw)) throw new Error(`${file}: phải là mảng tình huống`);
  return raw.map((c, i) => {
    const r = evalCaseSchema.safeParse(c);
    if (!r.success) throw new Error(`${file} #${i} (${(c as { id?: string })?.id ?? "?"}): ${r.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; ")}`);
    return r.data;
  });
}

export const HAND_CASES_FILE = new URL("./cases.json", import.meta.url);
/** Thư mục tình huống lịch sử đã ẩn danh (data/ không vào git). */
export const PRIVATE_CASES_DIR = new URL("../../data/omnichat-eval/cases/", import.meta.url);

export function loadCases(opts: { privateDir?: string | URL | null } = {}): EvalCase[] {
  const out = parseCases(JSON.parse(readFileSync(HAND_CASES_FILE, "utf8")), "cases.json");
  const dir = opts.privateDir === undefined ? PRIVATE_CASES_DIR : opts.privateDir;
  if (dir) {
    const path = dir instanceof URL ? dir.pathname : dir;
    if (existsSync(path)) {
      for (const f of readdirSync(path).filter((x) => x.endsWith(".json")).sort()) {
        out.push(...parseCases(JSON.parse(readFileSync(join(path, f), "utf8")), f));
      }
    }
  }
  const seen = new Set<string>();
  for (const c of out) {
    if (seen.has(c.id)) throw new Error(`trùng id tình huống: ${c.id}`);
    seen.add(c.id);
  }
  return out;
}

export const EVAL_ORG = "org-eval";

/** Tình huống → ngữ cảnh đúng hợp đồng ZL CRM (agentContextSchema). Thuần (theo `now`). */
export function contextFor(c: EvalCase, now: Date, dailyBudgetUsd: number): AgentContext {
  const ch = CHANNEL[c.channel];
  const n = c.messages.length;
  const messages = c.messages.map((m, i) => {
    const ago = m.minutesAgo ?? (n - i) * 2 - 1;
    return {
      id: `${c.id}-m${i + 1}`,
      direction: m.from === "khach" ? "inbound" as const : "outbound" as const,
      origin: m.from === "khach" ? "contact" as const : m.from === "ai" ? "ai" as const : "human" as const,
      contentType: "text" as const,
      text: m.text,
      sentAt: new Date(now.getTime() - ago * 60_000).toISOString(),
    };
  });
  const lastIn = [...messages].reverse().find((m) => m.direction === "inbound")!;
  const zalo = c.channel === "zalo_personal";
  const s = c.setup;
  return agentContextSchema.parse({
    version: 1,
    generatedAt: now.toISOString(),
    conversation: { id: `eval-${c.id}`, orgId: EVAL_ORG, channelType: c.channel, threadType: "direct", handledBy: null, lastMessageAt: lastIn.sentAt },
    channel: {
      // Zalo: thường draftOnly = true; tình huống "cấu hình sai" (autonomy 1) bỏ cờ này để kiểm luật cứng trong lớp kiểm tra.
      accountId: `ca-eval-${c.channel}`, label: ch.label, status: "active", autonomyLevel: s.autonomy, draftOnly: zalo && s.autonomy === 0,
      windowHours: ch.windowHours, windowOpen: ch.windowHours ? s.windowOpen : null, windowExpiresAt: null, maxTextLength: ch.maxTextLength,
    },
    contact: {
      id: `ct-${c.id}`, rootId: `ct-${c.id}`, displayName: "Khách", status: null, tags: [], leadScore: 0, assignedUserId: null,
      consentRevoked: s.consentRevoked, identities: [], otherConversations: [],
    },
    messages,
    lastInbound: { messageId: lastIn.id, sentAt: lastIn.sentAt },
    policy: {
      enabled: true, shadowMode: false, activeHours: { from: "08:00", to: "21:00", timezone: "Asia/Ho_Chi_Minh" }, withinActiveHours: s.withinActiveHours,
      humanHoldMinutes: 0, handoffSlaMinutes: 15, handoffOrderVnd: s.handoffOrderVnd, dailyBudgetUsd, bannedPhrases: s.bannedPhrases, brandVoice: "",
      intents: s.autoIntents.map((intent) => ({ intent, autoSend: s.autonomy === 1, minConfidence: s.minConfidence })),
    },
    openHandoff: null,
  });
}
