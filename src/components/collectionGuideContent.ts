// 「采集指南」页的**内容数据**。
//
// 为什么单独一个模块：这些字符串是**和代码约定对齐的运维事实**（凭据路径、key 口径、
// SQL 权限、门控条件），一旦和 agentd / 知识库脱节，页面就会教人做错事（例如单元已经
// `active` 了，页面还写着「draft、配了也不会采」）。抽出来是为了让
// `tests/collection-guide-contract.test.ts` 能直接钉住这些事实。

export const KAFKA_SECRET_LAYOUT = `/etc/wist-agentd/secrets/kafka/probe     # SASL 密码（broker 是 SASL_* 协议时才需要）
/etc/wist-agentd/secrets/kafka/ca.pem    # 可选：私有 CA（存在才用，否则用系统根证书）`;

export const KAFKA_TUNING = `[kafka]
# 端点 / 协议 / SASL 机制都由自探决定，这一段只用来调采集节奏（都可省略）
interval_ms          = 30000    # 拓扑与容量；metadata 一次拿全集群，很便宜
lag_interval_ms      = 60000    # 消费组积压；成本主项，单独节奏
max_groups           = 200      # 单轮最多查多少个组（超出按组名稳定截断）
lag_threshold        = 1000     # 白名单为空时，只发总 lag 超过该值的组
# lag_group_allowlist = ["orders-prod", "payments-prod"]   # 非空时忽略阈值`;

/** 凭据目录名的四种口径（与 agentd `discovery/db_source.rs::credential_key` 一一对应）。 */
export interface DbKeyRule {
  /** 稳定标识（测试与样式用，不上屏）。 */
  id: "host" | "container" | "k8s" | "fallback";
  scopeZh: string;
  scopeEn: string;
  /** 目录名口径（技术串，不翻译）。 */
  key: string;
  example: string;
}

export const DB_KEY_RULES: readonly DbKeyRule[] = [
  {
    id: "host",
    scopeZh: "宿主机进程（原生 / Homebrew 安装）",
    scopeEn: "Host process (native / Homebrew)",
    key: "port-<port>",
    example: "port-5432",
  },
  {
    id: "container",
    scopeZh: "Docker / OrbStack 容器",
    scopeEn: "Docker / OrbStack container",
    key: "container-<容器名>",
    example: "container-pg-probe-test",
  },
  {
    id: "k8s",
    scopeZh: "Kubernetes",
    scopeEn: "Kubernetes",
    key: "pod-<namespace>-<pod>",
    example: "pod-prod-pg-0",
  },
  {
    id: "fallback",
    scopeZh: "容器名拿不到时（降级）",
    scopeEn: "Container name unavailable (degraded)",
    key: "container-<容器ID>",
    example: "container-36fa4403e4b0",
  },
];

export const DB_SECRET_LAYOUT = `# 宿主机上的库：按端口分目录（一台机器一个 5432 / 3306）
/etc/wist-agentd/secrets/postgres/port-5432/password
/etc/wist-agentd/secrets/mysql/port-3306/password
/etc/wist-agentd/secrets/doris/port-9030/password

# 容器里的库（Docker / OrbStack / k8s）：按容器名分目录
# 同一个节点上多个 3306 只有名字分得开；容器重建换了发布端口也不影响
/etc/wist-agentd/secrets/postgres/container-pg-probe-test/password
# k8s 的 pod 按 <namespace>-<pod> 分目录（agentd 用 pod 名作身份）
/etc/wist-agentd/secrets/mysql/pod-prod-mysql-0/password

# 降级：容器名拿不到时退到容器 ID（agentd 会打 DbCredentialIdentityDegraded 告警）
# 重建容器会换 ID，届时要重新投放；正常情况下不会走到这一档
/etc/wist-agentd/secrets/postgres/container-36fa4403e4b0/password

# 可选：实例要求校验服务端证书时再放这一份（存在才用）
/etc/wist-agentd/secrets/mysql/port-3306/ca.pem

# 投放示例：密码从密钥库取，别写进 shell 历史
sudo install -d -m 700 /etc/wist-agentd/secrets/postgres/container-pg-probe-test
sudo install -m 600 /dev/stdin \\
  /etc/wist-agentd/secrets/postgres/container-pg-probe-test/password <<<"$PG_PASSWORD"`;

/** 门控：什么条件下这个单元才会被选中（进而在采集授权页可派）。 */
export interface DbGatingRow {
  unit: string;
  platform: "linux" | "macos";
  /** 条件表达式（来自知识库 `catalog.toml` 的 `match`；空 = 无门控）。 */
  condition: string;
  summaryZh: string;
  summaryEn: string;
}

export const DB_GATING_ROWS: readonly DbGatingRow[] = [
  {
    unit: "linux-postgres-metrics",
    platform: "linux",
    condition: "",
    summaryZh: "无门控：随 linux-datastore 包派给数据类机器",
    summaryEn: "No gate: shipped with the linux-datastore pack for data hosts",
  },
  {
    unit: "linux-mysql-metrics",
    platform: "linux",
    condition: "",
    summaryZh: "无门控：随 linux-datastore 包派给数据类机器",
    summaryEn: "No gate: shipped with the linux-datastore pack for data hosts",
  },
  {
    unit: "linux-doris-metrics",
    platform: "linux",
    condition: "",
    summaryZh: "无门控：随 linux-datastore 包派给数据类机器",
    summaryEn: "No gate: shipped with the linux-datastore pack for data hosts",
  },
  {
    unit: "mac-postgres-metrics",
    platform: "macos",
    condition:
      "any:container:postgres|container:pg|port:5432|path_exists:/opt/homebrew/var/postgres…",
    summaryZh: "容器名像 postgres / 5432 在听 / Homebrew 数据目录存在",
    summaryEn: "Container name looks like postgres, 5432 is listening, or a Homebrew data dir exists",
  },
  {
    unit: "mac-mysql-metrics",
    platform: "macos",
    condition:
      "any:container:mysql|container:mariadb|container:tidb|port:3306|path_exists:/opt/homebrew/var/mysql…",
    summaryZh: "容器名像 mysql / 3306 在听 / Homebrew 数据目录存在",
    summaryEn: "Container name looks like mysql, 3306 is listening, or a Homebrew data dir exists",
  },
  {
    unit: "mac-doris-metrics",
    platform: "macos",
    condition: "any:container:doris|port:9030",
    summaryZh: "容器名像 doris / FE 的查询口 9030 在听",
    summaryEn: "Container name looks like doris, or the FE query port 9030 is listening",
  },
];

export const PG_SQL = `CREATE ROLE "wist-probe" LOGIN PASSWORD '<password>';
GRANT CONNECT ON DATABASE postgres TO "wist-probe";
-- 读其他会话的 pg_stat_activity（自己的会话不需要这条）
GRANT pg_read_all_stats TO "wist-probe";`;

export const MYSQL_SQL = `CREATE USER 'wist-probe'@'%' IDENTIFIED BY '<password>';
-- PROCESS: SHOW GLOBAL STATUS / VARIABLES；REPLICATION CLIENT: SHOW REPLICA STATUS
GRANT PROCESS, REPLICATION CLIENT ON *.* TO 'wist-probe'@'%';`;

export const DORIS_SQL = `CREATE USER 'wist-probe'@'%' IDENTIFIED BY '<password>';
-- 探针只执行 SHOW BACKENDS，不需要写入权限。
-- Doris 4.x（4.1 实测）：默认账号权限即可，不需要额外 GRANT。
-- 2.x / 3.x 若报权限不足，再按版本补实例级特权：
-- GRANT ADMIN_PRIV ON *.* TO 'wist-probe'@'%';`;

// ── 云账号（云资产采集的只读子账号）────────────────────────────────────────
//
// 云资产不是 agentd 采的，是网关侧的 `harvest` 采（ECS / VPC / EIP / 交换机，外加
// 可选账单）。但「先给采集器开一个只读账号」与数据库那一栏的「建只读账号」是同一类
// 动作 —— 都在目标系统侧、都要只读、都最容易少授一项，所以放在同一页的第三个面。
//
// 与 `wist-harvest/docs/aliyun-account.md` 同口径：改这里的同时要改那份文档。

export interface CloudErrorRow {
  code: string;
  domainZh: string;
  domainEn: string;
  symptomZh: string;
  symptomEn: string;
}

/**
 * 两个域的错误码别混：资源域与财务域是**分开授权**的，只挂一半的典型症状是
 * 「资产有数据、账单一直空」。
 */
export const CLOUD_ERROR_ROWS: readonly CloudErrorRow[] = [
  {
    code: "Forbidden.RAM",
    domainZh: "资源域（ECS / VPC）",
    domainEn: "Resource domain (ECS / VPC)",
    symptomZh: "资产采不到：每轮 Aborted（零帧），容器仍然 healthy",
    symptomEn: "No assets: every round Aborts with zero frames while the container stays healthy",
  },
  {
    code: "NotAuthorized",
    domainZh: "财务域（BSS）",
    domainEn: "Finance domain (BSS)",
    symptomZh: "资产有数据、账单一直空（账单走独立的 bssopenapi 域）",
    symptomEn: "Assets arrive but the bill stays empty (billing uses the separate bssopenapi domain)",
  },
];

/** 子账号 / 子用户名：两端都固定这一个。 */
export const CLOUD_SUBACCOUNT_NAME = "wist-harvest-readonly";

/**
 * 阿里云：三条系统策略（控制台「添加权限 → 系统策略」里勾）。
 * 资源域（采资产）与财务域（拉账单）是分开授权。
 */
export const CLOUD_ALIYUN_POLICIES = `# 资产读取（云主机 / 地域 / 网络）
AliyunECSReadOnlyAccess
AliyunVPCReadOnlyAccess
# 成本费用读取（账单与成本明细）
AliyunBSSReadOnlyAccess`;

/**
 * 腾讯云：CAM 自定义策略（按采集器实际调用的 action 给最小权限）。
 *
 * 为什么不用系统策略：腾讯云的预设策略按产品打包，读权限常夹带写权限；而采集器只需要
 * 下面这几个 Describe（来源：`wist-harvest` 的 `harvest-tencent` crate，service 即前缀）。
 * `billing:` 两条是成本费用（月汇总 / 按日明细），不采账单可以删。
 */
export const CLOUD_TENCENT_POLICY = `{
  "version": "2.0",
  "statement": [
    {
      "effect": "allow",
      "action": [
        "cvm:DescribeInstances",
        "cvm:DescribeRegions",
        "vpc:DescribeAddresses",
        "vpc:DescribeVpcs",
        "vpc:DescribeSubnets",
        "tag:DescribeProjects",
        "billing:DescribeBillResourceSummary",
        "billing:DescribeBillDetail"
      ],
      "resource": ["*"]
    }
  ]
}`;

export const CLOUD_HARVEST_CONFIG_ALIYUN = `# 1) 凭据：写进网关栈的密钥文件（0640，与网关共用；不进 .env / 不进 compose 环境）
#    .wist/sec-value.yml
ali_secretid:  <AccessKeyId>
ali_secretkey: <AccessKeySecret>

# 2) 站点值：values/<system>/sys_value.yml
HARVEST_VENDOR: ALIYUN
HARVEST_SOURCE_CODE: aliyun-prod          # 下游按它做资源匹配；换厂商必须换它
HARVEST_BILLING_ACCOUNT: "<阿里云 AccountId>"   # 只有成本用，不是 AccessKey`;

export const CLOUD_HARVEST_CONFIG_TENCENT = `# 1) 凭据：写进网关栈的密钥文件（0640，与网关共用；不进 .env / 不进 compose 环境）
#    .wist/sec-value.yml
toc_secretid:  <SecretId>
toc_secretkey: <SecretKey>

# 2) 站点值：values/<system>/sys_value.yml
HARVEST_VENDOR: TENCENT_CLOUD
HARVEST_SOURCE_CODE: tencent-cloud-prod   # 下游按它做资源匹配；换厂商必须换它
HARVEST_BILLING_ACCOUNT: "<腾讯云 UIN>"         # 只有成本用，不是密钥`;

/** 采集结果的五个状态（与契约 `AgentLocalCollection.status` 同一闭集）。 */
export interface CollectionStatusDoc {
  status: string;
  zh: string;
  en: string;
}

export const COLLECTION_STATUS_DOCS: readonly CollectionStatusDoc[] = [
  {
    status: "ok",
    zh: "本轮没观测到失败（不代表这轮有新数据）",
    en: "No failure observed this tick (does not mean new data arrived)",
  },
  {
    status: "degraded",
    zh: "还有内容在采，但部分失败（看明细行）",
    en: "Still collecting, but some targets failed (see the detail line)",
  },
  {
    status: "failed",
    zh: "这个面没有可采内容，或全部失败",
    en: "Nothing collectable for this family, or every target failed",
  },
  {
    status: "unknown",
    zh: "已授权，但还没有可判定的观测（首轮未完成 / 没有目标）",
    en: "Authorized but nothing decidable yet (first round unfinished / no targets)",
  },
  {
    status: "paused",
    zh: "不是失败：工作被暂停或数据面待命",
    en: "Not a failure: the work is paused or the data plane is standing by",
  },
];
