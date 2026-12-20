import { strict as assert } from "node:assert";
import {
  reconcileKnowledgeLocks,
  setAdminApiToken,
} from "../src/api/admin";
import {
  agentDeviationSummary,
  groupTaskUpdateByAgent,
  standingDeviationLabel,
  standingDeviations,
  taskUpdateActionLabel,
  taskUpdateItemDetail,
  type TaskUpdateAgentGroup,
} from "../src/components/knowledgeTaskUpdate";

/**
 * 工作授权页「任务知识更新」tab 的纯逻辑契约。
 *
 * 钉住四件事：
 *   1. 对齐结果按机器分组：每台机器的件数、可落地数、扩张/退场/失败数各自算对；
 *   2. 单项明细要把新增/移除/变更单元与原因拼出来；
 *   3. 单条工作与按实例的偏离判定（旧目录 / 本机未上报 / 本机计划旧 / 本机未确认 / 本机残留）；
 *   4. 「更新全部任务」发出的是全机队直写请求（dry_run:false、allow_expand:false、不带 agent_id）。
 *
 * Usage: npm run test:knowledge-task-update
 */

const item = (
  workId: string,
  agentId: string,
  family: string,
  action: string,
  extra: Partial<Parameters<typeof taskUpdateItemDetail>[0]> = {},
): Parameters<typeof taskUpdateItemDetail>[0] => ({
  workId,
  agentId,
  family,
  fromCatalogVersion: 42,
  toCatalogVersion: 50,
  action,
  applied: false,
  addedUnits: [],
  removedUnits: [],
  changedUnits: [],
  reason: null,
  ...extra,
});


// ── ② 按机器分组与每台计数 ─────────────────────────────────────────────────
{
  const groups: TaskUpdateAgentGroup[] = groupTaskUpdateByAgent([
    item("w2", "agent-b", "HostMetrics", "narrowed"),
    item("w1", "agent-a", "NetworkFirewall", "same"),
    item("w3", "agent-a", "ContainerMetrics", "retired", {
      reason: "采集面已删除",
    }),
    item("w4", "agent-b", "HostMetrics", "expanded", {
      addedUnits: ["unit-x"],
    }),
  ]);
  assert.deepEqual(
    groups.map((group) => group.agentId),
    ["agent-a", "agent-b"],
    "分组按 agentId 升序",
  );
  const agentA = groups[0];
  assert.equal(agentA.items.length, 2, "agent-a 两件");
  assert.equal(agentA.applicable, 2, "same + retired 都算可落地");
  assert.equal(agentA.retired, 1, "retired 单独计数");
  assert.equal(agentA.expanded, 0);
  assert.equal(agentA.failed, 0);
  assert.deepEqual(
    agentA.families,
    ["ContainerMetrics", "NetworkFirewall"],
    "组内面名去重并升序",
  );
  const agentB = groups[1];
  assert.equal(agentB.applicable, 1, "narrowed 可落地");
  assert.equal(agentB.expanded, 1, "expanded 记待确认");
  assert.equal(agentB.failed, 0);
}

// ── ③ 失败项不能混进可落地数 ───────────────────────────────────────────────
{
  const groups = groupTaskUpdateByAgent([
    item("w5", "agent-c", "HostMetrics", "failed", { reason: "无事实" }),
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].applicable, 0);
  assert.equal(groups[0].failed, 1);
}

// ── ④ 单项明细：单元变化 + 原因拼接 ───────────────────────────────────────
{
  const detail = taskUpdateItemDetail(
    item("w6", "agent-a", "HostMetrics", "expanded", {
      addedUnits: ["cpu-mode"],
      removedUnits: ["old-unit"],
      changedUnits: ["mem-rate"],
      reason: "范围有新增/变更",
    }),
  );
  assert.equal(
    detail,
    "新增 cpu-mode · 移除 old-unit · 变更 mem-rate · 范围有新增/变更",
  );
  assert.equal(
    taskUpdateItemDetail(item("w7", "agent-a", "HostMetrics", "same")),
    null,
    "没有变化与原因时为 null",
  );
}

// ── ⑤ 动作文案（默认中文） ─────────────────────────────────────────────────
{
  assert.equal(taskUpdateActionLabel("same"), "等价");
  assert.equal(taskUpdateActionLabel("narrowed"), "收缩");
  assert.equal(taskUpdateActionLabel("expanded"), "需确认（范围扩张）");
  assert.equal(taskUpdateActionLabel("retired"), "已下线退场");
  assert.equal(taskUpdateActionLabel("failed"), "失败");
  assert.equal(taskUpdateActionLabel("unknown"), "unknown", "未知动作原样保留");
}

// ── ⑥ 常驻工作的偏离项判定 ─────────────────────────────────────────────────
{
  const standing = {
    workId: "w1",
    family: "HostMetrics",
    status: "active",
    planVersion: 2,
    catalogVersion: 42,
    staleCatalog: false,
    local: null,
    tasks: [],
  } as unknown as Parameters<typeof standingDeviations>[0];
  assert.deepEqual(
    standingDeviations({ ...standing, staleCatalog: true, local: null }),
    ["stale_catalog", "local_missing"],
    "旧目录 + 本机未上报都要标出",
  );
  assert.deepEqual(
    standingDeviations({
      ...standing,
      local: { planVersion: 1, acknowledgedVersion: 0 } as never,
    }),
    ["plan_mismatch", "ack_lag"],
    "本机计划落后且未确认",
  );
  assert.deepEqual(
    standingDeviations({
      ...standing,
      local: { planVersion: 1, acknowledgedVersion: 1 } as never,
    }),
    ["plan_mismatch"],
    "本机计划落后但已确认本机计划",
  );
  assert.deepEqual(
    standingDeviations({
      ...standing,
      local: { planVersion: 2, acknowledgedVersion: 1 } as never,
    }),
    ["ack_lag"],
    "计划一致但只确认到旧版本",
  );
  assert.deepEqual(
    standingDeviations({
      ...standing,
      local: { planVersion: 2, acknowledgedVersion: 2 } as never,
    }),
    [],
    "已经在最新计划且已确认时没有偏离",
  );
  assert.equal(standingDeviationLabel("stale_catalog"), "旧目录");
  assert.equal(standingDeviationLabel("local_missing"), "本机未上报");
  assert.equal(standingDeviationLabel("plan_mismatch"), "本机计划旧");
  assert.equal(standingDeviationLabel("ack_lag"), "本机未确认");
}

// ── ⑦ 按 Agent 实例的偏离汇总拆分 ─────────────────────────────────────────
{
  const makeRow = (
    stale: boolean,
    local: { planVersion: number; acknowledgedVersion: number } | null,
  ) =>
    ({
      workId: "w",
      family: "HostMetrics",
      status: "active",
      planVersion: 2,
      catalogVersion: 42,
      staleCatalog: stale,
      local,
      tasks: [],
    }) as unknown as Parameters<typeof standingDeviations>[0];
  const summary = agentDeviationSummary({
    standing: [
      makeRow(true, null),
      makeRow(false, { planVersion: 1, acknowledgedVersion: 0 }),
      makeRow(false, { planVersion: 2, acknowledgedVersion: 2 }),
    ],
    localOnlyStanding: [{ workId: "local-1" }],
  } as never);
  assert.equal(summary.staleCount, 1);
  assert.equal(summary.localMissingCount, 1);
  assert.equal(summary.planMismatchCount, 1);
  assert.equal(summary.ackLagCount, 1);
  assert.equal(summary.localOnlyCount, 1);
  assert.equal(summary.deviationCount, 3, "2 件偏离工作 + 1 件本机残留");
}

// ── ⑧ 分组边界：空结果、同面多工作去重与排序、失败/未知动作归类 ────────────
{
  assert.deepEqual(groupTaskUpdateByAgent([]), [], "空结果不产生分组");
  const groups = groupTaskUpdateByAgent([
    item("w3", "agent-a", "HostMetrics", "same"),
    item("w1", "agent-a", "HostMetrics", "narrowed"),
    item("w2", "agent-a", "HostMetrics", "failed"),
  ]);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].items.map((entry) => entry.workId),
    ["w1", "w2", "w3"],
    "组内按面相同后再按 workId 升序",
  );
  assert.deepEqual(
    groups[0].families,
    ["HostMetrics"],
    "同面多条只保留一个面名",
  );
  assert.equal(groups[0].applicable, 2, "same + narrowed 算可落地");
  assert.equal(groups[0].failed, 1, "failed 单独计数");
}

// ── ⑨ 明细边界：只有原因、只有移除单元；空视图的偏离汇总为零 ───────────────
{
  assert.equal(
    taskUpdateItemDetail(
      item("w8", "agent-a", "HostMetrics", "failed", { reason: "无事实" }),
    ),
    "无事实",
    "没有单元变化时仍要输出原因",
  );
  assert.equal(
    taskUpdateItemDetail(
      item("w9", "agent-a", "HostMetrics", "narrowed", {
        removedUnits: ["mem-rate"],
      }),
    ),
    "移除 mem-rate",
  );
  const empty = agentDeviationSummary({
    standing: [],
    localOnlyStanding: [],
  } as never);
  assert.deepEqual(empty, {
    staleCount: 0,
    localMissingCount: 0,
    planMismatchCount: 0,
    ackLagCount: 0,
    deviationCount: 0,
    localOnlyCount: 0,
  });
}

// ── ⑩ 「更新全部任务」的请求形状：全机队直写，不带 agent_id ─────────────────
{
  interface Recorded {
    url: string;
    method: string;
    authorization: string;
    body: Record<string, unknown>;
  }
  let recorded: Recorded | null = null;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    recorded = {
      url: input.toString(),
      method: (init?.method ?? "GET").toUpperCase(),
      authorization: headers.get("authorization") ?? "",
      body: JSON.parse(String(init?.body ?? "{}")) as Record<
        string,
        unknown
      >,
    };
    return Response.json({
      active_catalog_version: 42,
      dry_run: false,
      allow_expand: false,
      total: 1,
      applied: 1,
      same: 1,
      narrowed: 0,
      expanded: 0,
      failed: 0,
      retired: 0,
      items: [
        {
          work_id: "w1",
          agent_id: "agent-a",
          family: "HostMetrics",
          from_catalog_version: 16,
          to_catalog_version: 42,
          action: "same",
          applied: true,
          added_units: [],
          removed_units: [],
          changed_units: [],
          reason: null,
        },
      ],
    });
  };
  setAdminApiToken("admin-token-under-test");
  const view = await reconcileKnowledgeLocks({
    dryRun: false,
    allowExpand: false,
  });
  assert.ok(recorded, "必须发出一次 reconcile 请求");
  const req = recorded as Recorded;
  assert.equal(
    req.url,
    "/api/v1/admin/knowledge/locks:reconcile",
    "路径必须是目录对齐接口",
  );
  assert.equal(req.method, "POST", "必须是 POST");
  assert.equal(
    req.authorization,
    "Bearer admin-token-under-test",
    "管理凭据走 Authorization Header",
  );
  assert.equal(req.body.dry_run, false, "直接写库，不是预演");
  assert.equal(req.body.allow_expand, false, "默认不放宽范围扩张");
  assert.equal(
    "agent_id" in req.body,
    false,
    "全机队对齐不能带 agent_id 过滤",
  );
  assert.equal("family" in req.body, false, "不按单个面过滤");
  assert.equal(view.applied, 1, "响应归一化后 applied 正确");
  assert.equal(view.items[0].agentId, "agent-a");
}

console.log("knowledge task update contract: OK");
