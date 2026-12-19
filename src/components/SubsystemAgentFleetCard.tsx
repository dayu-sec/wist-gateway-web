import { Link } from "react-router-dom";
import { t } from "../i18n";
import styles from "./SubsystemAgentFleetCard.module.css";
import { Sparkline } from "./Sparkline";
import type { RecentOnlineRegisteredAgent } from "../api";
import {
  formatDateTimeShort,
  formatUptime,
  summarizeAddresses,
  EMPTY,
} from "../lib/format";
import { isAgentOnline, onlineSecondsAgo } from "../lib/agentOnline";
import { summarizeCollectTargets, summarizeFlowDelivery } from "../lib/agentSelfObservation";

interface SubsystemAgentFleetCardProps {
  agent: RecentOnlineRegisteredAgent;
  /**
   * 判定在线所用的时刻（毫秒），由列表在一次渲染里统一给出 ——
   * 卡片自己取 `Date.now()` 会和分组用的时刻差几毫秒，恰好卡在 5 分钟边界上的机器
   * 会出现「在离线圈里、却顶着在线胶囊」。
   */
  nowMs?: number;
  /** 删除这台 Agent（仅离线可用；由调用方控制二次确认）。 */
  onDelete?: (agent: RecentOnlineRegisteredAgent) => void;
}

function formatMemory(bytes?: number): string {
  if (bytes === undefined || bytes === null) return EMPTY;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// CPU 有两个口径：cpuPercent 是单核口径（100% = 占满一个核，可能 > 100，只统计
// agent 进程自身）；cpuPercentOfMachine 是整机口径（0..100）。二者都不能在缺省时
// 假装成 0，所以统一显示「—」。
function formatCpu(percent?: number): string {
  return percent === undefined || percent === null
    ? EMPTY
    : `${percent.toFixed(1)}%`;
}

function formatLatency(ms?: number): string {
  return ms === undefined || ms === null ? EMPTY : `${ms} ms`;
}

/**
 * 机队卡片：**看单台走势**用的视图（默认视图是表格，见 `SubsystemAgentFleetTable`）。
 *
 * 五段，段与段之间只用 hairline 分隔：
 * ① 身份（主机名 / IP · agentId / 状态胶囊）② 四个指标格 ③ agentd 自观测补充三项
 * ④ 三张迷你趋势 ⑤ 版本 · 注册时间 + 入口。
 *
 * 刻意去掉的：
 * - 每卡一枚「真实 / 示例」胶囊 —— 真实机队里它 100% 是「真实」，纯噪声；示例数据改由
 *   面板头部统一提示一次。
 * - 「上线时间」—— 与状态胶囊上的「离线 N」重复，且「上线时长」并不是这个字段的语义
 *   （后端 `online_duration_seconds` 是「注册 → 最后上报」的跨度，不是本次上线时长）。
 */
export function SubsystemAgentFleetCard({
  agent,
  nowMs,
  onDelete,
}: SubsystemAgentFleetCardProps) {
  const at = nowMs ?? Date.now();
  const offlineSeconds = Math.round(onlineSecondsAgo(agent.onlineSince, at));
  const online = isAgentOnline(agent.onlineSince, at);
  const addresses = summarizeAddresses(agent.ipAddresses ?? []);
  const primaryHost = agent.hostname.trim() || agent.agentId;
  const observation = agent.selfObservation;
  const collect = summarizeCollectTargets(observation?.collectTargets);
  const flow = summarizeFlowDelivery(observation);
  const uplinkTotal = observation?.uplinkMetricsFailedTotal;
  const uplinkIncrease = observation?.uplinkMetricsFailedIncrease ?? 0;
  const hasSelfObservation =
    observation?.discoveryPolicyVersion !== undefined ||
    uplinkTotal !== undefined ||
    collect.known ||
    flow.known;

  return (
    <article className={styles.container}>
      <div className={styles.top}>
        <div className={styles.identity}>
          <div className={styles.hostname} title={primaryHost}>
            {primaryHost}
          </div>
          <div className={styles.meta}>
            {addresses.primary ? (
              <span className={styles.ip} title={addresses.full || undefined}>
                {addresses.primary}
                {addresses.others > 0 ? (
                  <span className={styles.ipMore}> +{addresses.others}</span>
                ) : null}
              </span>
            ) : null}
            <span className={styles.agentId} title={agent.agentId}>
              {agent.agentId}
            </span>
          </div>
        </div>
        <span className={online ? styles.badge : styles.offlineBadge}>
          {online
            ? t("在线", "Online")
            : t("离线 {duration}", "Offline {duration}", {
                duration: formatUptime(offlineSeconds),
              })}
        </span>
      </div>

      <div className={styles.metrics}>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>{t("内存", "Memory")}</span>
          <span className={styles.metricValue}>
            {formatMemory(agent.memoryBytes)}
          </span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>
            {t("CPU 单核", "CPU per core")}
          </span>
          <span className={styles.metricValue}>
            {formatCpu(agent.cpuPercent)}
          </span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>
            {t("CPU 整机", "CPU whole machine")}
          </span>
          <span className={styles.metricValue}>
            {formatCpu(agent.cpuPercentOfMachine)}
          </span>
        </div>
        <div className={styles.metric}>
          <span className={styles.metricLabel}>
            {t("Admin 延时", "Admin latency")}
          </span>
          <span className={styles.metricValue}>
            {formatLatency(agent.adminLatencyMs)}
          </span>
        </div>
      </div>

      {/* agentd 自观测补充三项。三项全都不知道（老网关 / 老 agentd）时整块不渲染 ——
          摆三行「—」只是噪声，表格视图已经用「—」表达了同一件事。 */}
      {hasSelfObservation ? (
        <div className={styles.selfObs}>
          <span className={styles.selfObsLabel}>
            {t("发现策略版本", "Discovery policy")}
          </span>
          <span className={styles.selfObsValue}>
            {observation?.discoveryPolicyVersion === undefined ? (
              <span className={styles.selfObsMuted}>
                {t("还没拿到策略表", "no policy table yet")}
              </span>
            ) : (
              <span>v{observation.discoveryPolicyVersion}</span>
            )}
          </span>
          <span className={styles.selfObsLabel}>
            {t("指标帧上送失败", "Uplink failures")}
          </span>
          <span className={styles.selfObsValue}>
            {uplinkTotal === undefined ? (
              <span className={styles.selfObsMuted}>{EMPTY}</span>
            ) : (
              <>
                <span>{t("累计 {n}", "total {n}", { n: uplinkTotal })}</span>
                <span
                  className={
                    uplinkIncrease > 0
                      ? styles.selfObsCrit
                      : styles.selfObsMuted
                  }
                >
                  {t("近 1 小时 +{n}", "last hour +{n}", { n: uplinkIncrease })}
                </span>
              </>
            )}
          </span>
          <span className={styles.selfObsLabel}>
            {t("采集目标", "Collect targets")}
          </span>
          <span className={styles.selfObsValue}>
            {collect.known ? (
              collect.byKind.map((bucket) => (
                <span key={bucket.kind}>
                  {bucket.kind}
                  {/* 成功数为 0 时不写「0」：agentd 不上送 0 计数，这一组只有失败 / 丢弃，
                      写个 0 会被读成「采了 0 个但丢了 1 个」这种自相矛盾的话。 */}
                  {bucket.succeeded > 0 ? ` ${bucket.succeeded}` : null}
                  {bucket.failed > 0 ? (
                    <span className={styles.selfObsCrit}>
                      {" "}
                      {t("失败 {n}", "failed {n}", { n: bucket.failed })}
                    </span>
                  ) : null}
                  {bucket.dropped > 0 ? (
                    <span className={styles.selfObsWarn}>
                      {" "}
                      {t("丢弃 {n}", "dropped {n}", { n: bucket.dropped })}
                    </span>
                  ) : null}
                </span>
              ))
            ) : (
              <span className={styles.selfObsMuted}>{EMPTY}</span>
            )}
          </span>
          <span className={styles.selfObsLabel}>
            {t("流量投递", "Flow delivery")}
          </span>
          <span className={styles.selfObsValue}>
            {flow.known ? (
              <>
                {/* 送出去的 / 采到的：不写成百分比——`sent` 可能大于 `collected`
                    （重发把上一小时的积压送到这一小时），那正是「在追积压」的意思。 */}
                <span title={t("近 1 小时送达 / 采集", "delivered / collected (last hour)")}>
                  {t("送达 {sent}/{collected}", "sent {sent}/{collected}", {
                    sent: flow.sent,
                    collected: flow.collected,
                  })}
                </span>
                {flow.retried > 0 ? (
                  <span className={styles.selfObsMuted}>
                    {t("重发 {n}", "retried {n}", { n: flow.retried })}
                  </span>
                ) : null}
                {flow.dropped > 0 ? (
                  <span className={styles.selfObsCrit}>
                    {t("丢弃 {n}", "dropped {n}", { n: flow.dropped })}
                  </span>
                ) : null}
                {flow.pendingRecords !== undefined && flow.pendingRecords > 0 ? (
                  <span className={styles.selfObsWarn}>
                    {t("待发 {n}", "pending {n}", { n: flow.pendingRecords })}
                  </span>
                ) : null}
              </>
            ) : (
              <span className={styles.selfObsMuted}>{EMPTY}</span>
            )}
          </span>
        </div>
      ) : null}

      <div className={styles.trend}>
        <div className={styles.trendItem}>
          <span className={styles.trendLabel}>
            {t("内存趋势", "Memory trend")}
          </span>
          <Sparkline
            values={(agent.metricsHistory ?? []).map((s) => s.memoryBytes)}
            color="var(--series-1)"
          />
        </div>
        <div className={styles.trendItem}>
          <span className={styles.trendLabel}>
            {t("CPU 趋势（单核）", "CPU trend (per core)")}
          </span>
          <Sparkline
            values={(agent.metricsHistory ?? []).map((s) => s.cpuPercent)}
            color="var(--series-5)"
          />
        </div>
        <div className={styles.trendItem}>
          <span className={styles.trendLabel}>
            {t("延时趋势", "Latency trend")}
          </span>
          <Sparkline
            values={(agent.metricsHistory ?? []).map((s) => s.adminLatencyMs)}
            color="var(--series-3)"
          />
        </div>
      </div>

      <div className={styles.footer}>
        <span className={styles.facts}>
          <span className={styles.version}>{agent.version || EMPTY}</span>
          <span className={styles.factSep} aria-hidden="true">
            ·
          </span>
          <span className={styles.registered}>
            {t("注册 {at}", "Registered {at}", {
              at: formatDateTimeShort(agent.registeredAt),
            })}
          </span>
        </span>
        <span className={styles.links}>
          <Link
            className={styles.metricsLink}
            to={`/agents/${encodeURIComponent(agent.agentId)}/metrics`}
          >
            {t("主机指标 →", "Host metrics →")}
          </Link>
          <Link
            className={styles.purposeLink}
            to={`/agents/${encodeURIComponent(agent.agentId)}/work`}
          >
            {t("系统采集 →", "System collection →")}
          </Link>
          {onDelete ? (
            <button
              type="button"
              className={styles.deleteButton}
              disabled={online}
              title={
                online
                  ? t(
                      "在线 Agent 不能删除 —— 它还在上报，删了下一刻可能又注册回来",
                      "An online agent cannot be deleted — it is still reporting, and would likely register again right after deletion",
                    )
                  : t(
                      "删除这台离线 Agent（不可恢复）",
                      "Delete this offline agent (irreversible)",
                    )
              }
              onClick={() => onDelete(agent)}
            >
              {t("删除", "Delete")}
            </button>
          ) : null}
        </span>
      </div>
    </article>
  );
}
