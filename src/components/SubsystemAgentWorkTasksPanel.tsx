import { useEffect, useMemo, useState } from "react";
import type { KnowledgeLocksReconcileView } from "../api";
import type { AgentWorkView } from "../types";
import {
  useContentCatalog,
  useReconcileKnowledgeLocks,
  useWorkAction,
} from "../hooks";
import { t, dateLocale } from "../i18n";
import {
  ONE_SHOT_STATUS_LABEL,
  STANDING_STATUS_LABEL,
  ONE_SHOT_TERMINAL_STATUSES,
} from "./agentWorkStatus";
import {
  collectionFamilyName,
  indexCollectionFamilies,
} from "./collectionFamilyText";
import { knowledgeActionErrorMessage } from "./knowledgeContent";
import { buildAgentLinkWork } from "./agentLinkWork";
import styles from "./SubsystemAgentWorkTasksPanel.module.css";

interface SubsystemAgentWorkTasksPanelProps {
  agentId: string;
  work: AgentWorkView | null;
  loading?: boolean;
  loadError?: string | null;
}

function formatTimestamp(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString(dateLocale(), { hour12: false });
}

function startupPositionLabel(position: string): string {
  switch (position) {
    case "tail":
      return t("从尾部（只看新增）", "Tail (new lines only)");
    case "head":
      return t("从头开始", "From the head");
    default:
      return position;
  }
}

function executionLabel(execution: string): string {
  switch (execution) {
    case "unexecuted":
      return t("未开始", "Not started");
    case "executing":
      return t("执行中", "Executing");
    case "executed":
      return t("已执行", "Executed");
    default:
      return execution;
  }
}

function standingTone(status: string): string {
  switch (status) {
    case "active":
      return styles.badgeOk;
    case "paused":
      return styles.badgeWarn;
    case "revoked":
      return styles.badgeCrit;
    default:
      return styles.badgeUnknown;
  }
}

function oneShotTone(status: string): string {
  if (status === "failed" || status === "timed_out" || status === "expired") {
    return styles.badgeCrit;
  }
  if (status === "paused") return styles.badgeWarn;
  if (status === "running" || status === "accepted" || status === "succeeded") {
    return styles.badgeOk;
  }
  return styles.badgeUnknown;
}

function oneShotActionLabel(action: string): string {
  return action || "—";
}

function reconcileItemActionLabel(action: string): string {
  switch (action) {
    case "same":
      return t("等价", "Same");
    case "narrowed":
      return t("收缩", "Narrowed");
    case "expanded":
      return t("需确认（范围扩张）", "Needs confirmation (expanded)");
    case "failed":
      return t("失败", "Failed");
    case "retired":
      return t("已下线退场", "Retired");
    default:
      return action;
  }
}

function reconcileItemDetail(
  item: KnowledgeLocksReconcileView["items"][number],
): string | null {
  const parts: string[] = [];
  if (item.addedUnits.length > 0) {
    parts.push(
      t("新增 {list}", "added {list}", { list: item.addedUnits.join(", ") }),
    );
  }
  if (item.removedUnits.length > 0) {
    parts.push(
      t("移除 {list}", "removed {list}", {
        list: item.removedUnits.join(", "),
      }),
    );
  }
  if (item.changedUnits.length > 0) {
    parts.push(
      t("变更 {list}", "changed {list}", {
        list: item.changedUnits.join(", "),
      }),
    );
  }
  if (item.reason) parts.push(item.reason);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * 单机「工作状态」页的「工作与任务」面板。
 *
 * 把网关下发的常驻工作、agentd 本机上报的采集任务与一次性任务都放在这里，
 * 并提供按这台 Agent 的「对齐到当前目录」按钮（只重算锁在旧版采集目录的工作）。
 *
 * 对齐走 `POST /api/v1/admin/knowledge/locks:reconcile` 的 `agent_id` 过滤：
 * 等价 / 收缩自动应用，范围扩张默认保留旧锁并列出待确认，不静默扩大采集范围。
 */
export function SubsystemAgentWorkTasksPanel({
  agentId,
  work,
  loading = false,
  loadError = null,
}: SubsystemAgentWorkTasksPanelProps) {
  const catalog = useContentCatalog();
  const reconcile = useReconcileKnowledgeLocks();
  const workAction = useWorkAction(agentId);
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [confirmBulkRevoke, setConfirmBulkRevoke] = useState(false);
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkError, setBulkError] = useState<unknown>(null);
  const activeCatalogVersion = catalog.data?.catalogVersion ?? null;
  const view = useMemo(
    () => (work ? buildAgentLinkWork(work, activeCatalogVersion) : null),
    [work, activeCatalogVersion],
  );
  const familyIndex = useMemo(
    () => indexCollectionFamilies(catalog.data?.families),
    [catalog.data],
  );

  const staleCount = view?.staleCount ?? 0;
  const staleWorks = view?.standing.filter((row) => row.staleCatalog) ?? [];
  const defaultExpanded = Boolean(loadError) || staleCount > 0;
  const [expanded, setExpanded] = useState(defaultExpanded);
  useEffect(() => {
    if (defaultExpanded) setExpanded(true);
  }, [defaultExpanded]);

  const result = reconcile.data ?? null;
  const resultItems = result
    ? result.items.filter((item) => item.action !== "same")
    : [];
  const aligned =
    view !== null && view.activeCatalogVersion !== null && staleCount === 0;

  const pill = loadError
    ? t("读取失败", "Load failed")
    : loading
      ? t("读取中", "Loading")
      : !view
        ? t("未上报", "Not reported")
        : staleCount > 0
          ? t("待更新 {n}", "{n} to update", { n: staleCount })
          : view.standing.length === 0 && view.oneShot.length === 0
            ? t("空闲", "Idle")
            : t("已更新", "Up to date");

  const summary = loadError
    ? t("读取失败，展开查看原因", "Load failed; expand for the reason")
    : loading
      ? t("正在读取…", "Loading…")
      : !view
        ? t("还没取到工作与任务", "No work or tasks yet")
        : [
            t("常驻工作 {n}", "{n} standing", { n: view.standing.length }),
            t("采集任务 {n}", "{n} tasks", { n: view.tasks.length }),
            view.oneShot.length > 0
              ? t("一次性任务 {n}", "{n} one-shot", {
                  n: view.oneShot.length,
                })
              : null,
            staleCount > 0
              ? t("旧目录 {n}", "{n} on older catalog", {
                  n: staleCount,
                })
              : null,
          ]
            .filter(Boolean)
            .join(" · ");

  return (
    <section
      className={`${styles.container} ${
        loadError
          ? styles.crit
          : staleCount > 0
            ? styles.warn
            : view
              ? styles.ok
              : ""
      }`}
      aria-label={t("agentd 的工作与任务", "agentd work and tasks")}
    >
      <button
        type="button"
        className={styles.header}
        aria-expanded={expanded}
        aria-controls="agent-work-tasks-details"
        title={summary}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className={styles.title} role="heading" aria-level={2}>
          {t("工作与任务", "Work & tasks")}
        </span>
        <span className={styles.pill}>{pill}</span>
        <span className={styles.summary}>{summary}</span>
        <span className={styles.chevron} aria-hidden="true">
          {expanded ? "▾" : "▸"}
        </span>
      </button>

      {expanded ? (
        <div className={styles.details} id="agent-work-tasks-details">
          {loadError ? (
            <p className={styles.error}>{loadError}</p>
          ) : loading ? (
            <p className={styles.muted}>{t("正在读取…", "Loading…")}</p>
          ) : !view ? (
            <p className={styles.muted}>
              {t(
                "还没取到这台 Agent 的工作与任务。",
                "No work or tasks have been loaded for this agent yet.",
              )}
            </p>
          ) : (
            <>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={
                    reconcile.isPending ||
                    !agentId ||
                    (view.activeCatalogVersion !== null && staleCount === 0)
                  }
                  title={
                    view.activeCatalogVersion !== null && staleCount === 0
                      ? t(
                          "当前没有需要更新的常驻工作",
                          "No standing work needs updating",
                        )
                      : undefined
                  }
                  onClick={() => reconcile.mutate({ dryRun: false, agentId })}
                >
                  {reconcile.isPending
                    ? t("更新中…", "Updating…")
                    : staleCount > 0
                      ? t("更新任务（{n}）", "Update tasks ({n})", {
                          n: staleCount,
                        })
                      : t("更新任务", "Update tasks")}
                </button>
                {confirmBulkRevoke ? (
                  <>
                    <button
                      type="button"
                      className={styles.dangerButton}
                      disabled={
                        bulkPending || workAction.isPending || staleCount === 0
                      }
                      onClick={() => {
                        void (async () => {
                          setBulkError(null);
                          setBulkPending(true);
                          try {
                            for (const row of staleWorks) {
                              await workAction.mutateAsync({
                                kind: "revoke",
                                workId: row.workId,
                                reasonCode: "catalog-cleanup",
                              });
                            }
                            setConfirmBulkRevoke(false);
                          } catch (error) {
                            setBulkError(error);
                          } finally {
                            setBulkPending(false);
                          }
                        })();
                      }}
                    >
                      {bulkPending
                        ? t("撤销中…", "Revoking…")
                        : t("确认撤销（{n}）", "Confirm revoke ({n})", {
                            n: staleCount,
                          })}
                    </button>
                    <button
                      type="button"
                      className={styles.ghostButton}
                      disabled={bulkPending}
                      onClick={() => setConfirmBulkRevoke(false)}
                    >
                      {t("取消", "Cancel")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className={styles.dangerButton}
                    disabled={
                      bulkPending || workAction.isPending || staleCount === 0
                    }
                    title={
                      staleCount === 0
                        ? t(
                            "当前没有历史任务需要撤销",
                            "No historical tasks to revoke",
                          )
                        : t(
                            "撤销锁在旧目录的 {n} 件历史任务（Agent 下次拉快照会停止它们）",
                            "Revoke {n} historical tasks locked to an older catalog (the agent stops them on its next snapshot pull)",
                            { n: staleCount },
                          )
                    }
                    onClick={() => setConfirmBulkRevoke(true)}
                  >
                    {t("撤销历史任务（{n}）", "Revoke historical tasks ({n})", {
                      n: staleCount,
                    })}
                  </button>
                )}
                {aligned ? (
                  <span className={styles.muted}>
                    {t(
                      "全部常驻工作已是最新。",
                      "All standing work is up to date.",
                    )}
                  </span>
                ) : null}
              </div>

              {result ? (
                <div className={styles.result} role="status">
                  <div className={styles.resultSummary}>
                    {t(
                      "已更新：共 {total} 件，已应用 {applied} 件（含已下线退场 {retired}）；等价 {same} / 收缩 {narrowed} / 需确认 {expanded} / 失败 {failed}",
                      "Updated: {total} total, {applied} applied (incl. {retired} retired); same {same} / narrowed {narrowed} / needs confirmation {expanded} / failed {failed}",
                      {
                        total: result.total,
                        applied: result.applied,
                        retired: result.retired,
                        same: result.same,
                        narrowed: result.narrowed,
                        expanded: result.expanded,
                        failed: result.failed,
                      },
                    )}
                  </div>
                  {resultItems.length > 0 ? (
                    <ul className={styles.list}>
                      {resultItems.map((item) => {
                        const detail = reconcileItemDetail(item);
                        return (
                          <li key={item.workId} className={styles.itemRow}>
                            <span className={styles.familyName}>
                              {collectionFamilyName(item.family, familyIndex)}
                            </span>
                            <span className={styles.mono}>{item.family}</span>
                            <span
                              className={`${styles.badge} ${
                                item.action === "failed"
                                  ? styles.badgeCrit
                                  : item.action === "expanded" ||
                                      item.action === "retired"
                                    ? styles.badgeWarn
                                    : styles.badgeOk
                              }`}
                            >
                              {reconcileItemActionLabel(item.action)}
                            </span>
                            {detail ? (
                              <span className={styles.muted}>{detail}</span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {reconcile.isError ? (
                <p className={styles.error} role="alert">
                  {knowledgeActionErrorMessage(reconcile.error, "更新任务")}
                </p>
              ) : null}
              {workAction.isError ? (
                <p className={styles.error} role="alert">
                  {knowledgeActionErrorMessage(workAction.error, "撤回")}
                </p>
              ) : null}
              {bulkError ? (
                <p className={styles.error} role="alert">
                  {knowledgeActionErrorMessage(bulkError, "撤回")}
                </p>
              ) : null}

              <h3 className={styles.sectionTitle}>
                {t("常驻工作（{n}）", "Standing work ({n})", {
                  n: view.standing.length,
                })}
              </h3>
              {view.standing.length === 0 ? (
                <p className={styles.muted}>
                  {t(
                    "暂无网关下发的常驻工作。",
                    "No standing work granted by the gateway.",
                  )}
                </p>
              ) : (
                <ul className={styles.list}>
                  {view.standing.map((row) => (
                    <li key={row.workId} className={styles.listItem}>
                      <div className={styles.listItemTop}>
                        <div className={styles.itemBody}>
                          <div className={styles.itemRow}>
                            <span className={styles.familyName}>
                              {collectionFamilyName(row.family, familyIndex)}
                            </span>
                            <span className={styles.mono}>{row.family}</span>
                            <span
                              className={`${styles.badge} ${standingTone(row.status)}`}
                            >
                              {STANDING_STATUS_LABEL[
                                row.status as keyof typeof STANDING_STATUS_LABEL
                              ] ?? row.status}
                            </span>
                            {row.staleCatalog ? (
                              <span
                                className={`${styles.badge} ${styles.badgeWarn}`}
                                title={t(
                                  "这份工作锁在旧目录版本，不会自动改用新目录",
                                  "This work is locked to an older catalog version and will not switch automatically",
                                )}
                              >
                                {t("锁在旧目录 v{v}", "Locked to v{v}", {
                                  v: row.catalogVersion,
                                })}
                              </span>
                            ) : null}
                            {row.local === null ? (
                              <span
                                className={`${styles.badge} ${styles.badgeUnknown}`}
                              >
                                {t("本机未上报", "Not reported locally")}
                              </span>
                            ) : null}
                          </div>
                          <div className={styles.itemMeta}>
                            <span className={styles.mono}>
                              v{row.planVersion}
                            </span>
                            <span className={styles.mono}>
                              {t("目录 v{v}", "Catalog v{v}", {
                                v: row.catalogVersion,
                              })}
                            </span>
                            <span className={styles.muted}>
                              {t("{n} 个采集任务", "{n} collection tasks", {
                                n: row.tasks.length,
                              })}
                            </span>
                            {row.local &&
                            row.local.planVersion !== row.planVersion ? (
                              <span className={styles.warnText}>
                                {t(
                                  "本机手上还是 v{v}",
                                  "Local still holds v{v}",
                                  {
                                    v: row.local.planVersion,
                                  },
                                )}
                              </span>
                            ) : null}
                            {row.local &&
                            row.local.acknowledgedVersion !==
                              row.local.planVersion ? (
                              <span className={styles.warnText}>
                                {t(
                                  "本机只确认到 v{v}",
                                  "Local acknowledged only to v{v}",
                                  { v: row.local.acknowledgedVersion },
                                )}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className={styles.itemActions}>
                          {revokeTarget === row.workId ? (
                            <>
                              <button
                                type="button"
                                className={styles.dangerButton}
                                disabled={workAction.isPending || bulkPending}
                                onClick={() =>
                                  workAction.mutate(
                                    {
                                      kind: "revoke",
                                      workId: row.workId,
                                      reasonCode: "catalog-cleanup",
                                    },
                                    {
                                      onSuccess: () => setRevokeTarget(null),
                                    },
                                  )
                                }
                              >
                                {workAction.isPending
                                  ? t("撤回中…", "Revoking…")
                                  : t("确认撤回", "Confirm revoke")}
                              </button>
                              <button
                                type="button"
                                className={styles.ghostButton}
                                disabled={workAction.isPending || bulkPending}
                                onClick={() => setRevokeTarget(null)}
                              >
                                {t("取消", "Cancel")}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className={styles.ghostButton}
                              disabled={bulkPending}
                              title={t(
                                "撤回后 agentd 下次拉快照（≤30 秒）会停止并移除这份工作",
                                "After revocation agentd stops and removes this work on its next snapshot pull (≤30 s)",
                              )}
                              onClick={() => setRevokeTarget(row.workId)}
                            >
                              {t("撤回", "Revoke")}
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {view.localOnlyStanding.length > 0 ? (
                <>
                  <h3 className={styles.sectionTitle}>
                    {t("本机残留工作（{n}）", "Local-only work ({n})", {
                      n: view.localOnlyStanding.length,
                    })}
                  </h3>
                  <ul className={styles.list}>
                    {view.localOnlyStanding.map((entry) => (
                      <li key={entry.workId} className={styles.listItem}>
                        <div className={styles.itemRow}>
                          <span className={styles.familyName}>
                            {collectionFamilyName(entry.family, familyIndex)}
                          </span>
                          <span className={styles.mono}>{entry.family}</span>
                          <span
                            className={`${styles.badge} ${standingTone(entry.status)}`}
                          >
                            {STANDING_STATUS_LABEL[
                              entry.status as keyof typeof STANDING_STATUS_LABEL
                            ] ?? entry.status}
                          </span>
                        </div>
                        <div className={styles.itemMeta}>
                          <span className={styles.mono}>{entry.workId}</span>
                          <span className={styles.muted}>
                            {t("{n} 个采集任务", "{n} collection tasks", {
                              n: entry.tasks.length,
                            })}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}

              <h3 className={styles.sectionTitle}>
                {t("采集任务（{n}）", "Collection tasks ({n})", {
                  n: view.tasks.length,
                })}
              </h3>
              {view.tasks.length === 0 ? (
                <p className={styles.muted}>
                  {!work?.local
                    ? t(
                        "agentd 还没上报本机视图，看不到实际采集任务。",
                        "agentd has not reported its local view yet, so actual collection tasks are unavailable.",
                      )
                    : t(
                        "agentd 没有上报采集任务。",
                        "agentd reported no collection tasks.",
                      )}
                </p>
              ) : (
                <ul className={styles.list}>
                  {view.tasks.map((task) => (
                    <li
                      key={`${task.workId ?? "manual"}:${task.inputId}:${task.path}`}
                      className={styles.itemRow}
                    >
                      <span className={styles.mono}>{task.path}</span>
                      <span className={styles.muted}>
                        {startupPositionLabel(task.startupPosition)}
                      </span>
                      {task.manual ? (
                        <span className={`${styles.badge} ${styles.badgeWarn}`}>
                          {t("本机手工输入", "Manual local input")}
                        </span>
                      ) : (
                        <>
                          <span className={styles.muted}>
                            {collectionFamilyName(
                              task.family ?? "",
                              familyIndex,
                            )}
                          </span>
                          <span className={styles.mono}>{task.workId}</span>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <h3 className={styles.sectionTitle}>
                {t("一次性任务（{n}）", "One-shot tasks ({n})", {
                  n: view.oneShot.length,
                })}
              </h3>
              {view.oneShot.length === 0 ? (
                <p className={styles.muted}>
                  {t("没有一次性任务。", "No one-shot tasks.")}
                </p>
              ) : (
                <ul className={styles.list}>
                  {view.oneShot.map((row) => (
                    <li key={row.workId} className={styles.listItem}>
                      <div className={styles.itemRow}>
                        <span className={styles.familyName}>
                          {oneShotActionLabel(row.action)}
                        </span>
                        <span className={styles.mono}>{row.workId}</span>
                        <span
                          className={`${styles.badge} ${oneShotTone(row.status)}`}
                        >
                          {ONE_SHOT_STATUS_LABEL[row.status] ?? row.status}
                        </span>
                        {row.localStatus && row.localStatus !== row.status ? (
                          <span
                            className={`${styles.badge} ${oneShotTone(row.localStatus)}`}
                          >
                            {t("本机：{status}", "Local: {status}", {
                              status:
                                ONE_SHOT_STATUS_LABEL[row.localStatus] ??
                                row.localStatus,
                            })}
                          </span>
                        ) : null}
                        {row.localExecution ? (
                          <span className={styles.muted}>
                            {executionLabel(row.localExecution)}
                          </span>
                        ) : null}
                        {ONE_SHOT_TERMINAL_STATUSES.includes(
                          row.status as (typeof ONE_SHOT_TERMINAL_STATUSES)[number],
                        ) ? null : (
                          <span className={styles.muted}>
                            {t("截止 {at}", "Deadline {at}", {
                              at: formatTimestamp(row.deadlineAt),
                            })}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
