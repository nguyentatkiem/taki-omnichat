import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve, sep } from "node:path";
import { activeDna, audit, bizSettings, insert, q, update, type Row } from "@dotaka/db";
import { AppError, sha256 } from "@dotaka/shared";

/**
 * Skill library: imports the Marketing department's Claude Code skills (~/.claude/skills/<name>/SKILL.md
 * + references/) and staff definitions (~/.claude/agents/mkt-*.md) into the DB, versioned by content hash,
 * and binds them to system agents. At run time `agentPlaybook()` assembles, within a size budget:
 *   1. DNA layer   — taki-dna (+ references) and the department brand sheet: the single source of truth
 *   2. Persona     — the mkt-* staff member this agent plays
 *   3. Playbooks   — that staff member's skills (methods, formulas, scoring rubrics)
 * Skills were written for interactive Claude Code sessions, so a wrapper tells the model to apply their
 * methods but ignore steps like asking questions, writing files or calling tools.
 */
/**
 * Skills ship with the repo (assets/claude, refreshed from ~/.claude by `pnpm skills:export`) so every
 * machine runs the exact same playbooks. Set SKILLS_DIR / CLAUDE_AGENTS_DIR to read another folder.
 */
export const BUNDLE_DIR = fileURLToPath(new URL("../../../assets/claude/", import.meta.url));
export const USER_CLAUDE_DIR = join(homedir(), ".claude");
export const SKILLS_DIR = process.env.SKILLS_DIR ?? join(BUNDLE_DIR, "skills");
export const AGENTS_DIR = process.env.CLAUDE_AGENTS_DIR ?? join(BUNDLE_DIR, "agents");

export const DNA_SKILL = "taki-dna";
export const DEPT_SKILL = "phong-marketing";

/**
 * Skill do Sếp TẢI LÊN (trang Edit video / trang Skill): lưu thành thư mục skill thật ở data/skills-custom/<agent>/<tên>/SKILL.md
 * (+ tài liệu kèm), nạp vào DB cùng bảng với skill của hệ thống và gắn vào đúng agent. Tải lại cùng tên = cập nhật (phiên bản tăng),
 * lần chạy sau của agent đọc bản mới ngay từ DB — không cần "Đồng bộ lại".
 */
export const customSkillsDir = () => process.env.CUSTOM_SKILLS_DIR ?? resolve(process.cwd(), "data", "skills-custom");
export const VIDEO_EDITOR_AGENT = "video_editor";
/** Agent nhận skill tải lên → nhóm hiển thị trong thư viện skill. */
export const UPLOADABLE_AGENTS: Record<string, { label: string; grp: string }> = {
  [VIDEO_EDITOR_AGENT]: { label: "Edit video AI (Remotion)", grp: "Edit video AI — Sếp tải lên" },
};

/** Department staff -> system agents. Skill lists are read from each staff file, so edits in ~/.claude flow in. */
export const TEAM: { employee: string | null; label: string; agents: string[]; extraSkills?: string[] }[] = [
  { employee: "mkt-nghien-cuu", label: "Nghiên cứu & Insight", agents: ["market_research"] },
  { employee: "mkt-chien-luoc", label: "Chiến lược & Kế hoạch", agents: ["brief", "strategy"], extraSkills: ["mkt-workflow"] },
  // Landing / prompt-card carousel. (`nhan-ban-content-facebook` của bản affiliate CHƯA nạp: ví dụ trong skill có số hotline thật.)
  { employee: "mkt-content", label: "Content Writer", agents: ["content"], extraSkills: ["taki-landing-builder", "prompt-card-carousel"] },
  { employee: "mkt-video", label: "Biên kịch Video", agents: ["video_script"], extraSkills: ["ecom-ai-video-creator", "autovis-script", "news-to-video", "fape-video-script",
    // kịch bản theo thể loại kênh: đạo lý / hôn nhân, người que, card AI, kịch bản viral Facebook
    "hon-nhan-dao-ly-script", "video-viral-dao-ly-trung-quoc", "content-creator-dao-ly", "facebook-viral-script-factory", "nguoi-que-ai-prompt", "kich-ban-card-ai",
    // chuẩn video riêng từng kênh (học từ kênh mẫu): kịch bản, bối cảnh, câu lệnh Flow, hậu kỳ — agent Flow cũng nạp theo kênh
    "taki-life-dao-ly-video", "taki-daily-dao-ly-video", "taki-dao-kinh-doanh-video", "taki-cafe-lai-xe-dao-ly-video"] },
  // seo-geo-da-nganh: chuẩn SEO + GEO dùng chung mọi ngành (không phải skill riêng TAKI) — doanh nghiệp nào cũng nạp.
  { employee: "mkt-seo", label: "SEO", agents: ["seo_web"], extraSkills: ["seo-geo-da-nganh", "taki-vn-blog-ai", "ntk-blog-ai"] },
  { employee: "mkt-ads", label: "Quảng cáo", agents: ["ads"] },
  { employee: "mkt-phan-tich", label: "Phân tích dữ liệu", agents: ["analytics"] },
  { employee: "mkt-kiem-duyet", label: "Kiểm duyệt", agents: ["review"], extraSkills: ["remove-ai-marks", "cham-diem-noi-dung"] },
  { employee: null, label: "Tư vấn bán hàng (ABS)", agents: ["chat"], extraSkills: ["abs-sales-agent", "objection-handler-ai-sales", "lead-qualifier-taki", "telesales-ai-chu-doanh-nghiep", "lead-hunter-qualifier"] },
  { employee: null, label: "Chăm sóc lead", agents: ["follow_up"], extraSkills: ["follow-up-sequence-abs"] },
  { employee: null, label: "Email marketing", agents: ["email"], extraSkills: ["email-marketing", "copywriting"] },
  // Ảnh bài SEO + ảnh bài Facebook (ntk-image.ts). "image" không phải agent chạy việc: chỉ là chỗ gắn skill phong cách ảnh,
  // không nằm trong LLM_AGENTS nên không nạp cả DNA vào lượt chọn hướng ảnh.
  { employee: null, label: "Thiết kế ảnh (chuẩn Nguyễn Tất Kiểm)", agents: ["image"], extraSkills: ["ntk-blog-image"] },
  { employee: null, label: "Sản xuất video Flow", agents: ["creative"], extraSkills: ["flow-review-do-an-vat", "flow-review-thoi-trang", "flow-nguoi-que-so-sanh", "flow-video-nhan-hieu", "video-nhan-hieu-google-flow", "flow-nguoi-dan-me", "flow-koc-thoi-trang-nu", "flow-review-gia-dung", "flow-review-nha-hang-shop", "news-to-video", "flow-cooking-director-video", "flow-cinematic-short-film", "flow-anh-chan-dung-cu-dong",
    // kịch bản / prompt Veo3 theo kênh nhân vật + dựng / hậu kỳ video
    "bac-si-baby-veo3", "ong-ban-sua-veo3", "nguoi-noi-dao-ly-veo3", "me-bim-cho-que", "tho-trang-nau-an-veo3", "tieng-anh-tre-em-veo3", "veo3-tra-an-nhien", "yen-mach-veo3-animation"] },
  // Edit video AI (Remotion): tách riêng khỏi Sản xuất video Flow — agent này chỉ đọc skill edit; skill Sếp tải lên được gắn thêm vào đây.
  // news-to-video gắn thêm để phiên "video tin tức" dùng được; phiên edit thường không nạp nó (xem edit-video.ts).
  // dung-video-tho: dựng video thô bằng HyperFrames (HTML → MP4, chỉ cần Node + FFmpeg) — skill chia sẻ của Agent Video Gbe AI Hub.
  // video-edit-*/video-ai-caption-neon: mỗi skill là một PHONG CÁCH dựng (keynote nền đen chữ vàng, minimal luxury,
  // caption neon, hype cam ngang 16:9, tutorial bubble dọc, kinetic b-roll) — agent đọc hết rồi chọn theo yêu cầu của Sếp.
  // video-edit-reel-repo: reel chia sẻ repo GitHub / tool AI / gói câu lệnh, dựng bằng lệnh taki-reel — chỉ nạp cho phiên kiểu "repo".
  { employee: null, label: "Edit video AI (Remotion / HyperFrames)", agents: [VIDEO_EDITOR_AGENT], extraSkills: ["remotion-best-practices", "tro-ly-edit-video", "video-edit-ai-keynote", "video-edit-minimal-luxury", "video-edit-kinetic-broll", "video-ai-caption-neon", "video-edit-ai-hype-cam", "video-edit-ai-tutorial-bubble", "viral-video-editor", "news-to-video", "dung-video-tho", "video-edit-reel-repo"] },
];
/** Agents that read the DNA layer when they call Claude. */
export const LLM_AGENTS = ["brief", "market_research", "strategy", "content", "video_script", "seo_web", "chat", "follow_up", "review", "ads", "analytics", "email"];

/** Characters of skill text an agent may receive (≈ 3–4 chars per token). */
export const BUDGET: Record<string, number> = {
  chat: 45_000, follow_up: 36_000, review: 70_000, video_editor: 110_000, default: 95_000,
};
/** DNA reference files per agent (default: all). Sales-facing agents get the product/voice/customer sheets. */
const DNA_REFS: Record<string, string[]> = {
  chat: ["references/san-pham.md", "references/giong-thuong-hieu.md", "references/khach-hang.md"],
  follow_up: ["references/san-pham.md", "references/giong-thuong-hieu.md"],
};

// ---------------- Reading from disk ----------------
/** Windows checkouts (core.autocrlf) make every skill file CRLF: normalise so frontmatter parses and hashes match on every OS. */
const lf = (s: string) => s.replace(/^﻿/, "").replace(/\r\n?/g, "\n");

export function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  text = lf(text);
  const m = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  let key = "";
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([a-zA-Z_-]+):\s*(.*)$/);
    if (kv) { key = kv[1]; meta[key] = kv[2].replace(/^["'>|-]+\s*|["']$/g, "").trim(); }
    else if (key && line.trim()) meta[key] = `${meta[key]} ${line.trim()}`.trim();
  }
  return { meta, body: text.slice(m[0].length).trim() };
}

function readSkillDir(name: string, root = SKILLS_DIR) {
  const dir = join(root, name);
  const file = join(dir, "SKILL.md");
  if (!existsSync(file)) return null;
  const { meta, body } = parseFrontmatter(readFileSync(file, "utf8"));
  const refs: { path: string; size: number; content: string }[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      // Thư viện cài kèm skill (npm, Python venv, cache) không phải tài liệu của skill.
      if (statSync(p).isDirectory()) { if (!/^(node_modules|__pycache__|\..+)$/.test(f)) walk(p); }
      else if (p !== file && /\.(md|txt|json|csv|ya?ml)$/i.test(f)) {
        const content = lf(readFileSync(p, "utf8"));
        refs.push({ path: relative(dir, p).replace(/\\/g, "/"), size: content.length, content });
      }
    }
  };
  walk(dir);
  return { name: meta.name ?? name, description: meta.description ?? "", body, refs, path: file };
}

/** Skill names a staff file lists under "Skill được dùng" (lines like "- `skill-name` — ..."). */
export function staffSkills(employee: string): string[] {
  const file = join(AGENTS_DIR, `${employee}.md`);
  if (!existsSync(file)) return [];
  return [...readFileSync(file, "utf8").matchAll(/^- `([a-z0-9-]+)`/gm)].map((m) => m[1]);
}

// ---------------- Sync into the DB ----------------
function upsert(bizId: string, key: string, kind: string, grp: string | null, data: { name: string; description: string; body: string; refs: unknown[]; path: string }) {
  const hash = sha256(data.body + JSON.stringify(data.refs));
  const size = data.body.length + (data.refs as { size: number }[]).reduce((a, r) => a + (r.size ?? 0), 0);
  const cur = q.get<Row>("SELECT * FROM skill WHERE biz_id = ? AND key = ?", bizId, key);
  const now = new Date().toISOString();
  if (!cur) {
    insert("skill", { biz_id: bizId, key, kind, name: data.name, description: data.description, body: data.body, refs: data.refs, source_path: data.path, hash, version: 1, size, grp, status: "active", synced_at: now });
    return "added";
  }
  // source_path đi theo bản đang nạp: skill Sếp tải lên trùng tên rồi được đóng gói vào repo phải trỏ về bản trong repo.
  if (cur.hash === hash) { update("skill", cur.id, { synced_at: now, grp: grp ?? cur.grp, source_path: data.path }); return "unchanged"; }
  update("skill", cur.id, { name: data.name, description: data.description, body: data.body, refs: data.refs, source_path: data.path, hash, version: cur.version + 1, size, synced_at: now, grp: grp ?? cur.grp, status: "active" });
  return "updated";
}

function bind(bizId: string, agentKey: string, skillKey: string, role: string, priority: number) {
  if (q.get("SELECT id FROM agent_skill WHERE biz_id = ? AND agent_key = ? AND skill_key = ?", bizId, agentKey, skillKey)) return;
  insert("agent_skill", { biz_id: bizId, agent_key: agentKey, skill_key: skillKey, role, priority, enabled: 1 });
}

export interface SyncReport { added: string[]; updated: string[]; unchanged: string[]; missing: string[]; bindings: number; skillsDir: string; agentsDir: string }

export function syncSkills(bizId: string, actor = "system"): SyncReport {
  const report: SyncReport = { added: [], updated: [], unchanged: [], missing: [], bindings: 0, skillsDir: SKILLS_DIR, agentsDir: AGENTS_DIR };
  const note = (key: string, r: string) => (r === "added" ? report.added : r === "updated" ? report.updated : report.unchanged).push(key);

  for (const key of [DNA_SKILL, DEPT_SKILL]) {
    const s = readSkillDir(key);
    if (!s) { report.missing.push(key); continue; }
    note(key, upsert(bizId, key, "dna", "DNA & luật phòng", s));
    for (const a of LLM_AGENTS) bind(bizId, a, key, "dna", key === DNA_SKILL ? 0 : 1);
  }
  for (const member of TEAM) {
    if (member.employee) {
      const file = join(AGENTS_DIR, `${member.employee}.md`);
      if (existsSync(file)) {
        const { meta, body } = parseFrontmatter(readFileSync(file, "utf8"));
        note(member.employee, upsert(bizId, member.employee, "persona", member.label, { name: meta.name ?? member.employee, description: meta.description ?? "", body, refs: [], path: file }));
        for (const a of member.agents) bind(bizId, a, member.employee, "persona", 5);
      } else report.missing.push(member.employee);
    }
    const skills = [...(member.employee ? staffSkills(member.employee) : []), ...(member.extraSkills ?? [])];
    skills.forEach((key, i) => {
      const s = readSkillDir(key);
      if (!s) { report.missing.push(key); return; }
      note(key, upsert(bizId, key, "skill", member.label, s));
      for (const a of member.agents) bind(bizId, a, key, "playbook", 10 + i);
    });
  }
  // Skill Sếp tải lên (data/skills-custom): nạp lại cùng lượt để "Đồng bộ lại" không bỏ sót.
  const custom = refreshCustomSkills(bizId);
  refreshBizSkills(bizId); // skill riêng của doanh nghiệp này (không nạp sang doanh nghiệp khác)
  report.added.push(...custom.added); report.updated.push(...custom.updated); report.unchanged.push(...custom.unchanged);
  report.bindings = q.scalar<number>("SELECT COUNT(*) FROM agent_skill WHERE biz_id = ?", bizId);
  audit(bizId, actor, "skills.synced", undefined, { added: report.added.length, updated: report.updated.length, missing: report.missing });
  return report;
}

/**
 * Nạp + gắn MỘT skill hệ thống mới cho doanh nghiệp đang chạy mà không chạy lại cả lượt đồng bộ (vd seo-geo-da-nganh khi cập nhật bản mới):
 * chỉ thêm khi doanh nghiệp chưa có skill đó, không đụng các liên kết Sếp đã chỉnh. Trả true khi vừa thêm.
 */
export function ensureTeamSkill(bizId: string, key: string): boolean {
  if (q.get("SELECT id FROM skill WHERE biz_id = ? AND key = ?", bizId, key)) return false;
  const s = readSkillDir(key);
  if (!s) return false;
  let added = false;
  for (const member of TEAM) {
    const i = (member.extraSkills ?? []).indexOf(key);
    if (i < 0) continue;
    if (!added) { upsert(bizId, key, "skill", member.label, s); added = true; }
    for (const a of member.agents) bind(bizId, a, key, "playbook", 10 + i);
  }
  return added;
}

// ---------------- Skill do Sếp tải lên ----------------
const CUSTOM_EXT = /\.(md|txt|json|csv|ya?ml)$/i;
const CUSTOM_MAX = { files: 40, file: 300_000, total: 1_000_000 };
/** "Phong cách Edit Linh Mít!" → "phong-cach-edit-linh-mit" (tên thư mục + key skill). */
export const slugifySkill = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0111/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const sameFolder = (p: string, root: string) => {
  const a = resolve(p), b = resolve(root) + sep;
  return process.platform === "win32" ? a.toLowerCase().startsWith(b.toLowerCase()) : a.startsWith(b);
};
export const isCustomSkillPath = (p: string | null | undefined) => !!p && sameFolder(p, customSkillsDir());

export interface SkillFileInput { path: string; content: string }
/** Làm sạch danh sách tệp tải lên: đường dẫn an toàn, chỉ tệp chữ, bỏ thư mục cha chung, SKILL.md ở gốc. Ném AppError nếu sai. */
export function normaliseSkillFiles(input: SkillFileInput[]): SkillFileInput[] {
  if (!input.length) throw new AppError("NO_FILES", "Chưa chọn tệp skill nào", 400);
  if (input.length > CUSTOM_MAX.files) throw new AppError("TOO_MANY_FILES", `Tối đa ${CUSTOM_MAX.files} tệp cho 1 skill`, 400);
  let files = input.map((f) => {
    const path = String(f.path ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");
    if (!path || path.split("/").some((seg) => seg === ".." || seg === "" || /^[a-z]:$/i.test(seg))) throw new AppError("BAD_PATH", `Đường dẫn không hợp lệ: ${f.path}`, 400);
    if (!CUSTOM_EXT.test(path)) throw new AppError("BAD_TYPE", `${path}: chỉ nhận tệp chữ (md, txt, json, csv, yaml) — skill chạy bằng văn bản hướng dẫn`, 400);
    const content = lf(String(f.content ?? ""));
    if (content.length > CUSTOM_MAX.file) throw new AppError("FILE_TOO_BIG", `${path}: quá ${CUSTOM_MAX.file / 1000}K ký tự`, 400);
    return { path, content };
  });
  if (files.reduce((a, f) => a + f.content.length, 0) > CUSTOM_MAX.total) throw new AppError("SKILL_TOO_BIG", `Skill quá lớn (tối đa ${CUSTOM_MAX.total / 1000}K ký tự tổng)`, 400);
  const isMain = (p: string) => p.toLowerCase() === "skill.md";
  if (!files.some((f) => isMain(f.path))) {
    const top = new Set(files.map((f) => f.path.split("/")[0]));
    if (top.size === 1 && files.some((f) => f.path.includes("/") && isMain(f.path.slice(f.path.indexOf("/") + 1)))) files = files.map((f) => ({ ...f, path: f.path.slice(f.path.indexOf("/") + 1) })); // chọn cả thư mục
  }
  if (!files.some((f) => isMain(f.path))) {
    const docs = files.filter((f) => /\.(md|txt)$/i.test(f.path));
    if (files.length === 1 || docs.length === 1) { const only = docs[0] ?? files[0]; files = files.map((f) => (f === only ? { ...f, path: "SKILL.md" } : f)); } // 1 tệp .md duy nhất = chính skill
    else throw new AppError("NO_SKILL_MD", "Thiếu tệp SKILL.md trong thư mục skill", 400);
  }
  return files.map((f) => (isMain(f.path) ? { ...f, path: "SKILL.md" } : f));
}

function describeSkillBody(body: string) {
  const line = body.split("\n").map((l) => l.replace(/^[#>*\-\s]+/, "").trim()).find((l) => l.length > 12);
  return (line ?? "Skill edit video do Sếp tải lên").slice(0, 300);
}

// ---------------- Skill riêng của MỘT doanh nghiệp ----------------
/**
 * Skill chỉ thuộc 1 doanh nghiệp: data/skills-biz/<bizId>/<slug>/SKILL.md. Khác data/skills-custom (dùng chung — doanh nghiệp nào
 * "Đồng bộ lại" cũng nạp), thư mục này chỉ được nạp vào đúng doanh nghiệp có id trùng tên thư mục.
 */
export const bizSkillsDir = (bizId: string) => process.env.BIZ_SKILLS_DIR ? join(process.env.BIZ_SKILLS_DIR, bizId) : resolve(process.cwd(), "data", "skills-biz", bizId);
/** Agent nhận skill video riêng của doanh nghiệp: viết kịch bản video + làm video trên Flow. */
export const BIZ_VIDEO_AGENTS = ["video_script", "creative"];

/** Nạp (hoặc cập nhật) 1 skill riêng của doanh nghiệp từ đĩa và gắn vào các agent. Trả null khi thiếu SKILL.md. */
export function registerBizSkill(bizId: string, slug: string, agents = BIZ_VIDEO_AGENTS, grp = "Skill riêng của doanh nghiệp") {
  const s = readSkillDir(slug, bizSkillsDir(bizId));
  if (!s) return null;
  const action = upsert(bizId, slug, "skill", grp, s);
  agents.forEach((a) => bind(bizId, a, slug, "playbook", 9));
  return { key: slug, name: s.name, action, version: q.scalar<number>("SELECT version FROM skill WHERE biz_id = ? AND key = ?", bizId, slug) };
}

/** Quét data/skills-biz/<bizId> — chỉ cho đúng doanh nghiệp đó. */
export function refreshBizSkills(bizId: string) {
  const root = bizSkillsDir(bizId);
  let names: string[] = [];
  try { names = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory() && /^[a-z0-9-]+$/.test(d)); } catch { return []; }
  return names.map((slug) => registerBizSkill(bizId, slug)).filter(Boolean);
}

/** Đăng ký 1 thư mục skill đã có trên đĩa (data/skills-custom/<agent>/<slug>) vào DB và gắn vào agent. */
function registerCustomSkill(bizId: string, agentKey: string, slug: string) {
  const root = join(customSkillsDir(), agentKey);
  const s = readSkillDir(slug, root);
  if (!s) return null;
  const order = q.scalar<number>("SELECT COUNT(*) FROM agent_skill WHERE biz_id = ? AND agent_key = ? AND priority >= 200", bizId, agentKey) ?? 0;
  const action = upsert(bizId, slug, "skill", UPLOADABLE_AGENTS[agentKey].grp, s);
  bind(bizId, agentKey, slug, "playbook", 200 + order);
  const row = q.get<Row>("SELECT version, size FROM skill WHERE biz_id = ? AND key = ?", bizId, slug)!;
  return { key: slug, name: s.name, action, version: row.version as number, size: row.size as number, refs: s.refs.length };
}

export function saveCustomSkill(bizId: string, agentKey: string, input: { name?: string; files: SkillFileInput[] }, actor = "Sếp") {
  if (!UPLOADABLE_AGENTS[agentKey]) throw new AppError("BAD_AGENT", `Agent "${agentKey}" chưa nhận skill tải lên`, 400);
  const files = normaliseSkillFiles(input.files);
  const main = files.find((f) => f.path === "SKILL.md")!;
  const fm = parseFrontmatter(main.content);
  const fileBase = String(input.files[0]?.path ?? "").replace(/\\/g, "/").split("/").filter(Boolean)[0]?.replace(/\.[^.]+$/, "");
  const slug = slugifySkill(fm.meta.name || input.name || fileBase || "");
  if (slug.length < 3) throw new AppError("NO_NAME", "Đặt tên skill (ít nhất 3 ký tự) — ghi trong dòng name: của SKILL.md hoặc nhập vào ô Tên skill", 400);
  const cur = q.get<Row>("SELECT source_path FROM skill WHERE biz_id = ? AND key = ?", bizId, slug);
  if (existsSync(join(SKILLS_DIR, slug)) || TEAM.some((t) => t.employee === slug || (t.extraSkills ?? []).includes(slug)) || slug === DNA_SKILL || slug === DEPT_SKILL || (cur && !isCustomSkillPath(cur.source_path)))
    throw new AppError("SKILL_NAME_TAKEN", `Tên "${slug}" trùng skill có sẵn của hệ thống — đổi tên khác cho skill của Sếp`, 409);
  // Tệp chính luôn có frontmatter hợp lệ (name = tên thư mục) để skill dùng được cả trong Claude Code.
  if (!fm.meta.name || !fm.meta.description) {
    const body = fm.body || main.content;
    main.content = `---\nname: ${slug}\ndescription: ${(fm.meta.description || describeSkillBody(body)).replace(/\n/g, " ")}\n---\n\n${body}\n`;
  } else if (slugifySkill(fm.meta.name) !== fm.meta.name) main.content = main.content.replace(/^(---\n[\s\S]*?\bname:\s*).*$/m, `$1${slug}`);
  const dir = join(customSkillsDir(), agentKey, slug);
  rmSync(dir, { recursive: true, force: true }); // tải lại = thay toàn bộ (tài liệu cũ không còn thì biến mất)
  for (const f of files) {
    const abs = resolve(dir, f.path);
    if (!sameFolder(abs, dir)) throw new AppError("BAD_PATH", `Đường dẫn không hợp lệ: ${f.path}`, 400);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, f.content);
  }
  const res = registerCustomSkill(bizId, agentKey, slug)!;
  audit(bizId, actor, "skill.uploaded", undefined, { agent: agentKey, key: slug, action: res.action, version: res.version, files: files.length });
  return res;
}

export function deleteCustomSkill(bizId: string, agentKey: string, key: string, actor = "Sếp") {
  if (!UPLOADABLE_AGENTS[agentKey] || !/^[a-z0-9-]+$/.test(key)) throw new AppError("BAD_AGENT", "Không xoá được skill này", 400);
  const dir = join(customSkillsDir(), agentKey, key);
  if (!existsSync(dir)) throw new AppError("NOT_CUSTOM", "Chỉ xoá được skill do Sếp tải lên (skill có sẵn của hệ thống thì tắt công tắc)", 400);
  rmSync(dir, { recursive: true, force: true });
  q.run("DELETE FROM agent_skill WHERE biz_id = ? AND skill_key = ? AND agent_key = ?", bizId, key, agentKey);
  if (!q.get("SELECT id FROM agent_skill WHERE biz_id = ? AND skill_key = ?", bizId, key)) q.run("DELETE FROM skill WHERE biz_id = ? AND key = ?", bizId, key);
  audit(bizId, actor, "skill.deleted", undefined, { agent: agentKey, key });
}

/** Quét data/skills-custom và nạp mọi thay đổi (sửa tay file, copy thư mục skill vào) — gọi khi đồng bộ và đầu mỗi lượt edit. */
export function refreshCustomSkills(bizId: string) {
  const out = { added: [] as string[], updated: [] as string[], unchanged: [] as string[] };
  for (const agentKey of Object.keys(UPLOADABLE_AGENTS)) {
    const root = join(customSkillsDir(), agentKey);
    let names: string[] = [];
    try { names = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory() && /^[a-z0-9-]+$/.test(d)); } catch { continue; }
    for (const slug of names) {
      const r = registerCustomSkill(bizId, agentKey, slug);
      if (r) (r.action === "added" ? out.added : r.action === "updated" ? out.updated : out.unchanged).push(slug);
    }
  }
  return out;
}

/**
 * Nạp riêng 1 skill (và gắn vào agent của nó) mà không đụng skill khác — cho skill mới ra sau khi doanh nghiệp đã đồng bộ, để bản cập nhật
 * chạy được ngay mà không phải bấm "Đồng bộ lại" (việc đó sẽ cập nhật cả những skill Sếp chưa muốn đổi). Trả false khi skill không có trong
 * TEAM hoặc thiếu thư mục. Binding đã có (kể cả đã tắt) được giữ nguyên.
 */
export function ensureSkill(bizId: string, key: string): boolean {
  const member = TEAM.find((t) => (t.extraSkills ?? []).includes(key) || (t.employee ? staffSkills(t.employee) : []).includes(key));
  const skill = readSkillDir(key);
  if (!member || !skill) return false;
  upsert(bizId, key, "skill", member.label, skill);
  const i = [...(member.employee ? staffSkills(member.employee) : []), ...(member.extraSkills ?? [])].indexOf(key);
  for (const a of member.agents) bind(bizId, a, key, "playbook", 10 + i);
  return true;
}

/**
 * Bản cài cũ (đã đồng bộ skill trước khi có agent mới): nạp riêng các skill của MỘT agent + skill Sếp tải lên, không đụng skill khác.
 * Khác ensureSkill ở chỗ gắn vào đúng nhóm có agent đó (một skill như news-to-video nằm ở nhiều nhóm).
 */
export function ensureAgentSkills(bizId: string, agentKey: string): number {
  let n = 0;
  for (const member of TEAM.filter((t) => t.agents.includes(agentKey))) {
    const keys = [...(member.employee ? staffSkills(member.employee) : []), ...(member.extraSkills ?? [])];
    keys.forEach((key, i) => {
      const s = readSkillDir(key);
      if (!s) return;
      upsert(bizId, key, "skill", member.label, s);
      bind(bizId, agentKey, key, "playbook", 10 + i);
      n++;
    });
  }
  refreshCustomSkills(bizId);
  return n;
}

// ---------------- Prompt assembly ----------------
const WRAPPER = [
  "Các khối dưới đây là DNA, vai trò và SKILL của phòng Marketing AI của doanh nghiệp (xuất từ Claude Code).",
  "Áp dụng đúng phương pháp, công thức, tiêu chí chấm và luật giọng/claim trong đó.",
  "BỎ QUA các bước dành cho phiên làm việc tương tác: hỏi lại người dùng, đọc/ghi file, tạo thư mục, gọi Skill/Agent/tool, xuất file HTML/DOCX/Excel, báo cáo trong chat.",
  "Mọi đường dẫn file được nhắc tới đã được nạp sẵn nội dung ở đây. Đầu ra LUÔN là JSON đúng schema của hệ thống.",
  "Ví dụ, tên thương hiệu, sản phẩm, số liệu trong skill chỉ là MẪU: luôn thay bằng thông tin trong DNA của doanh nghiệp đang dùng. Nếu skill mâu thuẫn DNA thì theo DNA.",
].join("\n");

/** Lời dặn cho agent CÓ CÔNG CỤ (Claude CLI dựng video): khác WRAPPER ở chỗ được đọc/ghi file, chạy lệnh và theo quy trình của skill. */
const WRAPPER_AGENT = [
  "Các khối dưới đây là SKILL EDIT VIDEO của doanh nghiệp (do Sếp tải lên hoặc có sẵn trong hệ thống). Đó là PHONG CÁCH, CONCEPT, HIỆU ỨNG và QUY TẮC DỰNG mà Sếp muốn: tuân theo đúng.",
  "Skill do Sếp tải lên (ghi source=\"sếp tải lên\") được ƯU TIÊN hơn skill có sẵn khi hai bên khác nhau. Skill viết cho phiên Claude Code tương tác: BỎ QUA bước hỏi lại người dùng (không có người để hỏi) — tự quyết theo skill rồi ghi vào notes.",
  "Tài liệu kèm của skill KHÔNG được nhúng sẵn: khi skill nhắc tới tệp/thư mục (rules/…, references/…, templates/…) hãy Read đúng đường dẫn đầy đủ ghi ở mục \"Tài liệu kèm\" của skill đó.",
  "Mọi ví dụ thương hiệu / số liệu trong skill chỉ là MẪU — dùng thông tin thật trong yêu cầu của Sếp.",
].join("\n");

/**
 * Tài liệu kèm của skill (không phải DNA) chỉ được nạp khi còn chỗ và theo thứ tự tên tệp — nên tài liệu quan trọng có thể bị bỏ trong khi
 * tài liệu phụ lại được nạp (agent Ads từng nhận api_calls.md + copywriting-fb.md nhưng thiếu metrics-guide.md và report_template.md).
 * REF_FIRST: nạp trước, theo thứ tự này. REF_SKIP: không nạp — chỉ phục vụ bước gọi API / tool mà WRAPPER dặn bỏ qua.
 */
const REF_FIRST: Record<string, string[]> = {
  "facebook-ads-expert": ["references/metrics-guide.md", "references/campaign-structure.md"],
  toiuuquangcao: ["references/report_template.md", "references/breakdown_effect.md"],
};
// seo-geo-da-nganh: SKILL.md đã đủ luật; cẩm nang kèm chỉ để đọc khi cần (chế độ agent) — không nhúng vào mỗi lượt viết/chấm để tiết kiệm token.
const REF_SKIP: Record<string, string[]> = { toiuuquangcao: ["references/api_calls.md"], "seo-geo-da-nganh": ["references/cam-nang-seo-geo.md"] };
export function orderedRefs<T extends { path: string }>(skillKey: string, refs: T[]): T[] {
  const first = REF_FIRST[skillKey] ?? [];
  const skip = new Set(REF_SKIP[skillKey] ?? []);
  const rank = (p: string) => { const i = first.indexOf(p.replace(/\\/g, "/")); return i < 0 ? first.length : i; };
  return refs.filter((r) => !skip.has(r.path.replace(/\\/g, "/"))).map((r, i) => ({ r, i })).sort((a, b) => rank(a.r.path) - rank(b.r.path) || a.i - b.i).map((x) => x.r);
}

export interface PlaybookPart { key: string; role: string; version: number; chars: number; truncated: boolean; /** Thư mục skill trên đĩa (chế độ agent). */ dir?: string; custom?: boolean }
export interface PlaybookOptions {
  /** Agent có công cụ (CLI): lời dặn WRAPPER_AGENT, KHÔNG nhúng tài liệu kèm mà liệt kê đường dẫn để agent tự đọc. */
  agent?: boolean;
  /** Chỉ nạp các skill playbook này (key); DNA / vai trò vẫn nạp. */
  only?: string[];
  /** Dùng DNA đang hiệu lực cho sản phẩm, bỏ bản DNA thương hiệu tĩnh có danh mục cũ. */
  skipBrandDna?: boolean;
}

/**
 * Skill viết riêng cho hệ sinh thái TAKI / Nguyễn Tất Kiểm: hotline, link, khóa học, kịch bản bán khóa AI, kênh và quy trình SEO của TAKI.
 * Skill được đồng bộ cho mọi doanh nghiệp nên doanh nghiệp khác (vd REMIN.AI) từng nhận cả hotline / link TAKI → Kiểm duyệt báo
 * "vi phạm DNA" khi bài dùng đúng số trong DNA riêng. Doanh nghiệp không phải TAKI KHÔNG nạp các skill này: DNA riêng (dna_profile)
 * là nguồn sự thật. Goal chọn đích danh skill (opts.only) vẫn được nạp. Ghi đè: biz.settings.takiSkills = true / false.
 */
export const TAKI_ONLY_SKILLS = new Set([
  DNA_SKILL, "abs-sales-agent", "lead-qualifier-taki", "objection-handler-ai-sales", "telesales-ai-chu-doanh-nghiep", "lead-hunter-qualifier",
  "follow-up-sequence-abs", "taki-landing-builder", "prompt-card-carousel", "ai-content-planner", "taki-seo-workflow", "taki-vn-blog-ai",
  "ntk-blog-ai", "ntk-seo-writer", "seo-blog-workflow", "taki-life-dao-ly-video", "taki-daily-dao-ly-video", "taki-dao-kinh-doanh-video",
  "taki-cafe-lai-xe-dao-ly-video",
]);

/** Doanh nghiệp thuộc hệ sinh thái TAKI (được nạp skill riêng TAKI): theo cài đặt, không có thì theo tên doanh nghiệp / DNA. */
export function isTakiBiz(bizId: string): boolean {
  try {
    const flag = (bizSettings(bizId) as unknown as { takiSkills?: boolean }).takiSkills;
    if (typeof flag === "boolean") return flag;
  } catch { /* chưa có cài đặt */ }
  const name = q.scalar<string>("SELECT name FROM biz WHERE id = ?", bizId) ?? "";
  const c = (activeDna(bizId)?.data as Row | undefined)?.company ?? {};
  return /\btaki\b|nguyễn tất kiểm/i.test([name, c.name, c.brand, c.legal].filter(Boolean).join(" "));
}

export function agentPlaybook(bizId: string, agentKey: string, opts: PlaybookOptions = {}): { text: string; parts: PlaybookPart[] } {
  const taki = isTakiBiz(bizId);
  const rows = q.all<Row>(
    `SELECT b.role, b.priority, s.key, s.name, s.body, s.refs, s.version, s.source_path FROM agent_skill b JOIN skill s ON s.biz_id = b.biz_id AND s.key = b.skill_key
     WHERE b.biz_id = ? AND b.agent_key = ? AND b.enabled = 1 AND s.status = 'active' ORDER BY b.priority, s.key`, bizId, agentKey)
    .filter((r) => !(opts.skipBrandDna && r.key === DNA_SKILL) && (!opts.only || r.role !== "playbook" || opts.only.includes(r.key)))
    .filter((r) => taki || !TAKI_ONLY_SKILLS.has(r.key) || opts.only?.includes(r.key));
  if (!rows.length) return { text: "", parts: [] };
  let budget = BUDGET[agentKey] ?? BUDGET.default;
  const parts: PlaybookPart[] = [];
  const blocks: string[] = [opts.agent ? WRAPPER_AGENT : WRAPPER];
  for (const r of rows) {
    const title = r.role === "dna" ? `DNA · ${r.name}` : r.role === "persona" ? `VAI TRÒ · ${r.name}` : `SKILL · ${r.name}`;
    let text = r.body as string;
    const refs = (r.refs as { path: string; size?: number; content: string }[]) ?? [];
    const dir = r.source_path ? dirname(String(r.source_path)) : undefined;
    const custom = isCustomSkillPath(r.source_path);
    if (opts.agent) {
      if (dir) text = `Thư mục skill trên máy (thay cho mọi chỗ ghi "<thư mục skill>"): ${dir}\n\n${text}`;
      if (dir && refs.length) text += `\n\n## Tài liệu kèm (Read khi cần) — thư mục ${dir}\n${refs.map((x) => `- ${join(dir, x.path)} (${x.size ?? x.content.length} ký tự)`).join("\n")}`;
    } else {
      // DNA references are always wanted; other skills' references only while budget is generous.
      for (const ref of r.role === "dna" ? refs : orderedRefs(String(r.key), refs)) {
        const wanted = r.role === "dna" ? !DNA_REFS[agentKey] || DNA_REFS[agentKey].includes(ref.path.replace(/\\/g, "/")) : text.length + ref.content.length < budget * 0.3;
        if (wanted) text += `\n\n### [${ref.path}]\n${ref.content}`;
      }
    }
    const truncated = text.length > budget;
    if (budget <= 400) { parts.push({ key: r.key, role: r.role, version: r.version, chars: 0, truncated: true, dir, custom }); continue; }
    const piece = truncated ? `${text.slice(0, budget - 200)}\n…(đã rút gọn vì giới hạn ngữ cảnh)` : text;
    blocks.push(`<${r.role} key="${r.key}" v="${r.version}"${custom ? ' source="sếp tải lên"' : ""}>\n# ${title}\n${piece}\n</${r.role}>`);
    budget -= piece.length;
    parts.push({ key: r.key, role: r.role, version: r.version, chars: piece.length, truncated, dir, custom });
  }
  return { text: blocks.join("\n\n"), parts };
}

export function listSkills(bizId: string) {
  const skills = q.all<Row>("SELECT id, key, kind, name, description, grp, version, size, hash, source_path, synced_at, status, json_array_length(refs) refs_count FROM skill WHERE biz_id = ? ORDER BY kind, grp, key", bizId)
    .map((s): Row => ({ ...s, custom: isCustomSkillPath(s.source_path) }));
  const bindings = q.all<Row>("SELECT agent_key, skill_key, role, priority, enabled FROM agent_skill WHERE biz_id = ? ORDER BY agent_key, priority", bizId);
  return { skills, bindings, team: TEAM.map((t) => ({ ...t, skills: [...(t.employee ? staffSkills(t.employee) : []), ...(t.extraSkills ?? [])] })), skillsDir: SKILLS_DIR, agentsDir: AGENTS_DIR, customDir: customSkillsDir(), uploadable: UPLOADABLE_AGENTS, budget: BUDGET };
}
