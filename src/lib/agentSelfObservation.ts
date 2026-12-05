import type {
  AgentCollectTargetCountView,
  AgentSelfObservationView,
} from "../api";

/**
 * agentd 自观测补充读数的汇总。
 *
 * 为什么单独一个模块：表格、卡片、「需要关注」三处都要回答同一组问题
 * （有没有失败、有没有丢弃、是不是「根本不知道」），各写一遍必然漂移。
 */

export interface CollectTargetKindSummary {
  /** `host` / `process` / `container`；未知的 kind 原样保留。 */
  kind: string;
  succeeded: number;
  failed: number;
  dropped: number;
}

export interface CollectTargetSummary {
  succeeded: number;
  failed: number;
  dropped: number;
  byKind: CollectTargetKindSummary[];
  /**
   * VM 里到底有没有采集记账。
   *
   * `false` = 一条都没有（老版本 agentd / 没配 VM）—— 页面要显示「—」而不是「0 成功」。
   * 注意这与「有记账但全是 0」不同：agentd 对计数为 0 的项**不上送**，所以只要有一条
   * succeeded，`failed === 0` 就是真的没有失败。
   */
  known: boolean;
}

const EMPTY_SUMMARY: CollectTargetSummary = {
  succeeded: 0,
  failed: 0,
  dropped: 0,
  byKind: [],
  known: false,
};

export function summarizeCollectTargets(
  targets?: AgentCollectTargetCountView[],
): CollectTargetSummary {
  if (!targets || targets.length === 0) return EMPTY_SUMMARY;

  const byKind = new Map<string, CollectTargetKindSummary>();
  let succeeded = 0;
  let failed = 0;
  let dropped = 0;

  for (const item of targets) {
    const count = Number.isFinite(item.count) ? item.count : 0;
    let bucket = byKind.get(item.targetKind);
    if (!bucket) {
      bucket = { kind: item.targetKind, succeeded: 0, failed: 0, dropped: 0 };
      byKind.set(item.targetKind, bucket);
    }
    if (item.outcome === "succeeded") {
      succeeded += count;
      bucket.succeeded += count;
    } else if (item.outcome === "failed") {
      failed += count;
      bucket.failed += count;
    } else if (item.outcome === "dropped") {
      dropped += count;
      bucket.dropped += count;
    }
  }

  return {
    succeeded,
    failed,
    dropped,
    byKind: [...byKind.values()],
    known: true,
  };
}

/** 「近 1 小时上送失败」是否构成告警信号 —— 只有增量算，累计不算。 */
export function hasUplinkFailure(
  observation?: AgentSelfObservationView,
): boolean {
  return (observation?.uplinkMetricsFailedIncrease ?? 0) > 0;
}
