import type { KnowledgeLockReconcileItem } from "../api";
import { t } from "../i18n";
import type {
  AgentLinkStandingRow,
  AgentLinkWorkTasks,
} from "./agentLinkWork";

/**
 * 「任务知识更新」tab 的纯逻辑（不碰 React）。
 *
 * 把机队锁在旧版采集目录的常驻工作按当前生效目录对齐；这里的整理口径与
 * `SubsystemAgentWorkTasksPanel` / `SubsystemKnowledgePage` 的旧目录锁一致：
 *   · `same` / `narrowed` / `retired` 是自动落地项（等价只重贴版本、收缩自动应用、
 *     已下线的面自动退场）；
 *   · `expanded` 默认保留旧锁（范围扩张不许静默扩大）；
 *   · `failed` 保留原锁并列原因。
 * 结果按 agent 分组，页面上可以直接看到「哪几台机器、各有多少件」。
 */

export function taskUpdateActionLabel(action: string): string {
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

export function taskUpdateItemDetail(
  item: KnowledgeLockReconcileItem,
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


export type StandingDeviationCode =
  | "stale_catalog"
  | "local_missing"
  | "plan_mismatch"
  | "ack_lag";

/**
 * 一条常驻工作相对当前事实的「偏离」项：
 *   · stale_catalog：网关侧工作仍锁在旧版采集目录；
 *   · local_missing：agentd 还没上报这份工作（或旧版 agentd 不上报本机视图）；
 *   · plan_mismatch：agentd 手上的计划版本落后网关；
 *   · ack_lag：agentd 收到计划但尚未确认到本机 planVersion。
 */
export function standingDeviations(
  row: AgentLinkStandingRow,
): StandingDeviationCode[] {
  const out: StandingDeviationCode[] = [];
  if (row.staleCatalog) out.push("stale_catalog");
  if (row.local === null) {
    out.push("local_missing");
    return out;
  }
  if (row.local.planVersion !== row.planVersion) out.push("plan_mismatch");
  if (row.local.acknowledgedVersion !== row.local.planVersion) {
    out.push("ack_lag");
  }
  return out;
}

export function standingDeviationLabel(code: StandingDeviationCode): string {
  switch (code) {
    case "stale_catalog":
      return t("旧目录", "Older catalog");
    case "local_missing":
      return t("本机未上报", "Not reported locally");
    case "plan_mismatch":
      return t("本机计划旧", "Local plan behind");
    case "ack_lag":
      return t("本机未确认", "Local ack behind");
  }
}

export interface AgentDeviationSummary {
  staleCount: number;
  localMissingCount: number;
  planMismatchCount: number;
  ackLagCount: number;
  /** 有偏离的常驻工作数（含旧目录）+ 本机残留工作数。 */
  deviationCount: number;
  localOnlyCount: number;
}

/** 一台 Agent 的工作偏离汇总（用于按实例的汇总行）。 */
export function agentDeviationSummary(
  view: AgentLinkWorkTasks,
): AgentDeviationSummary {
  let staleCount = 0;
  let localMissingCount = 0;
  let planMismatchCount = 0;
  let ackLagCount = 0;
  let deviatedWorks = 0;
  for (const row of view.standing) {
    const codes = standingDeviations(row);
    if (codes.length > 0) deviatedWorks += 1;
    if (codes.includes("stale_catalog")) staleCount += 1;
    if (codes.includes("local_missing")) localMissingCount += 1;
    if (codes.includes("plan_mismatch")) planMismatchCount += 1;
    if (codes.includes("ack_lag")) ackLagCount += 1;
  }
  const localOnlyCount = view.localOnlyStanding.length;
  return {
    staleCount,
    localMissingCount,
    planMismatchCount,
    ackLagCount,
    deviationCount: deviatedWorks + localOnlyCount,
    localOnlyCount,
  };
}

export interface TaskUpdateAgentGroup {
  agentId: string;
  items: KnowledgeLockReconcileItem[];
  families: string[];
  /** 自动落地项数（等价 / 收缩 / 已下线退场）。 */
  applicable: number;
  expanded: number;
  retired: number;
  failed: number;
}

/** 把对齐结果按 Agent 分组（Agent 升序，组内按面 / workId 升序）。 */
export function groupTaskUpdateByAgent(
  items: readonly KnowledgeLockReconcileItem[],
): TaskUpdateAgentGroup[] {
  const byAgent = new Map<string, KnowledgeLockReconcileItem[]>();
  for (const item of items) {
    const list = byAgent.get(item.agentId);
    if (list) list.push(item);
    else byAgent.set(item.agentId, [item]);
  }
  return [...byAgent.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([agentId, groupItems]) => {
      const sorted = groupItems
        .slice()
        .sort(
          (a, b) =>
            a.family.localeCompare(b.family) ||
            a.workId.localeCompare(b.workId),
        );
      let applicable = 0;
      let expanded = 0;
      let retired = 0;
      let failed = 0;
      for (const item of sorted) {
        if (item.action === "same" || item.action === "narrowed") {
          applicable += 1;
        } else if (item.action === "retired") {
          applicable += 1;
          retired += 1;
        } else if (item.action === "expanded") {
          expanded += 1;
        } else {
          failed += 1;
        }
      }
      return {
        agentId,
        items: sorted,
        families: [...new Set(sorted.map((item) => item.family))],
        applicable,
        expanded,
        retired,
        failed,
      };
    });
}
