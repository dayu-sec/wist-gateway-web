import { resolveHubRelease, setAdminApiToken } from "../src/api/admin";
import { parseHubResolveInput } from "../src/lib/hubSource";

// 契约测试：管理面「解析 wist-hub 组件」（安装包录入页一键填充用）。
//
// 锁住：
//   1. POST /api/v1/admin/hub/resolve，Bearer 走 Authorization；
//   2. 请求体字段名：component / version? / target?（空值不发）；
//   3. 响应与 GitHub / COS 解析同形归一化：artifact_url → artifactUrl，
//      sha256 / platform 允许为 null（不是 undefined）；
//   4. 录入框的 `组件[@版本][#target]` 解析规则（含 `组件/版本` 写法与拒绝 URL）。

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

let recorded: Recorded[] = [];
let responder: () => Response = () =>
  Response.json({
    version: "v0.89.2-alpha",
    assets: [
      {
        name: "wist-agentd-v0.89.2-alpha-aarch64-apple-darwin.tar.gz",
        artifact_url:
          "https://hub.example/open/v1/download/wist-agentd/v0.89.2-alpha/wist-agentd-v0.89.2-alpha-aarch64-apple-darwin.tar.gz?storage=txc-cn",
        sha256: "5beb47a2d305000000000000000000000000000000000000000000000000000000",
        platform: "aarch64-apple-darwin",
      },
      {
        name: "wist-agentd-v0.89.2-alpha.sha256",
        artifact_url: "https://hub.example/open/v1/download/wist-agentd/v0.89.2-alpha/wist-agentd-v0.89.2-alpha.sha256?storage=txc-cn",
        sha256: null,
        platform: null,
      },
    ],
  });

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  recorded.push({
    url: input.toString(),
    method: (init?.method ?? "GET").toUpperCase(),
    authorization: headers.get("authorization") ?? "",
    body: typeof init?.body === "string" ? init.body : "",
  });
  return responder();
};

setAdminApiToken("admin-token-under-test");

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(`FAIL: ${message}`);
}

// ── 只给组件（最新版本），不发送空的可选字段 ───────────────────────────────
recorded = [];
const latest = await resolveHubRelease(" wist-agentd ");
check(recorded.length === 1, "resolveHubRelease 只应发一次请求");
const call = recorded[0];
check(call.url === "/api/v1/admin/hub/resolve", `路径不对：${call.url}`);
check(call.method === "POST", `方法不对：${call.method}`);
check(
  call.authorization === "Bearer admin-token-under-test",
  "管理凭据必须走 Authorization Header",
);
const latestBody = JSON.parse(call.body) as Record<string, unknown>;
check(latestBody.component === "wist-agentd", "component 必须去空白后发送");
check(!("version" in latestBody), "未指定版本时不应发送 version");
check(!("target" in latestBody), "未指定 target 时不应发送 target");
check(!("token" in latestBody), "未输入 token 时不应发送 token（交给网关 [hub] 配置/报错）");
check(latest.version === "v0.89.2-alpha", "版本未归一化");
check(latest.assets.length === 2, "assets 未归一化");
const [darwin, manifest] = latest.assets;
check(
  darwin.platform === "aarch64-apple-darwin" &&
    darwin.artifactUrl.endsWith("aarch64-apple-darwin.tar.gz?storage=txc-cn") &&
    typeof darwin.sha256 === "string",
  "asset platform / artifactUrl / sha256 未归一化",
);
check(
  manifest.platform === null && manifest.sha256 === null,
  "缺失的 platform / sha256 必须是 null，不是 undefined",
);

// ── 带版本、target、令牌与基地址 ──────────────────────────────────────────
recorded = [];
await resolveHubRelease(
  "wist-agentd",
  "v0.89.2-alpha",
  "txc-cn",
  "  wcr_test_token  ",
  "  https://hub.example:19445/  ",
);
const fullBody = JSON.parse(recorded[0].body) as Record<string, unknown>;
check(
  fullBody.component === "wist-agentd" &&
    fullBody.version === "v0.89.2-alpha" &&
    fullBody.target === "txc-cn" &&
    fullBody.token === "wcr_test_token" &&
    fullBody.base_url === "https://hub.example:19445/",
  `报文不对：${recorded[0].body}`,
);

// ── 录入框解析：组件[@版本][#target]（也接受 组件/版本）─────────────────────
check(
  JSON.stringify(parseHubResolveInput("wist-agentd")) ===
    JSON.stringify({ component: "wist-agentd" }),
  "裸组件名解析不对",
);
check(
  JSON.stringify(parseHubResolveInput("wist-agentd@v0.89.2-alpha")) ===
    JSON.stringify({ component: "wist-agentd", version: "v0.89.2-alpha" }),
  "component@version 解析不对",
);
check(
  JSON.stringify(
    parseHubResolveInput("wist-agentd@v0.89.2-alpha#txc-cn"),
  ) ===
    JSON.stringify({
      component: "wist-agentd",
      version: "v0.89.2-alpha",
      target: "txc-cn",
    }),
  "component@version#target 解析不对",
);
check(
  JSON.stringify(parseHubResolveInput("wist-agentd/v0.89.2-alpha")) ===
    JSON.stringify({ component: "wist-agentd", version: "v0.89.2-alpha" }),
  "component/version 解析不对",
);
check(
  parseHubResolveInput("https://hub.example/open/v1/components/wist-agentd/downloads") ===
    null,
  "Hub URL 不是合法输入（应要求组件名）",
);
check(parseHubResolveInput("   ") === null, "空串必须拒绝");

console.log("hub resolve contract test passed");
