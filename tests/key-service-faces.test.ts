import { strict as assert } from "node:assert";
import type { KeyServiceView } from "../src/api";
import {
  groupKeyServicesByFamily,
  keyServiceInstanceLabel,
  keyServiceInstanceRank,
} from "../src/components/keyServiceFaceRows";
import {
  keyServiceCategoryOf,
  keyServiceCollectionLabel,
  keyServiceCollectionReason,
  keyServiceReachabilityOf,
} from "../src/lib/keyService";

/**
 * 「服务采集」页的聚合契约。
 *
 * 这里固化的是一句最容易说错的话：「N 个采集中」。`collection` 是采集器启停的旧字段
 * （阶段 3 恒为 `off`），一手事实是 agentd 逐目标上报的 `observedCollection`。
 * 现场就踩过：三个实例真的在采，卡片却写着「0 采集中」。
 */

function service(
  overrides: Partial<KeyServiceView> & { key: string },
): KeyServiceView {
  return {
    hostId: "host-a",
    serviceType: "postgres",
    version: "16",
    identity: { kind: "image", value: "postgres" },
    endpoints: [{ protocol: "tcp", bindIp: "127.0.0.1", port: 55439 }],
    exposure: "published",
    collectable: true,
    logFaces: [],
    metricFaces: ["DatabaseMetrics"],
    containerId: "abc",
    evidence: [],
    lastSeen: "2026-12-06T00:00:00Z",
    stage: "active",
    grant: "granted",
    collection: "off",
    observedCollection: null,
    intent: "on",
    missedRounds: 0,
    firstSeenAt: "2026-12-05T00:00:00Z",
    updatedAt: "2026-12-06T00:00:00Z",
    ...overrides,
  };
}

const OBSERVED_AT = "2026-12-06T03:42:21Z";

// 1) 实测优先：`collection` 还是 `off`，但 agentd 说采上了 → 必须计入「采集中」。
const collecting = service({
  key: "host-a::postgres::55439",
  containerId: "c1",
  evidence: ["container=warp-hub-dev-pg"],
  observedCollection: { status: "succeeded", error: null, observedAt: OBSERVED_AT },
});
// 2) 失败：带原因，必须单独计数并排在最前。
const failing = service({
  key: "host-a::postgres::55432",
  containerId: "c2",
  evidence: ["container=wist-center-stack-postgres"],
  observedCollection: {
    status: "failed",
    error: "读不到密码文件 /etc/wist-agentd/secrets/postgres/container-wist-center-stack-postgres/password",
    observedAt: OBSERVED_AT,
  },
});
// 3) 可采但还没采上（无实测结果）。
const idle = service({
  key: "host-a::postgres::55433",
  containerId: "c3",
  evidence: ["container=wist-atlas-stack-postgres"],
  grant: "none",
});
// 4) 既没宿主端口、也定位不到容器 → 真的采不到。
//    （只在容器内网的实例已经可采了：agentd 进容器网络直采，见下面的可达性断言。）
const unreachable = service({
  key: "host-a::postgres::wist-field-stack-cost-pg",
  collectable: false,
  endpoints: [],
  containerId: null,
  exposure: "internal",
});

const groups = groupKeyServicesByFamily([
  collecting,
  failing,
  idle,
  unreachable,
  service({
    key: "host-a::redis::6379",
    serviceType: "redis",
    collectable: false,
    logFaces: ["DatabaseService"],
    metricFaces: [],
    containerId: "c9",
    endpoints: [{ protocol: "tcp", bindIp: "127.0.0.1", port: 6379 }],
  }),
  service({
    key: "host-a::mongodb::27017",
    serviceType: "mongodb",
    collectable: false,
    logFaces: [],
    metricFaces: [],
    containerId: null,
    endpoints: [],
  }),
]);

const database = groups.find((group) => group.family === "DatabaseMetrics");
assert.ok(database, "数据库实例必须归到 DatabaseMetrics");
assert.equal(database.total, 4);
assert.equal(database.collectable, 3, "没发布端口的实例不算可采");
assert.equal(database.granted, 3);
assert.equal(
  database.collecting,
  1,
  "`collection=off` 但有实测 succeeded 的实例必须计入「采集中」（否则页面永远是 0）",
);
assert.equal(database.failing, 1, "失败实例要单独计数");

// 分实例：全部保留（聚合只是汇总，不是过滤）。
assert.equal(
  database.instances.length,
  4,
  "面级聚合不能把实例吃掉，否则指不出是哪一个没采上",
);

// 排序：问题优先。
assert.deepEqual(
  database.instances.map((item) => item.key),
  [
    "host-a::postgres::55432", // 失败
    "host-a::postgres::55433", // 可采未采
    "host-a::postgres::55439", // 在采
    "host-a::postgres::wist-field-stack-cost-pg", // 采不到
  ],
  "失败排最前，运维打开这张卡是为了看哪儿坏了",
);
assert.equal(keyServiceInstanceRank(failing), 0);
assert.equal(keyServiceInstanceRank(unreachable), 3);

// 实例展示名：容器名优先（重建不变），没有容器名才退回宿主端点。
assert.equal(keyServiceInstanceLabel(collecting), "warp-hub-dev-pg");
assert.equal(
  keyServiceInstanceLabel(
    service({
      key: "host-a::postgres::5432",
      containerId: null,
      endpoints: [{ protocol: "tcp", bindIp: "10.0.0.5", port: 5432 }],
    }),
  ),
  "10.0.0.5:5432/tcp",
);

// 没有采集面的类型：单独成组，`family = null`，且不计入可采。
const none = groups.find((group) => group.family === null);
assert.ok(none, "mongodb 这类没有采集面的实例要单独成组，而不是被塞进某个面");
assert.equal(none.total, 1);
assert.equal(none.collectable, 0);
assert.equal(none.collecting, 0);
// 有日志面、没有指标面的服务（redis → DatabaseService）按日志面成组。
const logOnly = groups.find((group) => group.family === "DatabaseService");
assert.ok(logOnly, "redis 这类日志服务要按 profile 的 log_faces 成组");
assert.equal(logOnly.total, 1);
assert.equal(logOnly.collectable, 0);

// 旧网关（没上报 observedCollection）：回落到 `collection`。
const legacy = groupKeyServicesByFamily([
  service({ key: "host-a::postgres::5432", collection: "on" }),
  service({ key: "host-a::mysql::3306", serviceType: "mysql", collection: "failing" }),
]).find((group) => group.family === "DatabaseMetrics");
assert.ok(legacy);
assert.equal(legacy.total, 2);
assert.equal(legacy.collecting, 1, "旧网关只能靠 `collection` 判定");
assert.equal(legacy.failing, 1);

// 5) 待审批 / 未开通不算「失败」。
//
// 凭据还没投放时 agentd 也会报「读不到密码文件」 —— 那是流程的预期结果。
// 把它们计入「N 失败」，卡片会同时显示「待审批」和「1 失败」，自相矛盾。
const awaiting = service({
  key: "host-a::postgres::55440",
  containerId: "c5",
  evidence: ["container=wist-new-pg"],
  grant: "none",
  provisioning: {
    state: "pending",
    approvalId: "apv-1",
    expiresAt: "2026-12-07T00:00:00Z",
  },
  observedCollection: {
    status: "failed",
    error: "读不到密码文件",
    observedAt: OBSERVED_AT,
  },
});
const awaitingGroup = groupKeyServicesByFamily([awaiting])[0];
assert.equal(awaitingGroup.failing, 0, "待审批不能计入「N 失败」");
assert.equal(awaitingGroup.collecting, 0);
assert.equal(
  keyServiceInstanceRank(awaiting),
  1,
  "待审批属于「可采但还没在采」，不是失败"
);
assert.equal(keyServiceCollectionLabel(awaiting), "待审批");
// 行内**不能**再贴「读不到密码文件」：卡片会变成「待审批 + 一大段红色报错」的自相矛盾体。
assert.equal(
  keyServiceCollectionReason(awaiting),
  null,
  "待审批不该贴 agentd 的错误文本"
);
// 真失败仍然要把原因带出来（否则运维只知道失败，不知道为什么）。
assert.equal(
  keyServiceCollectionReason(failing),
  "读不到密码文件 /etc/wist-agentd/secrets/postgres/container-wist-center-stack-postgres/password",
  "真失败必须带原因"
);

// 5b) 凭据已签发（`issued`）但还没有一手观测：是「已开通 · 等待上报」，
//     不能落到底兜显示成「未采 · 待下发」——12 号机器上 mysql/PG 就是这么被看错的。
const issued = service({
  key: "host-a::postgres::55442",
  containerId: "c7",
  evidence: ["container=test-postgres-1"],
  provisioning: {
    state: "issued",
    approvalId: "apv-2",
    expiresAt: "2026-12-07T00:00:00Z",
  },
  observedCollection: null,
});
assert.equal(keyServiceCollectionLabel(issued), "已开通 · 等待上报");
assert.equal(
  keyServiceInstanceRank(issued),
  1,
  "等上报属于「可采但还没在采」，不是失败"
);
assert.equal(
  keyServiceCollectionReason(issued),
  null,
  "等上报不贴 agentd 的错误文本"
);

// 已签发但 agentd 真的报了失败（比如密码文件目录对不上）：不能拿「已开通」盖住故障。
const issuedFailing = service({
  key: "host-a::mysql::3306",
  serviceType: "mysql",
  containerId: "c8",
  evidence: ["container=mysql"],
  provisioning: {
    state: "issued",
    approvalId: "apv-3",
    expiresAt: "2026-12-07T00:00:00Z",
  },
  observedCollection: {
    status: "failed",
    error: "读不到密码文件 /etc/wist-agentd/secrets/mysql/container-mysql/password",
    observedAt: OBSERVED_AT,
  },
});
assert.equal(
  keyServiceCollectionLabel(issuedFailing),
  "采集失败",
  "已签发 + 实测失败：必须报失败，否则「已开通」会把真故障盖住"
);
assert.equal(
  keyServiceCollectionReason(issuedFailing),
  "读不到密码文件 /etc/wist-agentd/secrets/mysql/container-mysql/password"
);

// 已签发但 agentd 只报了「准备中」：仍是等上报，不是失败也不是待下发。
const issuedPreparing = service({
  key: "host-a::doris::9030",
  serviceType: "doris",
  containerId: "c10",
  evidence: ["container=doris-fe"],
  provisioning: {
    state: "issued",
    approvalId: "apv-4",
    expiresAt: "2026-12-07T00:00:00Z",
  },
  observedCollection: { status: "pending", error: null, observedAt: OBSERVED_AT },
});
assert.equal(keyServiceCollectionLabel(issuedPreparing), "已开通 · 等待上报");

// 旧网关没有 observedCollection 但 `collection = on`：一手事实仍优先，不能被「等上报」盖掉。
const issuedLegacyOn = service({
  key: "host-a::postgres::55443",
  containerId: "c11",
  provisioning: {
    state: "issued",
    approvalId: "apv-5",
    expiresAt: "2026-12-07T00:00:00Z",
  },
  collection: "on",
});
assert.equal(
  keyServiceCollectionLabel(issuedLegacyOn),
  "采集中",
  "有实测 / 旧字段说在采，就不能降级成「等待上报」"
);

// 审批链路的其余状态不能被新增分支吞掉。
for (const [state, label] of [
  ["approved", "待签发"],
  ["rejected", "未开通 · 上次申请已驳回"],
  ["expired", "未开通 · 上次申请已过期"],
  ["unknown", "未采 · 待下发"],
] as const) {
  assert.equal(
    keyServiceCollectionLabel(
      service({
        key: `host-a::postgres::55${state.length}`,
        containerId: "c12",
        provisioning: { state, approvalId: `apv-${state}`, expiresAt: "" },
      })
    ),
    label,
    `provisioning=${state} 的文案被改了`
  );
}

// 6) 网关说「没有单」且已授权可采 → 未开通（灰色，引导去申请）。
const notProvisioned = service({
  key: "host-a::postgres::55441",
  containerId: "c6",
  evidence: ["container=wist-idle-pg"],
  provisioning: null,
});
assert.equal(keyServiceCollectionLabel(notProvisioned), "未开通");
assert.equal(
  keyServiceCollectionReason(notProvisioned),
  null,
  "未开通同理：不贴「读不到密码文件」"
);
assert.equal(
  keyServiceCollectionLabel(service({ key: "x::postgres::1" })),
  "未采 · 待下发",
  "旧网关（字段缺失）不能断言「未开通」"
);

// 7) Kafka 没有凭据开通流程：`not_required`（新网关）/ `null`（旧网关）都不是「未开通」。
//
// 把它说成「未开通」会让人一直去点「申请采集」，而这条链路只需要授权。
const kafkaCollecting = service({
  key: "host-a::kafka::9092",
  serviceType: "kafka",
  containerId: null,
  endpoints: [{ protocol: "tcp", bindIp: "0.0.0.0", port: 9092 }],
  provisioning: { state: "not_required", approvalId: "", expiresAt: "" },
  observedCollection: { status: "succeeded", error: null, observedAt: OBSERVED_AT },
});
assert.equal(keyServiceCollectionLabel(kafkaCollecting), "采集中");

const kafkaFailing = service({
  key: "host-a::kafka::9093",
  serviceType: "kafka",
  containerId: null,
  endpoints: [{ protocol: "tcp", bindIp: "0.0.0.0", port: 9093 }],
  provisioning: { state: "not_required", approvalId: "", expiresAt: "" },
  observedCollection: {
    status: "failed",
    error: "broker 连不上：connection refused",
    observedAt: OBSERVED_AT,
  },
});
assert.equal(
  keyServiceCollectionLabel(kafkaFailing),
  "采集失败",
  "Kafka 真失败要说失败，不能因为「没有单」就被盖成未开通"
);
assert.equal(
  keyServiceCollectionReason(kafkaFailing),
  "broker 连不上：connection refused"
);

const kafkaLegacy = service({
  key: "host-a::kafka::9094",
  serviceType: "kafka",
  containerId: null,
  endpoints: [{ protocol: "tcp", bindIp: "0.0.0.0", port: 9094 }],
  provisioning: null,
});
assert.equal(
  keyServiceCollectionLabel(kafkaLegacy),
  "未采 · 待下发",
  "旧网关对 Kafka 也返回 null，不能读成未开通"
);

// 8) 服务类别 / 可达性筛选口径（页面下拉与测试共用同一份映射）。
const categories: [string, string][] = [
  ["postgres", "database"],
  ["mysql", "database"],
  ["doris", "database"],
  ["mongodb", "database"],
  ["clickhouse", "database"],
  ["oracle", "database"],
  ["redis", "cache"],
  ["memcached", "cache"],
  ["kafka", "message_queue"],
  ["rabbitmq", "message_queue"],
  ["nats", "message_queue"],
  ["pulsar", "message_queue"],
  ["rocketmq", "message_queue"],
  ["nginx", "web_proxy"],
  ["envoy", "web_proxy"],
  ["something-new", "other"],
];
for (const [type, expected] of categories) {
  assert.equal(keyServiceCategoryOf(type), expected, `${type} 应归类为 ${expected}`);
}
assert.equal(
  keyServiceReachabilityOf(collecting),
  "published",
  "有宿主端点 = 可达",
);
assert.equal(
  keyServiceReachabilityOf(unreachable),
  "internal",
  "既没宿主端点也不是容器 = 不可达",
);
assert.equal(
  keyServiceReachabilityOf(
    service({ key: "x::postgres::container-pg", endpoints: [], exposure: "container" }),
  ),
  "container",
  "没有宿主端口但有容器身份 = 可达（容器网络）",
);
assert.equal(
  keyServiceReachabilityOf(service({ key: "x::internal::1", exposure: "internal" })),
  "internal",
  "exposure=internal 与端点为空同一口径",
);

console.log("key-service faces: OK");
