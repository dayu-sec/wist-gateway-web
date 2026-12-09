import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeOverview } from "../src/api/admin";
import {
  hasFlowDataLoss,
  hasUplinkFailure,
  summarizeCollectTargets,
  summarizeFlowDelivery,
} from "../src/lib/agentSelfObservation";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(join(root, relative), "utf8");

// 契约测试：agentd 自观测补充三项（指标帧上送失败 / 采集记账 / 发现策略版本）
// 从网关响应到页面的整条链路。
//
// 锁住四件容易漂移的事：
//   1. 归一化必须透传 snake_case 与 camelCase 两种键（网关给 snake，老网关/代理可能给 camel）；
//   2. 「没有」不能被补成 0 —— 老网关整个没有 `self_observation` 键，页面要显示「—」
//      而不是「失败 0 次 / 采集成功 0 个」；
//   3. 采集记账按 `target_kind × outcome` 汇总；agentd 对计数为 0 的项**不上送**，所以
//      「没有 dropped 这一项」= 最近没有丢弃，不是丢数；
//   4. 只有上送失败的**窗口内增量**构成告警信号 —— 累计值在 agentd 重启后归零，
//      拿累计判警会把「三年前失败过 3 次」一直挂在「需要关注」里。
//
// Usage: npm run test:agent-self-observation

function check(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

const BASE_METRICS = {
  total_agents: 1,
  online_agents: 1,
  unhealthy_agents: 0,
  last_seen_lag_seconds: 0,
};

function agentWith(selfObservation?: unknown): Record<string, unknown> {
  const agent: Record<string, unknown> = {
    agent_id: "agent-node-a",
    instance_id: "node-a",
    version: "v0.9.1",
    registered_at: "2026-12-01T00:00:00Z",
    online_since: "2026-12-05T00:00:00Z",
    online_duration_seconds: 10,
    source: "real",
  };
  if (selfObservation !== undefined) {
    agent.self_observation = selfObservation;
  }
  return agent;
}

function normalizeAgent(selfObservation?: unknown) {
  const overview = normalizeOverview({
    metrics: BASE_METRICS,
    recent_online_agents: [agentWith(selfObservation)],
    abnormal_agents: [],
  });
  return overview.recentOnlineAgents[0];
}

// 1) snake_case 透传
{
  const agent = normalizeAgent({
    uplink_metrics_failed_total: 12,
    uplink_metrics_failed_increase: 3,
    discovery_policy_version: 7,
    collect_targets: [
      { target_kind: "host", outcome: "succeeded", count: 1 },
      { target_kind: "process", outcome: "succeeded", count: 340 },
      { target_kind: "process", outcome: "failed", count: 2 },
      { target_kind: "container", outcome: "dropped", count: 5 },
    ],
  });
  const observation = agent.selfObservation;
  check(observation.uplinkMetricsFailedTotal === 12, "累计应透传");
  check(observation.uplinkMetricsFailedIncrease === 3, "增量应透传");
  check(observation.discoveryPolicyVersion === 7, "策略版本应透传");
  check(observation.collectTargets.length === 4, "采集记账应逐条透传");
  check(
    observation.collectTargets[1].targetKind === "process" &&
      observation.collectTargets[1].outcome === "succeeded" &&
      observation.collectTargets[1].count === 340,
    "采集记账的三个字段都要透传",
  );
}

// 2) camelCase 同样认（老网关 / 代理改写过键名）
{
  const agent = normalizeAgent({
    uplinkMetricsFailedTotal: 4,
    uplinkMetricsFailedIncrease: 0,
    discoveryPolicyVersion: 2,
    collectTargets: [{ targetKind: "host", outcome: "succeeded", count: 1 }],
  });
  check(agent.selfObservation.uplinkMetricsFailedTotal === 4, "camelCase 累计");
  check(
    agent.selfObservation.uplinkMetricsFailedIncrease === 0,
    "camelCase 增量：0 是真读数，必须保留",
  );
  check(agent.selfObservation.discoveryPolicyVersion === 2, "camelCase 策略版本");
  check(
    agent.selfObservation.collectTargets[0].targetKind === "host",
    "camelCase 采集记账",
  );
}

// 3) 老网关整个没有这个键：不能抛错，也不能补 0
{
  const agent = normalizeAgent(undefined);
  check(
    agent.selfObservation.uplinkMetricsFailedTotal === undefined,
    "缺键时累计必须是 undefined，不是 0",
  );
  check(
    agent.selfObservation.uplinkMetricsFailedIncrease === undefined,
    "缺键时增量必须是 undefined",
  );
  check(
    agent.selfObservation.discoveryPolicyVersion === undefined,
    "缺键时策略版本必须是 undefined",
  );
  check(
    agent.selfObservation.collectTargets.length === 0,
    "缺键时采集记账为空数组",
  );
  const summary = summarizeCollectTargets(agent.selfObservation.collectTargets);
  check(!summary.known, "没有记账时 known=false，页面显示「—」");
  check(summary.succeeded === 0 && summary.failed === 0, "计数保持 0");
  check(!hasUplinkFailure(agent.selfObservation), "没有读数不构成告警");
}

// 4) 汇总：按 kind 拆开，总数相加
{
  const summary = summarizeCollectTargets([
    { targetKind: "host", outcome: "succeeded", count: 1 },
    { targetKind: "process", outcome: "succeeded", count: 340 },
    { targetKind: "process", outcome: "failed", count: 2 },
    { targetKind: "container", outcome: "dropped", count: 5 },
  ]);
  check(summary.known, "有条目就是 known");
  check(summary.succeeded === 341, "成功数跨 kind 相加");
  check(summary.failed === 2, "失败数跨 kind 相加");
  check(summary.dropped === 5, "丢弃数跨 kind 相加");
  check(summary.byKind.length === 3, "按 kind 分三组");
  const process = summary.byKind.find((bucket) => bucket.kind === "process");
  check(
    process?.succeeded === 340 && process?.failed === 2,
    "process 一组里成功与失败都在",
  );
}

// 5) 「只有 succeeded」= 没有失败（agentd 不上送 0 计数，不是丢数）
{
  const summary = summarizeCollectTargets([
    { targetKind: "host", outcome: "succeeded", count: 12 },
  ]);
  check(summary.known, "known");
  check(summary.failed === 0, "没有 failed 条目就是 0 失败");
  check(summary.dropped === 0, "没有 dropped 条目就是 0 丢弃");
}

// 6) 告警只看增量，不看累计
{
  check(
    hasUplinkFailure({
      uplinkMetricsFailedTotal: 999,
      uplinkMetricsFailedIncrease: 0,
      collectTargets: [],
    }) === false,
    "累计很大但窗口内没新增 → 不告警",
  );
  check(
    hasUplinkFailure({
      uplinkMetricsFailedTotal: 1,
      uplinkMetricsFailedIncrease: 1,
      collectTargets: [],
    }) === true,
    "窗口内有新增 → 告警",
  );
  check(hasUplinkFailure(undefined) === false, "没有读数 → 不告警");
}

// 7) 未知 outcome 不计入任何一项，但也不会让整组崩掉
{
  const summary = summarizeCollectTargets([
    { targetKind: "host", outcome: "succeeded", count: 3 },
    { targetKind: "host", outcome: "skipped", count: 9 },
  ]);
  check(summary.succeeded === 3, "未知 outcome 不影响成功数");
  check(summary.failed === 0 && summary.dropped === 0, "未知 outcome 不进失败/丢弃");
  check(summary.byKind.length === 1, "kind 仍然登记");
}

// 8) 「上送失败」不是红色：它多数来自我们自己的网关 / 数据面重启，红了会把人
//    骗去查一台没问题的机器。这里钉住展示层的两个取色点。
{
  const panel = read("src/components/SubsystemAgentAttentionPanel.tsx");
  // 用最后一处：文件头部的模块注释也会提到这个字段。
  const start = panel.lastIndexOf("uplinkMetricsFailedIncrease");
  const block = panel.slice(start, start + 700);
  check(
    block.includes('severity: "warn"') && !block.includes('severity: "crit"'),
    "需要关注里的上送失败用 warn（琥珀），不能用 crit（红）",
  );
  // 排序仍要比「采集失败」先看（发不出去意味着这台的数据面断了），但低于真故障。
  check(
    block.includes("1_500_000") && !block.includes("2_000_000"),
    "上送失败的权重应介于采集失败（1_000_000）与真故障（2_000_000）之间",
  );

  const css = read("src/components/SubsystemAgentFleetTable.module.css");
  const at = css.indexOf(".uplinkFailed");
  const uplinkStyle = css.slice(at, at + 260);
  check(
    uplinkStyle.includes("var(--warn)") && !uplinkStyle.includes("var(--crit)"),
    "机队表里的「上送失败 +N」必须是 --warn",
  );
}

// 9) FLOW 投递账：四个增量透传，pending 的 `0` 必须保住（0 = 队列真的空了）
{
  const agent = normalizeAgent({
    flow_delivery: {
      collected_increase: 1200,
      sent_increase: 1197,
      retried_increase: 40,
      dropped_increase: 3,
      pending_records: 0,
      pending_bytes: 0,
      pending_oldest_age_seconds: 0,
    },
  });
  const flow = summarizeFlowDelivery(agent.selfObservation);
  check(flow.known, "有 flowDelivery 就是 known");
  check(flow.collected === 1200 && flow.sent === 1197, "采集/送达透传");
  check(flow.retried === 40, "重发救回量透传");
  check(flow.dropped === 3, "丢弃透传");
  check(flow.pendingRecords === 0, "0 = 队列真的空了，不能被当成「没有」");
  check(hasFlowDataLoss(agent.selfObservation), "有丢弃就是数据丢失");
}

// 10) camelCase 同样认（老网关 / 代理改写过键名）
{
  const agent = normalizeAgent({
    flowDelivery: {
      collectedIncrease: 5,
      sentIncrease: 5,
      retriedIncrease: 0,
      droppedIncrease: 0,
    },
  });
  const flow = summarizeFlowDelivery(agent.selfObservation);
  check(flow.known && flow.collected === 5 && flow.sent === 5, "camelCase 透传");
  check(flow.pendingRecords === undefined, "没给 pending 就是 undefined，不补 0");
  check(!hasFlowDataLoss(agent.selfObservation), "没丢弃不构成告警");
}

// 11) 没有投递账（老网关 / 没在采流 / 读不到 VM）：known=false，页面显示「—」
{
  const agent = normalizeAgent(undefined);
  const flow = summarizeFlowDelivery(agent.selfObservation);
  check(!flow.known, "没有读数时 known=false");
  check(flow.collected === 0 && flow.sent === 0 && flow.dropped === 0, "计数保持 0");
  check(!hasFlowDataLoss(agent.selfObservation), "没有读数不构成告警");
  check(!hasFlowDataLoss(undefined), "undefined 也不构成告警");
}

// 12) 有积压**不是**丢数据：待发队列里的记录还会重发
{
  check(
    hasFlowDataLoss({
      collectTargets: [],
      flowDelivery: {
        collectedIncrease: 0,
        sentIncrease: 0,
        retriedIncrease: 0,
        droppedIncrease: 0,
        pendingRecords: 500,
      },
    }) === false,
    "pending>0 但 dropped=0 → 只是积压，不告警",
  );
}

// 13) 展示层取色：流量丢弃是「真丢了」，用 crit / collectDropped；待发只是 warn。
{
  const table = read("src/components/SubsystemAgentFleetTable.tsx");
  const at = table.indexOf('t("流量丢弃 {n}"');
  check(at > 0, "机队表必须显示流量丢弃");
  const block = table.slice(Math.max(0, at - 400), at);
  check(
    block.includes("styles.collectDropped"),
    "流量丢弃用 collectDropped（--crit），与采集丢弃同一口径",
  );

  const panel = read("src/components/SubsystemAgentAttentionPanel.tsx");
  check(panel.includes("hasFlowDataLoss("), "需要关注要收 FLOW 丢弃");
  const marker = panel.indexOf("条流量记录");
  check(marker > 0, "需要关注要报出流量记录丢弃数");
  const panelBlock = panel.slice(Math.max(0, marker - 300), marker + 700);
  check(
    panelBlock.includes('severity: "warn"'),
    "流量丢弃用 warn（多半是我们自己的投递链路抖动，不是机器坏了）",
  );
  check(
    panelBlock.includes("1_200_000") && !panelBlock.includes("2_000_000"),
    "流量丢弃的权重应高于采集失败（1_000_000）、低于真故障（2_000_000）",
  );
}

console.log("agent self observation contract ok");
