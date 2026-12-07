import { z } from "zod";
import { bizSettings } from "@dotaka/db";
import { generate } from "@dotaka/llm-gateway";

/**
 * VÒNG SỬA PROMPT VIRAL: sau khi AI viết xong prompt video (concept + shot/image/motion từng cảnh + caption), hệ thống chạy N vòng
 * (mặc định 10) "chấm → chỉ điểm yếu → viết lại". Vòng sau KHẮT KHE hơn vòng trước: ngưỡng đạt tăng dần, tiêu chí soi sâu dần, và
 * phải xử lý TẤT CẢ điểm yếu các vòng trước đã nêu. Mục tiêu: hook dừng lướt, tăng comment / like / share / mục tiêu của video.
 *
 * KHÔNG ĐƯỢC ĐỔI (hệ thống tự khoá, AI có trả về cũng bỏ qua): lời thoại đã duyệt, số cảnh, trang phục, bối cảnh, giọng, mô tả nhân vật,
 * dàn nhân vật / sản phẩm thật, và cỡ cảnh khi video theo chuẩn kênh — để giữ nhất quán giữa các cảnh.
 */

export const DEFAULT_REFINE_ROUNDS = 10;
export const MAX_REFINE_ROUNDS = 20;

/** Số vòng: biz.settings.flow.refineRounds > env TAKI_VIRAL_REFINE_ROUNDS > 10. 0 = tắt. */
export function refineRounds(bizId: string): number {
  const fromBiz = (bizSettings(bizId) as { flow?: { refineRounds?: unknown } }).flow?.refineRounds;
  const raw = fromBiz ?? process.env.TAKI_VIRAL_REFINE_ROUNDS;
  const n = raw === undefined || raw === null || raw === "" ? DEFAULT_REFINE_ROUNDS : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(MAX_REFINE_ROUNDS, Math.floor(n))) : DEFAULT_REFINE_ROUNDS;
}

/** Phần prompt được phép sửa (các trường còn lại của kế hoạch do hệ thống khoá). */
export type RefinablePlan = {
  concept: { name: string; why: string; setting: string; style: string; wardrobe: string; lighting: string; voice: string };
  character: string;
  cast?: { id: string; name: string; kind: "person" | "product"; lock: string }[];
  scenes: { n: number; shot: string; image: string; motion: string; cast?: string[] }[];
  caption: string;
};

const Critique = z.object({
  hook: z.number().min(0).max(10),
  emotion: z.number().min(0).max(10),
  comment: z.number().min(0).max(10),
  like: z.number().min(0).max(10),
  share: z.number().min(0).max(10),
  goal: z.number().min(0).max(10),
  weaknesses: z.array(z.string().max(400)).max(20),
});
export const RefineOut = z.object({
  /** Chấm bản HIỆN TẠI (trước khi sửa) — 0–10 từng tiêu chí. */
  critique: Critique,
  /** Bản viết lại sau khi xử lý hết điểm yếu. */
  plan: z.object({
    concept: z.object({ name: z.string().min(2).max(120), why: z.string().max(600), style: z.string().max(400), lighting: z.string().max(300) }),
    scenes: z.array(z.object({ n: z.number().int(), shot: z.string().max(300), image: z.string().min(10).max(1200), motion: z.string().min(10).max(1000) })).min(1).max(24),
    caption: z.string().max(600),
  }),
  /** Đã sửa những gì (tiếng Việt, ngắn). */
  changes: z.array(z.string().max(300)).max(20),
});
type RefineOut = z.infer<typeof RefineOut>;

export type RefineRound = { round: number; score: number; passBar: number; weaknesses: string[]; changes: string[]; skipped?: string };

/** Ngưỡng đạt (thang 10) của vòng k/N: tăng đều từ 6,0 lên 9,5 — vòng sau luôn khó hơn vòng trước. */
export function passBar(round: number, total: number): number {
  if (total <= 1) return 9.5;
  return Math.round((6 + (3.5 * (round - 1)) / (total - 1)) * 10) / 10;
}

/** Trọng tâm soi của từng chặng — chặng sau giữ mọi yêu cầu chặng trước và thêm yêu cầu sâu hơn. */
const LADDER: string[] = [
  "HOOK 0–2 GIÂY: khung đầu cảnh 1 phải là một hình ảnh/hành động gây sốc nhẹ, tò mò hoặc lệch kỳ vọng khiến người đang lướt DỪNG NGAY (biểu cảm mạnh, cử chỉ bất ngờ, đạo cụ lạ, máy quay áp sát). Không mở đầu bằng cảnh tĩnh, chào hỏi, giới thiệu.",
  "CẢM XÚC TỪNG CẢNH: mỗi cảnh có một cảm xúc rõ (bức xúc, nghẹn, ngỡ ngàng, hả hê, đồng cảm…) thể hiện bằng vi biểu cảm + cử chỉ tay + nhịp máy cụ thể, khớp đúng nghĩa câu thoại của cảnh đó. Bỏ mọi mô tả chung chung (\"natural\", \"talks to camera\").",
  "GIỮ CHÂN: mỗi cảnh có ít nhất một 'pattern interrupt' bằng hình (máy đẩy vào/giật nhẹ, nhân vật nghiêng người sát camera, dừng lại nhìn thẳng, đổi tư thế) để không ai lướt qua giữa chừng. Cảnh giữa không được đều đều.",
  "TĂNG COMMENT: caption kết bằng MỘT câu hỏi chọn phe / kể chuyện riêng thật dễ trả lời (vd \"Bạn đứng về phía ai?\", \"Nhà bạn có ai như vậy không?\"); cảnh cuối có cử chỉ mời người xem nói (nhướng mày, chìa tay về camera, im lặng chờ).",
  "TĂNG SHARE & LIKE: chốt một khoảnh khắc 'đúng quá' để người xem muốn gửi cho người khác (tag vợ/chồng/bạn/sếp); caption có lời gợi chia sẻ tự nhiên, không xin like/share lộ liễu kiểu spam. Cảnh chốt phải có biểu cảm đắt nhất video.",
  "TÒ MÒ & VÒNG LẶP: tạo khoảng trống tò mò bằng hình ở cảnh 1 chỉ được giải ở cảnh cuối; khung cuối nối được về khung đầu để video tự lặp lại mượt (tăng thời gian xem).",
  "VIẾT LẠI CẢNH YẾU NHẤT TỪ ĐẦU: tìm cảnh có điểm thấp nhất và viết lại hoàn toàn image + motion (không chỉ sửa chữ); mọi cảnh còn lại phải nâng lên ngang mức cảnh tốt nhất.",
  "MỤC TIÊU VIDEO: từng cảnh phải đẩy về đúng mục tiêu (bán hàng → khao khát + tin tưởng sản phẩm; nhận diện → nhớ nhân vật/thông điệp; tương tác → tranh luận). Chi tiết nào không phục vụ mục tiêu thì cắt.",
  "SOI KIỂU TRƯỞNG PHÒNG VIRAL KHÓ TÍNH: chấm thật khắt khe, mọi tiêu chí < 9 là chưa đạt. Thay mọi chi tiết 'được' bằng chi tiết 'đắt' nhất có thể; câu lệnh Veo phải cụ thể đến từng chuyển động máy, ánh mắt, tay, nhịp dừng.",
  "BẢN CUỐI XUẤT XƯỞNG: đọc lại toàn bộ như người xem lần đầu trên Reels — từng giây có lý do để xem tiếp, không còn điểm yếu nào trong mọi vòng trước, không vi phạm luật khoá / chính sách Flow. Chỉ giữ thứ tốt nhất.",
];

export function ladderFor(round: number, total: number): string[] {
  // Rải 10 chặng theo số vòng; vòng k nhận mọi chặng ≤ chặng của nó (tích luỹ — vòng sau luôn nhiều yêu cầu hơn).
  const stage = total <= 1 ? LADDER.length : Math.min(LADDER.length, Math.max(1, Math.round((round * LADDER.length) / total)));
  return LADDER.slice(0, stage);
}

const avg = (c: z.infer<typeof Critique>) => Math.round(((c.hook * 2 + c.emotion + c.comment + c.like + c.share + c.goal) / 7) * 10) / 10;

/** Nhận bản AI viết lại nhưng giữ nguyên mọi trường bị khoá; cảnh trả về sai số / thiếu thì giữ bản cũ của cảnh đó. */
export function mergeRefined<T extends RefinablePlan>(cur: T, r: RefineOut["plan"], o: { lockShot?: boolean } = {}): T {
  const byN = new Map(r.scenes.map((s) => [s.n, s]));
  return {
    ...cur,
    concept: { ...cur.concept, name: r.concept.name, why: r.concept.why, style: r.concept.style, lighting: r.concept.lighting },
    scenes: cur.scenes.map((s) => {
      const x = byN.get(s.n);
      if (!x) return s;
      return { ...s, image: x.image, motion: x.motion, shot: o.lockShot ? s.shot : x.shot || s.shot };
    }),
    caption: r.caption.trim() || cur.caption,
  };
}

export async function refineViralPlan<T extends RefinablePlan>(o: {
  bizId: string; title: string; plan: T;
  /** Lời thoại nguyên văn từng cảnh (đã duyệt, không được sửa). */
  scenes: { n: number; seconds: number; voice: string }[];
  /** Luật nền của bản kế hoạch gốc (chính sách Flow, chuẩn kênh…) — rút gọn để 10 vòng không tốn token. */
  rules: string;
  goal?: string;
  lockShot?: boolean;
  rounds?: number;
  onRound?: (r: RefineRound) => void;
}): Promise<{ plan: T; rounds: RefineRound[] }> {
  const total = o.rounds ?? refineRounds(o.bizId);
  let cur = o.plan;
  const history: RefineRound[] = [];
  for (let k = 1; k <= total; k++) {
    const bar = passBar(k, total);
    const prior = history.flatMap((h) => h.weaknesses.map((w) => `- (vòng ${h.round}) ${w}`)).slice(-40);
    const system = [
      "Bạn là trưởng phòng sản xuất video viral TikTok/Reels Việt Nam (đã làm nhiều video triệu view), đang duyệt và VIẾT LẠI prompt Google Flow (ảnh Nano Banana + video Veo) cho một video dọc 9:16.",
      `ĐÂY LÀ VÒNG ${k}/${total}. Vòng sau phải TRIỆT ĐỂ hơn vòng trước: ngưỡng đạt vòng này = ${bar}/10 cho MỖI tiêu chí (vòng trước thấp hơn). Chấm thật, không nể bản cũ; tiêu chí nào dưới ngưỡng thì phải sửa tận gốc.`,
      "Tiêu chí chấm (0–10, chấm bản HIỆN TẠI trước khi sửa): hook (dừng lướt trong 2 giây đầu), emotion (cảm xúc rõ, đắt), comment (khiến người xem muốn bình luận), like, share (muốn gửi cho người khác), goal (đẩy đúng mục tiêu video).",
      "",
      "YÊU CẦU TÍCH LUỸ ĐẾN VÒNG NÀY (làm đủ tất cả):",
      ...ladderFor(k, total).map((x, i) => `${i + 1}. ${x}`),
      "",
      "LUẬT KHOÁ — vi phạm là hỏng video:",
      "- KHÔNG đổi lời thoại, KHÔNG thêm lời, KHÔNG viết lời thoại vào image/motion (hệ thống tự chèn nguyên văn). Hook phải bằng HÌNH, biểu cảm, chuyển động máy.",
      "- KHÔNG đổi trang phục, bối cảnh, giọng, khuôn mặt, dàn nhân vật/sản phẩm (hệ thống khoá, có ghi cũng bị bỏ). image/motion không nhắc trang phục khác, không thay/cởi/khoác áo.",
      "- Giữ đúng số cảnh và số n. Mỗi cảnh là 1 clip liền một cú máy, không cắt cảnh trong clip. Giữ id nhân vật/sản phẩm (LEAD, PRODUCT_…) như bản hiện tại khi họ có mặt.",
      o.lockShot ? "- Cỡ cảnh (shot) bị khoá theo chuẩn kênh: không đổi shot." : "- Được đổi shot/góc máy để tạo nhịp.",
      "- Không chữ trên hình, không logo người khác, không trẻ em, không y tế, không người nổi tiếng. image/motion viết TIẾNG ANH; caption tiếng Việt ≤ 300 ký tự, 3–5 hashtag, không thêm số liệu/cam kết mới.",
      "",
      "LUẬT NỀN CỦA VIDEO:",
      o.rules,
      "",
      "Trả về: critique (điểm + weaknesses = danh sách điểm yếu CỤ THỂ, tiếng Việt), plan (bản viết lại đầy đủ mọi cảnh), changes (đã sửa gì).",
    ].join("\n");
    const user = [
      `Tên video: ${o.title}`,
      o.goal ? `Mục tiêu video: ${o.goal}` : "Mục tiêu video: tăng tương tác (comment, like, share) và đúng thông điệp kịch bản.",
      "",
      "LỜI THOẠI ĐÃ DUYỆT (không sửa):",
      ...o.scenes.map((s) => `${s.n}. (${s.seconds}s) ${s.voice}`),
      "",
      prior.length ? `ĐIỂM YẾU CÁC VÒNG TRƯỚC ĐÃ NÊU — bản viết lại phải xử lý XONG HẾT, không để tái phát:\n${prior.join("\n")}` : "",
      "",
      "BẢN PROMPT HIỆN TẠI:",
      JSON.stringify({
        concept: { name: cur.concept.name, why: cur.concept.why, style: cur.concept.style, lighting: cur.concept.lighting, wardrobe_LOCKED: cur.concept.wardrobe, setting_LOCKED: cur.concept.setting },
        cast_LOCKED: (cur.cast ?? []).map((c) => ({ id: c.id, kind: c.kind })),
        scenes: cur.scenes.map((s) => ({ n: s.n, shot: s.shot, image: s.image, motion: s.motion, ...(s.cast?.length ? { cast_LOCKED: s.cast } : {}) })),
        caption: cur.caption,
      }, null, 1),
    ].filter(Boolean).join("\n");
    try {
      const r = await generate({
        bizId: o.bizId, agentKey: "creative", tier: "medium", purpose: "flow.plan.refine", quality: true, system, user, schema: RefineOut,
        sandbox: (): RefineOut => ({
          critique: { hook: 7, emotion: 7, comment: 7, like: 7, share: 7, goal: 7, weaknesses: [] },
          plan: { concept: { name: cur.concept.name, why: cur.concept.why, style: cur.concept.style, lighting: cur.concept.lighting }, scenes: cur.scenes.map((s) => ({ n: s.n, shot: s.shot, image: s.image, motion: s.motion })), caption: cur.caption },
          changes: [],
        }),
      });
      const parsed = RefineOut.safeParse(r.output);
      if (!parsed.success) throw new Error("AI trả về sai định dạng");
      cur = mergeRefined(cur, parsed.data.plan, { lockShot: o.lockShot });
      const row: RefineRound = { round: k, score: avg(parsed.data.critique), passBar: bar, weaknesses: parsed.data.critique.weaknesses, changes: parsed.data.changes };
      history.push(row);
      o.onRound?.(row);
    } catch (e) {
      // Một vòng lỗi không làm hỏng video: giữ bản tốt nhất hiện có, chạy tiếp vòng sau.
      const row: RefineRound = { round: k, score: 0, passBar: bar, weaknesses: [], changes: [], skipped: String((e as Error)?.message ?? e).slice(0, 200) };
      history.push(row);
      o.onRound?.(row);
    }
  }
  return { plan: cur, rounds: history };
}
