import { useMemo, useState } from "react";
import { ApiError } from "../api";
import {
  useDeleteKeyCollectionPolicy,
  useKeyCollectionPolicies,
  useKeyServiceCandidates,
  useKeyServices,
  usePutKeyServiceGrants,
} from "../hooks";
import { t } from "../i18n";
import {
  formatKeyServiceTimestamp,
  keyPolicyActionLabel,
  keyServiceAbnormalStage,
  keyServiceBlockedReason,
  keyServiceCollectionText,
  keyServiceEndpointsText,
  keyServiceGrantText,
  keyServiceIsInternal,
} from "../lib/keyService";
import { useRowSelection } from "../lib/rowSelection";
import styles from "./SubsystemKeyServicePage.module.css";

/**
 * 「关键服务」页（路由 `/key-services`）：
 *
 * 1. **候选**（默认）：网关从 DSNAP 判出来、但还没有任何策略表态的服务 —— 人工批准队列；
 * 2. **全部实例**：已授权 / 已拒绝 / 慢减中的服务，连状态机阶段与采集状态一起看；
 * 3. **采集默认**：生效的策略集合（站点种子），可删除；产品不再预置。
 *
 * 关键语义（设计稿 `key-service-collection.md`）：
 * - 授权与采集**正交**：「已授权」不等于「在采」—— 缺凭据/探针时 `granted + off` 是常态；
 * - 授权的最小单位是**实例**：单行或勾选批量「允许 / 禁止 / 恢复默认」，写的是
 *   `grants.json` 里的实例级例外；策略只提供「类型默认」（默认不采）；
 * - 撤销是状态机自动做的（快增慢减），这里不需要人工点「停止采集」。
 */
type Tab = "candidates" | "all";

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
  const putGrants = usePutKeyServiceGrants();
  const deletePolicy = useDeleteKeyCollectionPolicy();
  const selection = useRowSelection();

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
  const rowKeys = services.map((service) => service.key);
  const selectedKeys = selection.selectedKeys(rowKeys);
  // 「恢复默认」只对人工作过的实例有意义；否则只是把已有默认又提交一遍（updated=0）。
  const selectedManualKeys = services
    .filter(
      (service) =>
        selection.isSelected(service.key) && service.grantSource === "manual",
    )
    .map((service) => service.key);

  const decide = (action: "grant" | "deny" | "inherit", keys: string[]) => {
    if (keys.length === 0) return;
    putGrants.mutate(
      { keys, action },
      { onSuccess: () => selection.clear() },
    );
  };

  const switchTab = (next: Tab) => {
    selection.clear();
    setTab(next);
  };

  return (
    <div className={styles.container}>
      <div className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>{t("关键服务", "Key services")}</h1>
          <p className={styles.pageSummary}>
            {t(
              "网关从每台机器的发现快照里识别关键服务（PostgreSQL、Kafka、nginx…）。授权以**实例**为单位：单行或勾选批量「允许 / 禁止 / 恢复默认」；策略只提供类型默认（默认不采）。撤销由状态机按“快增慢减”自动完成。",
              "The gateway identifies key services (PostgreSQL, Kafka, nginx, …) from each machine's discovery snapshot. Grants are per instance: allow / deny / reset to default on a row or in bulk; policies only provide type defaults (no collection by default). Revocation is handled by the state machine with fast-add / slow-remove.",
            )}
          </p>
          {list.data?.generatedAt ? (
            <p className={styles.snapshotHint}>
              {t("快照时间：{time}", "Snapshot: {time}", {
                time: formatKeyServiceTimestamp(list.data.generatedAt),
              })}
            </p>
          ) : null}
        </header>

        {list.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(list.error)}
          </div>
        ) : null}

        {putGrants.isSuccess ? (
          <div className={styles.notice} role="status">
            {t(
              "已提交（{n} 个实例）。状态机在下一轮轮询（约 10 秒）后重新判定；采集面是否真的开起来取决于凭据与探针。",
              "Submitted ({n} instances). The state machine re-evaluates on its next tick (about 10 seconds); whether collection actually starts still depends on credentials and probes.",
              { n: putGrants.data.updated },
            )}
          </div>
        ) : null}

        {putGrants.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(putGrants.error)}
          </div>
        ) : null}

        <div className={styles.tabs} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "candidates"}
            className={`${styles.tab} ${tab === "candidates" ? styles.tabActive : ""}`}
            onClick={() => switchTab("candidates")}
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
            onClick={() => switchTab("all")}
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
                      "还没有人表态的服务。允许/禁止只影响选中的这些实例；要让一整类服务以后自动放行，用「采集默认」里的策略。",
                      "Services nobody has decided on yet. Allow/deny affects only the selected instances; to auto-allow a whole class later, use a policy under “Collection defaults”.",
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
                      "新发现的中间件会先出现在这里，默认不采；允许/禁止可以单行或勾选批量。",
                      "Newly discovered middleware shows up here first and is not collected by default; allow/deny on a row or in bulk.",
                    )
                  : t(
                      "需要 agentd 上报发现快照（DSNAP）且网关已开启关键服务订阅；快照每约 5 分钟更新一次。",
                      "agentd must report discovery snapshots (DSNAP) and the gateway must have the key-service subscriber enabled; snapshots refresh about every 5 minutes.",
                    )}
              </span>
            </div>
          ) : null}

          {services.length > 0 ? (
            <>
              {selectedKeys.length > 0 ? (
                <div className={styles.batchBar} role="region" aria-label={t("批量授权", "Batch grant")}>
                  <span className={styles.batchCount}>
                    {t("已选 {n} 个", "{n} selected", { n: selectedKeys.length })}
                  </span>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    disabled={putGrants.isPending}
                    onClick={() => decide("grant", selectedKeys)}
                  >
                    {t("允许采集", "Allow")}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={putGrants.isPending}
                    onClick={() => decide("deny", selectedKeys)}
                  >
                    {t("禁止采集", "Deny")}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={putGrants.isPending || selectedManualKeys.length === 0}
                    title={t(
                      "只清除选中实例里的人工决定；没有人工决定的实例不受影响",
                      "Only clears manual decisions among the selected instances",
                    )}
                    onClick={() => decide("inherit", selectedManualKeys)}
                  >
                    {t("恢复默认", "Reset to default")}
                  </button>
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={selection.clear}
                  >
                    {t("取消选择", "Clear")}
                  </button>
                </div>
              ) : null}

              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th className={styles.checkCell}>
                        <input
                          type="checkbox"
                          aria-label={t("全选", "Select all")}
                          checked={selection.allSelected(rowKeys)}
                          onChange={() => selection.toggleAll(rowKeys)}
                        />
                      </th>
                      <th>{t("主机", "Host")}</th>
                      <th>{t("服务", "Service")}</th>
                      <th>{t("位置", "Location")}</th>
                      <th>{t("授权", "Grant")}</th>
                      <th>{t("采集", "Collection")}</th>
                      <th>{t("状态", "State")}</th>
                      <th className={styles.actionsHead}>{t("操作", "Actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {services.map((service) => {
                      const manual = service.grantSource === "manual";
                      return (
                        <tr
                          key={service.key}
                          className={
                            selection.isSelected(service.key)
                              ? styles.rowSelected
                              : undefined
                          }
                        >
                          <td className={styles.checkCell}>
                            <input
                              type="checkbox"
                              aria-label={t("选择 {key}", "Select {key}", {
                                key: service.key,
                              })}
                              checked={selection.isSelected(service.key)}
                              onChange={() => selection.toggle(service.key)}
                            />
                          </td>
                          <td className={styles.mono}>{service.hostId}</td>
                          <td>
                            <div className={styles.serviceName}>
                              <span className={styles.typeName}>
                                {service.serviceType}
                              </span>
                              {keyServiceIsInternal(service) ? (
                                <span className={styles.internalBadge}>
                                  {t("内部资源", "Internal")}
                                </span>
                              ) : null}
                            </div>
                            <span className={styles.serviceMeta}>
                              {service.version ?? "—"}
                              {service.identity.value !== service.serviceType
                                ? ` · ${service.identity.kind}:${service.identity.value}`
                                : ""}
                            </span>
                          </td>
                          <td className={styles.mono}>
                            {keyServiceEndpointsText(service)}
                          </td>
                          <td
                            title={
                              service.policyId
                                ? t("来自策略：{id}", "From policy: {id}", {
                                    id: service.policyId,
                                  })
                                : undefined
                            }
                          >
                            {keyServiceGrantText(service)}
                          </td>
                          <td title={keyServiceBlockedReason(service) || undefined}>
                            {keyServiceCollectionText(service)}
                          </td>
                          <td>
                            {keyServiceAbnormalStage(service) ? (
                              <span className={styles.stageBadge}>
                                {keyServiceAbnormalStage(service)}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className={styles.actionsCell}>
                          <div className={styles.actionsRow}>
                            {service.grant !== "granted" ? (
                              <button
                                type="button"
                                className={styles.primaryButton}
                                disabled={putGrants.isPending}
                                onClick={() => decide("grant", [service.key])}
                              >
                                {t("允许", "Allow")}
                              </button>
                            ) : null}
                            {service.grant !== "denied" ? (
                              <button
                                type="button"
                                className={styles.secondaryButton}
                                disabled={putGrants.isPending}
                                onClick={() => decide("deny", [service.key])}
                              >
                                {t("禁止", "Deny")}
                              </button>
                            ) : null}
                            {manual ? (
                              <button
                                type="button"
                                className={styles.secondaryButton}
                                disabled={putGrants.isPending}
                                onClick={() => decide("inherit", [service.key])}
                              >
                                {t("恢复默认", "Default")}
                              </button>
                            ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </section>

        <section className={styles.panel} aria-labelledby="key-policy-title">
          <header className={styles.panelHead}>
            <h2 className={styles.panelTitle} id="key-policy-title">
              {t("采集默认", "Collection defaults")}
            </h2>
            <span className={styles.panelHint}>
              {t(
                "按类型（可选按主机）预设默认值：命中即自动允许。产品默认不预置任何规则 —— 删除最后一条 = 回到全部「不采」。",
                "Preset defaults by type (optionally per host): matching instances are allowed automatically. Nothing is preset by the product; deleting the last policy means everything is back to “not collected”.",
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
                      <td>{keyPolicyActionLabel(policy.action)}</td>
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
