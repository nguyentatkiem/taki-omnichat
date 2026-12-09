/**
 * Test hợp đồng GĐ2: tin Gateway chuẩn hoá từ webhook Chatwoot phải qua được bộ kiểm của route ingest ZL CRM
 * (apps/crm/.../channels/ingest-validate.ts — ZL CRM không dùng zod nên kiểm tay; lệch nhau là đỏ).
 */
import { describe, expect, it } from 'vitest';
import { normalizeChatwootEvent } from '@opc/adapter-chatwoot';
import { ingestMessageSchema } from '@opc/channel-sdk';
import * as fx from '../../../packages/adapters/chatwoot/src/__fixtures__/payloads.ts';
import { validateIngest, validateStatus } from '../../crm/backend/src/modules/channels/ingest-validate.ts';

const NOW = new Date('2026-12-07T05:01:00.000Z');
const messages = { webIncomingText: fx.webIncomingText, webIncomingVerified: fx.webIncomingVerified, messengerIncomingImage: fx.messengerIncomingImage, webOutgoingFromOpc: fx.webOutgoingFromOpc, webOutgoingFromBot: fx.webOutgoingFromBot };

describe('Gateway (Chatwoot) → ZL CRM ingest', () => {
  it.each(Object.entries(messages))('%s: qua cả schema gốc lẫn bộ kiểm ZL CRM', (_name, payload) => {
    const r = normalizeChatwootEvent(payload, NOW);
    if (r.kind !== 'message') throw new Error(`không ra tin: ${r.kind}`);
    expect(ingestMessageSchema.safeParse(r.message).success).toBe(true);
    const v = validateIngest(JSON.parse(JSON.stringify(r.message)));
    if (!v.ok) throw new Error(v.error);
  });

  it('message_updated failed → body trạng thái hợp lệ với ZL CRM', () => {
    const r = normalizeChatwootEvent(fx.messengerFailedUpdate, NOW);
    if (r.kind !== 'status') throw new Error(r.kind);
    const { kind: _k, ...body } = r;
    expect(validateStatus(body).ok).toBe(true);
  });
});
