import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, byId, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import type { Connector } from "@dotaka/connectors";
import {
  activeFlow, defaultFlow, defaultQuickTrain, extractCustomerIdentity, flowHelpFor, flowIssues, flowPrompt, flowStageFor,
  generateSalesFlow, getSalesFlow, handleIncoming, hasViPhrase, humanizeChatText, listSalesFlows, objectiveOf, previewFlowReply, runFollowUps,
  saveSalesFlow, setConversationConnector, setSalesFlowStatus, splitChatBubbles, syncQuickTrainToFlow,
} from "./index.ts";

/**
 * Kịch bản chốt đơn (Messenger + Zalo): quy trình 7 bước theo sản phẩm TRONG DNA, soạn từ sản phẩm + DNA; bật → bot đi theo kịch bản,
 * ghi bước hiện tại lên hội thoại, tin nhắc dùng mẫu Sếp duyệt. Chạy offline (LLM sandbox, Jev heuristic, Fanpage là connector giả).
 */
const DNA = {
  company: { name: "Học viện Mẫu", brand: "Mẫu Academy", industry: "Đào tạo kỹ năng số" },
  voice: { style: ["Thực chiến", "Thẳng"], dont: ["Đại ngôn"], selfPronoun: "em", customerPronoun: "anh/chị" },
  audience: [{ name: "Chủ doanh nghiệp nhỏ", pains: ["Không có thời gian", "Chi phí marketing cao"] }],
  offers: ["Khóa AI Plus miễn phí 5 buổi"],
  forbiddenClaims: ["cam kết kết quả", "làm giàu nhanh"],
  bannedChars: ["—"],
  leadMagnet: "Khóa AI Plus miễn phí 5 buổi",
};
const KH = { key: "khoa-ai", name: "Khóa AI Marketing", aliases: ["AI Marketing"], summary: "Khóa học offline 3 ngày ứng dụng AI vào marketing; có thực hành", price: 12_000_000, offer: "Giảm 10% đăng ký sớm", link: "https://khoa.example.vn/ai", format: "Offline", audience: "Chủ doanh nghiệp" };
const NOI = { key: "noi-chien", name: "Nồi chiên 5L", summary: "Chiên không dầu; dung tích 5L", price: 990_000, format: "Hàng gia dụng" };
const FREE = { key: "ai-plus", name: "AI Plus", summary: "Khóa AI miễn phí 5 buổi", price: 0, format: "Khóa học online" };

const sent: { conversationExternalId: string; text: string }[] = [];
const fakeLive = (): Connector => ({
  platform: "meta", mode: "live", limits: { requestsPerMinute: 60, concurrency: 2 },
  health: async () => ({ ok: true, detail: "fake" }),
  sendMessage: async (spec) => { sent.push({ conversationExternalId: spec.conversationExternalId, text: spec.text }); return { externalId: `m_out_${sent.length}` }; },
});

let B: string;
beforeAll(() => {
  process.env.DB_PATH = ":memory:";
  openDb(":memory:");
  B = insert("biz", { name: "Học viện Mẫu", settings: { ...DEFAULT_SETTINGS, quietHours: [0, 0], llm: { provider: "sandbox" } } }).id;
  insert("dna_profile", { biz_id: B, version: 1, status: "active", created_by: "test", data: { ...DNA, products: [KH, NOI, FREE] } });
});
afterAll(() => { setConversationConnector(() => null); closeDb(); });
beforeEach(() => { sent.length = 0; setConversationConnector(() => fakeLive()); });

describe("kịch bản chốt đơn theo sản phẩm trong DNA", () => {
  it("mục tiêu tự đặt theo sản phẩm; mẫu chuẩn đủ 7 bước, dùng đúng dữ kiện, không chứa câu cấm", () => {
    expect(objectiveOf(KH)).toBe("phone_consult"); // khoá offline: xin SĐT cho tư vấn viên gọi, không xin địa chỉ
    expect(objectiveOf(FREE)).toBe("phone_consult");
    expect(objectiveOf(NOI)).toBe("phone_order");
    const f = defaultFlow(KH);
    expect(f.stages.map((s) => s.key)).toEqual(["chao", "khai_thac", "tu_van", "xu_ly_tu_choi", "xin_sdt", "chot", "cham_lai"]);
    expect(f.stages.find((s) => s.key === "tu_van")!.sayLike[0]).toContain("12.000.000đ");
    expect(f.stages.find((s) => s.key === "chot")!.sayLike[0]).not.toContain("địa chỉ");
    expect(flowIssues(f, DNA)).toEqual([]);
    expect(defaultFlow(NOI).stages.find((s) => s.key === "chot")!.sayLike[0]).toMatch(/địa chỉ/);
    // mục tiêu "link" (Sếp chọn trên trang): câu chốt chứa link của sản phẩm trong DNA
    const link = defaultFlow(KH, DNA, "link");
    expect(link.objective).toBe("link");
    expect(link.stages.find((s) => s.key === "chot")!.sayLike[0]).toContain(KH.link);
  });

  it("chưa lưu → xem mẫu chuẩn; AI soạn (sandbox = mẫu) lưu nháp; có câu cấm → không cho Bật; Bật / Tạm tắt; soạn lại giữ mục tiêu đã chọn", async () => {
    expect(getSalesFlow(B, KH.key).status).toBe("none");
    expect(listSalesFlows(B).map((x) => [x.key, x.status, x.objective])).toEqual([[KH.key, "none", "phone_consult"], [NOI.key, "none", "phone_order"], [FREE.key, "none", "phone_consult"]]);
    const g = await generateSalesFlow(B, KH.key, "Sếp");
    expect(g).toMatchObject({ status: "draft", source: "template" });
    const bad = structuredClone(g.flow);
    bad.stages[2].sayLike = ["Học xong là cam kết kết quả 100% luôn ạ"];
    expect(() => saveSalesFlow(B, KH.key, { flow: bad, status: "active" }, "Sếp")).toThrow(/câu cấm/);
    expect(activeFlow(B, KH.key)).toBeNull();
    expect(saveSalesFlow(B, KH.key, { flow: g.flow, status: "active" }, "Sếp").status).toBe("active");
    expect(activeFlow(B, KH.key)?.flow.objective).toBe("phone_consult");
    expect(listSalesFlows(B).find((x) => x.key === KH.key)?.status).toBe("active");
    expect(setSalesFlowStatus(B, KH.key, "paused", "Sếp").status).toBe("paused");
    // Sếp đổi mục tiêu sang "link" rồi bấm AI soạn lại → giữ "link", câu chốt có link
    const re = await generateSalesFlow(B, KH.key, "Sếp", undefined, "link");
    expect(re.flow.objective).toBe("link");
    expect(re.flow.stages.find((s) => s.key === "chot")!.sayLike[0]).toContain(KH.link);
    const again = await generateSalesFlow(B, KH.key, "Sếp");
    expect(again.flow.objective).toBe("link");
    // sản phẩm không có trong DNA → 404
    expect(() => getSalesFlow(B, "khong-co")).toThrow(/Không thấy sản phẩm/);
  });

  it("ký tự cấm của DNA (gạch dài) bị thay dấu phẩy khi AI soạn; kịch bản vẫn Bật được", async () => {
    const g = await generateSalesFlow(B, NOI.key, "Sếp");
    expect(JSON.stringify(g.flow)).not.toContain("—");
    expect(flowIssues(g.flow, DNA)).toEqual([]);
  });

  it("xác định bước tất định: chào → khai thác → tư vấn → xin SĐT; băn khoăn → xử lý từ chối; có SĐT / muốn mua → chốt", () => {
    const st = (botTurns: number, text: string, intent: any = "other", phoneShared = false) => flowStageFor({ botTurns, intent, text, phoneShared, objective: "phone_consult" });
    expect(st(0, "chào shop", "smalltalk")).toBe("chao");
    expect(st(0, "cho mình hỏi khóa học")).toBe("khai_thac");
    expect(st(2, "mình làm chủ shop nhỏ")).toBe("tu_van");
    expect(st(1, "học phí bao nhiêu", "ask_price")).toBe("tu_van");
    expect(st(3, "ừ để xem")).toBe("xu_ly_tu_choi");
    expect(st(2, "hơi đắt nhỉ")).toBe("xu_ly_tu_choi");
    expect(st(4, "thế à")).toBe("xin_sdt");
    expect(st(1, "cho mình đăng ký", "register")).toBe("chot");
    expect(st(2, "0912345678", "other", true)).toBe("chot");
    // tin có dấu: "đắt" khác "đặt"; tin gõ không dấu: "dat" vẫn nhận ra
    expect(hasViPhrase("giá đắt quá", ["đắt"])).toBe(true);
    expect(hasViPhrase("mình muốn đặt chỗ", ["đắt"])).toBe(false);
    expect(hasViPhrase("gia dat qua", ["đắt"])).toBe(true);
  });

  it("chat thử: trả bước + câu trả lời theo kịch bản, KHÔNG gửi tin / tạo hội thoại nào", async () => {
    const before = q.scalar<number>("SELECT COUNT(*) FROM message") ?? 0;
    const convs = q.scalar<number>("SELECT COUNT(*) FROM conversation") ?? 0;
    const r = await previewFlowReply(B, KH.key, { messages: [{ from: "customer", text: "học phí khóa này bao nhiêu vậy shop" }] });
    expect(r).toMatchObject({ stage: "tu_van", step: 3, sent: false });
    expect(r.reply).toContain("12.000.000đ");
    const r2 = await previewFlowReply(B, KH.key, { messages: [{ from: "customer", text: "giá sao" }, { from: "bot", text: "a" }, { from: "customer", text: "hơi đắt" }] });
    expect(r2.stage).toBe("xu_ly_tu_choi");
    expect(q.scalar<number>("SELECT COUNT(*) FROM message")).toBe(before);
    expect(q.scalar<number>("SELECT COUNT(*) FROM conversation")).toBe(convs);
    expect(sent).toHaveLength(0);
    // lời dặn có chặn tự khẳng định công dụng sức khoẻ / đối tượng dùng khi FACTS không ghi
    expect(flowPrompt(defaultFlow(KH), "tu_van", KH.name)).toMatch(/KHÔNG tự khẳng định công dụng sức khoẻ/);
  });

  it("hội thoại Messenger: bot theo kịch bản đang bật, ghi bước lên hội thoại; khách gửi SĐT → bước Chốt", async () => {
    const f = getSalesFlow(B, KH.key).flow;
    saveSalesFlow(B, KH.key, { flow: { ...f, objective: "phone_consult" }, status: "active" }, "Sếp");
    const ext = "flow_conv_1";
    const r1 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Chị Lan", text: "Khóa AI Marketing học phí bao nhiêu shop?", messageId: "f1", pageExternalId: "PAGE1" });
    expect(r1.replied).toBe(true);
    expect(sent).toHaveLength(1);
    const c1 = byId<Row>("conversation", r1.conversationId)!;
    expect(c1.ext.flow).toMatchObject({ productKey: KH.key, stage: "tu_van", label: "Tư vấn theo nỗi đau", mode: "auto" });
    const r2 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Chị Lan", text: "sđt mình 0912345678 nhé", messageId: "f2", pageExternalId: "PAGE1" });
    expect(byId<Row>("conversation", r2.conversationId)!.ext.flow.stage).toBe("chot");
    expect(flowHelpFor(B, byId<Row>("conversation", r2.conversationId)!)).toMatchObject({ mode: "auto", stage: "chot", step: 6 });
  });

  it("tin nhắc Messenger dùng đúng mẫu trong kịch bản (thay tên khách), không dùng câu chung chung", async () => {
    const conv = q.get<Row>("SELECT * FROM conversation WHERE external_id = 'flow_conv_1'")!;
    q.run("UPDATE conversation SET state = 'awaiting_customer' WHERE id = ?", conv.id);
    // Đồng hồ giả: 12:00 giờ VN (ngoài giờ yên lặng); tin cuối của khách cách đó 5 giờ (quá 4 giờ, còn trong cửa sổ 24 giờ).
    const at = new Date(); at.setUTCHours(5, 0, 0, 0);
    const old = new Date(at.getTime() - 5 * 3600_000).toISOString();
    q.run("UPDATE message SET sent_at = ? WHERE conversation_id = ?", old, conv.id);
    q.run("UPDATE conversation SET last_customer_at = ? WHERE id = ?", old, conv.id);
    q.run("DELETE FROM follow_up_plan WHERE conversation_id = ?", conv.id);
    insert("follow_up_plan", { biz_id: B, conversation_id: conv.id, step: 0, next_at: old, status: "active", template: "sau_hoi_gia" });
    sent.length = 0;
    const n = await runFollowUps(B, at);
    expect(n).toBe(1);
    const want = getSalesFlow(B, KH.key).flow.followUps[0].text.replace(/\[(tên khách|ten khach|tên)\]/gi, "Chị Lan").replace(/\s+/g, " ").trim();
    expect(sent.at(-1)!.text).toBe(want);
    const last = q.get<Row>("SELECT body FROM message WHERE conversation_id = ? AND sender = 'bot' AND json_extract(meta, '$.kind') = 'follow_up' ORDER BY sent_at DESC LIMIT 1", conv.id);
    expect(last!.body.text).toBe(want);
  });
});

describe("Tối ưu tư vấn như người thật: tách bong bóng, gọi/hỏi tên, viết tắt, Luồng 1 (full_ai) & Luồng 2 (qualify_handoff)", () => {
  it("nhận diện tên khách (extractCustomerIdentity) & tách câu thành nhiều bong bóng chat (splitChatBubbles)", () => {
    // Tên thật "Nguyễn Mỹ" -> tách tên gọi "Mỹ", không cần hỏi lại tên
    const id1 = extractCustomerIdentity("Nguyễn Mỹ", []);
    expect(id1).toMatchObject({ givenName: "Mỹ", shouldAskName: false, customerPronoun: "chị", shortPronoun: "c" });

    // Tên nick chưa rõ ("Khách lẻ", "Bố Gấu") -> shouldAskName = true; khi khách tự giới thiệu tên trong chat -> nhớ tên thật
    const id2 = extractCustomerIdentity("Khách lẻ", []);
    expect(id2).toMatchObject({ givenName: null, shouldAskName: true });
    const id3 = extractCustomerIdentity("Khách lẻ", [
      { sender: "bot", text: "À cho em hỏi mình tên gì để em tiện xưng hô nha?" },
      { sender: "customer", text: "Chị tên Hương nha em" },
    ]);
    expect(id3).toMatchObject({ givenName: "Hương", discoveredName: "Hương", shouldAskName: false });

    // Tách đoạn văn nhiều câu thành các bong bóng ngắn riêng biệt
    const bubbles = splitChatBubbles("Chào bạn, mình tên là Linh sẽ phụ trách hỗ trợ tư vấn riêng cho bạn nha !! Dạ c, để em nắm bắt da của chị trước. Rồi em báo giá cho c bộ sp phù hợp nhất nhé! Tình trạng da của bạn đang gặp vấn đề gì ạ?");
    expect(bubbles.length).toBeGreaterThanOrEqual(3);
    expect(bubbles[0]).toContain("mình tên là Linh");
    expect(bubbles.at(-1)).toMatch(/vấn đề gì ạ\?$/);
  });

  it("Luồng 1 (full_ai): tư vấn full luồng như người thật > 7 lượt không ngắt giữa chừng, giữ giá lượt 1, tách bong bóng, chốt đơn + nhận địa chỉ", async () => {
    setSalesFlowStatus(B, KH.key, "paused", "Sếp");
    const qt = {
      ...defaultQuickTrain(NOI, DNA),
      staffName: "Linh",
      selfPronoun: "em",
      customerPronoun: "chị",
      splitMessages: true,
      useAbbreviations: true,
      askAndCallName: true,
      holdPriceFirst: true,
      discoveryQuestions: "Tình trạng hiện tại của mình đang gặp vấn đề gì ạ?",
      consultationCore: "7-10 ngày c sẽ thấy cải thiện rõ rệt. Bên em sẽ theo dõi và bám sát quá trình c qua Zalo riêng để đạt kết quả cao nhất",
      comboAndPrice: "Nồi chiên 5L ưu đãi: 990.000đ",
    };
    const flow = syncQuickTrainToFlow({ ...defaultFlow(NOI, DNA, "phone_order"), flowType: "full_ai", quickTrain: qt }, NOI, DNA);
    saveSalesFlow(B, NOI.key, { flow, status: "active" }, "Sếp");

    const ext = "conv_full_ai_1";
    // Lượt 1: Khách "Nguyễn Mỹ" hỏi "bao nhiêu ạ" -> giữ giá, giới thiệu tên Linh, xin nắm tình trạng trước, tách 4 bong bóng
    sent.length = 0;
    const t1 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "bao nhiêu ạ", messageId: "fa1", pageExternalId: "PAGE1" });
    expect(t1.replied).toBe(true);
    expect(t1.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent[0].text).toContain("Linh");
    expect(sent.map((x) => x.text).join(" ")).not.toContain("990.000đ"); // giữ giá ở lượt 1
    expect(sent.at(-1)!.text).toMatch(/\?$/);

    // Lượt 2: Khách chia sẻ nhu cầu -> bot xác nhận & hỏi sâu thời gian/lịch sử (tách bong bóng)
    sent.length = 0;
    const t2 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Chị muốn chiên đồ ăn hạn chế dầu mỡ cho gia đình", messageId: "fa2", pageExternalId: "PAGE1" });
    expect(t2.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent[0].text).toContain("c Mỹ");

    // Lượt 3: Khách trả lời thời gian -> bot đồng cảm + hỏi biết sp qua fb, tiktok chưa
    sent.length = 0;
    const t3 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Dạ tầm 2 năm r ạ", messageId: "fa3", pageExternalId: "PAGE1" });
    expect(t3.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent.at(-1)!.text).toMatch(/fb, tiktok/i);

    // Lượt 4: Khách nói mới thấy trên face -> bot giải thích cơ chế + đồng hành Zalo riêng + hỏi còn thắc mắc ko
    sent.length = 0;
    const t4 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Chỉ mới thấy trên face thôu ạ", messageId: "fa4", pageExternalId: "PAGE1" });
    expect(t4.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent.map((x) => x.text).join(" ")).toContain("Zalo riêng");

    // Lượt 5: Khách hỏi lại "Bao nhiêu ạ" -> bot báo giá combo chi tiết (tách bong bóng)
    sent.length = 0;
    const t5 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Bao nhiêu ạ", messageId: "fa5", pageExternalId: "PAGE1" });
    expect(t5.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.map((x) => x.text).join(" ")).toContain("990.000đ");

    // Lượt 6: Khách băn khoăn "Hơi đắt nhỉ, để chị suy nghĩ thêm" -> KHÔNG tự chuyển người, đồng cảm & xin SĐT Zalo
    sent.length = 0;
    const t6 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Hơi đắt nhỉ, để chị suy nghĩ thêm", messageId: "fa6", pageExternalId: "PAGE1" });
    expect(t6.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.at(-1)!.text).toMatch(/sđt Zalo/i);

    // Lượt 7: Khách đồng ý mua + gửi SĐT -> tạo đơn nháp [ĐỎ] và hỏi địa chỉ nhận hàng (tách bong bóng, vẫn do AI phụ trách)
    sent.length = 0;
    const t7 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Ok chốt cho chị 1 cái nhé, sđt 0912345678", messageId: "fa7", pageExternalId: "PAGE1" });
    expect(t7.state).toBe("awaiting_customer");
    const draft = q.get<Row>("SELECT * FROM approval WHERE biz_id = ? AND subject_type = 'order_draft' AND subject_id = ?", B, t7.conversationId);
    expect(draft).toBeTruthy();
    expect(draft!.preview.productKey).toBe(NOI.key);

    // Lượt 8: Khách gửi địa chỉ nhận hàng -> AI lưu địa chỉ vào đơn nháp & xác nhận hoàn tất kèm lời nhắn Zalo
    sent.length = 0;
    const t8 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Địa chỉ: 123 Nguyễn Trãi, Quận 1, TP.HCM", messageId: "fa8", pageExternalId: "PAGE1" });
    expect(t8.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(2);
    const updatedDraft = byId<Row>("approval", draft!.id)!;
    expect(updatedDraft.preview.address).toContain("123 Nguyễn Trãi");
  });

  it("Luồng 1 (full_ai): khách tên nick chưa rõ -> bot tự hỏi tên, nhớ tên thật khi khách trả lời; khách chưa mua -> xin được SĐT Zalo", async () => {
    const ext = "conv_full_ai_askname";
    sent.length = 0;
    const r1 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Khách lẻ", text: "Shop ơi tư vấn giúp mình", messageId: "an1", pageExternalId: "PAGE1" });
    expect(r1.state).toBe("awaiting_customer");
    expect(sent.map((x) => x.text).join(" ")).toMatch(/tên gì để em tiện xưng hô/i);

    sent.length = 0;
    const r2 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Khách lẻ", text: "Chị tên Hương nha, chị chưa mua ngay đâu, kết bạn zalo 0988777666 tư vấn thêm cho chị nhé", messageId: "an2", pageExternalId: "PAGE1" });
    expect(r2.state).toBe("awaiting_customer");
    expect(byId<Row>("conversation", r2.conversationId)!.ext.customerRealName).toBe("Hương");
    expect(q.get<Row>("SELECT name, phone FROM lead WHERE conversation_id = ?", r2.conversationId)).toMatchObject({ name: "Hương", phone: "0988777666" });
    expect(sent.map((x) => x.text).join(" ")).toContain("c Hương");
  });

  it("Luồng 2 (qualify_handoff): hỏi nhu cầu & xin SĐT bằng nhiều bong bóng; ngay khi khách cho SĐT thì xác nhận và chuyển cho người thật", async () => {
    setSalesFlowStatus(B, NOI.key, "paused", "Sếp");
    const flow2 = syncQuickTrainToFlow({ ...defaultFlow(KH, DNA, "phone_consult"), flowType: "qualify_handoff" }, KH, DNA);
    saveSalesFlow(B, KH.key, { flow: flow2, status: "active" }, "Sếp");

    const ext = "conv_qualify_handoff_1";
    // Lượt 1: Chưa có SĐT -> bot chào, hỏi nhu cầu (tách bong bóng), CHƯA chuyển người
    sent.length = 0;
    const r1 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Khóa học này giá sao shop?", messageId: "qh1", pageExternalId: "PAGE1" });
    expect(r1.state).toBe("awaiting_customer");
    expect(sent.length).toBeGreaterThanOrEqual(2);

    // Lượt 2: Khách trả lời nhu cầu nhưng chưa có SĐT -> bot xin SĐT
    sent.length = 0;
    const r2 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Chị đang kinh doanh thời trang muốn học chạy quảng cáo", messageId: "qh2", pageExternalId: "PAGE1" });
    expect(r2.state).toBe("awaiting_customer");
    expect(sent.at(-1)!.text).toMatch(/xin sđt/i);

    // Lượt 3: Khách gửi SĐT -> bot gửi bong bóng xác nhận ấm áp và chuyển thẳng sang handoff_pending cho nhân viên thật
    sent.length = 0;
    const r3 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Nguyễn Mỹ", text: "Sđt chị 0933444555 nhé em", messageId: "qh3", pageExternalId: "PAGE1" });
    expect(r3.state).toBe("handoff_pending");
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent[0].text).toContain("c Mỹ");
    const conv = byId<Row>("conversation", r3.conversationId)!;
    expect(conv.analysis?.handoff?.reasons?.[0]).toMatch(/Đã hỏi nhu cầu & xin được SĐT/);
  });

  it("Văn phong tự nhiên & hài hước nhẹ nhàng: nhận diện đúng giới tính (Tuấn Việt -> a Việt), khử văn mẫu hành chính và trả lời dí dỏm khi hỏi chạy quảng cáo AI", async () => {
    const idMale = extractCustomerIdentity("Tuấn Việt", []);
    expect(idMale).toMatchObject({ givenName: "Việt", customerPronoun: "anh", shortPronoun: "a" });

    // Khử các câu máy móc/hành chính ("thông tin hiện có chưa xác nhận", "em cần đối chiếu", "em ghi nhận nhu cầu là", "Anh/chị có muốn trao đổi...")
    const stiff1 = "Dạ, AI Business System có nội dung ứng dụng AI vào marketing, nhưng thông tin hiện có chưa xác nhận khóa học hướng dẫn setup AI chạy quảng cáo Facebook tự động ạ. Em cần đối chiếu nội dung chi tiết để trả lời chính xác cho mình.";
    const stiff2 = "Với spa mình chưa biết chạy quảng cáo, em ghi nhận nhu cầu là cần được hướng dẫn từ bước cơ bản và cách dùng AI hỗ trợ. Anh/chị có muốn trao đổi thêm với tư vấn viên để làm rõ phần này trước khi quyết định học không ạ?";
    const natural1 = humanizeChatText(stiff1, { shortPronoun: "a", givenName: "Việt" });
    const natural2 = humanizeChatText(stiff2, { shortPronoun: "a", givenName: "Việt" });
    expect(natural1).not.toMatch(/chưa xác nhận|đối chiếu nội dung/i);
    expect(natural2).not.toMatch(/ghi nhận nhu cầu là|Anh\/chị|trao đổi thêm với tư vấn viên/i);
    expect(natural2).toMatch(/sđt Zalo/i);

    // Chạy Luồng 1 (full_ai) cho khóa học khi khách nam ("Tuấn Việt") hỏi về setup AI chạy quảng cáo tự động
    const flowCourse = syncQuickTrainToFlow({ ...defaultFlow(KH, DNA, "phone_consult"), flowType: "full_ai" }, KH, DNA);
    saveSalesFlow(B, KH.key, { flow: flowCourse, status: "active" }, "Sếp");

    const ext = "conv_witty_course_1";
    await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Tuấn Việt", text: "Mình cần tư vấn khóa học cho spa", messageId: "wc1", pageExternalId: "PAGE1" });
    sent.length = 0;
    const r2 = await handleIncoming(B, { channel: "messenger", externalConversationId: ext, customerName: "Tuấn Việt", text: "hiện mình chưa biết chạy quảng cáo ạ, khóa học dạy setup AI chạy quảng cáo tự động ko ạ", messageId: "wc2", pageExternalId: "PAGE1" });
    expect(r2.state).toBe("awaiting_customer"); // KHÔNG tự ngắt sang handoff_pending
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent[0].text).toContain("a Việt");
    expect(sent[0].text).toMatch(/đốt tiền/i);
    expect(sent.at(-1)!.text).toMatch(/sđt Zalo/i);
  });
});
