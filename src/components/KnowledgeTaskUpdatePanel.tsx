import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { KnowledgeLocksReconcileView } from "../api";
import {
  useAgentWorks,
  useContentCatalog,
  useKnowledgeLocks,
  useReconcileKnowledgeLocks,
  useRegisteredAgents,
} from "../hooks";
import { t } from "../i18n";
import { buildAgentLinkWork } from "./agentLinkWork";
import {
  collectionFamilyName,
  indexCollectionFamilies,
} from "./collectionFamilyText";
import {
  knowledgeActionErrorMessage,
  knowledgeLoadErrorMessage,
  staleLocks,
  staleWorkTotal,
} from "./knowledgeContent";
import {
  agentDeviationSummary,
  groupTaskUpdateByAgent,
  taskUpdateActionLabel,
  taskUpdateItemDetail,
} from "./knowledgeTaskUpdate";
import styles from "./KnowledgeTaskUpdatePanel.module.css";

function actionBadgeClass(action: string): string {
  if (action === "failed") return styles.badgeCrit;
  if (action === "expanded" || action === "retired") return styles.badgeWarn;
  if (action === "narrowed") return styles.badgeOk;
  return styles.badgeMuted;
}

/**
 * 工作授权页「任务知识更新」tab。
 *
 * 解决的是「每台机器进工作状态页点一次『更新任务』」的成本：这里直接对**全机队**调用
 * `POST /api/v1/admin/knowledge/locks:reconcile`（不带 `agent_id`），一次完成所有
 * 锁在旧版采集目录的常驻工作对齐；同时给出一行全机队统计（Agent 数 / 常驻工作 / 采集任务 /
 * 偏离项总数），不展开逐台列表。
 *
 * 行为：点「更新全部任务」直接以 `dry_run: false` 写库，只自动落地等价 / 收缩 / 已下线退场；
 * 范围扩张默认保留旧锁等人工确认，失败项保留原锁并给出原因。
 */
export function KnowledgeTaskUpdatePanel() {
  const locks = useKnowledgeLocks();
  const catalog = useContentCatalog();
  const agentsQuery = useRegisteredAgents();
  const reconcile = useReconcileKnowledgeLocks();
  const [result, setResult] = useState<KnowledgeLocksReconcileView | null>(
    null,
  );
  const [resultAllowExpand, setResultAllowExpand] = useState(false);

  const agents = useMemo(
    () =>
      (agentsQuery.data ?? [])
        .slice()
        .sort((a, b) => a.agentId.localeCompare(b.agentId)),
    [agentsQuery.data],
  );
  const agentIds = useMemo(
    () => agents.map((agent) => agent.agentId),
    [agents],
  );
  const workQueries = useAgentWorks(agentIds);

  const familyIndex = useMemo(
    () => indexCollectionFamilies(catalog.data?.families),
    [catalog.data],
  );
  const agentsById = useMemo(
    () => new Map(agents.map((agent) => [agent.agentId, agent] as const)),
    [agents],
  );

  const locksData = locks.data ?? null;
  const staleEntries = locksData ? staleLocks(locksData) : [];
  const staleTotal = locksData ? staleWorkTotal(locksData) : 0;
  const activeCatalogVersion =
    locksData?.activeCatalogVersion ?? catalog.data?.catalogVersion ?? null;

  const agentSummaries = useMemo(
    () =>
      agents.map((agent, index) => {
        const query = workQueries[index];
        const view = query?.data
          ? buildAgentLinkWork(query.data, activeCatalogVersion)
          : null;
        return {
          agent,
          loading: Boolean(query?.isLoading),
          error: query?.isError ? query.error : null,
          localError: query?.data?.local?.error ?? null,
          view,
          summary: view ? agentDeviationSummary(view) : null,
        };
      }),
    [agents, workQueries, activeCatalogVersion],
  );

  const applying =
    reconcile.isPending && reconcile.variables?.dryRun === false;

  const groups = useMemo(
    () => groupTaskUpdateByAgent(result?.items ?? []),
    [result],
  );

  function runUpdate(allowExpand: boolean) {
    reconcile.mutate(
      { dryRun: false, allowExpand },
      {
        onSuccess: (view) => {
          setResult(view);
          setResultAllowExpand(allowExpand);
        },
      },
    );
  }

  function agentLabel(agentId: string): string {
    const agent = agentsById.get(agentId);
    if (!agent || !agent.hostname) return agentId;
    return `${agent.hostname} (${agentId})`;
  }

  return (
    <section className={styles.container}>
      <div className={styles.card}>
        <div className={styles.body}>
          {locks.isLoading ? (
            <p className={styles.muted}>
              {t(
                "正在读取锁在旧版目录的工作…",
                "Loading work locked to older catalogs…",
              )}
            </p>
          ) : null}
          {locks.isError ? (
            <p className={styles.error} role="alert">
              {knowledgeLoadErrorMessage(locks.error)}
            </p>
          ) : null}

          {locksData ? (
            activeCatalogVersion !== null ? (
              staleTotal > 0 ? (
                <p className={styles.summaryMain}>
                  {t(
                    "共 {n} 件常驻工作锁在旧版目录上（当前生效目录版本：{version}）",
                    "{n} standing work items are locked to an older catalog (active catalog version: {version})",
                    { n: staleTotal, version: activeCatalogVersion },
                  )}
                </p>
              ) : (
                <p className={styles.summaryOk}>
                  {t(
                    "全部工作已是最新（当前目录版本：{version}）",
                    "All work is up to date (active catalog version: {version})",
                    { version: activeCatalogVersion },
                  )}
                </p>
              )
            ) : (
              <p className={styles.summaryMain}>
                {t(
                  "共 {n} 件常驻工作锁在旧版目录上",
                  "{n} standing work items are locked to an older catalog",
                  { n: staleTotal },
                )}
              </p>
            )
          ) : null}

          {staleEntries.length > 0 ? (
            <ul className={styles.lockList}>
              {staleEntries.map((entry) => (
                <li key={entry.catalogVersion} className={styles.lockRow}>
                  <span className={styles.lockVersion}>
                    {t("目录 {version}", "Catalog {version}", {
                      version: entry.catalogVersion,
                    })}
                  </span>
                  <span className={styles.lockWorks}>
                    {t("{n} 件", "{n} items", { n: entry.works })}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => runUpdate(false)}
              disabled={reconcile.isPending || staleTotal === 0}
            >
              {applying
                ? t("正在更新…", "Updating…")
                : staleTotal > 0
                  ? t("更新全部任务（{n}）", "Update all tasks ({n})", {
                      n: staleTotal,
                    })
                  : t("更新全部任务", "Update all tasks")}
            </button>
            {result &&
            !result.dryRun &&
            (resultAllowExpand || result.expanded === 0) ? (
              <span className={styles.okText}>
                {t(
                  "已完成本次任务知识更新。",
                  "This task knowledge update has been applied.",
                )}
              </span>
            ) : null}
          </div>

          {result ? (
            <div className={styles.result} role="status">
              <div className={styles.resultSummary}>
                {resultAllowExpand
                  ? t(
                      "已更新：共 {total} 件，已应用 {applied} 件（含范围扩张 {expanded} / 已下线退场 {retired}）；失败 {failed}",
                      "Updated: {total} tasks, {applied} applied (incl. {expanded} expanded / {retired} retired); {failed} failed",
                      {
                        total: result.total,
                        applied: result.applied,
                        expanded: result.expanded,
                        retired: result.retired,
                        failed: result.failed,
                      },
                    )
                  : t(
                      "已更新：共 {total} 件，已应用 {applied} 件（含已下线退场 {retired}）；仍需确认 {expanded} / 失败 {failed}",
                      "Updated: {total} tasks, {applied} applied (incl. {retired} retired); {expanded} need confirmation / {failed} failed",
                      {
                        total: result.total,
                        applied: result.applied,
                        retired: result.retired,
                        expanded: result.expanded,
                        failed: result.failed,
                      },
                    )}
              </div>

              {!resultAllowExpand && result.expanded > 0 ? (
                <div className={styles.expandConfirm} role="alert">
                  <span className={styles.expandConfirmText}>
                    {t(
                      "仍有 {n} 件任务属于采集范围扩张（新增/变更单元），按策略默认保留旧锁，所以上面的旧目录偏离不会消失。确认后会将这些任务一并更新到当前目录。",
                      "{n} tasks still expand the collection scope (added/changed units) and keep their old catalog lock by policy, so the older-catalog deviations above remain. Confirm to update them to the active catalog as well.",
                      { n: result.expanded },
                    )}
                  </span>
                  <button
                    type="button"
                    className={styles.warnButton}
                    onClick={() => runUpdate(true)}
                    disabled={reconcile.isPending}
                  >
                    {applying
                      ? t("正在更新…", "Updating…")
                      : t(
                          "确认范围扩张并更新（{n}）",
                          "Confirm scope expansions and update ({n})",
                          { n: result.expanded },
                        )}
                  </button>
                </div>
              ) : null}

              {result.applied === 0 && result.failed > 0 ? (
                <p className={styles.muted}>
                  {t(
                    "失败项需先补齐事实或修正配置后再重试。",
                    "Failed items need missing facts or a configuration fix before retrying.",
                  )}
                </p>
              ) : null}

              {groups.length > 0 ? (
                <div className={styles.groups}>
                  {groups.map((group) => (
                    <div key={group.agentId} className={styles.group}>
                      <div className={styles.groupHead}>
                        <span className={styles.agentName}>
                          {agentLabel(group.agentId)}
                        </span>
                        <span className={styles.muted}>
                          {t("{n} 件", "{n} items", {
                            n: group.items.length,
                          })}
                        </span>
                      </div>
                      <ul className={styles.itemList}>
                        {group.items.map((item) => {
                          const detail = taskUpdateItemDetail(item);
                          return (
                            <li key={item.workId} className={styles.itemRow}>
                              <span className={styles.familyName}>
                                {collectionFamilyName(item.family, familyIndex)}
                              </span>
                              <span className={styles.familyId}>
                                {item.family}
                              </span>
                              <span
                                className={`${styles.badge} ${actionBadgeClass(
                                  item.action,
                                )}`}
                              >
                                {taskUpdateActionLabel(item.action)}
                              </span>
                              <span className={styles.versions}>
                                v{item.fromCatalogVersion} → v
                                {item.toCatalogVersion}
                              </span>
                              {detail ? (
                                <span className={styles.detail}>{detail}</span>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : (
                <p className={styles.muted}>
                  {t(
                    "没有需要更新的常驻工作。",
                    "No standing work needs updating.",
                  )}
                </p>
              )}
            </div>
          ) : null}

          {reconcile.isError ? (
            <p className={styles.error} role="alert">
              {knowledgeActionErrorMessage(reconcile.error, "更新任务")}
            </p>
          ) : null}

          <div className={styles.agentSection}>
            <h3 className={styles.sectionTitle}>
              {t("各 Agent 汇总", "Agent summaries")}
            </h3>
            {agentsQuery.isLoading && agents.length === 0 ? (
              <p className={styles.muted}>
                {t("正在读取 Agent 列表…", "Loading agents…")}
              </p>
            ) : agentsQuery.isError ? (
              <p className={styles.error} role="alert">
                {knowledgeLoadErrorMessage(agentsQuery.error)}
              </p>
            ) : agents.length === 0 ? (
              <p className={styles.muted}>
                {t("还没有已登记的 Agent。", "No registered agents yet.")}
              </p>
            ) : (
              <ul className={styles.agentList}>
                {agentSummaries.map(
                  ({ agent, loading, error, localError, view, summary }) => {
                  const label = agent.hostname
                    ? `${agent.hostname} (${agent.agentId})`
                    : agent.agentId;
                  const reasons: string[] = [];
                  if (summary) {
                    if (summary.staleCount > 0)
                      reasons.push(
                        t("旧目录 {n}", "older catalog {n}", {
                          n: summary.staleCount,
                        }),
                      );
                    if (summary.localMissingCount > 0)
                      reasons.push(
                        t("本机未上报 {n}", "not reported locally {n}", {
                          n: summary.localMissingCount,
                        }),
                      );
                    if (summary.planMismatchCount > 0)
                      reasons.push(
                        t("本机计划旧 {n}", "local plan behind {n}", {
                          n: summary.planMismatchCount,
                        }),
                      );
                    if (summary.ackLagCount > 0)
                      reasons.push(
                        t("本机未确认 {n}", "local ack behind {n}", {
                          n: summary.ackLagCount,
                        }),
                      );
                    if (summary.localOnlyCount > 0)
                      reasons.push(
                        t("本机残留 {n}", "local only {n}", {
                          n: summary.localOnlyCount,
                        }),
                      );
                  }
                  return (
                    <li key={agent.agentId} className={styles.agentRow}>
                      <Link
                        className={styles.agentName}
                        to={`/agents/${encodeURIComponent(agent.agentId)}/link`}
                        title={t(
                          "打开该 Agent 的工作状态页查看与处理偏离",
                          "Open this agent's work status page to view and handle deviations",
                        )}
                      >
                        {label}
                      </Link>
                      {error ? (
                        <span className={styles.agentError}>
                          {knowledgeLoadErrorMessage(error)}
                        </span>
                      ) : !view ? (
                        <span className={styles.muted}>
                          {loading
                            ? t("读取中…", "Loading…")
                            : t(
                                "还没上报工作视图",
                                "No work view reported",
                              )}
                        </span>
                      ) : (
                        <span className={styles.agentStats}>
                          <span>
                            {t("常驻工作 {n}", "{n} standing", {
                              n: view.standing.length,
                            })}
                          </span>
                          <span>
                            {t("采集任务 {n}", "{n} tasks", {
                              n: view.tasks.length,
                            })}
                          </span>
                          {summary && summary.deviationCount > 0 ? (
                            <>
                              <span
                                className={`${styles.badge} ${styles.badgeWarn}`}
                                title={t(
                                  "旧目录项可用上方「更新全部任务」批量处理；其余偏离需到该 Agent 工作状态页查看。",
                                  "Older-catalog items can be handled in bulk with “Update all tasks” above; other deviations must be viewed on the agent's work status page.",
                                )}
                              >
                                {t("偏离 {n}", "{n} deviated", {
                                  n: summary.deviationCount,
                                })}
                                {reasons.length > 0
                                  ? `（${reasons.join(" · ")}）`
                                  : ""}
                              </span>
                              <Link
                                className={styles.handleLink}
                                to={`/agents/${encodeURIComponent(agent.agentId)}/link`}
                              >
                                {t("去处理 →", "Handle →")}
                              </Link>
                            </>
                          ) : (
                            <span
                              className={`${styles.badge} ${styles.badgeOk}`}
                            >
                              {t("无偏离", "No deviations")}
                            </span>
                          )}
                        </span>
                      )}
                      {localError ? (
                        <span className={styles.agentError}>
                          {t(
                            "本机工作视图解析失败：{reason}",
                            "Failed to parse the local work view: {reason}",
                            { reason: localError },
                          )}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
