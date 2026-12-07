import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, byId, closeDb, insert, openDb, q, update, type Row } from "@dotaka/db";

/**
 * Taki Daily 14/11: video "Trả lương thấp không sai" soát hình 52/100 — cảnh 2 đổi sang áo trắng logo LE COQ, cảnh 2–3 đổi sang phòng
 * tủ sách — vẫn vào hộp Duyệt, được duyệt và đăng. Còn lệch đồng nhất sau khi hết vòng tự sửa thì PHẢI chặn, không lập thẻ Duyệt,
 * và chuẩn bị sẵn cảnh lỗi để "Thử tự động lại" tạo lại đúng cảnh đó (bộ đếm tạo lại của agent tính lại từ 0).
 */
const fake = vi.hoisted(() => ({ qa: vi.fn() }));
vi.mock("./video-qa.ts", async (original) => ({ ...(await original<Record<string, unknown>>()), videoFrameQa: fake.qa }));

const { completeVideoJob, forgetScenes } = await import("./creative.ts");

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const tmp = mkdtempSync(join(tmpdir(), "look-gate-"));

const issue = (at: number, kind: string, detail = "lệch") => ({ at, kind, detail, fix: `sửa ${kind}` });
const drift = { score: 52, hook: "ok", summary: "Cảnh 2 đổi áo, cảnh 3 đổi phòng", frames: 8, seconds: [0.5, 1.5, 2.5],
  issues: [issue(1.5, "sai_trang_phuc", "áo trắng logo LE COQ"), issue(2.5, "sai_boi_canh", "phòng tủ sách thay sảnh khách sạn")] };
const clean = { score: 90, hook: "ok", summary: "Đồng nhất", frames: 8, seconds: [0.5, 1.5, 2.5], issues: [] };

describe.skipIf(!hasFfmpeg)("chặn video lệch trang phục / bối cảnh", () => {
  let B: string;
  beforeAll(() => {
    process.env.DB_PATH = ":memory:";
    openDb(":memory:");
    B = insert("biz", { name: "TAKI", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" }, flow: { frameQa: true, frameQaAutoFix: false, avatar: "@me" } } }).id;
    insert("agent_config", { biz_id: B, agent_key: "creative", autonomy: "L1", enabled: 1, tools: [], token_budget_run: 1, token_budget_day: 1, limits: {} });
  });
  afterAll(() => { closeDb(); rmSync(tmp, { recursive: true, force: true }); });

  const clip = (out: string) => execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=360x640:rate=30:duration=1", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
    "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", out]);
  const job = (name: string) => {
    const workdir = join(tmp, name);
    mkdirSync(join(workdir, "clips"), { recursive: true });
    for (const n of [1, 2, 3]) clip(join(workdir, "clips", `scene_0${n}.mp4`));
    clip(join(workdir, "final.mp4"));
    const scene = (n: number) => ({ n, voice: `Lời cảnh ${n}`, words: 3, seconds: 1, speechSec: 1, shot: "selfie", imagePrompt: `IMG ${n}`, videoPrompt: `VID ${n}` });
    writeFileSync(join(workdir, "plan.json"), JSON.stringify({ title: "T", concept: { name: "K2", wardrobe: "navy shirt", setting: "hotel lobby" }, character: "@me", caption: "c", faceImage: "", avatar: "@me",
      veoModel: "Omni 1.1 Flash", durationSec: 3, scenes: [1, 2, 3].map(scene), createdAt: "2026-11-14T00:00:00Z" }));
    writeFileSync(join(workdir, "progress.json"), JSON.stringify({ projectUrl: "https://flow.google.com/project/x", images: [1, 2, 3], videos: [1, 2, 3], redo: { 2: 2, 3: 2 }, map: { 1: "a", 2: "b", 3: "c" }, note: "redo budget (2/scene) exhausted" }));
    const cj = insert("creative_job", { biz_id: B, tool: "flow-thu-cong", title: "Trả lương thấp không sai", status: "running", log: [], workdir,
      input: { tool: "flow-thu-cong", title: "Trả lương thấp không sai", brief: "abcde", images: [], channels: ["facebook"], brand: "taki", avatar: "@me" } });
    return { id: cj.id as string, workdir };
  };
  const done = (workdir: string) => ({ status: "done" as const, finalPath: join(workdir, "final.mp4"), durationSec: 3, scenes: 3, redoneScenes: [], caption: "c", notes: "",
    script: [1, 2, 3].map((n) => ({ canh: n, loi_thoai: `Lời cảnh ${n}` })) });
  const approvals = (id: string) => q.all<Row>("SELECT * FROM approval WHERE subject_id = ?", id);

  it("lệch áo + bối cảnh sau khi hết vòng tự sửa → job 'blocked', KHÔNG có thẻ Duyệt / asset; cảnh lỗi được xoá clip + ghi VISUAL FIX", async () => {
    fake.qa.mockResolvedValueOnce(drift);
    const { id, workdir } = job("drift");
    await completeVideoJob(id, done(workdir));
    const j = byId<Row>("creative_job", id)!;
    expect(j.status).toBe("blocked");
    expect(j.error).toMatch(/lệch đồng nhất/);
    expect(j.error).toMatch(/Sai trang phục/);
    expect(j.error).toMatch(/Sai bối cảnh/);
    expect(j.asset_id).toBeNull();
    expect(approvals(id)).toEqual([]);
    expect(q.all<Row>("SELECT id FROM creative_asset WHERE job_id = ?", id)).toEqual([]);
    expect(existsSync(join(workdir, "clips", "scene_01.mp4"))).toBe(true);
    expect(existsSync(join(workdir, "clips", "scene_02.mp4"))).toBe(false);
    expect(existsSync(join(workdir, "clips", "scene_03.mp4"))).toBe(false);
    const plan = JSON.parse(readFileSync(join(workdir, "plan.json"), "utf8"));
    expect(plan.scenes[1].imagePrompt).toContain("VISUAL FIX");
    expect(plan.scenes[2].videoPrompt).toContain("Sai bối cảnh");
    const p = JSON.parse(readFileSync(join(workdir, "progress.json"), "utf8"));
    expect(p).toMatchObject({ videos: [1], images: [1], redo: {}, map: { 1: "a" }, systemRedo: [2, 3] });
    expect(p.note).toBeUndefined();
  });

  it("video đồng nhất → vào hộp Duyệt như cũ", async () => {
    fake.qa.mockResolvedValueOnce(clean);
    const { id, workdir } = job("clean");
    await completeVideoJob(id, done(workdir));
    expect(byId<Row>("creative_job", id)!.status).toBe("done");
    expect(approvals(id)).toHaveLength(1);
  });

  it("Sếp tắt lookGate → chỉ cảnh báo trên thẻ Duyệt như trước", async () => {
    update("biz", B, { settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" }, flow: { frameQa: true, frameQaAutoFix: false, avatar: "@me", lookGate: false } } });
    fake.qa.mockResolvedValueOnce(drift);
    const { id, workdir } = job("gate-off");
    await completeVideoJob(id, done(workdir));
    expect(byId<Row>("creative_job", id)!.status).toBe("done");
    const [a] = approvals(id);
    expect(a.risk).toBe("medium");
  });
});

describe("forgetScenes", () => {
  it("không có progress.json → bỏ qua; có thì gộp systemRedo, giữ cảnh không liên quan", () => {
    const dir = mkdtempSync(join(tmpdir(), "forget-"));
    forgetScenes(dir, [{ scene: 2, look: false }]);
    expect(existsSync(join(dir, "progress.json"))).toBe(false);
    writeFileSync(join(dir, "progress.json"), JSON.stringify({ images: [1, 2, 3], videos: [1, 2, 3], redo: { 2: 2, 3: 1 }, systemRedo: [3], note: "khác" }));
    forgetScenes(dir, [{ scene: 2, look: false }]);
    const p = JSON.parse(readFileSync(join(dir, "progress.json"), "utf8"));
    expect(p).toEqual({ images: [1, 2, 3], videos: [1, 3], redo: { 3: 1 }, systemRedo: [2, 3], note: "khác" });
    rmSync(dir, { recursive: true, force: true });
  });
});
