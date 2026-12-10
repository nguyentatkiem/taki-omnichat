/**
 * fake-model.ts — model GIẢ cho bản thử / test (OMNICHAT_FAKE_MODEL=1): không gọi mạng, không tốn tiền.
 * Phân loại bằng từ khoá đơn giản; câu trả lời là câu cố định có ghi rõ "bản thử". Usage giả để kiểm luồng tính tiền.
 * Bước 8: khách hỏi giá mà kho tri thức (trong system) có dòng giá "- Tên: 15.900.000đ" → câu trả lời nhắc đúng dòng đó
 * (để bản thử đầu-cuối kiểm lớp kiểm tra cho qua giá có trong kho và ghi nguồn trích dẫn).
 * Bước 9: có công cụ thì gọi công cụ theo từ khoá — "hẹn"/"gọi lại" → xem hồ sơ rồi đặt lịch + đổi trạng thái + gắn
 * nhãn; "đơn hàng" → tra đơn; "chốt đơn"/"đặt mua" → đơn nháp; "nhờ tư vấn viên" → chuyển người. Đọc kết quả công cụ
 * rồi mới trả lời (để bản thử kiểm cả vòng công cụ).
 * Bước 11: việc của Trợ lý AI cho nhân viên (tóm tắt, gợi ý, dịch, đơn / lịch nháp) → kết quả giả theo việc.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { MessagesClient } from "./llm/claude-api.ts";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Msg = Anthropic.Beta.Messages.BetaMessage;

/** Tin khách cuối — bỏ qua tin chỉ chứa kết quả công cụ (vòng công cụ, bước 9). */
function lastUserText(p: Params): string {
  for (let i = p.messages.length - 1; i >= 0; i--) {
    const m = p.messages[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
    if (text) return text;
  }
  return "";
}

type ToolUse = { name: string; input: Record<string, unknown> };

/** Số vòng công cụ đã chạy (tin người dùng dạng khối có tool_result) + chữ của các kết quả công cụ. */
function toolRounds(p: Params): { rounds: number; results: string[] } {
  const results: string[] = [];
  let rounds = 0;
  for (const m of p.messages) {
    if (m.role !== "user" || typeof m.content === "string") continue;
    const rs = m.content.filter((b) => b.type === "tool_result");
    if (!rs.length) continue;
    rounds++;
    for (const r of rs) results.push(typeof r.content === "string" ? r.content : "");
  }
  return { rounds, results };
}

export function vnDatePlus(days: number): string {
  return new Date(Date.now() + 7 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

/** Công cụ model giả sẽ gọi ở vòng `round` (rỗng = trả lời bằng chữ). Thuần trừ ngày. */
export function fakeToolUses(p: Params, round: number, results: string[]): ToolUse[] {
  const names = new Set((p.tools ?? []).map((t) => (t as { name: string }).name));
  if (!names.size) return [];
  const t = lastUserText(p).toLowerCase();
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  const ok = (u: ToolUse[]) => u.filter((x) => names.has(x.name));
  if (has("nhờ tư vấn viên")) return round === 0 ? ok([{ name: "handoff", input: { reason: "customer_request", note: "Khách nhờ tư vấn viên gọi (bản thử)" } }]) : [];
  if (has("hẹn", "gọi lại")) {
    if (round === 0) return ok([{ name: "customer_profile", input: {} }]);
    if (round === 1) {
      let prof: { statusOptions?: string[]; tagOptions?: string[] } = {};
      try { prof = JSON.parse(results[0] ?? "{}"); } catch { /* bỏ qua */ }
      return ok([
        { name: "create_appointment", input: { date: vnDatePlus(1), time: "15:00", type: "call", title: "Gọi lại tư vấn (bản thử)" } },
        ...(prof.statusOptions?.[0] ? [{ name: "set_status", input: { status: prof.statusOptions[0] } }] : []),
        ...(prof.tagOptions?.length ? [{ name: "add_tags", input: { tags: prof.tagOptions.slice(0, 1) } }] : []),
      ]);
    }
    return [];
  }
  if (has("đơn hàng")) return round === 0 ? ok([{ name: names.has("lookup_orders") ? "lookup_orders" : "customer_profile", input: {} }]) : [];
  if (has("chốt đơn", "đặt mua")) {
    if (round > 0) return [];
    const price = systemText(p).match(/^- ([^:\n]+): ([\d.]+)đ/m);
    return ok([{ name: "draft_order", input: { items: [{ name: price?.[1] ?? "Khoá học", quantity: 1, ...(price ? { unitPriceVnd: Number(price[2].replace(/\./g, "")) } : {}) }] } }]);
  }
  return [];
}

/** Câu trả lời sau khi đã có kết quả công cụ. Thuần. */
function fakeAfterTools(p: Params, results: string[]): string {
  const t = lastUserText(p).toLowerCase();
  if (t.includes("đơn hàng")) {
    const line = results.join("\n").split("\n").find((l) => l.startsWith("- Đơn "));
    return line ? `Dạ em kiểm tra rồi ạ: ${line.slice(2)} (bản thử, chưa dùng model thật).` : "Dạ em chưa thấy đơn nào theo số của anh/chị ạ (bản thử, chưa dùng model thật).";
  }
  if (t.includes("chốt đơn") || t.includes("đặt mua")) return "Dạ em đã ghi lại đơn, tư vấn viên sẽ xác nhận với anh/chị ngay ạ (bản thử, chưa dùng model thật).";
  return "Dạ em đã ghi lịch gọi lại anh/chị lúc 15:00 ngày mai ạ (bản thử, chưa dùng model thật).";
}

function factOf(text: string): string[] {
  const m = /(?:em|mình|tôi|bên em) (?:bán|làm|kinh doanh|mở) ([^.,!?\n]{3,60})/i.exec(text);
  return m ? [`Kinh doanh ${m[1]!.trim()}`] : [];
}

export function fakeClassify(text: string) {
  const t = text.toLowerCase();
  const has = (...w: string[]) => w.some((x) => t.includes(x));
  const intent = has("hoàn tiền", "lừa", "bức xúc", "tệ") ? "khieu_nai"
    : has("đơn hàng") ? "sau_ban"
    : has("chốt đơn", "đặt mua") ? "chot_don"
    : has("hẹn", "gọi lại") ? "dat_lich"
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
    // Lô 7b: câu "em bán …" / "bên em …" → một điều khách tự kể (đủ để thử trí nhớ khi chạy giả)
    customerFacts: factOf(text),
  };
}

function systemText(p: Params): string {
  return typeof p.system === "string" ? p.system : (p.system ?? []).map((b) => b.text).join("\n");
}

/** Câu trả lời giả cho lượt soạn. Thuần. */
export function fakeReply(p: Params): string {
  const price = fakeClassify(lastUserText(p)).intent === "hoi_gia" ? systemText(p).match(/^- ([^:\n]+): ([\d.]+đ)/m) : null;
  // Lô 11: tên thương hiệu lấy từ luật nền (quy tắc 3) → tổ chức có DNA riêng thấy đúng tên mình.
  const brand = /em là trợ lý AI của ([^,\n]+), và/.exec(systemText(p))?.[1] ?? "TAKI";
  return price
    ? `Dạ học phí ${price[1]} là ${price[2]} ạ (bản thử, chưa dùng model thật). Anh/chị muốn em giữ chỗ không ạ?`
    : `Dạ em là trợ lý AI của ${brand} (bản thử, chưa dùng model thật). Anh/chị cần em tư vấn thêm về chương trình nào ạ?`;
}

/** Bước 11 — Trợ lý AI cho nhân viên: system có "[TRỢ LÝ NHÂN VIÊN]" + "[việc: …]" → kết quả giả theo việc. Thuần trừ ngày. */
/** Lô 11: việc "AI soạn DNA" của bản thử — dựng các mục từ chữ chủ dán, đánh dấu (bản thử). */
export function fakeDna(p: Params): string | null {
  const sys = systemText(p);
  if (!sys.includes("[XƯỞNG DNA]")) return null;
  const body = lastUserText(p);
  const keys = (body.split("Các mục cần soạn:\n")[1] ?? "").split("\n\n")[0]!.split("\n").map((l) => l.replace(/^- /, "").trim()).filter(Boolean);
  const intro = (/<gioi_thieu>\n([\s\S]*?)\n<\/gioi_thieu>/.exec(body)?.[1] ?? "").trim();
  const first = intro.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const brand = first.split(/[.:,–-]/)[0]!.trim().slice(0, 60) || "Doanh nghiệp thử";
  const gist = intro.replace(/\s+/g, " ").slice(0, 300);
  const text: Record<string, string> = {
    ten: brand,
    mo_ta_ngan: `${gist.slice(0, 150)} (bản thử)`,
    gioi_thieu: `(bản thử, chưa dùng model thật) ${gist}`,
    khach_hang: "- Khách quan tâm sản phẩm của doanh nghiệp (bản thử)",
    san_pham: "- Sản phẩm, dịch vụ trong kho tri thức (bản thử)",
    giong_noi: "- Xưng em, gọi khách anh/chị, lịch sự, ngắn gọn (bản thử)",
    chinh_sach: "",
    cam_noi: "- Không cam kết kết quả chắc chắn\n- Không bịa giá hay ưu đãi\n- Không chê đối thủ đích danh",
  };
  return JSON.stringify(Object.fromEntries(keys.map((k) => [k, text[k] ?? ""])));
}

export function fakeAssist(p: Params): string | null {
  const sys = systemText(p);
  if (!sys.includes("[TRỢ LÝ NHÂN VIÊN]")) return null;
  const task = /\[việc: (\w+)\]/.exec(sys)?.[1];
  const body = lastUserText(p);
  if (task === "summary") return "- Khách đang hỏi về khoá học (bản thử, chưa dùng model thật)\n- Việc nên làm tiếp: báo lịch khai giảng và mời giữ chỗ";
  if (task === "translate") {
    const src = body.split("Đoạn cần dịch:\n")[1] ?? body;
    return `[Bản dịch thử] ${src.trim()}`;
  }
  if (task === "next_step") {
    return JSON.stringify({ advice: "Khách đang quan tâm học phí — báo lịch khai giảng gần nhất và mời giữ chỗ (bản thử).", reply: "Dạ lớp gần nhất khai giảng ngày 15/01 ạ, anh/chị muốn em giữ chỗ không ạ? (bản thử)" });
  }
  if (task === "draft_order") {
    const price = sys.match(/^- ([^:\n]+): ([\d.]+)đ/m);
    return JSON.stringify({ items: [{ name: price?.[1] ?? "Khoá học (bản thử)", quantity: 1, unitPriceVnd: price ? Number(price[2].replace(/\./g, "")) : null }], note: "Đơn nháp từ hội thoại (bản thử)" });
  }
  if (task === "draft_appointment") {
    return JSON.stringify({ date: vnDatePlus(1), time: "15:00", type: "call", title: "Gọi tư vấn (bản thử)", note: "Khách muốn được gọi lại (bản thử)" });
  }
  return null;
}

export function createFakeMessagesClient(): MessagesClient {
  return {
    beta: {
      messages: {
        async create(p: Params): Promise<Msg> {
          const assist = fakeDna(p) ?? fakeAssist(p);
          const isRouter = assist === null && Boolean(p.output_config?.format);
          const { rounds, results } = toolRounds(p);
          const uses = assist !== null || isRouter || p.tool_choice?.type === "none" ? [] : fakeToolUses(p, rounds, results);
          const text = assist !== null ? assist : isRouter
            ? JSON.stringify(fakeClassify(lastUserText(p)))
            : rounds > 0 ? fakeAfterTools(p, results) : fakeReply(p);
          const content = uses.length
            ? uses.map((u, i) => ({ type: "tool_use", id: `toolu_fake_${rounds}_${i}`, name: u.name, input: u.input, caller: { type: "direct" } }))
            : [{ type: "text", text, citations: null }];
          return {
            id: `msg_fake_${Date.now()}`, type: "message", role: "assistant", model: p.model,
            content, stop_reason: uses.length ? "tool_use" : "end_turn", stop_sequence: null, stop_details: null,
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
