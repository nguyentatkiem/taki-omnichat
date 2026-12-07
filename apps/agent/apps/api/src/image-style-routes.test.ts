import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, closeDb, insert, openDb } from "@dotaka/db";
import { errorHandler } from "./http.ts";
import { coreRoutes } from "./routes/core.ts";

/** Cài đặt → Tạo ảnh bằng: phong cách ảnh (chuẩn Nguyễn Tất Kiểm / đơn giản) và logo thật gắn lên ảnh. */
const cwd = process.cwd();
const work = mkdtempSync(join(tmpdir(), "taki-imgstyle-"));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
let app: FastifyInstance;
let bizId: string;

beforeAll(async () => {
  openDb(":memory:");
  process.chdir(work); // data/uploads + data/brand của test nằm trong thư mục tạm
  bizId = insert("biz", { name: "Shop", settings: { ...DEFAULT_SETTINGS, llm: { provider: "sandbox" } } }).id;
  app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  coreRoutes(app);
  await app.ready();
});
afterAll(async () => {
  await app.close();
  closeDb();
  process.chdir(cwd);
  rmSync(work, { recursive: true, force: true });
});

const call = (method: any, url: string, payload?: unknown) => app.inject({ method, url, headers: { "x-biz-id": bizId }, ...(payload ? { payload } : {}) });
const upload = (name: string, data: Buffer = PNG) => { const dir = join(work, "data", "uploads"); mkdirSync(dir, { recursive: true }); const p = join(dir, name); writeFileSync(p, data); return p; };

describe("phong cách ảnh + logo trong Cài đặt", () => {
  it("mặc định là phong cách chuẩn Nguyễn Tất Kiểm, chưa có logo", async () => {
    const s = (await call("GET", "/v1/image-engine")).json();
    expect(s).toMatchObject({ style: "ntk", logo: null });
  });

  it("chuyển sang kiểu đơn giản rồi quay lại; giá trị lạ bị từ chối", async () => {
    expect((await call("PUT", "/v1/settings", { content: { imageStyle: "plain" } })).statusCode).toBe(200);
    expect((await call("GET", "/v1/image-engine")).json().style).toBe("plain");
    expect((await call("PUT", "/v1/settings", { content: { imageStyle: "ntk" } })).statusCode).toBe(200);
    expect((await call("GET", "/v1/image-engine")).json().style).toBe("ntk");
    expect((await call("PUT", "/v1/settings", { content: { imageStyle: "fancy" } })).statusCode).toBe(400);
  });

  it("logo: chỉ nhận ảnh PNG / JPG / WebP đã tải lên; gỡ logo được", async () => {
    const ok = await call("PUT", "/v1/image-logo", { path: upload("logo-taki.png") });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ name: "logo.png", logo: { name: "logo.png" } });
    expect((await call("GET", "/v1/image-engine")).json().logo).toMatchObject({ name: "logo.png", size: PNG.length });

    const outside = join(work, "ngoai.png"); writeFileSync(outside, PNG);
    expect((await call("PUT", "/v1/image-logo", { path: outside })).json()).toMatchObject({ code: "PATH_NOT_ALLOWED" });
    expect((await call("PUT", "/v1/image-logo", { path: upload("gia.png", Buffer.from("không phải ảnh")) })).json()).toMatchObject({ code: "BAD_IMAGE" });
    expect((await call("PUT", "/v1/image-logo", { path: upload("a.gif") })).json()).toMatchObject({ code: "BAD_IMAGE" });
    expect((await call("PUT", "/v1/image-logo", { path: upload("lon.png", Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)])) })).json()).toMatchObject({ code: "BAD_IMAGE", message: expect.stringContaining("3 MB") });
    expect((await call("GET", "/v1/image-engine")).json().logo).toMatchObject({ name: "logo.png" }); // logo cũ còn nguyên sau các lần bị từ chối

    const gone = await call("DELETE", "/v1/image-logo");
    expect(gone.statusCode).toBe(200);
    expect(gone.json().logo).toBeNull();
  });

  it("logo là ảnh đổi đuôi (JPG giả PNG) vẫn nhận theo nội dung thật của tệp", async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);
    const r = await call("PUT", "/v1/image-logo", { path: upload("that.png", jpeg) });
    expect(r.json()).toMatchObject({ name: "logo.jpg" });
    await call("DELETE", "/v1/image-logo");
  });
});
