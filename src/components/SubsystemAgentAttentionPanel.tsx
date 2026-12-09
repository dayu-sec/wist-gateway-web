import { Link } from "react-router-dom";
import { t } from "../i18n";
import styles from "./SubsystemAgentAttentionPanel.module.css";
import { formatDateTimeShort, formatUptime } from "../lib/format";
import { onlineSecondsAgo } from "../lib/agentOnline";
import {
  hasFlowDataLoss,
  summarizeCollectTargets,
} from "../lib/agentSelfObservation";
import type { AgentRuntimeStatusView, RecentOnlineRegisteredAgent } from "../api";

/** 离线超过这个时长才进「需要关注」：1 小时内的掉线多半是重启 / 网络抖动，列出来是噪声。 */
export const ATTENTION_OFFLINE_SECONDS = 3600;

/** 一次最多列几行；超出的给一句「还有 N 台」+ 去机队看全部。 */
const MAX_ROWS = 5;

type Severity = "crit" | "warn";

interface AttentionReason {
  severity: Severity;
  text: string;
}

interface AttentionRow {
  key: string;
  agentId: string;
  hostname: string;
  /** 一台机器可以同时有多个原因（离线 + 上送失败），所以是数组。 */
  reasons: AttentionReason[];
  version: string;
  lastSeenAt: string;
  /** 排序用：越大越靠前。 */
  weight: number;
}

interface SubsystemAgentAttentionPanelProps {
  /** 后端判定的异常（当前恒空 —— 见 overview.rs:167，但契约已定，将来会有值）。 */
  abnormalAgents?: AgentRuntimeStatusView[];
  /** 最近上线列表：离线超过 1 小时的机器在这里被捞出来。 */
  agents?: RecentOnlineRegisteredAgent[];
  /** 判定所用的时刻（毫秒），与机队列表同源，避免两处口径打架。 */
  nowMs: number;
  loading?: boolean;
}

function healthReason(health: AgentRuntimeStatusView["health"]): {
  severity: Severity;
  text: string;
} {
  if (health === "unhealthy") {
    return { severity: "crit", text: t("不健康", "Unhealthy") };
  }
  if (health === "degraded") {
    return { severity: "warn", text: t("降级", "Degraded") };
  }
  return { severity: "warn", text: t("异常", "Abnormal") };
}

/**
 * 「需要关注」：总览页唯一**该先看**的一块，所以放在 KPI 之上。
 *
 * 三个来源，按 agentId 归并（同一台可以同时命中多个原因）：
 * 1. `abnormalAgents` —— 网关判定的异常。⚠️ 现在恒为空（`overview.rs` 里硬编码
 *    `Vec::new()`），所以这一路暂时不会出东西，但契约在，留着别拆。
 * 2. `recentOnlineAgents` 里离线超过 1 小时的。
 * 3. agentd 自观测：`uplinkMetricsFailedIncrease > 0`（指标帧发不出去）或采集记账里有
 *    failed / dropped 目标。这是目前**唯一真实的 agentd 侧告警** —— 它说明 agentd 自己
 *    出了毛病，而机器可能还在线、状态胶囊还是绿的。
 *
 * 无内容时整块不渲染（不留「当前没有异常」的空框）：页头摘要已经说了「全部在线」，
 * 再摆一个空面板只是让页面多一屏。
 */
export function SubsystemAgentAttentionPanel({
  abnormalAgents = [],
  agents = [],
  nowMs,
  loading,
}: SubsystemAgentAttentionPanelProps) {
  if (loading) return null;

  const rows = new Map<string, AttentionRow>();

  for (const agent of abnormalAgents) {
    const { severity, text } = healthReason(agent.health);
    rows.set(agent.agentId, {
      key: `abnormal-${agent.agentId}`,
      agentId: agent.agentId,
      hostname: agent.hostname.trim() || agent.agentId,
      reasons: [{ severity, text }],
      version: agent.version,
      lastSeenAt: agent.lastSeenAt,
      weight: severity === "crit" ? 2_000_000 : 1_000_000,
    });
  }

  for (const agent of agents) {
    const offlineSeconds = onlineSecondsAgo(agent.onlineSince, nowMs);
    const reasons: AttentionReason[] = [];
    let weight = 0;

    if (offlineSeconds > ATTENTION_OFFLINE_SECONDS) {
      reasons.push({
        // 超过一天没上报按失联处理，与「最久未上报」磁贴的着色阈值同向。
        severity: offlineSeconds > 86_400 ? "crit" : "warn",
        text: t("离线 {duration}", "Offline {duration}", {
          duration: formatUptime(Math.round(offlineSeconds)),
        }),
      });
      weight = offlineSeconds;
    }

    // agentd 自观测：机器可能还在线（状态胶囊是绿的），但 agentd 自己发不出指标。
    const increase = agent.selfObservation?.uplinkMetricsFailedIncrease ?? 0;
    if (increase > 0) {
      reasons.push({
        // 降一级：上送失败多数来自我们自己的网关 / 数据面重启（维护窗口内），
        // 用红色会把人骗去查一台根本没问题的机器。真持续的故障会随着计数一直存在。
        severity: "warn",
        text: t("近 1 小时指标帧上送失败 {n} 次", "Uplink failed {n} times in the last hour", {
          n: increase,
        }),
      });
      // 排在「离线 / 采集失败」之上（发不出去意味着这台的数据面已经断了），
      // 但低于「真的坏掉」的 crit。
      weight = Math.max(weight, 1_500_000 + increase);
    }

    const collect = summarizeCollectTargets(agent.selfObservation?.collectTargets);
    if (collect.failed > 0 || collect.dropped > 0) {
      reasons.push({
        severity: "warn",
        text:
          collect.failed > 0 && collect.dropped > 0
            ? t("采集失败 {failed} 个目标、丢弃 {dropped} 个", "{failed} targets failed, {dropped} dropped", {
                failed: collect.failed,
                dropped: collect.dropped,
              })
            : collect.failed > 0
              ? t("采集失败 {n} 个目标", "{n} targets failed", { n: collect.failed })
              : t("采集丢弃 {n} 个目标", "{n} targets dropped", { n: collect.dropped }),
      });
      weight = Math.max(weight, 1_000_000 + collect.failed + collect.dropped);
    }

    // FLOW 投递：数据已经采到、却没能送到下游 —— 页面之前完全看不到这一层。
    // 与「指标帧上送失败」分开报：两者的后果不同（指标可以重采，流记录丢了就没了）。
    const flowDropped = agent.selfObservation?.flowDelivery?.droppedIncrease ?? 0;
    if (hasFlowDataLoss(agent.selfObservation)) {
      reasons.push({
        severity: "warn",
        text: t(
          "近 1 小时丢弃了 {n} 条流量记录",
          "{n} flow records dropped in the last hour",
          { n: flowDropped },
        ),
      });
      // 排在「采集失败」之上：采集失败还能重采，流记录过了聚合窗口就真没了。
      weight = Math.max(weight, 1_200_000 + flowDropped);
    }

    if (reasons.length === 0) continue;
    const existing = rows.get(agent.agentId);
    if (existing) {
      existing.reasons.push(...reasons);
      existing.weight = Math.max(existing.weight, weight);
      continue;
    }
    rows.set(agent.agentId, {
      key: `agent-${agent.agentId}`,
      agentId: agent.agentId,
      hostname: agent.hostname.trim() || agent.agentId,
      reasons,
      version: agent.version,
      lastSeenAt: agent.onlineSince,
      weight,
    });
  }

  const all = [...rows.values()].sort(
    (left, right) => right.weight - left.weight,
  );
  if (all.length === 0) return null;

  const shown = all.slice(0, MAX_ROWS);
  const hidden = all.length - shown.length;

  return (
    <section className={styles.container}>
      <div className={styles.header}>
        <h2 className={styles.title}>{t("需要关注", "Needs attention")}</h2>
        <span className={styles.count}>
          {t("{n} 台", "{n} hosts", { n: all.length })}
        </span>
        <span className={styles.note}>
          {t(
            "离线超过 1 小时、指标帧上送失败，或采集 / 流量投递有失败与丢弃",
            "Offline for over an hour, uplink failures, or failed / dropped collection or flow delivery",
          )}
        </span>
      </div>
      <ul className={styles.list}>
        {shown.map((row) => {
          const crit = row.reasons.some((reason) => reason.severity === "crit");
          return (
            <li
              key={row.key}
              className={
                crit
                  ? `${styles.row} ${styles.rowCrit}`
                  : `${styles.row} ${styles.rowWarn}`
              }
            >
              <div className={styles.identity}>
                <span className={styles.hostname} title={row.hostname}>
                  {row.hostname}
                </span>
                <span className={styles.agentId} title={row.agentId}>
                  {row.agentId}
                </span>
              </div>
              <span className={styles.reasons}>
                {row.reasons.map((reason) => (
                  <span
                    key={reason.text}
                    className={
                      reason.severity === "crit"
                        ? styles.reasonCrit
                        : styles.reasonWarn
                    }
                  >
                    {reason.text}
                  </span>
                ))}
              </span>
              <span className={styles.version}>{row.version || "—"}</span>
              <span className={styles.lastSeen}>
                <span className={styles.lastSeenLabel}>
                  {t("最后上报", "Last report")}
                </span>
                {formatDateTimeShort(row.lastSeenAt)}
              </span>
              <span className={styles.actions}>
                <Link
                  className={styles.primaryLink}
                  to={`/agents/${encodeURIComponent(row.agentId)}/metrics`}
                >
                  {t("主机指标 →", "Host metrics →")}
                </Link>
                <Link
                  className={styles.secondaryLink}
                  to={`/agents/${encodeURIComponent(row.agentId)}/response`}
                >
                  {t("处置 →", "Disposition →")}
                </Link>
              </span>
            </li>
          );
        })}
      </ul>
      {hidden > 0 ? (
        <p className={styles.more}>
          {t("还有 {n} 台未列出。", "{n} more not listed.", { n: hidden })}{" "}
          <Link className={styles.moreLink} to="/fleet">
            {t("去「Agent 列表」看全部", "see all under Agent fleet")}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
