// 契约测试：中心托管（代理）模式的运行态推导。
//
// 宿主在加载本应用前注入 `window.__WIST_GATEWAY_CONSOLE__`；没注入时按
// `/gateways/<id>/console/...` 路径自动推导。这里钉住几件容易改坏的事：
//   1. 无 window / 无配置 = 直连模式（前缀不改写、不发代理头）；
//   2. 路径自动推导：`apiProxyPrefix` / `basePath` / `consoleGatewayId` 自洽且保留编码；
//   3. 显式注入优先（含尾斜杠归整 / 自定义 centerTokenStorageKey / centerReturnPath）；
//   4. 中心 token 只从 sessionStorage 读取并 trim；空白等于没有。
//
// Usage: npm run test:console-mode

import {
  centerAdminToken,
  centerReturnPath,
  consoleBasePath,
  consoleGatewayId,
  isConsoleProxyMode,
  resolveApiPath,
} from "../src/consoleMode";

type FakeWindow = {
  __WIST_GATEWAY_CONSOLE__?: Record<string, string>;
  location?: { pathname?: string };
  sessionStorage?: {
    getItem: (key: string) => string | null;
  };
};

const globals = globalThis as unknown as { window?: FakeWindow };

function setWindow(value: FakeWindow | undefined): void {
  if (value === undefined) {
    delete globals.window;
  } else {
    globals.window = value;
  }
}

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(`FAIL: ${message}`);
}

// ① 无 window：全部安全降级为直连模式。
setWindow(undefined);
check(!isConsoleProxyMode(), "无 window 时不应进入代理模式");
check(resolveApiPath("/api/v1/admin/agents") === "/api/v1/admin/agents", "无 window 时不改写 API 路径");
check(consoleBasePath() === undefined, "无 window 时 basePath 应为空");
check(consoleGatewayId() === null, "无 window 时 gatewayId 应为空");
check(centerReturnPath() === null, "无 window 时 returnPath 应为空");
check(centerAdminToken() === null, "无 window 时中心 token 应为空");

// ② 按 /gateways/<id>/console 路径自动推导代理模式。
const storage = new Map<string, string>();
const store = {
  getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
};
setWindow({
  location: { pathname: "/gateways/gw-001/console/gwlinkd" },
  sessionStorage: store,
});
check(isConsoleProxyMode(), "console 路径应进入代理模式");
check(
  resolveApiPath("/api/v1/admin/agents") ===
    "/api/v1/admin/gateways/gw-001/proxy/api/v1/admin/agents",
  "API 路径应映射到中心代理前缀",
);
check(
  resolveApiPath("/health") === "/health",
  "非 /api/ 路径不应被代理前缀改写",
);
check(consoleGatewayId() === "gw-001", "consoleGatewayId 应从路径推导");
check(consoleBasePath() === "/gateways/gw-001/console", "basePath 应带前导斜杠且去掉尾斜杠");
check(centerReturnPath() === "/gateways/gw-001", "默认返回路径应为网关详情页");
storage.clear();
storage.set("warpInsightCenterApiToken", "  center-tok  ");
check(centerAdminToken() === "center-tok", "中心 token 应从 sessionStorage 读取并 trim");
storage.set("warpInsightCenterApiToken", "   ");
check(centerAdminToken() === null, "空白的中心 token 等于没有");

// ③ 路径里的编码：gatewayId 解码展示，代理前缀重新编码。
setWindow({
  location: { pathname: "/gateways/gw%20001/console" },
  sessionStorage: store,
});
check(consoleGatewayId() === "gw 001", "gatewayId 应解码");
check(
  resolveApiPath("/api/v1/version") ===
    "/api/v1/admin/gateways/gw%20001/proxy/api/v1/version",
  "代理前缀里的 gatewayId 应重新编码",
);

// ④ 显式注入优先（尾斜杠归整 / 自定义 storage key / 自定义返回路径）。
storage.set("custom-center-key", "custom-token");
setWindow({
  __WIST_GATEWAY_CONSOLE__: {
    basePath: "/mounted/console/",
    apiProxyPrefix: "/proxy/root/",
    centerTokenStorageKey: "custom-center-key",
    centerReturnPath: "/custom/back",
  },
  location: { pathname: "/gateways/gw-001/console" },
  sessionStorage: store,
});
check(isConsoleProxyMode(), "显式 apiProxyPrefix 应进入代理模式");
check(consoleBasePath() === "/mounted/console", "显式 basePath 应归整（去掉尾斜杠）");
check(
  resolveApiPath("/api/v1/admin/agents") ===
    "/proxy/root/api/v1/admin/agents",
  "显式 apiProxyPrefix 去掉尾斜杠后拼接",
);
check(centerReturnPath() === "/custom/back", "显式 centerReturnPath 优先");
check(
  centerAdminToken() === "custom-token",
  "显式 centerTokenStorageKey 应被使用",
);

console.log("console mode contract test passed");
