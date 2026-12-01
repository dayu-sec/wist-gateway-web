import { strict as assert } from "node:assert";
import {
  ApiError,
  deleteCustomLogSource,
  fetchCustomLogSources,
  normalizeCustomLogSources,
  putCustomLogSource,
  createCustomLogSource,
  setAdminApiToken,
} from "../src/api/admin";
import {
  CUSTOM_LOG_MULTILINE_MODES,
  MAX_SUFFIXES,
  canonicalSuffix,
  draftFromView,
  emptyDraft,
  isUnderSourceRoots,
  multilineLabel,
  parseLineList,
  parseSuffixInput,
  parseTokenList,
  validateCustomLogSourceDraft,
  type CustomLogSourceDraft,
} from "../src/lib/customLogSources";

/**
 * 契约测试：每机「自定义采集目录」（`ApplicationLog` 面）。
 *
 * 锁住最容易漂移的几件事：
 *   1. 表单解析：后缀用逗号/空白分隔、`log` 与 `.log` 去重、保留用户写法；
 *   2. 与网关同口径的预校验：目录要在 roots 内（段级）、后缀是字面尾巴而不是 pattern；
 *   3. 请求形状：路径编码、PUT 报文（snake_case 字段）、DELETE 方法；
 *   4. 归一化：`suffixes` / `missing_capabilities` 缺席 = 空数组（网关上「空就不发」）；
 *   5. 409（能力不齐）的稳定原因码留在 `ApiError.code`，不被吞成裸 HTTP。
 *
 * Usage: npm run test:custom-log-sources
 */

function assertOk(condition: unknown, message: string): void {
  assert.ok(condition, message);
}

// ── ① 表单解析 ──────────────────────────────────────────────────────────────

assert.deepEqual(parseTokenList("log, txt  out"), ["log", "txt", "out"]);
assert.deepEqual(parseTokenList("  , , "), []);
assert.deepEqual(parseTokenList("a\nb"), ["a", "b"]);

// 行列表**只按换行**切：子串里的空格是值的一部分（网关允许 `no such file`），
// 按空白切会把它拆成三条 —— 过滤面被放大，编辑回写还会把配置改坏。
assert.deepEqual(parseLineList("no such file"), ["no such file"]);
assert.deepEqual(parseLineList("a\r\nb\n\nb"), ["a", "b"]);
assert.deepEqual(parseLineList(""), []);

assert.equal(canonicalSuffix(".log"), "log");
assert.equal(canonicalSuffix("..log"), "log");
assert.equal(canonicalSuffix("log"), "log");

// 规范化后去重：`log` 与 `.log` 只留第一次出现的写法。
assert.deepEqual(parseSuffixInput("log, .log, txt"), ["log", "txt"]);
assert.deepEqual(parseSuffixInput(".log, log"), [".log"]);
// 只有点的项保留给校验层报错，不静默当成“不筛”。
assert.deepEqual(parseSuffixInput(". , , txt"), [".", "txt"]);

// ── ② roots 是段级匹配 ───────────────────────────────────────────────────────

const roots = ["/data", "/var/log"];
assertOk(isUnderSourceRoots("/data", roots), "/data 本身");
assertOk(isUnderSourceRoots("/data/logs/myproj", roots), "/data/... 之下");
assertOk(!isUnderSourceRoots("/database/pg", roots), "字符串前缀不算");
assertOk(!isUnderSourceRoots("/etc/myproj", roots), "没声明的 root");

// ── ③ 校验 + 请求体 ────────────────────────────────────────────────────────

function draft(patch: Partial<CustomLogSourceDraft> = {}): CustomLogSourceDraft {
  return {
    ...emptyDraft(),
    dir: "/data/logs/myproj",
    suffixesText: "log, .txt",
    ...patch,
  };
}

const good = validateCustomLogSourceDraft(draft(), roots);
assertOk(good.ok, `合法草稿应通过：${JSON.stringify(good)}`);
if (good.ok) {
  assert.equal(good.payload.dir, "/data/logs/myproj");
  assert.deepEqual(good.payload.suffixes, ["log", ".txt"]);
  assert.equal(good.payload.multiline, "none");
  assert.deepEqual(good.payload.exclude_globs, []);
  assert.deepEqual(good.payload.drop_if_contains, []);
}

// 不带后缀也合法（= 目录下所有普通文件）。
assertOk(validateCustomLogSourceDraft(draft({ suffixesText: "" }), roots).ok);

function rejects(patch: Partial<CustomLogSourceDraft>, needle: string): void {
  const result = validateCustomLogSourceDraft(draft(patch), roots);
  assertOk(!result.ok, `${JSON.stringify(patch)} 应被拒`);
  if (!result.ok) {
    assertOk(
      result.errors.some((error) => error.includes(needle)),
      `错误里应提到 ${needle}：${result.errors.join(" / ")}`,
    );
  }
}

rejects({ dir: "data/logs" }, "绝对路径");
rejects({ dir: "/data/../etc" }, "..");
rejects({ dir: "/data/logs/*" }, "通配符");
rejects({ dir: "/data/logs\\..\\etc" }, "Windows");
rejects({ dir: "/data/logs\u0000x" }, "控制字符");
// `]` 不是通配元字符（网关 `has_glob_meta` 只认 `*?[`），不能误拒。
assertOk(
  validateCustomLogSourceDraft(draft({ dir: "/data/logs/weird]" }), roots).ok,
  "含 `]` 的目录应放行",
);
rejects({ dir: "/" }, "根目录");
rejects({ dir: "/etc/myproj" }, "roots");
rejects({ suffixesText: "*.log" }, "通配符");
rejects({ suffixesText: "a/b" }, "路径分隔符");
rejects({ suffixesText: "." }, "只有点");
rejects({ suffixesText: "log\u0001" }, "控制字符");
rejects({ suffixesText: Array.from({ length: MAX_SUFFIXES + 1 }, (_, i) => `s${i}`).join(",") }, "最多");
rejects({ suffixesText: "x".repeat(33) }, "过长");
rejects({ multiline: "weird" }, "读法");
rejects({ excludeGlobsText: "relative/*.log" }, "绝对路径");
rejects({ dropIfContainsText: Array.from({ length: 9 }, (_, i) => `n${i}`).join("\n") }, "最多");
rejects({ detail: "x".repeat(513) }, "备注过长");

// 读法词表与网关同序（默认 none 在第一个）。
assert.equal(CUSTOM_LOG_MULTILINE_MODES[0], "none");
assertOk(multilineLabel("postgres_csv").includes("PostgreSQL"), "读法要有可读文案");

// `source_id` **不在表单里**：它是网关按目录派生的实现细节，不在草稿的类型里
// （编译期就挡住了 “往表单里塞 id” 这种写法）。

// 多词子串：校验与往返都不能被拆开。
const multiWord = validateCustomLogSourceDraft(
  draft({ dropIfContainsText: "no such file" }),
  roots,
);
assertOk(multiWord.ok, "多词子串应合法");
if (multiWord.ok) {
  assert.deepEqual(multiWord.payload.drop_if_contains, ["no such file"]);
}

// 编辑回填 → 再校验，产物应与原值一致。
const source = {
  sourceId: "myproj",
  dir: "/data/logs/myproj",
  suffixes: ["log", ".txt"],
  multiline: "indented",
  excludeGlobs: ["/data/logs/myproj/*.gz"],
  dropIfContains: ["healthcheck"],
  detail: "业务应用日志",
};
const edited = validateCustomLogSourceDraft(draftFromView(source), roots);
assertOk(edited.ok, "回填后应能重新校验通过");
if (edited.ok) {
  assert.deepEqual(edited.payload, {
    dir: "/data/logs/myproj",
    suffixes: ["log", ".txt"],
    multiline: "indented",
    exclude_globs: ["/data/logs/myproj/*.gz"],
    drop_if_contains: ["healthcheck"],
    detail: "业务应用日志",
  });
}

// ── ④ 请求形状 + 归一化 ────────────────────────────────────────────────────

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

let recorded: Recorded[] = [];
let responder: () => Response = () =>
  Response.json({
    agent_id: "agent 001",
    allowed_source_roots: ["/data", "/var/log"],
    work_status: "active",
    sources: [
      {
        agent_id: "agent 001",
        source_id: "myproj",
        dir: "/data/logs/myproj",
        suffixes: ["log", ".txt"],
        multiline: "none",
        exclude_globs: ["/data/logs/myproj/*.gz"],
        drop_if_contains: ["healthcheck"],
        detail: "业务应用日志",
        updated_by: "admin",
        updated_at: "2026-11-30T00:00:00Z",
        missing_capabilities: [],
      },
      {
        agent_id: "agent 001",
        source_id: "plain",
        dir: "/data/logs/plain",
        // 网关上「空就不发」：这两个键缺席必须读成空数组，而不是报契约漂移。
        multiline: "none",
        detail: "",
        updated_by: "admin",
        updated_at: "2026-11-30T00:00:00Z",
      },
    ],
  });

setAdminApiToken("token-1");
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  recorded.push({
    url: String(input),
    method: init?.method ?? "GET",
    authorization: headers.get("authorization") ?? "",
    body: typeof init?.body === "string" ? init.body : "",
  });
  return responder();
};

function last(): Recorded {
  const entry = recorded[recorded.length - 1];
  assert.ok(entry, "没有记录到请求");
  return entry;
}

const list = await fetchCustomLogSources("agent 001");
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/custom-log-sources",
  "路径与 agent_id 编码",
);
assert.equal(last().method, "GET");
assert.equal(last().authorization, "Bearer token-1");
assert.deepEqual(list.allowedSourceRoots, ["/data", "/var/log"]);
assert.equal(list.workStatus, "active");
assert.equal(list.sources.length, 2);
assert.deepEqual(list.sources[0].suffixes, ["log", ".txt"]);
assert.deepEqual(list.sources[0].excludeGlobs, ["/data/logs/myproj/*.gz"]);
assert.deepEqual(list.sources[0].missingCapabilities, []);
// 缺席 = 空数组。
assert.deepEqual(list.sources[1].suffixes, []);
assert.deepEqual(list.sources[1].dropIfContains, []);
assert.deepEqual(list.sources[1].missingCapabilities, []);

// PUT：路径带 source_id（编辑已有条目时原样带回），报文是 snake_case。
responder = () =>
  Response.json({
    source: {
      agent_id: "agent 001",
      source_id: "myproj",
      dir: "/data/logs/myproj",
      suffixes: ["log"],
      multiline: "none",
      exclude_globs: [],
      drop_if_contains: [],
      detail: "note",
      updated_by: "admin",
      updated_at: "2026-11-30T00:00:00Z",
      missing_capabilities: [],
    },
    work_status: "active",
  });
const put = await putCustomLogSource("agent 001", "my proj", {
  dir: "/data/logs/myproj",
  suffixes: ["log"],
  multiline: "none",
  exclude_globs: [],
  drop_if_contains: [],
  detail: "note",
});
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/custom-log-sources/my%20proj",
  "PUT 路径与 source_id 编码",
);
assert.equal(last().method, "PUT");
assert.deepEqual(JSON.parse(last().body), {
  dir: "/data/logs/myproj",
  suffixes: ["log"],
  multiline: "none",
  exclude_globs: [],
  drop_if_contains: [],
  detail: "note",
});
assert.equal(put.workStatus, "active");
assert.equal(put.source.sourceId, "myproj");

// POST：新增**不传 id**（由网关按目录派生），路径是集合端点。
responder = () =>
  Response.json({
    source: {
      agent_id: "agent 001",
      source_id: "data-logs-myproj",
      dir: "/data/logs/myproj",
      suffixes: ["log"],
      multiline: "none",
      exclude_globs: [],
      drop_if_contains: [],
      detail: "note",
      updated_by: "admin",
      updated_at: "2026-11-30T00:00:00Z",
      missing_capabilities: [],
    },
    work_status: "active",
  });
const created = await createCustomLogSource("agent 001", {
  dir: "/data/logs/myproj",
  suffixes: ["log"],
  multiline: "none",
  exclude_globs: [],
  drop_if_contains: [],
  detail: "note",
});
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/custom-log-sources",
  "POST 走集合端点（不带 id）",
);
assert.equal(last().method, "POST");
assert.equal(
  created.source.sourceId,
  "data-logs-myproj",
  "source_id 由网关派生并带回（页面不填）",
);

// DELETE：返回同步后的工作状态。
responder = () => Response.json({ work_status: "revoked" });
const removed = await deleteCustomLogSource("agent 001", "myproj");
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/custom-log-sources/myproj",
);
assert.equal(last().method, "DELETE");
assert.equal(removed.workStatus, "revoked");

// 409（能力不齐）：稳定原因码不能丢。
responder = () =>
  Response.json(
    {
      error: {
        code: "custom_log_source_unsupported",
        message: "this agent does not declare capabilities for [suffixes:literal]",
      },
    },
    { status: 409 },
  );
await assert.rejects(
  () =>
    putCustomLogSource("agent 001", "myproj", {
      dir: "/data/logs/myproj",
      suffixes: ["log"],
      multiline: "none",
      exclude_globs: [],
      drop_if_contains: [],
      detail: "",
    }),
  (error: unknown) => {
    assertOk(error instanceof ApiError, "应是 ApiError");
    const apiError = error as ApiError;
    assert.equal(apiError.status, 409);
    assert.equal(apiError.code, "custom_log_source_unsupported");
    return true;
  },
);

// 400：形状类拒收的原因码要保留（页面把它显示给运维）。
responder = () =>
  Response.json(
    { error: { code: "custom_log_source_invalid", message: "suffixes[0] 含通配符" } },
    { status: 400 },
  );
await assert.rejects(
  () =>
    putCustomLogSource("agent 001", "myproj", {
      dir: "/data/logs/myproj",
      suffixes: ["*.log"],
      multiline: "none",
      exclude_globs: [],
      drop_if_contains: [],
      detail: "",
    }),
  (error: unknown) => {
    assertOk(error instanceof ApiError, "应是 ApiError");
    assert.equal((error as ApiError).status, 400);
    assert.equal((error as ApiError).code, "custom_log_source_invalid");
    return true;
  },
);

// 真漂移：`sources` 不是数组要报错（页面据此报「契约不符」，而不是渲染空表）。
assert.throws(
  () => normalizeCustomLogSources({ agent_id: "a", sources: {} }),
  /customLogSources\.sources/,
);

console.log("custom log sources contract: OK (表单解析 / 校验 / 请求形状 / 归一化)");
