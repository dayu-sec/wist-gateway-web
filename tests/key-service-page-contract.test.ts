import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fetchKeyServiceCandidates,
  fetchKeyServices,
  normalizeKeyServiceList,
  putKeyServiceGrants,
  type KeyServiceView,
} from "../src/api/admin";
import {
  keyServiceAbnormalStage,
  keyServiceBlockedReason,
  keyServiceCollectionText,
  keyServiceContainerName,
  keyServiceEndpointLines,
  keyServiceEndpointsText,
  keyServiceGrantText,
  keyServiceStageLabel,
  pendingCollectionApprovalId,
} from "../src/lib/keyService";

// 契约测试：关键服务页（实例 / 实例级授权）。
//
// 这里钉住三类容易静默坏掉的东西：
//   1. 线上是 snake_case，页面只认 camelCase —— 归一化字段一旦漏一个，页面就是空白单元格；
//   2. 实例级授权的写入是 POST `/key-services/grants` —— 路径或请求体变了，前端看不出来；
//   3. 授权只有一个来源（人工），线路上的 `grant_source` / `policy_id` 已随策略机制下线。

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
      log_faces: ["DatabaseService"],
      metric_faces: ["DatabaseMetrics"],
      container_id: "c1",
      evidence: ["source=image_tag"],
      last_seen: "2026-12-04T10:00:00Z",
      stage: "active",
      grant: "granted",
      collection: "off",
      intent: "on",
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
      missed_rounds: 0,
      first_seen_at: "2026-12-04T09:30:00Z",
      updated_at: "2026-12-04T10:00:00Z",
    },
  ],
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
    postgres.exposure === "published" &&
    postgres.collectable === true,
  "key-service view fields were not normalized",
);
// 策略机制 0.64 已删：这两个字段不得再出现在视图里。
assert(
  !("policyId" in postgres) && !("grantSource" in postgres),
  "policyId / grantSource 已下线，视图不应再生出这两个字段",
);
const nginx = list.services[1];
assert(
  nginx.version === null && nginx.containerId === null,
  "nullable fields must stay null (not undefined/empty string)",
);
// 旧网关不返回 `exposure`：按 endpoints 推同一口径（空 = 内部资源）。
assert(nginx.exposure === "internal", "missing exposure must fall back to internal");
// 旧网关不返回 `collectable`：没端点一律不可采。
assert(nginx.collectable === false, "empty endpoints must not be collectable");
const legacy = normalizeKeyServiceList({
  ...listPayload,
  services: [
    {
      ...listPayload.services[0],
      collectable: undefined,
      metric_faces: ["DatabaseMetrics"],
    },
    {
      ...listPayload.services[0],
      service_type: "redis",
      collectable: undefined,
      metric_faces: [],
    },
  ],
});
assert(
  legacy.services[0].collectable === true &&
    legacy.services[1].collectable === false,
  "legacy fallback: 有端点的 PG 可按 metric_faces 判可采，没有指标面的 redis 不可采",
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
// 没有宿主端口、但有容器身份：agentd 读 `/proc/<pid>/net` 进容器网络直采 →
// 这是「可达（容器网络）」，不能再标成「内部资源 / 采不到」（否则会让人去发端口）。
const containerView: KeyServiceView = {
  key: "host-1::postgres::wist-field-stack-cost-pg",
  hostId: "host-1",
  serviceType: "postgres",
  version: "16.16",
  identity: { kind: "image", value: "postgres" },
  endpoints: [],
  exposure: "container",
  collectable: true,
  containerId: "c9",
  evidence: [
    "source=image_tag",
    "container=wist-field-stack-cost-pg",
    "identity=image:postgres",
  ],
  lastSeen: "2026-12-04T10:00:00Z",
  stage: "active",
  grant: "granted",
  collection: "off",
  observedCollection: null,
  intent: "on",
  missedRounds: 0,
  firstSeenAt: "2026-12-04T09:00:00Z",
  updatedAt: "2026-12-04T10:00:00Z",
};
// 既没有宿主端点、也定位不到容器：真的采不到。
const unreachableView: KeyServiceView = {
  ...containerView,
  key: "host-1::postgres::5432",
  containerId: null,
  exposure: "internal",
  collectable: false,
  evidence: ["source=path_package"],
};
assert(
  keyServiceContainerName(containerView) === "wist-field-stack-cost-pg",
  "容器名应从 evidence 的 container= 行取",
);
assert(
  keyServiceEndpointsText(containerView) ===
    "wist-field-stack-cost-pg（容器内网）",
  "容器实例的端点列要写容器名，否则多行看起来一模一样",
);
assert(
  keyServiceEndpointsText(unreachableView) === "宿主无端点",
  "既没端点也没容器名时不能凭空说「容器内网」",
);

// 端点列逐条给出（一行一条）：列宽由最长的一条决定，不被「有多少条」撑开。
const multiEndpoints: KeyServiceView = {
  ...postgres,
  endpoints: [
    { protocol: "tcp", bindIp: "0.0.0.0", port: 80 },
    { protocol: "tcp", bindIp: "::", port: 80 },
    { protocol: "tcp", bindIp: "0.0.0.0", port: 443 },
  ],
};
assert(
  keyServiceEndpointLines(multiEndpoints).join("|") ===
    "0.0.0.0:80/tcp|:::80/tcp|0.0.0.0:443/tcp" &&
    keyServiceEndpointLines(containerView).length === 1 &&
    keyServiceEndpointsText(multiEndpoints) ===
      "0.0.0.0:80/tcp · :::80/tcp · 0.0.0.0:443/tcp",
  "端点列要逐条给出（列宽由最长的一条决定），容器实例仍是一条",
);

// ①c 「采集」一列：实际状态与不可采原因合在一起（不再拆两列）。
assert(
  keyServiceCollectionText(postgres) === "未采 · 待下发" &&
    keyServiceCollectionText(containerView) === "未采 · 待下发" &&
    keyServiceCollectionText(unreachableView) ===
      "未采 · 采不到（无宿主端口，也不是容器）" &&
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
  keyServiceBlockedReason(unreachableView) === "宿主无端点，也不是容器（采不到）" &&
    keyServiceBlockedReason({ ...postgres, collectable: false }) ===
      "该类型暂无采集面",
  "不可采集的原因要分开：真没出口 / 该类型无探针",
);
assert(
  keyServiceBlockedReason(postgres) === "" &&
    keyServiceBlockedReason(containerView) === "",
  "可采集时不应给出阻塞原因（容器也算可采）",
);

assert(
  keyServiceGrantText(postgres) === "已授权" &&
    keyServiceGrantText(containerView) === "已授权" &&
    keyServiceGrantText({ ...containerView, grant: "none" }) === "未表态",
  "授权列只分已授权 / 已拒绝 / 未表态（策略机制已删，不再加手动/默认后缀）",
);

// ①d 重复申请（409 `key_service_approval_pending`）：这是**流程状态**，不是系统错误。
assert(
  pendingCollectionApprovalId({
    code: "key_service_approval_pending",
    detail:
      "host-1::mysql::96d5 already has a pending approval apv_host-1_1796612308_b4f53e19",
  }) === "apv_host-1_1796612308_b4f53e19",
  "要从 409 里抽出审批单号（页面用它说人话）",
);
assert(
  pendingCollectionApprovalId({ code: "key_service_approval_pending" }) === "",
  "是这种情况但报文没带单号 → 空串（旧网关）",
);
assert(
  pendingCollectionApprovalId({ code: "other_code", detail: "boom" }) === null &&
    pendingCollectionApprovalId(null) === null &&
    pendingCollectionApprovalId("boom") === null,
  "其它错误不能被当成「已有待审批单」",
);

// ①d agentd 实测的逐目标结果优先（旧网关不返回 → null，回落到旧文案）。
assert(
  postgres.observedCollection === null,
  "旧网关没有 observed_collection：必须归一化成 null，而不是镜像或报错",
);
const observedList = normalizeKeyServiceList({
  ...listPayload,
  services: [
    {
      ...listPayload.services[0],
      observed_collection: {
        status: "succeeded",
        observed_at: "2026-12-04T10:00:05Z",
      },
    },
    {
      ...listPayload.services[0],
      observed_collection: {
        status: "failed",
        error: "connection refused",
        observed_at: "2026-12-04T10:00:05Z",
      },
    },
  ],
});
assert(
  observedList.services[0].observedCollection?.status === "succeeded" &&
    observedList.services[0].observedCollection?.error === null &&
    observedList.services[0].observedCollection?.observedAt ===
      "2026-12-04T10:00:05Z",
  "observed_collection 归一化丢了字段（成功时 error 是缺失键，应为 null）",
);
assert(
  keyServiceCollectionText(observedList.services[0]) === "采集中",
  "实测 succeeded 应显示「采集中」，不再回落「未采 · 待下发」",
);
assert(
  keyServiceCollectionText(observedList.services[1]) ===
    "采集失败：connection refused",
  "实测 failed 要把原因带出来",
);
assert(
  keyServiceCollectionText({
    ...postgres,
    observedCollection: {
      status: "failed",
      error: "x".repeat(60),
      observedAt: "2026-12-04T10:00:05Z",
    },
  }).endsWith("…"),
  "过长的采集错误要截断（不能撑破表格）",
);
assert(
  keyServiceCollectionText({
    ...postgres,
    observedCollection: {
      status: "pending",
      error: null,
      observedAt: "2026-12-04T10:00:05Z",
    },
  }) === "采集准备中",
  "pending 不是失败，文案也不能说成失败",
);

// ②b 开通审批进度（`provisioning`）：把「等人 / 没开通」从「采集失败」里分出来。
//
// 现场：凭据还没投放时 agentd 必然报「读不到密码文件」，那不是故障，是流程的预期结果。
const provisioningCase = (
  state: string | null,
  observed?: { status: string; error: string },
) =>
  normalizeKeyServiceList({
    ...listPayload,
    services: [
      {
        ...listPayload.services[0],
        provisioning:
          state === null
            ? null
            : {
                state,
                approval_id: `apv-${state}`,
                expires_at: "2026-12-07T00:00:00Z",
              },
        ...(observed
          ? {
              observed_collection: {
                status: observed.status,
                error: observed.error,
                observed_at: "2026-12-04T10:00:05Z",
              },
            }
          : {}),
      },
    ],
  }).services[0];

const credentialMissing = {
  status: "failed",
  error: "读不到密码文件 /etc/wist-agentd/secrets/postgres/x/password（该实例未投放凭据）",
};

const pendingView = provisioningCase("pending", credentialMissing);
assert(
  pendingView.provisioning?.state === "pending" &&
    pendingView.provisioning?.approvalId === "apv-pending" &&
    pendingView.provisioning?.expiresAt === "2026-12-07T00:00:00Z",
  "provisioning 归一化丢了字段",
);
assert(
  keyServiceCollectionText(pendingView) === "待审批",
  "有待审单时不能报「采集失败」（凭据还没投放，失败是预期结果）",
);
assert(
  keyServiceCollectionText(provisioningCase("approved", credentialMissing)) ===
    "待签发",
  "已批未签发要说「待签发」，不能与「待审批」混为一谈",
);
assert(
  keyServiceCollectionText(provisioningCase("rejected", credentialMissing)) ===
    "未开通 · 上次申请已驳回",
  "被驳回后应该引导重新申请，而不是让人去修库",
);
assert(
  keyServiceCollectionText(provisioningCase("expired", credentialMissing)) ===
    "未开通 · 上次申请已过期",
  "过期同理",
);
assert(
  keyServiceCollectionText(provisioningCase(null, credentialMissing)) ===
    "未开通",
  "网关说「没有单」且已授权可采 → 未开通",
);
const issuedText = keyServiceCollectionText(provisioningCase("issued", credentialMissing));
assert(
  issuedText.startsWith("采集失败：读不到密码文件") && issuedText.endsWith("…"),
  `已签发过还失败：那是真故障，要带（截断后的）原因，实际：${issuedText}`,
);
assert(
  keyServiceCollectionText(
    provisioningCase("pending", { status: "succeeded", error: "" }),
  ) === "采集中",
  "实测成功优先：已经有数据在采，就不该显示还在等审批",
);
assert(
  // 旧网关（没这个字段）：只能说「待下发」，不能断定「未开通」。
  keyServiceCollectionText(postgres) === "未采 · 待下发",
  "旧网关缺 provisioning 时不能把实例说成「未开通」",
);

// ③ 请求路径 / 方法 / 请求体。
const calls: { url: string; init?: RequestInit }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, init });
  return Response.json(
    url.includes("/key-services/grants")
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

// ④ 服务列表页：/key-services 是**跨主机**清单 + 实例级授权（观测菜单）。
//
// 主机页的「关键服务」回答「这台机器上有什么」；这一页回答「整个机队识别出了
// 哪些服务、谁还没授权」。数据来自同一份 `/key-services` 快照（不带 host_id）。
const app = read("src/App.tsx");
const nav = read("src/components/SubsystemAdminTopNavigation.tsx");
const statusBar = read("src/components/AppStatusBar.tsx");
const readme = read("README.md");
const serviceListPage = read("src/components/SubsystemServiceListPage.tsx");
assert(
  existsSync(join(root, "src/components/SubsystemServiceListPage.tsx")) &&
    app.includes("<SubsystemServiceListPage />"),
  "服务列表页应存在并挂到路由",
);
assert(
  /path="\/key-services"[\s\S]{0,80}<SubsystemServiceListPage \/>/.test(app),
  "/key-services 应挂到服务列表页（不再重定向到 /hosts）",
);
assert(
  nav.includes('to: "/key-services"'),
  "观测菜单应有「服务列表」入口",
);
assert(
  statusBar.includes('case "/key-services"'),
  "面包屑应有 /key-services 的 case",
);
assert(
  readme.includes("| `/key-services` |"),
  "README 路由表应有 /key-services",
);
// 跨主机查询与授权动作必须是这一页自己的能力，不能只搭个表格。
assert(
  serviceListPage.includes("useKeyServices") &&
    serviceListPage.includes("usePutKeyServiceGrants") &&
    serviceListPage.includes("useRequestDatabaseCollection"),
  "服务列表页应同时有跨主机查询、实例级授权与数据库采集审批",
);
assert(
  serviceListPage.includes("reachabilityFilter") &&
    serviceListPage.includes("categoryFilter") &&
    serviceListPage.includes("KEY_SERVICE_CATEGORIES"),
  "服务列表页应提供可达性（可达/不可达）与服务类别（数据库/消息中间件…）筛选",
);

// 端点列必须窄：列宽由**最长的一条端点**决定，而不是由**有多少条**决定。
// 一行一条 + 超过两行折成「+N」，否则一台宿主发布 4 个端口就能把表撑出横向滚动条、操作列被挤出视口。
assert(
  serviceListPage.includes("<KeyServiceEndpointsCell") &&
    read("src/components/SubsystemAgentKeyServicesPage.tsx").includes(
      "<KeyServiceEndpointsCell",
    ) &&
    read("src/components/KeyServiceEndpointsCell.tsx").includes(
      "styles.endpointLine",
    ) &&
    read("src/components/SubsystemAgentKeyServicesPage.module.css").includes(
      "text-overflow: ellipsis",
    ),
  "端点列要一行一条、最多两行 + 「+N」（完整值放 title），两个关键服务页都要用",
);

// 重复申请（409）要在提示栏里说人话，而不是红错栏；已在审批链路里的实例动作位不再挂
// 「申请采集」（否则点了就 409）。
assert(
  serviceListPage.includes("pendingCollectionApprovalId") &&
    serviceListPage.includes("styles.notice") &&
    serviceListPage.includes("awaitingApproval") &&
    serviceListPage.includes("\"/approvals\""),
  "已有待审批单：用提示栏 + 跳审批页，不要红错栏 / 不要再挂「申请采集」",
);

// ⑤ 主机页 tab：关键服务只剩这一个入口。
const featureNav = read("src/components/AgentFeatureNav.tsx");
const hostPage = read("src/components/SubsystemAgentKeyServicesPage.tsx");
const keyServiceLib = read("src/lib/keyService.ts");

// 容器内网 / 内部资源：端点列不能空着，且要能和「已授权」区分开。
assert(
  hostPage.includes("keyServiceExposureLabel") &&
    hostPage.includes("internalBadge") &&
    keyServiceLib.includes("容器内网") &&
    read("src/components/SubsystemAgentKeyServicesPage.module.css").includes(
      ".internalBadge",
    ),
  "主机页要标出「容器网络 / 内部资源」（文案 / 徽标样式）",
);
// 「采集意愿」/「可采集」/「实际采集」三列已合并为「采集」：实际状态 + 不可采原因。
assert(
  hostPage.includes("keyServiceCollectionText") &&
    !hostPage.includes("采集意愿") &&
    !hostPage.includes("可采集") &&
    !hostPage.includes("实际采集"),
  "主机页应使用合并后的「采集」列",
);
assert(
  !hostPage.includes('t("策略", "Policy")'),
  "主机页实例表不再有独立的「策略」列（id 进悬浮提示）",
);
// 授权以实例为单位，但只有一个动作面：勾选 → 批量条（行内不再放单例按钮，避免两套语义）。
assert(
  hostPage.includes("usePutKeyServiceGrants") &&
    hostPage.includes("useRowSelection") &&
    hostPage.includes('decide("grant", selectedKeys)') &&
    !hostPage.includes("[service.key]"),
  "主机页应只保留批量授权入口（行内单例按钮已移除）",
);
assert(
  hostPage.includes('t("允许采集", "Allow")') &&
    hostPage.includes('t("禁止采集", "Deny")') &&
    hostPage.includes('t("恢复默认", "Reset to default")') &&
    hostPage.includes("selectedKeys") &&
    hostPage.includes("toggleAll"),
  "批量操作条（允许 / 禁止 / 恢复默认 + 全选）缺失",
);
// 实例表不再有操作列（单例动作已并入批量条）。
assert(
  !hostPage.includes("styles.actionsHead") &&
    !hostPage.includes("styles.actionsCell") &&
    !read("src/components/SubsystemAgentKeyServicesPage.module.css").includes(
      ".actionsCell",
    ),
  "实例表不应再有行内操作列",
);
// 批量「恢复默认」只对有人工决定的实例生效；否则只是一个空操作。
assert(
  hostPage.includes("selectedManualKeys") &&
    hostPage.includes('decide("inherit", selectedManualKeys)'),
  "批量恢复默认应对没有人工决定的选中项禁用",
);
assert(
  !hostPage.includes("keyServicePolicyCommand"),
  "页面不应再写主机 × 类型策略",
);
assert(
  featureNav.includes('"key-services"') &&
    featureNav.includes('t("关键服务", "Key services")'),
  "主机页 tab 条缺少「关键服务」",
);
// 位置：紧跟「主机指标」、「授权」之前（主机画像的第一层）。
const metricsAt = featureNav.indexOf('t("主机指标", "Host metrics")');
const keyServicesAt = featureNav.indexOf('t("关键服务", "Key services")');
const workAt = featureNav.indexOf('t("授权", "Authorization")');
assert(
  metricsAt >= 0 && keyServicesAt > metricsAt && workAt > keyServicesAt,
  "「关键服务」应紧跟「主机指标」、排在「授权」之前",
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

// ⑥ 服务面 / 系统面分流：系统采集页不再展示服务面，服务面在 关键服务 → 服务采集。
const workView = read("src/components/SubsystemAgentWorkView.tsx");
assert(
  hostPage.includes('t("服务实例", "Service instances")') &&
    hostPage.includes('t("服务采集", "Service collection")') &&
    // 分面聚合已抽成纯函数（可在 tests/key-service-faces.test.ts 里直接跑）。
    read("src/components/keyServiceFaceRows.ts").includes("metricFaces"),
  "主机页缺少 服务实例 / 服务采集 子 tab（或服务面分组没接上）",
);
assert(
  workView.includes("familyScope") &&
    !existsSync(join(root, "src/lib/collectionScopes.ts")),
  "系统采集页按目录 scope 分流，前端不再维护手写作用域常量",
);
assert(
  featureNav.includes('t("授权", "Authorization")') &&
    !featureNav.includes('t("采集工作", "Collection work")') &&
    !featureNav.includes('t("系统采集", "System collection")'),
  "主机 tab 应改名为「授权」",
);

console.log(
  "key-service page contract: OK (归一化 / 请求形状 / 主机页入口 / 服务列表页)",
);
