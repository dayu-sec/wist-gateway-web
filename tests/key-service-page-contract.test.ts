import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deleteKeyCollectionPolicy,
  fetchKeyServiceCandidates,
  fetchKeyServices,
  normalizeKeyCollectionPolicyList,
  normalizeKeyServiceList,
  putKeyServiceGrants,
  type KeyServiceView,
} from "../src/api/admin";
import {
  keyServiceAbnormalStage,
  keyServiceBlockedReason,
  keyServiceCollectionText,
  keyServiceContainerName,
  keyServiceEndpointsText,
  keyServiceGrantText,
  keyServiceStageLabel,
} from "../src/lib/keyService";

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
      exposure: "published",
      collectable: true,
      container_id: "c1",
      evidence: ["source=image_tag"],
      last_seen: "2026-12-04T10:00:00Z",
      stage: "active",
      grant: "granted",
      grant_source: "manual",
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
    postgres.policyId === "builtin-databases" &&
    postgres.exposure === "published" &&
    postgres.collectable === true &&
    postgres.grantSource === "manual",
  "key-service view fields were not normalized",
);
const nginx = list.services[1];
assert(
  nginx.version === null && nginx.containerId === null && nginx.policyId === null,
  "nullable fields must stay null (not undefined/empty string)",
);
// 旧网关不返回 `exposure`：按 endpoints 推同一口径（空 = 内部资源）。
assert(nginx.exposure === "internal", "missing exposure must fall back to internal");
// 旧网关不返回 `collectable`：没端点一律不可采。
assert(nginx.collectable === false, "empty endpoints must not be collectable");
const legacy = normalizeKeyServiceList({
  ...listPayload,
  services: [
    { ...listPayload.services[0], collectable: undefined },
    { ...listPayload.services[0], service_type: "redis", collectable: undefined },
  ],
});
assert(
  legacy.services[0].collectable === true &&
    legacy.services[1].collectable === false,
  "legacy fallback: 有端点的 PG 可采，暂无探针的 redis 不可采",
);
const explicitInternal = normalizeKeyServiceList({
  ...listPayload,
  services: [{ ...listPayload.services[0], exposure: "internal" }],
});
assert(
  explicitInternal.services[0].exposure === "internal",
  "gateway-provided exposure must win over the fallback",
);

// ①b 展示口径（现场确认过）：阶段 active 不能说成「采集中」，内部资源要能看出是哪个容器。
assert(
  keyServiceStageLabel("active") === "在用",
  "stage=active 应显示「在用」：它不是采集状态，否则与实际采集列矛盾",
);
const internalView: KeyServiceView = {
  key: "host-1::postgres::wist-field-stack-cost-pg",
  hostId: "host-1",
  serviceType: "postgres",
  version: "16.16",
  identity: { kind: "image", value: "postgres" },
  endpoints: [],
  exposure: "internal",
  collectable: false,
  containerId: "c9",
  evidence: [
    "source=image_tag",
    "container=wist-field-stack-cost-pg",
    "identity=image:postgres",
  ],
  lastSeen: "2026-12-04T10:00:00Z",
  stage: "active",
  grant: "granted",
  grantSource: "default",
  collection: "off",
  intent: "on",
  policyId: "builtin-databases",
  missedRounds: 0,
  firstSeenAt: "2026-12-04T09:00:00Z",
  updatedAt: "2026-12-04T10:00:00Z",
};
assert(
  keyServiceContainerName(internalView) === "wist-field-stack-cost-pg",
  "容器名应从 evidence 的 container= 行取",
);
assert(
  keyServiceEndpointsText(internalView) ===
    "wist-field-stack-cost-pg（容器内网）",
  "内部资源的端点列要写容器名，否则多行看起来一模一样",
);
assert(
  keyServiceEndpointsText({
    ...internalView,
    evidence: ["source=path_package"],
  }) === "宿主无端点",
  "拿不到容器名时不能凭空说「容器内网」",
);

// ①c 「采集」一列：实际状态与不可采原因合在一起（不再拆两列）。
assert(
  keyServiceCollectionText(postgres) === "未采 · 待下发" &&
    keyServiceCollectionText(internalView) === "未采 · 宿主不可达" &&
    keyServiceCollectionText({ ...postgres, serviceType: "nginx", collectable: false }) ===
      "未采 · 无采集面",
  "采集列的合并文案不对",
);
assert(
  keyServiceAbnormalStage({ ...postgres, stage: "suspect" }) === "疑似消失" &&
    keyServiceAbnormalStage(postgres) === null,
  "只有异常阶段才占位",
);
assert(
  keyServiceBlockedReason(internalView) === "宿主不可达（内部资源）" &&
    keyServiceBlockedReason({ ...postgres, collectable: false }) ===
      "该类型暂无采集面",
  "不可采集的原因要分开：宿主不可达 / 无采集面",
);
assert(
  keyServiceBlockedReason(postgres) === "",
  "可采集时不应给出阻塞原因",
);

assert(
  keyServiceGrantText(postgres) === "已授权（手动）" &&
    keyServiceGrantText(internalView) === "已授权（默认）" &&
    keyServiceGrantText({ ...internalView, grant: "none" }) === "未表态",
  "授权列要区分手动 / 默认，未表态不加后缀",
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
  return Response.json(
    url.includes("key-collection-policies")
      ? policyPayload
      : url.includes("/key-services/grants")
        ? { updated: 1, total_overrides: 2 }
        : listPayload,
  );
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

await fetchKeyServices({ hostId: "host-1" });
assert(
  calls.at(-1)?.url === "/api/v1/admin/key-services?host_id=host-1",
  "host filter must be sent as host_id (主机 tab 靠它取单机数据)",
);

await putKeyServiceGrants({
  keys: ["host-2::nginx::80"],
  action: "deny",
});
const post = calls.at(-1);
assert(
  post?.url === "/api/v1/admin/key-services/grants" &&
    post.init?.method === "POST",
  "允许/禁止/恢复默认 must POST instance grants",
);
assert(
  post?.init?.body ===
    JSON.stringify({ keys: ["host-2::nginx::80"], action: "deny" }),
  "grant body must be { keys, action }",
);

await deleteKeyCollectionPolicy("seed-postgres");
const del = calls.at(-1);
assert(
  del?.url === "/api/v1/admin/key-collection-policies/seed-postgres" &&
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

// ⑤ 主机页 tab：同一台机器上要有「关键服务」入口。
const featureNav = read("src/components/AgentFeatureNav.tsx");
const hostPage = read("src/components/SubsystemAgentKeyServicesPage.tsx");
const globalPage = read("src/components/SubsystemKeyServicePage.tsx");
const keyServiceLib = read("src/lib/keyService.ts");

// 内部资源（只在容器内网）：两个入口都要能标出来，且端点列不能空着。
assert(
  globalPage.includes("keyServiceIsInternal") &&
    hostPage.includes("keyServiceIsInternal") &&
    globalPage.includes("internalBadge") &&
    hostPage.includes("internalBadge"),
  "全局页与主机页都要标出「内部资源」",
);
// 「采集意愿」/「可采集」/「实际采集」三列已合并为「采集」：实际状态 + 不可采原因。
assert(
  globalPage.includes("keyServiceCollectionText") &&
    hostPage.includes("keyServiceCollectionText") &&
    !globalPage.includes("采集意愿") &&
    !hostPage.includes("采集意愿") &&
    !globalPage.includes("可采集") &&
    !hostPage.includes("可采集") &&
    !globalPage.includes("实际采集") &&
    !hostPage.includes("实际采集"),
  "两个页面应使用合并后的「采集」列",
);
assert(
  !hostPage.includes('t("策略", "Policy")'),
  "主机页实例表不再有独立的「策略」列（id 进悬浮提示）",
);
// 授权以实例为单位：行内与批量都走实例级例外（不再写主机 × 类型策略）。
assert(
  hostPage.includes("usePutKeyServiceGrants") &&
    globalPage.includes("usePutKeyServiceGrants") &&
    hostPage.includes("useRowSelection") &&
    globalPage.includes("useRowSelection") &&
    hostPage.includes('decide("grant", [service.key])') &&
    hostPage.includes('decide("deny", [service.key])') &&
    hostPage.includes('decide("inherit", [service.key])'),
  "两个页面都要用实例级授权动作（允许 / 禁止 / 恢复默认）",
);
assert(
  hostPage.includes('t("允许采集", "Allow")') &&
    hostPage.includes('t("禁止采集", "Deny")') &&
    hostPage.includes('t("恢复默认", "Reset to default")') &&
    hostPage.includes("selectedKeys") &&
    hostPage.includes("toggleAll") &&
    globalPage.includes("selectedKeys"),
  "批量操作条（允许 / 禁止 / 恢复默认 + 全选）缺失",
);
// sticky 操作列：td 不能改 display（会破坏 sticky），按钮放 .actionsRow。
assert(
  read("src/components/SubsystemAgentKeyServicesPage.module.css").includes(".actionsRow") &&
    read("src/components/SubsystemKeyServicePage.module.css").includes(".actionsRow") &&
    hostPage.includes("styles.actionsRow") &&
    globalPage.includes("styles.actionsRow"),
  "操作列 sticky 结构不对（td 里的按钮要用 .actionsRow 包裹）",
);
// 批量「恢复默认」只对有人工决定的实例生效；否则只是一个空操作。
assert(
  hostPage.includes("selectedManualKeys") &&
    globalPage.includes("selectedManualKeys") &&
    hostPage.includes('decide("inherit", selectedManualKeys)') &&
    globalPage.includes('decide("inherit", selectedManualKeys)'),
  "批量恢复默认应对没有人工决定的选中项禁用",
);
assert(
  !hostPage.includes("keyServicePolicyCommand") &&
    !globalPage.includes("keyServicePolicyCommand"),
  "页面不应再写主机 × 类型策略",
);
assert(
  keyServiceLib.includes("容器内网") &&
    read("src/components/SubsystemKeyServicePage.module.css").includes(".internalBadge") &&
    read("src/components/SubsystemAgentKeyServicesPage.module.css").includes(".internalBadge"),
  "内部资源的端点列文案 / 徽标样式缺失",
);
assert(
  featureNav.includes('"key-services"') &&
    featureNav.includes('t("关键服务", "Key services")'),
  "主机页 tab 条缺少「关键服务」",
);
// 位置：紧跟「主机指标」、「采集工作」之前（主机画像的第一层）。
const metricsAt = featureNav.indexOf('t("主机指标", "Host metrics")');
const keyServicesAt = featureNav.indexOf('t("关键服务", "Key services")');
const workAt = featureNav.indexOf('t("采集工作", "Collection work")');
assert(
  metricsAt >= 0 && keyServicesAt > metricsAt && workAt > keyServicesAt,
  "「关键服务」应紧跟「主机指标」、排在「采集工作」之前",
);
assert(
  app.includes('path="/agents/:agentId/key-services"') &&
    app.includes("<SubsystemAgentKeyServicesPage />"),
  "App.tsx 未注册主机内关键服务页",
);
assert(
  hostPage.includes("useAgentKeyServices") &&
    hostPage.includes("usePutKeyServiceGrants"),
  "主机内页面必须按主机取数、并走实例级授权接口",
);
assert(
  statusBar.includes('matchPath("/agents/:agentId/key-services"'),
  "面包屑缺少主机内关键服务页",
);
assert(
  readme.includes("| `/agents/:agentId/key-services` |"),
  "README 缺少主机内关键服务路由",
);

console.log("key-service page contract: OK (归一化 / 请求形状 / 路由四处)");
