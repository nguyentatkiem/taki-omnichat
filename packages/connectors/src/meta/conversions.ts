/**
 * What counts as a "result" per campaign objective — ported from TakiAcademy-AI/ads-os (lib/ads/facebook.ts).
 * The array order is PRIORITY: take the first type present, never sum (Facebook reports both `purchase` and
 * `omni_purchase` for one order). No generic fallback on purpose: a sales campaign with 0 orders must read 0,
 * not fall back to clicks and make CPA look cheap — the auto-off guard would then never fire.
 */
export const CONVERSION_ACTIONS: Record<string, string[]> = {
  messages: ["onsite_conversion.messaging_conversation_started_7d", "onsite_conversion.total_messaging_connection"],
  leads: ["lead", "onsite_conversion.lead_grouped", "offsite_conversion.fb_pixel_lead"],
  sales: ["purchase", "omni_purchase", "offsite_conversion.fb_pixel_purchase"],
  traffic: ["landing_page_view", "link_click"],
  // OUTCOME_ENGAGEMENT bundles messaging, post engagement and video: messaging first (most VN campaigns are Tin nhắn).
  engagement: ["onsite_conversion.messaging_conversation_started_7d", "onsite_conversion.total_messaging_connection", "post_engagement", "link_click"],
  video_views: ["video_view"],
  awareness: [],
};

/** Connection setting "Tính 'kết quả' theo" (fixed action types) — kept for connections created before the port. */
export const RESULT_SETTING: Record<string, string[]> = {
  messaging: CONVERSION_ACTIONS.messages,
  lead: CONVERSION_ACTIONS.leads,
  purchase: CONVERSION_ACTIONS.sales,
  link_click: ["link_click"],
};

/** Facebook objective (ODAX OUTCOME_* or legacy names) → our objective family. */
export function mapObjective(fb: string): string {
  const o = String(fb ?? "").toUpperCase();
  if (o.includes("MESSAG")) return "messages";
  if (o.includes("LEAD")) return "leads";
  if (o.includes("SALES") || o.includes("CONVERSION") || o.includes("CATALOG")) return "sales";
  if (o.includes("TRAFFIC") || o.includes("LINK_CLICK")) return "traffic";
  if (o.includes("ENGAGEMENT")) return "engagement"; // before VIDEO: keep engagement so messaging counts first
  if (o.includes("VIDEO")) return "video_views";
  if (o.includes("AWARENESS") || o.includes("REACH") || o.includes("BRAND")) return "awareness";
  return "unknown";
}

/** Pixel standard event (adset promoted_object.custom_event_type) → action types Meta reports for it, priority order. */
const PIXEL_EVENT_ACTIONS: Record<string, string[]> = {
  PURCHASE: CONVERSION_ACTIONS.sales,
  LEAD: ["offsite_conversion.fb_pixel_lead", "lead", "onsite_conversion.lead_grouped"],
  COMPLETE_REGISTRATION: ["offsite_conversion.fb_pixel_complete_registration", "omni_complete_registration", "complete_registration"],
  ADD_TO_CART: ["offsite_conversion.fb_pixel_add_to_cart", "omni_add_to_cart", "add_to_cart"],
  INITIATED_CHECKOUT: ["offsite_conversion.fb_pixel_initiate_checkout", "omni_initiated_checkout", "initiate_checkout"],
  CONTENT_VIEW: ["offsite_conversion.fb_pixel_view_content", "omni_view_content", "view_content"],
  ADD_PAYMENT_INFO: ["offsite_conversion.fb_pixel_add_payment_info", "add_payment_info"],
  SEARCH: ["offsite_conversion.fb_pixel_search", "omni_search", "search"],
  CONTACT: ["offsite_conversion.fb_pixel_contact", "contact"],
  SUBSCRIBE: ["offsite_conversion.fb_pixel_subscribe", "subscribe"],
  START_TRIAL: ["offsite_conversion.fb_pixel_start_trial", "start_trial"],
  SUBMIT_APPLICATION: ["offsite_conversion.fb_pixel_submit_application", "submit_application"],
  SCHEDULE: ["offsite_conversion.fb_pixel_schedule", "schedule"],
};

/**
 * What Ads Manager's "Kết quả" column counts for one adset: the adset's own optimization event, not the campaign
 * objective. A Sales campaign optimizing for COMPLETE_REGISTRATION must count registrations — counting the pixel's
 * Purchase events there shows results Ads Manager does not ("—"). null = unknown, fall back to the objective.
 */
export function adsetResultActions(adset: { optimization_goal?: string; promoted_object?: { custom_event_type?: string; custom_conversion_id?: string } } | null | undefined): string[] | null {
  if (!adset) return null;
  const po = adset.promoted_object ?? {};
  if (po.custom_conversion_id) return [`offsite_conversion.custom.${po.custom_conversion_id}`];
  const ev = String(po.custom_event_type ?? "").toUpperCase();
  if (ev && ev !== "OTHER") return PIXEL_EVENT_ACTIONS[ev] ?? [`offsite_conversion.fb_pixel_${ev.toLowerCase()}`];
  const goal = String(adset.optimization_goal ?? "").toUpperCase();
  if (goal === "CONVERSATIONS") return CONVERSION_ACTIONS.messages;
  if (goal === "LEAD_GENERATION" || goal === "QUALITY_LEAD") return CONVERSION_ACTIONS.leads;
  if (goal === "LANDING_PAGE_VIEWS") return ["landing_page_view"];
  if (goal === "LINK_CLICKS") return ["link_click"];
  return null;
}

/** `actionType === null` = NOT measurable (different from "measured and 0"). */
export function countConversions(actions: { action_type: string; value: string }[] | undefined, wanted: string[]): { count: number; actionType: string | null } {
  if (!wanted.length || !actions?.length) return { count: 0, actionType: null };
  for (const t of wanted) {
    const hit = actions.find((a) => a.action_type === t);
    if (hit) return { count: Number(hit.value) || 0, actionType: t };
  }
  return { count: 0, actionType: null };
}
