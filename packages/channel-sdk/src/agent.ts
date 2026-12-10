/**
 * Hợp đồng bộ AI (Agent Runtime) ↔ ZL CRM — TAKI OmniChat GĐ3. Xem docs/adr/0004-agent-runtime-contract.md.
 *
 * Bộ AI là process riêng, đọc hàng đợi `agent-inbound`, KHÔNG giữ dữ liệu chat: lấy ngữ cảnh và ghi
 * từng lượt AI qua API nội bộ của ZL CRM (token nội bộ, chỉ 127.0.0.1).
 *
 *   GET  /api/internal/agent/context/:conversationId  → AgentContext
 *   POST /api/internal/agent/runs   body: AgentRunInput → AgentRunResult
 *
 * ZL CRM không dùng zod: nó kiểm tay (modules/agent-bridge/agent-bridge-validate.ts). Test hợp đồng
 * (crm-agent-contract.test.ts) chạy dữ liệu qua hàm THẬT của ZL CRM rồi kiểm bằng schema ở đây.
 */
import { z } from 'zod';
import { CHANNEL_TYPES, CONTENT_TYPES, MESSAGE_ORIGINS } from './index.ts';

export const AGENT_CONTEXT_VERSION = 1;
/** Số tin gần nhất trong ngữ cảnh (đặc tả mục 7.3). */
export const AGENT_CONTEXT_MESSAGES = 30;

/** Ai đang lo hội thoại (3 tab). null = chưa phân (hội thoại cũ / trước GĐ3). Cột có từ bước 2. */
export const HANDLED_BY = ['ai', 'human', 'done'] as const;
export type HandledBy = (typeof HANDLED_BY)[number];

const iso = z.iso.datetime({ offset: true });

export const agentContextMessageSchema = z.object({
  id: z.string().min(1),
  direction: z.enum(['inbound', 'outbound']),
  origin: z.enum(MESSAGE_ORIGINS),
  senderName: z.string().optional(),
  contentType: z.enum(CONTENT_TYPES),
  /** Văn bản (tin chữ) hoặc tên tệp/chú thích (ảnh, tệp). Không có = tin không chữ (sticker…). */
  text: z.string().optional(),
  sentAt: iso,
  /** Tin do AI gửi: lượt AI đã sinh ra nó. */
  agentRunId: z.string().optional(),
});
export type AgentContextMessage = z.infer<typeof agentContextMessageSchema>;

/** "HH:MM" giờ Việt Nam. */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/);

/**
 * Chưa có dòng agent_settings → mặc định an toàn: enabled=false, shadowMode=true.
 * Ý định không có trong `intents` = không được tự gửi (chỉ nháp).
 */
/*
 * ── Lô 11: Xưởng DNA doanh nghiệp ──
 * Mỗi tổ chức có DNA riêng gồm các mục cố định; chủ duyệt từng mục rồi kích hoạt một phiên bản.
 */
export const DNA_SECTIONS = [
  { key: 'ten', label: 'Tên thương hiệu', hint: 'Tên AI xưng khi nói chuyện với khách, ví dụ "TAKI Academy"', maxChars: 80, required: true },
  { key: 'mo_ta_ngan', label: 'Một câu: bán gì, cho ai', hint: 'Bộ phân loại tin nhắn dùng câu này để hiểu doanh nghiệp', maxChars: 200, required: true },
  { key: 'gioi_thieu', label: 'Giới thiệu doanh nghiệp', hint: 'Là ai, làm gì, khác biệt ở đâu', maxChars: 2000, required: true },
  { key: 'khach_hang', label: 'Khách hàng mục tiêu', hint: 'Ai mua, họ cần gì, họ hay lo điều gì', maxChars: 1500, required: false },
  { key: 'san_pham', label: 'Sản phẩm, dịch vụ chính', hint: 'Tên, công dụng, điểm mạnh. Giá để ở Bảng giá của Kho tri thức', maxChars: 3000, required: true },
  { key: 'giong_noi', label: 'Giọng nói, xưng hô', hint: 'Xưng gì, gọi khách là gì, trang trọng hay thân mật', maxChars: 1500, required: true },
  { key: 'chinh_sach', label: 'Chính sách', hint: 'Đổi trả, bảo hành, giao hàng, thanh toán, hoàn tiền', maxChars: 2000, required: false },
  { key: 'cam_noi', label: 'Điều cấm nói, cấm hứa', hint: 'Câu chữ, cam kết, so sánh AI không bao giờ được viết', maxChars: 1500, required: true },
] as const;
export type DnaSectionKey = (typeof DNA_SECTIONS)[number]['key'];
export const DNA_SECTION_KEYS = DNA_SECTIONS.map((s) => s.key) as readonly DnaSectionKey[];
/** Trần chữ của khối DNA đưa vào prompt. */
export const DNA_TEXT_MAX = 16_000;

export const agentDnaSchema = z.object({
  version: z.number().int().positive(),
  /** Tên AI xưng với khách. */
  brandName: z.string().trim().min(1).max(80),
  /** Một câu: bán gì, cho ai (bộ phân loại dùng). */
  brief: z.string().max(200),
  /** Khối DNA đã ghép (Markdown nhẹ). */
  text: z.string().min(1).max(DNA_TEXT_MAX),
});
export type AgentDna = z.infer<typeof agentDnaSchema>;

export const agentPolicySchema = z.object({
  /** Công tắc tổng. false → bộ AI không làm gì, kể cả nháp. */
  enabled: z.boolean(),
  /** Chạy bóng: AI soạn nhưng chỉ ghi lại (AgentRun.shadow = true), không hiện nháp, không gửi. */
  shadowMode: z.boolean(),
  activeHours: z.object({ from: hhmm, to: hhmm, timezone: z.literal('Asia/Ho_Chi_Minh') }),
  /** Lúc dựng ngữ cảnh có nằm trong giờ AI được tự gửi không. Ngoài giờ: chỉ nháp. */
  withinActiveHours: z.boolean(),
  /** Nhân viên vừa trả lời tay → AI im lặng bấy nhiêu phút. */
  humanHoldMinutes: z.number().int().nonnegative(),
  handoffSlaMinutes: z.number().int().positive(),
  /** Đơn từ mức này (VND) phải chuyển người. null = không xét. */
  handoffOrderVnd: z.number().int().nonnegative().nullable(),
  dailyBudgetUsd: z.number().nonnegative(),
  /** Cụm từ AI không bao giờ được viết (cộng thêm luật cứng trong code). */
  bannedPhrases: z.array(z.string().min(1)),
  /** Giọng thương hiệu (văn phong) chủ doanh nghiệp đặt. Rỗng = giọng mặc định. Không thay luật cứng. */
  brandVoice: z.string().max(2000).default(''),
  intents: z.array(z.object({
    intent: z.string().min(1),
    autoSend: z.boolean(),
    minConfidence: z.number().min(0).max(1),
  })),
  /**
   * Lô 7: bài học CHỦ ĐÃ DUYỆT. rules = điều cần nhớ; examples = câu mẫu vàng (câu khách → câu trả lời tốt).
   * Chỉ là CÁCH VIẾT, không phải nguồn sự thật (không vào `facts` của lớp kiểm tra). Thiếu (CRM cũ) → rỗng.
   */
  lessons: z.object({
    rules: z.array(z.string().min(1).max(300)).max(20),
    examples: z.array(z.object({
      intent: z.string().nullable(),
      question: z.string().min(1).max(300),
      answer: z.string().min(1).max(600),
    })).max(30),
  }).default({ rules: [], examples: [] }),
  /**
   * Lô 11: DNA doanh nghiệp CHỦ ĐÃ DUYỆT (bản đang dùng). Thay skill DNA mặc định của bộ AI; tên thương hiệu thay chữ
   * "TAKI" trong luật nền, bộ phân loại, câu nhận là AI. Là NGUỒN SỰ THẬT như skill DNA (vào `facts` của lớp kiểm tra).
   * null = tổ chức chưa có DNA → bộ AI dùng DNA mặc định của bản cài.
   */
  dna: agentDnaSchema.nullable().default(null),
});
export type AgentPolicy = z.infer<typeof agentPolicySchema>;

export const agentContextSchema = z.object({
  version: z.literal(AGENT_CONTEXT_VERSION),
  generatedAt: iso,
  conversation: z.object({
    id: z.string().min(1),
    orgId: z.string().min(1),
    /** Hội thoại Zalo cũ chưa có channel_type → zalo_personal. */
    channelType: z.enum(CHANNEL_TYPES),
    threadType: z.enum(['direct', 'group']),
    handledBy: z.enum(HANDLED_BY).nullable(),
    lastMessageAt: iso.nullable(),
  }),
  channel: z.object({
    accountId: z.string().nullable(),
    label: z.string(),
    /** active | paused | disconnected | archived · null = chưa có tài khoản kênh (Zalo trước đồng bộ). */
    status: z.string().nullable(),
    /** 0 chỉ nháp · 1 tự gửi có điều kiện · 2 tự gửi. Không có tài khoản kênh → 0. */
    autonomyLevel: z.number().int().min(0).max(2),
    /** Zalo cá nhân 1-1: LUÔN true — AI không bao giờ được tự gửi (luật cứng 1.5). */
    draftOnly: z.boolean(),
    /** Cửa sổ trả lời của nền tảng (Messenger/IG: 24h). null = kênh không giới hạn. */
    windowHours: z.number().int().positive().nullable(),
    windowOpen: z.boolean().nullable(),
    windowExpiresAt: iso.nullable(),
    maxTextLength: z.number().int().positive(),
  }),
  /**
   * Hồ sơ khách đã GỘP (gốc + hồ sơ con do nhân viên gộp hoặc danh tính đã xác thực — luật GĐ2).
   * Cố ý KHÔNG có SĐT, email, địa chỉ, ghi chú nội bộ: bộ AI cần thì gọi công cụ (bước 9), có ghi nhật ký.
   */
  contact: z.object({
    id: z.string().min(1),
    rootId: z.string().min(1),
    displayName: z.string().nullable(),
    status: z.string().nullable(),
    tags: z.array(z.string()),
    leadScore: z.number().int(),
    assignedUserId: z.string().nullable(),
    /** Khách đã rút đồng ý nhận tin → AI không chủ động nhắn. */
    consentRevoked: z.boolean(),
    identities: z.array(z.object({
      channelType: z.string(),
      displayName: z.string().nullable(),
      verified: z.boolean(),
    })),
    /** Lô 7b: trí nhớ theo khách — điều khách từng tự kể (mới nhất trước, tối đa 10). Nhân viên xem / xoá được. */
    memory: z.array(z.string().min(1).max(160)).max(10).default([]),
    /** Hội thoại khác của cùng khách (mọi kênh) — để AI biết khách đã nói chuyện ở đâu. */
    otherConversations: z.array(z.object({
      id: z.string().min(1),
      channelType: z.enum(CHANNEL_TYPES),
      lastMessageAt: iso.nullable(),
    })),
  }).nullable(),
  /** Cũ → mới, tối đa AGENT_CONTEXT_MESSAGES, bỏ tin đã thu hồi. */
  messages: z.array(agentContextMessageSchema).max(AGENT_CONTEXT_MESSAGES),
  lastInbound: z.object({ messageId: z.string().min(1), sentAt: iso }).nullable(),
  /** Cài đặt bộ AI của tổ chức + chính sách theo ý định của tài khoản kênh này (bước 2). */
  policy: agentPolicySchema,
  /** Lượt chuyển người chưa xong của hội thoại — có thì AI không trả lời (người đang lo). */
  openHandoff: z.object({ id: z.string().min(1), reason: z.string().min(1), createdAt: iso }).nullable(),
});
export type AgentContext = z.infer<typeof agentContextSchema>;

/**
 * Trạng thái bộ AI được ghi khi tạo lượt. Các trạng thái sau (approved / sent / rejected) do ZL CRM
 * chuyển khi người duyệt bấm hoặc khi tin đã ra kênh — bộ AI không tự ghi.
 */
export const AGENT_RUN_CREATE_STATUSES = ['drafted', 'blocked', 'handoff', 'skipped'] as const;
export type AgentRunCreateStatus = (typeof AGENT_RUN_CREATE_STATUSES)[number];

export const guardrailHitSchema = z.object({
  rule: z.string().min(1).max(64),
  action: z.enum(['allow', 'rewrite', 'block']),
  detail: z.string().max(500).optional(),
});
export type GuardrailHit = z.infer<typeof guardrailHitSchema>;

/**
 * Kết quả một lần gọi công cụ (bước 9): read = đọc xong · done = ĐÃ ghi vào ZL CRM · proposed = đề xuất chờ người xác nhận
 * (đơn nháp) · shadow = chạy bóng, chỉ ghi lại · skipped = không chạy (nháp bị chặn / bị thay) · rejected = dữ liệu sai / bị từ chối.
 */
export const AGENT_TOOL_CALL_STATUSES = ['read', 'done', 'proposed', 'shadow', 'skipped', 'rejected'] as const;

export const agentRunInputSchema = z.object({
  /** uuid do bộ AI sinh — KHOÁ CHỐNG TRÙNG: gửi lại cùng id → không tạo lượt thứ hai. */
  id: z.uuid(),
  conversationId: z.string().min(1),
  /** Tin khách đã kích hoạt lượt này (tin cuối trong lô đã gom). */
  messageId: z.string().min(1).optional(),
  agent: z.string().min(1).max(64),
  intent: z.string().max(64).optional(),
  confidence: z.number().min(0).max(1).optional(),
  model: z.string().max(100).optional(),
  promptTokens: z.number().int().nonnegative().optional(),
  completionTokens: z.number().int().nonnegative().optional(),
  /**
   * Công cụ AI đã gọi trong lượt (bước 9). detail: tóm tắt tiếng Việt (không SĐT/email) — "việc AI đã làm" trên thanh nháp
   * lấy từ đây với các công cụ ghi đã chạy (done) hoặc đề xuất (proposed).
   */
  toolsCalled: z.array(z.object({
    name: z.string().min(1).max(64),
    ok: z.boolean(),
    status: z.enum(AGENT_TOOL_CALL_STATUSES).optional(),
    detail: z.string().max(300).optional(),
  })).max(50).default([]),
  draftText: z.string().max(20_000).optional(),
  status: z.enum(AGENT_RUN_CREATE_STATUSES),
  guardrailHits: z.array(guardrailHitSchema).max(50).default([]),
  /** Đoạn tri thức đã dùng để trả lời (bước 8) — để người duyệt xem AI dựa vào đâu. */
  sources: z.array(z.object({
    docId: z.string().min(1).max(64),
    chunkId: z.string().min(1).max(64).optional(),
    title: z.string().max(200).optional(),
  })).max(20).default([]),
  latencyMs: z.number().int().nonnegative().optional(),
  /** Lô 7b: điều khách tự kể trong lượt này (bộ phân loại rút) → ZL CRM lưu vào trí nhớ theo khách nếu tổ chức bật. */
  customerFacts: z.array(z.string().min(1).max(160)).max(5).optional(),
  /** Tiền Claude API của lượt này (USD) — cộng dồn để giữ trần ngân sách ngày. */
  costUsd: z.number().nonnegative().max(1000).optional(),
  /** Lượt chạy bóng: chỉ để đo, không hiện cho nhân viên. */
  shadow: z.boolean().default(false),
  /**
   * Bước 6 — quyết định của lớp kiểm tra (ADR 0007) cho lượt "drafted" không chạy bóng:
   * draft → ZL CRM đưa nháp lên thanh nháp; auto_send → bộ AI gọi POST /runs/:id/send ngay sau đó
   * (ZL CRM kiểm lại lần nữa; không gửi được thì tự đưa về thanh nháp). Thiếu = draft.
   */
  delivery: z.enum(['draft', 'auto_send']).optional(),
}).refine((r) => r.status !== 'drafted' || (r.draftText !== undefined && r.draftText.trim().length > 0), {
  message: 'Lượt "drafted" phải có draftText',
});
export type AgentRunInput = z.input<typeof agentRunInputSchema>;

export interface AgentRunResult {
  id: string;
  status: 'created' | 'duplicate';
}

/**
 * POST /api/internal/agent/runs/:id/send (bước 6) — kết quả tự gửi một lượt AI:
 * - sent: đã tới kênh · unknown: chưa rõ (webhook vọng lại sẽ xác nhận) — đều KHÔNG gửi lại
 * - drafted: ZL CRM không cho tự gửi (reason) → đã đưa nháp lên thanh nháp cho người duyệt
 * - failed: kênh từ chối → đã đưa nháp lên thanh nháp
 * - stale: hội thoại đã có tin mới / người đã trả lời → bỏ, không nháp
 * - duplicate: lượt này đã xử lý trước đó
 */
export const AGENT_SEND_STATUSES = ['sent', 'unknown', 'drafted', 'failed', 'stale', 'duplicate'] as const;
export type AgentSendStatus = (typeof AGENT_SEND_STATUSES)[number];
export interface AgentSendResult {
  runId: string;
  status: AgentSendStatus;
  reason?: string;
  messageId?: string;
}

/**
 * POST /api/internal/agent/handoff (bước 7) — chuyển hội thoại cho người. ZL CRM tạo Handoff (hạn SLA), giao người
 * phụ trách khách (không có thì admin), đặt handledBy = human, phát thông báo. Khoá chống trùng: agentRunId.
 */
export const HANDOFF_REASONS = [
  'customer_request', // khách đòi gặp người
  'negative_sentiment', // bức xúc, cần gấp
  'low_confidence', // không chắc khách muốn gì
  'repeated_question', // AI đã trả lời mà khách hỏi lại cùng ý
  'high_value_order', // đơn từ ngưỡng tiền phải người lo
  'complaint', // khiếu nại, đòi hoàn tiền
  'guardrail', // lớp kiểm tra chặn câu trả lời / model từ chối
  'budget', // hết trần chi tiêu ngày
  'ai_error', // model lỗi
  'manual', // nhân viên / công cụ chuyển tay
] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export const agentHandoffInputSchema = z.object({
  conversationId: z.string().min(1),
  /** Lượt AI dẫn tới chuyển người — gửi lại cùng lượt → "duplicate". */
  agentRunId: z.uuid().optional(),
  reason: z.enum(HANDOFF_REASONS),
  /** Tóm tắt cho người nhận: lý do + khách muốn gì. */
  summary: z.string().trim().min(1).max(1000),
  fromAgent: z.string().min(1).max(64),
});
export type AgentHandoffInput = z.input<typeof agentHandoffInputSchema>;

/**
 * created: đã tạo · duplicate: lượt này đã chuyển rồi · already_open: hội thoại đang có chuyển người chưa xong
 * (không tạo thêm, không báo thêm).
 */
export const AGENT_HANDOFF_STATUSES = ['created', 'duplicate', 'already_open'] as const;
export interface AgentHandoffResult {
  handoffId: string;
  status: (typeof AGENT_HANDOFF_STATUSES)[number];
  toUserId: string | null;
  slaDueAt: string;
}

export function parseAgentHandoffInput(input: unknown): { ok: true; value: z.output<typeof agentHandoffInputSchema> } | { ok: false; error: string } {
  const r = agentHandoffInputSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

/**
 * GET /api/internal/agent/knowledge?orgId=&q= (bước 8) — kho tri thức cho một lượt:
 * - full: kho nhỏ → NGUYÊN kho, thứ tự cố định (bảng giá → FAQ → tài liệu) để đưa vào phần prompt được cache
 * - search: kho lớn → các đoạn tìm thấy theo câu khách · empty: chưa có tài liệu nào
 * hits = id đoạn khớp câu khách nhất (nguồn trích dẫn của nháp).
 */
export const agentKnowledgeSchema = z.object({
  mode: z.enum(['full', 'search', 'empty']),
  chunks: z.array(z.object({
    chunkId: z.string().min(1),
    docId: z.string().min(1),
    title: z.string(),
    kind: z.string(),
    content: z.string(),
  })),
  hits: z.array(z.string()),
  totalChars: z.number().int().nonnegative(),
});
export type AgentKnowledge = z.infer<typeof agentKnowledgeSchema>;

export function parseAgentKnowledge(input: unknown): { ok: true; value: AgentKnowledge } | { ok: false; error: string } {
  const r = agentKnowledgeSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

export function parseAgentContext(input: unknown): { ok: true; value: AgentContext } | { ok: false; error: string } {
  const r = agentContextSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

export function parseAgentRunInput(input: unknown): { ok: true; value: z.output<typeof agentRunInputSchema> } | { ok: false; error: string } {
  const r = agentRunInputSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

/**
 * ── Công cụ cho AI (bước 9, ADR 0011) ──
 *
 * Công cụ GHI chạy ở ZL CRM, luôn trên ĐÚNG khách của hội thoại (không nhận id khách từ model), có ghi nhật ký
 * (agent_actions + activity_logs, người làm = "Trợ lý AI"). Mỗi công cụ ghi tối đa MỘT lần mỗi lượt (khoá: lượt × công cụ).
 *
 *   POST /api/internal/agent/actions  body: AgentActionInput → AgentActionResult
 *     dryRun = true  → chỉ kiểm (khách, tag, trạng thái, ngày giờ…), không ghi gì — dùng khi model gọi công cụ
 *     dryRun = false → thực hiện (sau khi nháp qua lớp kiểm tra) · shadow = true → chỉ ghi lại, không đổi gì
 *   422 = dữ liệu không hợp lệ (tag không có, trạng thái không được đổi…) — lỗi đưa lại cho model, không thử lại.
 *
 *   GET /api/internal/agent/tools/profile/:conversationId → AgentCustomerProfile (SĐT/email chỉ dạng che)
 *   GET /api/internal/agent/tools/phones/:conversationId  → { phones: string[] } — CHỈ để tra đơn, không đưa cho model
 *   GET /api/internal/agent/knowledge/search?orgId=&q=    → { results: AgentKnowledge["chunks"] } (tối đa 5)
 */
export const AGENT_WRITE_TOOLS = ['set_status', 'add_tags', 'create_appointment', 'draft_order'] as const;
export type AgentWriteTool = (typeof AGENT_WRITE_TOOLS)[number];
export const APPOINTMENT_TYPES = ['call', 'meeting', 'message', 'follow_up'] as const;

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const agentActionArgsSchema = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('set_status'), input: z.object({ status: z.string().trim().min(1).max(100) }) }),
  z.object({ tool: z.literal('add_tags'), input: z.object({ tags: z.array(z.string().trim().min(1).max(100)).min(1).max(3) }) }),
  z.object({
    tool: z.literal('create_appointment'),
    input: z.object({
      date: ymd,
      time: hhmm.optional(),
      type: z.enum(APPOINTMENT_TYPES),
      title: z.string().trim().min(1).max(200),
      note: z.string().trim().max(1000).optional(),
    }),
  }),
  z.object({
    tool: z.literal('draft_order'),
    input: z.object({
      items: z.array(z.object({
        name: z.string().trim().min(1).max(200),
        quantity: z.number().int().min(1).max(100),
        unitPriceVnd: z.number().int().nonnegative().max(10_000_000_000).optional(),
      })).min(1).max(20),
      note: z.string().trim().max(1000).optional(),
    }),
  }),
]);

export const agentActionInputSchema = z.object({
  conversationId: z.string().min(1).max(100),
  agentRunId: z.uuid(),
  dryRun: z.boolean().default(false),
  shadow: z.boolean().default(false),
}).and(agentActionArgsSchema);
export type AgentActionInput = z.input<typeof agentActionInputSchema>;

/** valid: kiểm xong (dryRun) · done / proposed / shadow: như AGENT_TOOL_CALL_STATUSES · duplicate: lượt này đã gọi công cụ này. */
export const AGENT_ACTION_STATUSES = ['valid', 'done', 'proposed', 'shadow', 'duplicate'] as const;
export interface AgentActionResult {
  actionId: string | null;
  status: (typeof AGENT_ACTION_STATUSES)[number];
  /** Tóm tắt tiếng Việt cho model và nhật ký — không SĐT / email. */
  summary: string;
}

export function parseAgentActionInput(input: unknown): { ok: true; value: z.output<typeof agentActionInputSchema> } | { ok: false; error: string } {
  const r = agentActionInputSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

/** Hồ sơ khách cho công cụ "xem hồ sơ khách" — SĐT / email chỉ dạng che (0912***678). */
export const agentCustomerProfileSchema = z.object({
  name: z.string().nullable(),
  status: z.string().nullable(),
  /** Trạng thái AI được phép đổi sang (chưa kết thúc, xếp sau trạng thái hiện tại). */
  statusOptions: z.array(z.string()),
  tags: z.array(z.string()),
  /** Tag có sẵn AI được gắn (tối đa 60). AI không tạo tag mới. */
  tagOptions: z.array(z.string()),
  assignee: z.string().nullable(),
  phoneMasked: z.string().nullable(),
  emailMasked: z.string().nullable(),
  upcomingAppointments: z.array(z.object({ date: ymd, time: z.string().nullable(), type: z.string().nullable(), title: z.string().nullable() })),
  pendingOrderDrafts: z.number().int().nonnegative(),
});
export type AgentCustomerProfile = z.infer<typeof agentCustomerProfileSchema>;

export function parseAgentCustomerProfile(input: unknown): { ok: true; value: AgentCustomerProfile } | { ok: false; error: string } {
  const r = agentCustomerProfileSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

/*
 * ── Bước 11: Trợ lý AI cho nhân viên (cột phải của màn chat) ──
 * ZL CRM xếp job lên hàng đợi `agent-assist` (bus) rồi chờ kết quả (BullMQ waitUntilFinished). Bộ AI đọc ngữ cảnh như
 * lượt thường, gọi model, TRẢ kết quả trong job — không ghi gì vào ZL CRM. ZL CRM ghi tiền (agent_runs, agent
 * 'assistant', status 'assist') để trần chi tiêu ngày tính cả việc này. Kết quả chỉ nhân viên thấy, không gửi khách;
 * đơn / lịch chỉ là NHÁP để nhân viên sửa rồi tự bấm tạo.
 */
export const AGENT_ASSIST_TASKS = ['summary', 'next_step', 'translate', 'draft_order', 'draft_appointment'] as const;
export type AgentAssistTask = (typeof AGENT_ASSIST_TASKS)[number];
export const ASSIST_LANGS = ['vi', 'en', 'zh', 'ko', 'ja', 'th'] as const;
/** Bộ AI tự huỷ lời gọi model sau ngần này; ZL CRM chờ lâu hơn một chút. */
export const AGENT_ASSIST_TIMEOUT_MS = 60_000;

export const agentAssistJobSchema = z.object({
  orgId: z.string().min(1).max(100),
  conversationId: z.string().min(1).max(100),
  task: z.enum(AGENT_ASSIST_TASKS),
  /** Dịch sang tiếng nào. Không có: dịch tin khách → tiếng Việt; dịch `text` → tiếng của khách. */
  targetLang: z.enum(ASSIST_LANGS).optional(),
  /** Dịch đoạn nhân viên đang soạn. Không có = dịch các tin khách gần nhất. */
  text: z.string().trim().min(1).max(4000).optional(),
  /** Id nhân viên bấm (ghi nhật ký) — không đưa cho model. */
  requestedBy: z.string().min(1).max(100),
});
export type AgentAssistJob = z.input<typeof agentAssistJobSchema>;

export const assistOrderSchema = z.object({
  items: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    quantity: z.number().int().min(1).max(100),
    unitPriceVnd: z.number().int().nonnegative().max(10_000_000_000).nullable(),
  })).max(20),
  note: z.string().max(1000),
});
export const assistAppointmentSchema = z.object({
  date: ymd.nullable(),
  time: hhmm.nullable(),
  type: z.enum(APPOINTMENT_TYPES),
  title: z.string().trim().max(200),
  note: z.string().max(1000),
});

const assistCost = {
  model: z.string().nullable(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  latencyMs: z.number().int().nonnegative(),
};
export const AGENT_ASSIST_FAIL_REASONS = ['budget', 'no_key', 'refusal', 'error', 'bad_output', 'not_found', 'empty'] as const;
export const agentAssistResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    task: z.enum(AGENT_ASSIST_TASKS),
    /** Chữ cho nhân viên đọc (tóm tắt, gợi ý, bản dịch, hoặc ghi chú kèm đơn / lịch). */
    text: z.string().max(4000),
    /** Câu nên nhắn khách (next_step) — nhân viên bấm "Đưa vào ô soạn". */
    reply: z.string().max(2000).nullable(),
    order: assistOrderSchema.nullable(),
    appointment: assistAppointmentSchema.nullable(),
    ...assistCost,
  }),
  z.object({
    ok: z.literal(false),
    task: z.enum(AGENT_ASSIST_TASKS),
    reason: z.enum(AGENT_ASSIST_FAIL_REASONS),
    /** Lời báo tiếng Việt cho nhân viên — không chứa nội dung tin. */
    message: z.string().max(300),
    ...assistCost,
  }),
]);
export type AgentAssistResult = z.infer<typeof agentAssistResultSchema>;

export function parseAgentAssistJob(input: unknown): { ok: true; value: z.output<typeof agentAssistJobSchema> } | { ok: false; error: string } {
  const r = agentAssistJobSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}
export function parseAgentAssistResult(input: unknown): { ok: true; value: AgentAssistResult } | { ok: false; error: string } {
  const r = agentAssistResultSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}

/*
 * ── Lô 11: AI soạn nháp DNA ──
 * ZL CRM xếp job tên 'dna' lên hàng `agent-assist` rồi chờ. Bộ AI đọc phần giới thiệu chủ dán + kho tri thức của tổ
 * chức, gọi model, TRẢ các mục DNA trong job. Không ghi gì vào ZL CRM; chủ duyệt từng mục ở Cài đặt AI.
 */
export const agentDnaJobSchema = z.object({
  orgId: z.string().min(1).max(100),
  /** Giới thiệu chủ dán (website, fanpage, lời tự kể). Có thể rỗng nếu kho tri thức đã đủ. */
  intro: z.string().max(20_000),
  /** Mục đã duyệt: giữ nguyên, model chỉ soạn các mục còn lại (và đọc mục đã duyệt làm bối cảnh). */
  approved: z.record(z.string(), z.string().max(4000)).default({}),
  dailyBudgetUsd: z.number().nonnegative(),
  requestedBy: z.string().min(1).max(100),
});
export type AgentDnaJob = z.input<typeof agentDnaJobSchema>;

export const agentDnaResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), sections: z.record(z.string(), z.string().max(4000)), ...assistCost }),
  z.object({ ok: z.literal(false), reason: z.enum(AGENT_ASSIST_FAIL_REASONS), message: z.string().max(300), ...assistCost }),
]);
export type AgentDnaResult = z.infer<typeof agentDnaResultSchema>;

export function parseAgentDnaJob(input: unknown): { ok: true; value: z.output<typeof agentDnaJobSchema> } | { ok: false; error: string } {
  const r = agentDnaJobSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}
export function parseAgentDnaResult(input: unknown): { ok: true; value: AgentDnaResult } | { ok: false; error: string } {
  const r = agentDnaResultSchema.safeParse(input);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: z.prettifyError(r.error) };
}
