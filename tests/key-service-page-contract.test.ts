import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deleteKeyCollectionPolicy,
  fetchKeyServiceCandidates,
  fetchKeyServices,
  normalizeKeyCollectionPolicyList,
  normalizeKeyServiceList,
  putKeyCollectionPolicy,
} from "../src/api/admin";

// 契约测试：关键服务页（候选 / 实例 / 预授权策略）。
//
// 这里钉住三类容易静默坏掉的东西：
//   1. 线上是 snake_case，页面只认 camelCase —— 归一化字段一旦漏一个，页面就是空白单元格；
//   2. 批准/忽略的写入是**策略**（POST），删除是 DELETE —— 路径或请求体变了，前端看不出来；
//   3. 路由 / 导航 / 面包屑 / README 四处必须同时认这条路由（漏一处就是「点进去未知页面」）。

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(join(root, relative), "utf8");

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const listPayload = {
  generated_at: "2026-12-04T10:00:00Z",
  counts: { total: 2, granted: 1, pending: 1, denied: 0 },
  services: [
    {
      key: "host-1::postgres::5432",
      host_id: "host-1",
      service_type: "postgres",
      version: "16.16",
      identity: { kind: "image", value: "postgres" },
      endpoints: [{ protocol: "tcp", bind_ip: "0.0.0.0", port: 5432 }],
      container_id: "c1",
      evidence: ["source=image_tag"],
      last_seen: "2026-12-04T10:00:00Z",
      stage: "active",
      grant: "granted",
      collection: "off",
      intent: "on",
      policy_id: "builtin-databases",
      missed_rounds: 0,
      first_seen_at: "2026-12-04T09:00:00Z",
      updated_at: "2026-12-04T10:00:00Z",
    },
    {
      key: "host-2::nginx::80",
      host_id: "host-2",
      service_type: "nginx",
      version: null,
      identity: { kind: "executable", value: "nginx" },
      endpoints: [],
      container_id: null,
      evidence: [],
      last_seen: "2026-12-04T10:00:00Z",
      stage: "candidate",
      grant: "none",
      collection: "off",
      intent: "off",
      policy_id: null,
      missed_rounds: 0,
      first_seen_at: "2026-12-04T09:30:00Z",
      updated_at: "2026-12-04T10:00:00Z",
    },
  ],
};

const policyPayload = {
  policies: [
    {
      policy_id: "builtin-databases",
      scope: { tenant_ids: [], environment_ids: [], host_ids: [] },
      service_types: ["postgres", "mysql", "mongodb", "redis"],
      action: "grant",
      expires_at: null,
      max_instances: null,
      created_by: "builtin-default",
      created_at: "",
    },
  ],
  builtin_defaults: [],
  covered_service_types: ["postgres", "mysql", "mongodb", "redis"],
};

// ① 实例归一化：snake_case → camelCase，空值不丢形状。
const list = normalizeKeyServiceList(listPayload);
assert(
  list.generatedAt === "2026-12-04T10:00:00Z" &&
    list.counts.total === 2 &&
    list.counts.pending === 1,
  "key-service list counts/generated_at were not normalized",
);
const postgres = list.services[0];
assert(
  postgres.hostId === "host-1" &&
    postgres.serviceType === "postgres" &&
    postgres.identity.kind === "image" &&
    postgres.endpoints[0].bindIp === "0.0.0.0" &&
    postgres.endpoints[0].port === 5432 &&
    postgres.intent === "on" &&
    postgres.policyId === "builtin-databases",
  "key-service view fields were not normalized",
);
const nginx = list.services[1];
assert(
  nginx.version === null && nginx.containerId === null && nginx.policyId === null,
  "nullable fields must stay null (not undefined/empty string)",
);

// ② 策略归一化（scope 的空维度 = 不限）。
const policies = normalizeKeyCollectionPolicyList(policyPayload);
assert(
  policies.policies.length === 1 &&
    policies.policies[0].action === "grant" &&
    policies.policies[0].maxInstances === null &&
    policies.policies[0].scope.hostIds.length === 0 &&
    policies.coveredServiceTypes.includes("postgres"),
  "key-collection policy list was not normalized",
);

// ③ 请求路径 / 方法 / 请求体。
const calls: { url: string; init?: RequestInit }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, init });
  return Response.json(url.includes("key-collection-policies") ? policyPayload : listPayload);
}) as typeof fetch;

await fetchKeyServiceCandidates();
assert(
  calls.at(-1)?.url === "/api/v1/admin/key-services/candidates",
  "candidates must call /key-services/candidates",
);

await fetchKeyServices({ grant: "none" });
assert(
  calls.at(-1)?.url === "/api/v1/admin/key-services?grant=none",
  "grant filter must be a query string",
);

await putKeyCollectionPolicy({
  policy_id: "ui-grant-host-2-nginx",
  scope: { tenantIds: [], environmentIds: [], hostIds: ["host-2"] },
  service_types: ["nginx"],
  action: "grant",
});
const post = calls.at(-1);
assert(
  post?.url === "/api/v1/admin/key-collection-policies" && post.init?.method === "POST",
  "approving must POST a policy",
);
assert(
  post?.init?.body ===
    JSON.stringify({
      policy_id: "ui-grant-host-2-nginx",
      scope: { host_ids: ["host-2"], tenant_ids: [], environment_ids: [] },
      service_types: ["nginx"],
      action: "grant",
    }),
  "policy body must use the wire (snake_case) shape",
);

await deleteKeyCollectionPolicy("ui-grant-host-2-nginx");
const del = calls.at(-1);
assert(
  del?.url === "/api/v1/admin/key-collection-policies/ui-grant-host-2-nginx" &&
    del.init?.method === "DELETE",
  "deleting must DELETE by policy id",
);

// ④ 路由 / 导航 / 面包屑 / README 四处同时认这条路由。
const app = read("src/App.tsx");
const nav = read("src/components/SubsystemAdminTopNavigation.tsx");
const statusBar = read("src/components/AppStatusBar.tsx");
const readme = read("README.md");
assert(
  app.includes('path="/key-services"') &&
    app.includes("<SubsystemKeyServicePage />"),
  "App.tsx 未把 /key-services 挂到页面组件",
);
assert(nav.includes('to: "/key-services"'), "侧边栏缺少 /key-services 入口");
assert(
  statusBar.includes('case "/key-services"'),
  "面包屑缺少 /key-services 的 case（会显示「未知页面」）",
);
assert(readme.includes("| `/key-services` |"), "README 路由表缺少 /key-services");

console.log("key-service page contract: OK (归一化 / 请求形状 / 路由四处)");
