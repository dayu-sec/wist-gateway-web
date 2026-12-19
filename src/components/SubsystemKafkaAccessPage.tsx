import { useSearchParams } from "react-router-dom";
import styles from "./SubsystemKafkaAccessPage.module.css";
import { CopyButton } from "./CopyButton";
import { SubsystemKafkaAclHelp } from "./SubsystemKafkaAclHelp";
import { t } from "../i18n";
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
} from "./collectionGuideContent";

/**
 * 「采集指南」页：按采集面列出两侧各自要做的动作。
 *
 * 为什么单独一页：这是**跨两个权限域**的事（agentd 配置 / 目标系统授权），
 * 塞在任何一方的页面底部都会被那一页的读者当成附录跳过。
 *
 * 分组按**采集面**（Kafka / 数据库 / 云账号），而不是按产品：同一个面下的产品共享一套
 * agentd 侧动作，只有"目标系统侧授权"这一步按产品不同。
 *
 * 「云账号」面有点特殊：它没有 agentd 侧动作 —— 云资产与账单由网关侧的 harvest 直调
 * 云 OpenAPI，所以那一栏通篇都是「目标系统（云账号）侧怎么授权」。
 *
 * 数据库那一栏刻意分成「先让它被选中（门控）→ 投凭据 → 授只读 → 验证」四步：
 * 门控是 macOS 特有的坑（开发机大包 + 容器里的库），不写清楚人会在授权页
 * 找不到条目却不知道为什么。字符串与门控表在 `collectionGuideContent.ts`，
 * 由 `tests/collection-guide-contract.test.ts` 钉住与 agentd / 知识库的一致性。
 */
export function SubsystemKafkaAccessPage({
  embedded = false,
}: {
  /** 内嵌在知识库页的 tab 里：不渲染自己的页头与外层页面宽度。 */
  embedded?: boolean;
} = {}) {
  // tab 落在 URL 上（`?face=database`）：可直接分享 / 收藏到某个面，刷新不跳回去。
  const [searchParams, setSearchParams] = useSearchParams();
  type Face = "kafka" | "database" | "cloud";
  const rawFace = searchParams.get("face");
  const face: Face =
    rawFace === "database" || rawFace === "cloud" ? rawFace : "kafka";
  function selectFace(next: Face) {
    const params = new URLSearchParams(searchParams);
    // 默认视图不写进 URL：`/collection-guide` 就是 Kafka，链接保持短。
    if (next === "kafka") params.delete("face");
    else params.set("face", next);
    setSearchParams(params, { replace: true });
  }

  // 云账号面里的厂商（`?vendor=tencent`）：两家开通路径与策略体系完全不同，
  // 不写成两份页面，而是同一个 TAB 内的二级切换；默认阿里云也不写进 URL。
  type Vendor = "aliyun" | "tencent";
  const vendor: Vendor =
    searchParams.get("vendor") === "tencent" ? "tencent" : "aliyun";
  function selectVendor(next: Vendor) {
    const params = new URLSearchParams(searchParams);
    if (next === "aliyun") params.delete("vendor");
    else params.set("vendor", next);
    setSearchParams(params, { replace: true });
  }

  return (
    <div className={embedded ? styles.embeddedRoot : styles.container}>
      {embedded ? null : (
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>
            {t("采集指南", "Collection guide")}
          </h1>
        </header>
      )}

      <div className={embedded ? styles.mainEmbedded : styles.main}>
        <div
          className={styles.tabs}
          role="tablist"
          aria-label={t("采集面", "Collection faces")}
        >
          <button
            type="button"
            role="tab"
            aria-selected={face === "kafka"}
            className={`${styles.tab} ${face === "kafka" ? styles.tabActive : ""}`}
            onClick={() => selectFace("kafka")}
          >
            {t("Kafka", "Kafka")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={face === "database"}
            className={`${styles.tab} ${face === "database" ? styles.tabActive : ""}`}
            onClick={() => selectFace("database")}
          >
            {t("数据库", "Databases")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={face === "cloud"}
            className={`${styles.tab} ${face === "cloud" ? styles.tabActive : ""}`}
            onClick={() => selectFace("cloud")}
          >
            {t("云账号", "Cloud accounts")}
          </button>
        </div>

        {face === "kafka" ? (
          <>
          <section className={styles.card} aria-labelledby="kafka-credential">
            <div className={styles.cardHead}>
              <h3 className={styles.cardTitle} id="kafka-credential">
                {t(
                  "1. agentd 侧：投放凭据",
                  "1. agentd side: drop the credential",
                )}
              </h3>
              <CopyButton
                text={KAFKA_SECRET_LAYOUT}
                label={t("复制", "Copy")}
              />
            </div>
            <p className={styles.cardNote}>
              {t(
                "用户名固定 wist-probe，密码只放文件。",
                "The username is fixed to wist-probe; the password lives only in a file.",
              )}
            </p>
            <pre className={styles.code}>
              <code>{KAFKA_SECRET_LAYOUT}</code>
            </pre>
          </section>

          <SubsystemKafkaAclHelp />

          <section className={styles.card} aria-labelledby="kafka-faq">
            <h3 className={styles.cardTitle} id="kafka-faq">
              {t("3. 常见失败怎么判断", "3. Reading the failures")}
            </h3>
            <dl className={styles.faq}>
              <div className={styles.faqRow}>
                <dt>{t("一条指标都没有", "No metrics at all")}</dt>
                <dd>
                  {t(
                    "连接或认证没通过。先确认 agentd 日志里的 event=KafkaProbeEnabled 与首次探测错误；security_protocol 写错（比如 broker 是 SASL_SSL 却配了 PLAINTEXT）就是这个表现。",
                    "Connection or authentication failed. Check event=KafkaProbeEnabled in the agentd log and the first probe error; a wrong security_protocol (e.g. SASL_SSL broker with PLAINTEXT configured) looks exactly like this.",
                  )}
                </dd>
              </div>
              <div className={styles.faqRow}>
                <dt>
                  {t(
                    "有拓扑与容量，但没有 lag",
                    "Topology and capacity, but no lag",
                  )}
                </dt>
                <dd>
                  {t(
                    "缺 group 的两条授权（Read / Describe on group）。这是最容易被误判成「探针没工作」的情况。",
                    "The two group permissions are missing (Read / Describe on group). This is the case most often mistaken for “the probe is not running”.",
                  )}
                </dd>
              </div>
              <div className={styles.faqRow}>
                <dt>
                  {t(
                    "有指标但没有某个 broker",
                    "Metrics, but one broker missing",
                  )}
                </dt>
                <dd>
                  {t(
                    "缺序列就是不可达 —— 探针不会为它补 0。对照 kafka_broker_up 的 instance 列表即可确认是哪一台。",
                    "A missing series means unreachable — the probe never fills in a zero. Compare the kafka_broker_up instance list to see which one.",
                  )}
                </dd>
              </div>
            </dl>
            <section className={styles.card} aria-labelledby="kafka-tuning">
            <div className={styles.cardHead}>
              <h3 className={styles.cardTitle} id="kafka-tuning">
                {t("可选：调采集节奏", "Optional: tuning the cadence")}
              </h3>
              <CopyButton text={KAFKA_TUNING} label={t("复制", "Copy")} />
            </div>
            <p className={styles.cardNote}>
              {t(
                "唯一还生效的 [kafka] 段内容。默认值适合大多数集群；消费组积压是成本主项（每组要 DescribeGroups + OffsetFetch + 每 leader 一次 ListOffsets），所以它有独立节奏。",
                "The only [kafka] settings that still take effect. Defaults suit most clusters; consumer-group lag is the expensive part (DescribeGroups + OffsetFetch + one ListOffsets per leader), so it has its own cadence.",
              )}
            </p>
            <pre className={styles.code}>
              <code>{KAFKA_TUNING}</code>
            </pre>
          </section>

        </section>
          </>
        ) : face === "database" ? (
          <>
          <section className={styles.card} aria-labelledby="db-gating">
            <h3 className={styles.cardTitle} id="db-gating">
              {t("1. 先让它被选中（门控）", "1. Get the unit selected (gating)")}
            </h3>
            <p className={styles.cardNote}>
              {t(
                "工作授权页只列「这台机器上被选中」的单元。Linux 的三个指标单元随 linux-datastore 包派发，没有门控；macOS 用开发机大包，所以三个 mac 单元各自带条件：",
                "The grants page only lists units selected for that host. The three Linux metric units ship with the linux-datastore pack and have no gate; macOS uses a broad developer pack, so each mac unit carries its own condition:",
              )}
            </p>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("单元", "Unit")}</th>
                  <th>{t("被选中的条件", "Selected when")}</th>
                </tr>
              </thead>
              <tbody>
                {DB_GATING_ROWS.filter((row) => row.platform === "macos").map(
                  (row) => (
                    <tr key={row.unit}>
                      <td>
                        <code>{row.unit}</code>
                      </td>
                      <td>
                        {t(row.summaryZh, row.summaryEn)}{" "}
                        <code>{row.condition}</code>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
            <p className={styles.cardNote}>
              {t(
                "门控条件用的是「事实」：容器名（Docker / OrbStack 里的库）、监听端口、已探测的路径。都不满足时在工作授权页点「检查当前筛选」会顺带取预检，「预检」按钮可让机器自己再探一次。",
                "Gates are evaluated from facts: container names (databases in Docker / OrbStack), listening ports, and probed paths. When none match, “Check current filter” on the grants page also fetches the preflight, and the “Preflight” button lets the host probe itself again.",
              )}
            </p>
          </section>

          <section className={styles.card} aria-labelledby="db-credentials">
            <div className={styles.cardHead}>
              <h3 className={styles.cardTitle} id="db-credentials">
                {t(
                  "2. agentd 侧：投放只读凭据",
                  "2. agentd side: drop a read-only credential",
                )}
              </h3>
              <CopyButton
                text={DB_SECRET_LAYOUT}
                label={t("复制", "Copy")}
              />
            </div>
            <p className={styles.cardNote}>
              {t(
                "凭据按实例范围分目录，用户名固定 wist-probe，密码只放文件。",
                "Credentials are filed by instance scope; the username is fixed to wist-probe and the password lives only in a file.",
              )}
            </p>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("实例在哪", "Where the instance lives")}</th>
                  <th>{t("凭据目录名", "Credential dir name")}</th>
                  <th>{t("例子", "Example")}</th>
                </tr>
              </thead>
              <tbody>
                {DB_KEY_RULES.map((rule) => (
                  <tr key={rule.id}>
                    <td>{t(rule.scopeZh, rule.scopeEn)}</td>
                    <td>
                      <code>{rule.key}</code>
                    </td>
                    <td>
                      <code>{rule.example}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <pre className={styles.code}>
              <code>{DB_SECRET_LAYOUT}</code>
            </pre>
          </section>

          <section className={styles.card} aria-labelledby="db-grants">
            <h3 className={styles.cardTitle} id="db-grants">
              {t(
                "3. 数据库侧：授权成只读",
                "3. Database side: grant read-only",
              )}
            </h3>
            <p className={styles.cardNote}>
              {t(
                "探针只跑监控查询，不给写入权限。下面的语句只覆盖探针实际用到的视图 / 命令；密码请用投放后的真实值替换 <password>。",
                "The probe only runs monitoring queries and never needs write access. The statements below cover exactly the views and commands the probe uses; replace <password> with the value you dropped in the previous step.",
              )}
            </p>

            <h4 className={styles.cardTitle}>
              {t("PostgreSQL", "PostgreSQL")}
            </h4>
            <p className={styles.cardNote}>
              {t(
                "读 pg_stat_activity 与 pg_stat_database。pg_read_all_stats 是必需的：没有它只能看到自己的会话（PG 16 实测）。",
                "Reads pg_stat_activity and pg_stat_database. pg_read_all_stats is required — without it the probe only sees its own session (verified on PG 16).",
              )}
            </p>
            <pre className={styles.code}>
              <code>{PG_SQL}</code>
            </pre>

            <h4 className={styles.cardTitle}>
              {t("MySQL / TiDB", "MySQL / TiDB")}
            </h4>
            <p className={styles.cardNote}>
              {t(
                "执行 SHOW GLOBAL STATUS / SHOW GLOBAL VARIABLES / SHOW REPLICA STATUS。MySQL 8.0 实测：PROCESS + REPLICATION CLIENT 足够，不需要 SELECT。",
                "Runs SHOW GLOBAL STATUS / SHOW GLOBAL VARIABLES / SHOW REPLICA STATUS. On MySQL 8.0 (verified) PROCESS + REPLICATION CLIENT is enough — no SELECT needed.",
              )}
            </p>
            <pre className={styles.code}>
              <code>{MYSQL_SQL}</code>
            </pre>

            <h4 className={styles.cardTitle}>{t("Doris", "Doris")}</h4>
            <p className={styles.cardNote}>
              {t(
                "只执行 SHOW BACKENDS，不需要任何写入权限。Doris 4.x 实测：建完账号即可用（默认权限能读 information_schema）；2.x / 3.x 若报权限不足，再补 ADMIN_PRIV 或 NODE_PRIV。",
                "Runs SHOW BACKENDS only — no write access. On Doris 4.x (verified) the account works as created (the default information_schema access is enough); on 2.x / 3.x add ADMIN_PRIV or NODE_PRIV if it reports insufficient privileges.",
              )}
            </p>
            <pre className={styles.code}>
              <code>{DORIS_SQL}</code>
            </pre>
          </section>

          <section className={styles.card} aria-labelledby="db-verify">
            <h3 className={styles.cardTitle} id="db-verify">
              {t("4. 验证：从「能不能采」到「真的采到了」", "4. Verify: from “can it collect” to “it did collect”")}
            </h3>
            <p className={styles.cardNote}>
              {t(
                "第一步看预检（能不能派），第二步看采集结果（派下去到底成不成）。两边不一致时，以采集结果为准 —— 那才是真采到了没有。",
                "First the preflight (can it be dispatched), then the collection result (did the dispatched work actually collect). When they disagree, trust the collection result — that is what actually happened.",
              )}
            </p>
            <p className={styles.cardNote}>
              {t(
                "本机手工验（不经过网关，不需要授权）：agentd probe pg --list 看自探能看到哪些候选；agentd probe pg --addr 127.0.0.1:<port> --password-file <path> 直接验一次采集。",
                "Manual check on the host (no gateway, no grant needed): agentd probe pg --list shows what self-discovery sees; agentd probe pg --addr 127.0.0.1:<port> --password-file <path> collects once.",
              )}
            </p>
            <p className={styles.cardNote}>
              {t(
                "走完授权后，到「Agent 工作」页看该面板的「采集结果」徽标；摘要区会单独统计「采集异常」（failed / degraded），与「漂移」（没拉到授权）分开计。",
                "After granting, open the Agent work page and check the “Collection result” badge on that family; the summary counts “collection problems” (failed / degraded) separately from “drift” (authorization not pulled).",
              )}
            </p>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("状态", "Status")}</th>
                  <th>{t("含义", "Meaning")}</th>
                </tr>
              </thead>
              <tbody>
                {COLLECTION_STATUS_DOCS.map((doc) => (
                  <tr key={doc.status}>
                    <td>
                      <code>{doc.status}</code>
                    </td>
                    <td>{t(doc.zh, doc.en)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className={styles.card} aria-labelledby="db-faq">
            <h3 className={styles.cardTitle} id="db-faq">
              {t("常见问题", "Common issues")}
            </h3>
            <dl className={styles.faq}>
              <div className={styles.faqRow}>
                <dt>
                  {t(
                    "工作授权页看不到 DatabaseMetrics / 显示不可授权",
                    "DatabaseMetrics is missing or not grantable on the grants page",
                  )}
                </dt>
                <dd>
                  {t(
                    "门控不满足（见第 1 步）。行上的原因会写具体条件（container: / port: / path_exists:）；点「预检」让机器自己再探一次。没有库的机器本来就不该派这个面。",
                    "The gate is not met (see step 1). The row states the exact condition (container: / port: / path_exists:); click “Preflight” to let the host probe again. A host without a database should not be granted this family at all.",
                  )}
                </dd>
              </div>
              <div className={styles.faqRow}>
                <dt>
                  {t(
                    "Docker / OrbStack 里有库，但没被发现",
                    "The database runs in Docker / OrbStack but is not discovered",
                  )}
                </dt>
                <dd>
                  {t(
                    "三个常见原因：容器没把端口发布到宿主（没有 -p）；容器名不含产品关键词（container: 是子串匹配，pg-probe-test 能过、db 不行）；agentd 低于 0.30.0（预检会直接说 agent_too_old）。",
                    "Three usual causes: the container did not publish a host port (no -p); the container name lacks the product keyword (container: is a substring match — pg-probe-test passes, db does not); agentd is older than 0.30.0 (the preflight says agent_too_old).",
                  )}
                </dd>
              </div>
              <div className={styles.faqRow}>
                <dt>
                  {t(
                    "采集结果是 unknown 或 degraded",
                    "Collection result is unknown or degraded",
                  )}
                </dt>
                <dd>
                  {t(
                    "unknown = 首轮还没完成或没有目标（常见于刚授权、或端口在听但握手不过）；degraded = 部分目标失败，看明细行写的具体实例与错误。",
                    "unknown = the first round has not finished or there are no targets (typical right after granting, or when a port listens but the handshake fails); degraded = some targets failed — see the detail line for the instance and error.",
                  )}
                </dd>
              </div>
              <div className={styles.faqRow}>
                <dt>
                  {t(
                    "库装在非标准目录或想采远端库",
                    "The database lives in a non-standard directory, or is remote",
                  )}
                </dt>
                <dd>
                  {t(
                    "指标面不支持写地址（source 只认 auto）。非标准目录但仍是本机进程时，只要端口在听就能发现；日志面可以用日志源覆盖接口钉目录。远端库需要显式端点覆盖，尚未开放。",
                    "Metric sources do not accept addresses (only auto). A non-standard directory is fine as long as the local process is listening; for log families you can pin the directory via the log-source override API. Remote databases need an explicit endpoint override, which is not available yet.",
                  )}
                </dd>
              </div>
              <div className={styles.faqRow}>
                <dt>
                  {t(
                    "PostgreSQL 报权限不足 / 连接数只有 1",
                    "PostgreSQL reports insufficient privilege, or sees only one connection",
                  )}
                </dt>
                <dd>
                  {t(
                    "缺 pg_read_all_stats：没有它只能看到探针自己的会话，别人库上的事务与 IO 都是 0 而不会报错 —— 这是最难发现的一种「看着正常、实际错了」。",
                    "pg_read_all_stats is missing: without it the probe only sees its own session, and transactions/IO for other databases read 0 without any error — the hardest “looks fine, actually wrong” case.",
                  )}
                </dd>
              </div>
            </dl>
          </section>
          </>
        ) : (
          <>
          <div
            className={styles.subtabs}
            role="tablist"
            aria-label={t("云厂商", "Cloud vendor")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={vendor === "aliyun"}
              className={`${styles.subtab} ${vendor === "aliyun" ? styles.subtabActive : ""}`}
              onClick={() => selectVendor("aliyun")}
            >
              {t("阿里云", "Alibaba Cloud")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={vendor === "tencent"}
              className={`${styles.subtab} ${vendor === "tencent" ? styles.subtabActive : ""}`}
              onClick={() => selectVendor("tencent")}
            >
              {t("腾讯云", "Tencent Cloud")}
            </button>
          </div>

          <section className={styles.card} aria-labelledby="cloud-scope">
            <h3 className={styles.cardTitle} id="cloud-scope">
              {t("云资产是谁在采", "Who collects cloud assets")}
            </h3>
            <p className={styles.cardNote}>
              {t(
                "云资产（云主机 / 公网 IP / 专有网络 / 交换机）与账单，由网关侧的 harvest 直调云 OpenAPI 采集。",
                "Cloud assets (hosts, elastic IPs, VPCs, vSwitches) and bills are collected by the gateway-side harvest calling the cloud OpenAPI directly.",
              )}
            </p>
          </section>

          {vendor === "aliyun" ? (
            <>
            <section className={styles.card} aria-labelledby="cloud-create">
              <h3 className={styles.cardTitle} id="cloud-create">
                {t("1. 建只读子账号", "1. Create a read-only sub-account")}
              </h3>
              <p className={styles.cardNote}>
                {t(
                  "访问控制 RAM → 身份管理 → 用户 → 创建用户，访问方式只勾「OpenAPI 调用访问」。",
                  "Access Control RAM → Identities → Users → Create user, with “OpenAPI access” only.",
                )}
              </p>
              <pre className={styles.code}>
                <code>{CLOUD_SUBACCOUNT_NAME}</code>
              </pre>
              <p className={styles.cardNote}>
                {t(
                  "同一页的「认证管理」→ 创建 AccessKey。",
                  "On the same page: Authentication → Create AccessKey.",
                )}
              </p>
            </section>

            <section className={styles.card} aria-labelledby="cloud-policies">
              <div className={styles.cardHead}>
                <h3 className={styles.cardTitle} id="cloud-policies">
                  {t(
                    "2. 挂只读策略：资产读取 + 成本费用读取",
                    "2. Attach read-only policies: assets and cost",
                  )}
                </h3>
                <CopyButton
                  text={CLOUD_ALIYUN_POLICIES}
                  label={t("复制", "Copy")}
                />
              </div>
              <p className={styles.cardNote}>
                {t(
                  "用户详情 → 权限管理 → 添加权限 → 选「系统策略」，勾选：",
                  "On the user page: Permissions → Add permissions → System policy, then tick:",
                )}
              </p>
              <pre className={styles.code}>
                <code>{CLOUD_ALIYUN_POLICIES}</code>
              </pre>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("错误码", "Error")}</th>
                    <th>{t("哪个域", "Domain")}</th>
                    <th>{t("现场表现", "What you see")}</th>
                  </tr>
                </thead>
                <tbody>
                  {CLOUD_ERROR_ROWS.map((row) => (
                    <tr key={row.code}>
                      <td>
                        <code>{row.code}</code>
                      </td>
                      <td>{t(row.domainZh, row.domainEn)}</td>
                      <td>{t(row.symptomZh, row.symptomEn)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className={styles.card} aria-labelledby="cloud-config">
              <div className={styles.cardHead}>
                <h3 className={styles.cardTitle} id="cloud-config">
                  {t("3. 填到网关栈", "3. Wire it into the gateway stack")}
                </h3>
                <CopyButton
                  text={CLOUD_HARVEST_CONFIG_ALIYUN}
                  label={t("复制", "Copy")}
                />
              </div>
              <p className={styles.cardNote}>
                {t(
                  "凭据只进密钥文件（.wist/sec-value.yml，0640，与网关共用）。",
                  "Credentials go only into the secret file (.wist/sec-value.yml, 0640, shared with the gateway).",
                )}
              </p>
              <pre className={styles.code}>
                <code>{CLOUD_HARVEST_CONFIG_ALIYUN}</code>
              </pre>
            </section>
            </>
          ) : (
            <>
            <section className={styles.card} aria-labelledby="cloud-create">
              <h3 className={styles.cardTitle} id="cloud-create">
                {t("1. 建只读子用户", "1. Create a read-only sub-user")}
              </h3>
              <p className={styles.cardNote}>
                {t(
                  "访问管理 CAM → 用户 → 新建用户，访问方式只勾「编程访问」。",
                  "Access Management CAM → Users → New user, with “programmatic access” only.",
                )}
              </p>
              <pre className={styles.code}>
                <code>{CLOUD_SUBACCOUNT_NAME}</code>
              </pre>
              <p className={styles.cardNote}>
                {t(
                  "用户详情 → API 密钥 → 新建密钥，得到 SecretId / SecretKey。",
                  "User detail → API keys → Create key to get SecretId / SecretKey.",
                )}
              </p>
            </section>

            <section className={styles.card} aria-labelledby="cloud-policies">
              <div className={styles.cardHead}>
                <h3 className={styles.cardTitle} id="cloud-policies">
                  {t(
                    "2. 关联自定义策略：资产读取 + 成本费用读取",
                    "2. Attach a custom policy: assets and cost",
                  )}
                </h3>
                <CopyButton
                  text={CLOUD_TENCENT_POLICY}
                  label={t("复制", "Copy")}
                />
              </div>
              <p className={styles.cardNote}>
                {t(
                  "用户详情 → 关联策略 → 新建自定义策略 → 按策略语法，粘贴下面这段。这 8 个 action 就是采集器实际调用的全部；不采账单可删 `billing:` 两条。",
                  "User detail → Associated policies → New custom policy → Policy syntax, then paste the block below. These eight actions are exactly what the collector calls; drop the two `billing:` entries if you do not collect bills.",
                )}
              </p>
              <pre className={styles.code}>
                <code>{CLOUD_TENCENT_POLICY}</code>
              </pre>
            </section>

            <section className={styles.card} aria-labelledby="cloud-config">
              <div className={styles.cardHead}>
                <h3 className={styles.cardTitle} id="cloud-config">
                  {t("3. 填到网关栈", "3. Wire it into the gateway stack")}
                </h3>
                <CopyButton
                  text={CLOUD_HARVEST_CONFIG_TENCENT}
                  label={t("复制", "Copy")}
                />
              </div>
              <p className={styles.cardNote}>
                {t(
                  "凭据只进密钥文件（.wist/sec-value.yml，0640，与网关共用）。",
                  "Credentials go only into the secret file (.wist/sec-value.yml, 0640, shared with the gateway).",
                )}
              </p>
              <pre className={styles.code}>
                <code>{CLOUD_HARVEST_CONFIG_TENCENT}</code>
              </pre>
            </section>
            </>
          )}

          <section className={styles.card} aria-labelledby="cloud-verify">
            <h3 className={styles.cardTitle} id="cloud-verify">
              {t("4. 验证", "4. Verify")}
            </h3>
            <p className={styles.cardNote}>
              {t(
                "回到「采集 → 云资产采集」，点一次「立即采集」：状态应为 succeeded，结果说明里能看到本轮采到的主机 / 网络条目。",
                "Go back to Harvest → Cloud asset harvest and press “Run now”: the status should be succeeded, and the detail line should list the hosts / network items collected this round.",
              )}
            </p>
            <p className={styles.cardNote}>
              {t(
                "权限不足不会让容器起不来：harvest 照样启动并保持 healthy，只是每轮 Aborted（资产）或账单一直空（成本）。报告里带 `[auth]` 与具体 action 名，照着回到第 2 步补。",
                "Missing permissions never stop the container: harvest starts and stays healthy while every round aborts (assets) or the bill stays empty (cost). The report carries `[auth]` plus the action name — go back to step 2 and add it.",
              )}
            </p>
          </section>
          </>
        )}
      </div>
    </div>
  );
}
