import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q } from "@dotaka/db";
import { OPT_DEFAULTS, QUALITY_AGENTS, cachedJudgment, inputHash, isQualityCall, optActive, optComputes, optLog, optMode, policyFor, setOptMode, storeJudgment } from "./token-opt.ts";

/** Tối ưu token: cờ bật/tắt, chính sách model Opus/Sonnet, kho kết quả chấm dùng lại. */
let biz: string;
beforeAll(() => {
  openDb(":memory:");
  biz = insert("biz", { name: "Opt", settings: { ...DEFAULT_SETTINGS } }).id;
});
afterAll(() => closeDb());

describe("cờ tối ưu", () => {
  it("mặc định: an toàn thì bật, có rủi ro thì shadow, đổi prompt thì tắt", () => {
    expect(optMode(biz, "modelPolicy")).toBe("on");
    expect(optMode(biz, "judgeReuse")).toBe("on");
    expect(optMode(biz, "hardRules")).toBe("shadow");
    expect(optMode(biz, "autopilotBrief")).toBe("shadow");
    expect(optMode(biz, "hardRulesPrompt")).toBe("off");
    expect(optMode(biz, "chatPromptCache")).toBe("off");
    expect(Object.keys(OPT_DEFAULTS)).toHaveLength(13);
  });
  it("shadow chỉ tính để ghi log, không áp dụng thật", () => {
    expect(optActive(biz, "hardRules")).toBe(false);
    expect(optComputes(biz, "hardRules")).toBe(true);
    expect(optComputes(biz, "hardRulesPrompt")).toBe(false);
  });
  it("canary chỉ áp dụng cho kênh / dòng autopilot trong danh sách, ghi ngày bật", () => {
    setOptMode(biz, "autoFix", "canary", ["ch-1"]);
    expect(optActive(biz, "autoFix", ["ch-1", "ap-x"])).toBe(true);
    expect(optActive(biz, "autoFix", ["ch-2"])).toBe(false);
    expect(optActive(biz, "autoFix")).toBe(false);
    setOptMode(biz, "autoFix", "on");
    expect(optActive(biz, "autoFix", ["ch-2"])).toBe(true);
    const s = q.get<{ settings: any }>("SELECT settings FROM biz WHERE id = ?", biz)!.settings;
    expect(s.tokenOpt.since.autoFix).toBeTruthy();
    expect(s.killSwitch).toBeTruthy(); // không làm mất cài đặt khác
    setOptMode(biz, "autoFix", "off");
    expect(optComputes(biz, "autoFix")).toBe(false);
  });
  it("ghi log so sánh shadow", () => {
    optLog(biz, "hardRules", { scope: "x", agree: true, detail: { a: 1 } });
    expect(q.scalar<number>("SELECT COUNT(*) FROM token_opt_log WHERE biz_id = ? AND opt_key = 'hardRules' AND agree = 1", biz)).toBe(1);
  });
});

describe("chính sách model", () => {
  it("việc ảnh hưởng chất lượng → Opus 5.5, còn lại → Sonnet 5.5, effort high", () => {
    for (const k of ["content", "video_script", "seo_web", "strategy", "market_research", "review", "creative", "dna_intake", "debate", "email"]) expect(isQualityCall(k)).toBe(true);
    for (const k of ["brief", "assistant", "ads", "publishing", "chat", "chat_vision", "analytics"]) expect(isQualityCall(k)).toBe(false);
    expect(isQualityCall("strategy", false)).toBe(false); // định vị kênh: agentKey strategy nhưng là việc phân tích
    expect(isQualityCall("ads", true)).toBe(true); // quảng cáo Google: chữ quảng cáo ra ngoài
    expect(QUALITY_AGENTS.has("brief")).toBe(false);
    expect(policyFor(biz)).toEqual({ quality: "claude-opus-5-5", standard: "claude-sonnet-5-5", effort: "high" });
  });
});

describe("dùng lại kết quả chấm", () => {
  it("hash đổi khi đầu vào hoặc ảnh đổi", () => {
    const a = inputHash({ system: "s", user: "u" });
    expect(inputHash({ system: "s", user: "u" })).toBe(a);
    expect(inputHash({ system: "s", user: "u2" })).not.toBe(a);
    expect(inputHash({ system: "s", user: "u" }, ["img1"])).not.toBe(a);
  });
  it("chỉ dùng lại trong cửa sổ thời gian", () => {
    storeJudgment(biz, "h1", "review.mkt", "claude-opus-5-5", { score: 80 });
    expect(cachedJudgment<{ score: number }>(biz, "h1")?.output.score).toBe(80);
    expect(cachedJudgment(biz, "h2")).toBeNull();
    q.run("UPDATE llm_cache SET created_at = ? WHERE input_hash = 'h1'", new Date(Date.now() - 25 * 3600_000).toISOString());
    expect(cachedJudgment(biz, "h1")).toBeNull();
    expect(cachedJudgment(biz, "h1", 48)).not.toBeNull();
  });
});
