import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const root = `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/skill-engine-test-${Date.now()}`;
  process.env.CUSTOM_SKILLS_DIR = `${root}/skills-custom`;
  return { root };
});
vi.mock("./video-ai.ts", async (original) => ({
  ...(await original<Record<string, unknown>>()), ensureVideoBins: () => { mkdirSync(`${fake.root}/bin`, { recursive: true }); return `${fake.root}/bin`; },
}));
const { SKILL_CMD, ensureSkillEngineBin, isEngineSkillDir } = await import("./skill-engine.ts");

afterAll(() => rmSync(fake.root, { recursive: true, force: true }));

const skill = (slug: string, files: Record<string, string>) => {
  const d = join(fake.root, "skills-custom", "video_editor", slug);
  for (const [f, body] of Object.entries(files)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), body); }
  return d;
};

describe("engine của skill", () => {
  it("nhận ra skill có bộ dựng riêng (scripts/render.mjs + engine/index.html)", () => {
    expect(isEngineSkillDir(skill("co-engine", { "SKILL.md": "x", "scripts/render.mjs": "", "engine/index.html": "" }))).toBe(true);
    expect(isEngineSkillDir(skill("chi-van-ban", { "SKILL.md": "x", "scripts/render.mjs": "" }))).toBe(false);
    expect(isEngineSkillDir(null)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("taki-skill chỉ chạy script trong scripts/ của skill đã cài, tham số giữ nguyên", () => {
    skill("demo", { "SKILL.md": "x", "scripts/hello.mjs": "console.log(JSON.stringify(process.argv.slice(2)))", "scripts/setup.sh": "echo hack" });
    const bin = join(ensureSkillEngineBin(), SKILL_CMD);
    expect(JSON.parse(execFileSync(bin, ["demo", "hello.mjs", "a b", "--still", "1.5"], { encoding: "utf8" }))).toEqual(["a b", "--still", "1.5"]);
    const fails = (...a: string[]) => { const r = spawnSync(bin, a, { encoding: "utf8" }); return r.status === 2 ? r.stderr : `exit ${r.status}`; };
    expect(fails("demo", "setup.sh")).toMatch(/chỉ chạy script/);
    expect(fails("demo", "../../x.mjs")).toMatch(/không hợp lệ/);
    expect(fails("../demo", "hello.mjs")).toMatch(/không hợp lệ/);
    expect(fails("demo", "khong-co.mjs")).toMatch(/không thấy/);
    expect(fails("demo")).toMatch(/Dùng:/);
    const outside = mkdtempSync(join(tmpdir(), "x-"));
    try { expect(fails("demo", `${outside}/a.mjs`)).toMatch(/không hợp lệ/); } finally { rmSync(outside, { recursive: true, force: true }); }
  });
});
