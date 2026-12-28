import { Link } from "react-router-dom";
import { t } from "../i18n";
import styles from "./SubsystemAdminHomePage.module.css";
import { SubsystemAgentStatusOverviewMetrics } from "./SubsystemAgentStatusOverviewMetrics";
import { SubsystemAgentFleetPanel } from "./SubsystemAgentFleetPanel";
import {
  ATTENTION_OFFLINE_SECONDS,
  SubsystemAgentAttentionPanel,
} from "./SubsystemAgentAttentionPanel";
import { RateLimitNotice } from "./RateLimitNotice";
import { isRateLimitedError } from "../api";
import { adminApiErrorMessage } from "./adminApiError";
import { useAgentOverview, useStickyQueryError } from "../hooks";
import { onlineSecondsAgo } from "../lib/agentOnline";
import type { AgentOverview } from "../api";

/**
 * 页头那一句摘要：把「几台在线 / 几台要管」直接说出来。
 *
 * 判据与下面两块**同源**：离线时长用 `lib/agentOnline` 的口径，超过 1 小时才叫「需要关注」
 * （与 `SubsystemAgentAttentionPanel` 的阈值是同一个常量），避免摘要说 3 台、列表列 2 台。
 */
function summary(
  data?: AgentOverview,
  loading?: boolean,
  failed?: boolean,
): string {
  if (failed && !data) {
    return t("读取机队状态失败。", "Failed to read fleet status.");
  }
  if (loading) return t("正在读取机队状态…", "Reading fleet status…");
  const total = data?.metrics.totalAgents ?? 0;
  if (total === 0) {
    // 空机队的正文与入口都在下面的空态块里，页头不重复同一句、也不再挂一个链接。
    return t("这台网关还没有接入任何 Agent。", "No agent is enrolled on this gateway yet.");
  }
  const nowMs = Date.now();
  const offline = (data?.recentOnlineAgents ?? []).filter(
    (agent) => onlineSecondsAgo(agent.onlineSince, nowMs) > ATTENTION_OFFLINE_SECONDS,
  ).length;
  const online = data?.metrics.onlineAgents ?? 0;
  const unhealthy = data?.metrics.unhealthyAgents ?? 0;
  if (offline === 0 && unhealthy === 0) {
    return t("{total} 台已接入，全部在线。", "{total} enrolled, all online.", {
      total,
    });
  }
  return t(
    "{total} 台已接入 · {online} 台在线 · {offline} 台超过 1 小时未上报",
    "{total} enrolled · {online} online · {offline} silent for over an hour",
    { total, online, offline },
  );
}

export function SubsystemAdminHomePage() {
  const overview = useAgentOverview();
  const { data, isLoading } = overview;
  // 轮询失败后下一次拉取会清掉 error 并回到 loading，只看 isError 会让错误几乎看不到。
  const stickyError = useStickyQueryError(overview);
  const failed = stickyError !== null && stickyError !== undefined;
  const loading = isLoading && !failed;
  const nowMs = Date.now();
  // 空机队：一台都没有时，「在线 0 / 已接入 0」四张卡 + 一张空表只是把「什么都没有」
  // 说了五遍。整块换成一个带入口的空态。加载中/读取失败不判空（否则会闪空态或把失败说成没有 Agent）。
  const empty = !loading && !failed && (data?.metrics.totalAgents ?? 0) === 0;

  return (
    <div className={styles.container}>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>{t("Agent 总览", "Agent overview")}</h1>
        <p className={styles.pageSummary}>
          {summary(data, loading, failed)}
        </p>
      </header>
      {failed ? (
        isRateLimitedError(stickyError) ? (
          <RateLimitNotice error={stickyError} />
        ) : (
          // 不再自己编一句话：服务端正文（若给了）比任何通用提示都准。
          <div className={styles.errorBanner} role="alert">
            {adminApiErrorMessage(stickyError)}
          </div>
        )
      ) : null}
      {failed && !data ? null : empty ? (
        <section className={styles.emptyState}>
          <h2 className={styles.emptyTitle}>
            {t("装上第一台 Agent", "Install the first agent")}
          </h2>
          <p className={styles.emptyBody}>
            {t(
              "Agent 装好并开始上报之后，这一页会显示机队的在线状态、版本分布，以及需要关注的机器。",
              "Once an agent is installed and reporting, this page shows fleet online status, version spread and the hosts that need attention.",
            )}
          </p>
          <Link className={styles.emptyAction} to="/install">
            {t("安装 Agent", "Install agent")}
          </Link>
        </section>
      ) : (
        <>
          {/* 需要处理的先说：它在这一页里的优先级高于任何统计。 */}
          <SubsystemAgentAttentionPanel
            abnormalAgents={data?.abnormalAgents ?? []}
            agents={data?.recentOnlineAgents ?? []}
            nowMs={nowMs}
            loading={loading}
          />
          <SubsystemAgentStatusOverviewMetrics
            metrics={data?.metrics}
            loading={loading}
          />
          <SubsystemAgentFleetPanel
            agents={data?.recentOnlineAgents ?? []}
            total={data?.metrics.totalAgents}
            loading={loading}
          />
        </>
      )}
    </div>
  );
}
