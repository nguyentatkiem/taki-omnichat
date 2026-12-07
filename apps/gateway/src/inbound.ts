/**
 * Xử lý tin trên hàng đợi `channel-inbound`: kiểm hợp đồng → ghi sổ → (GĐ3) chuyển cho AI.
 */
import { isActionableInbound, messageJobId, parseNormalizedMessage, type NormalizedMessage } from '@opc/channel-sdk';
import type { Ledger } from './ledger.ts';

/** Tin sai hợp đồng — không thử lại (BullMQ UnrecoverableError), giữ ở danh sách lỗi 7 ngày để xem. */
export class ContractViolation extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContractViolation';
  }
}

export interface InboundDeps {
  ledger: Pick<Ledger, 'record'>;
  /** Chuyển tin khách cho Agent Runtime. Không đặt = tắt (GĐ1). */
  forwardToAgent?: (m: NormalizedMessage, jobId: string) => Promise<void>;
}

export interface InboundResult {
  duplicate: boolean;
  forwarded: boolean;
}

export async function processInbound(data: unknown, deps: InboundDeps): Promise<InboundResult> {
  const parsed = parseNormalizedMessage(data);
  if (!parsed.ok) throw new ContractViolation(`Tin sai hợp đồng NormalizedMessage:\n${parsed.error}`);
  const m = parsed.value;
  const isNew = await deps.ledger.record(m);
  let forwarded = false;
  if (isNew && deps.forwardToAgent && isActionableInbound(m)) {
    await deps.forwardToAgent(m, messageJobId(m));
    forwarded = true;
  }
  return { duplicate: !isNew, forwarded };
}
