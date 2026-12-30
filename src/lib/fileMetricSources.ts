/**
 * 「指标文件来源」（`FileMetrics` 通用来源）的表单逻辑与请求体形状。
 *
 * 与 `customLogSources.ts` 同一做法：把能/不能提交的判据钉在纯函数里
 * （本仓没有组件渲染测试环境），字段形状与网关 `file_metric_sources.rs` /
 * `wist_contracts::work::FileMetricsSource` 同源：
 * - `source_id` 只允许 `[a-z0-9][a-z0-9-]{0,63}`；
 * - `path` 必须是**绝对、显式文件路径**（不支持通配符 / `..` / 反斜杠），
 *   且落在网关 `allowed_source_roots` 内；
 * - `interval` 只接受契约里的 `<正整数>s` / `<正整数>m`；
 * - `format` 首期只支持 `jsonl`。
 */

export const FILE_METRIC_SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const FILE_METRIC_STARTUP_POSITIONS = ["tail", "head"] as const;
export type FileMetricStartupPosition =
  (typeof FILE_METRIC_STARTUP_POSITIONS)[number];

export const MAX_FILE_METRIC_LABELS = 32;

/** 表单草稿（界面态，不是 wire 形态）。 */
export interface FileMetricSourceDraft {
  sourceId: string;
  path: string;
  interval: string;
  format: string;
  nameField: string;
  valueField: string;
  /** 空串 = 不带时间戳（wire 上为 `null`）。 */
  timestampField: string;
  /** 逗号 / 空白分隔的允许 label 字段名。 */
  labelFieldsText: string;
  startupPosition: string;
}

/** `PUT …/file-metric-sources/{source_id}` 的请求体（snake_case，与网关一致）。 */
export interface FileMetricSourcePayload {
  path: string;
  interval: string;
  format: string;
  name_field: string;
  value_field: string;
  timestamp_field: string | null;
  label_fields: string[];
  startup_position: string;
}

export type FileMetricSourceValidation =
  | { ok: true; payload: FileMetricSourcePayload }
  | { ok: false; errors: string[] };

function hasControlChar(value: string): boolean {
  return /[\u0000-\u001f\u007f-\u009f]/.test(value);
}

/** 按逗号 / 空白切词（去空、保序去重）。 */
export function parseLabelFields(raw: string): string[] {
  const out: string[] = [];
  for (const token of raw.split(/[\s,]+/)) {
    const value = token.trim();
    if (value !== "" && !out.includes(value)) out.push(value);
  }
  return out;
}

/** 路径是否在 roots 内（**段级**匹配：`/data` 不含 `/database`）。 */
export function isUnderSourceRoots(path: string, roots: string[]): boolean {
  return roots.some((root) => {
    if (path === root) return true;
    const prefix = root.endsWith("/") ? root : `${root}/`;
    return path.startsWith(prefix);
  });
}

function nonEmptyNoControl(
  value: string,
  label: string,
  errors: string[],
): string {
  const trimmed = value.trim();
  if (trimmed === "") {
    errors.push(`${label}不能为空。`);
  } else if (hasControlChar(trimmed)) {
    errors.push(`${label}不能含控制字符。`);
  }
  return trimmed;
}

export function validateFileMetricSourceDraft(
  draft: FileMetricSourceDraft,
  allowedRoots: string[],
): FileMetricSourceValidation {
  const errors: string[] = [];

  const sourceId = draft.sourceId.trim();
  if (!sourceId) {
    errors.push("来源 ID 不能为空（如 wparse-monitor）。");
  } else if (!FILE_METRIC_SOURCE_ID_PATTERN.test(sourceId)) {
    errors.push(
      "来源 ID 只允许小写字母、数字与 `-`，必须以小写字母或数字开头，长度 ≤ 64。",
    );
  }

  const path = draft.path.trim();
  if (!path) {
    errors.push("文件路径不能为空（绝对路径，如 /data/out_dat/monitor.jsonl）。");
  } else if (!path.startsWith("/")) {
    errors.push("文件路径必须是绝对路径。");
  } else if (path.split("/").includes("..")) {
    errors.push("文件路径不能包含 `..`（那等于绕过 allowed_source_roots）。");
  } else if (path.includes("\\")) {
    errors.push("文件路径不支持 Windows 分隔符 `\\`（网关会拒收）。");
  } else if (hasControlChar(path)) {
    errors.push("文件路径不能含控制字符（含 NUL）。");
  } else if (/[*?[\]]/.test(path)) {
    errors.push("文件路径不能含通配符：这里只采一个显式文件。");
  } else if (path.endsWith("/")) {
    errors.push("文件路径必须指向一个文件，不能以 `/` 结尾。");
  } else if (!isUnderSourceRoots(path, allowedRoots)) {
    errors.push(
      `文件路径不在网关允许的 roots（${allowedRoots.join(", ")}）内；要采这里需改网关 [collection] 配置。`,
    );
  }

  const interval = draft.interval.trim();
  const intervalOk = /^[1-9]\d*[sm]$/.test(interval);
  if (!interval) {
    errors.push("采集周期不能为空（如 15s / 5m）。");
  } else if (!intervalOk) {
    errors.push("采集周期格式应为 <正整数>s 或 <正整数>m（如 15s / 5m）。");
  }

  const format = draft.format.trim();
  if (format !== "jsonl") {
    errors.push("格式首期只支持 jsonl。");
  }

  const nameField = nonEmptyNoControl(draft.nameField, "指标名字段", errors);
  const valueField = nonEmptyNoControl(draft.valueField, "指标值字段", errors);
  const timestampFieldRaw = draft.timestampField.trim();
  let timestampField: string | null = null;
  if (timestampFieldRaw !== "") {
    timestampField = nonEmptyNoControl(
      timestampFieldRaw,
      "时间戳字段",
      errors,
    );
  }

  const labelFields = parseLabelFields(draft.labelFieldsText);
  if (labelFields.length > MAX_FILE_METRIC_LABELS) {
    errors.push(`label 字段最多 ${MAX_FILE_METRIC_LABELS} 个。`);
  }
  for (const field of labelFields) {
    if (hasControlChar(field)) {
      errors.push(`label 字段 ${field} 不能含控制字符。`);
    }
  }

  const startupPosition = draft.startupPosition.trim();
  if (
    !(FILE_METRIC_STARTUP_POSITIONS as readonly string[]).includes(
      startupPosition,
    )
  ) {
    errors.push(`起始位置 ${startupPosition} 不在词表 [tail, head] 内。`);
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    payload: {
      path,
      interval,
      format,
      name_field: nameField,
      value_field: valueField,
      timestamp_field: timestampField,
      label_fields: labelFields,
      startup_position: startupPosition,
    },
  };
}

export function emptyFileMetricSourceDraft(): FileMetricSourceDraft {
  return {
    sourceId: "",
    path: "",
    interval: "15s",
    format: "jsonl",
    nameField: "__name__",
    valueField: "values",
    timestampField: "ts",
    labelFieldsText: "",
    startupPosition: "tail",
  };
}

/** 常用应用的文件指标采集模板（只填机制参数，不改指标语义）。 */
export interface FileMetricSourcePreset {
  id: string;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
  descriptionEn: string;
  draft: Partial<FileMetricSourceDraft>;
}

export const FILE_METRIC_SOURCE_PRESETS: readonly FileMetricSourcePreset[] = [
  {
    id: "wparse-monitor",
    labelZh: "WarpParse 监控指标",
    labelEn: "WarpParse monitor",
    descriptionZh: "monitor.jsonl；保留 sink_group / sink_name",
    descriptionEn: "monitor.jsonl; keeps sink_group / sink_name",
    draft: {
      path: "/data/data-plane-run/data/out_dat/monitor.jsonl",
      interval: "15s",
      labelFieldsText: "sink_group, sink_name",
    },
  },
  {
    id: "wparse-monitor-full",
    labelZh: "WarpParse（含租户/网关）",
    labelEn: "WarpParse (tenant/gateway)",
    descriptionZh:
      "monitor.jsonl；保留 sink_group / sink_name / tenant_id / wist-gw_id",
    descriptionEn:
      "monitor.jsonl; keeps sink_group / sink_name / tenant_id / wist-gw_id",
    draft: {
      path: "/data/data-plane-run/data/out_dat/monitor.jsonl",
      interval: "15s",
      labelFieldsText: "sink_group, sink_name, tenant_id, wist-gw_id",
    },
  },
  {
    id: "generic-jsonl",
    labelZh: "通用 JSONL 指标",
    labelEn: "Generic JSONL metrics",
    descriptionZh: "自定义应用指标；不预设路径与动态 label",
    descriptionEn: "Custom app metrics; no preset path or dynamic labels",
    draft: {
      interval: "15s",
      labelFieldsText: "",
    },
  },
];

/** 应用模板：整套填入文件路径（示例）、周期与 Label 字段；保留编辑中的 sourceId。 */
export function applyFileMetricSourcePreset(
  preset: FileMetricSourcePreset,
  current: FileMetricSourceDraft,
): FileMetricSourceDraft {
  return {
    ...emptyFileMetricSourceDraft(),
    ...preset.draft,
    sourceId: current.sourceId,
  };
}

export function fileMetricSourceDraftFromView(source: {
  sourceId: string;
  path: string;
  interval: string;
  format: string;
  nameField: string;
  valueField: string;
  timestampField: string | null;
  labelFields: string[];
  startupPosition: string;
}): FileMetricSourceDraft {
  return {
    sourceId: source.sourceId,
    path: source.path,
    interval: source.interval,
    format: source.format,
    nameField: source.nameField,
    valueField: source.valueField,
    timestampField: source.timestampField ?? "",
    labelFieldsText: source.labelFields.join(", "),
    startupPosition: source.startupPosition,
  };
}

export function startupPositionLabel(position: string): string {
  switch (position) {
    case "head":
      return "head（从头补采）";
    default:
      return "tail（只采新增）";
  }
}

/**
 * 从文件路径派生内部使用的 `source_id`（`monitor.jsonl` → `monitor`）。
 *
 * 它只是工作单元 / API 的稳定标识，不影响指标名与语义；用户不需要关心。
 * 同名的已存在 id 会追加 `-2`、`-3` …，避免覆盖另一条来源。
 */
export function deriveFileMetricSourceId(
  path: string,
  existingIds: string[] = [],
): string {
  const base = path.split("/").filter(Boolean).pop() ?? "file-metrics";
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  let id = stem
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (id === "") id = "file-metrics";
  if (!/^[a-z0-9]/.test(id)) id = `m-${id}`;
  id = id.slice(0, 64);
  if (!existingIds.includes(id)) return id;
  for (let index = 2; index < 1000; index += 1) {
    const suffix = `-${index}`;
    const candidate = `${id.slice(0, 64 - suffix.length)}${suffix}`;
    if (!existingIds.includes(candidate)) return candidate;
  }
  return `${id.slice(0, 56)}-x`;
}
