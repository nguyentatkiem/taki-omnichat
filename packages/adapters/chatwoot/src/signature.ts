/**
 * Kiểm chữ ký webhook Chatwoot v4.20.3 (lib/webhooks/trigger.rb):
 *   X-Chatwoot-Timestamp: <unix giây>
 *   X-Chatwoot-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>
 * Xem docs/adr/0003-chatwoot-contract.md mục 1.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_TOLERANCE_SEC = 300;

export interface SignatureInput {
  secret: string;
  timestamp: string | undefined;
  signature: string | undefined;
  /** Nguyên văn body nhận được — KHÔNG parse rồi stringify lại. */
  rawBody: string | Buffer;
  nowMs?: number;
  toleranceSec?: number;
}

export type SignatureResult = { ok: true } | { ok: false; reason: 'missing' | 'stale' | 'mismatch' };

export function signChatwootPayload(secret: string, timestamp: string, rawBody: string | Buffer): string {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

export function verifyChatwootSignature(input: SignatureInput): SignatureResult {
  const { secret, timestamp, signature } = input;
  if (!secret || !timestamp || !signature || !/^\d+$/.test(timestamp)) return { ok: false, reason: 'missing' };
  const now = Math.floor((input.nowMs ?? Date.now()) / 1000);
  if (Math.abs(now - Number(timestamp)) > (input.toleranceSec ?? SIGNATURE_TOLERANCE_SEC)) return { ok: false, reason: 'stale' };
  const expected = Buffer.from(signChatwootPayload(secret, timestamp, input.rawBody));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'mismatch' };
  return { ok: true };
}
