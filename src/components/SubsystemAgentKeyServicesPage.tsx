import { useParams } from "react-router-dom";
import { Link } from "react-router-dom";
import { ApiError, getAdminApiToken } from "../api";
import { useAgentKeyServices, usePutKeyCollectionPolicy } from "../hooks";
import { t } from "../i18n";
import {
  formatKeyServiceTimestamp,
  keyServiceCollectionLabel,
  keyServiceEndpointsText,
  keyServiceGrantLabel,
  keyServiceIntentLabel,
  keyServiceIsInternal,
  keyServicePolicyCommand,
  keyServicePolicyId,
  keyServiceStageLabel,
} from "../lib/keyService";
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
  const putPolicy = usePutKeyCollectionPolicy();

  const rows = list.data?.services ?? [];
  const counts = list.data?.counts;
  const pendingPolicyId = putPolicy.isPending
    ? putPolicy.variables?.policy_id
    : undefined;

  const decide = (action: "grant" | "deny", service: (typeof rows)[number]) => {
    putPolicy.mutate(keyServicePolicyCommand(action, service));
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

        {putPolicy.isSuccess ? (
          <div className={styles.notice} role="status">
            {t(
              "策略已写入。状态机在下一轮轮询（约 10 秒）后重新判定。",
              "Policy written. The state machine re-evaluates on its next tick (about 10 seconds).",
            )}
          </div>
        ) : null}

        {putPolicy.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(putPolicy.error)}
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
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("类型", "Type")}</th>
                  <th>{t("版本", "Version")}</th>
                  <th>{t("身份", "Identity")}</th>
                  <th>{t("端点", "Endpoints")}</th>
                  <th>{t("阶段", "Stage")}</th>
                  <th>{t("授权", "Grant")}</th>
                  <th>{t("采集意愿", "Intent")}</th>
                  <th>{t("实际采集", "Collection")}</th>
                  <th>{t("策略", "Policy")}</th>
                  <th className={styles.actionsHead}>{t("操作", "Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((service) => {
                  const canDecide =
                    service.grant === "none" && service.stage !== "revoked";
                  const grantId = keyServicePolicyId("grant", service);
                  const denyId = keyServicePolicyId("deny", service);
                  return (
                    <tr key={service.key}>
                      <td>
                        <span className={styles.typeName}>
                          {service.serviceType}
                        </span>
                        {keyServiceIsInternal(service) ? (
                          <span className={styles.internalBadge}>
                            {t("内部资源", "Internal")}
                          </span>
                        ) : null}
                      </td>
                      <td>{service.version ?? "—"}</td>
                      <td className={styles.identity}>
                        {service.identity.kind}: {service.identity.value}
                      </td>
                      <td className={styles.mono}>
                        {keyServiceEndpointsText(service)}
                      </td>
                      <td>{keyServiceStageLabel(service.stage)}</td>
                      <td>{keyServiceGrantLabel(service.grant)}</td>
                      <td>{keyServiceIntentLabel(service.intent)}</td>
                      <td>{keyServiceCollectionLabel(service.collection)}</td>
                      <td className={styles.mono}>{service.policyId ?? "—"}</td>
                      <td className={styles.actionsCell}>
                        {canDecide ? (
                          <>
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
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </div>
  );
}
