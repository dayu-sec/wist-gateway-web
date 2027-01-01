/**
 * 「发现快照」页批量触发 `refresh_facts` 的结果汇总（纯函数）。
 *
 * 本仓没有组件渲染测试环境（无 jsdom）：页面逻辑靠纯函数 + 契约测试钉住，
 * 与 `factRefreshState.ts` / `discoverySnapshotForm.ts` 同一做法。
 */

/** 与 `useRequestAgentFactRefresh` 返回项同形的最小结构。 */
export interface FactRefreshRequestEntry {
  agentId: string;
  ok: boolean;
  error?: unknown;
}

export interface FactRefreshTargetRow {
  agentId: string;
  registered: boolean;
}

/** 只触发仍在网关注册表里的 Agent；历史设置行（registered=false）跳过。 */
export function factRefreshTargetIds(
  rows: readonly FactRefreshTargetRow[],
): string[] {
  return rows.filter((row) => row.registered).map((row) => row.agentId);
}

export interface FactRefreshRequestFailed {
  agentId: string;
  error: unknown;
}

export interface FactRefreshRequestSummary {
  total: number;
  queued: number;
  failed: FactRefreshRequestFailed[];
}

export function summarizeFactRefreshRequest(
  results: readonly FactRefreshRequestEntry[],
): FactRefreshRequestSummary {
  const failed = results
    .filter((entry) => !entry.ok)
    .map((entry) => ({ agentId: entry.agentId, error: entry.error }));
  return {
    total: results.length,
    queued: results.length - failed.length,
    failed,
  };
}
