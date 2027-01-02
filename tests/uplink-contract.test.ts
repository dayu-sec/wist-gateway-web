import {
  fetchAgentUplink,
  normalizeAgentUplink,
  setAdminApiToken,
} from "../src/api/admin";

// 契约测试：管理面「数据面上送目标」**只读**视图。
//
// 上送目标由部署配置派生（`[server] agent_uplink_port`），不入库，
// 管理面没有写入口 —— 这里锁住：
//   1. GET  /api/v1/admin/agent/uplink 的路径 / 方法 / 扁平 snake_case 映射；
//   2. 未设置过时 updated_at 为 null（而不是 undefined）、port 为约定的 9000 ——
//      页面用 `updatedAt === null` 判定「未设置」，undefined 会让哨兵值失效；
//   3. 必填字段缺失时抛错，不把服务端契约漂移静默成空字段。
//      `enabled` / `enabled_configured` 也仍必填但恒为 false（部署级开关已取消，保留线协议字段）。

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

let recorded: Recorded[] = [];
let responder: () => Response = () =>
  Response.json({
    setting_id: "default",
    host: "10.0.0.7",
    port: 9000,
    enabled: true,
    enabled_configured: false,
    updated_by: "",
    updated_at: null,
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

// --- 读取：路径 / 方法 / 扁平 snake_case 映射 -------------------------------
recorded = [];
const loaded = await fetchAgentUplink();
const [readCall] = recorded;
if (recorded.length !== 1) {
  throw new Error(
    `uplink view must issue exactly one request, got ${recorded.length}`,
  );
}
if (readCall.url !== "/api/v1/admin/agent/uplink") {
  throw new Error(`unexpected view path: ${readCall.url}`);
}
if (readCall.method !== "GET") {
  throw new Error(`uplink view must be GET, got ${readCall.method}`);
}
if (readCall.authorization !== "Bearer admin-token-under-test") {
  throw new Error("admin credential must be sent in the Authorization Header");
}
if (readCall.body !== "") {
  throw new Error("uplink view must not send a body");
}
if (
  loaded.settingId !== "default" ||
  loaded.host !== "10.0.0.7" ||
  loaded.port !== 9000 ||
  loaded.enabled !== true ||
  loaded.enabledConfigured !== false ||
  loaded.updatedBy !== "" ||
  loaded.updatedAt !== null
) {
  throw new Error("flat snake_case uplink response was not normalized");
}

// --- 未设置过：updated_at 必须是 null，port 是约定默认值 --------------------
const unset = normalizeAgentUplink({
  setting_id: "default",
  host: "",
  port: 9000,
  enabled: false,
  enabled_configured: false,
  updated_by: "",
  updated_at: null,
});
if (unset.updatedAt !== null) {
  throw new Error("null updated_at must map to null, not undefined");
}
if (unset.host !== "") {
  throw new Error(
    "unset uplink must keep the empty host instead of inventing one",
  );
}
if (unset.port !== 9000) {
  throw new Error("unset uplink must keep the agreed default port 9000");
}
// 关键：字段必须存在，页面才能用 `updatedAt === null` 判定「未设置」。
if (!("updatedAt" in unset) || !("host" in unset)) {
  throw new Error(
    "nullable uplink fields must not be dropped by the normalizer",
  );
}
// 开关也是必填：缺了会被默认为 false，那就是把「已打开」静默读成「未打开」。
if (unset.enabled !== false || unset.enabledConfigured !== false) {
  throw new Error(
    "derived (unset) uplink must report the switch as off and unconfigured",
  );
}

// --- 兼容包装载荷（若后端未来改为包一层 uplink） ---------------------------
const wrapped = normalizeAgentUplink({
  uplink: {
    setting_id: "default",
    host: "127.0.0.1",
    port: 9000,
    enabled: false,
    enabled_configured: false,
    updated_by: "ops-eng",
    updated_at: null,
  },
});
if (wrapped.host !== "127.0.0.1" || wrapped.updatedAt !== null) {
  throw new Error("wrapped uplink payload was not normalized");
}

// --- 契约漂移必须显式失败 ---------------------------------------------------
let rejectedMissingHost = false;
try {
  normalizeAgentUplink({
    setting_id: "default",
    port: 9000,
    enabled: false,
    enabled_configured: false,
    updated_by: "",
    updated_at: null,
  });
} catch {
  rejectedMissingHost = true;
}
if (!rejectedMissingHost) {
  throw new Error("missing host must be rejected instead of silently blanked");
}

let rejectedMissingPort = false;
try {
  normalizeAgentUplink({
    setting_id: "default",
    host: "127.0.0.1",
    enabled: false,
    enabled_configured: false,
    updated_by: "",
    updated_at: null,
  });
} catch {
  rejectedMissingPort = true;
}
if (!rejectedMissingPort) {
  throw new Error("missing port must be rejected");
}

let rejectedMissingUpdatedBy = false;
try {
  normalizeAgentUplink({
    setting_id: "default",
    host: "127.0.0.1",
    port: 9000,
    enabled: false,
    enabled_configured: false,
    updated_at: null,
  });
} catch {
  rejectedMissingUpdatedBy = true;
}
if (!rejectedMissingUpdatedBy) {
  throw new Error("missing updated_by must be rejected");
}

// 开关字段缺失也不能放行：读成默认 false 就是把「已打开」静默读成「未打开」。
for (const missing of ["enabled", "enabled_configured"] as const) {
  const payload: Record<string, unknown> = {
    setting_id: "default",
    host: "127.0.0.1",
    port: 9000,
    enabled: true,
    enabled_configured: true,
    updated_by: "ops-eng",
    updated_at: null,
  };
  delete payload[missing];
  let rejected = false;
  try {
    normalizeAgentUplink(payload);
  } catch {
    rejected = true;
  }
  if (!rejected) {
    throw new Error(`missing ${missing} must be rejected`);
  }
}

console.log("agent uplink contract test passed");
