/**
 * Test hợp đồng GĐ3: bộ AI ↔ ZL CRM (docs/adr/0004-agent-runtime-contract.md).
 * ZL CRM kiểm tay (không zod) → chạy hàm THẬT của ZL CRM rồi so với schema gốc ở agent.ts. Hai bên lệch là đỏ.
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_CONTEXT_MESSAGES as CRM_MAX_MESSAGES, AGENT_CONTEXT_VERSION as CRM_VERSION, AGENT_RUN_CREATE_STATUSES as CRM_STATUSES,
  buildAgentContext, validateRunInput,
} from '../../../apps/crm/backend/src/modules/agent-bridge/agent-bridge-validate.ts';
import {
  AGENT_CONTEXT_MESSAGES, AGENT_CONTEXT_VERSION, AGENT_RUN_CREATE_STATUSES,
  agentRunInputSchema, parseAgentContext, parseAgentRunInput,
} from './agent.ts';
import { CHANNEL_TYPES } from './index.ts';

const NOW = new Date('2026-12-08T03:00:00.000Z');
const msg = (id: string, over: Record<string, unknown> = {}) => ({
  id, senderType: 'contact', senderName: 'Khách', content: 'Cho em hỏi giá', contentType: 'text',
  sentAt: new Date('2026-12-08T02:00:00.000Z'), origin: null, sentVia: 'user', agentRunId: null, isDeleted: false, ...over,
});
const family = {
  root: { id: 'ct-1', fullName: 'A', crmName: null, status: null, statusName: null, tags: ['vip'], leadScore: 0, assignedUserId: null, consentStatus: 'implicit' },
  contactId: 'ct-1',
  identities: [{ channelType: 'webchat', displayName: null, verified: true }],
  otherConversations: [{ id: 'conv-z', channelType: null, accountType: null, lastMessageAt: null }],
};

describe('hợp đồng ngữ cảnh: ZL CRM dựng → schema gốc nhận', () => {
  it('cùng phiên bản, cùng số tin tối đa, cùng tập trạng thái tạo lượt', () => {
    expect(CRM_VERSION).toBe(AGENT_CONTEXT_VERSION);
    expect(CRM_MAX_MESSAGES).toBe(AGENT_CONTEXT_MESSAGES);
    expect([...CRM_STATUSES]).toEqual([...AGENT_RUN_CREATE_STATUSES]);
  });

  it.each([
    ['Messenger, có hồ sơ gộp, cửa sổ 24h', { channelType: 'messenger', account: { id: 'ca', type: 'messenger', status: 'active', autonomyLevel: 1 }, limits: { windowHours: 24, maxTextLength: 2000 }, fam: family }],
    ['Zalo cũ, không tài khoản kênh, không hồ sơ', { channelType: null, account: null, limits: { windowHours: null, maxTextLength: 4000 }, fam: null }],
    ['chat web, nhóm, mức ngoài khoảng', { channelType: 'webchat', account: { id: 'cw', type: 'webchat', status: 'paused', autonomyLevel: 7 }, limits: { windowHours: null, maxTextLength: 4000 }, fam: family }],
  ])('%s', (_name, c) => {
    const rows = [
      msg('m3', { contentType: 'image', content: JSON.stringify({ href: 'https://x/a.jpg', title: 'ảnh' }) }),
      msg('m2', { senderType: 'self', origin: 'ai', agentRunId: 'run-1', senderName: null }),
      msg('m1', { contentType: 'voice', content: null }),
      msg('m0', { isDeleted: true }),
    ];
    const ctx = buildAgentContext(
      { id: 'conv-1', orgId: 'org-1', threadType: c.channelType === 'webchat' ? 'group' : 'user', channelType: c.channelType, lastMessageAt: NOW, channelAccount: c.account },
      rows as never, c.fam, c.limits, NOW,
    );
    const r = parseAgentContext(JSON.parse(JSON.stringify(ctx)));
    if (!r.ok) throw new Error(r.error);
    expect(r.value.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
  });

  it('mọi kênh trong channel-sdk đều dựng được ngữ cảnh hợp lệ', () => {
    for (const ch of CHANNEL_TYPES) {
      const ctx = buildAgentContext(
        { id: 'c', orgId: 'o', threadType: 'user', channelType: ch, lastMessageAt: null, channelAccount: { id: 'a', type: ch, status: 'active', autonomyLevel: 0 } },
        [], null, { windowHours: null, maxTextLength: 4000 }, NOW,
      );
      const r = parseAgentContext(JSON.parse(JSON.stringify(ctx)));
      if (!r.ok) throw new Error(`${ch}: ${r.error}`);
      expect(r.value.conversation.channelType).toBe(ch);
    }
  });
});

describe('hợp đồng ghi lượt: schema gốc ↔ kiểm tay của ZL CRM nhận / từ chối giống nhau', () => {
  const base = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', conversationId: 'conv-1', agent: 'sales' };
  const cases: Array<[string, Record<string, unknown>]> = [
    ['nháp đủ trường', { ...base, messageId: 'm1', intent: 'hoi_gia', confidence: 0.9, model: 'claude-opus-5-5', promptTokens: 1, completionTokens: 2, toolsCalled: [{ name: 'knowledge.search', ok: true }], draftText: 'Dạ', status: 'drafted', guardrailHits: [{ rule: 'price', action: 'rewrite', detail: 'đổi giá' }] }],
    ['chặn, không nháp', { ...base, status: 'blocked', guardrailHits: [{ rule: 'ai_identity', action: 'block' }] }],
    ['chuyển người', { ...base, status: 'handoff' }],
    ['bỏ qua', { ...base, status: 'skipped' }],
    ['SAI: nháp rỗng', { ...base, status: 'drafted', draftText: ' ' }],
    ['SAI: id không phải uuid', { ...base, id: 'run-1', status: 'skipped' }],
    ['SAI: trạng thái do CRM chuyển', { ...base, status: 'sent' }],
    ['SAI: tự tin > 1', { ...base, status: 'skipped', confidence: 2 }],
    ['SAI: token âm', { ...base, status: 'skipped', completionTokens: -3 }],
    ['SAI: hành động kiểm tra lạ', { ...base, status: 'skipped', guardrailHits: [{ rule: 'x', action: 'nuke' }] }],
    ['SAI: công cụ thiếu ok', { ...base, status: 'skipped', toolsCalled: [{ name: 'x' }] }],
    ['SAI: agent quá dài', { ...base, status: 'skipped', agent: 'a'.repeat(65) }],
  ];

  it.each(cases)('%s', (_name, body) => {
    const sdk = parseAgentRunInput(body);
    const crm = validateRunInput(body);
    expect(crm.ok).toBe(sdk.ok);
    if (sdk.ok && crm.ok) {
      // ZL CRM chuẩn hoá giống zod (mặc định mảng rỗng) → bộ AI gửi gì thì ghi đúng như vậy.
      expect(crm.value).toEqual(JSON.parse(JSON.stringify(agentRunInputSchema.parse(body))));
    }
  });
});
