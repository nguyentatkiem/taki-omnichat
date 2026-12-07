import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb, q, type Row } from "@dotaka/db";
import { TEAM, agentPlaybook, deleteCustomSkill, ensureAgentSkills, listSkills, normaliseSkillFiles, parseFrontmatter, refreshCustomSkills, saveCustomSkill, slugifySkill, syncSkills } from "./index.ts";

describe("Edit video AI: skill edit tách khỏi Sản xuất video Flow", () => {
  it("Creative Agent (Flow) không còn mang skill edit; Edit Video Agent mang đủ", () => {
    for (const k of ["tro-ly-edit-video", "video-edit-ai-keynote", "viral-video-editor", "remotion-best-practices"]) {
      expect(TEAM.filter((t) => t.agents.includes("creative")).flatMap((t) => t.extraSkills ?? []), k).not.toContain(k);
      expect(TEAM.filter((t) => t.agents.includes("video_editor")).flatMap((t) => t.extraSkills ?? []), k).toContain(k);
    }
  });
});

describe("skill Sếp tải lên (data/skills-custom)", () => {
  let B = "";
  let dir = "";
  const md = (name: string, body = "Quy tắc: chữ vàng, zoom mạnh ở hook, cắt nhịp 1.2 giây.") =>
    `---\nname: ${name}\ndescription: Phong cách edit riêng của Sếp cho video bán hàng\n---\n\n# ${name}\n${body}\n`;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "skills-custom-"));
    process.env.CUSTOM_SKILLS_DIR = dir;
    openDb(":memory:");
    B = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
    syncSkills(B, "test");
  });
  afterEach(() => { closeDb(); delete process.env.CUSTOM_SKILLS_DIR; rmSync(dir, { recursive: true, force: true }); });

  it("tải lên → có trong DB (nhóm Sếp tải lên), gắn Edit Video Agent, nằm trong ngữ cảnh agent", () => {
    const r = saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: md("phong-cach-linh-mit") }] });
    expect(r).toMatchObject({ key: "phong-cach-linh-mit", action: "added", version: 1, refs: 0 });
    expect(existsSync(join(dir, "video_editor", "phong-cach-linh-mit", "SKILL.md"))).toBe(true);
    expect(q.get<Row>("SELECT kind, grp, status FROM skill WHERE biz_id = ? AND key = 'phong-cach-linh-mit'", B)).toMatchObject({ kind: "skill", grp: "Edit video AI — Sếp tải lên", status: "active" });
    expect(q.get<Row>("SELECT role, enabled FROM agent_skill WHERE biz_id = ? AND agent_key = 'video_editor' AND skill_key = 'phong-cach-linh-mit'", B)).toMatchObject({ role: "playbook", enabled: 1 });
    const pb = agentPlaybook(B, "video_editor", { agent: true });
    expect(pb.text).toContain("chữ vàng, zoom mạnh ở hook");
    expect(pb.text).toContain('source="sếp tải lên"');
    expect(pb.text).toContain("SKILL EDIT VIDEO của doanh nghiệp"); // lời dặn cho agent có công cụ
    expect(pb.text).not.toContain("BỎ QUA các bước dành cho phiên làm việc tương tác: hỏi lại người dùng, đọc/ghi file"); // không phải WRAPPER "chỉ trả JSON"
    expect(pb.parts.find((p) => p.key === "phong-cach-linh-mit")).toMatchObject({ custom: true, version: 1 });
    expect(listSkills(B).skills.find((s) => s.key === "phong-cach-linh-mit")).toMatchObject({ custom: true });
  });

  it("tải lại cùng tên = cập nhật (phiên bản tăng); nội dung y hệt = giữ nguyên; lượt agent sau đọc bản mới", () => {
    saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: md("phong-cach-linh-mit", "BẢN MỘT") }] });
    expect(saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: md("phong-cach-linh-mit", "BẢN MỘT") }] })).toMatchObject({ action: "unchanged", version: 1 });
    expect(saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: md("phong-cach-linh-mit", "BẢN HAI") }] })).toMatchObject({ action: "updated", version: 2 });
    const text = agentPlaybook(B, "video_editor", { agent: true }).text;
    expect(text).toContain("BẢN HAI");
    expect(text).not.toContain("BẢN MỘT");
  });

  it("1 tệp .md không frontmatter vẫn nhận (tên từ ô nhập), tự thêm frontmatter hợp lệ", () => {
    const r = saveCustomSkill(B, "video_editor", { name: "Phong cách Thầy Kiểm", files: [{ path: "phong-cach.md", content: "# Quy tắc dựng\nMở bằng câu hỏi gây tò mò, cắt mỗi 2 giây." }] });
    expect(r.key).toBe("phong-cach-thay-kiem");
    const saved = readFileSync(join(dir, "video_editor", "phong-cach-thay-kiem", "SKILL.md"), "utf8");
    expect(parseFrontmatter(saved).meta).toMatchObject({ name: "phong-cach-thay-kiem" });
    expect(parseFrontmatter(saved).meta.description.length).toBeGreaterThan(10);
  });

  it("chọn cả thư mục: bỏ thư mục cha, giữ tài liệu kèm; agent chỉ nhận đường dẫn tài liệu (không nhúng)", () => {
    const r = saveCustomSkill(B, "video_editor", { files: [
      { path: "my-skill/SKILL.md", content: md("my-skill", "Xem rules/hieu-ung.md") },
      { path: "my-skill/rules/hieu-ung.md", content: "NỘI DUNG TÀI LIỆU KÈM RẤT DÀI" },
    ] });
    expect(r).toMatchObject({ key: "my-skill", refs: 1 });
    expect(existsSync(join(dir, "video_editor", "my-skill", "rules", "hieu-ung.md"))).toBe(true);
    const text = agentPlaybook(B, "video_editor", { agent: true }).text;
    expect(text).toContain(join(dir, "video_editor", "my-skill", "rules", "hieu-ung.md"));
    expect(text).not.toContain("NỘI DUNG TÀI LIỆU KÈM RẤT DÀI");
  });

  it("từ chối: đường dẫn thoát thư mục, tệp không phải chữ, trùng tên skill hệ thống, thiếu SKILL.md, agent lạ, tệp quá lớn", () => {
    const one = (path: string, content = md("abc-skill")) => [{ path, content }];
    expect(() => saveCustomSkill(B, "video_editor", { files: one("../SKILL.md") })).toThrowError(/Đường dẫn không hợp lệ/);
    expect(() => saveCustomSkill(B, "video_editor", { files: [...one("SKILL.md"), { path: "run.exe", content: "x" }] })).toThrowError(/chỉ nhận tệp chữ/);
    expect(() => saveCustomSkill(B, "video_editor", { files: one("SKILL.md", md("viral-video-editor")) })).toThrowError(/trùng skill có sẵn/);
    expect(() => saveCustomSkill(B, "video_editor", { files: one("SKILL.md", md("taki-dna")) })).toThrowError(/trùng skill có sẵn/);
    expect(() => saveCustomSkill(B, "video_editor", { files: [{ path: "a.md", content: "x" }, { path: "b.md", content: "y" }] })).toThrowError(/Thiếu tệp SKILL.md/);
    expect(() => saveCustomSkill(B, "content", { files: one("SKILL.md") })).toThrowError(/chưa nhận skill tải lên/);
    expect(() => saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: "x".repeat(300_001) }] })).toThrowError(/quá 300K/);
  });

  it("Đồng bộ lại không làm mất skill của Sếp; thư mục skill chép tay vào data/skills-custom cũng được nhận", () => {
    saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: md("phong-cach-linh-mit") }] });
    expect(syncSkills(B, "test").unchanged).toContain("phong-cach-linh-mit");
    const manual = join(dir, "video_editor", "chep-tay");
    mkdirSync(manual, { recursive: true });
    writeFileSync(join(manual, "SKILL.md"), md("chep-tay"));
    expect(refreshCustomSkills(B).added).toEqual(["chep-tay"]);
    expect(q.get("SELECT id FROM agent_skill WHERE biz_id = ? AND skill_key = 'chep-tay' AND agent_key = 'video_editor'", B)).toBeTruthy();
  });

  it("tắt công tắc thì agent không nhận; lọc theo skill được chọn; xoá chỉ áp cho skill Sếp tải lên", () => {
    saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: md("phong-cach-linh-mit") }] });
    q.run("UPDATE agent_skill SET enabled = 0 WHERE biz_id = ? AND skill_key = 'phong-cach-linh-mit'", B);
    expect(agentPlaybook(B, "video_editor", { agent: true }).text).not.toContain("chữ vàng, zoom mạnh");
    q.run("UPDATE agent_skill SET enabled = 1 WHERE biz_id = ? AND skill_key = 'phong-cach-linh-mit'", B);
    expect(agentPlaybook(B, "video_editor", { agent: true, only: ["viral-video-editor"] }).parts.map((p) => p.key)).toEqual(["viral-video-editor"]);
    expect(() => deleteCustomSkill(B, "video_editor", "viral-video-editor")).toThrowError(/Chỉ xoá được skill do Sếp tải lên/);
    deleteCustomSkill(B, "video_editor", "phong-cach-linh-mit");
    expect(existsSync(join(dir, "video_editor", "phong-cach-linh-mit"))).toBe(false);
    expect(q.get("SELECT id FROM skill WHERE biz_id = ? AND key = 'phong-cach-linh-mit'", B)).toBeFalsy();
    expect(q.get("SELECT id FROM agent_skill WHERE biz_id = ? AND skill_key = 'phong-cach-linh-mit'", B)).toBeFalsy();
  });

  it("bản cài cũ: ensureAgentSkills nạp skill edit + skill tải lên cho Edit Video Agent, không đụng skill khác", () => {
    saveCustomSkill(B, "video_editor", { files: [{ path: "SKILL.md", content: md("phong-cach-linh-mit") }] });
    q.run("DELETE FROM agent_skill WHERE biz_id = ?", B); // như doanh nghiệp được đồng bộ trước khi có Edit Video Agent
    q.run("DELETE FROM skill WHERE biz_id = ?", B);
    expect(ensureAgentSkills(B, "video_editor")).toBe(12);
    expect(q.all<Row>("SELECT skill_key FROM agent_skill WHERE biz_id = ? AND agent_key = 'video_editor' ORDER BY skill_key", B).map((r) => r.skill_key)).toEqual(
      ["dung-video-tho", "news-to-video", "phong-cach-linh-mit", "remotion-best-practices", "tro-ly-edit-video", "video-ai-caption-neon",
        "video-edit-ai-hype-cam", "video-edit-ai-keynote", "video-edit-ai-tutorial-bubble", "video-edit-kinetic-broll", "video-edit-minimal-luxury", "video-edit-reel-repo", "viral-video-editor"]);
    expect(q.scalar<number>("SELECT COUNT(*) FROM skill WHERE biz_id = ?", B)).toBe(13);
  });

  it("slugifySkill bỏ dấu tiếng Việt; normaliseSkillFiles giới hạn số tệp", () => {
    expect(slugifySkill("Phong cách Edit Linh Mít!")).toBe("phong-cach-edit-linh-mit");
    expect(slugifySkill("Đạo lý — Trung Quốc")).toBe("dao-ly-trung-quoc");
    expect(() => normaliseSkillFiles(Array.from({ length: 41 }, (_, i) => ({ path: `f${i}.md`, content: "x" })))).toThrowError(/Tối đa 40 tệp/);
  });
});
