import {
  clearExposureSettings,
  fetchExposureSettings,
  normalizeExposureSettings,
  setAdminApiToken,
  updateExposureSettings,
} from "../src/api/admin";

// 契约测试：管理面「暴露面网络暴露等级」读写。
//
// 锁住四件事：
//   1. GET/PUT/DELETE 都是 /api/v1/admin/exposure/settings，凭证走 Authorization Header；
//   2. 响应是扁平 snake_case：`network_level` null = 未设置（报告 threat_level=unknown），
//      设置后带 `updated_by` / `updated_at`；
//   3. PUT body 字段名是 `network_level`（数字 0..4），DELETE 无 body；
//   4. 缺失 / 越界等级、非数字 → 抛错，不静默当成未设置。
//
// Usage: npm run test:exposure-settings

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

let recorded: Recorded[] = [];
let responder: () => Response = () => Response.json({ network_level: 1 });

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

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

// --- 读取：路径 / 方法 / 凭证 / snake_case 映射 -----------------------------
recorded = [];
responder = () =>
  Response.json({
    network_level: 1,
    updated_by: "admin:9f2c1a7b3d40",
    updated_at: "2026-12-26T08:30:00+00:00",
  });
const loaded = await fetchExposureSettings();
assert(recorded.length === 1, "view must issue exactly one request");
const [readCall] = recorded;
assert(
  readCall.url === "/api/v1/admin/exposure/settings",
  `unexpected view path: ${readCall.url}`,
);
assert(readCall.method === "GET", `view must be GET, got ${readCall.method}`);
assert(
  readCall.authorization === "Bearer admin-token-under-test",
  "admin credential must be sent in the Authorization header",
);
assert(readCall.body === "", "view must not send a body");
assert(loaded.networkLevel === 1, "network_level must be mapped");
assert(loaded.updatedBy === "admin:9f2c1a7b3d40", "updated_by must be mapped");
assert(
  loaded.updatedAt === "2026-12-26T08:30:00+00:00",
  "updated_at must be mapped",
);

// --- 未设置：network_level null / 无 updated_* ------------------------------
const unset = normalizeExposureSettings({ network_level: null });
assert(unset.networkLevel === null, "null network_level must stay null");
assert(unset.updatedBy === null, "missing updated_by maps to null");
assert(unset.updatedAt === null, "missing updated_at maps to null");

// --- 写入：PUT 路径 / body 字段名 / 返回体复用同一映射 ----------------------
recorded = [];
responder = () =>
  Response.json({
    network_level: 2,
    updated_by: "admin:test",
    updated_at: "2026-12-26T09:00:00+00:00",
  });
const saved = await updateExposureSettings({ networkLevel: 2 });
assert(recorded.length === 1, "update must issue exactly one request");
const [writeCall] = recorded;
assert(
  writeCall.url === "/api/v1/admin/exposure/settings",
  `unexpected update path: ${writeCall.url}`,
);
assert(
  writeCall.method === "PUT",
  `update must be PUT, got ${writeCall.method}`,
);
assert(
  writeCall.body === JSON.stringify({ network_level: 2 }),
  `update body must be {"network_level":2}, got ${writeCall.body}`,
);
assert(saved.networkLevel === 2, "update response must be normalized");

// --- 清除设置：DELETE 无 body，回到未设置 ----------------------------------
recorded = [];
responder = () => Response.json({ network_level: null });
const cleared = await clearExposureSettings();
assert(recorded.length === 1, "clear must issue exactly one request");
const [deleteCall] = recorded;
assert(
  deleteCall.url === "/api/v1/admin/exposure/settings",
  `unexpected clear path: ${deleteCall.url}`,
);
assert(
  deleteCall.method === "DELETE",
  `clear must be DELETE, got ${deleteCall.method}`,
);
assert(deleteCall.body === "", "clear must not send a body");
assert(cleared.networkLevel === null, "clear must return unset");

// --- 新等级 4（机密网）可读写 ----------------------------------------------
const classified = normalizeExposureSettings({ network_level: 4 });
assert(classified.networkLevel === 4, "network_level 4 must be accepted");

// --- 契约漂移：缺失 / 越界等级 / 非数字 → 抛错 ------------------------------
for (const bad of [
  {},
  { network_level: 5 },
  { network_level: -1 },
  { network_level: "1" },
]) {
  let threw = false;
  try {
    normalizeExposureSettings(bad);
  } catch {
    threw = true;
  }
  assert(threw, `normalizer must reject ${JSON.stringify(bad)}`);
}

console.log("OK: exposure settings contract");
