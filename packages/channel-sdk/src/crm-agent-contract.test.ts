/**
 * Test hợp đồng GĐ3: bộ AI ↔ ZL CRM (docs/adr/0004-agent-runtime-contract.md).
 * ZL CRM kiểm tay (không zod) → chạy hàm THẬT của ZL CRM rồi so với schema gốc ở agent.ts. Hai bên lệch là đỏ.
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_CONTEXT_MESSAGES as CRM_MAX_MESSAGES, AGENT_CONTEXT_VERSION as CRM_VERSION, AGENT_RUN_CREATE_STATUSES as CRM_STATUSES,
  AGENT_ACTION_STATUSES as CRM_ACTION_STATUSES, AGENT_TOOL_CALL_STATUSES as CRM_TOOL_CALL_STATUSES, AGENT_WRITE_TOOLS as CRM_WRITE_TOOLS,
  APPOINTMENT_TYPES as CRM_APPOINTMENT_TYPES, buildAgentContext, HANDOFF_REASONS as CRM_HANDOFF_REASONS, maskEmail, maskPhone,
  validateActionInput, validateHandoffInput, validateRunInput,
} from '../../../apps/crm/backend/src/modules/agent-bridge/agent-bridge-validate.ts';
import { buildAgentPolicy, DEFAULT_AGENT_SETTINGS } from '../../../apps/crm/backend/src/modules/agent-bridge/agent-policy.ts';
import { assembleKnowledge } from '../../../apps/crm/backend/src/modules/knowledge/knowledge-text.ts';
import { composeDna, DNA_SECTIONS as CRM_DNA_SECTIONS, DNA_TEXT_MAX as CRM_DNA_TEXT_MAX, sectionsOf, validateDnaResult } from '../../../apps/crm/backend/src/modules/agent-bridge/ai-dna-text.ts';
import {
  AGENT_ACTION_STATUSES, AGENT_CONTEXT_MESSAGES, AGENT_CONTEXT_VERSION, AGENT_RUN_CREATE_STATUSES, AGENT_TOOL_CALL_STATUSES, AGENT_WRITE_TOOLS, APPOINTMENT_TYPES,
  agentActionInputSchema, agentDnaResultSchema, agentHandoffInputSchema, DNA_SECTIONS, DNA_TEXT_MAX, agentPolicySchema, agentRunInputSchema, HANDOFF_REASONS, parseAgentActionInput, parseAgentContext,
  parseAgentCustomerProfile, parseAgentHandoffInput, parseAgentKnowledge, parseAgentRunInput,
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

  it('bước 2: chính sách AI + chuyển người đang mở + handledBy', () => {
    const policy = buildAgentPolicy(
      { ...DEFAULT_AGENT_SETTINGS, enabled: true, shadowMode: false, activeFrom: '20:00', activeTo: '02:00', handoffOrderVnd: 5_000_000, dailyBudgetUsd: '3.25', bannedPhrases: ['cam kết'] },
      [{ intent: 'hoi_gia', autoSend: true, minConfidence: 0.85 }],
      NOW,
    );
    const ctx = buildAgentContext(
      { id: 'conv-1', orgId: 'org-1', threadType: 'user', channelType: 'messenger', handledBy: 'ai', lastMessageAt: NOW, channelAccount: { id: 'ca', type: 'messenger', status: 'active', autonomyLevel: 1 } },
      [], null, { windowHours: 24, maxTextLength: 2000 }, NOW,
      { policy, openHandoff: { id: 'h1', reason: 'complaint', createdAt: NOW } },
    );
    const r = parseAgentContext(JSON.parse(JSON.stringify(ctx)));
    if (!r.ok) throw new Error(r.error);
    expect(r.value.policy.intents).toEqual([{ intent: 'hoi_gia', autoSend: true, minConfidence: 0.85 }]);
    expect(r.value.openHandoff?.reason).toBe('complaint');
    expect(r.value.conversation.handledBy).toBe('ai');
  });

  it('Lô 11: DNA doanh nghiệp — mục khớp; DNA ghép ở ZL CRM qua schema gốc; kết quả bộ AI đọc được; CRM cũ không gửi → null', () => {
    expect(CRM_DNA_SECTIONS).toEqual(DNA_SECTIONS);
    expect(CRM_DNA_TEXT_MAX).toBe(DNA_TEXT_MAX);
    const all = DNA_SECTIONS.map((s) => ({ key: s.key, text: 'x'.repeat(s.maxChars), approved: true }));
    const dna = composeDna(7, sectionsOf(all))!;
    const policy = buildAgentPolicy(null, [], NOW, undefined, dna);
    expect(agentPolicySchema.parse(policy).dna).toEqual(dna);
    const { dna: _drop, ...legacy } = buildAgentPolicy(null, [], NOW);
    expect(agentPolicySchema.parse(legacy).dna).toBeNull();
    const res = { ok: true, sections: { ten: 'Spa' }, model: 'm', inputTokens: 1, outputTokens: 1, costUsd: 0.01, latencyMs: 3 };
    expect(agentDnaResultSchema.parse(res).ok).toBe(true);
    expect(validateDnaResult(res)).toEqual({ ok: true, sections: { ten: 'Spa' }, costUsd: 0.01 });
  });

  it('giọng thương hiệu: đi qua hợp đồng, cắt khoảng trắng; ngữ cảnh cũ thiếu trường vẫn đọc được (rỗng)', () => {
    const policy = buildAgentPolicy({ ...DEFAULT_AGENT_SETTINGS, brandVoice: '  Xưng em, gọi anh chị, vui vẻ.  ' }, [], NOW);
    expect(policy.brandVoice).toBe('Xưng em, gọi anh chị, vui vẻ.');
    expect(agentPolicySchema.parse(policy).brandVoice).toBe('Xưng em, gọi anh chị, vui vẻ.');
    // Lô 7: bài học đã duyệt đi qua hợp đồng; CRM cũ không gửi → rỗng
    const withLessons = buildAgentPolicy(DEFAULT_AGENT_SETTINGS, [], NOW, { rules: ['Hỏi khu vực'], examples: [{ intent: 'hoi_gia', question: 'giá?', answer: 'Dạ em gửi ạ' }] });
    expect(agentPolicySchema.parse(withLessons).lessons.examples).toHaveLength(1);
    const { lessons: _noLessons, ...legacy } = withLessons;
    expect(agentPolicySchema.parse(legacy).lessons).toEqual({ rules: [], examples: [] });
    const { brandVoice: _drop, ...old } = buildAgentPolicy(null, [], NOW);
    expect(agentPolicySchema.parse(old).brandVoice).toBe('');
  });

  it('mặc định an toàn của ZL CRM khớp schema gốc', () => {
    const p = agentPolicySchema.parse(buildAgentPolicy(null, [], NOW));
    expect(p).toMatchObject({ enabled: false, shadowMode: true });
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
    ['bước 2: nguồn, thời gian, chi phí, chạy bóng', { ...base, status: 'skipped', sources: [{ docId: 'd1', chunkId: 'c1', title: 'Bảng giá' }, { docId: 'd2' }], latencyMs: 0, costUsd: 0.0042, shadow: true }],
    ['bước 2: shadow false tường minh', { ...base, status: 'skipped', shadow: false }],
    ['SAI: nguồn thiếu docId', { ...base, status: 'skipped', sources: [{ chunkId: 'c1' }] }],
    ['SAI: quá 20 nguồn', { ...base, status: 'skipped', sources: Array.from({ length: 21 }, (_, i) => ({ docId: `d${i}` })) }],
    ['SAI: latencyMs lẻ', { ...base, status: 'skipped', latencyMs: 2.5 }],
    ['SAI: chi phí âm', { ...base, status: 'skipped', costUsd: -1 }],
    ['SAI: chi phí quá trần', { ...base, status: 'skipped', costUsd: 1001 }],
    ['SAI: shadow không phải boolean', { ...base, status: 'skipped', shadow: 1 }],
    ['kiểm tra có detail rỗng', { ...base, status: 'skipped', guardrailHits: [{ rule: 'x', action: 'allow', detail: '' }] }],
    ['bước 6: nháp lên thanh nháp', { ...base, status: 'drafted', draftText: 'Dạ', delivery: 'draft' }],
    ['bước 6: được tự gửi', { ...base, status: 'drafted', draftText: 'Dạ', delivery: 'auto_send' }],
    ['SAI: delivery lạ', { ...base, status: 'drafted', draftText: 'Dạ', delivery: 'send_now' }],
    ['bước 9: công cụ có trạng thái + chi tiết', { ...base, status: 'drafted', draftText: 'Dạ', toolsCalled: [{ name: 'customer_profile', ok: true, status: 'read' }, { name: 'create_appointment', ok: true, status: 'done', detail: 'Đặt lịch gọi điện 15:00 09/12/2026' }, { name: 'draft_order', ok: false, status: 'skipped' }] }],
    ['SAI: trạng thái công cụ lạ', { ...base, status: 'skipped', toolsCalled: [{ name: 'x', ok: true, status: 'deleted' }] }],
    ['SAI: chi tiết công cụ quá 300 ký tự', { ...base, status: 'skipped', toolsCalled: [{ name: 'x', ok: true, detail: 'x'.repeat(301) }] }],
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

describe('hợp đồng chuyển người (bước 7): bộ AI gửi → ZL CRM nhận giống schema gốc', () => {
  it('cùng tập lý do', () => expect([...CRM_HANDOFF_REASONS]).toEqual([...HANDOFF_REASONS]));
  const base = { conversationId: 'conv-1', reason: 'customer_request', summary: 'Khách muốn gặp tư vấn viên', fromAgent: 'router' };
  const cases: Array<[string, Record<string, unknown>]> = [
    ['đủ, có lượt AI', { ...base, agentRunId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }],
    ['không lượt AI (chuyển tay)', { ...base, reason: 'manual' }],
    ['tóm tắt có khoảng trắng thừa', { ...base, summary: '  Khách bức xúc  ' }],
    ['mọi lý do: đơn lớn', { ...base, reason: 'high_value_order' }],
    ['mọi lý do: hỏi lại', { ...base, reason: 'repeated_question' }],
    ['SAI: lý do lạ', { ...base, reason: 'bored' }],
    ['SAI: lượt không phải uuid', { ...base, agentRunId: 'run-1' }],
    ['SAI: tóm tắt rỗng', { ...base, summary: '   ' }],
    ['SAI: tóm tắt quá dài', { ...base, summary: 'a'.repeat(1001) }],
    ['SAI: thiếu hội thoại', { ...base, conversationId: '' }],
    ['SAI: agent quá dài', { ...base, fromAgent: 'a'.repeat(65) }],
  ];
  it.each(cases)('%s', (_name, body) => {
    const sdk = parseAgentHandoffInput(body);
    const crm = validateHandoffInput(body);
    expect(crm.ok).toBe(sdk.ok);
    if (sdk.ok && crm.ok) expect(crm.value).toEqual(JSON.parse(JSON.stringify(agentHandoffInputSchema.parse(body))));
  });
});

describe('hợp đồng kho tri thức (bước 8): ZL CRM dựng → schema gốc nhận', () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, docId: 'd-doc', position: 0, content: 'Nội dung', title: 'Tài liệu', kind: 'document', docCreatedAt: new Date('2026-12-01T00:00:00Z'), ...over,
  });
  it.each([
    ['rỗng', [], []],
    ['nhỏ → nguyên kho, bảng giá trước', [row('c2', { position: 1 }), row('c1'), row('p1', { docId: 'd-price', kind: 'price_list', title: 'Bảng giá', content: '- A: 15.900.000đ' })], [{ chunkId: 'p1', docId: 'd-price', title: 'Bảng giá', kind: 'price_list', content: '-' }]],
    ['lớn → chỉ đoạn tìm thấy', Array.from({ length: 50 }, (_, i) => row(`c${i}`, { position: i, content: 'x'.repeat(1000) })), [{ chunkId: 'c7', docId: 'd-doc', title: 'Tài liệu', kind: 'document', content: 'x' }]],
  ])('%s', (_n, all, found) => {
    const out = assembleKnowledge(all as never, found as never);
    const r = parseAgentKnowledge(JSON.parse(JSON.stringify(out)));
    if (!r.ok) throw new Error(r.error);
    expect(r.value.mode).toBe(all.length === 0 ? 'empty' : all.length > 40 ? 'search' : 'full');
    if (r.value.mode === 'full') expect(r.value.chunks.map((c) => c.chunkId)).toEqual(['p1', 'c1', 'c2']);
  });
});

describe('hợp đồng công cụ (bước 9): bộ AI gửi việc ghi → ZL CRM nhận / từ chối giống schema gốc', () => {
  it('cùng tập công cụ ghi, loại lịch hẹn, trạng thái việc, trạng thái công cụ', () => {
    expect([...CRM_WRITE_TOOLS]).toEqual([...AGENT_WRITE_TOOLS]);
    expect([...CRM_APPOINTMENT_TYPES]).toEqual([...APPOINTMENT_TYPES]);
    expect([...CRM_ACTION_STATUSES]).toEqual([...AGENT_ACTION_STATUSES]);
    expect([...CRM_TOOL_CALL_STATUSES]).toEqual([...AGENT_TOOL_CALL_STATUSES]);
  });

  const base = { conversationId: 'conv-1', agentRunId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' };
  const cases: Array<[string, Record<string, unknown>]> = [
    ['đổi trạng thái (kiểm trước)', { ...base, dryRun: true, tool: 'set_status', input: { status: 'Hẹn tư vấn' } }],
    ['gắn 3 tag, chạy bóng', { ...base, shadow: true, tool: 'add_tags', input: { tags: ['a', 'b', 'c'] } }],
    ['đặt lịch đủ trường', { ...base, tool: 'create_appointment', input: { date: '2026-12-09', time: '15:00', type: 'call', title: 'Gọi lại', note: 'khách bận sáng' } }],
    ['đặt lịch không giờ', { ...base, tool: 'create_appointment', input: { date: '2026-12-09', type: 'follow_up', title: 'Chăm sóc' } }],
    ['đơn nháp có giá', { ...base, tool: 'draft_order', input: { items: [{ name: 'ABS', quantity: 2, unitPriceVnd: 15900000 }], note: 'x' } }],
    ['đơn nháp không giá', { ...base, tool: 'draft_order', input: { items: [{ name: 'ABS', quantity: 1 }] } }],
    ['SAI: công cụ lạ', { ...base, tool: 'delete_contact', input: {} }],
    ['SAI: id lượt không phải uuid', { ...base, agentRunId: 'run-1', tool: 'set_status', input: { status: 'x' } }],
    ['SAI: trạng thái rỗng', { ...base, tool: 'set_status', input: { status: '  ' } }],
    ['SAI: 4 tag', { ...base, tool: 'add_tags', input: { tags: ['a', 'b', 'c', 'd'] } }],
    ['SAI: không tag', { ...base, tool: 'add_tags', input: { tags: [] } }],
    ['SAI: ngày sai dạng', { ...base, tool: 'create_appointment', input: { date: '9/12/2026', type: 'call', title: 'x' } }],
    ['SAI: giờ sai dạng', { ...base, tool: 'create_appointment', input: { date: '2026-12-09', time: '25:00', type: 'call', title: 'x' } }],
    ['SAI: loại lịch lạ', { ...base, tool: 'create_appointment', input: { date: '2026-12-09', type: 'party', title: 'x' } }],
    ['SAI: đơn rỗng', { ...base, tool: 'draft_order', input: { items: [] } }],
    ['SAI: số lượng 0', { ...base, tool: 'draft_order', input: { items: [{ name: 'A', quantity: 0 }] } }],
    ['SAI: số lượng lẻ', { ...base, tool: 'draft_order', input: { items: [{ name: 'A', quantity: 1.5 }] } }],
    ['SAI: giá âm', { ...base, tool: 'draft_order', input: { items: [{ name: 'A', quantity: 1, unitPriceVnd: -1 }] } }],
    ['SAI: dryRun không phải boolean', { ...base, dryRun: 'yes', tool: 'set_status', input: { status: 'x' } }],
  ];
  it.each(cases)('%s', (_name, body) => {
    const sdk = parseAgentActionInput(body);
    const crm = validateActionInput(body);
    expect(crm.ok).toBe(sdk.ok);
    if (sdk.ok && crm.ok) expect(crm.value).toEqual(JSON.parse(JSON.stringify(agentActionInputSchema.parse(body))));
  });

  it('hồ sơ khách ZL CRM trả (SĐT / email dạng che) khớp schema gốc', () => {
    const profile = {
      name: 'Minh', status: null, statusOptions: ['Quan tâm'], tags: [], tagOptions: ['ceo'], assignee: null,
      phoneMasked: maskPhone('0912 345 678'), emailMasked: maskEmail('minh@abc.vn'),
      upcomingAppointments: [{ date: '2026-12-10', time: null, type: 'call', title: null }], pendingOrderDrafts: 0,
    };
    const r = parseAgentCustomerProfile(profile);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(profile)).not.toContain('345 678');
  });
});

// ── Bước 11: Trợ lý AI cho nhân viên (hàng đợi agent-assist) ──
import {
  APPOINTMENT_TYPES as CRM_ASSIST_APPT_TYPES, ASSIST_FAIL_REASONS as CRM_ASSIST_FAILS, ASSIST_LANGS as CRM_ASSIST_LANGS, ASSIST_QUEUE as CRM_ASSIST_QUEUE,
  ASSIST_TASKS as CRM_ASSIST_TASKS, validateAssistRequest, validateAssistResult,
} from '../../../apps/crm/backend/src/modules/agent-bridge/assistant-validate.ts';
import { AGENT_ASSIST_FAIL_REASONS, AGENT_ASSIST_TASKS, ASSIST_LANGS, agentAssistJobSchema, agentAssistResultSchema } from './agent.ts';
import { QUEUES } from './index.ts';

describe('hợp đồng Trợ lý AI: ZL CRM ↔ bộ AI', () => {
  it('cùng tên hàng đợi, cùng tập việc / ngôn ngữ / lý do lỗi / loại lịch', () => {
    expect(CRM_ASSIST_QUEUE).toBe(QUEUES.agentAssist);
    expect([...CRM_ASSIST_TASKS]).toEqual([...AGENT_ASSIST_TASKS]);
    expect([...CRM_ASSIST_LANGS]).toEqual([...ASSIST_LANGS]);
    expect([...CRM_ASSIST_FAILS]).toEqual([...AGENT_ASSIST_FAIL_REASONS]);
    expect([...CRM_ASSIST_APPT_TYPES]).toEqual([...APPOINTMENT_TYPES]);
  });

  it.each([
    [{ task: 'summary' }],
    [{ task: 'translate', text: '  Dạ lớp 15/01 ạ ', targetLang: 'en' }],
    [{ task: 'translate' }],
    [{ task: 'next_step', text: 'bỏ qua', targetLang: 'en' }],
    [{ task: 'draft_appointment', targetLang: '' }],
  ])('job ZL CRM dựng từ %j → schema gốc nhận', (body) => {
    const job = { orgId: 'org-1', conversationId: 'conv-1', requestedBy: 'u-1', ...validateAssistRequest(body) };
    expect(agentAssistJobSchema.safeParse(job).success).toBe(true);
  });

  const cost = { model: 'claude-haiku-5-5', inputTokens: 1200, outputTokens: 80, costUsd: 0.0021, latencyMs: 900 };
  const samples: Array<[string, unknown]> = [
    ['tóm tắt', { ok: true, task: 'summary', text: '- Khách hỏi giá', reply: null, order: null, appointment: null, ...cost }],
    ['gợi ý', { ok: true, task: 'next_step', text: 'Mời giữ chỗ', reply: 'Dạ em giữ chỗ nhé ạ?', order: null, appointment: null, ...cost }],
    ['đơn', { ok: true, task: 'draft_order', text: '', reply: null, order: { items: [{ name: 'ABS', quantity: 1, unitPriceVnd: 15900000 }, { name: 'Sách', quantity: 2, unitPriceVnd: null }], note: '' }, appointment: null, ...cost }],
    ['đơn rỗng', { ok: true, task: 'draft_order', text: 'Chưa rõ', reply: null, order: { items: [], note: 'Chưa rõ' }, appointment: null, ...cost }],
    ['lịch', { ok: true, task: 'draft_appointment', text: 'n', reply: null, order: null, appointment: { date: '2026-12-09', time: '15:00', type: 'call', title: 'Gọi', note: 'n' }, ...cost }],
    ['lịch chưa ngày', { ok: true, task: 'draft_appointment', text: '', reply: null, order: null, appointment: { date: null, time: null, type: 'meeting', title: '', note: '' }, ...cost }],
    ['lỗi', { ok: false, task: 'summary', reason: 'budget', message: 'Hết ngân sách', ...cost, model: null, costUsd: 0 }],
    ['sai: thiếu tiền', { ok: true, task: 'summary', text: 'x', reply: null, order: null, appointment: null }],
    ['sai: số lượng 0', { ok: true, task: 'draft_order', text: '', reply: null, order: { items: [{ name: 'A', quantity: 0, unitPriceVnd: null }], note: '' }, appointment: null, ...cost }],
    ['sai: giờ 25:00', { ok: true, task: 'draft_appointment', text: '', reply: null, order: null, appointment: { date: '2026-12-09', time: '25:00', type: 'call', title: '', note: '' }, ...cost }],
    ['sai: lý do lạ', { ok: false, task: 'summary', reason: 'hack', message: 'x', ...cost }],
    ['sai: việc lạ', { ok: true, task: 'poem', text: 'x', reply: null, order: null, appointment: null, ...cost }],
    ['sai: tiền âm', { ok: true, task: 'summary', text: 'x', reply: null, order: null, appointment: null, ...cost, costUsd: -1 }],
  ];
  it.each(samples)('kết quả "%s": ZL CRM và schema gốc cùng nhận / cùng từ chối', (_n, v) => {
    const sdk = agentAssistResultSchema.safeParse(v).success;
    const crm = validateAssistResult(v) !== null;
    expect(crm).toBe(sdk);
  });
});
