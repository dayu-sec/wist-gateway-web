import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { navSectionOfPath } from "../src/lib/navigation";

// 契约测试：灯塔探测页（/light-probes）四处入口一致，且浏览器**不**直连灯塔控制面。
//
// 灯塔只读面（19501）只在 gateway-stack 的 compose 内网；页面必须经网关管理面代理
// `/api/v1/admin/light/probe-records`（共用 admin token 鉴权）。
//
// Usage: npm run test:light-probes

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const here = dirname(fileURLToPath(import.meta.url));
const read = (relative: string) => readFileSync(join(here, "..", relative), "utf8");

const app = read("src/App.tsx");
const nav = read("src/components/SubsystemAdminTopNavigation.tsx");
const statusBar = read("src/components/AppStatusBar.tsx");
const readme = read("README.md");
const api = read("src/api/admin.ts");
const hooks = read("src/hooks/index.ts");
const page = read("src/components/SubsystemLightProbesPage.tsx");

assert(
  app.includes('path="/light-probes"') &&
    app.includes("<SubsystemLightProbesPage />"),
  "App.tsx 未把 /light-probes 挂到 SubsystemLightProbesPage",
);
assert(nav.includes('to: "/light-probes"'), "侧边栏未指向 /light-probes（灯塔探测没有入口）");
assert(
  statusBar.includes('case "/light-probes"'),
  "面包屑缺少 /light-probes 的 case（会显示「未知页面」）",
);
assert(readme.includes("`/light-probes`"), "README 路由表缺少 /light-probes");
assert(
  api.includes("/api/v1/admin/light/probe-records"),
  "admin.ts 未请求网关管理面代理 /api/v1/admin/light/probe-records",
);
assert(
  !api.includes("/api/v1/admin/probe-records") && !api.includes(":19501"),
  "前端不应直连灯塔控制面（19501 只在 compose 内网，必须经网关代理）",
);
assert(
  hooks.includes("useLightProbeRecords") && hooks.includes("fetchLightProbeRecords"),
  "hooks 缺少 useLightProbeRecords（灯塔探测页没有取数入口）",
);
assert(
  page.includes("useLightProbeRecords") && page.includes("light_probe_records_unavailable"),
  "灯塔探测页未走管理面 hook 或缺少「未集成办公灯塔」的降级提示",
);

console.log("light-probes contract: OK (路由/导航/面包屑/README 一致 + 经网关代理)");

// 灯塔分类必须覆盖灯塔下二级路由（否则进授权页左侧仍显示 agentd 菜单）。
assert(
  navSectionOfPath("/light-probes") === "lighthouse",
  "/light-probes 应归灯塔分类",
);
assert(
  navSectionOfPath("/light-authorizations") === "lighthouse",
  "/light-authorizations 应归灯塔分类",
);
assert(navSectionOfPath("/gwlinkd") === "node", "/gwlinkd 应归节点分类");
assert(
  navSectionOfPath("/discovery-snapshot") === "agentd",
  "/discovery-snapshot 应归 agentd 分类",
);
