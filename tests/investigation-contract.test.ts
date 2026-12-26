import { readFileSync } from "node:fs";
import {
  INVESTIGATION_TOPICS,
  investigationTopicLabel,
  investigationTopicName,
} from "../src/lib/investigationTopics";
import { buildInvestigationLaunchInput } from "../src/lib/investigationLaunch";
import {
  ApiError,
  fetchAgentInvestigationReport,
  fetchAgentInvestigations,
  launchAgentInvestigation,
  normalizeAgentInvestigations,
  resetAgentInvestigationGrant,
  setAdminApiToken,
  setAgentInvestigationGrant,
} from "../src/api/admin";

// 契约测试：管理面「一次性调查」的读写路径与响应形状。
//
// 锁住五件事：
//   1. GET（最近一次下发 + 报告列表）/ POST（下发）/ GET 单份报告的**路径与方法**；
//   2. POST body 的字段名与「空值不发」：`path` 留空不能发成空串（agentd 会当成
//      相对路径 / 非法路径拒掉整条命令）；
//   3. 响应里 `null` 的语义（从没下发 / 等待认领 / 还没有结果）—— 与 `fact-refresh` 同一口径；
//   4. 报告列表缺字段/类型漂移时抛错，不静默成空数组（那会把「有报告」显示成「没有」）；
//   5. S3 的三个「菜单可用性」字段：`allowed_topics` / `capabilities` / `retention_days`。
//      关键是 **`[]` 与 `null` 不能混**：`[]` = 一个都不许（菜单全禁），`null` = 旧网关没这个字段
//      （菜单不能全禁，否则升级网关这件事会表现为「功能没了」）。
//
// Usage: npm run test:investigations

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`);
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

function commandPayload() {
  return {
    command_id: "cmd_agent-x_investigate_1780000000000000",
    kind: "investigate",
    requested_by: "admin:9f2c1a7b3d40",
    requested_at: "2026-10-30T10:00:00+00:00",
    claimed_at: null,
    acknowledged_at: null,
    outcome: null,
    detail: null,
  };
}

function listPayload() {
  return {
    agent_id: "agent-x",
    capabilities: { surfaces: ["disk"], privileged: true },
    allowed_topics: ["disk"],
    grant: {
      inherited: false,
      topics: ["disk"],
      updated_at: "2026-10-30T12:00:00+00:00",
      updated_by: "admin:9f2c1a7b3d40",
    },
    effective_topics: ["disk"],
    quota: { limit_per_hour: 12, used_last_hour: 3 },
    retention_days: 7,
    report_dir: {
      configured: true,
      path: "/data-plane/data/ivsrep",
    },
    latest_command: commandPayload(),
    reports: [
      {
        command_id: "cmd_agent-x_investigate_1780000000000000",
        topic: "disk",
        observed_at: "2026-10-30T10:00:05Z",
        overall: "warn",
        verdict: "3 项正常 / 1 项警告 / 0 项失败",
        findings_ok: 3,
        findings_warn: 1,
        findings_fail: 0,
        findings_unknown: 0,
        judged: true,
        seq: 42,
      },
      {
        command_id: "cmd_agent-x_investigate_1780000000000001",
        topic: "exposure",
        observed_at: "2026-10-30T10:05:00Z",
        overall: "ok",
        verdict: "1 项证据（本调查不做安全判定）",
        findings_ok: 1,
        findings_warn: 0,
        findings_fail: 0,
        findings_unknown: 1,
        judged: false,
        seq: 43,
      },
    ],
  };
}

async function main() {
  // ① GET：路径 + 形状
  recorded = [];
  responder = () => Response.json(listPayload());
  const view = await fetchAgentInvestigations("agent/x y");
  assert(
    recorded[0].url.endsWith(
      "/api/v1/admin/agents/agent%2Fx%20y/investigations",
    ),
    `GET 路径或编码不对：${recorded[0].url}`,
  );
  assert(recorded[0].method === "GET", "GET 方法不对");
  assert(recorded[0].authorization === "Bearer admin-token-under-test", "缺少 admin bearer");
  assert(view.reportDir.configured === true, "report_dir.configured 应透传");
  assert(view.reportDir.path === "/data-plane/data/ivsrep", "report_dir.path 应透传");
  assert(view.latestCommand.commandId !== null, "最新命令应解析出来");
  assert(view.latestCommand.outcome === null, "outcome 的 null 是状态，不能变成 undefined");
  assert(
    view.latestCommand.claimedAt === null,
    "claimed_at 的 null 是状态（还没取走），不能变成 undefined",
  );
  assert(view.reports.length === 2, "报告列表应解析出来");
  assert(view.reports[0].findingsWarn === 1, "findings_warn 应解析出来");
  assert(view.reports[0].overall === "warn", "overall 应透传");
  // 新契约：`unknown` 计数与 `judged`。漏了它们，页面会把“读不到”当“正常”。
  assert(view.reports[0].findingsUnknown === 0, "findings_unknown 应解析出来");
  assert(view.reports[0].judged === true, "judged 应透传");
  assert(
    view.reports[1].findingsUnknown === 1,
    "证据型题目的 unknown 计数不能丢",
  );
  assert(view.reports[1].judged === false, "judged=false 不能被默认成 true");
  assert(view.latestCommand.requestedBy === "admin:9f2c1a7b3d40", "requested_by 应透传（审计回显）");
  assert(view.allowedTopics?.join(",") === "disk", "allowed_topics 应解析成数组");
  assert(view.grant?.inherited === false, "grant.inherited 应透传");
  assert(view.grant?.topics.join(",") === "disk", "grant.topics 应透传");
  assert(
    view.grant?.updatedBy === "admin:9f2c1a7b3d40",
    "grant.updated_by 应透传（审计回显）",
  );
  assert(view.effectiveTopics?.join(",") === "disk", "effective_topics 应透传");
  assert(view.quota?.limitPerHour === 12, "quota.limit_per_hour 应透传（页面靠它解释 429）");
  assert(view.quota?.usedLastHour === 3, "quota.used_last_hour 应透传");
  assert(view.retentionDays === 7, "retention_days 应透传");
  assert(view.capabilities?.privileged === true, "capabilities.privileged 应透传");
  assert(view.capabilities?.surfaces.join(",") === "disk", "capabilities.surfaces 应透传");

  // ①b S3 之前的老网关（没这三个字段）：`null` = 「不知道」，不能读成 `[]`/false
  const legacy = normalizeAgentInvestigations({
    agent_id: "agent-x",
    report_dir: { configured: true, path: "/x" },
    latest_command: commandPayload(),
    reports: [],
  });
  assert(legacy.allowedTopics === null, "缺 allowed_topics 必须读成 null（不是 []）");
  assert(legacy.retentionDays === null, "缺 retention_days 必须读成 null");
  assert(legacy.quota === null, "缺 quota 必须读成 null（旧网关）");
  assert(legacy.grant === null, "缺 grant 必须读成 null（旧网关）");
  assert(legacy.effectiveTopics === null, "缺 effective_topics 必须读成 null");
  assert(legacy.capabilities === null, "缺 capabilities 必须读成 null");

  // ①c 空允许集是**真的**「一个都不许」：不能与上一例混为一谈
  const noneAllowed = normalizeAgentInvestigations({
    ...listPayload(),
    allowed_topics: [],
    capabilities: null,
  });
  assert(noneAllowed.allowedTopics?.length === 0, "空允许集要保留成 []");
  assert(noneAllowed.capabilities === null, "capabilities: null = 还没上报");

  // ①d 认领时刻（阶段回报 `accepted`）：页面靠它把「等待认领」换成「调查中」。
  const claimed = normalizeAgentInvestigations({
    ...listPayload(),
    latest_command: {
      ...commandPayload(),
      claimed_at: "2026-10-30T10:00:02Z",
    },
  });
  assert(
    claimed.latestCommand.claimedAt === "2026-10-30T10:00:02Z",
    "claimed_at 有值时应透传（页面据此显示「调查中」）",
  );
  assert(
    claimed.latestCommand.outcome === null,
    "认领不是终态：outcome 仍应为 null",
  );

  // ①e 老网关（没有 `claimed_at` 这个字段）：读成 `null`（= 不知道/没认领），不能判契约漂移。
  const legacyCommand: Record<string, unknown> = { ...commandPayload() };
  delete legacyCommand.claimed_at;
  const noClaimedField = normalizeAgentInvestigations({
    ...listPayload(),
    latest_command: legacyCommand,
  });
  assert(
    noClaimedField.latestCommand.claimedAt === null,
    "缺 claimed_at 的旧网关要读成 null，不能抛错",
  );

  // ② POST：字段名 + 空值不发
  recorded = [];
  responder = () =>
    Response.json({
      agent_id: "agent-x",
      capabilities: { surfaces: ["disk"], privileged: false },
      allowed_topics: ["disk"],
      command: commandPayload(),
    });
  const launched = await launchAgentInvestigation("agent-x", {
    topic: "disk",
    path: "   ",
    top: 5,
  });
  assert(
    recorded[0].url.endsWith("/api/v1/admin/agents/agent-x/investigations"),
    `POST 路径不对：${recorded[0].url}`,
  );
  assert(recorded[0].method === "POST", "POST 方法不对");
  const body = JSON.parse(recorded[0].body) as Record<string, unknown>;
  assert(body.topic === "disk", "POST 应带 topic");
  assert(body.top === 5, "POST 应带 top");
  assert(!("path" in body), "空白的 path 不能发（会被 agentd 当非法路径拒掉整条命令）");
  assert(launched.command.kind === "investigate", "下发返回应解析 kind");
  assert(launched.capabilities?.privileged === false, "下发响应也应回带 capabilities（非 root = 部分答案）");
  assert(launched.allowedTopics?.join(",") === "disk", "下发响应也应回带 allowed_topics");

  // ②b 其它题目（telemetry-health）按 topic 原样下发，没给的参数不出现在 body。
  recorded = [];
  await launchAgentInvestigation("agent-x", { topic: "telemetry-health" });
  assert(
    recorded[0].url.endsWith("/api/v1/admin/agents/agent-x/investigations"),
    `telemetry-health POST 路径不对：${recorded[0].url}`,
  );
  assert(recorded[0].method === "POST", "telemetry-health POST 方法不对");
  const telemetryBody = JSON.parse(recorded[0].body) as Record<string, unknown>;
  assert(telemetryBody.topic === "telemetry-health", "telemetry-health 应原样下发");
  assert(!("top" in telemetryBody), "未给的 top 不应出现在 body");

  // ③ GET 单份报告：路径编码
  recorded = [];
  responder = () =>
    Response.json({
      agent_id: "agent-x",
      command_id: "cmd-1",
      report: { command_id: "cmd-1", topic: "disk", findings: [] },
    });
  const detail = await fetchAgentInvestigationReport("agent-x", "cmd-1");
  assert(
    recorded[0].url.endsWith("/api/v1/admin/agents/agent-x/investigations/cmd-1"),
    `报告路径不对：${recorded[0].url}`,
  );
  assert((detail.report as { topic?: string }).topic === "disk", "报告正文应透传");

  // ④ 契约漂移要冒出来
  let threw = false;
  try {
    normalizeAgentInvestigations({ agent_id: "agent-x" });
  } catch {
    threw = true;
  }
  assert(threw, "缺 report_dir / reports 时应抛错，不能静默成空列表");

  // ⑤ 未知 outcome 是漂移（终态是闭集）
  threw = false;
  try {
    normalizeAgentInvestigations({
      ...listPayload(),
      latest_command: { ...commandPayload(), outcome: "exploded" },
    });
  } catch {
    threw = true;
  }
  assert(threw, "未知 outcome 应抛错");

  // ⑤b capabilities 形状漂移（缺 privileged）也要冒出来：否则「是否 root」会静默成 false
  threw = false;
  try {
    normalizeAgentInvestigations({
      ...listPayload(),
      capabilities: { surfaces: ["disk"] },
    });
  } catch {
    threw = true;
  }
  assert(threw, "capabilities 缺 privileged 应抛错");

  // ⑤c 允许集类型漂移（数字）也要冒出来
  threw = false;
  try {
    normalizeAgentInvestigations({ ...listPayload(), allowed_topics: [1] });
  } catch {
    threw = true;
  }
  assert(threw, "allowed_topics 非字符串数组应抛错");

  // ⑤e 授权漂移（缺 inherited）也要冒出来：否则“继承/全关”会被读成同一件事。
  threw = false;
  try {
    normalizeAgentInvestigations({
      ...listPayload(),
      grant: { topics: [] },
    });
  } catch {
    threw = true;
  }
  assert(threw, "grant 缺 inherited 应抛错");
  threw = false;
  try {
    normalizeAgentInvestigations({
      ...listPayload(),
      quota: { used_last_hour: 3 },
    });
  } catch {
    threw = true;
  }
  assert(threw, "quota 缺 limit_per_hour 应抛错");

  // ⑦ PUT / DELETE 授权：路径 / 方法 / body / 回包
  const grantPayload = () => ({
    agent_id: "agent-x",
    grant: {
      inherited: true,
      topics: [],
      updated_at: null,
      updated_by: null,
    },
    effective_topics: ["disk"],
  });

  recorded = [];
  responder = () => Response.json(grantPayload());
  const saved = await setAgentInvestigationGrant("agent-x", ["disk"]);
  assert(
    recorded[0].url.endsWith("/api/v1/admin/agents/agent-x/investigations/grant"),
    `PUT 路径不对：${recorded[0].url}`,
  );
  assert(recorded[0].method === "PUT", "授权必须用 PUT");
  assert(
    JSON.stringify(JSON.parse(recorded[0].body)) === JSON.stringify({ topics: ["disk"] }),
    `PUT body 不对：${recorded[0].body}`,
  );
  assert(saved.grant.inherited === true, "回包 grant 应解析");
  assert(saved.effectiveTopics.join(",") === "disk", "回包 effective_topics 应解析");

  recorded = [];
  responder = () => Response.json(grantPayload());
  await resetAgentInvestigationGrant("agent-x");
  assert(recorded[0].method === "DELETE", "恢复继承必须用 DELETE");
  assert(
    recorded[0].url.endsWith("/api/v1/admin/agents/agent-x/investigations/grant"),
    `DELETE 路径不对：${recorded[0].url}`,
  );

  // ⑧ 404 透传成 ApiError（页面据此区分「旧网关」与「未知主机」）
  responder = () => new Response("unknown agent agent-x", { status: 404 });
  let error: unknown = null;
  try {
    await fetchAgentInvestigations("agent-x");
  } catch (caught) {
    error = caught;
  }
  assert(error instanceof ApiError, "404 应抛 ApiError");
  assert((error as ApiError).status === 404, "404 状态应保留");

  // ⑦ 403 / 409 / 429 的稳定码要透传：页面靠 `code` 把「关面 / 升级 / 等额度」分成三种处置。
  //    尤其是 429：它与「认证失败太多」同码，页面必须能按 `code` 区分，否则会说错话。
  const gated = [
    [403, "investigation_not_allowed"],
    [409, "investigation_unsupported"],
    [429, "investigation_quota_exceeded"],
  ] as const;
  for (const [status, code] of gated) {
    responder = () =>
      Response.json({ error: { code, message: "denied" } }, { status });
    let caught: unknown = null;
    try {
      await launchAgentInvestigation("agent-x", { topic: "disk" });
    } catch (thrown) {
      caught = thrown;
    }
    assert(caught instanceof ApiError, `${code} 应抛 ApiError`);
    assert((caught as ApiError).status === status, `${code} 状态应保留`);
    assert((caught as ApiError).code === code, `${code} 稳定码应透传`);
  }

  // ⑨ 前端词表（授权页 / 调查页共用一份）：与网关词表同源（8 个 EvidenceTable 题面）。
  const expectedTopics = [
    "disk",
    "load",
    "accounts",
    "persistence",
    "exposure",
    "logins",
    "telemetry-health",
    "weak-passwords",
  ];
  assert(
    new Set(INVESTIGATION_TOPICS).size === INVESTIGATION_TOPICS.length,
    "前端词表不应有重复题目",
  );
  assert(
    INVESTIGATION_TOPICS.length === expectedTopics.length,
    `前端词表题数不对：${INVESTIGATION_TOPICS.join(",")}`,
  );
  assert(
    [...INVESTIGATION_TOPICS].sort().join(",") ===
      [...expectedTopics].sort().join(","),
    "前端词表应与网关词表一致",
  );
  for (const topic of expectedTopics) {
    assert(
      INVESTIGATION_TOPICS.includes(
        topic as (typeof INVESTIGATION_TOPICS)[number],
      ),
      `前端词表缺少题目 ${topic}`,
    );
    assert(
      investigationTopicLabel(topic).includes(topic),
      `题目 ${topic} 缺少人话标签`,
    );
    assert(
      investigationTopicName(topic).length > 0 &&
        investigationTopicName(topic) !== topic,
      `题目 ${topic} 缺少简称`,
    );
  }
  // 两个页面不得再各自维护一份本地 TOPICS（必须从共享模块取）。
  for (const file of [
    "InvestigationGrantsPanel.tsx",
    "SubsystemAgentInvestigationsPage.tsx",
  ]) {
    const source = readFileSync(
      new URL(`../src/components/${file}`, import.meta.url),
      "utf8",
    );
    assert(
      source.includes('from "../lib/investigationTopics"'),
      `${file} 应从共享词表模块导入`,
    );
    assert(
      !/const\s+TOPICS\s*=\s*\[/.test(source),
      `${file} 不应再定义本地 TOPICS 词表`,
    );
  }

  // 按题面构造参数：无参数题目绝不附带 top/path 等跨题参数（网关按题面校验，直接 400）。
  for (const topic of [
    "load",
    "accounts",
    "persistence",
    "exposure",
    "telemetry-health",
    "weak-passwords",
  ] as const) {
    const input = buildInvestigationLaunchInput({
      topic,
      path: "/var",
      top: "10",
      source: "10.0.0.0/24",
      since: "1700000000",
    });
    assert(
      JSON.stringify(input) === JSON.stringify({ topic }),
      `${topic} 不应携带任何参数：${JSON.stringify(input)}`,
    );
  }
  const diskInput = buildInvestigationLaunchInput({
    topic: "disk",
    path: " /var ",
    top: "5",
    source: "10.0.0.0/24",
    since: "1700000000",
  });
  assert(
    JSON.stringify(diskInput) ===
      JSON.stringify({ topic: "disk", path: "/var", top: 5 }),
    `disk 只应带 path/top：${JSON.stringify(diskInput)}`,
  );
  const loginsInput = buildInvestigationLaunchInput({
    topic: "logins",
    path: "/var",
    top: "20",
    source: " 10.0.0.0/24 ",
    since: "1700000000",
  });
  assert(
    JSON.stringify(loginsInput) ===
      JSON.stringify({
        topic: "logins",
        limit: 20,
        source: "10.0.0.0/24",
        since: 1700000000,
      }),
    `logins 只应带 limit/source/since：${JSON.stringify(loginsInput)}`,
  );
  const emptyDisk = buildInvestigationLaunchInput({
    topic: "disk",
    path: "  ",
    top: "",
    source: "",
    since: "",
  });
  assert(
    JSON.stringify(emptyDisk) === JSON.stringify({ topic: "disk" }),
    `空表单不应带空串参数：${JSON.stringify(emptyDisk)}`,
  );

  console.log("investigation contract: OK");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
