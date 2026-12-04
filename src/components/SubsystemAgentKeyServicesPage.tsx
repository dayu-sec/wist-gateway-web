import { useParams } from "react-router-dom";
import { Link } from "react-router-dom";
import { ApiError, getAdminApiToken } from "../api";
import { useAgentKeyServices, usePutKeyServiceGrants } from "../hooks";
import { t } from "../i18n";
import {
  formatKeyServiceTimestamp,
  keyServiceAbnormalStage,
  keyServiceBlockedReason,
  keyServiceCollectionText,
  keyServiceEndpointsText,
  keyServiceGrantText,
  keyServiceIsInternal,
} from "../lib/keyService";
import { useRowSelection } from "../lib/rowSelection";
import { AgentPageHeader } from "./AgentPageHeader";
import styles from "./SubsystemAgentKeyServicesPage.module.css";

/**
 * 主机页里的「关键服务」tab（`/agents/:id/key-services`）。
 *
 * 与全局「关键服务」页的关系：
 * - 全局页回答「整个机队该批准谁」，带候选队列与策略管理；
 * - 这里回答「**这台机器**上识别出了什么」，只读 + 就地批准/忽略（写的是同一批主机级策略）。
 *
 * 授权与采集正交（设计稿 `key-service-collection.md`）：
 * 「已授权」不等于「在采」；`intent` 是状态机希望采什么，`collection` 是实际状态。
 */
function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return t(
        "Admin Token 缺失或无效：点右上角钥匙按钮，粘贴 Admin Token 后点击「应用」。",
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

export function SubsystemAgentKeyServicesPage() {
  const { agentId = "" } = useParams<{ agentId: string }>();
  const list = useAgentKeyServices(agentId);
  const putGrants = usePutKeyServiceGrants();
  const selection = useRowSelection();

  const rows = list.data?.services ?? [];
  const counts = list.data?.counts;
  const rowKeys = rows.map((service) => service.key);
  const selectedKeys = selection.selectedKeys(rowKeys);
  // 「恢复默认」只对人工作过的实例有意义；否则只是把已有默认又提交一遍（updated=0）。
  const selectedManualKeys = rows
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

  return (
    <div className={styles.container}>
      <div className={styles.main}>
        <AgentPageHeader
          agentId={agentId}
          active="key-services"
          badge={
            <span className={styles.badge}>
              {counts
                ? t("{total} 个服务", "{total} services", { total: counts.total })
                : t("关键服务", "Key services")}
            </span>
          }
        >
          <p>
            {list.data?.generatedAt
              ? t("快照时间：{time} · ", "Snapshot: {time} · ", {
                  time: formatKeyServiceTimestamp(list.data.generatedAt),
                })
              : ""}
            {t(
              "从这台机器的发现快照识别出的服务实例。「已授权」只表示允许采集；实际是否在采取决于凭据与探针。",
              "Service instances identified from this machine's discovery snapshot. Granted only means collection is allowed; whether it actually runs depends on credentials and probes.",
            )}{" "}
            <Link className={styles.crossLink} to="/key-services">
              {t("机队候选与策略", "Fleet candidates & policies")} →
            </Link>
          </p>
        </AgentPageHeader>

        {list.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(list.error)}
          </div>
        ) : null}

        {putGrants.isSuccess ? (
          <div className={styles.notice} role="status">
            {t(
              "已提交（{n} 个实例）。状态机在下一轮轮询（约 10 秒）后重新判定。",
              "Submitted ({n} instances). The state machine re-evaluates on its next tick (about 10 seconds).",
              { n: putGrants.data.updated },
            )}
          </div>
        ) : null}

        {putGrants.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(putGrants.error)}
          </div>
        ) : null}

        {!getAdminApiToken() ? (
          <div className={styles.empty} role="status">
            <strong>{t("未设置 Admin Token", "No Admin Token")}</strong>
            <span>
              {t(
                "在右上角钥匙按钮里填入 Admin Token 后才会向管理面请求数据。",
                "Enter the Admin Token via the key button in the top bar to query the admin plane.",
              )}
            </span>
          </div>
        ) : list.isLoading ? (
          <div className={styles.empty} role="status">
            {t("正在读取…", "Loading…")}
          </div>
        ) : !list.isError && rows.length === 0 ? (
          <div className={styles.empty}>
            <strong>
              {t("这台机器还没有识别出关键服务", "No key services identified on this machine")}
            </strong>
            <span>
              {t(
                "需要 agentd 上报发现快照（DSNAP），且网关已开启关键服务订阅。快照约每 5 分钟更新一次；容器里的服务依赖镜像名，请使用 ≥ 0.51.2 的 agentd。",
                "agentd must report discovery snapshots (DSNAP) and the gateway must have the key-service subscriber enabled. Snapshots refresh about every 5 minutes; services in containers rely on image names, so use agentd ≥ 0.51.2.",
              )}
            </span>
          </div>
        ) : null}

        {rows.length > 0 ? (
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
                    <th>{t("服务", "Service")}</th>
                    <th>{t("位置", "Location")}</th>
                    <th>{t("授权", "Grant")}</th>
                    <th>{t("采集", "Collection")}</th>
                    <th>{t("状态", "State")}</th>
                    <th className={styles.actionsHead}>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((service) => {
                    const manual = service.grantSource === "manual";
                    return (
                      <tr
                        key={service.key}
                        className={
                          selection.isSelected(service.key) ? styles.rowSelected : undefined
                        }
                      >
                        <td className={styles.checkCell}>
                          <input
                            type="checkbox"
                            aria-label={t("选择 {key}", "Select {key}", { key: service.key })}
                            checked={selection.isSelected(service.key)}
                            onChange={() => selection.toggle(service.key)}
                          />
                        </td>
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
                        <td className={styles.mono}>{keyServiceEndpointsText(service)}</td>
                        <td
                          title={
                            service.policyId
                              ? t("来自策略：{id}", "From policy: {id}", { id: service.policyId })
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
                              title={t(
                                "清除该实例的人工决定，回到类型默认",
                                "Clear the manual decision and fall back to the type default",
                              )}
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
      </div>
    </div>
  );
}
