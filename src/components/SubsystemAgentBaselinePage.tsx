import { useParams } from "react-router-dom";
import { isRateLimitedError } from "../api";
import { useBaselineStatuses } from "../hooks";
import { t } from "../i18n";
import { AgentPageHeader } from "./AgentPageHeader";
import { RateLimitNotice } from "./RateLimitNotice";
import {
  baselineStateBadgeClass,
  baselineStateLabel,
  baselineStepSummary,
  observedSummary,
} from "./baselineStatusUi";
import { knowledgeLoadErrorMessage } from "./knowledgeContent";
import kbStyles from "./SubsystemKnowledgePage.module.css";
import styles from "./SubsystemAgentBaselinePage.module.css";

/**
 * 单机「基线」页：`/agents/:agentId/baseline`。
 *
 * 机队视图的「知识库 → 基线库」回答“全网关生效哪一版”；这里回答“**这台机器**现在收敛到哪一步了”。
 * 数据来自 agentd 的 `baselines:report` 上报（管理面 `GET /api/v1/admin/baselines/status?agent_id=…`）。
 */
export function SubsystemAgentBaselinePage() {
  const { agentId = "" } = useParams<{ agentId: string }>();
  const query = useBaselineStatuses({ agentId });
  const rows = query.data?.statuses ?? [];
  const staleAfterMinutes = Math.max(
    1,
    Math.round((query.data?.staleAfterSeconds ?? 900) / 60),
  );

  return (
    <div className={styles.page}>
      <AgentPageHeader agentId={agentId} active="baseline">
        {t(
          "这台主机上报的端点安全基线状态、分步结果与观测值；每 15 秒自动刷新，超过 {minutes} 分钟未更新标为陈旧。",
          "Endpoint security baseline status, step results and observations reported by this host; refreshes every 15 seconds, and rows not updated for over {minutes} minutes are marked stale.",
          { minutes: staleAfterMinutes },
        )}
      </AgentPageHeader>

      <div className={styles.body}>
        {query.isLoading || query.isError ? (
          <div className={kbStyles.noticeBlock}>
            {query.isLoading ? (
              <div className={kbStyles.notice} role="status">
                {t("正在读取基线状态…", "Loading baseline status…")}
              </div>
            ) : null}
            {query.isError ? (
              isRateLimitedError(query.error) ? (
                <RateLimitNotice error={query.error} />
              ) : (
                <div className={styles.errorBanner} role="alert">
                  {knowledgeLoadErrorMessage(query.error)}
                </div>
              )
            ) : null}
          </div>
        ) : null}

        {!query.isLoading && !query.isError && rows.length === 0 ? (
          <div className={kbStyles.card}>
            <div className={kbStyles.empty}>
              <strong>
                {t(
                  "这台主机尚未上报基线状态",
                  "This host has not reported baseline status yet",
                )}
              </strong>
              <span>
                {t(
                  "网关激活安全基线后，agentd 会在下一轮轮询（约 5 分钟）按平台 reconcile 并上报分步结果。",
                  "After the gateway activates a security baseline, agentd reconciles on its next poll (about 5 minutes) and reports step results.",
                )}
              </span>
            </div>
          </div>
        ) : null}

        {rows.length > 0 ? (
          <section
            className={kbStyles.card}
            aria-labelledby="agent-baseline-status"
          >
            <header className={kbStyles.cardHead}>
              <h2 id="agent-baseline-status">
                {t("基线收敛状态", "Baseline convergence")}
              </h2>
              <p>
                {t(
                  "分步结果里的 reason 为稳定原因码；陈旧表示超过 {minutes} 分钟没有新上报。",
                  "Reasons in step results are stable tokens; stale means no new report for over {minutes} minutes.",
                  { minutes: staleAfterMinutes },
                )}
              </p>
            </header>
            <div className={kbStyles.tableWrap}>
              <table className={kbStyles.table}>
                <thead>
                  <tr>
                    <th>{t("基线 / 版本", "Baseline / version")}</th>
                    <th>{t("状态", "State")}</th>
                    <th>{t("分步结果", "Steps")}</th>
                    <th>{t("观测值", "Observed")}</th>
                    <th>{t("更新时间", "Updated")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.agentId}:${row.baselineId}`}>
                      <td>
                        <div className={kbStyles.tdVersion}>
                          <span className={kbStyles.versionLabel}>
                            {row.baselineId}
                          </span>
                          <span className={kbStyles.versionMeta}>
                            {row.version || "—"}
                            {row.toolVersion ? ` · ${row.toolVersion}` : ""}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className={baselineStateBadgeClass(row.state)}>
                          {baselineStateLabel(row.state)}
                        </span>
                        {row.reason ? (
                          <span className={kbStyles.versionMeta}>
                            {" "}
                            {row.reason}
                          </span>
                        ) : null}
                        {row.stale ? (
                          <span
                            className={`${kbStyles.badge} ${kbStyles.badgeGone}`}
                          >
                            {" "}
                            {t("陈旧", "Stale")}
                          </span>
                        ) : null}
                      </td>
                      <td className={kbStyles.tdMuted}>
                        {baselineStepSummary(row.steps)}
                      </td>
                      <td
                        className={kbStyles.tdMuted}
                        title={JSON.stringify(row.observed, null, 2)}
                      >
                        {observedSummary(row.observed)}
                      </td>
                      <td className={kbStyles.tdMuted}>
                        {row.updatedAt ? (
                          new Date(row.updatedAt).toLocaleString()
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
