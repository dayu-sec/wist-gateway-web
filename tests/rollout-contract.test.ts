import {
  ApiError,
  advanceRolloutPlan,
  approveRolloutPlan,
  cancelRolloutPlan,
  createRolloutPlan,
  fetchRolloutPlan,
  fetchRolloutPlans,
  jsonUpgradeSpec,
  normalizeRolloutPlan,
  normalizeRolloutPlanDetail,
  parseUpgradeSpec,
  retryRolloutPlan,
  setAdminApiToken,
} from "../src/api/admin";
import {
  LATEST_PLAN_LIMIT,
  PHASE_COUNTS,
  PLAN_STATUS_FILTERS,
  PLAN_TIME_RANGES,
  advanceRuleLabel,
  availablePhaseCounts,
  countEntries,
  currentPhase,
  entryStatusLabel,
  entryStatusTone,
  filterRolloutPlans,
  latestPlans,
  matchesPlanStatus,
  matchesPlanTimeRange,
  phaseIncompleteCount,
  phaseScaleLabel,
  phaseSettled,
  phaseStatusLabel,
  planPhases,
  planStatusLabel,
  planStatusTone,
  planTargetCount,
  startOfWeek,
  timeRangeBounds,
} from "@dayu-sec/wist-web-core/release";
import {
  resolveHostVersionFilter,
  selectUpgradeTargets,
} from "../src/components/agentUpgradeTargets";
import { rolloutActionLabel } from "../src/components/rolloutActionNotice";

// 契约测试：管理面「灰度发布计划」（模型 `Control.Rollout` 的列表/创建/批准/推进/查看）。
//
// 后端把计划当成**编排层**：`spec` 是不透明 JSON 字符串、阶段以数组随计划返回、逐目标
// 条目靠 agentd 上报回填。这里锁住四件最容易漂移的事：
//   1. 请求形状：路径、方法、Bearer、body 字段名（`target_ids`/`advance_rule`/`plan_id`）；
//   2. `spec` 的拼/解：空的可选字段不能写成 ""，坏 JSON 要能被页面说出来；
//   3. 阶段与条目的派生：目标计数去重、是否全部了结、当前阶段；
//   4. 状态口径与闭合兜底：认不出的状态原样露出、404 透出 ApiError。
//
// Usage: npm run test:rollout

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

const PLAN_ID = "plan-abc123def456";

function phasePayload(overrides: Record<string, unknown> = {}) {
  return {
    phase_index: 1,
    target_ids: ["agent-canary"],
    advance_rule: "manual",
    status: "pending",
    ...overrides,
  };
}

function planPayload(overrides: Record<string, unknown> = {}) {
  return {
    plan_id: PLAN_ID,
    action: "upgrade",
    spec: JSON.stringify({
      target_version: "0.1.4",
      package_url: "https://mirror/wist-agentd.tar.gz",
    }),
    deadline_at: "2026-10-01T00:00:00Z",
    timeout_seconds: 600,
    phases: [
      phasePayload({ phase_index: 1, target_ids: ["agent-canary"] }),
      phasePayload({
        phase_index: 2,
        target_ids: ["agent-b", "agent-c"],
        advance_rule: "success_rate:80",
      }),
    ],
    batch_size: 1,
    current_phase: 1,
    status: "rolling",
    created_by: "admin",
    created_at: "2026-09-25T00:00:00Z",
    approved_by: "admin",
    approved_at: "2026-09-25T00:01:00Z",
    ...overrides,
  };
}

// --- 1. 列表：路径 + 规范化 + 阶段数组 --------------------------------------
recorded = [];
responder = () => Response.json([planPayload()]);

const plans = await fetchRolloutPlans();
assert(recorded[0].url === "/api/v1/admin/rollout-plans", "list path");
assert(recorded[0].method === "GET", "list must be GET");
assert(
  recorded[0].authorization === "Bearer admin-token-under-test",
  "list must send the admin bearer",
);
assert(plans.length === 1, "list must return the plans");
const plan = plans[0];
assert(plan.planId === PLAN_ID, "plan_id was not normalized");
assert(plan.currentPhase === 1, "current_phase was not normalized");
assert(plan.batchSize === 1, "batch_size was not normalized");
assert(plan.phases.length === 2, "phases must carry through");
assert(plan.phases[1].phaseIndex === 2, "phase_index was not normalized");
assert(
  plan.phases[1].advanceRule === "success_rate:80",
  "advance_rule was not normalized",
);
assert(
  plan.phases[1].targetIds.length === 2 &&
    plan.phases[1].targetIds[1] === "agent-c",
  "target_ids were not normalized",
);
assert(plan.approvedBy === "admin", "approved_by was not normalized");

// 目标计数按阶段去重（同一目标只属于一个阶段，但视图仍要防重）。
assert(planTargetCount(plan) === 3, "plan target count must de-duplicate");

// --- 2. 详情：路径编码 + 条目 ------------------------------------------------
recorded = [];
responder = () =>
  Response.json({
    plan: planPayload(),
    entries: [
      {
        target_id: "agent-canary",
        work_id: "work-plan-abc-agent-canary",
        status: "succeeded",
        detail: "",
        updated_at: "2026-09-25T00:02:00Z",
      },
      {
        target_id: "agent-b",
        work_id: null,
        status: "pending",
        detail: "",
        updated_at: "2026-09-25T00:00:00Z",
      },
    ],
  });

const detail = await fetchRolloutPlan(PLAN_ID);
assert(
  recorded[0].url === `/api/v1/admin/rollout-plans/${PLAN_ID}`,
  "detail path",
);
assert(detail.plan.planId === PLAN_ID, "detail plan was not normalized");
assert(detail.entries.length === 2, "detail entries must carry through");
assert(
  detail.entries[0].workId === "work-plan-abc-agent-canary",
  "entry work_id was not normalized",
);
assert(detail.entries[1].workId === null, "a not-yet-dispatched entry has null work_id");

// --- 3. 阶段与条目的派生 ---------------------------------------------------
const counts = countEntries(detail.entries);
assert(
  counts.total === 2 && counts.succeeded === 1 && counts.pending === 1,
  "entry counts must be bucketed by status",
);

const phaseOne = plan.phases[0]; // target: agent-canary
const activePhase = currentPhase(plan);
assert(activePhase?.phaseIndex === 1, "currentPhase must map current_phase to a phase");

// agent-canary 已成功 → 阶段 1 了结；阶段 2 仍 pending（未派发）→ 未了结。
assert(
  phaseSettled(phaseOne, detail.entries),
  "phase 1 must be settled (its only target succeeded)",
);
assert(
  !phaseSettled(plan.phases[1], detail.entries),
  "phase 2 must not be settled (targets still pending)",
);
assert(
  phaseIncompleteCount(plan.phases[1], detail.entries) === 2,
  "phase 2 has two incomplete targets",
);

// --- 4. 创建：body 形状 + spec 拼装 ----------------------------------------
recorded = [];
responder = () => Response.json(planPayload({ status: "draft", phases: [phasePayload()] }));

const created = await createRolloutPlan({
  action: "upgrade",
  spec: jsonUpgradeSpec({
    packageUrl: "/srv/wist/wist-agentd-0.1.4.tar.gz",
    packageSha256: `sha256:${"a".repeat(64)}`,
  }),
  targetIds: ["agent-canary", "agent-b", "agent-c"],
  phaseCount: 2,
  deadlineAt: "2026-10-01T00:00:00Z",
  timeoutSeconds: 600,
  batchSize: 1,
});
assert(
  recorded[0].url === "/api/v1/admin/rollout-plans",
  "create path",
);
assert(recorded[0].method === "POST", "create must be POST");
const createBody = JSON.parse(recorded[0].body);
assert(createBody.action === "upgrade", "create must carry the action");
assert(createBody.deadline_at === "2026-10-01T00:00:00Z", "create must carry deadline_at");
assert(createBody.timeout_seconds === 600, "create must carry timeout_seconds");
assert(createBody.batch_size === 1, "create must carry batch_size");
assert(
  Array.isArray(createBody.target_ids) &&
    createBody.target_ids.join(",") === "agent-canary,agent-b,agent-c",
  "create must carry target_ids（阶段由服务端切）",
);
assert(createBody.phase_count === 2, "create must carry phase_count");
assert(
  createBody.phases === undefined,
  "客户端不再自己切阶段，body 里不该有 phases",
);
assert(created.status === "draft", "create returns a draft plan");

// spec 只写 package_url / package_sha256：`target_version` **留空就不写** —— 新 agentd 会从包内
// agentd 自报的版本取；但**旧 agentd 要求这个键存在**，所以升级旧 Agent 时要把它填上。
const localSpec = JSON.parse(
  jsonUpgradeSpec({
    packageUrl: "/srv/wist/wist-agentd.tar.gz",
    packageSha256: "sha256:abc",
  }),
);
assert(
  localSpec.package_url === "/srv/wist/wist-agentd.tar.gz",
  "spec must pass a target-host absolute path through verbatim",
);
assert(localSpec.package_sha256 === "sha256:abc", "spec must carry package_sha256");
assert(
  !("target_version" in localSpec),
  "留空就不写 target_version（版本由包内 agentd 自报决定）",
);

// 填了就写进去（升级还没跟上的旧 agent 需要这个键）。
const explicitTarget = JSON.parse(
  jsonUpgradeSpec({
    targetVersion: "0.1.5",
    packageUrl: "/srv/wist/p.tar.gz",
    packageSha256: "abc",
  }),
);
assert(explicitTarget.target_version === "0.1.5", "填了目标版本就写进去");

// 只给版本（新路径）：spec 里**没有** package_url / package_sha256 —— 制品由网关按目标平台解析。
const versionOnlySpec = jsonUpgradeSpec({ targetVersion: "v0.2.1-alpha" });
assert(
  versionOnlySpec === `{"target_version":"v0.2.1-alpha"}`,
  `按版本的 spec 只写 target_version，实际：${versionOnlySpec}`,
);
// 空地址 / 空摘要（成对可省）→ 不写这两个键（等同按版本）。
const blankSpec = JSON.parse(jsonUpgradeSpec({ packageUrl: "", packageSha256: "" }));
assert(
  !("package_url" in blankSpec) && !("package_sha256" in blankSpec),
  "空地址不下发 package_url / package_sha256 键（按版本处理）",
);
// 地址与摘要必须**成对**：单给一个也不下发（否则会给 agentd 一个半截制品）。
const partialPackageSpec = JSON.parse(jsonUpgradeSpec({ packageSha256: "abc" }));
assert(
  !("package_url" in partialPackageSpec) &&
    !("package_sha256" in partialPackageSpec),
  "地址与摘要必须成对，单给一个也不下发",
);

// `allow_downgrade` 是可选的：不给 / false 都不写这个键，产物与旧 spec 字节一致（旧 agentd 也能用）。
// 依据：agentd `UpgradeSpec.allow_downgrade` 是 `#[serde(default)] pub allow_downgrade: bool`
// （wist-agentd/src/upgrade.rs:89-90，**不是** `Option<bool>`），缺键即反序列化成 `false` =
// 「只前进」。所以刻意不写 `false` 这种显式关，不会漂成别的语义。
const noDowngradeSpec = JSON.parse(
  jsonUpgradeSpec({
    packageUrl: "/srv/wist/wist-agentd.tar.gz",
    packageSha256: `sha256:${"a".repeat(64)}`,
  }),
);
assert(
  !("allow_downgrade" in noDowngradeSpec),
  "不给 allowDowngrade 时不得写出 allow_downgrade 键",
);
const explicitFalseSpec = JSON.parse(
  jsonUpgradeSpec({
    packageUrl: "/srv/wist/wist-agentd.tar.gz",
    packageSha256: "sha256:abc",
    allowDowngrade: false,
  }),
);
assert(
  !("allow_downgrade" in explicitFalseSpec),
  "allowDowngrade:false 也不写该键（只允许更新是默认口径）",
);
const downgradeSpec = JSON.parse(
  jsonUpgradeSpec({
    packageUrl: "/srv/wist/wist-agentd.tar.gz",
    packageSha256: "sha256:abc",
    allowDowngrade: true,
  }),
);
assert(
  downgradeSpec.allow_downgrade === true,
  'allowDowngrade:true 必须写成 "allow_downgrade":true',
);

// --- 4b. spec 的**字节级**形状（旧 agentd 兼容的关键）-----------------------
//
// 依据（核过源码，不是看文档）：`wist-agentd/src/upgrade.rs:79` 的
// `#[derive(Debug, Clone, PartialEq, Eq, Deserialize)] pub struct UpgradeSpec` **没有**
// `deny_unknown_fields`（容器上也没有任何 rename），所以「旧 agentd 遇到新键」是**忽略**而非
// 报错 —— 这正是「不写 allow_downgrade 对旧 agentd 安全」的机制，但**不是**它能解析的硬前提；
// 升级 spec 终究是给**旧版本** agentd 吃的，产物必须与旧 spec **逐字节一致**：
// 键名、键序、trim 口径都不能漂。下面把整串钉死，而不是只检查某个键在不在。
const shaA = `sha256:${"a".repeat(64)}`;
const bytesNoDowngrade = jsonUpgradeSpec({
  packageUrl: "/srv/wist/wist-agentd.tar.gz",
  packageSha256: shaA,
});
assert(
  bytesNoDowngrade ===
    `{"package_url":"/srv/wist/wist-agentd.tar.gz","package_sha256":"${shaA}"}`,
  `不勾降级时 spec 必须与旧形状逐字节一致，实际：${bytesNoDowngrade}`,
);
assert(
  !bytesNoDowngrade.includes("allow_downgrade"),
  "不勾降级时字节里不得出现 allow_downgrade",
);

// 显式给了 target_version：键序是 target_version → package_url → package_sha256（未变）。
const bytesExplicitTarget = jsonUpgradeSpec({
  targetVersion: "0.1.5",
  packageUrl: "/srv/wist/p.tar.gz",
  packageSha256: "abc",
});
assert(
  bytesExplicitTarget ===
    `{"target_version":"0.1.5","package_url":"/srv/wist/p.tar.gz","package_sha256":"abc"}`,
  `带目标版本时键序与拼法必须不变，实际：${bytesExplicitTarget}`,
);
assert(
  !bytesExplicitTarget.includes("allow_downgrade"),
  "带目标版本也不写 allow_downgrade",
);

// `allowDowngrade:false` 必须与「不勾」逐字节相同（false 不是「显式关」，而是旧默认）。
assert(
  jsonUpgradeSpec({
    packageUrl: "/srv/wist/p.tar.gz",
    packageSha256: "abc",
    allowDowngrade: false,
  }) === `{"package_url":"/srv/wist/p.tar.gz","package_sha256":"abc"}`,
  "allowDowngrade:false 必须与不勾逐字节一致",
);

// 勾了降级：只多一个键，且落在**最后**。
const bytesDowngrade = jsonUpgradeSpec({
  packageUrl: "/srv/wist/wist-agentd.tar.gz",
  packageSha256: "sha256:abc",
  allowDowngrade: true,
});
assert(
  bytesDowngrade ===
    `{"package_url":"/srv/wist/wist-agentd.tar.gz","package_sha256":"sha256:abc","allow_downgrade":true}`,
  `勾降级时只多一个 allow_downgrade:true（且在最后），实际：${bytesDowngrade}`,
);
// 键名必须与 agentd 的 serde 字段名**逐字**一致（蛇形）。写成 camelCase 会让字段静默失效。
assert(
  bytesDowngrade.includes('"allow_downgrade":true'),
  "键名必须是蛇形 allow_downgrade（与 agentd UpgradeSpec 逐字一致）",
);
assert(
  !bytesDowngrade.includes("allowDowngrade"),
  "不得写成 camelCase allowDowngrade",
);

// 拼法没变：两端空白一律 trim，别把空白带进 spec。
assert(
  jsonUpgradeSpec({
    targetVersion: "  0.1.5  ",
    packageUrl: "  /srv/wist/p.tar.gz  ",
    packageSha256: "  sha256:abc  ",
  }) ===
    `{"target_version":"0.1.5","package_url":"/srv/wist/p.tar.gz","package_sha256":"sha256:abc"}`,
  "拼 spec 前必须 trim（旧口径不能漂）",
);

// --- 5. 批准 / 推进：body 形状 ---------------------------------------------
recorded = [];
responder = () => Response.json(planPayload({ status: "rolling" }));
await approveRolloutPlan(PLAN_ID);
assert(
  recorded[0].url === "/api/v1/admin/rollout-plans/approve",
  "approve path",
);
assert(recorded[0].method === "POST", "approve must be POST");
assert(
  JSON.parse(recorded[0].body).plan_id === PLAN_ID,
  "approve must carry plan_id",
);

recorded = [];
responder = () => Response.json(planPayload({ current_phase: 2 }));
await advanceRolloutPlan(PLAN_ID);
assert(
  recorded[0].url === "/api/v1/admin/rollout-plans/advance",
  "advance path",
);
assert(
  JSON.parse(recorded[0].body).plan_id === PLAN_ID,
  "advance must carry plan_id",
);

// 重试：逐台（带 target_ids）与全部（不带）都要能发。
recorded = [];
responder = () => Response.json(planPayload({ status: "rolling" }));
await retryRolloutPlan(PLAN_ID, ["agent-canary"]);
assert(
  recorded[0].url === "/api/v1/admin/rollout-plans/retry",
  "retry path",
);
assert(recorded[0].method === "POST", "retry must be POST");
const retryBody = JSON.parse(recorded[0].body);
assert(retryBody.plan_id === PLAN_ID, "retry must carry plan_id");
assert(
  Array.isArray(retryBody.target_ids) &&
    retryBody.target_ids.join(",") === "agent-canary",
  "retry must carry the target subset",
);
recorded = [];
await retryRolloutPlan(PLAN_ID);
assert(
  Array.isArray(JSON.parse(recorded[0].body).target_ids) &&
    JSON.parse(recorded[0].body).target_ids.length === 0,
  "retry without targets must send an empty list（= 全部失败项）",
);

// 放弃（取消）计划：只带 plan_id，返回规范化后的计划。
recorded = [];
responder = () => Response.json(planPayload({ status: "canceled" }));
const canceled = await cancelRolloutPlan(PLAN_ID);
assert(
  recorded[0].url === "/api/v1/admin/rollout-plans/cancel",
  "cancel path",
);
assert(recorded[0].method === "POST", "cancel must be POST");
assert(
  JSON.parse(recorded[0].body).plan_id === PLAN_ID,
  "cancel must carry plan_id",
);
assert(canceled.status === "canceled", "cancel returns the canceled plan");

// 成功提示条的动词：四个动作各说各的 —— `retry` 不能落进「推进」分支（曾显示成「已推进」）。
assert(rolloutActionLabel("approve") === "批准", "approve → 批准");
assert(rolloutActionLabel("advance") === "推进", "advance → 推进");
assert(rolloutActionLabel("retry") === "重试失败项", "retry 不能被当成推进");
assert(rolloutActionLabel("cancel") === "放弃", "cancel → 放弃");
assert(rolloutActionLabel(undefined) === "操作", "认不出时退化为中性说法");

// --- 6. spec 解析：成功 + 失败不静默 ---------------------------------------
const parsed = parseUpgradeSpec(
  JSON.stringify({
    target_version: "0.1.5",
    package_url: "https://mirror/x.tar.gz",
    package_sha256: "abc",
  }),
);
assert(parsed.error === null, "a valid spec must parse");
assert(parsed.targetVersion === "0.1.5", "target_version must parse");
assert(parsed.packageSha256 === "abc", "package_sha256 must parse");

const broken = parseUpgradeSpec("not json");
assert(broken.error !== null, "a broken spec must surface an error, not parse to empty");
assert(broken.raw === "not json", "the raw spec must be preserved for display");

// 没写 target_version 的 spec 也合法（版本由包内 agentd 自报决定）—— 不能当契约漂移。
const derived = parseUpgradeSpec(
  JSON.stringify({ package_url: "/srv/wist/p.tar.gz", package_sha256: "abc" }),
);
assert(derived.error === null, "spec 缺 target_version 不是错误");
assert(derived.targetVersion === null, "target_version 缺省读作 null");
assert(derived.packageUrl === "/srv/wist/p.tar.gz", "包地址要读出来");

// allow_downgrade 可省：旧 spec 没这个键 → 默认「只允许更新」。
assert(
  derived.allowDowngrade === false,
  "缺 allow_downgrade 的旧 spec 读作 false",
);
const downgradeParsed = parseUpgradeSpec(
  JSON.stringify({
    package_url: "/srv/wist/p.tar.gz",
    package_sha256: "abc",
    allow_downgrade: true,
  }),
);
assert(downgradeParsed.error === null, "带 allow_downgrade 的 spec 也要能解析");
assert(
  downgradeParsed.allowDowngrade === true,
  "allow_downgrade:true 要读成 true",
);

// `jsonUpgradeSpec` 写、`parseUpgradeSpec` 读，往返一致（同一个 agentd 契约）。
const roundTrip = parseUpgradeSpec(
  jsonUpgradeSpec({
    packageUrl: "/srv/wist/p.tar.gz",
    packageSha256: "abc",
    allowDowngrade: true,
  }),
);
assert(
  roundTrip.error === null && roundTrip.allowDowngrade === true,
  "jsonUpgradeSpec 产出的 spec 必须能被 parseUpgradeSpec 读回 true",
);

// allow_downgrade 的容错：null 读作 false（与缺省同）；字符串 / 数字是坏值 → 报错不静默。
const nullDowngrade = parseUpgradeSpec(
  JSON.stringify({
    package_url: "/srv/wist/p.tar.gz",
    package_sha256: "abc",
    allow_downgrade: null,
  }),
);
assert(nullDowngrade.error === null, "allow_downgrade:null 不是错误");
assert(
  nullDowngrade.allowDowngrade === false,
  "allow_downgrade:null 读作 false",
);

const stringDowngrade = parseUpgradeSpec(
  JSON.stringify({
    package_url: "/srv/wist/p.tar.gz",
    package_sha256: "abc",
    allow_downgrade: "true",
  }),
);
assert(
  stringDowngrade.error !== null,
  "allow_downgrade 是字符串（坏值）必须报错，不静默当 true",
);
assert(
  stringDowngrade.allowDowngrade === false,
  "坏值下 allowDowngrade 落回 false",
);
assert(
  stringDowngrade.raw.includes("allow_downgrade"),
  "坏值也要保留原文供页面呈现",
);

const numberDowngrade = parseUpgradeSpec(
  JSON.stringify({
    package_url: "/srv/wist/p.tar.gz",
    package_sha256: "abc",
    allow_downgrade: 1,
  }),
);
assert(
  numberDowngrade.error !== null,
  "allow_downgrade 是数字（坏值）必须报错",
);

// 未知键：spec 是网关不透明存着的字符串，多出来的键（将来字段）必须被容忍，
// 不能当成契约漂移把整条计划显示成坏 spec。
const unknownKey = parseUpgradeSpec(
  JSON.stringify({
    package_url: "/srv/wist/p.tar.gz",
    package_sha256: "abc",
    future_field: 1,
  }),
);
assert(unknownKey.error === null, "spec 里的未知键必须被容忍");
assert(
  unknownKey.packageUrl === "/srv/wist/p.tar.gz",
  "未知键不影响必填字段解析",
);

// 缺键（不是 null）与 null 不同：但在**按版本**的新路径里，package_url 本来就不写 ——
// 只有 target_version 的 spec 必须能解析（不是契约漂移）。
const versionOnlyParsed = parseUpgradeSpec(
  JSON.stringify({ target_version: "v0.2.1-alpha" }),
);
assert(versionOnlyParsed.error === null, "按版本的 spec 必须能解析");
assert(
  versionOnlyParsed.targetVersion === "v0.2.1-alpha" &&
    versionOnlyParsed.packageUrl === null &&
    versionOnlyParsed.packageSha256 === null,
  "按版本的 spec：target_version 读出来，包字段缺省为 null",
);
// package_url 显式为 null 也当缺省（不是契约漂移）。
const nullUrlParsed = parseUpgradeSpec(
  JSON.stringify({ target_version: "v0.2.1-alpha", package_url: null }),
);
assert(
  nullUrlParsed.error === null && nullUrlParsed.packageUrl === null,
  "package_url:null 读作缺省",
);

// camelCase 拼写也认（normalizer 同时接受两种），且口径一致。
const camelDowngrade = parseUpgradeSpec(
  JSON.stringify({
    packageUrl: "/srv/wist/p.tar.gz",
    packageSha256: "abc",
    allowDowngrade: true,
  }),
);
assert(
  camelDowngrade.error === null && camelDowngrade.allowDowngrade === true,
  "camelCase 拼写也要认，别只认蛇形",
);

// --- 7. 状态口径与闭合兜底 -------------------------------------------------
assert(planStatusLabel("draft") === "草稿（待批准）", "draft label");
assert(planStatusTone("failed") === "crit", "failed tone");
assert(planStatusLabel("wat") === "wat", "认不出的计划状态原样露出，不编造");
assert(phaseStatusLabel("rolling") === "进行中", "phase status label");
assert(entryStatusLabel("dispatched") === "执行中", "entry status label");
assert(entryStatusTone("succeeded") === "ok", "succeeded tone");
assert(entryStatusTone("failed") === "crit", "failed tone");
assert(entryStatusLabel("wat") === "wat", "认不出的条目状态原样露出");

assert(advanceRuleLabel("manual") === "人工确认后推进", "manual rule label");
assert(
  advanceRuleLabel("all_succeeded") === "本阶段全部成功自动推进",
  "all_succeeded rule label",
);
assert(
  advanceRuleLabel("success_rate:80") === "本阶段成功率 ≥ 80% 自动推进",
  "success_rate rule label",
);
assert(advanceRuleLabel("wat") === "wat", "认不出的闸门原样露出");
// 末阶段没有「下一段」：闸门不适用，全部了结后自动收尾。
assert(
  advanceRuleLabel("manual", true) === "末阶段：全部了结后自动收尾",
  "末阶段不该再说「人工确认后推进」",
);

// 缺字段的响应必须抛错（不静默成空计划）。
let missingPhase: unknown;
try {
  normalizeRolloutPlan({ plan_id: "p", action: "upgrade", spec: "{}" });
} catch (error) {
  missingPhase = error;
}
assert(missingPhase instanceof Error, "missing phases must throw");

let badDetail: unknown;
try {
  normalizeRolloutPlanDetail({ plan: planPayload() });
} catch (error) {
  badDetail = error;
}
assert(badDetail instanceof Error, "a detail without entries must throw");

// 404（未知计划）必须透出 ApiError，页面靠它区分「未知计划」与「旧构建」。
responder = () => new Response("unknown rollout plan plan-x", { status: 404 });
let notFound: unknown;
try {
  await fetchRolloutPlan("plan-x");
} catch (error) {
  notFound = error;
}
assert(notFound instanceof ApiError, "404 must surface as ApiError");
assert((notFound as ApiError).status === 404, "404 status must be preserved");
assert(
  /unknown rollout plan/.test((notFound as ApiError).detail ?? ""),
  "404 正文要保留（页面靠它区分未知计划）",
);

// --- 7b. 灰度阶段自动分配（只选阶段数，agent_id 自动切片） --------------------
const fleet = Array.from(
  { length: 100 },
  (_, index) => `agent-${String(index).padStart(3, "0")}`,
);

const five = planPhases(fleet, 5);
assert(five.error === null, "100 台分 5 阶段应可分");
assert(
  five.phases.map((phase) => phase.targetIds.length).join(",") === "1,9,20,40,30",
  `5 阶段按 1/10/30/70/剩余 切片，实际 ${five.phases
    .map((phase) => phase.targetIds.length)
    .join(",")}`,
);
assert(five.phases[0].isCanary, "第 1 批应是金丝雀（1 台）");
assert(five.phases[4].isFinal, "末批应收尾全量");

const assigned = five.phases.flatMap((phase) => phase.targetIds);
assert(assigned.length === fleet.length, "每个 Agent 恰好出现一次");
assert(new Set(assigned).size === fleet.length, "分配不得重叠");
assert(phaseScaleLabel(five.phases[0]) === "1 个（金丝雀）", "金丝雀规模文字");
assert(phaseScaleLabel(five.phases[4]) === "覆盖 ~100%", "收尾批规模文字");

for (const count of PHASE_COUNTS) {
  const plan = planPhases(fleet, count);
  assert(
    plan.error === null && plan.phases.length === count,
    `${count} 阶段的段数与分配都不应报错`,
  );
}

// 小机队：分段数不得大于台数，也不给空阶段。
const tooMany = planPhases(["a", "b"], 3);
assert(tooMany.error !== null, "2 台分不出 3 个非空阶段");
const twoOnTwo = planPhases(["a", "b"], 2);
assert(
  twoOnTwo.error === null &&
    twoOnTwo.phases.every((phase) => phase.targetIds.length === 1),
  "2 台分 2 阶段应各 1 台",
);
assert(planPhases([], 2).error !== null, "空机队要报错");

// 小机队不再多轮：可选阶段数按台数收窄。
assert(availablePhaseCounts(0).length === 0, "空机队没有可选阶段数");
assert(availablePhaseCounts(1).join(",") === "1", "单台机队退化为 1 阶段（不分批）");
assert(availablePhaseCounts(2).join(",") === "2", "2 台只够 2 阶段");
assert(availablePhaseCounts(3).join(",") === "2,3", "3 台最多 3 阶段");
assert(availablePhaseCounts(100).join(",") === "2,3,4,5", "大机队给全预设");

const single = planPhases(["only-one"], 1);
assert(single.error === null && single.phases.length === 1, "单台机队可分 1 阶段");
assert(
  single.phases[0].isFinal && !single.phases[0].isCanary,
  "单台一批算「全量」，不该叫金丝雀",
);

// --- 7c. 升级目标：排掉明确离线的机器（未知 ≠ 离线）---------------------------
const pick = selectUpgradeTargets([
  { agentId: "agent-b", status: "online" },
  { agentId: "agent-a", status: "offline" }, // 掉线：不进目标
  { agentId: "agent-d", status: "online" },
  { agentId: "agent-c", status: "" }, // 状态未知：不能当离线丢掉
]);
assert(
  pick.agentIds.join(",") === "agent-b,agent-c,agent-d",
  `只排离线的、其余保留并按 id 排序，实际 ${pick.agentIds.join(",")}`,
);
assert(pick.fleetSize === 4, "机队台数含离线");
assert(pick.offlineCount === 1, "离线台数要算出来（页面上要说）");
assert(
  selectUpgradeTargets([{ agentId: "only", status: "offline" }]).agentIds
    .length === 0,
  "全离线时目标为空（页面会报阶段错误，而不是悄悄升）",
);
assert(
  selectUpgradeTargets([]).agentIds.length === 0,
  "空机队给空目标（不是报错）",
);
assert(
  selectUpgradeTargets([]).versionBuckets.length === 0,
  "空机队不给版本桶（页面不渲染筛选 chips）",
);

// 目标集合可按主机**当前运行版本**收敛：只升旧版本主机，不把新版本重复升一遍。
const mixedFleet = [
  { agentId: "agent-new-1", status: "online", version: "0.73.0" },
  { agentId: "agent-old-1", status: "online", version: "0.61.3" },
  { agentId: "agent-new-2", status: "", version: "0.73.0" },
  { agentId: "agent-old-offline", status: "offline", version: "0.61.3" },
  { agentId: "agent-unknown", status: "online" },
];
const mixedAll = selectUpgradeTargets(mixedFleet);
assert(
  mixedAll.agentIds.join(",") ===
    "agent-new-1,agent-new-2,agent-old-1,agent-unknown",
  `默认仍选全部在线主机，实际 ${mixedAll.agentIds.join(",")}`,
);
assert(
  mixedAll.versionBuckets
    .map((bucket) => `${bucket.key}:${bucket.count}`)
    .join(",") === "0.73.0:2,0.61.3:1,unknown:1",
  `版本桶只统计在线目标、从新到旧、未知最后，实际 ${JSON.stringify(mixedAll.versionBuckets)}`,
);
const oldOnly = selectUpgradeTargets(mixedFleet, "0.61.3");
assert(
  oldOnly.agentIds.join(",") === "agent-old-1",
  `按版本筛选只留该版本的在线主机（离线同版本仍排除），实际 ${oldOnly.agentIds.join(",")}`,
);
assert(
  oldOnly.versionBuckets.length === 3,
  "筛选后仍返回完整版本桶，供页面渲染切换 chip",
);
assert(
  selectUpgradeTargets(mixedFleet, "unknown").agentIds.join(",") ===
    "agent-unknown",
  "未知版本桶也能选（空 version 归一成未知，不混进「全部」的版本键）",
);
assert(
  oldOnly.fleetSize === 5 && oldOnly.offlineCount === 1,
  "筛选不改变机队台数与离线计数",
);

// 只存在离线的版本不生成桶（不可作为筛选目标）；版本号两侧空白要归一。
const edgeFleet = [
  { agentId: "agent-offline-only", status: "offline", version: "0.50.0" },
  { agentId: "agent-trimmed", status: "online", version: " 0.73.0 " },
  { agentId: "agent-old-b", status: "online", version: "0.9.0" },
  { agentId: "agent-old-a", status: "online", version: "0.47.0" },
];
const edgeAll = selectUpgradeTargets(edgeFleet);
assert(
  edgeAll.versionBuckets.map((bucket) => bucket.key).join(",") ===
    "0.73.0,0.47.0,0.9.0",
  `版本桶按数字段降序、排除离线-only 版本且去空白，实际 ${JSON.stringify(edgeAll.versionBuckets)}`,
);
assert(
  selectUpgradeTargets(edgeFleet, "0.73.0").agentIds.join(",") ===
    "agent-trimmed",
  "筛选按归一后的版本键匹配（主机上报带空白也能选中）",
);
assert(
  selectUpgradeTargets(edgeFleet, "0.50.0").agentIds.length === 0,
  "只有离线主机的版本没有桶，直接按它筛也不能偷偷选中离线机",
);

// 机队刷新后选中版本桶消失 → 自动回落「全部」；存在的选择保持不动。
assert(
  resolveHostVersionFilter(edgeAll.versionBuckets, "0.9.0") === "0.9.0",
  "仍存在的选中版本保持不变",
);
assert(
  resolveHostVersionFilter(edgeAll.versionBuckets, "0.50.0") === "",
  "选中版本桶消失后回落到全部（不会留下一个空目标集合）",
);
assert(
  resolveHostVersionFilter(edgeAll.versionBuckets, "") === "",
  "空串表示全部在线主机",
);

// 筛选后的目标集合直接驱动阶段切分：单台旧版本主机退化为一阶段，不产生空阶段。
const oldOne = selectUpgradeTargets(mixedFleet, "0.61.3");
assert(
  availablePhaseCounts(oldOne.agentIds.length).join(",") === "1",
  "单台筛选结果只提供 1 阶段",
);
const oldOnePlan = planPhases(oldOne.agentIds, 1);
assert(
  oldOnePlan.error === null &&
    oldOnePlan.phases[0].targetIds.join(",") === "agent-old-1" &&
    oldOnePlan.phases[0].isFinal,
  "阶段预览只包含所选版本主机，且单台就是全量而非金丝雀",
);

// --- 7d. 计划列表只展示最近 N 条（列表接口已按 created_at 倒序） ---------------
assert(LATEST_PLAN_LIMIT === 5, "升级计划列表默认只展示最近 5 条");
const manyPlans = Array.from({ length: 8 }, (_, index) => `plan-${index}`);
assert(
  latestPlans(manyPlans).join(",") === "plan-0,plan-1,plan-2,plan-3,plan-4",
  `取最前面 5 条（调用方已按时间倒序），实际 ${latestPlans(manyPlans).join(",")}`,
);
assert(latestPlans(["only"]).length === 1, "不足 5 条就原样返回，不报错也不补空");
assert(latestPlans([]).length === 0, "空列表给空");
assert(latestPlans(manyPlans, 0).length === 0, "limit=0 给空（不退回默认值）");
assert(latestPlans(manyPlans, -3).length === 0, "负 limit 当作 0");

// --- 7e. 列表筛选：状态分页 + 时间窗 ---------------------------------------------
assert(
  PLAN_STATUS_FILTERS.map((option) => option.label).join(",") ===
    "全部,进行中,成功,失败",
  `状态分页应为 全部→进行中→成功→失败，实际 ${PLAN_STATUS_FILTERS.map((o) => o.label).join(",")}`,
);
assert(
  PLAN_TIME_RANGES.map((option) => option.label).join(",") ===
    "全部时间,本周,上周,本月",
  "时间窗选项应为 全部时间/本周/上周/本月",
);

// 状态口径：成功 = completed，进行中 = rolling，失败 = failed；草稿 / 取消只落在「全部」。
assert(matchesPlanStatus("completed", "succeeded"), "成功 = completed");
assert(matchesPlanStatus("rolling", "rolling"), "进行中 = rolling");
assert(matchesPlanStatus("failed", "failed"), "失败 = failed");
assert(!matchesPlanStatus("rolling", "succeeded"), "进行中不算成功");
assert(matchesPlanStatus("draft", "all"), "全部不过滤");
assert(
  !matchesPlanStatus("draft", "rolling") &&
    !matchesPlanStatus("canceled", "failed"),
  "草稿 / 取消不在进行中 / 失败分页里",
);

// 时间窗：以本地「2026-09-30（周三）」为基准，按周一起算的本地日历周。
const baseNow = new Date(2026, 8, 30, 12, 0, 0);
assert(baseNow.getDay() === 3, "测试基准应是周三");
const monday = startOfWeek(baseNow);
assert(
  monday.getDay() === 1 && monday.getHours() === 0,
  "一周之始是周一 00:00",
);
assert(
  monday.getTime() === new Date(2026, 8, 28).getTime(),
  "2026-09-30 所在周的周一是 09-28",
);
assert(
  startOfWeek(new Date(2026, 8, 27)).getTime() ===
    new Date(2026, 8, 21).getTime(),
  "周日应退回上一个周一（而不是跳到下一个）",
);
assert(
  startOfWeek(new Date(2026, 8, 1)).getTime() ===
    new Date(2026, 7, 31).getTime(),
  "跨月：09-01（周二）所在周的周一是 08-31",
);

const thisWeek = timeRangeBounds("this_week", baseNow)!;
assert(thisWeek.start.getTime() === new Date(2026, 8, 28).getTime(), "本周从周一起");
assert(
  thisWeek.end.getTime() === new Date(2026, 9, 5).getTime(),
  "本周到下周一同刻为止（右开）",
);
const lastWeek = timeRangeBounds("last_week", baseNow)!;
assert(lastWeek.end.getTime() === thisWeek.start.getTime(), "上周的止 = 本周的起");
assert(
  lastWeek.start.getTime() === new Date(2026, 8, 21).getTime(),
  "上周从 09-21 周一起",
);
const thisMonth = timeRangeBounds("this_month", baseNow)!;
assert(thisMonth.start.getTime() === new Date(2026, 8, 1).getTime(), "本月从 1 号起");
assert(
  thisMonth.end.getTime() === new Date(2026, 9, 1).getTime(),
  "本月到次月 1 号为止",
);
assert(timeRangeBounds("all", baseNow) === null, "全部时间不给窗口");

const inThisWeek = new Date(2026, 8, 29, 10, 0, 0).toISOString();
const inLastWeek = new Date(2026, 8, 23, 10, 0, 0).toISOString();
assert(matchesPlanTimeRange(inThisWeek, "this_week", baseNow), "本周内的命中「本周」");
assert(!matchesPlanTimeRange(inThisWeek, "last_week", baseNow), "本周的不算上周");
assert(matchesPlanTimeRange(inLastWeek, "last_week", baseNow), "上周内的命中「上周」");
assert(matchesPlanTimeRange(inThisWeek, "all", baseNow), "全部时间不过滤");
assert(
  !matchesPlanTimeRange("not-a-date", "this_week", baseNow),
  "认不出的时间不进任何窗",
);

// 组合筛选：两条件同时成立才算。
const samplePlans = [
  { status: "completed", createdAt: inThisWeek },
  { status: "rolling", createdAt: inLastWeek },
  { status: "failed", createdAt: inThisWeek },
];
assert(
  filterRolloutPlans(samplePlans, { status: "succeeded", timeRange: "all" }, baseNow)
    .length === 1,
  "成功 × 全部时间 = 1",
);
assert(
  filterRolloutPlans(samplePlans, { status: "all", timeRange: "this_week" }, baseNow)
    .length === 2,
  "全部 × 本周 = 2",
);
assert(
  filterRolloutPlans(
    samplePlans,
    { status: "succeeded", timeRange: "last_week" },
    baseNow,
  ).length === 0,
  "成功 × 上周 = 0",
);

console.log(
  "rollout plan contract ok: list/detail/create/approve/advance shapes + spec 拼/解(fail loud) + phase 派生 + 升级目标排除离线 + 状态口径 + 列表最近 N 条 + 状态/时间窗筛选",
);
