import { useMemo, useState } from "react";
import { ApiError, type KeyServiceView } from "../api";
import {
  useDeleteKeyCollectionPolicy,
  useKeyCollectionPolicies,
  useKeyServiceCandidates,
  useKeyServices,
  usePutKeyCollectionPolicy,
} from "../hooks";
import { dateLocale, t } from "../i18n";
import styles from "./SubsystemKeyServicePage.module.css";

/**
 * 「关键服务」页（路由 `/key-services`）：
 *
 * 1. **候选**（默认）：网关从 DSNAP 判出来、但还没有任何策略表态的服务 —— 人工批准队列；
 * 2. **全部实例**：已授权 / 已拒绝 / 慢减中的服务，连状态机阶段与采集意愿一起看；
 * 3. **预授权策略**：当前生效的策略集合，可删除（删到空 = 关掉全部预授权）。
 *
 * 关键语义（设计稿 `key-service-collection.md`）：
 * - 授权与采集**正交**：「已授权」不等于「在采」—— 缺凭据/探针时 `granted + off` 是常态；
 * - 批准走**预授权**：一次策略，实例自动跟随；页面上的「批准」就是在写一条
 *   `scope = 这台机器 × 这个类型` 的 grant 策略，不是逐实例的一次性开关；
 * - 撤销是状态机自动做的（快增慢减），这里不需要人工点「停止采集」。
 */
type Tab = "candidates" | "all";

function stageLabel(stage: string): string {
  switch (stage) {
    case "candidate":
      return t("候选", "Candidate");
    case "active":
      return t("采集中", "Active");
    case "suspect":
      return t("疑似消失", "Suspect");
    case "pending_revoke":
      return t("待撤销", "Pending revoke");
    case "revoked":
      return t("已撤销", "Revoked");
    case "ignored":
      return t("已忽略", "Ignored");
    default:
      return stage;
  }
}

function grantLabel(grant: string): string {
  switch (grant) {
    case "none":
      return t("未表态", "No grant");
    case "granted":
      return t("已授权", "Granted");
    case "denied":
      return t("已拒绝", "Denied");
    default:
      return grant;
  }
}

function intentLabel(intent: string): string {
  switch (intent) {
    case "on":
      return t("希望采集", "Wants collection");
    case "paused":
      return t("暂停", "Paused");
    default:
      return t("不采", "Off");
  }
}

function collectionLabel(collection: string): string {
  switch (collection) {
    case "on":
      return t("采集中", "Collecting");
    case "paused":
      return t("已暂停", "Paused");
    case "failing":
      return t("采集失败", "Failing");
    default:
      return t("未采", "Off");
  }
}

function policyActionLabel(action: string): string {
  switch (action) {
    case "grant":
      return t("授权", "Grant");
    case "deny":
      return t("拒绝", "Deny");
    default:
      return t("候选", "Pending");
  }
}

function formatTimestamp(value: string): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(dateLocale(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
}

function endpointsText(service: KeyServiceView): string {
  if (service.endpoints.length === 0) return "—";
  return service.endpoints
    .map((endpoint) => `${endpoint.bindIp}:${endpoint.port}/${endpoint.protocol}`)
    .join(" · ");
}

/** 按钮写的那条策略 id：同一台机器同一个类型只有一个覆盖位。 */
function policyIdFor(action: "grant" | "deny", service: KeyServiceView): string {
  return `ui-${action}-${service.hostId}-${service.serviceType}`
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/g, "-");
}

function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return t(
        "Admin Token 缺失或无效：请点右上角的钥匙按钮，粘贴 Admin Token 后点击“应用”。",
        "Admin Token missing or invalid: click the key button in the top bar, paste the Admin Token and click “Apply”.",
      );
    }
    if (error.status === 404) {
      return t(
        "网关没有关键服务接口（HTTP 404）：正在运行的 gateway 很可能是旧构建。",
        "The gateway has no key-service endpoint (HTTP 404): the running gateway is probably an older build.",
      );
    }
    return error.detail
      ? t(
          "网关返回 HTTP {status}：{detail}",
          "The gateway returned HTTP {status}: {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "The gateway returned HTTP {status}; check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Load failed: the response does not match the current contract. Check the gateway and front-end versions.",
  );
}

export function SubsystemKeyServicePage() {
  const [tab, setTab] = useState<Tab>("candidates");
  // 两份都常开：两个 tab 的计数必须是真的（只按当前 tab 拉，另一个 tab 的数字会是 0）。
  const candidates = useKeyServiceCandidates();
  const all = useKeyServices();
  const policies = useKeyCollectionPolicies();
  const putPolicy = usePutKeyCollectionPolicy();
  const deletePolicy = useDeleteKeyCollectionPolicy();

  const list = tab === "candidates" ? candidates : all;
  const services = useMemo(() => {
    const rows = list.data?.services ?? [];
    return rows
      .slice()
      .sort((left, right) =>
        `${left.serviceType}\u0000${left.hostId}`.localeCompare(
          `${right.serviceType}\u0000${right.hostId}`,
        ),
      );
  }, [list.data]);

  const decide = (action: "grant" | "deny", service: KeyServiceView) => {
    putPolicy.mutate({
      policy_id: policyIdFor(action, service),
      scope: {
        tenantIds: [],
        environmentIds: [],
        hostIds: [service.hostId],
      },
      service_types: [service.serviceType],
      action,
    });
  };

  const pendingPolicyId = putPolicy.isPending
    ? putPolicy.variables?.policy_id
    : undefined;

  return (
    <div className={styles.container}>
      <div className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>{t("关键服务", "Key services")}</h1>
          <p className={styles.pageSummary}>
            {t(
              "网关从每台机器的发现快照里识别关键服务（PostgreSQL、Kafka、nginx…），再按预授权策略决定要不要开启对应的采集面。批准一次策略，命中它的实例会自动跟随；撤销由状态机按“快增慢减”自动完成。",
              "The gateway identifies key services (PostgreSQL, Kafka, nginx, …) from each machine's discovery snapshot, then uses pre-authorization policies to decide which collection faces to open. Approve a policy once and matching instances follow automatically; revocation is handled by the state machine with fast-add / slow-remove.",
            )}
          </p>
          {list.data?.generatedAt ? (
            <p className={styles.snapshotHint}>
              {t("快照时间：{time}", "Snapshot: {time}", {
                time: formatTimestamp(list.data.generatedAt),
              })}
            </p>
          ) : null}
        </header>

        {list.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(list.error)}
          </div>
        ) : null}

        {putPolicy.isSuccess ? (
          <div className={styles.notice} role="status">
            {t(
              "策略已写入。状态机在下一轮轮询（约 10 秒）后重新判定，届时候选会转为已授权；采集面是否真的开起来取决于凭据与探针。",
              "Policy written. The state machine re-evaluates on its next tick (about 10 seconds); the candidate then becomes granted. Whether collection actually starts still depends on credentials and probes.",
            )}
          </div>
        ) : null}

        <div className={styles.tabs} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "candidates"}
            className={`${styles.tab} ${tab === "candidates" ? styles.tabActive : ""}`}
            onClick={() => setTab("candidates")}
          >
            {t("待授权候选", "Candidates")}
            <span className={styles.tabCount}>
              {candidates.data?.counts.total ?? 0}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={`${styles.tab} ${tab === "all" ? styles.tabActive : ""}`}
            onClick={() => setTab("all")}
          >
            {t("全部实例", "All instances")}
            <span className={styles.tabCount}>{all.data?.counts.total ?? 0}</span>
          </button>
        </div>

        <section className={styles.panel} aria-labelledby="key-service-list-title">
          <header className={styles.panelHead}>
            <h2 className={styles.panelTitle} id="key-service-list-title">
              {tab === "candidates"
                ? t("待授权候选", "Candidates")
                : t("全部实例", "All instances")}
            </h2>
            <span className={styles.panelHint}>
              {list.isLoading
                ? t("正在读取…", "Loading…")
                : tab === "candidates"
                  ? t(
                      "没有策略表态的服务。批准 = 为这台机器的这个类型写一条授权策略。",
                      "Services without a policy decision. Approving writes a grant policy for this host and type.",
                    )
                  : t(
                      "授权与采集是两个维度：「已授权」不等于「在采」。",
                      "Grant and collection are separate: granted does not mean collecting.",
                    )}
            </span>
          </header>

          {!list.isLoading && services.length === 0 ? (
            <div className={styles.empty}>
              <strong>
                {tab === "candidates"
                  ? t("没有待授权的候选", "No candidates")
                  : t("还没有识别出关键服务", "No key services yet")}
              </strong>
              <span>
                {tab === "candidates"
                  ? t(
                      "新发现的中间件会先出现在这里；默认策略已覆盖的类型会直接进入「已授权」，不会占用候选。",
                      "Newly discovered middleware shows up here first; types covered by a default policy go straight to granted and never appear as candidates.",
                    )
                  : t(
                      "需要 agentd 上报发现快照（DSNAP）且网关已开启关键服务订阅；快照每约 5 分钟更新一次。",
                      "agentd must report discovery snapshots (DSNAP) and the gateway must have the key-service subscriber enabled; snapshots refresh about every 5 minutes.",
                    )}
              </span>
            </div>
          ) : null}

          {services.length > 0 ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("主机", "Host")}</th>
                    <th>{t("类型", "Type")}</th>
                    <th>{t("版本", "Version")}</th>
                    <th>{t("端点", "Endpoints")}</th>
                    {tab === "candidates" ? (
                      <>
                        <th>{t("身份", "Identity")}</th>
                        <th>{t("首次发现", "First seen")}</th>
                        <th className={styles.actionsHead}>{t("操作", "Actions")}</th>
                      </>
                    ) : (
                      <>
                        <th>{t("阶段", "Stage")}</th>
                        <th>{t("授权", "Grant")}</th>
                        <th>{t("采集意愿", "Intent")}</th>
                        <th>{t("实际采集", "Collection")}</th>
                        <th>{t("策略", "Policy")}</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {services.map((service) => {
                    const grantId = policyIdFor("grant", service);
                    const denyId = policyIdFor("deny", service);
                    return (
                      <tr key={service.key}>
                        <td className={styles.mono}>{service.hostId}</td>
                        <td>
                          <span className={styles.typeName}>
                            {service.serviceType}
                          </span>
                        </td>
                        <td>{service.version ?? "—"}</td>
                        <td className={styles.mono}>{endpointsText(service)}</td>
                        {tab === "candidates" ? (
                          <>
                            <td>
                              <span className={styles.identity}>
                                {service.identity.kind}: {service.identity.value}
                              </span>
                            </td>
                            <td title={service.firstSeenAt}>
                              {formatTimestamp(service.firstSeenAt)}
                            </td>
                            <td className={styles.actionsCell}>
                              <button
                                type="button"
                                className={styles.primaryButton}
                                disabled={putPolicy.isPending}
                                onClick={() => decide("grant", service)}
                              >
                                {pendingPolicyId === grantId
                                  ? t("批准中…", "Approving…")
                                  : t("批准", "Approve")}
                              </button>
                              <button
                                type="button"
                                className={styles.secondaryButton}
                                disabled={putPolicy.isPending}
                                onClick={() => decide("deny", service)}
                              >
                                {pendingPolicyId === denyId
                                  ? t("忽略中…", "Ignoring…")
                                  : t("忽略", "Ignore")}
                              </button>
                            </td>
                          </>
                        ) : (
                          <>
                            <td>{stageLabel(service.stage)}</td>
                            <td>{grantLabel(service.grant)}</td>
                            <td>{intentLabel(service.intent)}</td>
                            <td>{collectionLabel(service.collection)}</td>
                            <td className={styles.mono}>
                              {service.policyId ?? "—"}
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          {putPolicy.isError ? (
            <div className={styles.errorBanner} role="alert">
              {loadErrorMessage(putPolicy.error)}
            </div>
          ) : null}
        </section>

        <section className={styles.panel} aria-labelledby="key-policy-title">
          <header className={styles.panelHead}>
            <h2 className={styles.panelTitle} id="key-policy-title">
              {t("预授权策略", "Pre-authorization policies")}
            </h2>
            <span className={styles.panelHint}>
              {t(
                "人工批准一次，命中即自动授权。删除最后一条 = 关掉全部预授权（实例回到候选）。",
                "Approved once by a human; matching instances are granted automatically. Deleting the last one disables all pre-authorization (instances go back to candidates).",
              )}
            </span>
          </header>

          {policies.isError ? (
            <div className={styles.errorBanner} role="alert">
              {loadErrorMessage(policies.error)}
            </div>
          ) : null}

          {policies.data && policies.data.policies.length === 0 ? (
            <div className={styles.empty}>
              <strong>{t("没有生效的策略", "No active policies")}</strong>
              <span>
                {t(
                  "所有服务都会留在候选，等待人工批准。",
                  "Every service stays a candidate until a human approves it.",
                )}
              </span>
            </div>
          ) : null}

          {policies.data && policies.data.policies.length > 0 ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("策略", "Policy")}</th>
                    <th>{t("动作", "Action")}</th>
                    <th>{t("服务类型", "Service types")}</th>
                    <th>{t("范围", "Scope")}</th>
                    <th>{t("上限", "Limit")}</th>
                    <th>{t("来源", "Created by")}</th>
                    <th className={styles.actionsHead}>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {policies.data.policies.map((policy) => (
                    <tr key={policy.policyId}>
                      <td className={styles.mono}>{policy.policyId}</td>
                      <td>{policyActionLabel(policy.action)}</td>
                      <td className={styles.mono}>
                        {policy.serviceTypes.join(", ")}
                      </td>
                      <td className={styles.mono}>
                        {policy.scope.hostIds.length > 0
                          ? t("主机：{hosts}", "hosts: {hosts}", {
                              hosts: policy.scope.hostIds.join(", "),
                            })
                          : policy.scope.tenantIds.length > 0
                            ? t("租户：{tenants}", "tenants: {tenants}", {
                                tenants: policy.scope.tenantIds.join(", "),
                              })
                            : policy.scope.environmentIds.length > 0
                              ? t("环境：{envs}", "environments: {envs}", {
                                  envs: policy.scope.environmentIds.join(", "),
                                })
                              : t("全部主机", "all hosts")}
                      </td>
                      <td>
                        {policy.maxInstances === null
                          ? "—"
                          : String(policy.maxInstances)}
                      </td>
                      <td className={styles.identity}>{policy.createdBy}</td>
                      <td className={styles.actionsCell}>
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={deletePolicy.isPending}
                          onClick={() => deletePolicy.mutate(policy.policyId)}
                        >
                          {deletePolicy.isPending &&
                          deletePolicy.variables === policy.policyId
                            ? t("删除中…", "Deleting…")
                            : t("删除", "Delete")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {deletePolicy.isError ? (
            <div className={styles.errorBanner} role="alert">
              {loadErrorMessage(deletePolicy.error)}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
