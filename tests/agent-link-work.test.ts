import { strict as assert } from "node:assert";
import { buildAgentLinkWork } from "../src/components/agentLinkWork";
import type {
  AgentLocalWorkView,
  AgentWorkView,
  StandingWork,
} from "../src/types";

/**
 * 单机「链接」页「工作与任务」面板的纯逻辑契约。
 *
 * 钉住四件事：
 *   1. 常驻工作按 workId 对上 agentd 本机自报，任务挂在对应工作下；
 *   2. 目录版本与当前生效目录不同才标「锁在旧目录」，不知道生效版本时不当成旧目录；
 *   3. 本机多出来的工作 / 一次性任务不能丢；
 *   4. 平铺的采集任务同时包含常驻任务与手工输入（手工输入标成 manual）。
 *
 * Usage: npm run test:agent-link-work
 */

function standingWork(
  workId: string,
  family: string,
  catalogVersion: number,
  overrides: Partial<StandingWork> = {},
): StandingWork {
  return {
    workId,
    agentId: "agent-1",
    family,
    spec: {
      raw: "",
      sources: [],
      units: [],
      error: null,
    } as unknown as StandingWork["spec"],
    catalogVersion,
    planVersion: 1,
    effectiveFrom: "2026-12-20T00:00:00Z",
    status: "active",
    grantOrigin: "admin",
    specOrigin: "curated",
    selectionBasis: null,
    updatedBy: "tester",
    updatedAt: "2026-12-20T00:00:00Z",
    ack: null,
    ...overrides,
  };
}

function localView(
  overrides: Partial<AgentLocalWorkView> = {},
): AgentLocalWorkView {
  return {
    recordedAt: "2026-12-20T00:00:00Z",
    gatewaySequence: 1,
    standing: [],
    oneShot: [],
    localInputs: [],
    metricsIntervalSeconds: 15,
    error: null,
    ...overrides,
  };
}

function workView(overrides: Partial<AgentWorkView> = {}): AgentWorkView {
  return {
    agentId: "agent-1",
    sequence: 1,
    standing: [],
    oneShot: [],
    retiredStanding: [],
    settledOneShot: [],
    generatedAt: "2026-12-20T00:00:00Z",
    local: null,
    ...overrides,
  };
}

// ── ① 常驻工作对上本机自报，任务挂到工作下，旧目录标记 ──────────────────────
{
  const work = workView({
    standing: [
      standingWork("work-host", "HostMetrics", 42),
      standingWork("work-net", "NetworkFirewall", 37),
    ],
    local: localView({
      standing: [
        {
          workId: "work-host",
          family: "HostMetrics",
          status: "active",
          planVersion: 1,
          acknowledgedVersion: 1,
          effectiveFrom: "2026-12-20T00:00:00Z",
          tasks: [
            {
              inputId: "work-HostMetrics-0",
              path: "/var/log/host.log",
              startupPosition: "tail",
            },
          ],
          collection: null,
        },
      ],
    }),
  });
  const view = buildAgentLinkWork(work, 42);
  assert.equal(view.standing.length, 2, "两条常驻工作都要保留");
  assert.equal(view.staleCount, 1, "只有锁定 37 的那条是旧目录");
  assert.equal(view.standing[0].staleCatalog, false);
  assert.equal(view.standing[1].staleCatalog, true);
  assert.equal(
    view.standing[0].tasks[0].path,
    "/var/log/host.log",
    "本机任务要挂在对应工作下",
  );
  assert.equal(view.standing[1].local, null, "本机没报的工作不能编造本机状态");
  assert.deepEqual(
    view.tasks.map((task) => [task.workId, task.family, task.manual]),
    [["work-host", "HostMetrics", false]],
    "平铺任务来自常驻任务",
  );
}

// ── ② 生效目录版本未知时不标旧目录 ──────────────────────────────────────────
{
  const view = buildAgentLinkWork(
    workView({ standing: [standingWork("work-a", "HostMetrics", 37)] }),
    null,
  );
  assert.equal(view.activeCatalogVersion, null);
  assert.equal(view.staleCount, 0);
  assert.equal(view.standing[0].staleCatalog, false);
}

// ── ③ 本机多出来的工作与一次性任务不能丢，且本机执行阶段要保留 ──────────────
{
  const work = workView({
    standing: [standingWork("work-a", "HostMetrics", 42)],
    oneShot: [
      {
        workId: "os-1",
        agentId: "agent-1",
        action: "snapshot",
        spec: "{}",
        scheduledAt: "2026-12-20T00:00:00Z",
        deadlineAt: "2026-12-20T01:00:00Z",
        timeoutSeconds: 60,
        interruptible: true,
        status: "dispatched",
        pausedAt: null,
        pausedTotalSeconds: 0,
        attempt: 0,
        issuedBy: "tester",
        issuedAt: "2026-12-20T00:00:00Z",
        ack: null,
        result: null,
      },
    ],
    local: localView({
      standing: [
        {
          workId: "work-local-only",
          family: "SoftwareChange",
          status: "active",
          planVersion: 1,
          acknowledgedVersion: 1,
          effectiveFrom: "2026-12-20T00:00:00Z",
          tasks: [],
          collection: null,
        },
      ],
      oneShot: [
        {
          workId: "os-1",
          action: "snapshot",
          status: "running",
          execution: "executing",
          scheduledAt: "2026-12-20T00:00:00Z",
          deadlineAt: "2026-12-20T01:00:00Z",
          timeoutSeconds: 60,
        },
        {
          workId: "os-local-only",
          action: "exec",
          status: "running",
          execution: "executing",
          scheduledAt: "2026-12-20T00:00:00Z",
          deadlineAt: "2026-12-20T01:00:00Z",
          timeoutSeconds: 60,
        },
      ],
    }),
  });
  const view = buildAgentLinkWork(work, 42);
  assert.deepEqual(
    view.localOnlyStanding.map((entry) => entry.workId),
    ["work-local-only"],
    "本机残留工作要单列",
  );
  assert.equal(
    view.oneShot.length,
    2,
    "网关上的一次性任务 + 本机多出来的都要有",
  );
  const dispatched = view.oneShot.find((row) => row.workId === "os-1");
  assert.equal(dispatched?.status, "dispatched");
  assert.equal(dispatched?.localStatus, "running");
  assert.equal(dispatched?.localExecution, "executing");
  const localOnly = view.oneShot.find((row) => row.workId === "os-local-only");
  assert.equal(localOnly?.action, "exec");
  assert.equal(localOnly?.localExecution, "executing");
}

// ── ④ 手工输入进平铺任务并标 manual ─────────────────────────────────────────
{
  const view = buildAgentLinkWork(
    workView({
      local: localView({
        localInputs: [
          {
            inputId: "manual-1",
            path: "/var/log/custom.log",
            startupPosition: "head",
          },
        ],
      }),
    }),
    42,
  );
  assert.equal(view.tasks.length, 1);
  assert.equal(view.tasks[0].manual, true);
  assert.equal(view.tasks[0].path, "/var/log/custom.log");
  assert.equal(view.tasks[0].startupPosition, "head");
  assert.equal(view.tasks[0].workId, null);
}

// ── ⑤ 本机视图解析失败时按没有自报处理（不把错误数据当事实）────────────────
{
  const view = buildAgentLinkWork(
    workView({
      standing: [standingWork("work-a", "HostMetrics", 42)],
      local: localView({ error: "bad json" }),
    }),
    42,
  );
  assert.equal(view.standing[0].local, null);
  assert.equal(view.tasks.length, 0);
}

console.log(
  "agent-link-work contract ok: catalog lock detection + local tasks + one-shot merge",
);
