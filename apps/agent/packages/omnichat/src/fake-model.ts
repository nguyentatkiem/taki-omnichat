/**
 * fake-model.ts — model GIẢ cho bản thử / test (OMNICHAT_FAKE_MODEL=1): không gọi mạng, không tốn tiền.
 * Phân loại bằng từ khoá đơn giản; câu trả lời là câu cố định có ghi rõ "bản thử". Usage giả để kiểm luồng tính tiền.
 * Bước 8: khách hỏi giá mà kho tri thức (trong system) có dòng giá "- Tên: 15.900.000đ" → câu trả lời nhắc đúng dòng đó
 * (để bản thử đầu-cuối kiểm lớp kiểm tra cho qua giá có trong kho và ghi nguồn trích dẫn).
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MessagesClient } from "@dotaka/llm-gateway/claude-api";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Msg = Anthropic.Beta.Messages.BetaMessage;

function lastUserText(p: Params): string {
  for (let i = p.messages.length - 1; i >= 0; i--) {
    const m = p.messages[i];
    if (m.role === "user") return typeof m.content === "string" ? m.content : "";
  }
  return "";
}

export function fakeClassify(text: string) {
  const t = text.toLowerCase();
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  const intent = has("hoàn tiền", "lừa", "bức xúc", "tệ") ? "khieu_nai"
    : has("giá", "học phí", "bao nhiêu tiền", "chi phí") ? "hoi_gia"
    : has("đăng ký", "giữ chỗ") ? "mua"
    : has("đắt", "suy nghĩ") ? "phan_doi"
    : has("lịch", "học ở đâu", "nội dung") ? "tu_van"
    : has("vay tiền", "casino", "click link") ? "spam"
    : has("chào", "hello", "alo") ? "chao_hoi" : "khac";
  return {
    intent,
    urgency: intent === "khieu_nai" ? "gap" : "binh_thuong",
    sentiment: intent === "khieu_nai" ? "tieu_cuc" : "trung_tinh",
    wantsHuman: has("gặp nhân viên", "người thật", "tư vấn viên gọi"),
    asksIfBot: has("có phải bot", "là ai vậy", "là máy", "có phải ai"),
    repeatedQuestion: has("hỏi lại", "vẫn chưa hiểu", "nãy hỏi rồi"),
    orderValueVnd: 0,
    confidence: intent === "khac" ? 0.5 : 0.9,
    summary: `Khách: ${intent}`,
  };
}

function systemText(p: Params): string {
  return typeof p.system === "string" ? p.system : (p.system ?? []).map((b) => b.text).join("\n");
}

/** Câu trả lời giả cho lượt soạn. Thuần. */
export function fakeReply(p: Params): string {
  const price = fakeClassify(lastUserText(p)).intent === "hoi_gia" ? systemText(p).match(/^- ([^:\n]+): ([\d.]+đ)/m) : null;
  return price
    ? `Dạ học phí ${price[1]} là ${price[2]} ạ (bản thử, chưa dùng model thật). Anh/chị muốn em giữ chỗ không ạ?`
    : "Dạ em là trợ lý AI của TAKI (bản thử, chưa dùng model thật). Anh/chị cần em tư vấn thêm về chương trình nào ạ?";
}

export function createFakeMessagesClient(): MessagesClient {
  return {
    beta: {
      messages: {
        async create(p: Params): Promise<Msg> {
          const isRouter = Boolean(p.output_config?.format);
          const text = isRouter
            ? JSON.stringify(fakeClassify(lastUserText(p)))
            : fakeReply(p);
          return {
            id: `msg_fake_${Date.now()}`, type: "message", role: "assistant", model: p.model,
            content: [{ type: "text", text, citations: null }], stop_reason: "end_turn", stop_sequence: null, stop_details: null,
            usage: {
              input_tokens: isRouter ? 300 : 900, output_tokens: isRouter ? 60 : 120, cache_read_input_tokens: isRouter ? 0 : 12_000,
              cache_creation_input_tokens: 0, cache_creation: null, iterations: null, server_tool_use: null,
              service_tier: "standard", inference_geo: null, fallback_credit: null,
            },
          } as unknown as Msg;
        },
      },
    },
  };
}
