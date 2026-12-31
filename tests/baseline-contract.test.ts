import {
  activateBaselinePackage,
  fetchBaselinePackages,
  fetchBaselines,
  fetchBaselineStatuses,
  fetchBaselineTrustAnchor,
  normalizeBaselinePackage,
  normalizeBaselines,
  normalizeBaselineStatuses,
  recordBaselinePackage,
  recordBaselineTrustAnchor,
  setAdminApiToken,
} from "../src/api/admin";

// 契约测试：端点安全基线（`/api/v1/admin/baselines*`）。
//
// 锁住这几件事：
//   1. 路径 / 方法 / 凭据：管理面读走 GET、写走 POST，token 进 Authorization Header；
//   2. 录入报文是 snake_case，`activate` 缺省 false，未给的 `requested_by` 不发；
//   3. **可选字段必须显式 `null`（键不能缺失）** —— 2026-12-30 的真实回归：
//      后端用了 `skip_serializing_if` 省略空字段，前端严格契约解析失败，
//      页面把已经成功的录入显示成「响应不符合当前契约」；
//   4. 信任锚（验签公钥）不再是配置文件：`GET/POST /baselines/trust-anchor` 的
//      读取与录入（只发 `public_key`）形状固定；
//   5. 形状漂移必须显式失败，不静默成空值。
//
// Usage: npm run test:baseline

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(`FAIL: ${message}`);
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

let recorded: Recorded[] = [];
let responder: () => Response = () => Response.json({});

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

const PACKAGE_ID = "blp-3f80a5daeed218b9";
const SHA = "3f80a5daeed218b9728b2b0556e5f975f31c9780353ee8d4b8308d4e9ed454ee";

function installerArtifact() {
  return {
    role: "installer",
    source: "vendor",
    sha256: "7f9a33d68973834b02f0b37409aaf46f1d0b69e5f2ea3b1b5006b48b9da8660c",
    size: 3652642,
    available: false,
    // 可选字段必须都在（值可 null）——path 为空时必须是 null，不能省略键。
    path: null,
    url: "https://download.sysinternals.com/files/Sysmon.zip",
    version: "15.31",
    executable: "sysmon64.exe",
    executable_sha256:
      "b77c0b98fc1badcc362d2a11df45f55361d54dc1b73b38e77d29a9bf1dea9b5a",
  };
}

function configArtifact() {
  return {
    role: "config",
    source: "package",
    sha256: "9526bbca124481b5a6dd570d6dc808cd4af76831bcfe9bf21e060d787ebe631b",
    size: 2232,
    available: true,
    path: "windows/sysmon/sysmonconfig.xml",
    url: null,
    version: null,
    executable: null,
    executable_sha256: null,
  };
}

function entry() {
  return {
    id: "windows.sysmon",
    platform: "windows",
    version: "15.31+2026.12.1",
    recipe: "windows_sysmon",
    requires: { tool: "sysmon", min_version: "15.0" },
    artifacts: [installerArtifact(), configArtifact()],
  };
}

function packagePayload() {
  return {
    package_id: PACKAGE_ID,
    source:
      "https://github.com/dayu-sec/wist-baseline/releases/download/v0.1.0-alpha/wist-baseline-0.1.0-alpha.tar.gz",
    package_sha256: `sha256:${SHA}`,
    package_version: "0.1.0-alpha",
    signed_by: "ecaf3be862e6258f",
    cached_path: `/config/state/baselines/packages/${PACKAGE_ID}`,
    created_by: "ops-eng",
    created_at: "2026-12-30T06:34:05Z",
    active: true,
    available: true,
    baselines: [entry()],
  };
}

function baselinesPayload() {
  return {
    configured: true,
    package_id: PACKAGE_ID,
    package_version: "0.1.0-alpha",
    generation: 2,
    active: {
      package_id: PACKAGE_ID,
      package_version: "0.1.0-alpha",
      generation: 2,
      activated_by: "ops-eng",
      activated_at: "2026-12-30T06:34:05Z",
    },
    baselines: [entry()],
    activations: [
      {
        from_package: null,
        to_package: PACKAGE_ID,
        generation: 1,
        reason: "activate",
        requested_by: "ops-eng",
        created_at: "2026-12-30T06:34:05Z",
      },
    ],
    hint: null,
  };
}

function anchorPayload() {
  return {
    configured: true,
    fingerprint: "ecaf3be862e6258f",
    public_key:
      "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAsSFXwpt9MaI9RiJxhzxPolzVwCg1m+enqWFKXrztJmY=\n-----END PUBLIC KEY-----\n",
    source: "admin",
    source_ref: null,
    added_by: "admin:92fb723ac825",
    added_at: "2026-12-30T06:29:24Z",
  };
}

// ── ① `GET /api/v1/admin/baselines` ─────────────────────────────────────────
responder = () => Response.json(baselinesPayload());
recorded = [];
const view = await fetchBaselines();
check(recorded.length === 1, "fetchBaselines 必须只发一次请求");
check(
  recorded[0].url === "/api/v1/admin/baselines",
  `基线生效态路径不对：${recorded[0].url}`,
);
check(recorded[0].method === "GET", "基线生效态必须是 GET");
check(
  recorded[0].authorization === "Bearer admin-token-under-test",
  "管理凭据必须走 Authorization Header",
);
check(recorded[0].body === "", "读生效态不该带请求体");
check(
  !recorded[0].url.includes("admin-token-under-test"),
  "管理凭据不得泄漏进查询串",
);
check(
  view.configured === true &&
    view.packageId === PACKAGE_ID &&
    view.generation === 2 &&
    view.active?.activatedBy === "ops-eng" &&
    view.hint === null,
  "基线生效态字段没有按契约归一化",
);
check(
  view.baselines[0]?.artifacts[0]?.path === null &&
    view.baselines[0]?.artifacts[0]?.url ===
      "https://download.sysinternals.com/files/Sysmon.zip" &&
    view.baselines[0]?.artifacts[0]?.executableSha256 ===
      "b77c0b98fc1badcc362d2a11df45f55361d54dc1b73b38e77d29a9bf1dea9b5a",
  "artifact 的可选字段应保留 null（而不是被丢弃）",
);
check(
  view.activations[0]?.fromPackage === null &&
    view.activations[0]?.toPackage === PACKAGE_ID &&
    view.activations[0]?.requestedBy === "ops-eng",
  "激活留痕字段归一化不对",
);

// ── ② `GET /api/v1/admin/baselines/packages` ────────────────────────────────
responder = () => Response.json([packagePayload()]);
recorded = [];
const packages = await fetchBaselinePackages();
check(
  recorded[0].url === "/api/v1/admin/baselines/packages" &&
    recorded[0].method === "GET",
  "基线包历史路径/方法不对",
);
check(packages.length === 1 && packages[0]?.packageId === PACKAGE_ID, "包历史解析失败");
check(packages[0]?.signedBy === "ecaf3be862e6258f", "signed_by 应映射到 signedBy");
check(
  packages[0]?.baselines[0]?.artifacts[0]?.path === null,
  "vendor installer 的 path 必须是 null",
);
check(
  packages[0]?.baselines[0]?.artifacts[1]?.path ===
    "windows/sysmon/sysmonconfig.xml" &&
    packages[0]?.baselines[0]?.artifacts[1]?.url === null,
  "config artifact 应同时保留 path 与 null 的 url",
);

// ── ③ `POST /api/v1/admin/baselines/packages` ───────────────────────────────
responder = () => Response.json(packagePayload());
recorded = [];
const recordedPackage = await recordBaselinePackage({
  source: "https://example/wist-baseline-0.1.0-alpha.tar.gz",
  sha256: `  ${SHA}  `,
  activate: false,
});
check(
  recorded[0].url === "/api/v1/admin/baselines/packages" &&
    recorded[0].method === "POST",
  "录入基线包路径/方法不对",
);
const recordBody = JSON.parse(recorded[0].body) as Record<string, unknown>;
check(
  recordBody.source ===
    "https://example/wist-baseline-0.1.0-alpha.tar.gz" &&
    recordBody.sha256 === SHA,
  "录入报文应发 source 与去空白的 sha256",
);
check(recordBody.activate === false, "activate 缺省应为 false");
check(
  !("requested_by" in recordBody),
  "未指定 requestedBy 时不应发送 requested_by（交给网关默认 actor）",
);
check(recordedPackage.packageId === PACKAGE_ID, "录入响应解析失败");

// activate: true 必须显式发送
recorded = [];
responder = () => Response.json(packagePayload());
await recordBaselinePackage({
  source: "https://example/wist-baseline-0.1.0-alpha.tar.gz",
  sha256: SHA,
  activate: true,
  requestedBy: "tester",
});
const recordBody2 = JSON.parse(recorded[0].body) as Record<string, unknown>;
check(
  recordBody2.activate === true && recordBody2.requested_by === "tester",
  "activate/requested_by 应原样发送",
);
check(
  !("hub_token" in recordBody2) && !("hub_base_url" in recordBody2),
  "未从 Hub 录入时不应发送 Hub 凭据",
);
// wist-hub 来源：地址与令牌随请求发送（不落库）。
recorded = [];
responder = () => Response.json(packagePayload());
await recordBaselinePackage({
  source:
    "https://hub.example/open/v1/download/wist-baseline/v0.1.0-alpha/wist-baseline-0.1.0-alpha.tar.gz?storage=txc-cn",
  sha256: SHA,
  hubToken: "  wcr_test_token  ",
  hubBaseUrl: " https://hub.example:19445 ",
});
const hubRecordBody = JSON.parse(recorded[0].body) as Record<string, unknown>;
check(
  hubRecordBody.hub_token === "wcr_test_token" &&
    hubRecordBody.hub_base_url === "https://hub.example:19445",
  `Hub 录入报文不对：${recorded[0].body}`,
);

// ── ④ `POST /api/v1/admin/baselines/packages/{id}/activate` ─────────────────
responder = () => Response.json(packagePayload());
recorded = [];
await activateBaselinePackage(PACKAGE_ID, {
  reason: "rollback",
  requestedBy: "tester",
});
check(
  recorded[0].url === `/api/v1/admin/baselines/packages/${PACKAGE_ID}/activate` &&
    recorded[0].method === "POST",
  `切换生效指针路径/方法不对：${recorded[0].url}`,
);
const activateBody = JSON.parse(recorded[0].body) as Record<string, unknown>;
check(
  activateBody.reason === "rollback" && activateBody.requested_by === "tester",
  "激活/回滚报文不对",
);

// ── ⑤ 信任锚：`GET/POST /api/v1/admin/baselines/trust-anchor` ───────────────
responder = () => Response.json(anchorPayload());
recorded = [];
const anchor = await fetchBaselineTrustAnchor();
check(
  recorded[0].url === "/api/v1/admin/baselines/trust-anchor" &&
    recorded[0].method === "GET",
  "读取基线验签公钥路径/方法不对",
);
check(
  anchor.configured === true &&
    anchor.fingerprint === "ecaf3be862e6258f" &&
    anchor.source === "admin" &&
    anchor.sourceRef === null &&
    anchor.addedBy === "admin:92fb723ac825",
  "验签公钥字段归一化不对",
);

const pem =
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAsSFXwpt9MaI9RiJxhzxPolzVwCg1m+enqWFKXrztJmY=\n-----END PUBLIC KEY-----\n";
responder = () => Response.json(anchorPayload());
recorded = [];
const savedAnchor = await recordBaselineTrustAnchor(pem);
check(
  recorded[0].url === "/api/v1/admin/baselines/trust-anchor" &&
    recorded[0].method === "POST",
  "录入基线验签公钥路径/方法不对",
);
const anchorBody = JSON.parse(recorded[0].body) as Record<string, unknown>;
check(
  Object.keys(anchorBody).length === 1 && anchorBody.public_key === pem,
  "录入公钥只应发送 public_key（PEM）",
);
check(savedAnchor.fingerprint === "ecaf3be862e6258f", "录入公钥响应解析失败");

// 未录入：configured=false 且可选字段全为 null（键仍在）
responder = () =>
  Response.json({
    configured: false,
    fingerprint: null,
    public_key: null,
    source: null,
    source_ref: null,
    added_by: null,
    added_at: null,
  });
const emptyAnchor = await fetchBaselineTrustAnchor();
check(
  emptyAnchor.configured === false &&
    emptyAnchor.fingerprint === null &&
    emptyAnchor.publicKey === null &&
    emptyAnchor.source === null,
  "未录入公钥时应返回 configured=false 且字段为 null",
);

// ── ⑥ Agent 基线状态：`GET /api/v1/admin/baselines/status` ───────────────
function statusPayload() {
  return {
    statuses: [
      {
        agent_id: "agent-node-a",
        baseline_id: "linux.audit",
        version: "2026.12.1",
        state: "drifted",
        reason: null,
        steps: {
          install: { result: "skipped", reason: null, detail: "auditd already installed" },
          configure: { result: "ok", reason: null, detail: null },
          enable: { result: "failed", reason: "rules_load_failed", detail: "augenrules failed" },
        },
        observed: { managed_sha256: SHA, service: "inactive", enabled: "0" },
        tool_version: "3.1.1",
        applied_at: "2026-12-30T00:00:00Z",
        observed_at: "2026-12-30T00:00:05Z",
        backup_ref: null,
        updated_at: "2026-12-30T00:00:06Z",
        stale: false,
      },
    ],
    stale_after_seconds: 900,
    returned_at: "2026-12-30T00:00:07Z",
  };
}

responder = () => Response.json(statusPayload());
recorded = [];
const statusView = await fetchBaselineStatuses({
  baselineId: " linux.audit ",
  state: "drifted",
});
check(
  recorded[0].url ===
    "/api/v1/admin/baselines/status?baseline_id=linux.audit&state=drifted" &&
    recorded[0].method === "GET",
  `Agent 基线状态路径/过滤参数不对：${recorded[0].url}`,
);
check(
  statusView.statuses.length === 1 &&
    statusView.statuses[0]?.agentId === "agent-node-a" &&
    statusView.statuses[0]?.baselineId === "linux.audit" &&
    statusView.statuses[0]?.state === "drifted" &&
    statusView.statuses[0]?.reason === null &&
    statusView.statuses[0]?.steps.enable?.result === "failed" &&
    statusView.statuses[0]?.steps.enable?.reason === "rules_load_failed" &&
    statusView.statuses[0]?.steps.configure?.detail === null &&
    statusView.statuses[0]?.observed.service === "inactive" &&
    statusView.statuses[0]?.stale === false &&
    statusView.staleAfterSeconds === 900,
  "Agent 基线状态字段没有按契约归一化",
);
recorded = [];
responder = () => Response.json(statusPayload());
await fetchBaselineStatuses();
check(
  recorded[0].url === "/api/v1/admin/baselines/status",
  "无过滤条件时不应带查询串",
);
recorded = [];
responder = () => Response.json(statusPayload());
await fetchBaselineStatuses({ agentId: " agent-node-a " });
check(
  recorded[0].url ===
    "/api/v1/admin/baselines/status?agent_id=agent-node-a",
  `单机页按 agent_id 过滤的参数不对：${recorded[0].url}`,
);
const missingStatuses = statusPayload() as Record<string, unknown>;
delete missingStatuses.statuses;
check(
  throws(() => normalizeBaselineStatuses(missingStatuses)),
  "状态视图缺 statuses 必须报错，不得静默成空列表",
);

// ── ⑦ 形状漂移必须显式失败（锁定本次回归）────────────────────────────────
const missingPath = packagePayload();
delete (missingPath.baselines[0].artifacts[0] as Record<string, unknown>).path;
check(
  throws(() => normalizeBaselinePackage(missingPath)),
  "artifact 缺 path 键必须报错（否则会重演「录入成功却显示失败」）",
);

const missingActivations = baselinesPayload();
delete (missingActivations as Record<string, unknown>).activations;
check(
  throws(() => normalizeBaselines(missingActivations)),
  "baselines 缺 activations 必须报错，不得静默成空列表",
);

const missingRequires = packagePayload();
delete (missingRequires.baselines[0] as Record<string, unknown>).requires;
check(
  throws(() => normalizeBaselinePackage(missingRequires)),
  "entry 缺 requires 键必须报错（值可为 null，键不能缺）",
);

console.log(
  "baseline contract ok: routes/body + null-preserving artifacts + trust anchor + shape drift throws",
);
