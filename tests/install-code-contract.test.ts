import {
  fetchAgentInstallCode,
  issueAgentBatchInstallCode,
  setAdminApiToken,
} from "../src/api/admin";

// 契约测试：Agent 安装码响应里的 Windows 追加字段（`windows_install_code`）。
//
// `AgentInstallCode` 模型（wist-control）没有 Windows 字段，网关在 HTTP 响应层追加；
// 页面必须：
//   1. 新网关：把 `windows_install_code` 解析成 `windowsInstallCode`；
//   2. 旧网关：没有该字段时保持 `undefined`（不能编一条网关不认的 Windows 命令）；
//   3. 空串同样当没有；
//   4. 批量安装码（扁平响应 + `max_uses`）同样解析。
//
// Usage: npm run test:install-code

interface Recorded {
  url: string;
  method: string;
  authorization: string;
}

let recorded: Recorded[] = [];
let payload: Record<string, unknown> = {};

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  recorded.push({
    url: input.toString(),
    method: (init?.method ?? "GET").toUpperCase(),
    authorization: headers.get("authorization") ?? "",
  });
  return Response.json(payload);
};

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function basePayload(): Record<string, unknown> {
  return {
    x86_linux_install_code: "set -eu; curl x86 install.sh",
    arm_linux_install_code: "set -eu; curl arm install.sh",
    macos_install_code: "set -eu; curl macos install.sh",
    bootstrap_enrollment_token: "wit_token",
    bootstrap_bundle: {
      bundle_id: "agent-bootstrap-x",
      control_endpoint: "https://gw.example.com",
      trust_bundle: "-----BEGIN CERTIFICATE-----",
      tenant_id: "tenant",
      environment_id: "env",
      expires_at: "2026-12-20T10:00:00Z",
      platforms: [],
    },
  };
}

setAdminApiToken("admin-token-under-test");

// 新网关：windows_install_code 被解析出来；其它平台命令不被污染。
recorded = [];
payload = {
  ...basePayload(),
  windows_install_code: "powershell -File install.ps1 (windows command)",
};
const current = await fetchAgentInstallCode();
assert(
  recorded.length === 1 &&
    recorded[0].url === "/api/v1/agent/install-code" &&
    recorded[0].method === "GET",
  "安装码读取必须 GET /api/v1/agent/install-code",
);
assert(
  current.windowsInstallCode ===
    "powershell -File install.ps1 (windows command)",
  `windows_install_code 没有解析出来：${String(current.windowsInstallCode)}`,
);
assert(
  current.x86LinuxInstallCode === "set -eu; curl x86 install.sh" &&
    current.armLinuxInstallCode === "set -eu; curl arm install.sh" &&
    current.macosInstallCode === "set -eu; curl macos install.sh",
  "追加字段不能影响原有三平台安装命令的解析",
);
assert(
  current.bootstrapEnrollmentToken === "wit_token" &&
    current.expiresAt === "2026-12-20T10:00:00Z",
  "token / 到期时间解析不应被 Windows 字段带偏",
);

// 旧网关：没有 windows_install_code → undefined（页面显示「暂无安装代码」，不伪造命令）。
payload = basePayload();
const legacy = await fetchAgentInstallCode();
assert(
  legacy.windowsInstallCode === undefined,
  "旧网关缺字段时 windowsInstallCode 必须是 undefined",
);

// 空串（异常/占位）也按「没有」处理。
payload = { ...basePayload(), windows_install_code: "" };
const empty = await fetchAgentInstallCode();
assert(
  empty.windowsInstallCode === undefined,
  "空 windows_install_code 应当作 undefined，而不是空命令",
);

// 批量安装码：响应是安装码字段 + max_uses，且走 POST。
recorded = [];
payload = {
  ...basePayload(),
  windows_install_code: "batch powershell command",
  max_uses: 7,
};
const batch = await issueAgentBatchInstallCode();
assert(
  recorded.length === 1 &&
    recorded[0].url === "/api/v1/agent/install-code/batch" &&
    recorded[0].method === "POST",
  "批量安装码签发必须 POST /api/v1/agent/install-code/batch",
);
assert(
  batch.windowsInstallCode === "batch powershell command",
  "批量安装码响应也要解析 windows_install_code",
);
assert(batch.maxUses === 7, "批量码的 max_uses 仍要解析（与 Windows 字段共存）");

console.log("agent install code contract test passed");
