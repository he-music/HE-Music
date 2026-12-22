import { createServer, type Server } from "node:http";
import { createPinia } from "pinia";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";

vi.mock("@/utils/env", () => ({ isDev: false }));
vi.mock("@/stores/data", () => ({
  useDataStore: () => ({ token: "", refreshToken: "", userLoginStatus: false }),
}));
vi.mock("@/stores/setting", () => ({
  useSettingStore: vi.fn(() => ({ language: "zh-CN", proxyProtocol: "off" })),
}));
vi.mock("@/utils/authModals", () => ({ openCaptcha: vi.fn(), openUserLogin: vi.fn() }));
vi.mock("@/utils/device", () => ({ getDeviceInfo: vi.fn() }));
vi.mock("@/i18n", () => ({ t: (key: string) => key }));

async function setupHttp(backend: string) {
  vi.stubEnv("VITE_API_URL", backend);
  vi.resetModules();
  const { installHttpInterceptors } = await import("./interceptors");
  onTestFinished(installHttpInterceptors(createPinia()));
}

const servers: Server[] = [];
async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  return `http://127.0.0.1:${address.port}`;
}
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("真实fetch传输仅向后端发送实例Header，拒绝跟随跨域redirect", async () => {
  let externalCalls = 0;
  const external = await listen(
    createServer((_, response) => {
      externalCalls++;
      response.end("unexpected");
    }),
  );
  const received: unknown[] = [];
  const backend = await listen(
    createServer((request, response) => {
      received.push(request.headers["x-client-instance-id"]);
      if (request.url === "/redirect") {
        response.writeHead(302, { Location: `${external}/media` });
        response.end();
      } else {
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify({ list: [] }));
      }
    }),
  );
  vi.stubGlobal("window", { $message: { error: vi.fn() } });
  await setupHttp(backend);
  const { requestHemusic } = await import("./request");
  await expect(requestHemusic({ url: "/v1/platforms" })).resolves.toEqual({ list: [] });
  await expect(requestHemusic({ url: "/redirect" })).rejects.toBeDefined();
  expect(received).toHaveLength(2);
  expect(received[0]).toMatch(/^[!-~]{1,128}$/);
  expect(received[1]).toBe(received[0]);
  expect(externalCalls).toBe(0);
});

it("卸载后重新安装只读取新窗口的设置，失败只提示一次", async () => {
  const backend = await listen(
    createServer((_, response) => {
      response.writeHead(502, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "服务暂不可用" }));
    }),
  );
  const toast = vi.fn();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("window", { $message: { error: toast } });
  vi.stubEnv("VITE_API_URL", backend);
  vi.resetModules();
  const { requestHemusic } = await import("./request");
  const { installHttpInterceptors } = await import("./interceptors");
  const { useSettingStore } = await import("@/stores/setting");
  const uninstall = installHttpInterceptors(createPinia());
  uninstall();
  const pinia = createPinia();
  onTestFinished(installHttpInterceptors(pinia));

  await expect(requestHemusic({ url: "/v1/platforms" })).rejects.toMatchObject({
    response: { status: 502 },
  });
  expect(useSettingStore).toHaveBeenCalledExactlyOnceWith(pinia);
  expect(toast).toHaveBeenCalledExactlyOnceWith("服务暂不可用");
});

it("取址由播放器提示时，真实 fetch 失败不重复弹窗或记录原始响应", async () => {
  const backend = await listen(
    createServer((_, response) => {
      response.writeHead(502, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ message: "synthetic private response" }));
    }),
  );
  const toast = vi.fn();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("window", { $message: { error: toast } });
  await setupHttp(backend);
  const { songUrl } = await import("@/api/song");
  await expect(songUrl("A", "test", 128, "mp3", { skipErrorMessage: true })).rejects.toMatchObject({
    response: { status: 502 },
  });
  expect(toast).not.toHaveBeenCalled();
  expect(log).not.toHaveBeenCalled();
});
