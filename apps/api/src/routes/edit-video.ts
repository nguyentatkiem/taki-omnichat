import type { FastifyInstance } from "fastify";
import { createReadStream, statSync } from "node:fs";
import { basename } from "node:path";
import { z } from "zod";
import {
  addMusic, deleteMusic, musicLibrary, musicTrack, setEditMusic,
  cancelEditSession, editSessionView, editVersionFile, editVideoStatus, editorSkills, finalizeEditSession, flowVideosForEdit, listEditSessions, sendEditCommand, startEditSession, stopEditPass,
} from "@dotaka/orchestrator";
import { currentBizId, routes } from "../http.ts";

/**
 * Edit video AI (Remotion) — tách khỏi Sản xuất video Flow: phiên edit theo skill, ô chat lệnh, các phiên bản, gửi duyệt.
 * Skill do Sếp tải lên đi qua /v1/skills/upload (routes/skills.ts) và hiện ở đây qua /v1/edit-video/skills.
 */
export function editVideoRoutes(app: FastifyInstance) {
  const r = routes(app);
  r.get("/v1/edit-video/status", ({ bizId }) => editVideoStatus(bizId));
  r.get("/v1/edit-video/skills", ({ bizId }) => editorSkills(bizId));
  r.get("/v1/edit-video/flow-videos", ({ bizId }) => flowVideosForEdit(bizId));
  r.get("/v1/edit-video/sessions", ({ bizId }) => listEditSessions(bizId));
  r.post("/v1/edit-video/sessions", ({ bizId, body, actor }) => startEditSession(bizId, body, actor));
  r.get("/v1/edit-video/sessions/:id", ({ bizId, params }) => editSessionView(bizId, params.id));
  r.post("/v1/edit-video/sessions/:id/command", ({ bizId, params, body, actor }) => {
    const p = z.object({ text: z.string().max(2500) }).parse(body);
    return sendEditCommand(bizId, params.id, p.text, actor);
  });
  // Đổi nhạc nền giữa phiên → tự xếp 1 lượt sửa để dựng lại với nhạc mới.
  r.post("/v1/edit-video/sessions/:id/music", ({ bizId, params, body, actor }) => {
    const p = z.object({ mode: z.enum(["auto", "none", "pick"]), trackId: z.string().max(200).optional() }).parse(body);
    return setEditMusic(bizId, params.id, p, actor);
  });
  r.post("/v1/edit-video/sessions/:id/stop", ({ bizId, params, actor }) => stopEditPass(bizId, params.id, actor));
  r.post("/v1/edit-video/sessions/:id/cancel", ({ bizId, params, actor }) => cancelEditSession(bizId, params.id, actor));
  r.post("/v1/edit-video/sessions/:id/finalize", ({ bizId, params, body, actor }) => {
    const p = z.object({ version: z.number().int().min(1).optional() }).parse(body ?? {});
    return finalizeEditSession(bizId, params.id, p.version, actor);
  });

  // ---- Thư viện nhạc nền: nhạc Sếp tải lên (qua /v1/uploads/stream) + nhạc có sẵn của hệ thống ----
  r.get("/v1/edit-video/music", () => musicLibrary().map(({ path: _p, ...t }) => ({ ...t, url: `/v1/edit-video/music/${encodeURIComponent(t.id)}/file` })));
  r.post("/v1/edit-video/music", ({ bizId, body, actor }) => {
    const p = z.object({ path: z.string().min(3), name: z.string().max(80).optional(), mood: z.string().max(200).optional() }).parse(body);
    const { path: _p, ...t } = addMusic(bizId, p, actor);
    return { ...t, url: `/v1/edit-video/music/${encodeURIComponent(t.id)}/file` };
  });
  r.del("/v1/edit-video/music/:id", ({ bizId, params, actor }) => { deleteMusic(bizId, params.id, actor); return { ok: true }; });
  app.get("/v1/edit-video/music/:id/file", async (req, reply) => {
    const t = musicTrack(String((req.params as { id: string }).id));
    const ext = t.path.split(".").pop()!.toLowerCase();
    reply.type(ext === "mp3" ? "audio/mpeg" : ext === "wav" ? "audio/wav" : "audio/mp4").header("accept-ranges", "bytes");
    return reply.send(createReadStream(t.path));
  });

  // Phát từng phiên bản (HTTP Range để <video> tua được); cookie taki_biz mang doanh nghiệp đang chọn.
  app.get("/v1/edit-video/sessions/:id/video/:n", async (req, reply) => {
    const { id, n } = req.params as { id: string; n: string };
    const file = editVersionFile(currentBizId(req), id, Number(n));
    const size = statSync(file).size;
    reply.header("accept-ranges", "bytes").type("video/mp4");
    if ((req.query as Record<string, unknown>).download) reply.header("content-disposition", `attachment; filename="${basename(file)}"`);
    const range = req.headers.range;
    if (range) {
      const [s, e] = range.replace("bytes=", "").split("-");
      const start = Number(s);
      const end = e ? Number(e) : size - 1;
      reply.status(206).header("content-range", `bytes ${start}-${end}/${size}`).header("content-length", end - start + 1);
      return reply.send(createReadStream(file, { start, end }));
    }
    reply.header("content-length", size);
    return reply.send(createReadStream(file));
  });
}
