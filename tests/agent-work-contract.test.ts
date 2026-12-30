import {
  ApiError,
  fetchAgentWork,
  fetchContentCatalog,
  grantOneShotWork,
  grantStandingWork,
  grantStandingWorkAll,
  normalizeAgentWorkView,
  normalizeContentCatalog,
  normalizeWorkReceipt,
  parseWorkSpec,
  pauseWork,
  resumeWork,
  revokeWork,
  classifyAgentPurpose,
  setAdminApiToken,
} from "../src/api/admin";
import {
  ACK_STATE_BADGE_LABEL,
  ACK_STATE_LABEL,
  ACK_STATE_TONE,
  DRIFT_LABEL,
  FIRST_ACK_GRACE_SECONDS,
  blockedFamilies,
  collectedLogFiles,
  collectionAbsentPaths,
  collectionDetailText,
  collectionIsBroken,
  collectionLabelOf,
  collectionToneOf,
  driftingCount,
  driftingCountAt,
  duplicatedCollectedPaths,
  grantableFamilies,
  isExecutableSource,
  isExplicitPath,
  isFileTarget,
  isGlobPath,
  localExecutionLabel,
  metricIntervalSeconds,
  observedFlowPlanes,
  oneShotStatusLabel,
  parseIntervalSeconds,
  platformForMachineClass,
  selectionText,
  specCounts,
  standingAckState,
  standingDrift,
  ungrantedFamilies,
  sourceText,
  sourceIsCollectable,
  unsupportedSourceCount,
  unsupportedSourceReason,
  baselineClassForPlatform,
  effectiveMachineClassForHost,
} from "../src/components/agentWorkStatus";
import type { AgentLocalCollectionView, StandingWork } from "../src/types";

// 契约测试：管理面「Agent 工作」（模型 `Control.Agent.Work` 的查看 + 授权/暂停/恢复/撤回）。
//
// 后端把工作参数 `spec` 当成**不透明字符串**返回（内容是网关物化出来的单元清单 JSON），
// 页面必须自己解析。这里锁住五件最容易漂移的事：
//   1. 请求形状：GET/POST 的路径、方法、Bearer、body 字段名（含 `work_kind` 的两种取值）；
//   2. 工作参数的解析与**失败不静默**：坏 JSON / 坏形状要能被页面说出来；
//   3. 漂移三态：从没确认 / 确认旧版本 / 已同步，三种必须区分；
//   4. 派活闸门：可派的面 = 模板覆盖 ∩ 面就绪，不可派的面要带原因；
//   5. 闭合取值与可空字段：工作类型/状态认不出来要抛错，`ack: null` 不等于缺键抛错。
//
// Usage: npm run test:agent-work

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

let recorded: Recorded[] = [];
let responder: () => Response = () => Response.json({});

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  recorded.push({
    url: input.toString(),
    method: (init?.method ?? "GET").toUpperCase(),
    authorization: headers.get("authorization") ?? "",
    body: typeof init?.body === "string" ? init.body : "",
  });
  return responder();
};

setAdminApiToken("admin-token-under-test");

const WORK_ID = "work-agent-001-HostMetrics";
const SPEC = JSON.stringify({
  units: [
    {
      unit_id: "mac-host-metrics",
      capability: "collect_metrics",
      rule_ref: "agent_uplink",
      requires_privilege: "none",
      sources: [{ kind: "MetricInterval", target: "15s" }],
    },
    {
      unit_id: "mac-software-change",
      capability: "collect_logs",
      rule_ref: "mac-drafts/software-change",
      requires_privilege: "root",
      sources: [{ kind: "FileGlob", target: "/var/log/install.log" }],
    },
  ],
});

function standingPayload(overrides: Record<string, unknown> = {}) {
  return {
    work_id: WORK_ID,
    agent_id: "agent-001",
    family: "HostMetrics",
    spec: SPEC,
    catalog_version: 3,
    plan_version: 2,
    effective_from: "2026-09-23T00:00:00Z",
    status: "active",
    updated_by: "admin",
    updated_at: "2026-09-23T00:00:00Z",
    ack: null,
    ...overrides,
  };
}

function oneShotPayload(overrides: Record<string, unknown> = {}) {
  return {
    work_id: "work-upgrade",
    agent_id: "agent-001",
    action: "upgrade",
    spec: "0.1.4",
    scheduled_at: "2026-09-23T00:00:00Z",
    deadline_at: "2026-09-24T00:00:00Z",
    timeout_seconds: 600,
    interruptible: false,
    status: "failed",
    paused_at: null,
    paused_total_seconds: 0,
    attempt: 1,
    issued_by: "admin",
    issued_at: "2026-09-23T00:00:00Z",
    ack: null,
    result: null,
    ...overrides,
  };
}

function workViewPayload(overrides: Record<string, unknown> = {}) {
  return {
    agent_id: "agent-001",
    sequence: 4,
    standing: [standingPayload()],
    one_shot: [],
    retired_standing: [],
    settled_one_shot: [],
    generated_at: "2026-09-23T00:00:01Z",
    ...overrides,
  };
}

// --- 1. 请求形状：查看 ------------------------------------------------------
recorded = [];
responder = () => Response.json(workViewPayload());
const view = await fetchAgentWork("agent-001");
assert(recorded.length === 1, `work view must issue one request, got ${recorded.length}`);
assert(
  recorded[0].url === "/api/v1/admin/agents/agent-001/work",
  `unexpected work path: ${recorded[0].url}`,
);
assert(recorded[0].method === "GET", "work view must be GET");
assert(
  recorded[0].authorization === "Bearer admin-token-under-test",
  "admin credential must be sent in the Authorization Header",
);

// agent_id 必须编码：带 / 的 id 不能改道到别的路由。
recorded = [];
await fetchAgentWork("agent/001");
assert(
  recorded[0].url === "/api/v1/admin/agents/agent%2F001/work",
  `agent_id must be URI-encoded, got ${recorded[0].url}`,
);

// --- 2. 规范化：工作参数、可空 ack、历史留痕 --------------------------------
assert(view.agentId === "agent-001", "agent_id was not normalized");
assert(view.sequence === 4, "sequence was not normalized");
assert(view.standing.length === 1, "standing work was not normalized");
const standing = view.standing[0];
assert(standing.workId === WORK_ID, "work_id was not normalized");
assert(standing.catalogVersion === 3, "catalog_version was not normalized");
assert(standing.ack === null, "null ack must stay null（从没确认过）");
assert(standing.spec.error === null, `spec should parse: ${standing.spec.error}`);
assert(standing.spec.units.length === 2, "spec units were not parsed");
assert(
  standing.spec.units[0].unitId === "mac-host-metrics",
  "unit_id was not normalized",
);
assert(
  standing.spec.units[1].requiresPrivilege === "root",
  "requires_privilege was not normalized",
);
assert(
  standing.spec.units[1].sources[0].kind === "FileGlob",
  "sources were not normalized",
);

// ack 存在时按版本比较（这是漂移判定的输入）。
const acked = normalizeAgentWorkView(
  workViewPayload({
    standing: [
      standingPayload({
        ack: {
          work_id: WORK_ID,
          agent_id: "agent-001",
          work_kind: "Standing",
          plan_version: 2,
          acknowledged_at: "2026-09-23T00:00:02Z",
        },
      }),
    ],
  }),
);
assert(acked.standing[0].ack?.planVersion === 2, "ack.plan_version was not normalized");

// 历史留痕：撤回的常驻工作与了结的一次性工作都要能被读到（页面拿它做审计）。
const withHistory = normalizeAgentWorkView(
  workViewPayload({
    standing: [],
    retired_standing: [standingPayload({ status: "revoked" })],
    settled_one_shot: [
      oneShotPayload({ status: "canceled" }),
      // 了结之后仍带结果：失败原因/回滚到哪一版正是这时才最需要看的东西。
      oneShotPayload({
        work_id: "work-upgrade-2",
        status: "failed",
        result: {
          work_id: "work-upgrade-2",
          agent_id: "agent-001",
          status: "failed",
          detail: "已回滚到 0.1.3：新版 60s 没起来",
          reported_at: "2026-09-23T00:10:00Z",
        },
      }),
    ],
  }),
);
assert(withHistory.retiredStanding[0].status === "revoked", "retired standing lost");
assert(withHistory.settledOneShot[0].status === "canceled", "settled one-shot lost");
assert(
  withHistory.settledOneShot[0].timeoutSeconds === 600,
  "one-shot timeout was not normalized",
);
assert(
  withHistory.settledOneShot[0].result === null,
  "没上报过结果必须是 null，而不是 undefined",
);
const settledResult = withHistory.settledOneShot[1].result;
assert(settledResult?.status === "failed", "settled result was not normalized");
assert(
  settledResult?.detail === "已回滚到 0.1.3：新版 60s 没起来",
  "rollback detail must survive on a settled work",
);
assert(
  settledResult?.reportedAt === "2026-09-23T00:10:00Z",
  "result.reported_at was not normalized",
);

// --- 2b. 本机工作：网关透传 agentd 自报的 `local` -------------------------------
const localPayload = {
  recorded_at: "2026-09-26T08:00:00Z",
  gateway_sequence: 4,
  standing: [
    {
      work_id: WORK_ID,
      family: "SystemLogs",
      status: "active",
      plan_version: 3,
      acknowledged_version: 3,
      effective_from: "2026-09-26T07:00:00Z",
      tasks: [
        {
          input_id: "work-SystemLogs-syslog",
          path: "/var/log/system.log",
          startup_position: "tail",
        },
      ],
      collection: {
        prerequisites: "blocked",
        result: "cancelled",
        reasons: [
          { kind: "missing_tool", subject: "smartctl", detail: "工具缺失（装上后自动恢复）" },
        ],
        observed_at: "2026-09-26T08:00:02Z",
      },
    },
  ],
  one_shot: [
    {
      work_id: "work-upgrade",
      action: "upgrade",
      status: "dispatched",
      execution: "unexecuted",
      scheduled_at: "2026-09-26T08:00:00Z",
      deadline_at: "2026-09-26T08:10:00Z",
      timeout_seconds: 600,
    },
  ],
  local_inputs: [
    { input_id: "app", path: "/var/log/app.log", startup_position: "tail" },
  ],
  metrics_interval_seconds: 15,
};

const withLocal = normalizeAgentWorkView(workViewPayload({ local: localPayload }));
assert(withLocal.local !== null, "local 存在时必须解析出来");
assert(withLocal.local?.error === null, `local 应解析成功：${withLocal.local?.error}`);
assert(
  withLocal.local?.recordedAt === "2026-09-26T08:00:00Z",
  "local.recorded_at was not normalized",
);
assert(withLocal.local?.gatewaySequence === 4, "local.gateway_sequence was not normalized");
assert(withLocal.local?.standing.length === 1, "local.standing was not normalized");
assert(
  withLocal.local?.standing[0].acknowledgedVersion === 3,
  "local.standing[].acknowledged_version was not normalized",
);
assert(
  withLocal.local?.standing[0].tasks[0].path === "/var/log/system.log",
  "local.standing[].tasks[] was not normalized",
);
assert(
  withLocal.local?.standing[0].tasks[0].startupPosition === "tail",
  "local task startup_position was not normalized",
);
assert(
  withLocal.local?.standing[0].collection?.observedAt === "2026-09-26T08:00:02Z",
  "local collection observed_at was not normalized",
);
assert(
  withLocal.local?.standing[0].collection?.prerequisites === "blocked",
  "local collection prerequisites was not normalized",
);
assert(
  withLocal.local?.standing[0].collection?.result === "cancelled",
  "local collection result was not normalized",
);
assert(
  withLocal.local?.standing[0].collection?.reasons?.[0].kind === "missing_tool",
  "local collection reasons were not normalized",
);

// 旧 agentd 不报采集结果：必须是 null（与「报了 unknown」区分），不能把整张卡判成坏数据。
const noCollection = normalizeAgentWorkView(
  workViewPayload({
    local: {
      ...localPayload,
      standing: [{ ...localPayload.standing[0], collection: undefined }],
    },
  }),
);
assert(
  noCollection.local?.error === null,
  `missing collection must not break the view: ${noCollection.local?.error}`,
);
assert(
  noCollection.local?.standing[0].collection === null,
  "missing collection must stay null",
);
const nullCollection = normalizeAgentWorkView(
  workViewPayload({
    local: {
      ...localPayload,
      standing: [{ ...localPayload.standing[0], collection: null }],
    },
  }),
);
assert(
  nullCollection.local?.standing[0].collection === null,
  "collection: null must stay null",
);

// 采集结果的展示口径：开放结果值不能把页面弄挂，认不出就原样显示 + 中性色。
const collectionView = (
  overrides: Partial<AgentLocalCollectionView>,
): AgentLocalCollectionView => ({
  prerequisites: "ready",
  result: "success",
  reasons: null,
  observedAt: "2026-09-26T08:00:00Z",
  ...overrides,
});
assert(
  collectionLabelOf(collectionView({ result: "unknown_state" })) === "unknown_state",
  "unknown result must be shown verbatim rather than swallowed",
);
assert(
  collectionToneOf(collectionView({ result: "unknown_state" })) === "unknown",
  "unknown result must use the neutral tone",
);
const partial = collectionView({ result: "partial" });
assert(collectionIsBroken(partial), "partial must be broken");
assert(collectionToneOf(partial) === "warn", "partial tone");
const failed = collectionView({ result: "failure" });
assert(collectionIsBroken(failed), "failure must be broken");
assert(collectionToneOf(failed) === "crit", "failure tone");
const success = collectionView({ result: "success" });
assert(!collectionIsBroken(success), "success is not broken");
assert(collectionToneOf(success) === "ok", "success tone");
const cancelled = collectionView({ prerequisites: "blocked", result: "cancelled" });
assert(!collectionIsBroken(cancelled), "cancelled is not a failure");
assert(
  collectionLabelOf(cancelled) !== collectionLabelOf(collectionView({ result: "cancelled" })),
  "blocked prerequisites must read differently from paused",
);

// reasons 是加性字段：缺了就按 null（与“报了空原因”区分开）。
const noReasons = normalizeAgentWorkView(
  workViewPayload({
    local: {
      ...localPayload,
      standing: [
        {
          ...localPayload.standing[0],
          collection: { result: "success", observed_at: "2026-09-26T08:00:02Z" },
        },
      ],
    },
  }),
);
assert(
  noReasons.local?.standing[0].collection?.reasons === null,
  "missing collection.reasons must default to null",
);
// 形状不对（缺 result 且缺 prerequisites）要能说出来：不能静默当成一个正常结论。
const brokenCollection = normalizeAgentWorkView(
  workViewPayload({
    local: {
      ...localPayload,
      standing: [
        {
          ...localPayload.standing[0],
          collection: { observed_at: "2026-09-26T08:00:02Z" },
        },
      ],
    },
  }),
);
assert(
  brokenCollection.local?.error !== null,
  "malformed collection must surface an error instead of being dropped",
);
assert(
  withLocal.local?.oneShot[0].execution === "unexecuted",
  "local.one_shot[] was not normalized",
);
assert(
  withLocal.local?.oneShot[0].timeoutSeconds === 600,
  "local.one_shot[].timeout_seconds was not normalized",
);
assert(
  withLocal.local?.localInputs[0].path === "/var/log/app.log",
  "local.local_inputs[] was not normalized",
);
assert(
  withLocal.local?.metricsIntervalSeconds === 15,
  "local.metrics_interval_seconds was not normalized",
);

// 缺键 / null 都得到 null 且**不抛错**：旧网关/旧 agent 没这个字段是正常的。
const noLocal = normalizeAgentWorkView(workViewPayload());
assert(noLocal.local === null, "local 缺键必须得到 null，不能抛错");
const nullLocal = normalizeAgentWorkView(workViewPayload({ local: null }));
assert(nullLocal.local === null, "local: null 必须得到 null，不能抛错");

// local 存在但形状不对：不抛错，`error` 带原因 —— 与「缺失 = null」区分开。
const brokenLocal = normalizeAgentWorkView(
  workViewPayload({ local: { recorded_at: "t", gateway_sequence: "四十二" } }),
);
assert(brokenLocal.local !== null, "坏 local 不应被当成「没上报」");
assert(brokenLocal.local?.error !== null, "坏 local 要带出原因，不能静默");

// --- 3. 工作参数：坏形状要说出来，不当成「没事可采」 ------------------------
const brokenJson = parseWorkSpec("mac-host-metrics");
assert(brokenJson.error !== null, "非 JSON 的 spec 必须报错而不是当空工作");
assert(brokenJson.raw === "mac-host-metrics", "原始串必须保留以便对账");
assert(brokenJson.units.length === 0, "解析失败时不应伪造单元");

const brokenShape = parseWorkSpec(JSON.stringify({ units: [{ unit_id: "x" }] }));
assert(brokenShape.error !== null, "缺字段的 spec 必须报错");

const emptyUnits = parseWorkSpec(JSON.stringify({ units: [] }));
assert(emptyUnits.error === null, "空单元清单本身是合法的");

// --- 3b. v2/v3 工作参数：来源按 kind 强类型，不能按 v1 的 `target` 硬解 ----------------
//
// 现场（Windows agentd 0.76）：网关按能力协商发 v3，`Exporter` 是 `{kind, id, arg?}`，
// 没有 `target`。前端曾把每个来源都当 v1 平铺解，整份工作报
// `missing workSpec.units[0].sources[0].target`，页面看不到任何采集内容。
const windowsV3 = parseWorkSpec(
  JSON.stringify({
    schema_version: "v3",
    units: [
      {
        unit_id: "windows-evtlog-application",
        capability: "collect_logs",
        rule_ref: "",
        requires_privilege: "root",
        sources: [{ kind: "Exporter", id: "win-evtx-application" }],
        sensitivity: {
          impact_scope: "organization",
          exploitability: "high_cost",
          policy_tier: "restricted",
          redaction_groups: [],
        },
      },
      {
        unit_id: "windows-evtlog-logon",
        capability: "collect_logs",
        rule_ref: "",
        requires_privilege: "root",
        sources: [
          {
            kind: "Exporter",
            id: "win-evtx-channel",
            arg: "Security",
            event_filter: { include_event_ids: [4624, 4625] },
          },
        ],
        sensitivity: {
          impact_scope: "organization",
          exploitability: "high_cost",
          policy_tier: "restricted",
          redaction_groups: [],
        },
      },
      {
        unit_id: "windows-host-metrics",
        capability: "collect_metrics",
        rule_ref: "agent_uplink",
        requires_privilege: "none",
        sources: [{ kind: "MetricInterval", interval: "15s" }, { kind: "KafkaCluster" }],
        sensitivity: {
          impact_scope: "organization",
          exploitability: "high_cost",
          policy_tier: "restricted",
          redaction_groups: [],
        },
      },
      {
        unit_id: "windows-sysmon-flow",
        capability: "collect_flows",
        rule_ref: "agent_uplink",
        requires_privilege: "root",
        sources: [
          { kind: "SysmonFlow", target: "Microsoft-Windows-Sysmon/Operational" },
        ],
        sensitivity: {
          impact_scope: "organization",
          exploitability: "high_cost",
          policy_tier: "restricted",
          redaction_groups: [],
        },
      },
      {
        unit_id: "custom-dir",
        capability: "collect_logs",
        rule_ref: "",
        requires_privilege: "root",
        sources: [
          {
            kind: "FileGlob",
            target: "/var/log/app/*.log",
            multiline: "indented",
            suffixes: [".log"],
            exclude_globs: ["/var/log/app/skip.log"],
            drop_if_contains: ["noise"],
          },
        ],
        sensitivity: {
          impact_scope: "organization",
          exploitability: "high_cost",
          policy_tier: "restricted",
          redaction_groups: [],
        },
      },
    ],
  }),
);
assert(windowsV3.error === null, `v3 必须能解析：${windowsV3.error}`);
assert(
  windowsV3.units[0].sources[0].kind === "Exporter" &&
    windowsV3.units[0].sources[0].target === "win-evtx-application",
  "Exporter 的 id 要还原成 v1 口径的 target",
);
assert(
  sourceIsCollectable(windowsV3.units[0], windowsV3.units[0].sources[0]),
  "Windows 事件日志导出器是本机能采的来源，不能标成未接",
);
assert(
  windowsV3.units[1].sources[0].target === "win-evtx-channel:Security",
  "Exporter 的 arg 要拼回 target（id:arg）",
);
assert(
  sourceIsCollectable(windowsV3.units[1], windowsV3.units[1].sources[0]),
  "带通道参数的 win-evtx-channel 也要可采",
);
assert(
  windowsV3.units[2].sources[0].target === "15s" &&
    windowsV3.units[2].sources[1].target === "auto",
  "MetricInterval 取 interval；自探类来源还原成 auto",
);
assert(
  sourceIsCollectable(windowsV3.units[2], windowsV3.units[2].sources[1]),
  "自探类来源要可采",
);
assert(
  sourceIsCollectable(windowsV3.units[3], windowsV3.units[3].sources[0]),
  "SysmonFlow 的来源要可采",
);
assert(
  windowsV3.units[4].sources[0].target === "/var/log/app/*.log" &&
    windowsV3.units[4].sources[0].multiline === "indented" &&
    windowsV3.units[4].sources[0].suffixes?.join(",") === ".log" &&
    windowsV3.units[4].sources[0].excludeGlobs.join(",") === "/var/log/app/skip.log" &&
    windowsV3.units[4].sources[0].dropIfContains.join(",") === "noise",
  "v3 的 FileGlob 字段要与 v1 同形保留",
);
assert(
  sourceText(windowsV3.units[1].sources[0]).startsWith("Exporter win-evtx-channel:Security"),
  "来源文案要能展示 Windows 通道导出器",
);
assert(
  unsupportedSourceCount(windowsV3) === 0,
  "Windows v3 工作里的来源都应是可采的，不能冒出未接",
);

const v2Exporter = parseWorkSpec(
  JSON.stringify({
    schema_version: "v2",
    units: [
      {
        unit_id: "windows-evtlog-application",
        capability: "collect_logs",
        rule_ref: "",
        requires_privilege: "root",
        sources: [{ kind: "Exporter", id: "win-evtx-application" }],
      },
    ],
  }),
);
assert(v2Exporter.error === null, "v2 也必须能解析");
assert(
  v2Exporter.units[0].sources[0].target === "win-evtx-application",
  "v2 Exporter 缺 target 不应报 missing target",
);

const unknownSchema = parseWorkSpec(
  JSON.stringify({ schema_version: "v9", units: [] }),
);
assert(unknownSchema.error !== null, "未知 schema_version 要报错，不能静默当空工作");
const unknownTypedKind = parseWorkSpec(
  JSON.stringify({
    schema_version: "v2",
    units: [
      {
        unit_id: "u",
        capability: "collect_logs",
        rule_ref: "",
        requires_privilege: "none",
        sources: [{ kind: "FutureKind" }],
      },
    ],
  }),
);
assert(unknownTypedKind.error !== null, "v2/v3 里未知来源 kind 要报错");

// --- 4. 漂移三态 ------------------------------------------------------------
assert(
  standingDrift(view.standing[0]) === "never-acked",
  "没有 ack 就是「尚未确认」",
);
assert(
  standingDrift(acked.standing[0]) === "in-sync",
  "版本一致就是已同步",
);
const stale = normalizeAgentWorkView(
  workViewPayload({
    standing: [
      standingPayload({
        plan_version: 5,
        ack: {
          work_id: WORK_ID,
          agent_id: "agent-001",
          work_kind: "Standing",
          plan_version: 4,
          acknowledged_at: "2026-09-23T00:00:02Z",
        },
      }),
    ],
  }),
);
assert(standingDrift(stale.standing[0]) === "stale-ack", "确认旧版本要单独成一态");
assert(
  DRIFT_LABEL["never-acked"].includes("尚未确认"),
  "漂移文案要能让人看懂是什么状态",
);
assert(driftingCount(view.standing) === 1, "漂移计数按「未同步」算");
assert(driftingCount(acked.standing) === 0, "已同步的不算漂移");


// --- 4b. 首次确认宽限期：刚授权不该被当成「尚未确认」（红） --------------------------------
//
// 现场反馈：点完「授权」立刻看到红色「从未确认：Agent 一直没回」，像刚把机器弄坏了。
// 实际是 Agent 每 30 秒才拉一次快照，授权后的几十秒内 ack 必然是 null —— 宽限期内应当中性。
const grantedNow = Date.parse("2026-09-23T00:00:00Z");
const freshGrant = normalizeAgentWorkView(
  workViewPayload({
    standing: [
      standingPayload({
        effective_from: "2026-09-23T00:00:00Z",
        updated_at: "2026-09-23T00:00:00Z",
      }),
    ],
  }),
).standing[0];

assert(
  standingAckState(freshGrant, grantedNow + 5_000) === "awaiting-ack",
  "刚授权 5 秒（还没到 Agent 的 30 秒拉取周期）→ 等待首次确认",
);
assert(
  standingAckState(freshGrant, grantedNow + FIRST_ACK_GRACE_SECONDS * 1000) ===
    "awaiting-ack",
  "宽限期内都是等待首次确认",
);
assert(
  standingAckState(freshGrant, grantedNow + (FIRST_ACK_GRACE_SECONDS + 1) * 1000) ===
    "never-acked",
  "超过宽限期还没回 → 才按真漂移处理",
);
assert(
  ACK_STATE_TONE["awaiting-ack"] === "unknown",
  "等待首次确认是中性色，不是红的",
);
assert(
  !ACK_STATE_LABEL["awaiting-ack"].includes("尚未确认"),
  "等待首次确认的文案不能说成「尚未确认」",
);
assert(
  ACK_STATE_LABEL["awaiting-ack"].includes("30 秒"),
  "文案要说清为什么现在还没有确认（它每 30 秒拉一次）",
);
assert(
  ACK_STATE_LABEL["never-acked"] === DRIFT_LABEL["never-acked"],
  "真漂移的文案仍是原来那句",
);
// 卡片徽标用短文案：整句解释（awaiting-ack 那句特别长）会撑破固定列宽的徽标区。
assert(
  ACK_STATE_BADGE_LABEL["awaiting-ack"] === "等待首次确认",
  "等待首次确认的徽标是短状态词",
);
assert(
  !ACK_STATE_BADGE_LABEL["awaiting-ack"].includes("30 秒"),
  "徽标不塞长解释（解释留给 title / 展开详情）",
);
assert(
  ACK_STATE_BADGE_LABEL["in-sync"] === "已确认",
  "已确认的徽标保持简短",
);
assert(
  ACK_STATE_BADGE_LABEL["never-acked"] === "尚未确认" &&
    ACK_STATE_BADGE_LABEL["stale-ack"] === "确认旧版本",
  "其余确认状态也都有短徽标文案",
);

// 已有 ack 的两种状态不受时间影响
assert(
  standingAckState(acked.standing[0], grantedNow) === "in-sync",
  "版本一致 → 已同步（与时间无关）",
);
const staleWork = normalizeAgentWorkView(
  workViewPayload({
    standing: [
      standingPayload({
        plan_version: 5,
        ack: {
          work_id: WORK_ID,
          agent_id: "agent-001",
          work_kind: "Standing",
          plan_version: 4,
          acknowledged_at: "2026-09-23T00:00:02Z",
        },
      }),
    ],
  }),
).standing[0];
assert(
  standingAckState(staleWork, grantedNow) === "stale-ack",
  "确认了旧版本 → 陈旧确认（与时间无关）",
);

// 摘要在宽限期内不报漂移
const withFreshGrant = normalizeAgentWorkView(
  workViewPayload({
    standing: [
      standingPayload(),
      standingPayload({
        plan_version: 5,
        ack: {
          work_id: WORK_ID,
          agent_id: "agent-001",
          work_kind: "Standing",
          plan_version: 4,
          acknowledged_at: "2026-09-23T00:00:02Z",
        },
      }),
    ],
  }),
).standing;
assert(
  driftingCount(withFreshGrant) === 2,
  "不带时间的老口径：两条都算漂移（Live 脚本仍在用）",
);
assert(
  driftingCountAt(withFreshGrant, grantedNow + 5_000) === 1,
  "带时间的新口径：刚授权那条不算，只有陈旧确认算漂移",
);
assert(
  driftingCountAt(withFreshGrant, grantedNow + (FIRST_ACK_GRACE_SECONDS + 1) * 1000) === 2,
  "宽限期过后两条都算",
);

// --- 5. 派活闸门：模板覆盖 ∩ 面就绪 ----------------------------------------
// 载荷形状照**网关实际返回的**：就绪度按平台分组（曾经在这里写成扁平的 mock，
// 结果线上载荷过不了 normalizer —— mock 必须与真实形状一致，否则白测）。
const catalog = normalizeContentCatalog({
  catalog_version: 3,
  superseded_by: null,
  templates: [
    {
      template_id: "macos-dev",
      machine_class: "MacDev",
      platform: "macos",
      status: "draft",
      family_scope: ["HostMetrics", "StorageHealth", "TrafficInspection"],
      capability_scope: ["collect_logs", "collect_metrics"],
    },
  ],
  readiness: [
    {
      platform: "macos",
      families: [
        {
          family: "HostMetrics",
          active_units: 1,
          parse_ready_units: 1,
          total_units: 1,
          ready: true,
          parse_ready: true,
        },
        {
          family: "StorageHealth",
          active_units: 0,
          parse_ready_units: 0,
          total_units: 1,
          ready: false,
          parse_ready: false,
        },
        // TrafficInspection：**采集就绪但解析未就绪** —— 正是“两个轴分开”要覆盖的那种面：
        // 能派下去把原文拿回来，但记录只会以未归类的原文落地。
        {
          family: "TrafficInspection",
          active_units: 1,
          parse_ready_units: 0,
          total_units: 1,
          ready: true,
          parse_ready: false,
        },
      ],
    },
    { platform: "linux", families: [] },
  ],
});
assert(
  catalog.readiness.length === 3,
  `按平台分组的就绪度要摊平成一面一条，得到 ${catalog.readiness.length}`,
);
assert(
  catalog.readiness.every((entry) => entry.platform !== ""),
  "摊平后每条都要带上所属平台",
);
assert(platformForMachineClass("MacDev") === "macos", "Mac* 属于 macos");
assert(platformForMachineClass("LinuxData") === "linux", "Linux* 属于 linux");
// 类别→平台是**闭合关系**：Mac* → macos，其余 Linux 类别 → linux。`LinuxHost` 是
// 无专有面的通用服务器（`wist-knowledge/templates.toml` 的 `linux-host`），也不能漏。
for (const klass of ["MacDaily", "MacDev"] as const) {
  assert(platformForMachineClass(klass) === "macos", `${klass} 应当属于 macos`);
}
for (const klass of ["LinuxHost", "LinuxCompute", "LinuxData"] as const) {
  assert(platformForMachineClass(klass) === "linux", `${klass} 应当属于 linux`);
}

const grantable = grantableFamilies(catalog, "MacDev");
assert(grantable.length === 2, `只有可采的面可派，得到 ${grantable.length}`);
assert(grantable[0].family === "HostMetrics", "可派的面按面名排序");
assert(grantable[0].activeUnits === 1, "可派面的可采单元数要带出来");
assert(grantable[0].parseReady, "解析就绪要随行带出来");
// 关键：解析不就绪**不**阻止派活 —— 它只是随行携带的一个提示。
assert(
  grantable[1].family === "TrafficInspection" && !grantable[1].parseReady,
  "采集就绪但解析未就绪的面照样可派，且要标明原文未归类",
);

// 可派的面里，已经有常驻工作的那些不当「待授权」摆 —— 同一面会摆成两张卡。
const ungranted = ungrantedFamilies(grantable, [standing]);
assert(
  ungranted.length === 1 && ungranted[0].family === "TrafficInspection",
  `已授权的面要从待授权清单里去掉，得到 ${ungranted.map((entry) => entry.family).join(",")}`,
);
assert(
  ungrantedFamilies(grantable, []).length === 2,
  "一件工作都没有时，可派的面全是待授权",
);
assert(
  ungrantedFamilies(grantable, [{ ...standing, status: "revoked" }]).length === 1,
  "传进来的就是当前生效的那一批；已撤回的面不在其中，自然回到待授权",
);

const blocked = blockedFamilies(catalog, "MacDev");
assert(blocked.length === 1, `不可派的面要列出来，得到 ${blocked.length}`);
assert(
  blocked.every((entry) => entry.reason.includes("active")),
  "不可派原因要说清是没有采集就绪的单元",
);
// 没有模板的机器类别：不是「无可派面」而是「取不到模板」，原因要不一样。
const noTemplate = blockedFamilies(catalog, "LinuxData");
assert(
  noTemplate[0].reason.includes("模板"),
  `缺模板的原因要说清：${noTemplate[0].reason}`,
);

// superseded_by 是「键必须存在、值可为 null」：缺失要抛错，不能静默成 null。
let missingSuperseded: unknown;
try {
  normalizeContentCatalog({ catalog_version: 1, templates: [], readiness: [] });
} catch (error) {
  missingSuperseded = error;
}
assert(missingSuperseded instanceof Error, "缺 superseded_by 必须抛错");

// 就绪度那一组的 platform 是必填：缺了就没法把面归属到某个平台（会静默派错面）。
let missingPlatform: unknown;
try {
  normalizeContentCatalog({
    catalog_version: 1,
    superseded_by: null,
    templates: [],
    readiness: [
      {
        families: [
          {
            family: "HostMetrics",
            active_units: 1,
            parse_ready_units: 1,
            total_units: 1,
            ready: true,
            parse_ready: true,
          },
        ],
      },
    ],
  });
} catch (error) {
  missingPlatform = error;
}
assert(missingPlatform instanceof Error, "缺就绪度组的 platform 必须抛错");

// --- 6. 周期与单元计数 ------------------------------------------------------
const metricsOnly = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_metrics",
        rule_ref: "r",
        requires_privilege: "none",
        sources: [{ kind: "MetricInterval", target: "60s" }],
      },
      {
        unit_id: "b",
        capability: "collect_metrics",
        rule_ref: "r",
        requires_privilege: "none",
        sources: [
          { kind: "MetricInterval", target: "15s" },
          { kind: "FileGlob", target: "/x/*" },
        ],
      },
    ],
  }),
);
assert(
  metricIntervalSeconds(metricsOnly) === 15,
  "指标周期取最密的那一条（要得最急的是下界）",
);
assert(parseIntervalSeconds("5m") === 300, "分钟写法要能解析");
assert(parseIntervalSeconds("15") === null, "没有单位的周期不猜");
assert(parseIntervalSeconds("0s") === null, "非正周期不算有效值");
const counts = specCounts(metricsOnly);
assert(counts.units === 2 && counts.sources === 3, "单元与来源计数要分别给出");

// --- 6b. 来源「可采 / 未接」判据（与 agentd 的 `is_executable_source` 同口径）--
//
// 页面要是把这个判据写歪，就会出现「页面说可采、agent 拿到后报 unsupported」这种
// 没人能发现的矛盾；下面把两侧共同认的几条边界锁住。
assert(isExecutableSource("FileGlob", "/var/log/app.log"), "显式绝对路径可采");
assert(
  isExecutableSource("FileGlob", "/var/log/containers/*.log"),
  "单层 glob 可采（容器日志的选源就是它）",
);
assert(
  !isExecutableSource("FileGlob", "/var/log/**/*.log"),
  "`**` 递归没实现，不算可采",
);
assert(!isExecutableSource("FileGlob", "~/Library/Logs/a.log"), "~ 不展开，不算可采");
assert(isExecutableSource("MetricInterval", "15s"), "指标周期可采");
assert(isExecutableSource("Exporter", "smartctl"), "已知导出器 ID 可采");
assert(isExecutableSource("Exporter", "dmesg:panic"), "已知导出器 + arg 可采");
// W3：内核日志只走 journald。这份词表是契约的手抄件 —— 漏一个 ID，页面就会把
// 「内核与系统」显示成未接，而 agent 那边其实采得到。
assert(
  isExecutableSource("Exporter", "journalctl-kernel"),
  "内核日志导出器可采（与 wist-contracts 的 EXPORTER_IDS 同口径）",
);
assert(!isExecutableSource("Exporter", "last,lastb"), "未知导出器 ID 不算可采");
// 主机流记录：观测哪张网卡是本机事实，`target` 只认空 / `auto`
//（与 wist-contracts 的 `auto_target_only` + `accepts_target` 同口径）。
assert(isExecutableSource("HostFlow", "auto"), "HostFlow + auto 可采");
assert(isExecutableSource("HostFlow", ""), "HostFlow + 空 target 可采（兼容旧网关）");
assert(
  !isExecutableSource("HostFlow", "eth0"),
  "写死网卡名不算可采（平台不知道目标机器的接口名）",
);
// 网卡全流量：与 `HostFlow` 相反 —— 网卡由**下发方**指定（`iface:<name>`）。
// 与 wist-contracts 的 `parse_interface_flow_target` 同口径；漏了这一条，页面会把正在
// 采集的 `InterfaceFlow iface:wt0` 画成「未接 · 未知类型 InterfaceFlow」（2026-12-11 现场）。
assert(isExecutableSource("InterfaceFlow", "iface:wt0"), "iface:wt0 可采");
assert(
  isExecutableSource("InterfaceFlow", "iface:eth0.100"),
  "带 VLAN 后缀的网卡名可采",
);
assert(
  isExecutableSource("InterfaceFlow", "iface:br-1a2b3c4d"),
  "网桥名可采（`-` 是合法字符）",
);
// 边界对齐 `IFNAMSIZ - 1`（15 字节）：15 可、16 不可。
assert(
  isExecutableSource("InterfaceFlow", "iface:abcdefghijklmno"),
  "15 字节的网卡名可采（内核上限）",
);
assert(
  isExecutableSource("InterfaceFlow", "  iface:wt0  "),
  "首尾空白容忍（与契约的 trim 一致）",
);
for (const target of [
  "",
  "   ",
  "wt0",
  "platform",
  "IFACE:wt0",
  "iface:",
  "iface:auto",
  "iface:AUTO",
  "iface:wt 0",
  "iface:wt0/x",
  "iface:abcdefghijklmnop",
]) {
  assert(
    !isExecutableSource("InterfaceFlow", target),
    `InterfaceFlow target ${JSON.stringify(target)} 不算可采（与 parse_interface_flow_target 同口径）`,
  );
}
const ifaceReason = unsupportedSourceReason("InterfaceFlow", "platform") ?? "";
assert(
  ifaceReason.includes("iface:"),
  "InterfaceFlow 写错要给出 `iface:<名>` 的提示",
);
assert(
  !ifaceReason.includes("未知类型"),
  "不能把 InterfaceFlow 当成「未知类型」——那是页面自己没跟上契约的症状",
);
assert(!isExecutableSource("UnifiedLogPredicate", "syspolicyd"), "统一日志谓词还没接");
assert(isExplicitPath("/var/log/app.log"), "绝对路径无通配 = 显式路径");
assert(!isExplicitPath("/var/log/app?.log"), "? 也是通配元字符");
assert(!isExplicitPath("/var/log/app[12].log"), "[ 也是通配元字符");
assert(isGlobPath("/var/log/containers/*.log"), "单层通配 = 文件族 glob");
assert(!isGlobPath("/var/log/**/*.log"), "递归通配不支持");
assert(!isGlobPath("/var/log/app.log"), "显式路径不算 glob");
assert(isFileTarget("/var/log/app.log"), "显式路径是文件目标");
assert(isFileTarget("/var/log/containers/*.log"), "单层 glob 是文件目标");
assert(!isFileTarget("/var/log/**/*.log"), "递归 glob 不是文件目标");
assert(unsupportedSourceReason("FileGlob", "/var/log/app.log") === null, "可采来源不该报原因");
assert(
  (unsupportedSourceReason("FileGlob", "/var/log/**/*.log") ?? "").includes(
    "**",
  ),
  "递归通配要说清原因",
);
assert(
  unsupportedSourceReason("FileGlob", "/var/log/containers/*.log") === null,
  "单层 glob 可采，不该报原因",
);
assert(
  unsupportedSourceReason("Exporter", "smartctl") === null,
  "已知导出器不该报原因",
);
assert(
  (unsupportedSourceReason("Exporter", "last,lastb") ?? "").includes("导出器"),
  "未知导出器要说清原因",
);
assert(
  unsupportedSourceCount(metricsOnly) === 0,
  "上面的 spec 三条来源都可采（两条 MetricInterval + 一条单层 glob）",
);

// `KeyProcessMetrics`：target 是**签名列表**，不是 `auto` / 路径 / 周期。
// 这组边界与 `wist-contracts::parse_key_process_target` 逐条对齐。
assert(isExecutableSource("KeyProcessMetrics", "unit:kafka"), "单元签名可采");
assert(
  isExecutableSource("KeyProcessMetrics", "port:9092|exe:kafka"),
  "多条签名（或语义）可采",
);
assert(
  isExecutableSource("KeyProcessMetrics", "cmdline:app.jar"),
  "命令行签名可采",
);
assert(
  isExecutableSource("KeyProcessMetrics", "cmdline:app:v2.jar"),
  "值里的冒号保留（第一个冒号才是分隔符）",
);
assert(
  isExecutableSource("KeyProcessMetrics", "  unit:kafka | exe:kafka  "),
  "段两端空白容忍",
);
for (const bad of [
  "",
  "auto",
  "kafka",
  "bogus:kafka",
  "Unit:kafka",
  "unit:",
  "unit: kafka",
  "unit:kafka|",
  "cmdline:java -jar",
  "exe:/usr/bin/nginx",
  "port:0",
  "port:65536",
  "port:+9092",
]) {
  assert(
    !isExecutableSource("KeyProcessMetrics", bad),
    `"${bad}" 不合法，页面不能说可采`,
  );
}
assert(
  (unsupportedSourceReason("KeyProcessMetrics", "auto") ?? "").includes(
    "前缀",
  ),
  "`auto` 要说清是缺前缀，而不是笼统的未知类型",
);
assert(
  unsupportedSourceReason("KeyProcessMetrics", "unit:kafka") === null,
  "合法签名不该报原因",
);

// 四个自探域：`target` 只认空或 `auto`（与 contracts 的 `auto_target_only` 同口径）。
// 这里漏掉它们，页面会把本该可采的数据库/消息队列指标标成「未接」。
for (const kind of [
  "KafkaCluster",
  "MysqlInstance",
  "PostgresInstance",
  "DorisCluster",
  // 容器指标：采哪些容器是本机发现的事实（target 只认 auto）。
  "ContainerMetrics",
]) {
  assert(isExecutableSource(kind, "auto"), `${kind} 的 auto 可采`);
  assert(isExecutableSource(kind, ""), `${kind} 的空 target 可采（兼容旧网关）`);
  assert(
    !isExecutableSource(kind, "10.0.0.1:9092"),
    `${kind} 不接受手写地址`,
  );
}
assert(isExecutableSource("ContainerMetrics", " AUTO "), "大小写与空白容忍");
for (const target of ["abc123", "/run/containerd", "docker:abc123"]) {
  assert(
    !isExecutableSource("ContainerMetrics", target),
    `容器指标不接受手写容器/路径：${target}`,
  );
}
assert(
  (unsupportedSourceReason("ContainerMetrics", "/run/containerd") ?? "").includes(
    "auto",
  ),
  "写错 target 要说清只认 auto，而不是笼统的未知类型",
);

// 指标专属来源只在 `collect_metrics` 单元里成立（网关 `is_collectable_source` 同口径）：
// 挂在 `collect_logs` 下页面不能说可采，否则 agent 会把它归成 `collect_not_ready`。
const keyProcessUnit = (capability: string) => ({
  unit_id: "u",
  capability,
  rule_ref: "r",
  requires_privilege: "root",
  sources: [{ kind: "KeyProcessMetrics", target: "unit:kafka" }],
});
const keyProcMetricsSpec = parseWorkSpec(
  JSON.stringify({ units: [keyProcessUnit("collect_metrics")] }),
);
const keyProcLogsSpec = parseWorkSpec(
  JSON.stringify({ units: [keyProcessUnit("collect_logs")] }),
);
assert(
  sourceIsCollectable(
    keyProcMetricsSpec.units[0],
    keyProcMetricsSpec.units[0].sources[0],
  ),
  "指标单元里的关键进程签名可采",
);
assert(
  !sourceIsCollectable(
    keyProcLogsSpec.units[0],
    keyProcLogsSpec.units[0].sources[0],
  ),
  "日志单元里挂指标来源不算可采（能力不对）",
);
assert(
  unsupportedSourceCount(keyProcLogsSpec) === 1,
  "能力不对的来源要计入「采不到」",
);
assert(
  unsupportedSourceCount(keyProcMetricsSpec) === 0,
  "指标单元里的关键进程来源不该被计成「采不到」",
);

// 容器指标同理：`ContainerMetrics` 只属于 `collect_metrics` 单元（网关/agentd 同一判据）。
const containerUnit = (capability: string) => ({
  unit_id: "u",
  capability,
  rule_ref: "r",
  requires_privilege: "root",
  sources: [{ kind: "ContainerMetrics", target: "auto" }],
});
const ctrMetricsSpec = parseWorkSpec(
  JSON.stringify({ units: [containerUnit("collect_metrics")] }),
);
const ctrLogsSpec = parseWorkSpec(
  JSON.stringify({ units: [containerUnit("collect_logs")] }),
);
assert(
  sourceIsCollectable(
    ctrMetricsSpec.units[0],
    ctrMetricsSpec.units[0].sources[0],
  ),
  "指标单元里的容器目标可采",
);
assert(
  !sourceIsCollectable(ctrLogsSpec.units[0], ctrLogsSpec.units[0].sources[0]),
  "日志单元挂容器指标不算可采（容器日志 ∈ ContainerWorkload）",
);
assert(
  unsupportedSourceCount(ctrLogsSpec) === 1,
  "能力不对的容器来源要计入「采不到」",
);

// --- 6c. 「在采的日志文件」= work.json tasks 的来源 --------------------------
//
// 只有可采的 FileGlob 会变成采集文件；指标不是文件，`**` 递归与谓词采不到。
const mixed = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "none",
        sources: [
          { kind: "FileGlob", target: "/var/log/system.log" },
          { kind: "FileGlob", target: "/var/log/system.log.*" },
          { kind: "UnifiedLogPredicate", target: "syspolicyd" },
        ],
      },
      {
        unit_id: "b",
        capability: "collect_metrics",
        rule_ref: "r",
        requires_privilege: "none",
        sources: [{ kind: "MetricInterval", target: "15s" }],
      },
    ],
  }),
);
const collectedFiles = collectedLogFiles(mixed);
assert(
  collectedFiles.length === 2 &&
    collectedFiles.includes("/var/log/system.log") &&
    collectedFiles.includes("/var/log/system.log.*"),
  "可采的 FileGlob（显式路径与单层 glob）都会变成采集文件",
);
assert(
  collectedLogFiles(metricsOnly).length === 1,
  "只有 FileGlob 变成日志文件，MetricInterval 不是文件",
);

// 常驻观测（流面）不能用「采了几个文件」量：流面没有文件，`collectedLogFiles` 恒为空。
const flowOnly = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "linux-host-flow",
        capability: "collect_logs",
        rule_ref: "agent_uplink",
        requires_privilege: "root",
        sources: [{ kind: "HostFlow", target: "auto" }],
      },
      {
        unit_id: "linux-overlay-flow",
        capability: "collect_logs",
        rule_ref: "agent_uplink",
        requires_privilege: "root",
        sources: [{ kind: "InterfaceFlow", target: "iface:wt0" }],
      },
    ],
  }),
);
assert(
  collectedLogFiles(flowOnly).length === 0,
  "流面不是文件：用文件数去量它永远是 0",
);
const flowPlanes = observedFlowPlanes(flowOnly);
assert(flowPlanes.length === 2, "两个流面各占一项（公网面 + 全流量面）");
assert(
  flowPlanes.some((label) => label.includes("wt0")),
  "全流量面要写出网卡名（运维要确认采的是哪张卡）",
);
assert(
  observedFlowPlanes(mixed).length === 0,
  "没有流面的工作不该出现「常驻观测」",
);

// 流面要算成「可采」：否则摘要会多出「1 未接」，现场会去查不存在的故障。
assert(
  unsupportedSourceCount(flowOnly) === 0,
  "两个流面都是可采来源，不能计成未接（2026-12-11 页面显示 1 未接）",
);
assert(
  flowOnly.units.every((unit) =>
    unit.sources.every((source) => sourceIsCollectable(unit, source)),
  ),
  "流面挂在 collect_logs 单元上也算可采（不在 METRICS_ONLY_KINDS 里）",
);

// 同一个面出现两次（多单元重复声明）只显示一次。
const duplicatedFlow = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "agent_uplink",
        requires_privilege: "root",
        sources: [{ kind: "HostFlow", target: "auto" }],
      },
      {
        unit_id: "b",
        capability: "collect_logs",
        rule_ref: "agent_uplink",
        requires_privilege: "root",
        sources: [{ kind: "HostFlow", target: "auto" }],
      },
    ],
  }),
);
assert(
  observedFlowPlanes(duplicatedFlow).length === 1,
  "同一个面出现两次只列一次",
);

// `**` 仍不可采：它不会变成 work.json 里的采集任务。
const recursiveOnly = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "none",
        sources: [{ kind: "FileGlob", target: "/var/log/**/*.log" }],
      },
    ],
  }),
);
assert(
  collectedLogFiles(recursiveOnly).length === 0,
  "递归通配不会变成采集文件",
);

// 选源排除项要能读出来（空则不输出，缺失 = 空数组）。
const withExcludes = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "root",
        sources: [
          {
            kind: "FileGlob",
            target: "/var/log/containers/*.log",
            exclude_globs: ["/var/log/containers/*_kube-system_*.log"],
          },
          { kind: "FileGlob", target: "/var/log/system.log" },
        ],
      },
    ],
  }),
);
assert(
  withExcludes.units[0].sources[0].excludeGlobs.length === 1 &&
    withExcludes.units[0].sources[0].excludeGlobs[0] ===
      "/var/log/containers/*_kube-system_*.log",
  "exclude_globs 要解析成 excludeGlobs",
);
assert(
  withExcludes.units[0].sources[1].excludeGlobs.length === 0,
  "没写 exclude_globs = 空数组",
);
// 页面要把排除项写出来，否则同一个 `*.log` 看起来像“采整个目录”。
assert(
  sourceText(withExcludes.units[0].sources[0]).includes(
    "exclude: /var/log/containers/*_kube-system_*.log",
  ),
  "来源文案要带排除项",
);
assert(
  !sourceText(withExcludes.units[0].sources[1]).includes("exclude:"),
  "没有排除项时不写这一段",
);

// 自定义采集目录：`suffixes` 要能读出来（缺失 = 空数组），并且要出现在来源文案里 ——
// 否则页面上 `/data/logs/myproj` 看起来像“整个目录都采”。
const withSuffixes = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "application-log",
        capability: "collect_logs",
        rule_ref: "agent_uplink",
        requires_privilege: "none",
        sources: [
          { kind: "FileGlob", target: "/data/logs/myproj", suffixes: ["log"] },
          { kind: "FileGlob", target: "/data/logs/plain" },
        ],
      },
    ],
  }),
);
assert(
  withSuffixes.units[0].sources[0].suffixes?.length === 1 &&
    withSuffixes.units[0].sources[0].suffixes?.[0] === "log",
  "suffixes 要解析出来",
);
assert(
  withSuffixes.units[0].sources[1].suffixes?.length === 0,
  "没写 suffixes = 空数组",
);
assert(
  sourceText(withSuffixes.units[0].sources[0]).includes("suffixes: .log"),
  "来源文案要带后缀（带点显示）",
);
assert(
  !sourceText(withSuffixes.units[0].sources[1]).includes("suffixes:"),
  "没有后缀时不写这一段",
);

// W2：容器选源的结构化过滤器（空则不输出，缺失 = 空过滤器）。
const withFilters = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "root",
        sources: [
          {
            kind: "FileGlob",
            target: "/var/log/containers/*.log",
            filters: { namespace_in: ["prod", "kube-system"], pod_not_in: ["debug-pod"] },
          },
          { kind: "FileGlob", target: "/var/log/system.log" },
        ],
      },
    ],
  }),
);
assert(
  withFilters.units[0].sources[0].filters.namespaceIn.join(",") === "prod,kube-system" &&
    withFilters.units[0].sources[0].filters.podNotIn.join(",") === "debug-pod",
  "filters 要解析成 namespaceIn / podNotIn",
);
assert(
  withFilters.units[0].sources[0].filters.nameIn.length === 0 &&
    withFilters.units[0].sources[0].filters.nameNotIn.length === 0,
  "没写名字维度 = 空（不能当成“一个都不采”）",
);
assert(
  withFilters.units[0].sources[1].filters.namespaceIn.length === 0 &&
    withFilters.units[0].sources[1].filters.podNotIn.length === 0,
  "没写 filters = 空过滤器",
);
// 页面上也要写出来：否则看到 `/var/log/containers/*.log` 会以为整个集群都在采。
assert(
  sourceText(withFilters.units[0].sources[0]).includes("ns in [prod, kube-system]") &&
    sourceText(withFilters.units[0].sources[0]).includes("pod not in [debug-pod]"),
  "来源文案要带容器过滤器",
);
assert(
  !sourceText(withFilters.units[0].sources[1]).includes("ns in"),
  "没有过滤器时不写这一段",
);

// 只给一半也要能解：另一侧默认空。
const halfFilters = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "root",
        sources: [
          {
            kind: "FileGlob",
            target: "/var/log/containers/*.log",
            filters: { namespace_in: ["prod"] },
          },
        ],
      },
    ],
  }),
);
assert(
  halfFilters.error === undefined || halfFilters.error === null,
  `半不给的 filters 不应报错：${halfFilters.error}`,
);
assert(
  halfFilters.units[0].sources[0].filters.namespaceIn.join(",") === "prod" &&
    halfFilters.units[0].sources[0].filters.podNotIn.length === 0,
  "缺失的那一侧 = 空",
);

// 形态不对 = 契约漂移，不能静默变成“空过滤器”（那会让页面以为选好了）。
const badFilters = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "root",
        sources: [
          { kind: "FileGlob", target: "/var/log/containers/*.log", filters: "prod" },
        ],
      },
    ],
  }),
);
assert(
  !badFilters.error === false,
  "filters 不是对象时必须报错（不能静默当空）",
);

// 选择层文案：排除项与过滤器同时出现时都能写出来（目录页与派活页共用）。
assert(
  selectionText({
    excludeGlobs: ["/var/log/containers/*_kube-system_*.log"],
    filters: { namespaceIn: ["prod"], podNotIn: ["debug-pod"], nameIn: [], nameNotIn: [] },
  }) ===
    "exclude: /var/log/containers/*_kube-system_*.log; ns in [prod]; pod not in [debug-pod]",
  "选择层文案要同时覆盖排除项与过滤器",
);
assert(
  selectionText({
    excludeGlobs: [],
    filters: { namespaceIn: [], podNotIn: [], nameIn: [], nameNotIn: [] },
  }) === "",
  "什么都没选 = 空串（不污染来源行）",
);

// M1.5：容器名维度（k8s 文件名第三段 / Docker config.v2.json 的 Name）也要解析与展示。
const namedFilters = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "root",
        sources: [
          {
            kind: "FileGlob",
            target: "/var/lib/docker/containers/*/*-json.log*",
            filters: { name_in: ["mysql"], name_not_in: ["fluent-bit"] },
          },
        ],
      },
    ],
  }),
);
assert(
  namedFilters.units[0].sources[0].filters.nameIn.join(",") === "mysql" &&
    namedFilters.units[0].sources[0].filters.nameNotIn.join(",") === "fluent-bit",
  "filters 要解析成 nameIn / nameNotIn",
);
assert(
  namedFilters.units[0].sources[0].filters.namespaceIn.length === 0 &&
    namedFilters.units[0].sources[0].filters.podNotIn.length === 0,
  "只用名字维度时，k8s 两个维度为空（不报错）",
);
assert(
  sourceText(namedFilters.units[0].sources[0]).includes("container in [mysql]") &&
    sourceText(namedFilters.units[0].sources[0]).includes("container not in [fluent-bit]"),
  "来源文案要带容器名过滤器",
);
assert(
  selectionText({
    excludeGlobs: [],
    filters: { namespaceIn: [], podNotIn: [], nameIn: ["mysql"], nameNotIn: [] },
  }) === "container in [mysql]",
  "选择层文案要覆盖容器名维度",
);

// W4：噪音行丢弃 + 读法（空则不输出，缺失 = 空数组 / `none`）。
const withDrop = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "root",
        sources: [
          {
            kind: "FileGlob",
            target: "/var/log/auth.log",
            multiline: "none",
            drop_if_contains: ["pam_unix(cron:session)", "systemd-logind"],
          },
          {
            kind: "FileGlob",
            target: "/var/log/postgresql/postgresql-2026-10-24.csv",
            multiline: "postgres_csv",
          },
        ],
      },
    ],
  }),
);
assert(
  withDrop.units[0].sources[0].dropIfContains.join(",") ===
    "pam_unix(cron:session),systemd-logind",
  "drop_if_contains 要解析成 dropIfContains",
);
assert(
  withDrop.units[0].sources[1].dropIfContains.length === 0,
  "没写 drop_if_contains = 空数组",
);
assert(
  sourceText(withDrop.units[0].sources[0]).includes(
    "drop: pam_unix(cron:session), systemd-logind",
  ),
  "来源文案要带噪音行丢弃",
);
assert(
  !sourceText(withDrop.units[0].sources[1]).includes("drop:"),
  "没有噪音行丢弃时不写这一段",
);
assert(
  withDrop.units[0].sources[1].multiline === "postgres_csv",
  "multiline 要透传（新读法在派活页也要可见）",
);
assert(
  sourceText(withDrop.units[0].sources[1]).includes("read: postgres_csv"),
  "来源文案要带非默认读法",
);
assert(
  selectionText({
    excludeGlobs: [],
    filters: { namespaceIn: [], podNotIn: [], nameIn: [], nameNotIn: [] },
    dropIfContains: ["noise"],
  }) === "drop: noise",
  "选择层文案要覆盖噪音行丢弃",
);

// 形态不对 = 契约漂移，不能静默变成“不丢”。
const badDrop = parseWorkSpec(
  JSON.stringify({
    units: [
      {
        unit_id: "a",
        capability: "collect_logs",
        rule_ref: "r",
        requires_privilege: "root",
        sources: [
          { kind: "FileGlob", target: "/var/log/auth.log", drop_if_contains: "noise" },
        ],
      },
    ],
  }),
);
assert(
  !badDrop.error === false,
  "drop_if_contains 不是数组时必须报错（不能静默当空）",
);

// --- 7. 授权/暂停/恢复/撤回的请求形状 --------------------------------------
recorded = [];
responder = () =>
  Response.json({
    work_id: WORK_ID,
    agent_id: "agent-001",
    work_kind: "Standing",
    status: "accepted",
    plan_version: 3,
    created_at: "2026-09-23T00:00:03Z",
  });

const receipt = await grantStandingWork("agent-001", { family: "HostMetrics" });
assert(receipt.planVersion === 3, "receipt.plan_version was not normalized");
assert(recorded[0].url === "/api/v1/admin/agents/agent-001/work", "grant path");
assert(recorded[0].method === "POST", "grant must be POST");
const grantBody = JSON.parse(recorded[0].body);
assert(grantBody.work_kind === "Standing", "grant must declare work_kind");
assert(grantBody.family === "HostMetrics", "grant must carry the family");
assert(grantBody.spec === "", "留空的 spec 用空串（由网关按事实展开）");
assert(
  grantBody.plan_version === undefined,
  "不给版本时不能塞一个 null 上去（网关按「不指定」处理）",
);

recorded = [];
await grantStandingWork("agent-001", { family: "HostMetrics", spec: "mac-host-metrics", planVersion: 4 });
const explicitBody = JSON.parse(recorded[0].body);
assert(explicitBody.spec === "mac-host-metrics", "手写 spec 要原样发出");
assert(explicitBody.plan_version === 4, "指定版本要发过去");

// 全部授权：网关只有「一份工作一个请求」的接口，所以前端**串行逐面** POST；
// 单份失败**不中断**其余 —— 成功与失败都要带回来，页面才说得清哪一份没成。
recorded = [];
let bulkCall = 0;
responder = () => {
  bulkCall += 1;
  // 第二面（RebootPower）失败：模板不含此面，网关回 409。
  if (bulkCall === 2) {
    return new Response("template does not contain RebootPower", {
      status: 409,
    });
  }
  return Response.json({
    work_id: `work-agent-001-${bulkCall}`,
    agent_id: "agent-001",
    work_kind: "Standing",
    status: "accepted",
    plan_version: 2 + bulkCall,
    created_at: "2026-09-23T00:00:03Z",
  });
};
const bulk = await grantStandingWorkAll("agent-001", [
  "HostMetrics",
  "RebootPower",
  "SoftwareChange",
]);
assert(
  recorded.length === 3,
  `三面都要提交（失败那面之后必须继续），实际 ${recorded.length}`,
);
assert(
  recorded.every(
    (entry) =>
      entry.method === "POST" &&
      entry.url === "/api/v1/admin/agents/agent-001/work",
  ),
  "全部授权走的还是逐面 POST /work（没有批量端点）",
);
assert(
  recorded
    .map((entry) => JSON.parse(entry.body).family)
    .join(",") === "HostMetrics,RebootPower,SoftwareChange",
  "按传入顺序串行提交",
);
assert(
  recorded.every((entry) => JSON.parse(entry.body).work_kind === "Standing"),
  "每一面都要声明 work_kind",
);
assert(bulk.granted.length === 2, `成功两份，实际 ${bulk.granted.length}`);
assert(
  bulk.granted[0].workId === "work-agent-001-1" &&
    bulk.granted[0].planVersion === 3,
  "成功项要带回 work id 与期望版本（页面据此说话）",
);
assert(
  bulk.failed.length === 1 && bulk.failed[0].family === "RebootPower",
  `失败的是 RebootPower：${JSON.stringify(bulk.failed)}`,
);
assert(
  bulk.failed[0].message.includes("409") &&
    bulk.failed[0].message.includes("does not contain"),
  `失败原因要带状态码与后端正文：${bulk.failed[0].message}`,
);

recorded = [];
await grantOneShotWork("agent-001", {
  action: "upgrade",
  spec: "0.1.4",
  deadlineAt: "2026-09-24T00:00:00Z",
  timeoutSeconds: 600,
});
const oneShotBody = JSON.parse(recorded[0].body);
assert(oneShotBody.work_kind === "OneShot", "one-shot must declare its kind");
assert(oneShotBody.action === "upgrade", "one-shot must carry the action");
assert(oneShotBody.deadline_at === "2026-09-24T00:00:00Z", "one-shot must carry the deadline");
assert(oneShotBody.timeout_seconds === 600, "one-shot must carry the budget");
assert(
  oneShotBody.scheduled_at === undefined,
  "不给计划开始时间时不要发这个字段（网关按「立即」处理）",
);

recorded = [];
await pauseWork("agent-001", WORK_ID);
assert(
  recorded[0].url === `/api/v1/admin/agents/agent-001/work/${WORK_ID}/pause`,
  `pause path: ${recorded[0].url}`,
);
assert(recorded[0].method === "POST", "pause must be POST");

recorded = [];
await resumeWork("agent-001", WORK_ID);
assert(recorded[0].url.endsWith("/resume"), "resume path");

recorded = [];
await revokeWork("agent-001", "work/weird id", "不再需要");
assert(
  recorded[0].url === "/api/v1/admin/agents/agent-001/work/work%2Fweird%20id/revoke",
  `work_id must be URI-encoded: ${recorded[0].url}`,
);
assert(
  JSON.parse(recorded[0].body).reason_code === "不再需要",
  "撤回原因要带上",
);

recorded = [];
// 归档判定的响应是 `AgentClassification`（注意 `suggestion_id` / `note` 这两个可空字段
// 在网关响应里**总是存在**，值可为 null —— 与「键缺失」是两回事）。
responder = () =>
  Response.json({
    agent_id: "agent-001",
    machine_class: "MacDev",
    suggestion_id: null,
    note: null,
    decided_by: "admin",
    decided_at: "2026-09-23T00:00:04Z",
  });
const classification = await classifyAgentPurpose("agent-001", {
  machineClass: "MacDev",
});
assert(
  classification.machineClass === "MacDev",
  "classification was not normalized",
);
assert(classification.note === null, "null note must stay null");
assert(
  recorded[0].url === "/api/v1/admin/agents/agent-001/classification",
  "classification path",
);
const classifyBody = JSON.parse(recorded[0].body);
assert(classifyBody.machine_class === "MacDev", "classification must carry the class");
assert(
  classifyBody.suggestion_id === undefined && classifyBody.note === undefined,
  "可选项留空时不要发空字段",
);

// 采纳建议时要带上 suggestion_id（网关据此记「哪一次建议被采纳了」）。
recorded = [];
await classifyAgentPurpose("agent-001", {
  machineClass: "MacDev",
  suggestionId: "sug-1",
  note: "采纳建议",
});
const adoptedBody = JSON.parse(recorded[0].body);
assert(adoptedBody.suggestion_id === "sug-1", "采纳建议要带 suggestion_id");
assert(adoptedBody.note === "采纳建议", "备注要带上");

// --- 8. 错误与闭合取值 ------------------------------------------------------
assert(oneShotStatusLabel("dispatched") === "已派发", "一次性工作状态要有中文口径");
assert(oneShotStatusLabel("wat") === "wat", "认不出的状态原样露出，不编造");

responder = () => new Response("one-shot work is not interruptible", { status: 409 });
let conflict: unknown;
try {
  await pauseWork("agent-001", WORK_ID);
} catch (error) {
  conflict = error;
}
assert(conflict instanceof ApiError, "409 must surface as ApiError");
assert((conflict as ApiError).status === 409, "409 status must be preserved");
assert(
  /not interruptible/.test((conflict as ApiError).detail ?? ""),
  "409 正文要保留（页面靠它说清为什么不能暂停）",
);

responder = () =>
  Response.json(workViewPayload({ standing: [standingPayload({ status: "冻结" })] }));
let badStatus: unknown;
try {
  await fetchAgentWork("agent-001");
} catch (error) {
  badStatus = error;
}
assert(badStatus instanceof Error, "未知的常驻工作状态必须抛错");

responder = () =>
  Response.json({
    work_id: "w",
    agent_id: "a",
    work_kind: "Whatever",
    status: "accepted",
    plan_version: 1,
    created_at: "t",
  });
let badKind: unknown;
try {
  normalizeWorkReceipt({
    work_id: "w",
    agent_id: "a",
    work_kind: "Whatever",
    status: "accepted",
    plan_version: 1,
    created_at: "t",
  });
} catch (error) {
  badKind = error;
}
assert(badKind instanceof Error, "未知的工作类型必须抛错");

// 内容目录：未装载时网关回 503，页面靠它区分「未装载」与「加载失败」。
responder = () => new Response("content not loaded", { status: 503 });
let unavailable: unknown;
try {
  await fetchContentCatalog();
} catch (error) {
  unavailable = error;
}
assert(unavailable instanceof ApiError, "503 must surface as ApiError");
assert((unavailable as ApiError).status === 503, "503 status must be preserved");

// --- 9. 本机自报并进工作卡之后留下的两条判据 --------------------------------
// 同一路径被两份工作声明 = agentd 会把它 tail 两遍。原先这件事靠一张汇总表看出来，
// 汇总表并进各卡的「在采文件」行之后就只剩这个判据，所以它必须准。
const fileSource = (target: string) => ({
  kind: "FileGlob",
  target,
  multiline: "none",
});
const sharedSpec = JSON.stringify({
  units: [
    {
      unit_id: "u1",
      capability: "collect_logs",
      rule_ref: "",
      requires_privilege: "none",
      sources: [fileSource("/var/log/shared.log"), fileSource("/var/log/only-a.log")],
    },
  ],
});
const singleSpec = JSON.stringify({
  units: [
    {
      unit_id: "u2",
      capability: "collect_logs",
      rule_ref: "",
      requires_privilege: "none",
      sources: [fileSource("/var/log/shared.log")],
    },
  ],
});
const asWork = (family: string, raw: string) =>
  ({
    workId: `work-${family}`,
    family,
    spec: parseWorkSpec(raw),
  }) as unknown as StandingWork;

const sharedPaths = duplicatedCollectedPaths([
  asWork("A", sharedSpec),
  asWork("B", singleSpec),
]);
assert(
  sharedPaths.get("/var/log/shared.log")?.join(",") === "A,B",
  `两份工作采同一路径必须报出来：${JSON.stringify([...sharedPaths])}`,
);
assert(!sharedPaths.has("/var/log/only-a.log"), "只被一份工作采的路径不算重复");
assert(
  duplicatedCollectedPaths([asWork("A", sharedSpec)]).size === 0,
  "只有一份工作时没有重复",
);
assert(
  duplicatedCollectedPaths([
    asWork("A", sharedSpec),
    asWork("A", sharedSpec),
  ]).size === 0,
  "同一个面不把自己算成两遍（否则每张卡都会自称重复采集）",
);

// 本机执行阶段：网关只知道「已派发/已接受」，阶段是 agent 侧才有的词，要给出中文口径。
assert(localExecutionLabel("unexecuted") === "未开始", "本机执行阶段要有中文口径");
assert(localExecutionLabel("executed") === "已执行", "本机执行阶段要有中文口径");
assert(localExecutionLabel("wat") === "wat", "认不出的阶段原样露出，不编造");

// 按主机配置的面（`ApplicationLog`）：知识库里没有单元、也不在任何模板的组成里，
// 但它**可以受权** —— 授权时由网关按这台机器「采集目录」页的配置物化。
// 前端的可派清单要把它带上，否则页面上永远没有这个入口。
const hostCatalog = normalizeContentCatalog({
  catalog_version: 3,
  superseded_by: null,
  families: [
    {
      id: "ApplicationLog",
      platforms: ["linux", "macos"],
      host_configured: true,
      semantics_version: 1,
      name_zh: "应用日志",
      name_en: "Application logs",
      summary_zh: "",
      summary_en: "",
    },
    {
      id: "ApplicationMetrics",
      platforms: ["linux", "macos"],
      host_configured: true,
      semantics_version: 1,
      name_zh: "应用指标",
      name_en: "Application metrics",
      summary_zh: "",
      summary_en: "",
    },
  ],
  templates: [
    {
      template_id: "macos-dev",
      machine_class: "MacDev",
      platform: "macos",
      status: "draft",
      family_scope: ["HostMetrics"],
      capability_scope: ["collect_logs"],
    },
  ],
  readiness: [
    {
      platform: "macos",
      families: [
        {
          family: "HostMetrics",
          active_units: 1,
          parse_ready_units: 1,
          total_units: 1,
          ready: true,
          parse_ready: true,
        },
      ],
    },
    { platform: "linux", families: [] },
  ],
});
const hostGrantable = grantableFamilies(hostCatalog, "MacDev");
assert(
  hostGrantable.some((entry) => entry.family === "ApplicationLog"),
  `按主机配置的面要进可派清单，得到 ${hostGrantable.map((entry) => entry.family).join(",")}`,
);
assert(
  hostGrantable.some((entry) => entry.family === "ApplicationMetrics"),
  "应用指标也是按主机配置的面，应在可派清单里",
);
for (const family of ["ApplicationLog", "ApplicationMetrics"]) {
  const hostEntry = hostGrantable.find((entry) => entry.family === family);
  assert(hostEntry?.hostConfigured === true, `${family} 要标明按主机配置（页面据此换文案）`);
  assert(
    hostEntry?.activeUnits === 0 && hostEntry?.totalUnits === 0,
    "这类面没有知识库单元，不能用单元数表示",
  );
  assert(
    blockedFamilies(hostCatalog, "MacDev").every(
      (entry) => entry.family !== family,
    ),
    "按主机配置的面不是「采集未就绪」，不该出现在阻塞清单里",
  );
}

// --- 10. 「本机没有这个路径」不是采集失败 -------------------------------
// 采集目录是跳发行版的：Ubuntu 上没有 `/var/log/secure` / `/var/log/sudo.log` 这些 RHEL 路径。
// agentd 把这类来源报成 `missing_input` 但面级**不算失败**；页面也不能把那条路径
// 写进「采集结果」的毛病行 —— 否则就是绿徒标配红字，运维还得自己去分辨。
const collectionOf = (overrides: Record<string, unknown>) =>
  ({
    prerequisites: "ready",
    result: "success",
    reasons: [],
    observedAt: "2026-12-08T00:00:00Z",
    ...overrides,
  }) as Parameters<typeof collectionDetailText>[0];
const absentSecure = {
  kind: "missing_input",
  subject: "/var/log/secure",
  detail: "本机没有这个路径（不适用；不是采集故障）",
};
assert(
  collectionDetailText(collectionOf({ reasons: [absentSecure] })) === "",
  "面级成功时，本机缺的路径不进「采集结果」的毛病行",
);
assert(
  collectionDetailText(
    collectionOf({ result: "partial", reasons: [absentSecure] }),
  ).includes("/var/log/secure"),
  "面级真的没采全时，缺的路径仍要写出来（它就是失败的解释）",
);
assert(
  collectionDetailText(collectionOf({ reasons: null })) === "",
  "旧 agentd（没有 reasons）时原因文本为空",
);

// 「本机无此路径」单独一条就够，且面级没坏时不能混进原因行。
assert(
  collectionAbsentPaths(collectionOf({ reasons: [absentSecure] })).join("|") ===
    "/var/log/secure",
  "面级成功时，缺的路径要能被单独列出来（卡片「本机无此路径」那行）",
);
assert(
  collectionAbsentPaths(
    collectionOf({ result: "pending", reasons: [absentSecure] }),
  ).join("|") === "/var/log/secure",
  "全部来源都不存在（pending）时，也要说清是哪一条",
);
assert(
  collectionAbsentPaths(
    collectionOf({ result: "partial", reasons: [absentSecure] }),
  ).length === 0,
  "面级真没采全时不走这条 —— 原因行会把它当作失败解释一起列出",
);
assert(
  collectionAbsentPaths(collectionOf({ reasons: null })).length === 0,
  "旧 agentd 没有结构化原因，不能凭空造出“不适用”清单",
);

console.log(
  "agent work contract ok: request shapes + spec parsing (fail loud) + drift三态 + grant gate + 全部授权串行/部分失败 + closed sets + 503/409 + 本机工作 local + 缺路径不算失败",
);

// --- N. Linux 模板合并后，历史类别要能回退到平台基线模板 ------------------
// 知识库把 linux-compute / linux-data 合成了一份 `linux-host`，而库里还有机器被判成
// 那两个类别。不回退的话页面会显示“当前没有任何可采的采集面”，而网关其实照常能派活。
const mergedLinuxCatalog = normalizeContentCatalog({
  catalog_version: 31,
  superseded_by: null,
  templates: [
    {
      template_id: "linux-host",
      machine_class: "LinuxHost",
      platform: "linux",
      status: "draft",
      family_scope: ["HostMetrics"],
      capability_scope: ["collect_metrics"],
    },
  ],
  readiness: [
    {
      platform: "linux",
      families: [
        {
          family: "HostMetrics",
          active_units: 1,
          parse_ready_units: 1,
          total_units: 1,
          ready: true,
          parse_ready: true,
        },
      ],
    },
  ],
});
for (const legacy of ["LinuxHost", "LinuxCompute", "LinuxData"] as const) {
  const families = grantableFamilies(mergedLinuxCatalog, legacy);
  assert(
    families.length === 1 && families[0].family === "HostMetrics",
    `${legacy} 要回退到 linux-host 模板，得到 ${families.map((entry) => entry.family).join(",")}`,
  );
  assert(
    !blockedFamilies(mergedLinuxCatalog, legacy).some(
      (entry) => entry.family === "-",
    ),
    `${legacy} 不该被当成“没有模板”整面阻止`,
  );
}
// 精确命中优先：内容里**真有**该类别模板时（旧版知识库）仍按它走，不被回退吃掉。
assert(
  grantableFamilies(catalog, "MacDev").length === 2,
  "macOS 仍按具体类别取模板",
);

// macOS 也合并成一份模板后：历史 `MacDev` 必须回退到 `macos`（否则它看不到任何面）。
const mergedMacCatalog = normalizeContentCatalog({
  catalog_version: 31,
  superseded_by: null,
  templates: [
    {
      template_id: "macos",
      machine_class: "MacDaily",
      platform: "macos",
      status: "draft",
      family_scope: ["HostMetrics"],
      capability_scope: ["collect_metrics"],
    },
  ],
  readiness: [
    {
      platform: "macos",
      families: [
        {
          family: "HostMetrics",
          active_units: 1,
          parse_ready_units: 1,
          total_units: 1,
          ready: true,
          parse_ready: true,
        },
      ],
    },
  ],
});
for (const legacy of ["MacDaily", "MacDev"] as const) {
  const families = grantableFamilies(mergedMacCatalog, legacy);
  assert(
    families.length === 1 && families[0].family === "HostMetrics",
    `${legacy} 要回退到 macos 模板，得到 ${families.map((entry) => entry.family).join(",")}`,
  );
}

// 平台基线类别：页面在「有事实但类别行还没落库」时靠它兜底。
assert(
  baselineClassForPlatform("linux") === "LinuxHost",
  "linux 基线是 LinuxHost（与网关 baseline_machine_class 同口径）",
);
assert(
  baselineClassForPlatform("macos") === "MacDaily",
  "macos 基线是 MacDaily",
);

// 生效类别 = 分类行优先，没分类行就用平台事实兜底（网关 `effective_machine_class` 同口径）。
// 现场撞的是反例：把“没分类行”当成“没上报”，可派面全被藏起来。
for (const [machineClass, platform, want] of [
  ["LinuxData", "linux", "LinuxData"],
  ["MacDev", "macos", "MacDev"],
  // 分类行与已观测平台矛盾：信事实（网关也只看“类别的平台是不是当前平台”）。
  ["MacDev", "linux", "LinuxHost"],
  ["LinuxHost", "macos", "MacDaily"],
  // 没平台事实（旧上报 / 平台不受支持）：旧分类行仍然可用。
  ["LinuxData", null, "LinuxData"],
  ["LinuxData", "freebsd", "LinuxData"],
  [null, "linux", "LinuxHost"],
  [null, "macos", "MacDaily"],
  [undefined, "linux", "LinuxHost"],
  [null, "freebsd", null],
  [null, null, null],
  [null, "", null],
] as const) {
  assert(
    effectiveMachineClassForHost(machineClass, platform) === want,
    `生效类别：class=${machineClass} platform=${platform} → ${want}`,
  );
}

// --- D6/D4：授权来源、规格来源与选中依据（旧网关缺字段时回退） -----------------
const withOrigins = normalizeAgentWorkView(
  workViewPayload({
    standing: [
      standingPayload({
        grant_origin: "auto_baseline",
        spec_origin: "host_config",
        selection_basis: {
          mode: "template",
          catalog_version: 39,
          catalog_origin: "Gateway",
          template_id: "linux-daily",
          template_version: 18,
          facts_used: [
            { source: "resource", key: "container", value: "postgres" },
          ],
          selected_units: ["linux-db-service", "application-log-myproj"],
          selected_unit_origins: [
            { unit_id: "linux-db-service", origin: "curated" },
            { unit_id: "application-log-myproj", origin: "host_config" },
          ],
          excluded_units: [
            { unit_id: "linux-watch-flow", reason_code: "match_unsatisfied", condition: "installed:nginx" },
          ],
          selected_targets: ["postgres"],
          excluded_targets: [
            { target: "debug", reason_code: "match_unsatisfied", condition: "filters:name_not_in" },
          ],
          required_privileges: ["root"],
          decided_by: "admin",
          decided_at: "2026-12-19T00:00:00Z",
        },
      }),
    ],
  }),
);
const withOriginsWork = withOrigins.standing[0];
assert(
  withOriginsWork.grantOrigin === "auto_baseline",
  "grant_origin was not normalized",
);
assert(
  withOriginsWork.specOrigin === "host_config",
  "spec_origin was not normalized",
);
assert(
  withOriginsWork.selectionBasis?.selectedTargets[0] === "postgres",
  "selection_basis.selected_targets was not normalized",
);
assert(
  withOriginsWork.selectionBasis?.excludedTargets[0]?.condition === "filters:name_not_in",
  "selection_basis.excluded_targets was not normalized",
);
assert(
  withOriginsWork.selectionBasis?.excludedUnits[0]?.unitId === "linux-watch-flow",
  "selection_basis.excluded_units was not normalized",
);
assert(
  withOriginsWork.selectionBasis?.selectedUnitOrigins[0]?.unitId === "linux-db-service" &&
    withOriginsWork.selectionBasis?.selectedUnitOrigins[0]?.origin === "curated" &&
    withOriginsWork.selectionBasis?.selectedUnitOrigins[1]?.origin === "host_config",
  "selection_basis.selected_unit_origins was not normalized",
);

// 旧网关：没有新字段时从 updated_by 推断授权来源，缺失的选中依据保持 null。
const legacyWork = normalizeAgentWorkView(workViewPayload()).standing[0];
assert(
  legacyWork.grantOrigin === "admin" &&
    legacyWork.specOrigin === "curated" &&
    legacyWork.selectionBasis === null,
  "legacy payload fallback broken",
);
