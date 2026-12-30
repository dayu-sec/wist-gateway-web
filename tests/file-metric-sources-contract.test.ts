import { strict as assert } from "node:assert";
import {
  deleteFileMetricSource,
  fetchFileMetricSources,
  normalizeFileMetricSources,
  putFileMetricSource,
  setAdminApiToken,
} from "../src/api/admin";
import {
  applyFileMetricSourcePreset,
  deriveFileMetricSourceId,
  emptyFileMetricSourceDraft,
  FILE_METRIC_SOURCE_PRESETS,
  fileMetricSourceDraftFromView,
  parseLabelFields,
  validateFileMetricSourceDraft,
  type FileMetricSourceDraft,
} from "../src/lib/fileMetricSources";

/**
 * 契约测试：每机「指标文件来源」（通用 FileMetrics / ApplicationMetrics）。
 *
 * 锁住：
 *   1. 表单校验与网关同口径（source_id / 绝对文件路径 / roots / 周期 / label 字段）；
 *   2. 请求形状：路径编码、PUT 报文 snake_case、DELETE 方法、响应是整张表；
 *   3. 归一化：`label_fields` 缺席 = 空数组、`timestamp_field` 可空。
 */

function assertOk(condition: unknown, message: string): void {
  assert.ok(condition, message);
}

const roots = ["/data", "/var/log"];

function draft(patch: Partial<FileMetricSourceDraft> = {}): FileMetricSourceDraft {
  return {
    ...emptyFileMetricSourceDraft(),
    sourceId: "wparse-monitor",
    path: "/data/out_dat/monitor.jsonl",
    labelFieldsText: "sink_group, sink_name instance",
    ...patch,
  };
}

const good = validateFileMetricSourceDraft(draft(), roots);
assertOk(good.ok, `合法草稿应通过：${JSON.stringify(good)}`);
if (good.ok) {
  assert.deepEqual(good.payload, {
    path: "/data/out_dat/monitor.jsonl",
    interval: "15s",
    format: "jsonl",
    name_field: "__name__",
    value_field: "values",
    timestamp_field: "ts",
    label_fields: ["sink_group", "sink_name", "instance"],
    startup_position: "tail",
  });
}

// 时间戳留空 → null（wire 上不带时间戳）。
const noTimestamp = validateFileMetricSourceDraft(
  draft({ timestampField: "" }),
  roots,
);
assertOk(noTimestamp.ok, "时间戳留空应合法");
if (noTimestamp.ok) assert.equal(noTimestamp.payload.timestamp_field, null);

// 周期支持 `5m`。
assertOk(validateFileMetricSourceDraft(draft({ interval: "5m" }), roots).ok);

function rejects(patch: Partial<FileMetricSourceDraft>, needle: string): void {
  const result = validateFileMetricSourceDraft(draft(patch), roots);
  assertOk(!result.ok, `${JSON.stringify(patch)} 应被拒`);
  if (!result.ok) {
    assertOk(
      result.errors.some((error) => error.includes(needle)),
      `错误里应提到 ${needle}：${result.errors.join(" / ")}`,
    );
  }
}

rejects({ sourceId: "" }, "来源 ID");
rejects({ sourceId: "Bad_ID" }, "来源 ID");
rejects({ path: "data/out_dat/monitor.jsonl" }, "绝对路径");
rejects({ path: "/data/../etc/shadow" }, "..");
rejects({ path: "/data/*/monitor.jsonl" }, "通配符");
rejects({ path: "/data/monitor.jsonl/" }, "不能以 `/` 结尾");
rejects({ path: "/etc/monitor.jsonl" }, "roots");
rejects({ interval: "0s" }, "采集周期");
rejects({ interval: "15" }, "采集周期");
rejects({ format: "csv" }, "jsonl");
rejects({ nameField: " " }, "指标名字段");
rejects({ startupPosition: "middle" }, "起始位置");

assert.deepEqual(parseLabelFields("a, b  a\nc"), ["a", "b", "c"]);

// 常用应用模板：WarpParse 自动带上 monitor 维度字段，且可直接通过表单校验。
const wparsePreset = FILE_METRIC_SOURCE_PRESETS.find(
  (preset) => preset.id === "wparse-monitor",
);
assertOk(wparsePreset, "应内置 WarpParse 监控指标模板");
const wparseDraft = applyFileMetricSourcePreset(
  wparsePreset!,
  emptyFileMetricSourceDraft(),
);
assert.equal(
  wparseDraft.path,
  "/data/data-plane-run/data/out_dat/monitor.jsonl",
  "从空表单选模板应填入示例路径",
);
assert.equal(wparseDraft.interval, "15s", "模板应设置采集周期");
assert.deepEqual(
  parseLabelFields(wparseDraft.labelFieldsText),
  ["sink_group", "sink_name"],
  "WarpParse 模板应保留 sink_group / sink_name",
);
const wparseValidated = validateFileMetricSourceDraft(
  { ...wparseDraft, sourceId: deriveFileMetricSourceId(wparseDraft.path) },
  roots,
);
assertOk(wparseValidated.ok, "WarpParse 模板应能通过表单校验");
if (wparseValidated.ok) {
  assert.deepEqual(wparseValidated.payload.label_fields, [
    "sink_group",
    "sink_name",
  ]);
}
// 模板作用于文件路径 + 周期 + Label 字段整套（已有内容会被模板覆盖）。
const customPath = "/data/custom/monitor.jsonl";
const applied = applyFileMetricSourcePreset(wparsePreset!, {
  ...emptyFileMetricSourceDraft(),
  path: customPath,
});
assert.equal(
  applied.path,
  "/data/data-plane-run/data/out_dat/monitor.jsonl",
  "模板应填入文件路径示例",
);
assert.deepEqual(
  parseLabelFields(applied.labelFieldsText),
  ["sink_group", "sink_name"],
  "模板应填入 label 字段",
);
const genericPreset = FILE_METRIC_SOURCE_PRESETS.find(
  (preset) => preset.id === "generic-jsonl",
);
assertOk(genericPreset, "应内置通用 JSONL 模板");
const genericApplied = applyFileMetricSourcePreset(
  genericPreset!,
  applied,
);
assert.equal(genericApplied.path, "", "通用模板应清空示例路径，由用户填写");
assert.equal(
  genericApplied.labelFieldsText,
  "",
  "通用模板应清空 label 字段",
);
assertOk(
  FILE_METRIC_SOURCE_PRESETS.length >= 2,
  "应提供多个常用应用/通用模板",
);

// 内部 source_id 由路径自动派生，同名时顺延，保证仍满足契约形状。
assert.equal(
  deriveFileMetricSourceId("/data/out_dat/monitor.jsonl"),
  "monitor",
);
assert.equal(
  deriveFileMetricSourceId("/data/out_dat/monitor.jsonl", ["monitor"]),
  "monitor-2",
);
assert.equal(
  deriveFileMetricSourceId("/data/My File.log"),
  "my-file",
);

// 编辑回填 → 再校验，产物与原值一致。
const source = {
  sourceId: "wparse-monitor",
  path: "/data/out_dat/monitor.jsonl",
  interval: "30s",
  format: "jsonl",
  nameField: "__name__",
  valueField: "values",
  timestampField: null,
  labelFields: ["sink_group"],
  startupPosition: "head",
};
const edited = validateFileMetricSourceDraft(
  fileMetricSourceDraftFromView(source),
  roots,
);
assertOk(edited.ok, "回填后应能重新校验通过");
if (edited.ok) {
  assert.deepEqual(edited.payload, {
    path: "/data/out_dat/monitor.jsonl",
    interval: "30s",
    format: "jsonl",
    name_field: "__name__",
    value_field: "values",
    timestamp_field: null,
    label_fields: ["sink_group"],
    startup_position: "head",
  });
}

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
    allowed_source_roots: ["/data"],
    work_status: "active",
    sources: [
      {
        source_id: "wparse-monitor",
        path: "/data/out_dat/monitor.jsonl",
        interval: "15s",
        format: "jsonl",
        name_field: "__name__",
        value_field: "values",
        timestamp_field: "ts",
        label_fields: ["sink_group"],
        startup_position: "tail",
      },
      {
        // 空就不发 / 可空字段缺席时的兼容形态。
        source_id: "plain",
        path: "/data/plain.jsonl",
        interval: "1m",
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

const list = await fetchFileMetricSources("agent 001");
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/file-metric-sources",
);
assert.equal(last().method, "GET");
assert.equal(last().authorization, "Bearer token-1");
assert.deepEqual(list.allowedSourceRoots, ["/data"]);
assert.equal(list.workStatus, "active");
assert.equal(list.sources.length, 2);
assert.equal(list.sources[0].sourceId, "wparse-monitor");
assert.equal(list.sources[0].timestampField, "ts");
assert.deepEqual(list.sources[0].labelFields, ["sink_group"]);
assert.deepEqual(list.sources[1].labelFields, []);
assert.equal(list.sources[1].timestampField, null);
assert.equal(list.sources[1].startupPosition, "tail");

const put = await putFileMetricSource("agent 001", "wparse monitor", {
  path: "/data/out_dat/monitor.jsonl",
  interval: "15s",
  format: "jsonl",
  name_field: "__name__",
  value_field: "values",
  timestamp_field: "ts",
  label_fields: ["sink_group"],
  startup_position: "tail",
});
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/file-metric-sources/wparse%20monitor",
);
assert.equal(last().method, "PUT");
assert.deepEqual(JSON.parse(last().body), {
  path: "/data/out_dat/monitor.jsonl",
  interval: "15s",
  format: "jsonl",
  name_field: "__name__",
  value_field: "values",
  timestamp_field: "ts",
  label_fields: ["sink_group"],
  startup_position: "tail",
});
assert.equal(put.workStatus, "active");

const removed = await deleteFileMetricSource("agent 001", "wparse-monitor");
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/file-metric-sources/wparse-monitor",
);
assert.equal(last().method, "DELETE");
assert.equal(removed.workStatus, "active");

assert.throws(
  () => normalizeFileMetricSources({ agent_id: "a", sources: {} }),
  /fileMetricSources\.sources/,
);

console.log("file metric sources contract: OK (校验 / 请求形状 / 归一化)");
