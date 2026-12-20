import type {
  AgentLocalStandingWorkView,
  AgentLocalTaskView,
  AgentWorkView,
} from "../types";

/**
 * 单机「链接」页的「工作与任务」视图口径。
 *
 * 这里只做纯数据整理（不碰 React）：工作分为网关下发的常驻工作（带目录版本与锁判断）、
 * agentd 本机上报的残留工作、一次性任务，以及展开到路径级的采集任务。
 * 页面与契约测试共用同一份整理结果，免得多处各写一套「什么算旧目录锁」。
 */

export interface AgentLinkStandingRow {
  workId: string;
  family: string;
  /** 网关侧状态（active / paused / …）。 */
  status: string;
  planVersion: number;
  /** 这份工作锁定的采集目录版本。 */
  catalogVersion: number;
  /** 当前生效目录版本已知且与工作锁定的版本不同 = 需要对齐。 */
  staleCatalog: boolean;
  /** agentd 上报的同工作；`null` = 本机还没报这份工作（或本机视图缺失）。 */
  local: AgentLocalStandingWorkView | null;
  /** 本机上报的采集任务（路径 + 起始位置）。 */
  tasks: AgentLocalTaskView[];
}

export interface AgentLinkOneShotRow {
  workId: string;
  action: string;
  status: string;
  scheduledAt: string;
  deadlineAt: string;
  /** agentd 本机侧状态；没报为 `null`。 */
  localStatus: string | null;
  /** agentd 本机执行阶段（unexecuted / executing / executed）；没报为 `null`。 */
  localExecution: string | null;
}

/** 平铺的采集任务（含所属面与工作；本机手工输入没有归属）。 */
export interface AgentLinkTaskRow extends AgentLocalTaskView {
  family: string | null;
  workId: string | null;
  manual: boolean;
}

export interface AgentLinkWorkTasks {
  standing: AgentLinkStandingRow[];
  /** agentd 本机还在做、但网关侧已经没有对应授权的工作。 */
  localOnlyStanding: AgentLocalStandingWorkView[];
  oneShot: AgentLinkOneShotRow[];
  tasks: AgentLinkTaskRow[];
  /**
   * 当前生效的采集目录版本；`null` = 不知道（内容目录未装载 / 还没读到）。
   * 不知道时不把工作标成旧目录，也不据此禁用对齐按钮。
   */
  activeCatalogVersion: number | null;
  /** 锁在旧目录上的常驻工作数。 */
  staleCount: number;
}

/**
 * 把 `AgentWorkView` 整理成链接页要展示的工作与任务。
 *
 * `activeCatalogVersion` 取当前生效内容目录的版本；工作锁定的 `catalogVersion` 与它不同
 * 就是「锁在旧目录」—— 换版不追改在跑的工作，需要显式对齐。
 */
export function buildAgentLinkWork(
  work: AgentWorkView,
  activeCatalogVersion: number | null,
): AgentLinkWorkTasks {
  const local = work.local && !work.local.error ? work.local : null;

  const standing: AgentLinkStandingRow[] = work.standing.map((row) => {
    const localWork =
      local?.standing.find((entry) => entry.workId === row.workId) ?? null;
    return {
      workId: row.workId,
      family: row.family,
      status: row.status,
      planVersion: row.planVersion,
      catalogVersion: row.catalogVersion,
      staleCatalog:
        activeCatalogVersion !== null &&
        row.catalogVersion !== activeCatalogVersion,
      local: localWork,
      tasks: localWork?.tasks ?? [],
    };
  });

  const localOnlyStanding = local
    ? local.standing.filter(
        (entry) => !work.standing.some((row) => row.workId === entry.workId),
      )
    : [];

  const oneShot: AgentLinkOneShotRow[] = work.oneShot.map((row) => {
    const localWork =
      local?.oneShot.find((entry) => entry.workId === row.workId) ?? null;
    return {
      workId: row.workId,
      action: row.action,
      status: row.status,
      scheduledAt: row.scheduledAt,
      deadlineAt: row.deadlineAt,
      localStatus: localWork?.status ?? null,
      localExecution: localWork?.execution ?? null,
    };
  });
  for (const localWork of local?.oneShot ?? []) {
    if (work.oneShot.some((row) => row.workId === localWork.workId)) continue;
    oneShot.push({
      workId: localWork.workId,
      action: localWork.action,
      status: localWork.status,
      scheduledAt: localWork.scheduledAt,
      deadlineAt: localWork.deadlineAt,
      localStatus: localWork.status,
      localExecution: localWork.execution,
    });
  }

  const tasks: AgentLinkTaskRow[] = [];
  for (const entry of local?.standing ?? []) {
    for (const task of entry.tasks) {
      tasks.push({
        ...task,
        family: entry.family,
        workId: entry.workId,
        manual: false,
      });
    }
  }
  for (const input of local?.localInputs ?? []) {
    tasks.push({
      ...input,
      family: null,
      workId: null,
      manual: true,
    });
  }

  return {
    standing,
    localOnlyStanding,
    oneShot,
    tasks,
    activeCatalogVersion,
    staleCount: standing.filter((row) => row.staleCatalog).length,
  };
}
