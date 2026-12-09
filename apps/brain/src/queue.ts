/**
 * queue.ts — nối bộ AI vào bus (BullMQ trên Redis):
 *
 *   agent-inbound (Gateway phát, mỗi tin khách một job)
 *     └─ intake: lọc (tin khách 1-1, có hội thoại ZL CRM) → ghi "tin mới nhất" → xếp một LƯỢT cho hội thoại
 *   agent-turns (của bộ AI)
 *     └─ turn: runTurn() — ngữ cảnh → phân loại → soạn → ghi AgentRun
 *
 * Gom tin + khoá theo hội thoại bằng deduplication của BullMQ (đo trên Redis tạm, 08/12/2026):
 *   - replace + extend: khách nhắn tiếp trong lúc chờ → thay job, chờ lại từ đầu → gom thành MỘT lượt.
 *   - keepLastIfActive: đang soạn mà khách nhắn tiếp → giữ tin mới nhất, tạo lượt mới KHI lượt cũ xong
 *     → không bao giờ hai lượt cùng hội thoại chạy song song.
 *
 *   agent-assist (ZL CRM xếp, GĐ3 bước 11) — Trợ lý AI cho nhân viên: kết quả trả trong job (ZL CRM đang chờ).
 */
import { Queue, UnrecoverableError, Worker, type JobsOptions } from "bullmq";
import type { Redis } from "ioredis";
import { isActionableInbound, parseNormalizedMessage, QUEUES } from "@opc/channel-sdk";
import { RetryableTurnError, runTurn, type TurnDeps, type TurnJob } from "./pipeline.ts";
import { runAssist } from "./assist.ts";
import { runDnaDraft } from "./dna.ts";

export const TURN_QUEUE = "agent-turns";
export const DEFAULT_DEBOUNCE_MS = 20_000;
const LATEST_TTL_S = 2 * 86_400;
export const latestKey = (conversationId: string) => `omnichat:latest:${conversationId}`;
/** Bộ đếm tin AI tự gửi theo tài khoản kênh, theo giờ VN (giới hạn tốc độ — lớp kiểm tra bước 5). */
export function autoSendKey(channelAccountId: string, now = new Date()): string {
  const vn = new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 13).replace(/[-T]/g, "");
  return `omnichat:sent:${channelAccountId}:${vn}`;
}
/** Bước 6 gọi sau mỗi lần tự gửi thành công. */
export async function noteAutoSend(redis: Redis, channelAccountId: string, now = new Date()): Promise<number> {
  const key = autoSendKey(channelAccountId, now);
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, 2 * 3_600);
  return n;
}

export function turnJobOptions(conversationId: string, debounceMs: number): JobsOptions {
  return {
    delay: debounceMs,
    deduplication: { id: `conv_${conversationId}`, extend: true, replace: true, keepLastIfActive: true },
    attempts: 3,
    backoff: { type: "exponential", delay: 15_000 },
    removeOnComplete: { age: 86_400, count: 5_000 },
    removeOnFail: { age: 14 * 86_400 },
  };
}

/** Tin trên agent-inbound → lượt cần xếp (null = bỏ). Thuần. */
export function intakeToTurn(data: unknown): (TurnJob & { sentAt: string }) | null {
  const p = parseNormalizedMessage(data);
  if (!p.ok) return null;
  const m = p.value;
  if (!isActionableInbound(m)) return null;
  // Nhóm Zalo do AI nhóm cũ của ZL CRM lo trong GĐ3.
  if (m.threadType !== "direct") return null;
  if (!m.crm?.conversationId || !m.crm.messageId) return null;
  return { conversationId: m.crm.conversationId, messageId: m.crm.messageId, orgId: m.orgId, sentAt: m.sentAt };
}

export interface OmnichatRuntimeOptions {
  /** Kết nối Redis cho Queue (maxRetriesPerRequest tuỳ ý). */
  redis: Redis;
  /** Kết nối riêng cho Worker (BullMQ bắt buộc maxRetriesPerRequest: null). Mỗi Worker một kết nối. */
  workerConnection: () => Redis;
  deps: Omit<TurnDeps, "latestInbound" | "autoSendsThisHour" | "noteAutoSend">;
  debounceMs?: number;
  concurrency?: number;
  /** Số việc Trợ lý AI chạy cùng lúc (mặc định 2). */
  assistConcurrency?: number;
  /** Tiền tố khoá BullMQ (mặc định "bull" như Gateway). Chỉ test đổi để tách biệt. */
  prefix?: string;
  log?: (line: string) => void;
}

export function startOmnichat(opts: OmnichatRuntimeOptions) {
  const log = opts.log ?? ((l: string) => console.log(l));
  const debounce = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const prefix = opts.prefix ?? "bull";
  const turns = new Queue(TURN_QUEUE, { connection: opts.redis, prefix });

  const latestInbound = async (conversationId: string) => {
    const v = await opts.redis.get(latestKey(conversationId));
    if (!v) return null;
    try { return JSON.parse(v) as { messageId: string; sentAt: string }; } catch { return null; }
  };

  const autoSendsThisHour = async (channelAccountId: string) => Number((await opts.redis.get(autoSendKey(channelAccountId))) ?? 0);

  const intake = new Worker(
    QUEUES.agentInbound,
    async (job) => {
      const t = intakeToTurn(job.data);
      if (!t) return { queued: false };
      // Chỉ ghi đè khi tin này mới hơn (tin đến lệch thứ tự không làm lùi "tin mới nhất").
      const prev = await latestInbound(t.conversationId);
      if (!prev || Date.parse(t.sentAt) >= Date.parse(prev.sentAt)) {
        await opts.redis.set(latestKey(t.conversationId), JSON.stringify({ messageId: t.messageId, sentAt: t.sentAt }), "EX", LATEST_TTL_S);
      }
      const { sentAt: _s, ...turn } = t;
      await turns.add("turn", turn, turnJobOptions(t.conversationId, debounce));
      return { queued: true };
    },
    { connection: opts.workerConnection(), concurrency: 20, prefix },
  );

  const worker = new Worker(
    TURN_QUEUE,
    async (job) => {
      try {
        return await runTurn(job.data as TurnJob, { ...opts.deps, latestInbound, autoSendsThisHour, noteAutoSend: (id: string) => noteAutoSend(opts.redis, id), log });
      } catch (err) {
        if (err instanceof RetryableTurnError) throw err; // BullMQ thử lại (3 lần, giãn dần)
        throw new UnrecoverableError((err as Error).message);
      }
    },
    { connection: opts.workerConnection(), concurrency: opts.concurrency ?? 4, prefix },
  );
  // Trợ lý AI cho nhân viên (bước 11). Không thử lại: nhân viên đang chờ, lỗi thì bấm lại.
  const assist = new Worker(
    QUEUES.agentAssist,
    async (job) => {
      // Lô 11: cùng hàng đợi, job tên 'dna' = AI soạn nháp DNA doanh nghiệp.
      if (job.name === "dna") {
        const d = await runDnaDraft(job.data, { crm: opts.deps.crm, claude: opts.deps.claude, budgets: opts.deps.budgets });
        log(`[omnichat] soạn DNA → ${d.ok ? "xong" : d.reason} (${d.costUsd.toFixed(4)} USD)`);
        return d;
      }
      const r = await runAssist(job.data, { crm: opts.deps.crm, claude: opts.deps.claude, budgets: opts.deps.budgets });
      log(`[omnichat] trợ lý ${r.task} → ${r.ok ? "xong" : r.reason} (${r.costUsd.toFixed(4)} USD)`);
      return r;
    },
    { connection: opts.workerConnection(), concurrency: opts.assistConcurrency ?? 2, prefix },
  );
  assist.on("failed", (job, err) => log(`[omnichat] trợ lý ${job?.id} lỗi: ${err.message}`));
  intake.on("failed", (job, err) => log(`[omnichat] intake ${job?.id} lỗi: ${err.message}`));
  worker.on("failed", (job, err) => log(`[omnichat] lượt ${job?.id} lỗi (lần ${job?.attemptsMade}): ${err.message}`));

  return {
    turns,
    intake,
    worker,
    assist,
    async close() {
      await assist.close().catch(() => {});
      await intake.close().catch(() => {});
      await worker.close().catch(() => {});
      await turns.close().catch(() => {});
    },
  };
}
