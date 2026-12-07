import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, update } from "@dotaka/db";
import { agentPlaybook, refreshBizSkills, registerBizSkill, syncSkills } from "@dotaka/skills";
import { defaultVideoSkill } from "./video-default.ts";

/** Skill video riêng của 1 doanh nghiệp (REMIN.AI) không lọt sang doanh nghiệp khác (TAKI Group), và là mặc định khi làm video. */
let root = "";
let remin = "";
let taki = "";
const KEY = "phim-ban-hang-viral-flow";

beforeAll(() => {
  openDb(":memory:");
  root = mkdtempSync(join(tmpdir(), "biz-skills-"));
  process.env.BIZ_SKILLS_DIR = root;
  taki = insert("biz", { name: "TAKI Group", settings: DEFAULT_SETTINGS }).id;
  remin = insert("biz", { name: "REMIN.AI", settings: DEFAULT_SETTINGS }).id;
  mkdirSync(join(root, remin, KEY), { recursive: true });
  writeFileSync(join(root, remin, KEY, "SKILL.md"), `---\nname: ${KEY}\ndescription: Phim bán hàng viral\n---\n\n# Phim bán hàng\nDiễn viên chính luôn là @me.\n`);
});
afterAll(() => { closeDb(); rmSync(root, { recursive: true, force: true }); delete process.env.BIZ_SKILLS_DIR; });

describe("skill video riêng của doanh nghiệp", () => {
  it("chỉ nạp vào đúng doanh nghiệp, gắn agent viết kịch bản video + làm video", () => {
    expect(registerBizSkill(remin, KEY)?.action).toBe("added");
    expect(refreshBizSkills(taki)).toEqual([]);
    syncSkills(taki);
    expect(q.get("SELECT id FROM skill WHERE biz_id = ? AND key = ?", taki, KEY)).toBeUndefined();
    const agents = q.all<{ agent_key: string }>("SELECT agent_key FROM agent_skill WHERE biz_id = ? AND skill_key = ? ORDER BY agent_key", remin, KEY).map((r) => r.agent_key);
    expect(agents).toEqual(["creative", "video_script"]);
    expect(agentPlaybook(remin, "video_script", { only: [KEY] }).text).toContain("Diễn viên chính luôn là @me");
  });

  it("mặc định chỉ có hiệu lực ở doanh nghiệp đã đặt, và chỉ khi skill có trong doanh nghiệp đó", () => {
    expect(defaultVideoSkill(remin)).toBeUndefined();
    update("biz", remin, { settings: { ...DEFAULT_SETTINGS, defaultVideoSkill: KEY } });
    expect(defaultVideoSkill(remin)).toBe(KEY);
    expect(defaultVideoSkill(taki)).toBeUndefined();
    update("biz", taki, { settings: { ...DEFAULT_SETTINGS, defaultVideoSkill: KEY } }); // đặt nhầm cho TAKI mà TAKI không có skill → bỏ qua
    expect(defaultVideoSkill(taki)).toBeUndefined();
  });
});
