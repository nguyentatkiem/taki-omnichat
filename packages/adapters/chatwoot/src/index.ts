/**
 * @opc/adapter-chatwoot — kênh đi qua Chatwoot ẩn (chat web, Messenger, Instagram…).
 * Hợp đồng với Chatwoot v4.20.3: docs/adr/0003-chatwoot-contract.md.
 */
export { CHATWOOT_CHANNELS, chatwootCapabilities, createChatwootAdapter, type ChatwootAdapterOptions } from './adapter.ts';
export { ChatwootClient, classifyChatwootStatus, type ChatwootClientOptions, type ChatwootConversationSummary } from './client.ts';
export { readWorkingHours, toSafeInbox, WIDGET_REPLY_TIMES, type SafeInbox, type WidgetReplyTime, type WidgetWorkingHours } from './inboxes.ts';
export {
  HISTORICAL_THRESHOLD_MS,
  channelTypeFromChatwoot,
  chatwootAccountKey,
  chatwootThreadId,
  isWelcomeMessage,
  normalizeChatwootEvent,
  parseChatwootThreadId,
  scrubRaw,
  submittedChoice,
  toIso,
  type NormalizeResult,
} from './normalize.ts';
export { SIGNATURE_TOLERANCE_SEC, signChatwootPayload, verifyChatwootSignature, type SignatureResult } from './signature.ts';
