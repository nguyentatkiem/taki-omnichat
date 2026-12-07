import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb } from "@dotaka/db";
import { sceneCountRange, specScriptIssue, spokenText, spokenWords, videoSpec, videoSpecBrief, videoSpecChecks } from "./video-spec.ts";
import { composePrompts, customScenes } from "./flow-manual.ts";
import { VIDEO_MODELS } from "./creative.ts";

/** Chuẩn video riêng của REMIN.AI: 50–60 giây, cảnh 10 giây, 32–33 chữ/cảnh, Omni 1.2 Flash, 1 sản phẩm. TAKI Group không bị ảnh hưởng. */
const SPEC = {
  model: "Omni 1.2 Flash", sceneSec: 10, sceneWords: { min: 32, max: 33 }, totalSec: { min: 50, max: 60 },
  product: "Máy ghi âm AI Remin", voice: "Vietnamese man around 35, Southern accent", avatarInVideo: true,
};
let remin = "";
let taki = "";
beforeAll(() => {
  openDb(":memory:");
  taki = insert("biz", { name: "TAKI Group", settings: DEFAULT_SETTINGS }).id;
  remin = insert("biz", { name: "REMIN.AI", settings: { ...DEFAULT_SETTINGS, videoSpec: SPEC } }).id;
});
afterAll(() => closeDb());

const words = (n: number) => Array.from({ length: n }, (_, i) => `chữ${i}`).join(" ");
const scene = (i: number, w: number, sec = 10) => ({ from: i * sec, to: (i + 1) * sec, voiceover: words(w) });

describe("chuẩn video riêng của doanh nghiệp", () => {
  it("chỉ doanh nghiệp có cài đặt mới bị ép", () => {
    expect(videoSpec(taki)).toBeNull();
    expect(videoSpec(remin)?.model).toBe("Omni 1.2 Flash");
    expect(VIDEO_MODELS).toContain("Omni 1.2 Flash");
    expect(sceneCountRange(videoSpec(remin)!)).toEqual({ min: 5, max: 6 });
  });

  it("đếm chữ được nói: bỏ nhãn người nói và ghi chú trong ngoặc", () => {
    expect(spokenText("LEAD (giọng Nam, hoảng): Khách dặn ba việc. MÂY: Ủa, thiệt hả?")).toBe("Khách dặn ba việc. Ủa, thiệt hả?");
    expect(spokenWords("CHỊ THU (qua điện thoại): Em ơi nãy chị dặn gì ta?")).toBe(7);
    expect(spokenWords("Dạ chị, đầm xanh rêu, size M")).toBe(7);
  });

  it("kịch bản đúng chuẩn thì đạt; cảnh ngắn chữ, cảnh sai giây, quá 60 giây thì trượt", () => {
    const s = videoSpec(remin)!;
    const ok = videoSpecChecks(s, { durationSec: 50, scenes: [0, 1, 2, 3, 4].map((i) => scene(i, 32 + (i % 2))) });
    expect(ok.every((c) => c.passed)).toBe(true);

    const short = videoSpecChecks(s, { scenes: [0, 1, 2, 3, 4].map((i) => scene(i, i === 2 ? 18 : 32)) });
    expect(short.find((c) => c.check.includes("chữ"))).toMatchObject({ passed: false, severity: "major", detail: "sửa cảnh 3 (18 chữ)" });

    const long = videoSpecChecks(s, { scenes: [0, 1, 2, 3, 4, 5, 6].map((i) => scene(i, 32)) });
    expect(long.filter((c) => !c.passed).map((c) => c.check)).toEqual(["Tổng thời lượng 50–60 giây", "5–6 cảnh, mỗi cảnh đúng 10 giây"]);

    const cuts = videoSpecChecks(s, { scenes: [scene(0, 32, 4), ...[1, 2, 3, 4, 5].map((i) => scene(i, 32))] });
    expect(cuts.find((c) => c.check.includes("đúng 10 giây"))?.passed).toBe(false);
  });

  it("lời dặn agent kịch bản nêu đủ thời lượng, giây/cảnh, chữ/cảnh và chỉ 1 sản phẩm", () => {
    const t = videoSpecBrief(videoSpec(remin)!);
    expect(t).toContain("50–60 giây");
    expect(t).toContain("ĐÚNG 10 giây");
    expect(t).toContain("32–33 chữ");
    expect(t).toContain("CHỈ nói về MỘT sản phẩm duy nhất: Máy ghi âm AI Remin");
  });

  it("chia cảnh: 33 chữ được nói + nhãn người nói vẫn vừa 1 clip Omni 10 giây", () => {
    const line = `LEAD: ${words(12)} MÂY: ${words(10)} LEAD: ${words(11)}`;
    expect(() => customScenes([line], [line], "Omni 1.2 Flash")).toThrow(/quá 35 chữ/);
    expect(customScenes([line], [line], "Omni 1.2 Flash", undefined, true)[0].seconds).toBe(10);
  });

  it("câu lệnh video khoá trang phục + giọng ở đầu và cuối; không bật thì giữ câu lệnh cũ", () => {
    const out = {
      concept: { name: "c", why: "", setting: "cafe", style: "film", wardrobe: "mustard-yellow suit, black shirt", lighting: "day", voice: "Southern male" },
      character: "@me, the same person in every scene", caption: "",
      scenes: [{ n: 1, shot: "MS", image: "LEAD sits at the table.", motion: "LEAD talks." }],
    };
    const sc = [{ n: 1, voice: "Xin chào", words: 2, seconds: 10, speechSec: 1 }];
    const strict = composePrompts(out, sc, { strictLook: true })[0].videoPrompt;
    expect(strict.startsWith("LEAD voice, identical in every scene: Southern male.")).toBe(true);
    expect(strict).toContain("mustard-yellow suit, black shirt. Do NOT use the avatar's own default clothing");
    expect(strict.match(/LEAD voice, identical/g)).toHaveLength(2);
    const plain = composePrompts(out, sc)[0].videoPrompt;
    expect(plain).not.toContain("avatar's own default clothing");
    expect(plain.startsWith("LEAD talks.")).toBe(true);
  });

  it("kịch bản cũ đã duyệt (cảnh ngắn, lời ít) bị chặn ở bước làm video; kịch bản đúng chuẩn thì qua", () => {
    const s = videoSpec(remin)!;
    const old = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ from: i * 5, to: i * 5 + 5, voice: words(10) }));
    expect(specScriptIssue(s, old)).toMatch(/^Kịch bản không đúng chuẩn video.*Cần viết lại kịch bản/);
    const good = [0, 1, 2, 3, 4, 5].map((i) => ({ from: i * 10, to: i * 10 + 10, voice: `LEAD: ${words(33)}` }));
    expect(specScriptIssue(s, good)).toBeNull();
  });
});
