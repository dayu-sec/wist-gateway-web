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

/**
 * FLOW（主机流记录）投递账的摘要。
 *
 * 四个数缺一不可：只给「丢了多少」没有分母时，没人能判断这算不算事故
 * （可能是 3/100，也可能是 3/3）。不变量：`collected = sent + pending + dropped`。
 *
 * `sent` 可能大于 `collected`：重发会把**上一小时**积压的记录送到这一小时。
 * 那不是 bug，是「在追积压」—— 页面不要把它掐到 100%。
 */
export interface FlowDeliverySummary {
  /** VM 里到底有没有投递账。`false` = 没在采流 / 老版本 agentd / 读不到 VM。 */
  known: boolean;
  /** 最近 1 小时采集到的条数（重发不入账）。 */
  collected: number;
  /** 最近 1 小时送出去的条数（含重发成功）。 */
  sent: number;
  /** 其中靠重发救回的条数。 */
  retried: number;
  /** 最近 1 小时最终丢弃的条数。 */
  dropped: number;
  /** 此刻待发队列；`undefined` = 没这条序列，`0` = 队列真的空了。 */
  pendingRecords?: number;
  pendingBytes?: number;
  pendingOldestAgeSeconds?: number;
}

const EMPTY_FLOW_DELIVERY: FlowDeliverySummary = {
  known: false,
  collected: 0,
  sent: 0,
  retried: 0,
  dropped: 0,
};

function finiteOrZero(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function summarizeFlowDelivery(
  observation?: AgentSelfObservationView,
): FlowDeliverySummary {
  const raw = observation?.flowDelivery;
  if (!raw) return EMPTY_FLOW_DELIVERY;
  return {
    known: true,
    collected: finiteOrZero(raw.collectedIncrease),
    sent: finiteOrZero(raw.sentIncrease),
    retried: finiteOrZero(raw.retriedIncrease),
    dropped: finiteOrZero(raw.droppedIncrease),
    pendingRecords: raw.pendingRecords,
    pendingBytes: raw.pendingBytes,
    pendingOldestAgeSeconds: raw.pendingOldestAgeSeconds,
  };
}

/**
 * 「最近 1 小时真的丢了流量记录」—— 只有它该进「需要关注」。
 *
 * 注意不用 `pending > 0` 做告警：有积压不等于丢数据（数据还在队列里，会重发）；
 * 而 `dropped > 0` 是已经追不回来的部分。
 */
export function hasFlowDataLoss(
  observation?: AgentSelfObservationView,
): boolean {
  return finiteOrZero(observation?.flowDelivery?.droppedIncrease) > 0;
}
