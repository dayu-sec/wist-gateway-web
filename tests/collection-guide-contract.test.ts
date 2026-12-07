import { strict as assert } from "node:assert";
import {
  CLOUD_ALIYUN_POLICIES,
  CLOUD_ERROR_ROWS,
  CLOUD_HARVEST_CONFIG_ALIYUN,
  CLOUD_HARVEST_CONFIG_TENCENT,
  CLOUD_SUBACCOUNT_NAME,
  CLOUD_TENCENT_POLICY,
  COLLECTION_STATUS_DOCS,
  DB_GATING_ROWS,
  DB_KEY_RULES,
  DB_SECRET_LAYOUT,
  DORIS_SQL,
  KAFKA_SECRET_LAYOUT,
  KAFKA_TUNING,
  MYSQL_SQL,
  PG_SQL,
} from "../src/components/collectionGuideContent";

/**
 * 「采集指南」页的内容契约。
 *
 * 这页曾经落后于实现（单元早就 `active` 了，还写着「draft、配了也不会采」），
 * 而这种错只会让人白做一遍动作、且没有任何测试会红。所以把**与代码约定绑定的运维事实**
 * 钉在这里：凭据 key 口径、门控条件、SQL 权限、状态闭集。
 */

// ── 凭据 key：必须与 agentd `db_source::credential_key` 的回退顺序一致 ──────────
const EXPECTED_KEY_PREFIX: Record<string, string> = {
  host: "port-",
  container: "container-",
  k8s: "pod-",
  // 容器名拿不到时退到容器 ID（降级）；**不再**有 `addr-<ip>-<port>`：IP 会变，
  // 且网关的 key 空间里没有这种形状，产出来永远匹配不上。
  fallback: "container-",
};

assert.deepEqual(
  DB_KEY_RULES.map((rule) => rule.id),
  ["host", "container", "k8s", "fallback"],
  "四种实例范围的顺序：宿主 → 容器 → k8s → 回退",
);

for (const rule of DB_KEY_RULES) {
  assert.ok(
    rule.key.startsWith(EXPECTED_KEY_PREFIX[rule.id]),
    `${rule.id}: 目录名口径要以 ${EXPECTED_KEY_PREFIX[rule.id]} 开头（实际 ${rule.key}）`,
  );
  assert.ok(
    rule.example.startsWith(EXPECTED_KEY_PREFIX[rule.id]),
    `${rule.id}: 例子要和口径同前缀（实际 ${rule.example}）`,
  );
  assert.ok(
    rule.scopeZh.trim().length > 0 && rule.scopeEn.trim().length > 0,
    `${rule.id}: 两种语言都不能留空`,
  );
}

// ── 凭据投放：路径与权限是硬约定 ────────────────────────────────────────────
for (const path of [
  "/etc/wist-agentd/secrets/postgres/",
  "/etc/wist-agentd/secrets/mysql/",
  "/etc/wist-agentd/secrets/doris/",
]) {
  assert.ok(DB_SECRET_LAYOUT.includes(path), `凭据布局要覆盖 ${path}`);
}
assert.ok(DB_SECRET_LAYOUT.includes("container-"), "要给出容器场景（容器名作 key）");
assert.ok(
  DB_SECRET_LAYOUT.includes("pod-prod-mysql-0"),
  "k8s 场景要给出 pod-<namespace>-<pod> 的目录（agentd 用 pod 名作身份）",
);
assert.ok(DB_SECRET_LAYOUT.includes("ca.pem"), "要提到可选的 CA 文件");
assert.ok(
  DB_SECRET_LAYOUT.includes("install -d -m 700") &&
    DB_SECRET_LAYOUT.includes("install -m 600"),
  "投放示例要带上目录 700 / 文件 600（防同机其他用户读走口令）",
);
assert.ok(
  !DB_SECRET_LAYOUT.includes("password=") && !DB_SECRET_LAYOUT.includes("PASSWORD="),
  "不要把口令写进命令行（会进 shell 历史/进程表）",
);

// ── 门控：mac 单元必须写清条件，Linux 单元没有条件 ──────────────────────────
assert.equal(DB_GATING_ROWS.length, 6, "三个 Linux + 三个 macOS 指标单元");
const macRows = DB_GATING_ROWS.filter((row) => row.platform === "macos");
assert.equal(macRows.length, 3);
for (const row of macRows) {
  assert.ok(
    row.condition.includes("container:"),
    `${row.unit}: macOS 上必须能靠容器名门控（Docker 里的库没有宿主进程）`,
  );
  assert.ok(
    row.summaryZh.trim().length > 0 && row.summaryEn.trim().length > 0,
    `${row.unit}: 两种语言都不能留空`,
  );
}
for (const row of DB_GATING_ROWS.filter((row) => row.platform === "linux")) {
  assert.equal(row.condition, "", `${row.unit}: Linux 指标单元随包派发，没有 match`);
}

// ── SQL：只读权限，且各产品要的不一样 ───────────────────────────────────────
assert.ok(PG_SQL.includes("pg_read_all_stats"), "PG 必须授予 pg_read_all_stats");
assert.ok(PG_SQL.includes("GRANT CONNECT ON DATABASE postgres"), "PG 要能连维护库");
assert.ok(
  !PG_SQL.includes("REPLICATION CLIENT"),
  "REPLICATION CLIENT 是 MySQL 的权限，别混进 PG",
);
assert.ok(
  MYSQL_SQL.includes("PROCESS") && MYSQL_SQL.includes("REPLICATION CLIENT"),
  "MySQL 需要 PROCESS + REPLICATION CLIENT",
);
assert.ok(!MYSQL_SQL.includes("pg_read_all_stats"), "别把 PG 的权限混进 MySQL");
assert.ok(
  DORIS_SQL.includes("不需要额外 GRANT"),
  "Doris 4.x 实测默认权限够用，页面要这么写",
);

// ── 状态闭集：与契约 `AgentLocalCollection.status` 对齐 ────────────────────
assert.deepEqual(
  COLLECTION_STATUS_DOCS.map((doc) => doc.status).sort(),
  ["degraded", "failed", "ok", "paused", "unknown"],
  "采集结果只有这五个状态",
);
for (const doc of COLLECTION_STATUS_DOCS) {
  assert.ok(doc.zh.trim().length > 0 && doc.en.trim().length > 0);
}

// ── 云账号：两端子账号名固定 / 阿里云三条策略 / 腾讯云自定义策略 ───────────
//
// 开通走控制台（不靠 CLI），所以页面上钉的不是命令，而是「名字固定」与「到底要哪些权限」。
assert.equal(
  CLOUD_SUBACCOUNT_NAME,
  "wist-harvest-readonly",
  "云账号：子账号名已与开通约定对齐（改这里等于改所有站点的命名）",
);
for (const policy of [
  "AliyunECSReadOnlyAccess",
  "AliyunVPCReadOnlyAccess",
  "AliyunBSSReadOnlyAccess",
]) {
  assert.ok(
    CLOUD_ALIYUN_POLICIES.includes(policy),
    `云账号：要给出系统策略 ${policy}`,
  );
}
assert.equal(
  CLOUD_ALIYUN_POLICIES.split("\n").filter((line) => /^Aliyun/.test(line.trim()))
    .length,
  3,
  "云账号：正好三条系统策略（多出来的会让人以为是必需的）",
);
assert.ok(
  /成本费用读取[\s\S]*AliyunBSSReadOnlyAccess/.test(CLOUD_ALIYUN_POLICIES),
  "云账号：成本费用读取要单独标注，不能混在三条里看不出哪条是它",
);
assert.ok(
  !/\baliyun\b/.test(CLOUD_ALIYUN_POLICIES),
  "云账号：策略清单只列名字，不要夹 CLI 命令（开通在控制台完成）",
);

// 腾讯云：策略是**自定义 JSON**，必须是合法 JSON 且 action 与采集器一致。
const tencentPolicy = JSON.parse(CLOUD_TENCENT_POLICY) as {
  version: string;
  statement: Array<{ effect: string; action: string[]; resource: string[] }>;
};
assert.equal(tencentPolicy.version, "2.0", "腾讯云策略要用 CAM 语法 version 2.0");
assert.equal(tencentPolicy.statement.length, 1, "一条 statement 就够了");
assert.equal(tencentPolicy.statement[0].effect, "allow");
assert.deepEqual(tencentPolicy.statement[0].resource, ["*"]);
assert.deepEqual(
  [...tencentPolicy.statement[0].action].sort(),
  [
    "billing:DescribeBillDetail",
    "billing:DescribeBillResourceSummary",
    "cvm:DescribeInstances",
    "cvm:DescribeRegions",
    "tag:DescribeProjects",
    "vpc:DescribeAddresses",
    "vpc:DescribeSubnets",
    "vpc:DescribeVpcs",
  ],
  "腾讯云：action 必须与 harvest-tencent 实际调用的一致（多写等于多授权，少写就是缺数据）",
);
assert.ok(
  tencentPolicy.statement[0].action.every((a) => a.includes(":Describe")),
  "腾讯云：只授 Describe（只读），不要混进写权限",
);

assert.deepEqual(
  CLOUD_ERROR_ROWS.map((row) => row.code).sort(),
  ["Forbidden.RAM", "NotAuthorized"],
  "云账号：阿里云资源域与财务域的错误码都要写（少一个就会把「账单空」当成采不到）",
);
for (const row of CLOUD_ERROR_ROWS) {
  assert.ok(
    row.domainZh.trim().length > 0 && row.domainEn.trim().length > 0,
    `${row.code}: 两种语言都不能留空`,
  );
  assert.ok(
    row.symptomZh.trim().length > 0 && row.symptomEn.trim().length > 0,
    `${row.code}: 要写现场表现，否则看不出「healthy 但不干活」`,
  );
}
assert.ok(
  CLOUD_ERROR_ROWS.find((row) => row.code === "Forbidden.RAM")?.domainZh.includes(
    "资源域",
  ),
  "Forbidden.RAM 属于资源域（ECS / VPC）",
);
assert.ok(
  CLOUD_ERROR_ROWS.find((row) => row.code === "NotAuthorized")?.domainZh.includes(
    "财务域",
  ),
  "NotAuthorized 属于财务域（BSS）—— 不是 Forbidden.RAM",
);

// 两端的凭据字段名不同：错一个，harvest 就报「secret not found」。
assert.ok(
  CLOUD_HARVEST_CONFIG_ALIYUN.includes("ali_secretid") &&
    CLOUD_HARVEST_CONFIG_ALIYUN.includes("ali_secretkey"),
  "阿里云：凭据字段要与 harvest 的 [credential] 一致（ali_secretid / ali_secretkey）",
);
assert.ok(
  CLOUD_HARVEST_CONFIG_TENCENT.includes("toc_secretid") &&
    CLOUD_HARVEST_CONFIG_TENCENT.includes("toc_secretkey"),
  "腾讯云：凭据字段是 toc_secretid / toc_secretkey（与网关栈现场一致）",
);
for (const block of [CLOUD_HARVEST_CONFIG_ALIYUN, CLOUD_HARVEST_CONFIG_TENCENT]) {
  assert.ok(
    !block.includes("LTAI") && !block.includes("AKID"),
    "云账号：页面里不要出现真实密钥的前缀示例（占位符就够）",
  );
  assert.ok(
    block.includes("HARVEST_SOURCE_CODE") &&
      block.includes("HARVEST_BILLING_ACCOUNT"),
    "云账号：站点值要写 source_code（下游匹配键）与 billing_account（只有成本用）",
  );
}
assert.ok(
  CLOUD_HARVEST_CONFIG_ALIYUN.includes("ALIYUN") &&
    CLOUD_HARVEST_CONFIG_TENCENT.includes("TENCENT_CLOUD"),
  "云账号：HARVEST_VENDOR 取值必须是枚举里的 ALIYUN / TENCENT_CLOUD",
);
assert.notEqual(
  CLOUD_HARVEST_CONFIG_ALIYUN
    .split("\n")
    .find((line) => line.startsWith("HARVEST_SOURCE_CODE")),
  CLOUD_HARVEST_CONFIG_TENCENT
    .split("\n")
    .find((line) => line.startsWith("HARVEST_SOURCE_CODE")),
  "云账号：两端 source_code 不能相同（它是下游的资源匹配键）",
);

// ── Kafka 侧没被这次改动带坏 ───────────────────────────────────────────────
assert.ok(KAFKA_SECRET_LAYOUT.includes("/etc/wist-agentd/secrets/kafka/probe"));
assert.ok(KAFKA_SECRET_LAYOUT.includes("/etc/wist-agentd/secrets/kafka/ca.pem"));
assert.ok(KAFKA_TUNING.includes("[kafka]"), "Kafka 调优段仍在");

console.log(
  "collection guide content: OK（key 口径 / 凭据路径 / 门控 / SQL / 状态闭集 / 云账号）",
);
