import { Link } from "react-router-dom";
import { t } from "../i18n";
import styles from "./SubsystemAgentFleetTable.module.css";
import {
  formatDateTimeShort,
  formatUptime,
  summarizeAddresses,
  EMPTY,
} from "../lib/format";
import { isAgentOnline, onlineSecondsAgo } from "../lib/agentOnline";
import { summarizeCollectTargets, summarizeFlowDelivery } from "../lib/agentSelfObservation";
import type { RecentOnlineRegisteredAgent } from "../api";

interface SubsystemAgentFleetTableProps {
  items?: RecentOnlineRegisteredAgent[];
  loading?: boolean;
  /** 判定在线所用的时刻（毫秒）；与分组时的时刻同源，见 lib/agentOnline.ts。 */
  nowMs?: number;
  /** 空列表的说明：在线 / 离线两页各自要有自己的说法。 */
  emptyText?: string;
  /** 删除一台离线 Agent（点一下只开确认框，由调用方控制二次确认）。 */
  onDelete?: (agent: RecentOnlineRegisteredAgent) => void;
}

function formatMemory(bytes?: number): string {
  if (bytes === undefined || bytes === null) return EMPTY;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatCpu(percent?: number): string {
  return percent === undefined || percent === null
    ? EMPTY
    : `${percent.toFixed(1)}%`;
}

function formatLatency(ms?: number): string {
  return ms === undefined || ms === null ? EMPTY : `${ms} ms`;
}

/**
 * 机队表格：一行一台。
 *
 * 为什么默认是它而不是卡片：总览页的第一动作是**扫**——「哪几台不在了、哪几台版本旧」。
 * 卡片每张七行、还要带三张迷你趋势图，一屏放不下四台；表格八行一屏看完，列对齐后
 * 异常值自己会跳出来。趋势图留在卡片视图里（那才是它该待的地方：看单台走势）。
 *
 * 列按「窄屏先丢谁」排优先级：最后上报、Admin 延时、CPU、内存依次隐藏，
 * 主机 / 状态 / 版本 / 采集上送 / 操作永远在。
 *
 * 「采集 / 上送」是 agentd 自观测里唯一能看出「agentd 自己有没有把指标发出来」的一列，
 * 所以它不参与丢列；健康时只有一串成功数，出问题的项自己用颜色跳出来。
 */
export function SubsystemAgentFleetTable({
  items = [],
  loading,
  nowMs,
  emptyText,
  onDelete,
}: SubsystemAgentFleetTableProps) {
  if (loading) {
    return (
      <div className={styles.empty}>
        {t("正在加载机队", "Loading fleet")}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={styles.empty}>
        {emptyText ?? t("暂无 Agent", "No agents")}
      </div>
    );
  }

  const at = nowMs ?? Date.now();

  return (
    <div className={styles.scroller}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th className={styles.colHost}>{t("主机", "Host")}</th>
            <th>{t("状态", "Status")}</th>
            <th className={styles.colVersion}>{t("版本", "Version")}</th>
            <th className={`${styles.num} ${styles.colMemory}`}>
              {t("内存", "Memory")}
            </th>
            <th className={`${styles.num} ${styles.colCpu}`}>
              {t("CPU 单核", "CPU per core")}
            </th>
            <th className={`${styles.num} ${styles.colLatency}`}>
              {t("Admin 延时", "Admin latency")}
            </th>
            <th className={styles.colCollect}>
              {t("采集 / 上送", "Collection / uplink")}
            </th>
            <th className={styles.colSeen}>{t("最后上报", "Last report")}</th>
            <th className={styles.colAction} />
          </tr>
        </thead>
        <tbody>
          {items.map((agent) => {
            const online = isAgentOnline(agent.onlineSince, at);
            const offlineSeconds = Math.round(
              onlineSecondsAgo(agent.onlineSince, at),
            );
            const addresses = summarizeAddresses(agent.ipAddresses ?? []);
            const host = agent.hostname.trim() || agent.agentId;
            const collect = summarizeCollectTargets(
              agent.selfObservation?.collectTargets,
            );
            const flow = summarizeFlowDelivery(agent.selfObservation);
            const uplinkIncrease =
              agent.selfObservation?.uplinkMetricsFailedIncrease ?? 0;
            return (
              <tr key={agent.agentId}>
                <td className={styles.colHost}>
                  <Link
                    className={styles.hostLink}
                    to={`/agents/${encodeURIComponent(agent.agentId)}/metrics`}
                    title={agent.agentId}
                  >
                    {host}
                  </Link>
                  <span className={styles.hostMeta}>
                    {addresses.primary ? (
                      <>
                        <span className={styles.ip}>{addresses.primary}</span>
                        {addresses.others > 0 ? (
                          <span className={styles.ipMore}>
                            +{addresses.others}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className={styles.ip}>{agent.agentId}</span>
                    )}
                  </span>
                </td>
                <td>
                  <span className={online ? styles.online : styles.offline}>
                    <span
                      className={online ? styles.dotOnline : styles.dotOffline}
                      aria-hidden="true"
                    />
                    {online
                      ? t("在线", "Online")
                      : t("离线 {duration}", "Offline {duration}", {
                          duration: formatUptime(offlineSeconds),
                        })}
                  </span>
                </td>
                <td className={styles.colVersion}>{agent.version || EMPTY}</td>
                <td className={`${styles.num} ${styles.colMemory}`}>
                  {formatMemory(agent.memoryBytes)}
                </td>
                <td className={`${styles.num} ${styles.colCpu}`}>
                  {formatCpu(agent.cpuPercent)}
                </td>
                <td className={`${styles.num} ${styles.colLatency}`}>
                  {formatLatency(agent.adminLatencyMs)}
                </td>
                <td className={styles.colCollect}>
                  <span className={styles.collect}>
                    {collect.known ? (
                      <span
                        className={styles.collectOk}
                        title={t("采集成功目标数", "Targets collected")}
                      >
                        {collect.succeeded}
                      </span>
                    ) : (
                      <span className={styles.muted}>{EMPTY}</span>
                    )}
                    {collect.failed > 0 ? (
                      <span className={styles.collectFailed}>
                        {t("失败 {n}", "failed {n}", { n: collect.failed })}
                      </span>
                    ) : null}
                    {collect.dropped > 0 ? (
                      <span className={styles.collectDropped}>
                        {t("丢弃 {n}", "dropped {n}", { n: collect.dropped })}
                      </span>
                    ) : null}
                    {/* 上送失败与采集记账是两条独立的序列：采集记账为空（agentd 一项目标都没采）
                        不代表指标帧没在丢，所以这一项不跟着 known 走。 */}
                    {uplinkIncrease > 0 ? (
                      <span className={styles.uplinkFailed}>
                        {t("上送失败 +{n}", "uplink +{n}", {
                          n: uplinkIncrease,
                        })}
                      </span>
                    ) : null}
                    {/* 流量记录是另一条链路：指标帧发得出去不等于 FLOW 帧也发得出去
                        （不同标记、不同消费者、不同限流）。丢的是追不回来的那部分。 */}
                    {flow.dropped > 0 ? (
                      <span
                        className={styles.collectDropped}
                        title={t(
                          "近 1 小时最终丢弃的 FLOW 记录",
                          "FLOW records dropped in the last hour",
                        )}
                      >
                        {t("流量丢弃 {n}", "flow dropped {n}", {
                          n: flow.dropped,
                        })}
                      </span>
                    ) : null}
                    {/* 有积压不等于丢了：数据还在队列里等着重发。 */}
                    {flow.pendingRecords !== undefined &&
                    flow.pendingRecords > 0 ? (
                      <span
                        className={styles.uplinkFailed}
                        title={t(
                          "待发队列里还积着的 FLOW 记录",
                          "FLOW records waiting in the retry queue",
                        )}
                      >
                        {t("流量待发 {n}", "flow pending {n}", {
                          n: flow.pendingRecords,
                        })}
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className={styles.colSeen}>
                  {formatDateTimeShort(agent.onlineSince)}
                </td>
                <td className={styles.colAction}>
                  <span className={styles.rowActions}>
                    <Link
                      className={styles.actionLink}
                      to={`/agents/${encodeURIComponent(agent.agentId)}/work`}
                    >
                      {t("采集 →", "Collection →")}
                    </Link>
                    <Link
                      className={styles.actionLink}
                      to={`/agents/${encodeURIComponent(agent.agentId)}/metrics`}
                    >
                      {t("指标 →", "Metrics →")}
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
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
