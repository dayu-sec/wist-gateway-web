import styles from "./SubsystemAgentStatusOverviewMetrics.module.css";
import { SubsystemTotalAgentMetric } from "./SubsystemTotalAgentMetric";
import { SubsystemOnlineAgentMetric } from "./SubsystemOnlineAgentMetric";
import { SubsystemUnhealthyAgentMetric } from "./SubsystemUnhealthyAgentMetric";
import { SubsystemLastSeenLagMetric } from "./SubsystemLastSeenLagMetric";
import type { AgentOverviewMetrics } from "../api";

interface SubsystemAgentStatusOverviewMetricsProps {
  metrics?: AgentOverviewMetrics;
  loading?: boolean;
  children?: React.ReactNode;
}

/**
 * KPI 行：一主三次。
 *
 * 主卡（机队在线）占两列 —— 四张等宽卡并排时页面没有主次，读者不知道先看哪个；
 * 「在线 5」这种数必须带上分母才可判读，所以把「已接入」降成次卡、同时写进主卡的副值。
 *
 * 空机队时「最久未上报」没有意义（后端给 0），显示「—」而不是「0 秒」。
 */
export function SubsystemAgentStatusOverviewMetrics({
  metrics,
  loading,
}: SubsystemAgentStatusOverviewMetricsProps) {
  const total = metrics?.totalAgents ?? 0;

  return (
    <div className={styles.container}>
      <SubsystemOnlineAgentMetric
        value={metrics?.onlineAgents ?? 0}
        total={total}
        loading={loading}
      />
      <SubsystemUnhealthyAgentMetric
        value={metrics?.unhealthyAgents ?? 0}
        loading={loading}
      />
      <SubsystemLastSeenLagMetric
        seconds={total > 0 ? metrics?.lastSeenLagSeconds : undefined}
        loading={loading}
      />
      <SubsystemTotalAgentMetric value={total} loading={loading} />
    </div>
  );
}
