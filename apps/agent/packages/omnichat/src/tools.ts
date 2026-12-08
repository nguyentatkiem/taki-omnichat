/**
 * tools.ts — công cụ của bộ AI trong lượt soạn trả lời (GĐ3 bước 9, ADR 0011).
 *
 * Mọi công cụ chỉ chạm KHÁCH CỦA HỘI THOẠI NÀY (ZL CRM tự lấy từ conversationId — model không chọn được khách khác).
 *   đọc    customer_profile · search_knowledge · lookup_orders (Pancake, chỉ khi đã cấu hình)
 *   ghi    set_status · add_tags · create_appointment · draft_order — trong vòng chỉ KIỂM (dryRun) rồi XẾP HÀNG;
 *          chỉ làm thật sau khi câu trả lời qua lớp kiểm tra (hoặc khi AI chuyển người). Bị chặn / có tin mới → bỏ.
 *          Đơn hàng chỉ là ĐƠN NHÁP chờ nhân viên xác nhận. Chạy bóng → ZL CRM chỉ ghi lại, không làm gì.
 *   điều khiển  handoff — dừng vòng, chuyển người.
 * Mỗi công cụ ghi tối đa một lần mỗi lượt. Lỗi dữ liệu trả lại model (isError) để model tự sửa; lỗi hạ tầng (ZL CRM
 * tạm lỗi) ném RetryableTurnError để cả lượt chạy lại (việc ghi có khoá lượt × công cụ nên không làm hai lần).
 */
import { z } from "zod";
import {
  AGENT_WRITE_TOOLS, APPOINTMENT_TYPES, agentActionArgsSchema,
  type AgentRunInput, type AgentWriteTool, type HandoffReason,
} from "@opc/channel-sdk/agent";
import type { ClaudeTool, ClaudeToolOutcome } from "@dotaka/llm-gateway/claude-api";
import { CrmError, type CrmApi, type KnowledgeChunk } from "./crm-client.ts";
import { PancakeError, type OrderBrief, type PancakeApi } from "./pancake.ts";

/** Lỗi đáng chạy lại cả lượt (trùng tên với pipeline — pipeline import lại từ đây). */
export class RetryableTurnError extends Error {}

type ToolCall = NonNullable<AgentRunInput["toolsCalled"]>[number];

const READ_TOOLS: ClaudeTool[] = [
  {
    name: "customer_profile",
    description: "Xem hồ sơ của khách đang chat: tên, trạng thái, nhãn, người phụ trách, lịch hẹn sắp tới, đơn nháp đang chờ; kèm danh sách trạng thái và nhãn được phép dùng. Gọi trước khi đổi trạng thái hoặc gắn nhãn.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "search_knowledge",
    description: "Tìm trong kho tri thức của TAKI (bảng giá, câu hỏi thường gặp, tài liệu sản phẩm) khi tài liệu đã có chưa đủ để trả lời. Trả về tối đa 5 đoạn.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Từ khoá tiếng Việt, ví dụ: học phí khoá AI cho CEO" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
];

const ORDER_TOOL: ClaudeTool = {
  name: "lookup_orders",
  description: "Tra các đơn hàng gần nhất của khách đang chat (theo SĐT trong hồ sơ) trên hệ thống bán hàng: mã đơn, trạng thái, tổng tiền, sản phẩm. Dùng khi khách hỏi về đơn đã đặt.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
};

const WRITE_TOOLS: ClaudeTool[] = [
  {
    name: "set_status",
    description: "Đổi trạng thái chăm sóc của khách sang bước tiếp theo. Chỉ dùng tên trong statusOptions của customer_profile; không lùi trạng thái. Chỉ thực hiện sau khi câu trả lời được duyệt.",
    input_schema: { type: "object", properties: { status: { type: "string" } }, required: ["status"], additionalProperties: false },
  },
  {
    name: "add_tags",
    description: "Gắn tối đa 3 nhãn có sẵn cho khách (chỉ dùng tên trong tagOptions của customer_profile, không tạo nhãn mới).",
    input_schema: {
      type: "object",
      properties: { tags: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3 } },
      required: ["tags"],
      additionalProperties: false,
    },
  },
  {
    name: "create_appointment",
    description: "Đặt lịch hẹn với khách (gọi lại, gặp, nhắn lại, chăm sóc lại) khi khách đã đồng ý một thời điểm cụ thể. Ngày giờ theo giờ Việt Nam, trong tương lai, tối đa 90 ngày tới. Lịch giao cho người phụ trách khách.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM (24 giờ); bỏ trống nếu khách chưa chọn giờ" },
        type: { type: "string", enum: [...APPOINTMENT_TYPES], description: "call = gọi điện, meeting = gặp, message = nhắn tin, follow_up = chăm sóc lại" },
        title: { type: "string", description: "Việc cần làm, ngắn gọn" },
        note: { type: "string" },
      },
      required: ["date", "type", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "draft_order",
    description: "Tạo ĐƠN NHÁP khi khách đã chốt mua sản phẩm cụ thể. Đơn KHÔNG được tạo thật: nhân viên sẽ kiểm tra và xác nhận. Giá chỉ ghi khi có trong bảng giá. Không nói với khách là đơn đã tạo xong.",
    input_schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              quantity: { type: "integer", minimum: 1, maximum: 100 },
              unitPriceVnd: { type: "integer", minimum: 0, description: "Đơn giá theo bảng giá (VND)" },
            },
            required: ["name", "quantity"],
            additionalProperties: false,
          },
        },
        note: { type: "string" },
      },
      required: ["items"],
      additionalProperties: false,
    },
  },
];

export const TOOL_HANDOFF_REASONS = ["customer_request", "complaint", "high_value_order", "negative_sentiment", "other"] as const;
const HANDOFF_TOOL: ClaudeTool = {
  name: "handoff",
  description: "Chuyển cuộc chat cho tư vấn viên khi việc vượt quá khả năng hoặc quyền của bạn (khách muốn gặp người, khiếu nại, đơn lớn, cần quyết định của nhân viên). Sau khi gọi, bạn không trả lời khách nữa.",
  input_schema: {
    type: "object",
    properties: {
      reason: { type: "string", enum: [...TOOL_HANDOFF_REASONS] },
      note: { type: "string", description: "Ghi chú ngắn cho tư vấn viên: khách cần gì, đã nói gì" },
    },
    required: ["reason", "note"],
    additionalProperties: false,
  },
};

/** Danh sách công cụ — cố định trong một process (đổi là mất cache). Có Pancake thì thêm tra đơn. */
export function toolDefs(withOrders: boolean): ClaudeTool[] {
  return [...READ_TOOLS, ...(withOrders ? [ORDER_TOOL] : []), ...WRITE_TOOLS, HANDOFF_TOOL];
}

const searchInput = z.object({ query: z.string().trim().min(1).max(300) });
const handoffInput = z.object({ reason: z.enum(TOOL_HANDOFF_REASONS), note: z.string().trim().max(500).default("") });

const vnd = (n: number) => `${n.toLocaleString("vi-VN")}đ`;

/** Đơn Pancake → chữ cho model (không địa chỉ / SĐT). Thuần. */
export function ordersText(orders: OrderBrief[]): string {
  if (!orders.length) return "Không tìm thấy đơn nào theo SĐT của khách.";
  return orders.map((o) => {
    const day = o.createdAt ? o.createdAt.slice(0, 10) : "?";
    return `- Đơn ${o.code} · ${day} · ${o.status} · ${vnd(o.totalVnd)}${o.items.length ? ` · ${o.items.join(", ")}` : ""}`;
  }).join("\n");
}

function isWrite(name: string): name is AgentWriteTool {
  return (AGENT_WRITE_TOOLS as readonly string[]).includes(name);
}

function issue(err: z.ZodError): string {
  return err.issues.slice(0, 3).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
}

interface PendingWrite {
  tool: AgentWriteTool;
  input: unknown;
  summary: string;
}

export interface TurnToolsEnv {
  crm: CrmApi;
  pancake: PancakeApi | null;
  conversationId: string;
  orgId: string;
  runId: string;
  log?: (line: string) => void;
}

/** Công cụ của MỘT lượt: chạy công cụ model gọi, giữ việc ghi chờ làm, ghi lại để đưa vào AgentRun. */
export class TurnTools {
  readonly calls: ToolCall[] = [];
  /** Thông tin công cụ đưa về (kho tri thức, đơn hàng) — thêm vào "tài liệu" của lớp kiểm tra. */
  readonly facts: string[] = [];
  /** Đoạn tri thức tìm được — nguồn trích dẫn. */
  readonly found: KnowledgeChunk[] = [];
  handoff: { reason: HandoffReason; note: string } | null = null;
  private readonly pending: PendingWrite[] = [];
  private readonly used = new Set<string>();

  constructor(private readonly env: TurnToolsEnv) {}

  defs(): ClaudeTool[] {
    return toolDefs(this.env.pancake !== null);
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  private infra(err: unknown): never {
    throw new RetryableTurnError((err as Error).message);
  }

  /** Lỗi khi gọi ZL CRM: tạm lỗi → chạy lại lượt; dữ liệu sai → báo model. */
  private crmFail(name: string, err: unknown, status: ToolCall["status"] = "rejected"): ClaudeToolOutcome {
    if (err instanceof CrmError && err.retryable) this.infra(err);
    if (!(err instanceof CrmError)) throw err;
    this.calls.push({ name, ok: false, status, detail: err.detail.slice(0, 300) });
    return { text: `Không làm được: ${err.detail}`, isError: true };
  }

  async run(name: string, input: unknown): Promise<ClaudeToolOutcome> {
    if (this.calls.length >= 50) return { text: "Quá số lần dùng công cụ.", isError: true };
    if (isWrite(name)) return this.write(name, input);
    switch (name) {
      case "customer_profile": {
        try {
          const p = await this.env.crm.profile(this.env.conversationId);
          this.calls.push({ name, ok: true, status: "read" });
          return { text: JSON.stringify(p), mask: true };
        } catch (err) {
          return this.crmFail(name, err);
        }
      }
      case "search_knowledge": {
        const q = searchInput.safeParse(input ?? {});
        if (!q.success) return { text: `Sai dữ liệu: ${issue(q.error)}`, isError: true };
        try {
          const hits = await this.env.crm.knowledgeSearch(this.env.orgId, q.data.query);
          this.calls.push({ name, ok: true, status: "read", detail: `${hits.length} đoạn` });
          for (const h of hits) {
            if (!this.found.some((f) => f.chunkId === h.chunkId)) this.found.push(h);
            this.facts.push(h.content);
          }
          if (!hits.length) return { text: "Không tìm thấy trong kho tri thức." };
          return { text: hits.map((h) => `[${h.title}]\n${h.content}`).join("\n\n") };
        } catch (err) {
          return this.crmFail(name, err);
        }
      }
      case "lookup_orders": {
        if (!this.env.pancake) return { text: "Chưa kết nối hệ thống đơn hàng.", isError: true };
        let phones: string[];
        try {
          phones = await this.env.crm.phones(this.env.conversationId);
        } catch (err) {
          return this.crmFail(name, err);
        }
        if (!phones.length) {
          this.calls.push({ name, ok: true, status: "read", detail: "khách chưa có SĐT" });
          return { text: "Hồ sơ khách chưa có SĐT nên không tra được đơn. Có thể xin khách SĐT đặt hàng hoặc chuyển tư vấn viên." };
        }
        try {
          const orders = await this.env.pancake.ordersByPhones(phones);
          const text = ordersText(orders);
          this.calls.push({ name, ok: true, status: "read", detail: `${orders.length} đơn` });
          if (orders.length) this.facts.push(text);
          return { text, mask: true };
        } catch (err) {
          if (err instanceof PancakeError && err.retryable) {
            this.calls.push({ name, ok: false, status: "rejected", detail: "Pancake tạm lỗi" });
            return { text: "Hệ thống đơn hàng đang tạm lỗi, chưa tra được. Có thể hẹn khách kiểm tra lại hoặc chuyển tư vấn viên.", isError: true };
          }
          this.env.log?.(`[omnichat] tra đơn lỗi: ${(err as Error).message}`);
          this.calls.push({ name, ok: false, status: "rejected", detail: "Pancake từ chối" });
          return { text: "Không tra được đơn lúc này.", isError: true };
        }
      }
      case "handoff": {
        const h = handoffInput.safeParse(input ?? {});
        if (!h.success) return { text: `Sai dữ liệu: ${issue(h.error)}`, isError: true };
        this.handoff = { reason: h.data.reason === "other" ? "manual" : h.data.reason, note: h.data.note };
        this.calls.push({ name, ok: true, status: "done", detail: h.data.reason });
        return { text: "Đã chuyển cho tư vấn viên.", stop: true };
      }
      default:
        return { text: `Không có công cụ ${name}.`, isError: true };
    }
  }

  /** Công cụ ghi trong vòng: kiểm (dryRun) rồi xếp hàng chờ làm. */
  private async write(tool: AgentWriteTool, input: unknown): Promise<ClaudeToolOutcome> {
    if (this.used.has(tool)) return { text: `Lượt này đã dùng ${tool} rồi — mỗi việc chỉ một lần mỗi lượt.`, isError: true };
    const args = agentActionArgsSchema.safeParse({ tool, input: input ?? {} });
    if (!args.success) return { text: `Sai dữ liệu: ${issue(args.error)}`, isError: true };
    this.used.add(tool);
    try {
      const r = await this.env.crm.action({ conversationId: this.env.conversationId, agentRunId: this.env.runId, dryRun: true, ...args.data });
      if (r.status === "duplicate") {
        // Lần chạy trước của chính lượt này đã làm rồi (lượt được chạy lại sau lỗi).
        this.calls.push({ name: tool, ok: true, status: tool === "draft_order" ? "proposed" : "done", detail: r.summary.slice(0, 300) });
        return { text: `Việc này đã được ghi nhận trước đó: ${r.summary}` };
      }
      this.pending.push({ tool, input: args.data.input, summary: r.summary });
      return {
        text: tool === "draft_order"
          ? `Đã chuẩn bị đơn nháp (chờ nhân viên xác nhận, CHƯA phải đơn thật): ${r.summary}`
          : `Đã ghi nhận, sẽ thực hiện khi câu trả lời được duyệt: ${r.summary}`,
      };
    } catch (err) {
      this.used.delete(tool); // cho model sửa và gọi lại
      return this.crmFail(tool, err);
    }
  }

  /**
   * Làm thật các việc ghi đang chờ (câu trả lời đã qua lớp kiểm tra, hoặc AI chuyển người). shadow → ZL CRM chỉ ghi
   * lại. Trả số việc bị ZL CRM từ chối (lượt khi đó chỉ để nháp). ZL CRM tạm lỗi → RetryableTurnError.
   */
  async commit(shadow: boolean): Promise<{ failed: AgentWriteTool[] }> {
    const failed: AgentWriteTool[] = [];
    for (const w of this.pending.splice(0)) {
      try {
        const r = await this.env.crm.action({
          conversationId: this.env.conversationId, agentRunId: this.env.runId, dryRun: false, shadow,
          ...({ tool: w.tool, input: w.input } as z.input<typeof agentActionArgsSchema>),
        });
        const status: ToolCall["status"] = r.status === "duplicate" ? (w.tool === "draft_order" ? "proposed" : "done")
          : r.status === "valid" ? "done" : r.status;
        this.calls.push({ name: w.tool, ok: true, status, detail: r.summary.slice(0, 300) });
      } catch (err) {
        if (err instanceof CrmError && err.retryable) this.infra(err);
        failed.push(w.tool);
        this.calls.push({ name: w.tool, ok: false, status: "rejected", detail: (err instanceof CrmError ? err.detail : (err as Error).message).slice(0, 300) });
      }
    }
    return { failed };
  }

  /** Bỏ các việc ghi đang chờ (câu trả lời bị chặn, có tin mới, model lỗi). */
  skip(why: string): void {
    for (const w of this.pending.splice(0)) this.calls.push({ name: w.tool, ok: false, status: "skipped", detail: `${why}: ${w.summary}`.slice(0, 300) });
  }
}
