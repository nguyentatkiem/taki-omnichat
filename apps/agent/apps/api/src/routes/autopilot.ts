import type { FastifyInstance } from "fastify";
import { activeDna, bizSettings, isKilled, q, type Row } from "@dotaka/db";
import { effectiveProvider } from "@dotaka/llm-gateway";
import {
  AUTOPILOT_PLATFORMS, PLATFORM_NAME, autopilotViralStatus, syncAutopilotViews, autopilotAllocation, autopilotLanes, channelPositioning, autopilotNextTick, autopilotPipeline, autopilotSettings, autopilotState, autopilotTick,
  assertAutopilotEnabled, dnaProducts, pipelineCoverage, publishChannelFor, publishRoute, rotationProducts, routeReason, saveAutopilotSettings, setAutopilotEnabled, openRotationBlockNow,
  flowProviderIssue, flowSettings, resetAutopilotCampaigns, seoSiteChannels, seoWeek, telegramAssistantStatus, videoAiStatus, type AutopilotSettings,
} from "@dotaka/orchestrator";
import { AppError } from "@dotaka/shared";
import { routes } from "../http.ts";

/**
 * Trang "Lái tự động": cấu hình 1 lần → hệ thống tự giữ đủ nội dung (packages/orchestrator/src/autopilot.ts).
 * Bật khi còn điều kiện bắt buộc chưa xong → 400 kèm danh sách việc cần làm (tiếng Việt, có link sửa).
 */
export type PrereqItem = { key: string; title: string; status: "ok" | "warn" | "fail"; detail: string; action?: { label: string; href: string } };
const REQUIRED_AGENTS: [string, string][] = [["brief", "Chuẩn hóa brief"], ["strategy", "Kế hoạch nội dung"], ["content", "Viết bài"], ["video_script", "Kịch bản video"]];

/** Điều kiện để lái tự động chạy THẬT. fail = chặn bật; warn = chạy được nhưng thiếu một phần. Chỉ đọc. */
export async function autopilotPrerequisites(bizId: string, s: AutopilotSettings = autopilotSettings(bizId)): Promise<PrereqItem[]> {
  const out: PrereqItem[] = [];
  const add = (i: PrereqItem) => out.push(i);

  const llm = effectiveProvider(bizId);
  const BRAIN: Record<string, string> = { claude_cli: "Tài khoản Claude (Claude Code CLI)", codex_cli: "ChatGPT (Codex CLI)", grok_cli: "Grok Bot (Grok CLI)", antigravity_cli: "Google Antigravity (agy)" };
  // Provider được chọn mà chưa cài / chưa đăng nhập (ready === false) cũng KHÔNG chạy thật: trước đây chỉ chặn chế độ mô phỏng nên vẫn bật được.
  add(llm.provider === "sandbox" || llm.ready === false
    ? { key: "llm", title: "AI chính (bộ não) chạy thật", status: "fail", detail: llm.reason ?? "Đang ở chế độ mô phỏng, nội dung sẽ không phải bài thật", action: { label: "Mở Cài đặt", href: "/settings" } }
    : { key: "llm", title: "AI chính (bộ não) chạy thật", status: "ok", detail: BRAIN[llm.provider] ?? llm.provider });

  const dna = activeDna(bizId);
  add(dna ? { key: "dna", title: "DNA thương hiệu", status: "ok", detail: `Phiên bản ${dna.version} đang hiệu lực` }
    : { key: "dna", title: "DNA thương hiệu", status: "fail", detail: "Chưa có DNA đang hiệu lực", action: { label: "Nạp DNA", href: "/dna" } });

  const all = dnaProducts(bizId);
  const rot = rotationProducts(bizId, s);
  const missing = s.products.filter((k) => !rot.some((p) => p.key === k));
  add(!rot.length
    ? { key: "products", title: "Khóa học / sản phẩm để xoay vòng", status: "fail", detail: all.length ? "Các khóa học đã chọn không còn trong DNA" : "DNA chưa có khóa học / sản phẩm nào", action: { label: "Thêm vào DNA", href: "/dna" } }
    : missing.length
      ? { key: "products", title: "Khóa học / sản phẩm để xoay vòng", status: "warn", detail: `${rot.length} khóa sẵn sàng · ${missing.length} khóa đã chọn không còn trong DNA — sẽ bỏ qua` }
      : { key: "products", title: "Khóa học / sản phẩm để xoay vòng", status: "ok", detail: rot.map((p) => p.name).join(", ") });

  // Kênh đăng chính của từng nền tảng: đăng được thật (API) hoặc Chrome đã sẵn sàng — không bao giờ mô phỏng.
  if (!s.platforms.length) add({ key: "platforms", title: "Nền tảng đăng", status: "fail", detail: "Chưa chọn nền tảng nào", action: { label: "Chọn nền tảng bên dưới", href: "/autopilot#settings" } });
  for (const { platform } of s.platforms) {
    const name = PLATFORM_NAME[platform];
    const ch = publishChannelFor(bizId, platform); // đúng kênh sẽ đăng (kênh đăng chính trước)
    if (!ch) { add({ key: `channel_${platform}`, title: `Kênh đăng ${name}`, status: "fail", detail: `Chưa có kênh ${name} nào để đăng`, action: { label: "Thêm kênh đăng", href: "/channels" } }); continue; }
    const route = publishRoute(ch);
    add(route === "none"
      ? { key: `channel_${platform}`, title: `Kênh đăng ${name}`, status: "fail", detail: `${ch.name}: ${routeReason(ch)} — bài duyệt xong sẽ không lên ${name} thật`, action: { label: "Thiết lập kênh đăng", href: "/channels" } }
      : { key: `channel_${platform}`, title: `Kênh đăng ${name}`, status: "ok", detail: `${ch.name} — ${routeReason(ch)}` });
  }

  // Kênh vệ tinh: đăng được thật + đã có định vị (chưa có thì chỉ viết theo DNA, dễ na ná kênh chính).
  for (const lane of autopilotLanes(bizId, s).filter((l) => l.channelId)) {
    const ch = q.get<Row>("SELECT * FROM channel WHERE id = ?", lane.channelId)!;
    const route = publishRoute(ch);
    const pos = channelPositioning(ch.id);
    const key = `satellite_${ch.id}`, title = `Kênh vệ tinh ${lane.name} (${PLATFORM_NAME[lane.platform]})`;
    if (route === "none") add({ key, title, status: "fail", detail: `${routeReason(ch)} — bài của kênh này sẽ không lên thật`, action: { label: "Thiết lập kênh đăng", href: "/channels" } });
    else if (!pos.positioning && !pos.audience && !pos.voice) add({ key, title, status: "warn", detail: "Chưa có định vị — kịch bản chỉ theo DNA. Quét định vị ở trang Kênh đăng để kênh có giọng riêng", action: { label: "Quét định vị kênh", href: "/channels" } });
    else add({ key, title, status: "ok", detail: `Theo định vị kênh + DNA${pos.topics.length ? ` · ${pos.topics.length} chủ đề chờ` : ""}` });
  }

  for (const x of s.seoSites.filter((x) => x.perWeek > 0)) {
    const chs = seoSiteChannels(bizId, x.site);
    add(chs.length
      ? { key: `seo:${x.site}`, title: `Bài SEO ${x.site}`, status: "ok", detail: `${x.perWeek} bài/tuần · đăng lên ${chs.map((c) => c.name).join(", ")}${x.skills.length ? ` · skill ${x.skills.join(", ")}` : ""}` }
      : { key: `seo:${x.site}`, title: `Bài SEO ${x.site}`, status: "warn", detail: `${x.perWeek} bài/tuần · chưa nối WordPress của ${x.site}: bài duyệt xong nằm ở "Đăng thủ công" (tải gói .zip)`, action: { label: "Nối website", href: "/channels" } });
  }

  const off = REQUIRED_AGENTS.filter(([k]) => !q.get<Row>("SELECT enabled FROM agent_config WHERE biz_id = ? AND agent_key = ? AND enabled = 1", bizId, k));
  add(off.length
    ? { key: "agents", title: "Agent của chuỗi nội dung", status: "fail", detail: `Đang tắt: ${off.map(([, l]) => l).join(", ")}`, action: { label: "Bật agent", href: "/agents" } }
    : { key: "agents", title: "Agent của chuỗi nội dung", status: "ok", detail: "Brief, kế hoạch, viết bài, kịch bản đều bật" });

  add(isKilled(bizId, "publish")
    ? { key: "kill_switch", title: "Dừng khẩn cấp đăng bài", status: "fail", detail: "Đang DỪNG đăng bài — mở lại trước khi bật lái tự động", action: { label: "Mở Cài đặt", href: "/settings" } }
    : { key: "kill_switch", title: "Dừng khẩn cấp đăng bài", status: "ok", detail: "Không dừng" });

  add(s.approvalGate
    ? { key: "gate", title: "Cổng duyệt đăng", status: "ok", detail: "Mọi bài / kịch bản của lái tự động chờ Sếp duyệt trước khi đăng" }
    : { key: "gate", title: "Cổng duyệt đăng", status: "warn", detail: "Đã tắt — bài đạt chấm điểm có thể tự đăng theo mức tự chủ của agent viết bài", action: { label: "Bật lại bên dưới", href: "/autopilot#settings" } });

  const cap = bizSettings(bizId).caps.maxPostsPerDayPerChannel;
  const over = s.platforms.filter((p) => p.postsPerDay > cap);
  if (over.length) add({ key: "cap", title: "Giới hạn bài mỗi ngày", status: "warn", detail: `Cài đặt chỉ cho đăng tối đa ${cap} bài/ngày/kênh — ${over.map((p) => PLATFORM_NAME[p.platform]).join(", ")} chọn nhiều hơn sẽ dời sang hôm sau`, action: { label: "Đổi giới hạn", href: "/settings" } });

  if (s.platforms.some((p) => p.platform === "tiktok") && s.videoMode === "none")
    add({ key: "tiktok_video", title: "TikTok cần video", status: "warn", detail: "TikTok chỉ đăng video — kịch bản TikTok sẽ chờ Sếp tự làm video", action: { label: "Đổi chế độ video", href: "/autopilot#settings" } });
  if (s.videoMode === "flow_auto") {
    const fs = flowSettings(bizId);
    const issue = llm.provider !== "sandbox" && flowProviderIssue(bizId, llm);
    if (issue) add({ key: "video_brain", title: "Kết nối AI cho Video Flow", status: "fail", detail: `${BRAIN[llm.provider] ?? llm.provider} · ${issue}`, action: llm.provider === "codex_cli" && fs.engine === "claude-in-chrome" && llm.ready !== false ? { label: "Mở Sản xuất video", href: "/video-flow" } : { label: "Mở Kết nối AI", href: "/settings" } });
    add(!fs.chromeProfileDir
      ? { key: "video", title: "Tự làm video Flow", status: "warn", detail: "Chưa chọn Chrome đăng nhập Flow — kịch bản sẽ chờ", action: { label: "Mở Sản xuất video", href: "/video-flow" } }
      : { key: "video", title: "Tự làm video Flow", status: "ok", detail: `Kịch bản đã duyệt tự thành video Flow (tốn tín dụng)${fs.avatar ? ` · nhân vật = avatar ${fs.avatar}` : " · chưa đặt avatar Flow, dùng ảnh chân dung tải lên"}` });
  }
  if (s.videoMode === "free_auto") {
    const mp = videoAiStatus().moneyprinter;
    add(!mp.installed
      ? { key: "video", title: "Video tự động (miễn phí)", status: "warn", detail: "Chưa cài máy dựng Video tự động — kịch bản sẽ chờ Sếp bấm làm video", action: { label: "Mở Sản xuất video", href: "/video-flow" } }
      : !mp.pexels.length && !mp.pixabay.length
        ? { key: "video", title: "Video tự động (miễn phí)", status: "warn", detail: "Thiếu khóa Pexels/Pixabay (miễn phí) — Sếp nhập ở Sản xuất video → Công cụ video AI", action: { label: "Mở Sản xuất video", href: "/video-flow" } }
        : { key: "video", title: "Video tự động (miễn phí)", status: "ok", detail: "Sẵn sàng · kịch bản cần người thật / Flow vẫn chờ Sếp bấm (tốn tín dụng)" });
  }
  if (s.notifyTelegram) {
    const tg = await telegramAssistantStatus(bizId).catch(() => null) as Row | null;
    const paired = (tg?.chats ?? []).length;
    add(paired ? { key: "telegram", title: "Báo qua Telegram (Ngân Nguyệt)", status: "ok", detail: `${paired} chat đã ghép nối` }
      : { key: "telegram", title: "Báo qua Telegram (Ngân Nguyệt)", status: "warn", detail: "Chưa ghép nối chat Telegram — sẽ chỉ báo trên web", action: { label: "Ghép nối ở Cài đặt", href: "/settings" } });
  }
  return out;
}

export function autopilotRoutes(app: FastifyInstance) {
  const r = routes(app);

  r.get("/v1/autopilot", ({ bizId }) => {
    const settings = autopilotSettings(bizId);
    return {
      settings, state: autopilotState(bizId), nextTickAt: settings.enabled ? autopilotNextTick(bizId) : null,
      platforms: AUTOPILOT_PLATFORMS,
      coverage: Object.fromEntries(settings.platforms.map((p) => [p.platform, pipelineCoverage(bizId, p.platform, settings)])),
      // Luồng nội dung: kênh chính + từng kênh vệ tinh Sếp chọn, mỗi luồng một độ phủ riêng.
      lanes: autopilotLanes(bizId, settings).map((l) => ({ key: l.key, platform: l.platform, channelId: l.channelId, name: l.name, coverage: pipelineCoverage(bizId, l.platform, settings, undefined, l) })),
      // Kênh chọn được làm vệ tinh, kèm định vị đã có chưa.
      channels: q.all<Row>(`SELECT id, platform, name, meta FROM channel WHERE biz_id = ? AND enabled = 1 AND json_extract(meta, '$.removedAt') IS NULL
          ORDER BY platform, COALESCE(json_extract(meta, '$.isDefault'), 0) DESC, created_at`, bizId)
        .map((c) => { const pos = channelPositioning(c.id); return { id: c.id, platform: c.platform, name: c.name, isDefault: Boolean(c.meta?.isDefault), positioning: pos.positioning || pos.audience || "", topics: pos.topics.length }; }),
      // Bài SEO website: đã lên kế hoạch bao nhiêu bài trong 7 ngày, website đã nối kênh đăng chưa.
      seo: settings.seoSites.map((x) => ({ ...x, week: seoWeek(bizId, x.site), channels: seoSiteChannels(bizId, x.site).map((c) => String(c.name)) })),
      products: dnaProducts(bizId).map((p) => ({ key: p.key, name: p.name, price: p.price ?? null, verified: Boolean(p.verified) })),
      pipeline: autopilotPipeline(bizId),
      // Feedback loop viral theo tầng: lượt xem từng video, video thắng, chuỗi đã mở, chuỗi sắp mở — theo từng kênh.
      viral: autopilotViralStatus(bizId, settings),
      allocation: autopilotAllocation(bizId, settings),
      recent: q.all<Row>(`SELECT g.id, g.title, g.status, g.created_at, json_extract(g.params, '$.autopilot.platform') platform, json_extract(g.params, '$.autopilot.channelId') channel_id,
          (SELECT COUNT(*) FROM content_item ci WHERE ci.goal_id = g.id) items,
          (SELECT COUNT(*) FROM post p JOIN content_item ci ON ci.id = p.content_item_id WHERE ci.goal_id = g.id AND COALESCE(p.simulated, 0) = 0) posts
        FROM goal g WHERE g.biz_id = ? AND json_extract(g.params, '$.autopilot.key') IS NOT NULL ORDER BY g.created_at DESC LIMIT 8`, bizId),
    };
  });
  r.get("/v1/autopilot/prerequisites", async ({ bizId }) => {
    const items = await autopilotPrerequisites(bizId);
    return { items, blockers: items.filter((i) => i.status === "fail").length };
  });
  r.put("/v1/autopilot/settings", ({ bizId, body, actor }) => saveAutopilotSettings(bizId, body, actor));
  r.post("/v1/autopilot/enable", async ({ bizId, actor }) => {
    const items = await autopilotPrerequisites(bizId);
    const blockers = items.filter((i) => i.status === "fail");
    if (blockers.length)
      throw new AppError("AUTOPILOT_BLOCKED", `Chưa bật được lái tự động — còn ${blockers.length} việc cần làm: ${blockers.map((b) => `${b.title} (${b.detail})`).join("; ")}`, 400, { blockers });
    const settings = setAutopilotEnabled(bizId, true, actor);
    const run = await autopilotTick(bizId, { manual: true, actor });
    return { settings, run, warnings: items.filter((i) => i.status === "warn") };
  });
  r.post("/v1/autopilot/pause", ({ bizId, actor }) => ({ settings: setAutopilotEnabled(bizId, false, actor) }));
  // Mở ngay trọn khối định dạng video hiện tại của 1 kênh (vd 10 video lái xe), không chờ chỉ tiêu ngày.
  r.post("/v1/autopilot/channels/:id/open-block", ({ bizId, params, actor }) => openRotationBlockNow(bizId, params.id, actor));
  r.post("/v1/autopilot/run", async ({ bizId, actor }) => {
    assertAutopilotEnabled(bizId);
    return { run: await autopilotTick(bizId, { manual: true, actor }) };
  });
  // Feedback loop viral chạy ngay: đọc lượt xem mới nhất của mọi kênh rồi chạy 1 lượt lái tự động (mở chuỗi nếu có video vượt trội).
  r.post("/v1/autopilot/viral/run", async ({ bizId, actor }) => {
    assertAutopilotEnabled(bizId);
    const views = await syncAutopilotViews(bizId);
    const run = await autopilotTick(bizId, { manual: true, actor });
    return { views, run, viral: autopilotViralStatus(bizId) };
  });
  // Đặt lại: huỷ chiến dịch tự động chưa xong, trần chiến dịch/ngày + chỉ tiêu video hôm nay đếm lại từ 0.
  r.post("/v1/autopilot/reset", ({ bizId, actor }) => resetAutopilotCampaigns(bizId, actor));
}
