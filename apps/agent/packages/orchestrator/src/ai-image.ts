import { renameSync, rmSync } from "node:fs";
import type { Dna } from "@dotaka/agents";
import type { Row } from "@dotaka/db";
import { generate, generateImageFile, optActive, optComputes, optLog } from "@dotaka/llm-gateway";
import { AppError, logger } from "@dotaka/shared";
import { brandLogoDataUri } from "./brand-logo.ts";
import { flowImageFile } from "./flow-image.ts";
import { imageEngineReady, imageSettings, isQuotaError, markImageQuota, postImageEngine, type ImageEngine } from "./image-engine.ts";
import { NTK_ART_RULES, NTK_PASS_SCORE, artDirect, fileDataUri, injectLogo, ntkArtPrompt, ntkBriefLines, ntkDesignStyle, ntkOverlayHtml, ntkQa, type NtkBrief, type NtkQa } from "./ntk-image.ts";
import { COMMON_RULES, DesignOut, POST_IMAGE, brandLines, chatgptImagePrompt, claudeDesignPrompt, measureLayout, publicTitle, renderDesign, reviewDesign, safeDesignHtml, type Frame } from "./post-image.ts";

/** Tạo ảnh bằng công cụ đã chọn (image-engine.ts) — dùng chung cho ảnh bài mạng xã hội và ảnh trong bài SEO. Tách khỏi image-engine để không nạp vòng với post-image. */
const clip = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
/** Chấm QA bằng mắt sau khi ghép (ntk-image.ts). Tắt bằng NTK_IMAGE_QA=0 (kiểm thử / máy yếu). */
const qaEnabled = () => process.env.NTK_IMAGE_QA !== "0";

type ImageInput = { bizId: string; ci: Row; dna: Dna | undefined; note?: string; frame?: Frame; extra?: string[]; png: string; taskRunId?: string; brief?: NtkBrief };
export type MadeImage = { engine: ImageEngine; model?: string; alt?: string; headline?: string; textInImage: boolean; qa?: Row; fallbackFrom?: ImageEngine; fallbackError?: string };

/**
 * Tạo 1 ảnh vào `png` bằng công cụ đã chọn. Công cụ vẽ (ChatGPT / Gemini) lỗi mà bật dự phòng → AI viết bài thiết kế ảnh thay;
 * kết quả ghi công cụ thật đã dùng + lý do chuyển (để mục duyệt nói rõ).
 *
 * Phong cách "ntk" (Cài đặt → mặc định, skill ntk-blog-image): ảnh nào cũng đi qua `brief` (tiêu đề / hero / icon… đã chốt đúng luật skill).
 * Ảnh trong bài SEO nhận brief lên sẵn cho CẢ bài (seo-images.ts); ảnh bài mạng xã hội tự lên hướng ở đây. Phong cách "plain" giữ cách cũ.
 */
export async function makeAiImage(o: ImageInput): Promise<MadeImage> {
  const frame = o.frame ?? POST_IMAGE;
  const pick = postImageEngine(o.bizId);
  if (!pick.engine) throw new AppError("IMAGE_AI_OFF", pick.reason ?? "Chưa có công cụ tạo ảnh", 400);
  const fallback = pick.engine !== pick.chosen ? { fallbackFrom: pick.chosen, fallbackError: pick.reason } : {};
  const brief = imageSettings(o.bizId).style === "ntk" ? (o.brief ?? (await briefFor(o, frame))) : undefined;
  if (pick.engine !== "claude") {
    try {
      if (brief) return { ...(await drawnImage(o, pick.engine, brief, frame)), ...fallback };
      const p = chatgptImagePrompt(o.ci, o.dna, o.note, frame, o.extra);
      if (pick.engine === "chatgpt") {
        const r = await generateImageFile({ bizId: o.bizId, agentKey: "content", purpose: "image.generate", taskRunId: o.taskRunId, system: p.system, prompt: p.prompt, outFile: o.png, accountId: imageSettings(o.bizId).codexAccountId });
        return { engine: "chatgpt", model: r.model, textInImage: false };
      }
      const r = await flowImageFile({ bizId: o.bizId, prompt: flowPromptOf(p), outFile: o.png, frame });
      return { engine: "gemini_flow", model: r.model, textInImage: false, ...fallback };
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      // ChatGPT hết hạn mức giữa chừng → ghi nhớ (ảnh sau đi thẳng công cụ khác) và vẽ ngay ảnh này bằng Gemini trên Flow nếu được.
      if (pick.engine === "chatgpt" && isQuotaError(e)) {
        markImageQuota(o.bizId, "chatgpt");
        if (imageEngineReady(o.bizId, "gemini_flow").ready) {
          logger.warn("ai_image.quota_to_flow", { error: why.slice(0, 300) });
          try {
            const r = brief ? await drawnImage(o, "gemini_flow", brief, frame) : { engine: "gemini_flow" as const, model: (await flowImageFile({ bizId: o.bizId, prompt: flowPromptOf(chatgptImagePrompt(o.ci, o.dna, o.note, frame, o.extra)), outFile: o.png, frame })).model, textInImage: false };
            return { ...r, fallbackFrom: "chatgpt", fallbackError: clip(why, 300) };
          } catch (e2) { logger.warn("ai_image.flow_failed", { error: String(e2).slice(0, 300) }); }
        }
      }
      if (!imageSettings(o.bizId).fallback || !imageEngineReady(o.bizId, "claude").ready) throw e;
      logger.warn("ai_image.fallback", { engine: pick.engine, error: why.slice(0, 300) });
      return { ...(await claudeImage(o.bizId, o.ci, o.dna, o.note, frame, o.extra ?? [], o.png, o.taskRunId, brief)), fallbackFrom: pick.engine, fallbackError: clip(why, 300) };
    }
  }
  return { ...(await claudeImage(o.bizId, o.ci, o.dna, o.note, frame, o.extra ?? [], o.png, o.taskRunId, brief)), ...fallback };
}
/** Gemini trên Flow chỉ có 1 ô prompt: gộp đề bài + quy tắc, bỏ thẻ <untrusted> (Flow không có vai hệ thống). */
export const flowPromptOf = (p: { system: string; prompt: string }) => [p.prompt.replace(/<\/?untrusted>/g, ""), "Quy tắc:", ...COMMON_RULES.slice(0, 2)].join("\n");

/** Bài mạng xã hội (1 ảnh / bài) tự lên hướng ảnh ở đây; bài SEO đã có brief cho cả bộ ảnh. */
async function briefFor(o: ImageInput, frame: Frame): Promise<NtkBrief> {
  const title = publicTitle(o.ci.title);
  const [b] = await artDirect({
    bizId: o.bizId, kind: frame.width > frame.height ? "seo" : "post", title, keyword: title, frame, dna: o.dna, note: o.note, taskRunId: o.taskRunId,
    items: [{ role: "hero", heading: title, context: String(o.ci.body ?? "") }],
  });
  return b;
}

/**
 * Công cụ VẼ ảnh (ChatGPT / Gemini) theo phong cách NTK: vẽ ảnh không chữ theo template skill → ghép tiêu đề, phụ đề, logo bằng Chrome
 * → chấm QA 10 tiêu chí; dưới 9 điểm thì vẽ lại 1 lần theo lỗi đã nêu và giữ bản điểm cao hơn.
 */
async function drawnImage(o: ImageInput, engine: Exclude<ImageEngine, "claude">, brief: NtkBrief, frame: Frame): Promise<MadeImage> {
  const logo = brandLogoDataUri(o.bizId);
  const art = o.png.replace(/\.png$/i, "-art.png");
  const attempt = async (fix: string[], out: string): Promise<string | undefined> => {
    const p = ntkArtPrompt(brief, frame, { brand: brandLines(o.dna), note: o.note, fix });
    let model: string | undefined;
    if (engine === "chatgpt") {
      const r = await generateImageFile({ bizId: o.bizId, agentKey: "content", purpose: "image.generate", taskRunId: o.taskRunId, system: p.system, prompt: p.prompt, outFile: art, accountId: imageSettings(o.bizId).codexAccountId });
      model = r.model;
    } else {
      const r = await flowImageFile({ bizId: o.bizId, prompt: [p.prompt, "Quy tắc:", ...NTK_ART_RULES.slice(0, 2)].join("\n"), outFile: art, frame });
      model = r.model;
    }
    await renderDesign(safeDesignHtml(ntkOverlayHtml({ art: fileDataUri(art), brief, frame, logo }), frame), out, frame);
    return model;
  };
  const score = (png: string): Promise<NtkQa | null> => (qaEnabled() ? ntkQa({ bizId: o.bizId, png, brief, frame, taskRunId: o.taskRunId }) : Promise.resolve(null));
  try {
    let model = await attempt([], o.png);
    let qa = await score(o.png);
    let retried = false;
    if (qa && qa.score < NTK_PASS_SCORE) {
      retried = true;
      const v2 = o.png.replace(/\.png$/i, "-v2.png");
      try {
        const model2 = await attempt(qa.issues, v2);
        const qa2 = await score(v2);
        if (qa2 && qa2.score > qa.score) { rmSync(o.png, { force: true }); renameSync(v2, o.png); model = model2; qa = qa2; } else rmSync(v2, { force: true });
      } catch (e) {
        logger.warn("ntk_image.retry_failed", { engine, error: String(e).slice(0, 300) });
        rmSync(v2, { force: true });
      }
    }
    return {
      engine, model, headline: brief.title, alt: brief.alt, textInImage: true,
      qa: { style: "ntk", mode: brief.mode, shape: brief.shape, ...(qa ? { score: qa.score, issues: qa.issues } : {}), retried },
    };
  } finally { rmSync(art, { force: true }); }
}

async function claudeImage(bizId: string, ci: Row, dna: Dna | undefined, note: string | undefined, frame: Frame, extra: string[], png: string, taskRunId?: string, brief?: NtkBrief) {
  const logo = brief ? brandLogoDataUri(bizId) : null;
  const p = brief
    ? claudeDesignPrompt(ci, dna, note, frame, [...extra, ...ntkBriefLines(brief)], ntkDesignStyle(brief, frame, !!logo))
    : claudeDesignPrompt(ci, dna, note, frame, extra);
  const r = await generate({
    bizId, agentKey: "content", tier: "medium", purpose: "post_image.design", quality: true, taskRunId, system: p.system, user: p.user, schema: DesignOut,
    sandbox: () => { throw new AppError("IMAGE_AI_OFF", "Đang ở chế độ sandbox nên không tạo ảnh", 400); },
  });
  const page = (html: string) => injectLogo(safeDesignHtml(html, frame), logo, frame); // logo thật chèn bằng mã, không nhờ AI vẽ
  await renderDesign(page(r.output.html), png, frame);
  let qa: Row = { fixed: false };
  // Soát bằng mắt 1 vòng: có lỗi dàn trang thì dựng lại bản đã sửa (bước này hỏng thì giữ ảnh đầu).
  try {
    // Tối ưu token 2.3: đo bố cục bằng code trước. Cờ layoutCheck bật và code thấy sạch → khỏi gọi AI soát;
    // code thấy lỗi → AI sửa HTML như cũ. Shadow: vẫn gọi AI, ghi log code và AI có kết luận giống nhau không.
    const layout = optComputes(bizId, "layoutCheck") ? await measureLayout(page(r.output.html), frame) : null;
    const skipAi = layout !== null && layout.length === 0 && optActive(bizId, "layoutCheck");
    const fix = skipAi ? null : await reviewDesign(bizId, r.output.html, png, taskRunId, frame);
    if (layout && !skipAi) optLog(bizId, "layoutCheck", { scope: ci.id, agree: (layout.length === 0) === (fix === null), detail: { code: layout, ai: fix?.issues ?? [] } });
    if (fix) {
      const v2 = png.replace(/\.png$/i, "-v2.png");
      await renderDesign(page(fix.html), v2, frame);
      rmSync(png, { force: true });
      renameSync(v2, png);
      qa = { fixed: true, issues: fix.issues };
    }
  } catch (e) {
    logger.warn("post_image.qa_failed", { contentItemId: ci.id, error: String(e).slice(0, 300) });
  }
  return { engine: "claude" as const, model: r.model, headline: brief?.title ?? clip(r.output.headline, 200), alt: brief?.alt || clip(r.output.alt, 300), textInImage: true, qa: brief ? { ...qa, style: "ntk", mode: brief.mode, shape: brief.shape } : qa };
}
