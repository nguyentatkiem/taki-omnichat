import { z } from "zod";
import { activeDna, audit, byId, insert, q, update, type Row } from "@dotaka/db";
import { forbiddenHits, type ChatDecision } from "@dotaka/jev";
import { generate } from "@dotaka/llm-gateway";
import { AppError, chosenIndustry, dnaForbidden } from "@dotaka/shared";

/**
 * Kịch bản chốt đơn & Tư vấn như người thật (luồng nhắn tin Messenger + Zalo) theo TỪNG sản phẩm trong DNA:
 * Hỗ trợ 2 luồng vận hành do người dùng setup:
 *  - Luồng 1 ("full_ai"): Hoàn toàn AI — tư vấn, hỏi thăm, chăm sóc, bắt nhu cầu, báo giá, xử lý từ chối và chốt đơn
 *    full luồng như người thật (không giới hạn 5–7 tin nhắn) cho đến khi bán được hàng hoặc không bán được thì phải xin SĐT.
 *    Kèm chế độ "Thiết lập nhanh (QuickTrain)" đơn giản hoá cho người không chuyên.
 *  - Luồng 2 ("qualify_handoff"): Chat Agent chào hỏi, hỏi thông tin nhu cầu cơ bản và xin SĐT của khách,
 *    ngay khi có SĐT thì xác nhận và bàn giao lại cho người thật tư vấn tiếp.
 * Hai chế độ gửi: "auto" (AI tự trả lời) và "suggest" (bot chỉ soạn gợi ý ghim trên hội thoại để nhân viên bấm gửi).
 */
export const FLOW_STAGES = ["chao", "khai_thac", "tu_van", "xu_ly_tu_choi", "xin_sdt", "chot", "cham_lai"] as const;
export type FlowStageKey = (typeof FLOW_STAGES)[number];
export const STAGE_LABEL: Record<FlowStageKey, string> = {
  chao: "Chào & bắt nhu cầu", khai_thac: "Khai thác nhu cầu", tu_van: "Tư vấn theo nỗi đau", xu_ly_tu_choi: "Xử lý từ chối",
  xin_sdt: "Xin số điện thoại", chot: "Chốt đơn", cham_lai: "Chăm lại khi khách im",
};

export const FLOW_TYPES = ["full_ai", "qualify_handoff"] as const;
export type FlowType = (typeof FLOW_TYPES)[number];
export const FLOW_TYPE_LABEL: Record<FlowType, string> = {
  full_ai: "Luồng 1: Hoàn toàn AI — Tư vấn & chốt full luồng như người thật",
  qualify_handoff: "Luồng 2: Hỏi thông tin & Xin SĐT → Chuyển cho người thật",
};

/**
 * Cấu hình train đơn giản hoá cho người dùng không chuyên (chỉ cần điền 4 ô ngôn ngữ tự nhiên, không cần biết kỹ thuật prompt).
 */
export const QuickTrainConfig = z.object({
  /** Tên nhân viên tư vấn (vd: "Linh", "Mai") để bot tự giới thiệu thân thiện như người thật. */
  staffName: z.string().max(60).default("Linh"),
  /** Đại từ nhân viên tự xưng (mặc định "em" hoặc "mình"). */
  selfPronoun: z.string().max(30).default("em"),
  /** Đại từ gọi khách mặc định (vd: "chị", "anh", "anh/chị", "bạn"). */
  customerPronoun: z.string().max(30).default("chị"),
  /** Tách câu trả lời thành nhiều tin nhắn ngắn (mỗi tin 1 ý) giống hệt người thật chat. */
  splitMessages: z.boolean().default(true),
  /** Dùng từ viết tắt tự nhiên như người thật (c, a, sp, ko, fb, đc, sđt...). */
  useAbbreviations: z.boolean().default(true),
  /** Biết gọi tên khách hàng và chủ động hỏi tên nếu tên tài khoản chưa rõ. */
  askAndCallName: z.boolean().default(true),
  /** Khi khách hỏi giá ngay tin đầu ("bao nhiêu ạ"), chào + xin phép nắm tình trạng trước rồi mới báo giá bộ sp phù hợp. */
  holdPriceFirst: z.boolean().default(true),
  /** 1. Câu hỏi thăm tình trạng / nhu cầu khách trước khi báo giá. */
  discoveryQuestions: z.string().max(1000).default(""),
  /** 2. Cơ chế hiệu quả, thời gian cải thiện & cam kết đồng hành chăm sóc (vd: theo dõi qua Zalo riêng). */
  consultationCore: z.string().max(1500).default(""),
  /** 3. Bảng giá sản phẩm / combo phù hợp & ưu đãi. */
  comboAndPrice: z.string().max(1000).default(""),
  /** 4. Cách xử lý khi khách băn khoăn/chê đắt & lý do xin SĐT/Zalo khi khách chưa mua ngay. */
  closingAndPhoneTip: z.string().max(1000).default(""),
});
export type QuickTrainConfig = z.infer<typeof QuickTrainConfig>;

export const SalesFlow = z.object({
  /** auto = AI Agent tự trả lời; suggest = bot soạn sẵn câu trả lời để nhân viên tham khảo / bấm gửi (không tự gửi). */
  mode: z.enum(["auto", "suggest"]).default("auto"),
  /**
   * Luồng vận hành:
   * - "full_ai": Luồng 1 — Hoàn toàn AI tư vấn & chăm sóc full luồng như người thật đến khi chốt đơn hoặc xin được SĐT.
   * - "qualify_handoff": Luồng 2 — Chat Agent hỏi thông tin nhu cầu & xin SĐT, có SĐT thì bàn giao cho người thật.
   */
  flowType: z.enum(FLOW_TYPES).optional(),
  /** Cấu hình train đơn giản cho người dùng không chuyên. */
  quickTrain: QuickTrainConfig.optional(),
  objective: z.enum(["link", "phone_order", "phone_consult"]),
  objectiveNote: z.string().max(300),
  stages: z.array(z.object({
    key: z.enum(FLOW_STAGES), goal: z.string().min(3).max(300),
    sayLike: z.array(z.string().min(3).max(400)).min(1).max(6),
    nextWhen: z.string().max(300),
  })).length(FLOW_STAGES.length),
  objections: z.array(z.object({ q: z.string().min(2).max(200), a: z.string().min(3).max(500) })).max(8),
  followUps: z.array(z.object({ afterHours: z.number().int().min(1).max(168), text: z.string().min(3).max(400) })).max(3),
});
export type SalesFlow = z.infer<typeof SalesFlow>;

const price = (v: unknown) => (v == null || v === "" ? null : Number(v) === 0 ? "miễn phí" : `${Number(v).toLocaleString("vi-VN")}đ`);
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();
/** Sản phẩm cần giao hàng? Khoá học / chương trình / dịch vụ / phần mềm … thì không (xin SĐT để tư vấn, không xin địa chỉ). */
const ships = (p: Row) => !/khoa hoc|lop hoc|course|dich vu|saas|cong dong|online|offline|su kien|workshop|hoi thao|coaching|tu van|dao tao|chuong trinh|training|membership|phan mem|ung dung|website|camp\b/
  .test(plain(`${p.format ?? ""} ${p.summary ?? ""} ${p.name ?? ""}`));
/** Mục tiêu mặc định theo sản phẩm (đổi được ở trang kịch bản). */
export function objectiveOf(p: Row): SalesFlow["objective"] {
  return ships(p) ? "phone_order" : "phone_consult";
}
const OBJECTIVE_NOTE: Record<SalesFlow["objective"], string> = {
  link: "Chốt bằng link đăng ký / mua: khách bấm link; xin SĐT/Zalo để báo ưu đãi nếu khách chưa chốt ngay.",
  phone_order: "Xin SĐT + địa chỉ để lên đơn COD (đơn chờ nhân viên / Sếp xác nhận).",
  phone_consult: "Xin SĐT (hoặc Zalo) để tư vấn viên gọi xác nhận, hướng dẫn đăng ký / thanh toán.",
};

/** Tạo cấu hình QuickTrain mặc định từ sản phẩm trong DNA để người dùng không chuyên mở lên là dùng được ngay. */
export function defaultQuickTrain(p: Row, dna?: Row): QuickTrainConfig {
  const name = String(p.name ?? "sản phẩm");
  const points = (Array.isArray(p.sellingPoints) ? p.sellingPoints : String(p.summary ?? "").split(/\s*;\s*/)).map(String).filter((x: string) => x && x !== name).slice(0, 3);
  const pr = price(p.price);
  const offer = p.offer ? `; Ưu đãi: ${p.offer}` : "";
  const voice = (dna?.voice ?? {}) as Row;
  const selfPronoun = String(voice.selfPronoun || "em");
  const rawCust = String(voice.customerPronoun || "chị");
  const customerPronoun = rawCust === "anh/chị" ? "chị" : rawCust;
  const isPhysical = ships(p);
  return {
    staffName: String(voice.staffName || "Linh"),
    selfPronoun,
    customerPronoun,
    splitMessages: true,
    useAbbreviations: true,
    askAndCallName: true,
    holdPriceFirst: true,
    discoveryQuestions: isPhysical
      ? `Hỏi tình trạng hoặc vấn đề khách đang gặp phải là gì? Bị tình trạng này bao lâu rồi? Trước giờ khách đã dùng sp hay phương pháp nào chưa? Khách biết đến ${name} qua fb, tiktok hay được giới thiệu?`
      : `Hiện tại mình đang kinh doanh mảng gì và vướng nhất ở khâu marketing kéo khách, chốt sale hay vận hành ạ? Trước giờ bên mình đã thử chạy ads hay dùng công cụ AI nào chưa ạ?`,
    consultationCore: isPhysical
      ? `${points.length ? points.join(". ") : `Dùng ${name} đúng liệu trình giúp cải thiện rõ rệt từng giai đoạn`}. Trong quá trình xài sp, bên ${selfPronoun} sẽ theo dõi và bám sát quá trình của khách qua Zalo riêng để đạt kết quả cao nhất và đỡ tốn chi phí nhất.`
      : `${points.length ? points.join(". ") : `${name} hướng dẫn thực chiến từ gốc giúp tự động hóa marketing, nội dung và vận hành bằng AI`}. Người chưa rành kỹ thuật hay chưa biết chạy ads học xong đều tự dựng được hệ thống AI chạy việc ngon lành, bên ${selfPronoun} còn đồng hành hỗ trợ sát qua Zalo riêng ạ.`,
    comboAndPrice: `${name}: ${pr ?? "báo giá theo gói phù hợp tình trạng"}${offer}`,
    closingAndPhoneTip: isPhysical
      ? `Nếu khách đồng ý lấy: xin SĐT + địa chỉ nhận hàng để lên đơn. Nếu khách còn đắn đo về giá hoặc chưa mua ngay: đồng cảm, giải thích hiệu quả lâu dài và khéo léo xin SĐT/Zalo để kết bạn gửi thêm feedback khách thật & giữ ưu đãi riêng.`
      : `Tính ra đầu tư 1 lần chưa bằng 1 tháng lương nhân sự mà mình có nguyên dàn trợ lý AI làm việc lâu dài, đỡ đau đầu hơn hẳn luôn á. Nếu mình chưa sắp xếp đăng ký ngay thì cho ${selfPronoun} xin sđt Zalo nha, ${selfPronoun} gửi chi tiết lộ trình từng buổi với mấy case thực tế cùng ngành qua Zalo cho mình ngó thử trước ạ!`,
  };
}

// =====================================================================================
// Nhận diện tên khách, cách gọi tên, hỏi tên, làm mượt câu chữ & viết tắt như người thật
// =====================================================================================
const NON_REAL_NAME_RE = /^(khách|khach|người dùng|nguoi dung|user|facebook|fb|zalo|ig|instagram|test|sim|admin|shop|store|tiệm|tiem|page|cửa hàng|cua hang|ẩn danh|anonymous|client|customer)\b/i;
const NICKNAME_WORDS_RE = /\b(bố|mẹ|ba|má|cô|chú|bác|ông|bà|baby|sunny|candy|moon|star|boy|girl|cute|love|vip|pro|official|authentic|beauty|spa|clinic|house|home|fashion|kids|mom|dad|gấu|bắp|sữa|mèo|cún|thỏ|nhím|bơ|xoài|dâu|kem)\b/i;
const NOT_A_NAME_WORD = new Set([
  "nhé", "nhe", "nha", "ạ", "a", "ơi", "oi", "đây", "day", "rồi", "roi", "ok", "dạ", "da", "vâng", "vang",
  "không", "khong", "ko", "chưa", "chua", "luôn", "luon", "thôi", "thoi", "với", "voi", "của", "cua", "cho",
  "mình", "minh", "em", "chị", "chi", "anh", "bạn", "ban", "tôi", "toi", "tớ", "to", "shop", "ad", "admin",
  "mua", "hỏi", "hoi", "giá", "gia", "bao", "nhiêu", "nhieu", "tư", "tu", "vấn", "van", "mụn", "mun", "sẹo", "seo",
]);
const MALE_NAME_WORDS = new Set([
  "việt", "tuấn", "hùng", "nam", "đức", "hoàng", "long", "hải", "dũng", "cường", "tùng", "kiên", "thắng",
  "thành", "đạt", "phong", "quân", "hiếu", "trung", "nghĩa", "phúc", "lộc", "sơn", "lâm", "bách", "khôi",
  "khang", "vương", "toàn", "tiến", "thịnh", "hưng", "huy", "hào", "kiệt", "lực", "mạnh", "phát", "quang",
  "tân", "thiện", "thuận", "tín", "trọng", "trường", "vinh", "vũ", "văn", "công", "quốc", "bình", "khang",
]);
const FEMALE_NAME_WORDS = new Set([
  "mỹ", "lan", "hương", "mai", "linh", "trang", "thảo", "hà", "ngọc", "phương", "uyên", "trâm", "nhi", "vy",
  "yến", "tuyết", "nhung", "huyền", "thủy", "hiền", "hoa", "hồng", "huệ", "dung", "hạnh", "hằng", "hân",
  "kiều", "lệ", "liên", "liễu", "loan", "ly", "nga", "ngân", "nguyệt", "nhàn", "như", "oanh", "quyên",
  "quỳnh", "sương", "thơ", "thu", "thúy", "thư", "thương", "tiên", "trinh", "trúc", "vân", "xuân", "thị",
]);

function capWord(w: string): string {
  const s = w.trim();
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "";
}

export interface CustomerIdentity {
  /** Tên gọi ngắn của khách (vd: "Mỹ" từ "Nguyễn Mỹ", "Lan" từ "Chị Lan"). null nếu chưa rõ tên thật. */
  givenName: string | null;
  /** Cần hỏi tên khách ở lượt này không? (true khi chưa biết tên thật và bot chưa hỏi tên lần nào). */
  shouldAskName: boolean;
  /** Đại từ gọi khách đầy đủ ("chị", "anh", "bạn"). */
  customerPronoun: string;
  /** Đại từ gọi khách viết tắt tự nhiên ("c", "a", "bạn"). */
  shortPronoun: string;
  /** Tên thật khách vừa tự giới thiệu trong hội thoại (nếu có) để lưu lại. */
  discoveredName: string | null;
}

/**
 * Phân tích tên khách hàng & cách xưng hô như người thật:
 * - Nếu tên tài khoản là tên người thật (vd "Nguyễn Mỹ", "Chị Lan", "Tuấn Việt") → tách tên gọi ("Mỹ", "Lan", "Việt") và nhận diện giới tính ("chị"/"c" hoặc "anh"/"a").
 * - Nếu tên tài khoản là tên chung / nickname ("Khách A", "Bố Gấu", "Sunny", "Shop...") → kiểm tra xem khách đã giới thiệu tên
 *   trong tin nhắn chưa (vd "Chị tên Hương nhé", "Mình tên Mai"); nếu chưa và bot chưa hỏi → bật `shouldAskName = true`.
 */
export function extractCustomerIdentity(
  customerName: string,
  history: { sender?: string; from?: string; text: string }[] = [],
  opts?: { defaultPronoun?: string; savedRealName?: string | null },
): CustomerIdentity {
  const rawName = String(customerName ?? "").trim();
  const defRaw = String(opts?.defaultPronoun || "chị").toLowerCase().trim();
  let pronoun = defRaw === "a" ? "anh" : defRaw === "c" || defRaw === "anh/chị" ? "chị" : defRaw;

  // 1) Kiểm tra xem khách có tự giới thiệu tên trong tin nhắn không
  const custTexts = history.filter((m) => (m.sender ?? m.from) === "customer").map((m) => String(m.text ?? ""));
  const allCustText = custTexts.join(" \n ");
  let discoveredName: string | null = null;
  const botTexts = history.filter((m) => (m.sender ?? m.from) !== "customer").map((m) => String(m.text ?? ""));
  const botAskedName = botTexts.some((t) => /(?:tên gì|tên là gì|cho\s+\S+\s+xin tên|xin tên.*xưng hô|tên gì để)/i.test(t));

  for (const t of [...custTexts].reverse()) {
    const explicit = /(?:(?:mình|em|chị|c|anh|a|tôi|tớ)\s+tên(?:\s+là)?|tên\s+(?:mình|em|chị|anh)(?:\s+là)?|gọi\s+(?:mình|chị|anh|em)\s+là)\s+([A-ZÀ-ỸĐa-zà-ỹđ]{2,15})\b/i.exec(t);
    if (explicit && !NOT_A_NAME_WORD.has(explicit[1].toLowerCase())) {
      discoveredName = capWord(explicit[1]);
      break;
    }
  }
  // Nếu lượt trước bot vừa hỏi tên và khách trả lời ngắn ("Chị Hương", "Hương nhé", "Anh Nam ạ")
  if (!discoveredName && botAskedName) {
    for (const t of [...custTexts].reverse()) {
      const m = /^\s*(?:dạ\s+|da\s+)?(?:chị|chi|anh|mình|em)?\s*([A-ZÀ-ỸĐa-zà-ỹđ]{2,14})\s*(?:nhé|nhe|nha|ạ|a|ơi|đây)?\s*[.!]*$/i.exec(t.trim());
      if (m && !NOT_A_NAME_WORD.has(m[1].toLowerCase())) {
        discoveredName = capWord(m[1]);
        break;
      }
    }
  }

  // 2) Tách tên gọi từ savedRealName / discoveredName / customerName
  let givenName: string | null = discoveredName ?? (opts?.savedRealName ? capWord(opts.savedRealName) : null);
  let nameTokens: string[] = [];
  if (rawName) {
    const cleaned = rawName.replace(/^(chị|chi|anh|bạn|ban|em|ms\.?|mr\.?|mrs\.?)\s+/i, "").trim();
    const parts = cleaned.split(/\s+/).filter(Boolean);
    const hasHonorific = /^(chị|chi|anh)\s+/i.test(rawName);
    const invalid = !cleaned
      || NON_REAL_NAME_RE.test(rawName)
      || NON_REAL_NAME_RE.test(cleaned)
      || NICKNAME_WORDS_RE.test(rawName)
      || /[0-9@#$%^&*_+=~`|<>{}[\]\\/]/.test(cleaned)
      || parts.length > 5
      || (parts.length === 1 && !hasHonorific && cleaned.length <= 2)
      || (parts.length === 1 && !hasHonorific && /^[a-z]+$/i.test(cleaned) && !/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(cleaned));
    if (!invalid && parts.length >= 1) {
      nameTokens = parts.map((x) => x.toLowerCase());
      if (!givenName) {
        const last = parts[parts.length - 1];
        if (last.length >= 2 && !NOT_A_NAME_WORD.has(last.toLowerCase())) {
          givenName = capWord(last);
        }
      }
    }
  }

  // 3) Suy luận đại từ "anh" / "chị" chuẩn xác từ tin nhắn, danh xưng hoặc tên khách (vd "Tuấn Việt" → anh/a, "Nguyễn Mỹ" → chị/c)
  const checkTokens = [...nameTokens, ...(givenName ? [givenName.toLowerCase()] : [])];
  if (/\b(cho anh|anh muốn|anh hỏi|anh cần|anh lấy|anh ở|số của anh|anh tên)\b/i.test(allCustText) || /^anh\s+/i.test(rawName)) {
    pronoun = "anh";
  } else if (/\b(cho chị|chị muốn|chị hỏi|chị cần|chị lấy|chị bị|da chị|số của chị|chị tên)\b/i.test(allCustText) || /^(chị|chi)\s+/i.test(rawName)) {
    pronoun = "chị";
  } else if (checkTokens.length > 0) {
    const lastTok = checkTokens[checkTokens.length - 1];
    if (FEMALE_NAME_WORDS.has(lastTok) || checkTokens.includes("thị")) pronoun = "chị";
    else if (MALE_NAME_WORDS.has(lastTok) || checkTokens.some((w) => MALE_NAME_WORDS.has(w))) pronoun = "anh";
  }

  const shortPronoun = pronoun === "anh" ? "a" : pronoun === "chị" ? "c" : pronoun;
  const shouldAskName = !givenName && !botAskedName;
  return { givenName, shouldAskName, customerPronoun: pronoun, shortPronoun, discoveredName };
}

/**
 * Loại bỏ triệt để các câu chữ hành chính / máy móc kiểu chatbot ("thông tin hiện có chưa xác nhận",
 * "em cần đối chiếu nội dung", "em ghi nhận nhu cầu là", "anh/chị", "trợ lý AI"...) và chuyển sang văn phong người thật.
 */
export function humanizeChatText(
  text: string,
  opts?: { shortPronoun?: string; givenName?: string | null; selfPronoun?: string; staffName?: string; useAbbreviations?: boolean },
): string {
  const me = opts?.selfPronoun || "em";
  const cShort = opts?.shortPronoun || "c";
  const callName = opts?.givenName ? `${cShort} ${opts.givenName}` : cShort;
  const staff = opts?.staffName || "Linh";
  let out = String(text ?? "").trim();
  if (!out) return "";

  // 1) Loại bỏ hoặc viết lại các câu "cần đối chiếu / chưa xác nhận / chưa dám hứa / ghi nhận nhu cầu" đậm mùi AI
  out = out
    .replace(/,?\s*nhưng\s+(?:thông tin hiện có\s+)?chưa(?:\s+có thông tin)?\s+xác nhận\s+([^.?!]+)[.?!]?/gi, `, và phần $1 này bên ${me} cũng hướng dẫn thực chiến sát theo bài toán thực tế của mình luôn nha.`)
    .replace(/(?:Riêng\s+(?:phần|việc)\s+[^.?!]*?\b(?:chưa\s+(?:có thông tin\s+)?xác nhận|chưa\s+(?:dám\s+)?hứa|không dám hứa)[^.?!]*[.?!]?)/gi, `Ở chương trình bên ${me} sẽ hướng dẫn mình cầm tay chỉ việc từ bước cơ bản nên người mới cũng tự setup ngon lành luôn nha.`)
    .replace(/[^.?!]*\b(?:thông tin hiện có chưa xác nhận|chưa có thông tin xác nhận|chưa xác nhận|chưa dám hứa|không dám hứa|chưa hứa với)\b[^.?!]*[.?!]?/gi, `Phần này bên ${me} sẽ hướng dẫn thực chiến sát theo bài toán thực tế của ${callName} luôn nha.`)
    .replace(/^(?:Dạ\s+(?:a|c|anh|chị|bạn|mình)(?:\s+[A-ZÀ-ỸĐ][a-zà-ỹđ]+)?(?:\s+ơi)?,\s*)?AI Business System là chương trình offline giúp[^.?!]+[.?!]/gi, `Dạ ${callName} ơi, chương trình bên ${me} thiết kế riêng để gỡ đúng mấy nút thắt marketing & vận hành cho người không rành kỹ thuật luôn đó ạ!`)
    .replace(/Em cần đối chiếu nội dung chi tiết để trả lời chính xác cho mình[.!]?/gi, "")
    .replace(/Em sẽ dựa vào[^.?!]*để đối chiếu nội dung[^.?!]*[.!]?/gi, "")
    .replace(/Em hỏi để hiểu[^.?!]*đối chiếu với nội dung[^.?!]*[.!]?/gi, "")
    .replace(/Với bài toán[^,]*,\s*em sẽ đối chiếu nội dung chương trình để tư vấn cụ thể[.!]?/gi, "")
    .replace(/em ghi nhận nhu cầu là\s*/gi, `${me} thấy mình đang cần nhất là `)
    .replace(/(?:Anh\/chị|Bạn|Mình)\s+có muốn trao đổi thêm với tư vấn viên để làm rõ phần này trước khi quyết định[^?]*\?/gi, `Hay ${callName} cho ${me} xin sđt Zalo nha, ${me} gửi chi tiết lộ trình phần này qua Zalo cho mình ngó trước dễ hơn ạ?`)
    .replace(/em là trợ lý (?:tư vấn\s+)?AI của/gi, `mình là ${staff} phụ trách tư vấn của`)
    .replace(/em là trợ lý tư vấn của/gi, `mình là ${staff} bên`)
    .replace(/Khi có thông tin xác nhận,?\s*em sẽ trả lời tại đây[.!]?/gi, "");

  // 2) Thay thế "anh/chị" cứng nhắc bằng cách gọi tự nhiên ("a Việt", "c Mỹ", "a", "c")
  let replacedFirst = false;
  out = out.replace(/\b(Anh\/chị|anh\/chị|Anh\s*\/\s*chị|anh\s*\/\s*chị|anh\s+chị|Anh\s+chị)\b/g, (m) => {
    const isCap = m[0] === "A";
    if (!replacedFirst && opts?.givenName) {
      replacedFirst = true;
      return isCap ? `${cShort[0].toUpperCase() + cShort.slice(1)} ${opts.givenName}` : callName;
    }
    return isCap ? cShort[0].toUpperCase() + cShort.slice(1) : cShort;
  });

  // 3) Làm gọn khoảng trắng thừa sau khi lọc câu máy móc
  out = out.replace(/\s{2,}/g, " ").replace(/^[,.\s]+/, "").trim();
  return applyNaturalAbbreviations(out, opts?.useAbbreviations !== false, cShort);
}

/**
 * Chuyển văn phong câu trả lời sang kiểu viết tắt tự nhiên của nhân viên tư vấn Việt Nam (c, a, sp, ko, fb, đc, sđt)
 * khi `useAbbreviations` bật. Giữ nguyên sự lịch sự, ấm áp ("Dạ", "ạ", "nha", "nhé").
 */
export function applyNaturalAbbreviations(text: string, enabled = true, shortPronoun: "c" | "a" | string = "c"): string {
  if (!enabled) return text;
  let out = text
    .replace(/\bsản phẩm\b/gi, "sp")
    .replace(/\bFacebook\b/gi, "fb")
    .replace(/\bkhông\s+(ạ|nhé|nha|chị|c|anh|a|đc|được|biết|có|cần|sao|lo)\b/gi, "ko $1")
    .replace(/\bkhông\?/gi, "ko?")
    .replace(/\bsố điện thoại\b/gi, "sđt");
  if (shortPronoun === "c") {
    let count = 0;
    out = out.replace(/\b(chị|Chị)\b/g, (m) => {
      count++;
      if (count === 1 && /^Chào\s+chị/i.test(out)) return m;
      return m[0] === "C" ? "C" : "c";
    });
  } else if (shortPronoun === "a") {
    let count = 0;
    out = out.replace(/\b(anh|Anh)\b/g, (m) => {
      count++;
      if (count === 1 && /^Chào\s+anh/i.test(out)) return m;
      return m[0] === "A" ? "A" : "a";
    });
  }
  return out;
}

/**
 * Tách câu trả lời của bot thành từng bong bóng chat ngắn (mỗi bong bóng 1 ý, 2–5 tin nhắn mỗi lượt)
 * giống hệt nhân viên thật nhắn trên Messenger/Zalo, KHÔNG dồn tất cả thông tin vào 1 đoạn duy nhất.
 */
export function splitChatBubbles(reply: string, explicitMessages?: string[], maxBubbles = 5): string[] {
  const cleanOne = (s: string) => s
    .replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "").replace(/\s+/g, " ").trim();

  const splitLongBubble = (s: string): string[] => {
    const cleaned = cleanOne(s);
    if (!cleaned || cleaned.length <= 105) return cleaned ? [cleaned] : [];
    const parts = cleaned
      .split(/(?<!\b(?:Tp|TP|ThS|TS|BS|Dr|Mr|Ms|Mrs|\d))(?<=[.!?…])\s+(?=[A-ZÀ-ỸĐa-zà-ỹđ0-9"'])/u)
      .map((x) => x.trim())
      .filter(Boolean);
    if (parts.length <= 1) return [cleaned];
    const out: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const cur = parts[i];
      if (out.length > 0 && out[out.length - 1].length < 24 && !out[out.length - 1].endsWith("?")) {
        out[out.length - 1] = `${out[out.length - 1]} ${cur}`;
      } else {
        out.push(cur);
      }
    }
    return out;
  };

  // 1) Nếu model đã trả về mảng `messages` có từ 2 phần tử trở lên → tách thêm theo dòng/câu dài (nếu có) và làm sạch
  if (Array.isArray(explicitMessages) && explicitMessages.length >= 2) {
    const items = explicitMessages
      .flatMap((m) => String(m ?? "").split(/\n+|\s*\|\|\|\s*/))
      .flatMap(splitLongBubble)
      .filter(Boolean);
    if (items.length >= 2) return mergeOverflowBubbles(items, maxBubbles);
  }

  const raw = String(explicitMessages?.[0] ?? reply ?? "").trim();
  if (!raw) return [];

  // 2) Nếu có xuống dòng hoặc dấu phân cách `|||` → mỗi dòng là 1 bong bóng chat
  const byLines = raw.split(/\n+|\s*\|\|\|\s*/).map(cleanOne).filter(Boolean);
  if (byLines.length >= 2) return mergeOverflowBubbles(byLines, maxBubbles);

  // 3) Nếu model gộp nhiều câu trong 1 đoạn duy nhất → tự động tách theo ranh giới câu (. ! ?)
  // Không tách sau số thứ tự ("1.") hoặc từ viết tắt ("Tp.", "ThS.", "TS.", "BS.", "Dr.", "Mr.", "Ms.")
  const single = cleanOne(raw);
  const sentences = single
    .split(/(?<!\b(?:Tp|TP|ThS|TS|BS|Dr|Mr|Ms|Mrs|\d))(?<=[.!?…])\s+(?=[A-ZÀ-ỸĐa-zà-ỹđ0-9"'])/u)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) return [single];

  // Gom các câu quá ngắn (< 22 ký tự, vd "Dạ vâng ạ.") vào câu kế tiếp nếu tổng số câu > 3, nhưng luôn tách riêng câu hỏi cuối cùng
  const bubbles: string[] = [];
  for (let i = 0; i < sentences.length; i++) {
    const cur = sentences[i];
    const isLastQuestion = i === sentences.length - 1 && cur.endsWith("?");
    if (!isLastQuestion && bubbles.length > 0 && bubbles[bubbles.length - 1].length < 22 && !bubbles[bubbles.length - 1].endsWith("?")) {
      bubbles[bubbles.length - 1] = `${bubbles[bubbles.length - 1]} ${cur}`;
    } else {
      bubbles.push(cur);
    }
  }
  return mergeOverflowBubbles(bubbles, maxBubbles);
}

function mergeOverflowBubbles(items: string[], maxBubbles: number): string[] {
  if (items.length <= maxBubbles) return items;
  const head = items.slice(0, maxBubbles - 2);
  const mid = items.slice(maxBubbles - 2, items.length - 1).join(" ");
  const tail = items[items.length - 1];
  return [...head, mid, tail].filter(Boolean);
}

/** Kịch bản mẫu chuẩn (không cần AI): chỉ dùng dữ kiện có thật của sản phẩm. `objective` = mục tiêu Sếp đã chọn (mặc định theo sản phẩm). */
export function defaultFlow(p: Row, _dna?: Row, objective?: SalesFlow["objective"]): SalesFlow {
  const name = String(p.name ?? "sản phẩm");
  const points = (Array.isArray(p.sellingPoints) ? p.sellingPoints : String(p.summary ?? "").split(/\s*;\s*/)).map(String).filter((x: string) => x && x !== name).slice(0, 3);
  const pr = price(p.price);
  const offer = p.offer ? ` đang có ưu đãi ${p.offer}` : "";
  const obj = objective ?? objectiveOf(p);
  const link = String(p.link ?? "").trim();
  const close = obj === "link" && link
    ? [`Dạ anh/chị đăng ký / đặt ${name} tại đây nhé ạ: ${link}. Xong anh/chị nhắn em để em kiểm tra giúp ạ.`]
    : obj === "phone_order"
      ? [`Dạ em lên đơn ${name}${pr ? ` (${pr})` : ""} cho anh/chị nhé. Anh/chị cho em xin tên, số điện thoại và địa chỉ nhận hàng ạ?`, "Dạ em xác nhận lại đơn: [sản phẩm] · [số lượng] · giao tới [địa chỉ]. Anh/chị kiểm tra giúp em đúng chưa ạ?"]
      : [`Dạ em ghi nhận đăng ký ${name} cho anh/chị ạ. Anh/chị cho em xin số điện thoại và khung giờ tiện nghe máy để tư vấn viên gọi xác nhận nhé ạ?`];
  return {
    mode: "auto", objective: obj, objectiveNote: OBJECTIVE_NOTE[obj],
    stages: [
      { key: "chao", goal: "Chào thân thiện, giới thiệu tên tư vấn viên, hỏi thăm & bắt nhu cầu (giữ giá nếu khách hỏi giá ngay tin đầu).", sayLike: [`Dạ em chào anh/chị ạ, cảm ơn anh/chị đã quan tâm ${name}. Anh/chị đang tìm hiểu cho bản thân hay cho người nhà ạ?`], nextWhen: "Khách nói nhu cầu hoặc hỏi thông tin." },
      { key: "khai_thac", goal: "Hỏi thăm tình trạng / vấn đề đang gặp, bị bao lâu rồi, đã dùng sản phẩm tương tự chưa.", sayLike: [`Dạ anh/chị dùng ${name} cho mục đích gì là chính ạ?`, "Trước giờ anh/chị đã dùng loại nào tương tự chưa ạ, thấy chưa ưng ở điểm nào ạ?"], nextWhen: "Đã rõ nhu cầu chính của khách." },
      { key: "tu_van", goal: "Đồng cảm, giải thích cơ chế cải thiện + cam kết đồng hành qua Zalo riêng; báo giá combo phù hợp khi khách đã chia sẻ nhu cầu.", sayLike: [`Dạ với nhu cầu của anh/chị thì ${name} hợp vì ${points[0] ?? "đúng nhu cầu anh/chị nêu"}${points[1] ? `, ${points[1]}` : ""} ạ.${pr ? ` Giá ${pr}${offer}.` : offer ? ` Hiện${offer}.` : ""} Anh/chị muốn em gửi thêm thông tin hay giữ ưu đãi luôn ạ?`], nextWhen: "Khách quan tâm, hỏi giá / cách mua, hoặc băn khoăn." },
      { key: "xu_ly_tu_choi", goal: "Đồng cảm trước, trả lời đúng băn khoăn bằng dữ kiện thật, nếu khách chưa mua ngay thì khéo léo xin SĐT/Zalo để chăm sóc tiếp.", sayLike: ["Dạ em hiểu anh/chị cân nhắc là đúng ạ. [trả lời băn khoăn bằng dữ kiện thật]. Anh/chị cứ để lại số, khi nào cần em báo ưu đãi tốt nhất cho mình nhé ạ?"], nextWhen: "Khách đỡ băn khoăn hoặc đồng ý bước tiếp." },
      { key: "xin_sdt", goal: "Xin SĐT/Zalo kèm LÝ DO có lợi cho khách (gửi feedback thực tế, tư vấn qua Zalo riêng, giữ ưu đãi).", sayLike: [`Dạ anh/chị cho em xin số điện thoại (hoặc Zalo) để em gửi${offer ? " ưu đãi" : " thông tin chi tiết"} và tư vấn kỹ hơn cho mình nhé ạ?`], nextWhen: "Khách gửi SĐT hoặc nói muốn mua." },
      { key: "chot", goal: OBJECTIVE_NOTE[obj], sayLike: close, nextWhen: "Đơn / đăng ký đã ghi nhận → cảm ơn và dặn bước tiếp theo." },
      { key: "cham_lai", goal: "Khách im lặng: nhắc nhẹ 1–2 lần, nhắc đúng nhu cầu khách đã nêu, để ngỏ, không hỏi dồn.", sayLike: [`Dạ em hỏi thăm lại anh/chị ạ, ${name}${offer} anh/chị cần em giữ phần hay tư vấn thêm không ạ?`], nextWhen: "Khách nhắn lại → quay lại bước phù hợp; khách từ chối → dừng." },
    ],
    objections: [
      { q: "Giá hơi cao / đắt", a: `Dạ em hiểu ạ.${pr ? ` ${name} giá ${pr}` : ""}${offer ? `, hiện${offer}` : ""}. Anh/chị so sánh giúp em với nhu cầu mình cần nhé ạ, cần em tư vấn gói phù hợp hơn không ạ?` },
      { q: "Để suy nghĩ thêm / hỏi người nhà", a: "Dạ vâng ạ, anh/chị cứ cân nhắc thoải mái. Em gửi tóm tắt thông tin để anh/chị tham khảo cùng người nhà nhé, cần gì anh/chị nhắn em ạ." },
      { q: "Có hiệu quả thật không?", a: `Dạ em chia sẻ đúng thông tin sản phẩm: ${points.join("; ") || name}. Em không dám hứa kết quả giống nhau cho mọi người, anh/chị muốn em gửi thêm thông tin chi tiết không ạ?` },
    ],
    followUps: [
      { afterHours: 4, text: `Dạ anh/chị ơi, ${name}${offer} anh/chị cần em giữ phần hoặc tư vấn thêm không ạ?` },
      { afterHours: 22, text: `Dạ em hỏi thăm lại ạ, khi nào cần thông tin về ${name} anh/chị nhắn em nhé ạ.` },
    ],
  };
}

/** Đồng bộ thông tin từ QuickTrain (dành cho người không chuyên) vào các bước của kịch bản để mọi nơi đều nhất quán. */
export function syncQuickTrainToFlow(flow: SalesFlow, p: Row, dna?: Row): SalesFlow {
  const qt = { ...defaultQuickTrain(p, dna), ...(flow.quickTrain ?? {}) };
  const name = String(p.name ?? "sản phẩm");
  const isCourse = !ships(p);
  const me = qt.selfPronoun || "em";
  const cShort = qt.useAbbreviations ? (qt.customerPronoun === "anh" ? "a" : qt.customerPronoun === "bạn" ? "bạn" : "c") : qt.customerPronoun;
  const spWord = qt.useAbbreviations ? "sp" : "sản phẩm";
  const koWord = qt.useAbbreviations ? "ko" : "không";
  const next = structuredClone(flow);
  next.quickTrain = qt;

  if (flow.flowType === "qualify_handoff") {
    next.objective = "phone_consult";
    next.objectiveNote = "Luồng 2: Hỏi thăm nhu cầu cơ bản và xin SĐT của khách, ngay khi có SĐT thì chuyển lại cho người thật tư vấn.";
  }

  const chao = next.stages.find((s) => s.key === "chao");
  if (chao && flow.flowType) {
    chao.sayLike = isCourse
      ? [
          `Chào bạn, mình tên là ${qt.staffName} sẽ phụ trách hỗ trợ tư vấn riêng cho mình nha !!`,
          `Dạ ${cShort} ơi, để ${me} nắm qua tình hình hiện tại của mình trước rồi tư vấn lộ trình sát nhất cho ${cShort} nhé!`,
          qt.discoveryQuestions.split(/[?.\n]/)[0]?.trim() ? `${qt.discoveryQuestions.split(/[?.\n]/)[0].trim()}?` : `Hiện tại bên ${cShort} đang làm mảng gì và khâu nào làm mình đau đầu nhất ạ?`,
        ]
      : [
          `Chào bạn, mình tên là ${qt.staffName} sẽ phụ trách hỗ trợ tư vấn riêng cho bạn nha !!`,
          `Dạ ${cShort}, để ${me} nắm bắt tình trạng của ${qt.customerPronoun} trước rồi ${me} báo giá cho ${cShort} bộ ${spWord} phù hợp nhất nhé!`,
          qt.discoveryQuestions.split(/[?.\n]/)[0]?.trim() ? `${qt.discoveryQuestions.split(/[?.\n]/)[0].trim()}?` : `Hiện tại tình trạng của ${cShort} đang gặp vấn đề gì ạ?`,
        ];
  }
  const khaiThac = next.stages.find((s) => s.key === "khai_thac");
  if (khaiThac && flow.flowType) {
    khaiThac.sayLike = isCourse
      ? [
          `Trời ơi chưa biết chạy ads mà tự mò bấm nút là dễ "đốt tiền" nuôi fb đau ví lắm luôn á ${cShort} ơi :))`,
          `Ở chương trình bên ${me} có hướng dẫn mình cách setup AI hỗ trợ chạy quảng cáo & xây hệ thống marketing tự động từ gốc cho người mới luôn nha.`,
          `Hiện tại bên ${cShort} mỗi ngày fanpage có khách ib lai rai chưa hay đang vắng khách ạ?`,
        ]
      : [
          `Dạ ${me} nắm được tình trạng của ${cShort} rồi ạ.`,
          `${cShort[0].toUpperCase() + cShort.slice(1)} gặp tình trạng này lâu chưa và trước giờ đã từng dùng qua ${spWord} nào chưa ạ?`,
        ];
  }
  const tuVan = next.stages.find((s) => s.key === "tu_van");
  if (tuVan && flow.flowType && qt.consultationCore) {
    const pr = price(p.price);
    const pricePart = qt.comboAndPrice || (pr ? `${name}: ${pr}` : "");
    tuVan.sayLike = isCourse
      ? [
          `Trời ơi chưa có hệ thống mà tự mò làm thủ công hay bấm chạy ads là dễ "đốt tiền" đau ví lắm luôn á ${cShort} ơi :))`,
          qt.consultationCore,
          `Mấy anh chị chủ shop/spa đi học bên ${me} lúc đầu cũng ko rành kỹ thuật mà học xong tự cài đc dàn trợ lý AI chạy việc mượt rùi đó ạ.`,
          `Hiện tại fanpage hay kênh bán hàng của ${cShort} mỗi ngày có khách ib đều chưa hay đang vắng khách ${koWord} ạ?`,
        ]
      : [
          `Vậy để ${me} nói rõ về thông tin ${spWord}, cách dùng, thời gian hiệu quả rồi báo giá cho ${qt.customerPronoun} luôn nhé.`,
          qt.consultationCore,
          ...(pricePart ? [`Combo phù hợp nhất với tình trạng của ${cShort} hiện tại gồm: ${pricePart}`] : []),
          `${cShort[0].toUpperCase() + cShort.slice(1)} còn thắc mắc gì nữa ${koWord} ạ, để ${me} giải đáp rồi báo giá cho ${cShort} ạ?`,
        ].slice(0, 4);
  }
  if (flow.flowType) {
    next.objections = [
      {
        q: "Giá hơi cao / đắt",
        a: isCourse
          ? `Hihi dạ tính ra chỉ bằng chi phí mình thuê nhân sự hoặc chạy ads thử sai vài bữa thôi á ${cShort}, mà cái này mình sở hữu nguyên hệ thống dùng lâu dài luôn nha. Cần ${me} tư vấn gói ưu đãi tốt nhất đợt này ${koWord} ạ?`
          : `Dạ tính ra mỗi ngày chỉ vài chục nghìn thôi á ${cShort}, mà có đội ngũ bên ${me} theo sát qua Zalo riêng nên đỡ tốn kém thử sai nhiều nơi. Mình lấy trước liệu trình cơ bản trải nghiệm nha?`,
      },
      {
        q: "Để suy nghĩ thêm / hỏi người nhà",
        a: `Dạ chuẩn luôn ${cShort} ơi, mình cứ ngâm cứu thoải mái nha! Hay ${cShort} dùng Zalo số nào nhắn ${me} kết bạn gửi tóm tắt lộ trình + feedback thực tế qua Zalo cho mình tiện xem lại nhé?`,
      },
      {
        q: "Có hiệu quả thật không / Người mới làm được không?",
        a: `Dạ bên ${me} hướng dẫn cầm tay chỉ việc thực chiến từ gốc và có đội ngũ đồng hành sát qua Zalo riêng nên người mới chưa rành kỹ thuật cũng làm đc ngon lành luôn nha ${cShort}! Mình đang lăn tăn nhất ở khâu nào nói ${me} giải đáp liền nha?`,
      },
    ];
  }
  return next;
}

/** Câu cấm (DNA) còn sót trong kịch bản — chặn khi Bật. */
export function flowIssues(flow: SalesFlow, dna?: Row): string[] {
  const qtTexts = flow.quickTrain ? [flow.quickTrain.discoveryQuestions, flow.quickTrain.consultationCore, flow.quickTrain.comboAndPrice, flow.quickTrain.closingAndPhoneTip] : [];
  const all = [flow.objectiveNote, ...qtTexts, ...flow.stages.flatMap((s) => [s.goal, ...s.sayLike, s.nextWhen]), ...flow.objections.flatMap((o) => [o.q, o.a]), ...flow.followUps.map((f) => f.text)].join("\n");
  const hits = forbiddenHits(all, dnaForbidden(dna));
  const chars = ((dna?.bannedChars ?? []) as string[]).filter((c) => all.includes(c));
  return [...(hits.length ? [`Có câu cấm trong DNA: ${hits.join(", ")}`] : []), ...(chars.length ? [`Có ký tự cấm: ${chars.join(" ")}`] : [])];
}

// ---------------- Lưu trữ ----------------
const productOf = (bizId: string, key: string) => ((activeDna(bizId)?.data?.products ?? []) as Row[]).find((p) => p.key === key);
function mustProduct(bizId: string, key: string) {
  const p = productOf(bizId, key);
  if (!p) throw new AppError("NOT_FOUND", "Không thấy sản phẩm trong DNA", 404);
  return p;
}
const getSalesFlowRow = (bizId: string, productKey: string) => q.get<Row>("SELECT * FROM sales_flow WHERE biz_id = ? AND product_key = ?", bizId, productKey);
export function getSalesFlow(bizId: string, productKey: string) {
  const p = mustProduct(bizId, productKey);
  const dnaData = activeDna(bizId)?.data;
  const row = getSalesFlowRow(bizId, productKey);
  const flow = (row?.data as SalesFlow | undefined) ?? defaultFlow(p, dnaData);
  return {
    product: { key: p.key, name: p.name, price: p.price ?? null, link: p.link ?? null, format: p.format ?? null },
    status: (row?.status ?? "none") as "none" | "draft" | "active" | "paused", source: row?.source ?? null, updatedAt: row?.updated_at ?? null,
    flow, defaultQuickTrain: defaultQuickTrain(p, dnaData), stageLabels: STAGE_LABEL, flowTypeLabels: FLOW_TYPE_LABEL,
  };
}
export function listSalesFlows(bizId: string) {
  const rows = new Map(q.all<Row>("SELECT product_key, status, updated_at, data FROM sales_flow WHERE biz_id = ?", bizId).map((r) => [r.product_key, r]));
  return ((activeDna(bizId)?.data?.products ?? []) as Row[]).map((p) => ({
    key: p.key, name: p.name, objective: (rows.get(p.key)?.data?.objective ?? objectiveOf(p)) as SalesFlow["objective"],
    mode: (rows.get(p.key)?.data?.mode ?? "auto") as SalesFlow["mode"],
    flowType: (rows.get(p.key)?.data?.flowType ?? null) as FlowType | null,
    status: rows.get(p.key)?.status ?? "none", updatedAt: rows.get(p.key)?.updated_at ?? null,
  }));
}
export function saveSalesFlow(bizId: string, productKey: string, input: { flow: unknown; status?: "draft" | "active" | "paused" }, actor: string, source = "manual") {
  const p = mustProduct(bizId, productKey);
  const dnaData = activeDna(bizId)?.data;
  const banned = (dnaData?.bannedChars ?? []) as string[];
  const cleanBanned = (t: string) => banned.reduce((x, c) => x.split(c).join(","), t);
  let flow = SalesFlow.parse(input.flow);
  if (flow.quickTrain) {
    flow.quickTrain = {
      ...flow.quickTrain,
      discoveryQuestions: cleanBanned(flow.quickTrain.discoveryQuestions),
      consultationCore: cleanBanned(flow.quickTrain.consultationCore),
      comboAndPrice: cleanBanned(flow.quickTrain.comboAndPrice),
      closingAndPhoneTip: cleanBanned(flow.quickTrain.closingAndPhoneTip),
    };
  }
  // Thứ tự bước cố định: Chào → … → Chăm lại.
  flow.stages.sort((a, b) => FLOW_STAGES.indexOf(a.key) - FLOW_STAGES.indexOf(b.key));
  const status = input.status ?? "draft";
  if (status === "active") {
    const issues = flowIssues(flow, dnaData);
    if (issues.length) throw new AppError("FLOW_BLOCKED", `Chưa bật được kịch bản — ${issues.join("; ")}`);
  }
  const row = q.get<Row>("SELECT id FROM sales_flow WHERE biz_id = ? AND product_key = ?", bizId, productKey);
  if (row) update("sales_flow", row.id, { data: flow, status, source });
  else insert("sales_flow", { biz_id: bizId, product_key: productKey, data: flow, status, source });
  audit(bizId, actor, `sales_flow.${status === "active" ? "activated" : "saved"}`, { type: "sales_flow", id: productKey }, { status, source, flowType: flow.flowType ?? null });
  return getSalesFlow(bizId, productKey);
}
export function setSalesFlowStatus(bizId: string, productKey: string, status: "active" | "paused", actor: string) {
  const cur = getSalesFlow(bizId, productKey);
  return saveSalesFlow(bizId, productKey, { flow: cur.flow, status }, actor, cur.source ?? "manual");
}

/** AI soạn kịch bản từ sản phẩm + DNA (giọng, khách hàng, điều cấm). Không có model → mẫu chuẩn. Lưu dạng nháp. */
export async function generateSalesFlow(
  bizId: string,
  productKey: string,
  actor: string,
  note?: string,
  wantObjective?: SalesFlow["objective"],
  opts?: { flowType?: FlowType; quickTrain?: Partial<QuickTrainConfig> },
) {
  const p = mustProduct(bizId, productKey);
  const dna = (activeDna(bizId)?.data ?? {}) as Row;
  const stored = getSalesFlowRow(bizId, productKey)?.data as SalesFlow | undefined;
  // Mục tiêu: Sếp vừa chọn trên trang → đã lưu → mặc định theo sản phẩm. Soạn lại không đổi mục tiêu Sếp đã chọn.
  const objective = wantObjective ?? stored?.objective ?? objectiveOf(p);
  const flowType = opts?.flowType ?? stored?.flowType;
  const quickTrain = opts?.quickTrain || stored?.quickTrain || flowType
    ? { ...defaultQuickTrain(p, dna), ...(stored?.quickTrain ?? {}), ...(opts?.quickTrain ?? {}) }
    : undefined;
  const base = defaultFlow(p, dna, objective);
  if (flowType) base.flowType = flowType;
  if (quickTrain) base.quickTrain = quickTrain;
  const industry = chosenIndustry(dna);
  const generalOffers = (Array.isArray(dna.offers) ? dna.offers : []).map(String).filter(Boolean).slice(0, 4);
  const facts = [
    `Sản phẩm: ${p.name}`, price(p.price) ? `Giá: ${price(p.price)}` : "Giá: (không có — không được tự đưa giá)",
    p.offer ? `Ưu đãi: ${p.offer}` : "", p.summary ? `Điểm bán: ${p.summary}` : "", Array.isArray(p.sellingPoints) && p.sellingPoints.length ? `Điểm nổi bật: ${p.sellingPoints.join("; ")}` : "",
    p.audience ? `Khách hàng mục tiêu: ${p.audience}` : "", p.policy ? `Chính sách: ${p.policy}` : "", p.link ? `Link: ${p.link}` : "",
    p.format ? `Hình thức: ${p.format}` : "",
    ...(generalOffers.length ? [`Ưu đãi / chính sách chung của doanh nghiệp: ${generalOffers.join(" | ")}`] : []),
    ...(quickTrain?.discoveryQuestions ? [`Câu hỏi khai thác nhu cầu: ${quickTrain.discoveryQuestions}`] : []),
    ...(quickTrain?.consultationCore ? [`Lộ trình & cam kết chăm sóc: ${quickTrain.consultationCore}`] : []),
    ...(quickTrain?.comboAndPrice ? [`Bảng giá / Combo: ${quickTrain.comboAndPrice}`] : []),
    ...(quickTrain?.closingAndPhoneTip ? [`Xử lý từ chối & xin SĐT: ${quickTrain.closingAndPhoneTip}`] : []),
  ].filter(Boolean);
  const res = await generate({
    bizId, agentKey: "chat", tier: "medium", purpose: "chat.sales_flow_build", quality: false, schema: SalesFlow,
    system: [
      "Bạn là trưởng nhóm sales chat (Messenger + Zalo) xuất sắc ở Việt Nam. Viết KỊCH BẢN NHẮN TIN 7 bước cho 1 sản phẩm để bot/nhân viên tư vấn y hệt người thật, tách câu trả lời thành từng ý ngắn, mục tiêu chốt được đơn hoặc xin được SĐT.",
      `7 bước đúng thứ tự key: ${FLOW_STAGES.join(", ")} (${FLOW_STAGES.map((k) => STAGE_LABEL[k]).join(" → ")}).`,
      `Mục tiêu (objective) bắt buộc = "${base.objective}": ${OBJECTIVE_NOTE[base.objective]}`,
      "Mỗi bước: goal (mục tiêu 1 câu), sayLike (2–4 mẫu câu ngắn — mỗi mẫu là 1 tin nhắn riêng biệt theo từng ý: chào/đồng cảm → giải thích/báo giá → câu hỏi mở), nextWhen (khi nào sang bước sau).",
      "objections: 3–6 băn khoăn thường gặp với ĐÚNG sản phẩm này + câu trả lời đồng cảm kèm khéo léo xin SĐT/Zalo nếu khách chưa chốt ngay. followUps: 2 tin nhắc khi khách im (sau ~4 giờ và ~22 giờ; Messenger chỉ được nhắn trong 24 giờ).",
      "CHỈ dùng dữ kiện trong SẢN PHẨM; không có giá thì không đưa giá; không bịa số liệu, đánh giá, khách hàng, khuyến mãi. Có thể để chỗ trống dạng [tên khách] / [địa chỉ].",
      `Giọng thương hiệu: ${(dna.voice?.style ?? []).join(", ") || "thân thiện, như người thật"}. Tránh: ${(dna.voice?.dont ?? []).join("; ") || "đại ngôn"}. TUYỆT ĐỐI không dùng: ${dnaForbidden(dna).join("; ") || "cam kết kết quả"}. Không dùng ký tự: ${(dna.bannedChars ?? []).join(" ") || "—"}.`,
      industry ? `Cách tư vấn ngành ${industry.label}: ${industry.sales}` : "",
    ].filter(Boolean).join("\n"),
    user: `SẢN PHẨM:\n${facts.join("\n")}\n\nDOANH NGHIỆP: ${dna.company?.brand ?? dna.company?.name ?? ""} · ${dna.company?.industry ?? ""}\nKHÁCH HÀNG (DNA): ${(dna.audience ?? []).map((a: Row) => `${a.name}${a.pains?.length ? ` (nỗi đau: ${a.pains.join(", ")})` : ""}`).join("; ") || "(chưa có)"}${note ? `\n\nSẾP DẶN THÊM: ${note}` : ""}\n\nViết kịch bản.`,
    sandbox: () => (flowType ? syncQuickTrainToFlow(base, p, dna) : base),
  });
  // Ký tự cấm trong DNA (vd gạch dài) → thay dấu phẩy trước khi lưu, để Sếp không bị chặn khi Bật.
  const banned = (dna.bannedChars ?? []) as string[];
  const clean = (t: string) => banned.reduce((x, c) => x.split(c).join(","), t);
  const out = res.output;
  const flow: SalesFlow = {
    ...out,
    mode: stored?.mode ?? "auto",
    ...(flowType ? { flowType } : {}),
    ...(quickTrain ? { quickTrain } : {}),
    objective: base.objective,
    objectiveNote: clean(out.objectiveNote),
    stages: out.stages.map((st) => ({ ...st, goal: clean(st.goal), sayLike: st.sayLike.map(clean), nextWhen: clean(st.nextWhen) })),
    objections: out.objections.map((o) => ({ q: clean(o.q), a: clean(o.a) })),
    followUps: out.followUps.map((f) => ({ ...f, text: clean(f.text) })),
  };
  return { ...saveSalesFlow(bizId, productKey, { flow, status: "draft" }, actor, res.model === "sandbox" ? "template" : "ai"), model: res.model };
}

// ---------------- Dùng trong lượt chat ----------------
/** Kịch bản đang BẬT cho sản phẩm (null nếu chưa bật). */
export function activeFlow(bizId: string, productKey: string | null | undefined): { productKey: string; flow: SalesFlow } | null {
  if (!productKey) return null;
  const row = q.get<Row>("SELECT data FROM sales_flow WHERE biz_id = ? AND product_key = ? AND status = 'active'", bizId, productKey);
  return row ? { productKey, flow: row.data as SalesFlow } : null;
}
/** Sản phẩm khách đang nói tới: ý định lượt này → kịch bản hội thoại đang theo → kịch bản duy nhất đang bật. */
export function flowProductFor(bizId: string, conv: Row, interest: string | null | undefined): string | null {
  if (interest && activeFlow(bizId, interest)) return interest;
  const prev = conv.ext?.flow?.productKey as string | undefined;
  if (prev && activeFlow(bizId, prev)) return prev;
  const on = q.all<Row>("SELECT product_key FROM sales_flow WHERE biz_id = ? AND status = 'active'", bizId);
  return on.length === 1 ? on[0].product_key : null;
}
const stripVi = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "d").toLowerCase();
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Có cụm từ (đứng riêng). Tin CÓ dấu → so có dấu ("đắt" ≠ "đặt"); tin gõ KHÔNG dấu → so không dấu. */
export function hasViPhrase(text: string, words: string[]): boolean {
  const lower = text.normalize("NFC").toLowerCase();
  const unaccentedText = stripVi(text);
  const unaccented = unaccentedText === lower;
  return words.some((w) => {
    const [hay, needle] = unaccented ? [unaccentedText, stripVi(w)] : [lower, w.normalize("NFC").toLowerCase()];
    return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escRe(needle)}(?![\\p{L}\\p{M}\\p{N}])`, "u").test(hay);
  });
}
const OBJECTION_WORDS = ["đắt", "mắc", "cao quá", "giá cao", "suy nghĩ", "để xem", "hỏi chồng", "hỏi vợ", "hỏi người nhà", "chưa cần", "không biết có", "có hiệu quả", "có tốt không", "lừa", "sợ", "bên khác rẻ", "chỗ khác rẻ", "tham khảo thêm"];
const BUY_WORDS = ["mua", "đặt", "lấy", "chốt", "ship", "đăng ký", "order", "lên đơn"];
const PRICE_ASK_WORDS = ["giá", "bao nhiêu", "nhiêu tiền", "bao tiền", "phí", "học phí", "rổ giá", "mấy tiền"];

/**
 * Khách đang ở bước nào:
 * - Khi `flowType` không truyền (kịch bản cơ bản): giữ nguyên quy tắc tất định 7 bước.
 * - Khi `flowType === "qualify_handoff"` (Luồng 2): lượt đầu chào & hỏi nhu cầu → lượt sau xin SĐT → có SĐT là Chốt (bàn giao người thật).
 * - Khi `flowType === "full_ai"` (Luồng 1): tư vấn full luồng như người thật (không giới hạn số tin):
 *   + Tin đầu khách hỏi giá ("bao nhiêu ạ") và bật `holdPriceFirst`: chào + xin phép hỏi tình trạng trước (`chao` / `khai_thac`).
 *   + Khai thác sâu tình trạng & thời gian bị (`khai_thac` ở các lượt đầu).
 *   + Đồng cảm, giải thích lộ trình/cơ chế + cam kết Zalo riêng + báo giá combo (`tu_van`).
 *   + Băn khoăn → xử lý từ chối & xin SĐT (`xu_ly_tu_choi`).
 *   + Khách chưa mua sau khi đã báo giá → chăm sóc & xin SĐT/Zalo (`xin_sdt`).
 *   + Khách muốn mua hoặc đã cho SĐT / địa chỉ → chốt đơn (`chot`).
 */
export function flowStageFor(p: {
  botTurns: number;
  intent: ChatDecision["intent"];
  text: string;
  phoneShared: boolean;
  objective: SalesFlow["objective"];
  flowType?: FlowType;
  holdPriceFirst?: boolean;
  quotedPriceAlready?: boolean;
}): FlowStageKey {
  if (p.phoneShared) return "chot";
  const objection = hasViPhrase(p.text, OBJECTION_WORDS);
  const wantsBuy = p.intent === "register" || hasViPhrase(p.text, BUY_WORDS);
  if (wantsBuy && !objection) return "chot";
  if (objection) return "xu_ly_tu_choi";

  // Luồng 2: Hỏi thông tin nhu cầu & xin SĐT rồi đưa lại cho người thật
  if (p.flowType === "qualify_handoff") {
    if (p.botTurns === 0) return p.intent === "smalltalk" ? "chao" : "khai_thac";
    return "xin_sdt";
  }

  // Luồng 1: Hoàn toàn AI — Tư vấn & chốt full luồng như người thật (không giới hạn 5–7 tin)
  if (p.flowType === "full_ai") {
    const asksPrice = p.intent === "ask_price" || hasViPhrase(p.text, PRICE_ASK_WORDS);
    // Tin đầu tiên khách hỏi "bao nhiêu ạ" → giữ giá, chào + giới thiệu tên + hỏi tình trạng trước (như ảnh 1)
    if (p.botTurns === 0) {
      if (asksPrice && p.holdPriceFirst !== false) return "khai_thac";
      return p.intent === "smalltalk" ? "chao" : "khai_thac";
    }
    // Khách chủ động hỏi giá ở lượt sau (sau khi đã được chào/hỏi tình trạng) → bước Tư vấn & Báo giá combo
    if (asksPrice) return p.quotedPriceAlready ? "xin_sdt" : "tu_van";
    if (/\b(dạy|khóa học|chương trình|setup|cài đặt)\b.*\b(ko|không|sao|thế nào|được ko|đc ko)\b/i.test(p.text)) return "tu_van";
    if (p.botTurns === 1) return "khai_thac"; // hỏi sâu thêm tình trạng (bị lâu chưa / đã dùng gì chưa)
    if (p.botTurns === 2 || p.botTurns === 3) return "tu_van"; // đồng cảm, hỏi kênh biết đến, giải thích cơ chế & Zalo riêng
    if (!p.quotedPriceAlready && p.botTurns === 4) return "tu_van"; // báo giá combo phù hợp
    return "xin_sdt"; // đã tư vấn & báo giá mà khách chưa chốt → chăm sóc tiếp & khéo léo xin SĐT/Zalo
  }

  // Kịch bản cơ bản (giữ nguyên tương thích ngược)
  if (p.intent === "ask_price") return p.botTurns >= 2 ? "xin_sdt" : "tu_van";
  if (p.botTurns === 0) return p.intent === "smalltalk" ? "chao" : "khai_thac";
  if (p.botTurns === 1) return "khai_thac";
  if (p.botTurns === 2) return "tu_van";
  return "xin_sdt";
}

/**
 * Lời dặn cho model trả lời: bước hiện tại + mẫu câu + băn khoăn thường gặp + hướng dẫn tư vấn tự nhiên, dí dỏm như người thật.
 */
export function flowPrompt(
  flow: SalesFlow,
  stage: FlowStageKey,
  productName: string,
  ctx?: {
    customerName?: string;
    history?: { sender?: string; from?: string; text: string }[];
    savedRealName?: string | null;
    botTurns?: number;
    phoneShared?: boolean;
    quotedPriceAlready?: boolean;
  },
): string {
  const s = flow.stages.find((x) => x.key === stage) ?? flow.stages[0];
  const i = FLOW_STAGES.indexOf(s.key);
  const next = flow.stages[i + 1];
  const qt = flow.quickTrain;
  const id = ctx?.customerName !== undefined
    ? extractCustomerIdentity(ctx.customerName, ctx.history ?? [], { defaultPronoun: qt?.customerPronoun, savedRealName: ctx.savedRealName })
    : null;
  const me = qt?.selfPronoun || "em";
  const cFull = id?.customerPronoun ?? qt?.customerPronoun ?? "chị";
  const cShort = (qt?.useAbbreviations ?? true) ? (id?.shortPronoun ?? (cFull === "anh" ? "a" : cFull === "chị" ? "c" : cFull)) : cFull;
  const callName = id?.givenName ? `${cShort} ${id.givenName}` : cShort;
  const staffName = qt?.staffName || "Linh";
  const cleanSample = (txt: string) => humanizeChatText(txt, { shortPronoun: cShort, givenName: id?.givenName, selfPronoun: me, staffName, useAbbreviations: qt?.useAbbreviations !== false });

  const humanRules: string[] = [];
  if (flow.flowType || qt) {
    humanRules.push(
      `NHÂN VẬT TƯ VẤN NGƯỜI THẬT: Bạn tên là ${staffName}, chuyên viên tư vấn bán hàng người thật cực kỳ duyên dáng, nhạy bén, thân thiện và có chút dí dỏm đời thường, phụ trách hỗ trợ riêng cho khách về ${productName}. Xưng "${me}", gọi khách là "${callName}" hoặc "${cShort}" / "mình" (TUYỆT ĐỐI KHÔNG gọi "anh/chị" xa cách, KHÔNG tự nhận là trợ lý AI hay bot).`,
      "TÁCH TỪNG Ý THÀNH NHIỀU TIN NHẮN NGẮN (trường JSON `messages`): Tuyệt đối KHÔNG dồn nhiều ý vào 1 đoạn văn dài. Hãy trả về mảng `messages` gồm 2 đến 4 tin nhắn ngắn (mỗi phần tử là 1 bong bóng chat riêng biệt, chỉ 1–2 câu ngắn gọn, đúng 1 ý): Tin 1 bắt nhịp tự nhiên / dí dỏm / đồng cảm với đúng câu khách vừa nói → Tin 2 (và Tin 3) giải thích giá trị thực tế gắn với bài toán của khách hoặc báo giá → Tin cuối là 1 câu hỏi mở đời thường hoặc xin sđt Zalo.",
      `VĂN PHONG TỰ NHIÊN, CÓ DUYÊN & HÀI HƯỚC NHẸ NHÀNG (TRÁNH TRANG TRỌNG NHƯ CHATBOT): Nói chuyện đời thường như 2 người đang nhắn Messenger ngoài đời. Dùng từ đệm tự nhiên ("á", "nha", "nhé", "luôn á", "rùi", "đó ạ", "chuẩn bài luôn", "trời ơi", "haha" hoặc ":))" vừa phải đúng lúc). Khi khách than chưa biết chạy quảng cáo, vắng khách, hoặc làm cực mà ko hiệu quả, hãy đồng cảm pha chút dí dỏm ngay ở Tin 1 (vd: "Trời ơi chưa biết chạy ads mà tự mò bấm nút là dễ 'đốt tiền' nuôi fb đau ví lắm luôn á ${callName} ơi :))", "Làm chủ mà ôm hết từ A-Z là tối về dễ tiền đình lắm luôn á ${cShort} ơi").`,
      `CẤM MỞ ĐẦU KIỂU SÁCH GIÁO KHOA & CẤM TỰ Ý ĐỌC GIÁ KHI KHÁCH CHƯA HỎI: Tuyệt đối KHÔNG mở đầu bằng câu định nghĩa trang trọng kiểu "Dạ ${callName}, ${productName} là chương trình offline giúp..." và KHÔNG tự nhiên đọc học phí/giá tiền khi khách đang hỏi về tính năng hoặc cách làm!`,
      "CẤM TUYỆT ĐỐI CÁC CÂU RÀO ĐÓN / HÀNH CHÍNH KIỂU CHATBOT: Cấm viết các cụm: 'thông tin hiện có chưa xác nhận', 'chưa có thông tin xác nhận', 'nên chưa dám hứa', 'em chưa dám hứa', 'em cần đối chiếu nội dung', 'em ghi nhận nhu cầu là', 'theo thông tin được cung cấp', 'anh/chị có muốn trao đổi thêm với tư vấn viên'.",
      `VÍ DỤ MẪU TRỰC QUAN (BẮT BUỘC HỌC THEO PHONG CÁCH DÍ DỎM NÀY): Khi khách hỏi "mình chưa biết chạy quảng cáo, khóa học dạy setup AI chạy quảng cáo tự động ko ạ" → Hãy tách mảng messages thành 3-4 tin nhắn ngắn tự nhiên như sau: Tin 1: "Trời ơi chưa biết chạy ads mà tự mò bấm nút là dễ 'đốt tiền' nuôi fb đau ví lắm luôn á ${callName} ơi :))" | Tin 2: "Ở chương trình bên ${me} có hướng dẫn mình cách setup AI hỗ trợ chạy quảng cáo & xây nguyên hệ thống marketing tự động, từ làm content/video kéo khách tới kịch bản chuyển đổi cực nhàn luôn nha." | Tin 3: "Kể cả người mới chưa rành kỹ thuật cũng đc cầm tay chỉ việc từng bước để tự cài dàn trợ lý AI chạy việc cho mình rùi đó ạ." | Tin 4: "Hiện tại bên ${callName} mỗi ngày fanpage có khách ib lai rai chưa ạ, hay đang vắng khách luôn ${cShort}?"`,
    );
    if (qt?.useAbbreviations !== false) {
      humanRules.push(
        `VIẾT TẮT TỰ NHIÊN NHƯ SALE THẬT: Dùng từ viết tắt tự nhiên ("${cShort}" thay cho ${cFull}, "sp" thay cho sản phẩm, "ko" thay cho không, "fb" thay cho Facebook, "đc" thay cho được, "sđt" thay cho số điện thoại, "ib" thay cho inbox, "ads" thay cho quảng cáo).`,
      );
    }
    if (id && qt?.askAndCallName !== false) {
      if (id.givenName) {
        humanRules.push(`GỌI TÊN KHÁCH HÀNG: Khách tên là "${id.givenName}". Hãy gọi "${callName}" tự nhiên ở 1 tin trong lượt này, các tin còn lại gọi "${cShort}" hoặc "mình".`);
      } else if (id.shouldAskName) {
        humanRules.push(`HỎI TÊN KHÁCH HÀNG: Tên nick của khách ("${ctx?.customerName}") chưa rõ tên thật. Hãy khéo léo hỏi tên khách (vd: "À cho ${me} hỏi mình tên gì để ${me} tiện xưng hô nha?") để các lượt sau gọi tên thân mật.`);
      }
    }
    if (flow.flowType === "full_ai") {
      humanRules.push(
        "LUỒNG 1 (HOÀN TOÀN AI — TƯ VẤN & CHỐT FULL LUỒNG NHƯ NGƯỜI THẬT): Tư vấn xuyên suốt KHÔNG giới hạn số lượt tin nhắn. BẮT BUỘC giữ wantsHandoff=false (trừ khi khách chủ động đòi gặp người thật hoặc khiếu nại gay gắt).",
        ctx?.botTurns === 0 && qt?.holdPriceFirst !== false
          ? `QUY TẮC LƯỢT ĐẦU KHI KHÁCH HỎI GIÁ: Chưa báo giá con số ngay ở lượt đầu tiên này. Hãy: (1) Chào khách & giới thiệu tên ${staffName} phụ trách tư vấn riêng, (2) Xin phép nắm bắt tình trạng/nhu cầu của khách trước rồi báo giá bộ sp/chương trình phù hợp nhất, (3) Hỏi câu hỏi khai thác tình trạng.`
          : "QUY TẮC TƯ VẤN & CHỐT: Hỏi thăm sâu tình trạng thực tế, bắt sóng tâm lý tự nhiên, giải thích rõ lộ trình cải thiện + cam kết đồng hành qua Zalo riêng, báo giá rõ ràng khi khách đã chia sẻ nhu cầu. Tư vấn đến khi CHỐT ĐƯỢC ĐƠN (xin SĐT + địa chỉ); nếu khách còn băn khoăn hoặc cần xem chi tiết sâu hơn thì khéo léo XIN SỐ ĐIỆN THOẠI / ZALO để kết bạn gửi tài liệu/feedback thực tế và chăm sóc tiếp.",
      );
    } else if (flow.flowType === "qualify_handoff") {
      humanRules.push(
        "LUỒNG 2 (HỎI THÔNG TIN & XIN SĐT RỒI CHUYỂN NGƯỜI THẬT): Chào khách thân thiện, hỏi ngắn gọn tình trạng/nhu cầu chính và xin số điện thoại (hoặc Zalo) của khách. Khi chưa có SĐT thì giữ wantsHandoff=false để xin được SĐT; ngay khi khách cho SĐT thì xác nhận và hệ thống sẽ bàn giao cho nhân viên thật.",
      );
    }
    if (qt?.discoveryQuestions) humanRules.push(`Câu hỏi khai thác tình trạng cần nắm: ${qt.discoveryQuestions}`);
    if (qt?.consultationCore) humanRules.push(`Kiến thức tư vấn & cam kết chăm sóc (đã duyệt): ${qt.consultationCore}`);
    if (qt?.comboAndPrice) humanRules.push(`Combo & Bảng giá tư vấn (đã duyệt): ${qt.comboAndPrice}`);
    if (qt?.closingAndPhoneTip) humanRules.push(`Cách xử lý băn khoăn & xin SĐT (đã duyệt): ${qt.closingAndPhoneTip}`);
  }

  return [
    `KỊCH BẢN CHỐT ĐƠN (Sếp đã duyệt) — sản phẩm ${productName}. Mục tiêu cuối: ${flow.objectiveNote}`,
    `BƯỚC HIỆN TẠI ${i + 1}/7 · ${STAGE_LABEL[s.key]}: ${s.goal}`,
    `Mẫu câu tham khảo (chỉ lấy ý, hãy diễn đạt thật tự nhiên & dí dỏm theo câu khách vừa nói, KHÔNG chép máy móc): ${s.sayLike.map((x) => `"${cleanSample(x)}"`).filter(Boolean).join(" | ")}`,
    `Sang bước tiếp khi: ${s.nextWhen}${next ? ` → bước ${i + 2} · ${STAGE_LABEL[next.key]}` : ""}.`,
    flow.objections.length ? `Băn khoăn thường gặp & cách trả lời: ${flow.objections.map((o) => `[${o.q}] ${cleanSample(o.a)}`).join(" · ")}` : "",
    ...humanRules,
    "Không tự bịa số tiền, ngày khai giảng hoặc cam kết doanh thu ngoài FACTS; mỗi lượt kết thúc bằng 1 câu hỏi gần gũi dẫn tới bước tiếp; chỉ xin SĐT 1 lần ở câu cuối của lượt, không ép.",
    "KHÔNG tự khẳng định công dụng sức khoẻ hay đối tượng dùng (mẹ bầu, trẻ nhỏ, người bệnh, người dị ứng…) nếu FACTS không ghi rõ — với câu hỏi y khoa nhạy cảm thì khuyên hỏi thêm ý kiến bác sĩ / chuyên gia, còn câu hỏi về sản phẩm/khoá học thì giải thích tự nhiên theo giá trị cốt lõi và tiếp tục bước hiện tại.",
  ].filter(Boolean).join("\n");
}

/** Dữ kiện từ kịch bản đang bật (cho bộ chặn sự thật không chặn nhầm câu Sếp đã duyệt, bao gồm cả QuickTrain). */
export function flowFacts(flow: SalesFlow, productKey: string): string[] {
  const qt = flow.quickTrain;
  const qtLines = qt ? [qt.discoveryQuestions, qt.consultationCore, qt.comboAndPrice, qt.closingAndPhoneTip].filter(Boolean) : [];
  return [...flow.stages.flatMap((s) => s.sayLike), ...flow.objections.map((o) => o.a), ...qtLines]
    .map((t) => humanizeChatText(t))
    .filter(Boolean)
    .map((t) => `[flow:${productKey}] ${t}`);
}

/**
 * Sinh các bong bóng chat (multi-bubble) chuẩn văn phong người thật, tự nhiên & dí dỏm cho Luồng 1 (`full_ai`) và Luồng 2 (`qualify_handoff`)
 * khi chạy ở chế độ sandbox / mẫu chuẩn hoặc làm fallback đảm bảo tách từng ý giống hệt người thật.
 */
export function buildHumanFlowBubbles(p: {
  flow: SalesFlow;
  product: Row;
  dna?: Row;
  stage: FlowStageKey;
  botTurns: number;
  intent: ChatDecision["intent"];
  customerName: string;
  latestText: string;
  history: { sender?: string; from?: string; text: string }[];
  phoneShared: boolean;
  quotedPriceAlready?: boolean;
  savedRealName?: string | null;
}): string[] {
  const { flow, product, dna, botTurns, latestText, history, phoneShared, quotedPriceAlready } = p;
  const qt = { ...defaultQuickTrain(product, dna), ...(flow.quickTrain ?? {}) };
  const id = extractCustomerIdentity(p.customerName, history, { defaultPronoun: qt.customerPronoun, savedRealName: p.savedRealName });
  const me = qt.selfPronoun || "em";
  const staff = qt.staffName || "Linh";
  const cFull = id.customerPronoun;
  const cShort = qt.useAbbreviations ? id.shortPronoun : id.customerPronoun;
  const CShort = cShort[0].toUpperCase() + cShort.slice(1);
  const callName = id.givenName ? `${cShort} ${id.givenName}` : cShort;
  const greetName = id.givenName ? `${cFull} ${id.givenName}` : "bạn";
  const spWord = qt.useAbbreviations ? "sp" : "sản phẩm";
  const koWord = qt.useAbbreviations ? "ko" : "không";
  const fbWord = qt.useAbbreviations ? "fb, tiktok" : "Facebook, TikTok";
  const prodName = String(product.name ?? "sản phẩm");
  const isPhysical = ships(product);
  const pr = price(product.price);
  const comboPriceText = qt.comboAndPrice || `${prodName}: ${pr ?? "liên hệ tư vấn"}${product.offer ? ` (${product.offer})` : ""}`;
  const firstQ = qt.discoveryQuestions.split(/[?\n]/).map((x) => x.trim()).find(Boolean)
    ? `${qt.discoveryQuestions.split(/[?\n]/).map((x) => x.trim()).find(Boolean)!.replace(/[.!]+$/, "")}?`
    : `Tình trạng hiện tại của ${id.givenName ? callName : "bạn"} đang gặp vấn đề gì ạ?`;
  const askNameSuffix = id.shouldAskName && qt.askAndCallName ? ` À cho ${me} hỏi mình tên gì để ${me} tiện xưng hô nha?` : "";

  const asksPrice = p.intent === "ask_price" || hasViPhrase(latestText, PRICE_ASK_WORDS);
  const objection = hasViPhrase(latestText, OBJECTION_WORDS);
  const wantsBuy = (p.intent === "register" || hasViPhrase(latestText, BUY_WORDS)) && !objection;
  const asksAdsOrMarketing = !isPhysical && /\b(quảng cáo|chạy ads|ads|setup|tự động|marketing|khách mới|vắng khách|kéo khách|content|video)\b/i.test(latestText);

  // ---------------- LUỒNG 2: Hỏi thông tin & Xin SĐT rồi bàn giao cho người thật ----------------
  if (flow.flowType === "qualify_handoff") {
    if (phoneShared) {
      return [
        `Dạ ${me} đã nhận được sđt của ${callName} rồi nha!`,
        `${me[0].toUpperCase() + me.slice(1)} chuyển toàn bộ thông tin tình trạng của ${cShort} cho chuyên viên chính bên ${me} liên hệ tư vấn và báo giá ưu đãi cho ${cShort} ngay bây giờ ạ!`,
      ];
    }
    if (botTurns === 0) {
      return [
        `Chào ${greetName}, mình tên là ${staff} sẽ phụ trách hỗ trợ tư vấn riêng cho ${id.givenName ? cShort : "bạn"} nha !!`,
        `Dạ ${cShort}, để bên ${me} nắm bắt đúng nhu cầu rồi báo giá chuẩn nhất cho ${cFull} nhé.${askNameSuffix}`,
        firstQ,
      ];
    }
    return [
      `Dạ ${me} nắm được tình trạng và nhu cầu của ${callName} rồi ạ.`,
      `Với tình trạng này của ${cShort} thì bên ${me} có lộ trình ${prodName} xử lý rất phù hợp luôn nha.`,
      `${CShort} cho ${me} xin sđt (hoặc Zalo) của mình nhé, để chuyên viên chính bên ${me} kết bạn gửi bảng giá ưu đãi và tư vấn kỹ 1-1 cho ${cShort} ngay ạ?`,
    ];
  }

  // ---------------- LUỒNG 1: Hoàn toàn AI — Tư vấn & chốt full luồng như người thật ----------------
  // 1) Khách đã gửi SĐT hoặc đang ở bước chốt
  if (phoneShared) {
    const hasAddress = /\b(số nhà|ngõ|hẻm|đường|phường|xã|quận|huyện|tỉnh|thành phố|tp|hà nội|hcm|sài gòn|đà nẵng|thôn|xóm|ấp|chung cư|tòa)\b/i.test(latestText) && latestText.trim().split(/\s+/).length >= 4;
    if (hasAddress) {
      return [
        `Dạ ok ${callName}, ${me} đã ghi nhận đầy đủ sđt và địa chỉ nhận hàng của ${cShort} rồi ạ!`,
        `Đơn ${prodName} của ${cShort} đã được lên hệ thống, bên ${me} sẽ gửi sớm và kết bạn Zalo theo dõi sát quá trình ${cShort} dùng ${spWord} nha!`,
      ];
    }
    if (isPhysical) {
      return [
        `Dạ ${me} đã nhận được sđt của ${callName} rồi nha!`,
        `${me[0].toUpperCase() + me.slice(1)} lên đơn ${prodName}${pr ? ` (${pr})` : ""} cho ${cShort} nhé.`,
        `${CShort} cho ${me} xin địa chỉ nhận hàng chi tiết để ${me} gửi sớm cho ${cShort} ạ?`,
      ];
    }
    return [
      `Dạ ${me} đã lưu sđt Zalo của ${callName} rồi nha!`,
      `Bên ${me} sẽ kết bạn Zalo gửi chi tiết lộ trình ${prodName} và hỗ trợ đăng ký ưu đãi cho ${cShort} ngay ạ!`,
    ];
  }

  // 2) Khách muốn đặt mua nhưng chưa cho SĐT
  if (wantsBuy) {
    return [
      `Dạ vâng ${callName} nha, ${me} giữ suất ưu đãi ${prodName} cho mình ngay ạ!`,
      isPhysical
        ? `${CShort} cho ${me} xin sđt nhận hàng và địa chỉ chi tiết để ${me} gửi đơn sớm cho ${cShort} nhé ạ?`
        : `${CShort} cho ${me} xin sđt (hoặc Zalo) để bên ${me} giữ suất ưu đãi và gửi hướng dẫn đăng ký ngay cho ${cShort} nhé ạ?`,
    ];
  }

  // 3) Khách băn khoăn / từ chối → đồng cảm dí dỏm, giải đáp và khéo léo xin SĐT/Zalo nếu chưa mua ngay
  if (objection) {
    const matchedObj = flow.objections.find((o) => hasViPhrase(latestText, o.q.split(/[/,;]+/).map((x) => x.trim()).filter(Boolean))) ?? flow.objections[0];
    return [
      `Dạ tâm lý ai trước khi đầu tư cũng cân nhắc kỹ như ${callName} hết á, hoàn toàn hợp lý luôn nha!`,
      matchedObj ? humanizeChatText(matchedObj.a, { shortPronoun: cShort, givenName: id.givenName, selfPronoun: me, staffName: staff, useAbbreviations: qt.useAbbreviations }) : `Tính ra chi phí đầu tư rất tiết kiệm mà bên ${me} còn đồng hành kèm sát qua Zalo riêng cho đến khi ${cShort} ra kết quả rõ rệt ạ.`,
      `Nếu ${callName} chưa chốt ngay hôm nay cũng ${koWord} sao nha, ${cShort} cứ cho ${me} xin sđt Zalo đi, ${me} gửi thêm mấy case thực tế với giữ mã ưu đãi sẵn cho ${cShort} tham khảo trước ạ?`,
    ];
  }

  // 3b) Với khoá học / chương trình: khách hỏi về chạy quảng cáo / marketing / tự động hóa / chưa rành kỹ thuật
  if (asksAdsOrMarketing && botTurns >= 1) {
    return [
      `Trời ơi chưa biết chạy ads mà tự mò bấm nút truyền thống là dễ "đốt tiền" nuôi fb đau ví lắm luôn á ${callName} ơi :))`,
      `Trong ${prodName} bên ${me} là hướng dẫn ${cShort} dùng AI dựng nguyên hệ thống marketing tự động từ làm content, video kéo khách tự nhiên tới tối ưu chuyển đổi thực chiến luôn nha.`,
      `Mấy anh chị chủ spa, chủ shop đi học bên ${me} toàn từ con số 0 về kỹ thuật mà 3 ngày là cài đc dàn trợ lý AI chạy việc mượt rùi ạ.`,
      `Hay ${callName} cho ${me} xin sđt Zalo nha, ${me} gửi chi tiết lộ trình 3 ngày với mấy case thực tế cùng ngành qua Zalo cho ${cShort} ngó thử xem hợp ý ${koWord} ạ?`,
    ];
  }

  // 4) Lượt đầu tiên (botTurns === 0): chào + giới thiệu tên + giữ giá hỏi tình trạng trước (như ảnh 1)
  if (botTurns === 0) {
    if (asksPrice && qt.holdPriceFirst !== false) {
      return [
        `Chào ${greetName}, mình tên là ${staff} sẽ phụ trách hỗ trợ tư vấn riêng cho ${id.givenName ? cShort : "bạn"} nha !!`,
        `Dạ ${cShort}, để ${me} nắm bắt tình trạng của ${cFull} trước.`,
        `Rồi ${me} báo giá cho ${cShort} bộ ${spWord} phù hợp nhất với mình nhé!${askNameSuffix}`,
        firstQ,
      ];
    }
    return [
      `Chào ${greetName}, mình tên là ${staff} sẽ phụ trách hỗ trợ tư vấn riêng cho ${id.givenName ? cShort : "bạn"} nha !!`,
      `Dạ ${me} đang hỗ trợ ${callName} đây ạ, mình cứ nhắn ${me} nha.${askNameSuffix}`,
      firstQ,
    ];
  }

  // 5) Khách hỏi giá ở các lượt sau (hoặc đã đến bước báo giá combo như ảnh 4)
  if (asksPrice && !quotedPriceAlready) {
    return [
      `Combo phù hợp nhất với tình trạng của ${callName} hiện tại gồm:`,
      comboPriceText,
      `${CShort} lấy bộ này để ${me} lên đơn gửi sớm cho mình dùng luôn nha, hoặc ${cShort} cho ${me} xin sđt Zalo để ${me} giữ ưu đãi và hỗ trợ ${cShort} kỹ hơn nhé ạ?`,
    ];
  }

  // 6) Lượt 2 (botTurns === 1): Khách vừa chia sẻ vấn đề/tình trạng → xác nhận & hỏi bị bao lâu rồi (như ảnh 2)
  if (botTurns === 1) {
    if (!isPhysical) {
      return [
        `Dạ ${me} hiểu bài toán của ${callName} rồi, làm theo cách truyền thống giờ vừa cực vừa tốn kém mà khách mới lại vắng hoe á ${cShort}.`,
        `Hiện tại bên ${cShort} đã thử áp dụng công cụ AI hay chạy kênh nào để kéo khách mới chưa ạ, hay mới chỉ đăng bài thủ công trên fb thôi ${cShort}?`,
      ];
    }
    return [
      `Dạ ${me} nắm được tình trạng của ${callName} rồi.`,
      `${CShort} gặp tình trạng này lâu chưa ạ, trước giờ mình đã từng dùng ${spWord} hay phương pháp gì chưa ${cShort}?`,
    ];
  }

  // 7) Lượt 3 (botTurns === 2): Khách trả lời thời gian bị → đồng cảm phương pháp cũ + khẳng định sp + hỏi biết qua kênh nào (như ảnh 3)
  if (botTurns === 2) {
    if (!isPhysical) {
      return [
        `Chuẩn luôn á ${callName} ơi, giờ tự làm thủ công vừa đuối sức vừa khó ra khách đều lắm ạ.`,
        `Trong ${prodName} bên ${me} sẽ cầm tay chỉ việc giúp ${cShort} dựng nguyên dàn trợ lý AI tự động hóa từ làm nội dung, kéo traffic tới chăm khách luôn nha.`,
        `${id.givenName ? `${CShort} ${id.givenName}` : "Bạn"} đã từng nghe qua lộ trình 3 ngày của ${prodName} chưa, hay mới thấy bên ${me} trên ${fbWord} thôi ạ?`,
      ];
    }
    return [
      `Dạ ok ${callName}, ${me} cũng nắm bắt được tình trạng của ${cShort} rồi.`,
      `Rất nhiều khách bên ${me} điều trị qua các phương pháp hay ${spWord} khác cũng chỉ đỡ được 1 chút chứ chưa cải thiện được nhiều lắm.`,
      `Xài ${spWord} ${prodName} bên mình dùng hợp cải thiện rất ok luôn ạ.`,
      `${id.givenName ? `${CShort} ${id.givenName}` : "Bạn"} đã biết hay từng nghe về ${spWord} bên mình chưa, hay là chỉ mới thấy trên ${fbWord} thôi?`,
    ];
  }

  // 8) Lượt 4 (botTurns === 3): Khách nói mới thấy trên FB/TikTok → giải thích thông tin sp, thời gian hiệu quả, Zalo riêng & hỏi còn thắc mắc ko (như ảnh 3 & 4)
  if (botTurns === 3 && !quotedPriceAlready) {
    return [
      `Vậy để ${me} nói rõ về thông tin ${spWord}, cách dùng, thời gian hiệu quả rồi báo giá cho ${cFull} luôn nhé.`,
      `Với tình trạng của ${callName} thì dùng cho ${me} liệu trình này: ${qt.consultationCore.split(".")[0] || `${prodName} giúp cải thiện rõ rệt từng bước`}.`,
      `Trong quá trình ${cShort} xài ${spWord}, sự cải thiện sẽ rõ ràng hơn ạ. Bên ${me} sẽ theo dõi và bám sát quá trình ${cShort} qua Zalo riêng để ${cShort} đạt được kết quả cao nhất và đỡ tốn chi phí nhất ạ.`,
      `${CShort} còn thắc mắc gì nữa ${koWord} ạ, để ${me} giải đáp rồi báo giá cho ${cShort} ạ?`,
    ];
  }

  // 9) Lượt 5 (botTurns === 4) mà chưa báo giá → Báo giá combo cụ thể
  if (!quotedPriceAlready) {
    return [
      `Combo phù hợp nhất với tình trạng của ${callName} hiện tại gồm:`,
      comboPriceText,
      `${CShort} lấy bộ này để ${me} lên đơn gửi sớm cho mình nha, hoặc ${cShort} cho ${me} xin sđt Zalo để ${me} tư vấn kỹ hơn cho mình nhé ạ?`,
    ];
  }

  // 10) Các lượt tiếp theo khi đã báo giá mà khách chưa chốt / chưa để lại SĐT → chăm sóc tận tình & xin SĐT
  return [
    `Dạ ${callName} ơi, với bài toán của ${cShort} thì mình triển khai sớm ngày nào là nhẹ gánh và đỡ tốn kém ngày đó luôn á.`,
    `Hay ${cShort} cho ${me} xin sđt Zalo của mình nha, ${me} kết bạn gửi thêm chi tiết lộ trình với giữ suất ưu đãi ${prodName} cho ${cShort} trước, khi nào mình tiện đăng ký cũng đc ạ?`,
  ];
}

/** Ghi bước hiện tại (+ các bước đã đi qua, chế độ, luồng) lên hội thoại — trang Chat hiện "Bước: …", vòng học đếm phễu theo bước. */
export function recordFlowStage(conv: Row, productKey: string, stage: FlowStageKey, mode: SalesFlow["mode"] = "auto", flowType?: FlowType) {
  const cur = (byId<Row>("conversation", conv.id)?.ext ?? conv.ext ?? {}) as Row;
  const reached = [...new Set([...((cur.flow?.productKey === productKey ? cur.flow?.reached : []) ?? []), stage])] as FlowStageKey[];
  const ext = { ...cur, flow: { productKey, stage, label: STAGE_LABEL[stage], mode, ...(flowType ? { flowType } : {}), reached, at: new Date().toISOString() } };
  update("conversation", conv.id, { ext });
  conv.ext = ext;
}

/** Bảng hỗ trợ nhân viên trên trang Chat: chế độ, luồng, bước hiện tại, mẫu câu bước này + băn khoăn thường gặp (bấm để chèn). */
export function flowHelpFor(bizId: string, conv: Row) {
  const f = conv.ext?.flow as Row | undefined;
  const af = activeFlow(bizId, f?.productKey);
  if (!f || !af) return null;
  const stage = (f.stage ?? "chao") as FlowStageKey;
  const s = af.flow.stages.find((x) => x.key === stage) ?? af.flow.stages[0];
  return {
    productKey: af.productKey, mode: af.flow.mode ?? "auto", flowType: af.flow.flowType ?? null,
    stage, label: STAGE_LABEL[stage], step: FLOW_STAGES.indexOf(stage) + 1,
    goal: s.goal, samples: s.sayLike, nextWhen: s.nextWhen, objections: af.flow.objections.slice(0, 6), reached: (f.reached ?? []) as FlowStageKey[],
  };
}

// ---------------- Chat thử (xem trước, KHÔNG gửi cho ai) ----------------
const PHONE_RE = /(0|\+84)\d{9,10}/;
/** Ý định thô cho chat thử (lượt thật dùng Jev). */
function roughIntent(text: string): ChatDecision["intent"] {
  if (hasViPhrase(text, BUY_WORDS)) return "register";
  if (hasViPhrase(text, PRICE_ASK_WORDS)) return "ask_price";
  if (hasViPhrase(text, ["chào", "hello", "hi", "alo", "cảm ơn"])) return "smalltalk";
  return "other";
}

/** Sếp đóng vai khách: trả về bước hiện tại + các bong bóng chat bot sẽ trả lời theo kịch bản (bản nháp hoặc đang bật). */
export async function previewFlowReply(
  bizId: string,
  productKey: string,
  input: { flow?: unknown; customerName?: string; messages: { from: "customer" | "bot"; text: string }[] },
) {
  const p = mustProduct(bizId, productKey);
  const dna = activeDna(bizId)?.data as Row | undefined;
  const flow = input.flow ? SalesFlow.parse(input.flow) : getSalesFlow(bizId, productKey).flow;
  const msgs = input.messages.slice(-24);
  const last = [...msgs].reverse().find((m) => m.from === "customer");
  if (!last) throw new AppError("INVALID", "Nhập tin nhắn của khách");

  // Đếm số lượt bot đã trả lời (nếu nhiều bong bóng liên tiếp của bot thì tính là 1 lượt)
  let botTurns = 0;
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].from === "bot" && (i === 0 || msgs[i - 1].from !== "bot")) botTurns++;
  }
  const phoneShared = msgs.some((m) => m.from === "customer" && PHONE_RE.test(m.text.replace(/[\s.]/g, "")));
  const quotedPriceAlready = msgs.some((m) => m.from === "bot" && /\d+\s*(k|đ|vnđ|triệu|tr)\b/i.test(m.text));
  const intent = roughIntent(last.text);
  const customerName = input.customerName?.trim() || "Nguyễn Mỹ";

  const stage = flowStageFor({
    botTurns, intent, text: last.text, phoneShared, objective: flow.objective,
    flowType: flow.flowType, holdPriceFirst: flow.quickTrain?.holdPriceFirst, quotedPriceAlready,
  });

  const isCourse = !ships(p);
  const facts = [
    `[dna:products.${p.key}] ${p.name}: ${p.summary ?? ""}; ${p.format ?? ""}; giá ${price(p.price) ?? "liên hệ tư vấn"}${p.offer ? `; ưu đãi ${p.offer}` : ""}${p.link ? `; link ${p.link}` : ""}`,
    ...(isCourse ? [`[dna:products.${p.key}.details] Nội dung thực chiến: Khóa học có hướng dẫn học viên cách setup AI chạy quảng cáo (ads) tự động & xây dựng hệ thống marketing đa kênh tự động, tự tạo content/video quảng cáo hút khách, cài đặt dàn trợ lý AI chăm sóc & chốt đơn tự động. Cầm tay chỉ việc từng bước từ cơ bản cho cả người mới chưa biết chạy quảng cáo hoặc không rành kỹ thuật.`] : []),
    ...flowFacts(flow, p.key),
  ];
  const useHuman = Boolean(flow.flowType || flow.quickTrain);
  const fallbackBubbles = () => useHuman
    ? buildHumanFlowBubbles({ flow, product: p, dna, stage, botTurns, intent, customerName, latestText: last.text, history: msgs, phoneShared, quotedPriceAlready })
    : [(flow.stages.find((s) => s.key === stage) ?? flow.stages[0]).sayLike[0]];

  const custId = extractCustomerIdentity(customerName, msgs, { defaultPronoun: flow.quickTrain?.customerPronoun });
  const Reply = z.object({
    reply: z.string(),
    messages: useHuman
      ? z.array(z.string().min(1).max(600)).min(2).max(5).describe(
          "Bắt buộc tách thành 3-4 tin nhắn ngắn kiểu chat Messenger đời thường: Tin 1 bắt nhịp dí dỏm, hài hước nhẹ nhàng và đồng cảm đúng câu khách vừa nói (dùng từ đệm tự nhiên 'á', 'nha', 'trời ơi', ':))'), Tin 2-3 giải thích giải pháp ngắn gọn đời thường không trang trọng, Tin cuối là 1 câu hỏi mở thân thiện",
        )
      : z.array(z.string().min(1).max(600)).min(1).max(6).optional(),
  });
  const res = await generate({
    bizId, agentKey: "chat", tier: "small", purpose: "chat.sales_reply", quality: false, schema: Reply,
    system: [
      `Bạn là chuyên viên tư vấn bán hàng người thật cực kỳ tự nhiên, thân thiện và có duyên của ${dna?.company?.brand ?? dna?.company?.name ?? "doanh nghiệp"}.`,
      useHuman
        ? "Trả lời tự nhiên, đời thường, có thể pha chút dí dỏm nhẹ nhàng như người thật chat trên Messenger/Zalo (tránh trang trọng máy móc như chatbot): tách từng ý thành mảng `messages` (2–4 tin nhắn ngắn riêng biệt, không dồn vào 1 đoạn). Không cam kết kết quả."
        : "Xưng 'em', gọi khách 'anh/chị'. Trả lời ngắn (2–4 câu), ấm áp, đi thẳng vào vấn đề. Chỉ dùng FACTS. Không cam kết kết quả.",
      flowPrompt(flow, stage, String(p.name), { customerName, history: msgs, botTurns, phoneShared, quotedPriceAlready }),
    ].join("\n"),
    user: `FACTS:\n${facts.join("\n")}\n\nKHÁCH HÀNG: ${customerName}\nHỘI THOẠI:\n${msgs.map((m) => `${m.from === "customer" ? "Khách" : "Em"}: ${m.text}`).join("\n")}\n\nViết câu trả lời cho tin cuối của khách.`,
    sandbox: () => {
      const b = fallbackBubbles();
      return { reply: b.join("\n"), ...(b.length > 1 ? { messages: b } : {}) };
    },
  });

  const splitOn = flow.quickTrain?.splitMessages !== false && (useHuman || (res.output.messages?.length ?? 0) > 1);
  const rawReplies = splitOn
    ? splitChatBubbles(res.output.reply.replace(/—/g, ","), res.output.messages?.map((x) => x.replace(/—/g, ",")))
    : [res.output.reply.replace(/—/g, ",")];
  const replies = useHuman
    ? rawReplies.map((r) => humanizeChatText(r, {
        shortPronoun: custId.shortPronoun,
        givenName: custId.givenName,
        selfPronoun: flow.quickTrain?.selfPronoun || "em",
        staffName: flow.quickTrain?.staffName || "Linh",
        useAbbreviations: flow.quickTrain?.useAbbreviations !== false,
      })).filter(Boolean)
    : rawReplies;
  const handoffAfterReply = flow.flowType === "qualify_handoff" && phoneShared;
  return {
    stage, label: STAGE_LABEL[stage], step: FLOW_STAGES.indexOf(stage) + 1,
    reply: replies.join("\n"), replies, handoff: handoffAfterReply, model: res.model, sent: false,
  };
}
