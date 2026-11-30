/**
 * 「自定义采集目录」（`ApplicationLog` 面）的表单逻辑与请求体形状。
 *
 * 为什么单独成模块：本仓没有组件渲染测试环境（无 jsdom），页面逻辑只能靠**纯函数 +
 * 契约测试**钉住（与 `logFilter.ts` / `metricsLabels.ts` 同一做法）。
 *
 * 形状判据与网关 / agentd **同源**（`wist_contracts::work::{validate_suffixes,
 * file_name_matches_suffixes}`）：
 * - 后缀是**字面文件名尾巴**，不是 pattern：`*.log` 这种写法在采集端永远对不上，
 *   所以在表单里就拒掉，而不是等网关 400 或 agent 采不到；
 * - `log` 与 `.log` 等价（规范化时去掉前导点），大小写敏感、必须整段结尾；
 * - 目录必须在 `allowed_source_roots` 内（段级匹配：`/data` 不含 `/database`）。
 *
 * 这些约束**不改变请求体**（发给网关的仍是用户输入的原文），只决定“能不能提交”。
 */

/** 可选的读法（与 `wist_contracts::work::MULTILINE_MODES` 同序；默认 `none`）。 */
export const CUSTOM_LOG_MULTILINE_MODES = [
  "none",
  "indented",
  "mysql_slow",
  "postgres_csv",
  "container_cri",
] as const;

export type CustomLogMultiline = (typeof CUSTOM_LOG_MULTILINE_MODES)[number];

/** `source_id` 的形状：`[a-z0-9][a-z0-9-]{0,63}`（网关写入时同一条正则）。 */
export const CUSTOM_LOG_SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** 与网关 / 契约一致的上限。 */
export const MAX_SUFFIXES = 8;
export const MAX_SUFFIX_BYTES = 32;
export const MAX_DROP_IF_CONTAINS = 8;
export const MAX_DROP_IF_CONTAINS_BYTES = 200;
export const MAX_DETAIL_CHARS = 512;

/** 一份「自定义采集目录」的表单草稿（界面态，不是 wire 形态）。 */
export interface CustomLogSourceDraft {
  sourceId: string;
  dir: string;
  /** 逗号 / 空白分隔，如 `log, .txt`。 */
  suffixesText: string;
  multiline: string;
  /** 换行或逗号分隔的绝对路径 glob。 */
  excludeGlobsText: string;
  /** 换行或逗号分隔的精确子串。 */
  dropIfContainsText: string;
  detail: string;
}

/** `PUT …/custom-log-sources/{source_id}` 的请求体（snake_case，与网关一致）。 */
export interface CustomLogSourcePayload {
  dir: string;
  suffixes: string[];
  multiline: string;
  exclude_globs: string[];
  drop_if_contains: string[];
  detail: string;
}

export type CustomLogSourceValidation =
  | { ok: true; payload: CustomLogSourcePayload }
  | { ok: false; errors: string[] };

/** 去掉前导点后的规范形式：`".log"` 与 `"log"` 是同一个后缀。 */
export function canonicalSuffix(suffix: string): string {
  return suffix.replace(/^\.+/, "");
}

/**
 * 按逗号 / 空白切词（去空、保序去重）。
 *
 * 用逗号**和**空白两种分隔符：运维习惯两种都能写（`log, txt` / `log txt`），
 * 而文件名后缀本身不可能包含空白。
 */
export function parseTokenList(raw: string): string[] {
  const out: string[] = [];
  for (const token of raw.split(/[\s,]+/)) {
    const value = token.trim();
    if (value !== "" && !out.includes(value)) out.push(value);
  }
  return out;
}

/**
 * 后缀输入 → 后缀数组：按**规范化值**去重（`log` 与 `.log` 只留第一个写法）。
 *
 * 保留用户输入的写法（不强行去掉点）：请求体里两种写法网关都接受，
 * 界面回显时也不该把用户写的东西改掉。
 */
export function parseSuffixInput(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const token of parseTokenList(raw)) {
    const canonical = canonicalSuffix(token);
    if (canonical !== "") {
      if (seen.has(canonical)) continue;
      seen.add(canonical);
    } else if (out.some((value) => canonicalSuffix(value) === "")) {
      // 空 / 只有点的项**不丢**：交给校验层报错（静默当成“不筛”会改变语义）。
      continue;
    }
    out.push(token);
  }
  return out;
}

/**
 * 绝对路径 glob / 噪音子串列表：**只按换行**切，去空、保序去重。
 *
 * 不能按空白/逗号切：两者都允许出现在值里（路径里有空格、子串就是一句话，
 * 如 `no such file`；网关的 `validate_drop_if_contains` 也允许内部空格）。
 * 按空白切会把一条拆成多条 —— 过滤面被放大、编辑回写还会把配置改坏。
 */
export function parseLineList(raw: string): string[] {
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const value = line.trim();
    if (value !== "" && !out.includes(value)) out.push(value);
  }
  return out;
}

/** 目录是否在 roots 内（**段级**匹配：`/data` 不含 `/database`）。 */
export function isUnderSourceRoots(dir: string, roots: string[]): boolean {
  return roots.some((root) => {
    if (dir === root) return true;
    const prefix = root.endsWith("/") ? root : `${root}/`;
    return dir.startsWith(prefix);
  });
}

function normalizeDirForCompare(dir: string): string {
  // 只做展示/比较用的轻规整：去掉末尾斜杠（`/data/` → `/data`），保留其它原样。
  return dir.length > 1 && dir.endsWith("/") ? dir.replace(/\/+$/, "") : dir;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** 控制字符（Unicode Cc，与 Rust `char::is_control` 同集）。 */
function hasControlChar(value: string): boolean {
  return /[\u0000-\u001f\u007f-\u009f]/.test(value);
}

/**
 * 表单校验 + 组装请求体。
 *
 * 错误文案是**可照着改**的一句（说清哪一条不成立），而不是泛泛的“表单不合法”。
 */
export function validateCustomLogSourceDraft(
  draft: CustomLogSourceDraft,
  allowedRoots: string[],
): CustomLogSourceValidation {
  const errors: string[] = [];

  if (!CUSTOM_LOG_SOURCE_ID_PATTERN.test(draft.sourceId.trim())) {
    errors.push(
      "source_id 必须是 [a-z0-9][a-z0-9-]{0,63}（小写字母 / 数字 / `-`，不超过 64 字符）。",
    );
  }

  const dir = normalizeDirForCompare(draft.dir.trim());
  if (dir === "") {
    errors.push("目录不能为空（绝对路径，如 /data/logs/myproj）。");
  } else if (!dir.startsWith("/")) {
    errors.push("目录必须是绝对路径。");
  } else if (dir.split("/").includes("..")) {
    errors.push("目录不能包含 `..`（那等于绕过 allowed_source_roots）。");
  } else if (dir.includes("\\")) {
    errors.push("目录不支持 Windows 分隔符 `\\`（网关会拒收）。");
  } else if (hasControlChar(dir)) {
    errors.push("目录不能含控制字符（含 NUL）。");
  } else if (/[*?[]/.test(dir)) {
    errors.push("目录不能含通配符：目录就是目录，文件名筛选用「后缀」。");
  } else if (dir === "/") {
    errors.push("不能采根目录（请给一个具体的日志目录）。");
  } else if (!isUnderSourceRoots(dir, allowedRoots)) {
    errors.push(
      `目录不在网关允许的 roots（${allowedRoots.join(", ")}）内；要采这里需改网关 [collection] 配置。`,
    );
  }

  const suffixes = parseSuffixInput(draft.suffixesText);
  if (suffixes.length > MAX_SUFFIXES) {
    errors.push(`后缀最多 ${MAX_SUFFIXES} 个。`);
  }
  for (const suffix of suffixes) {
    const canonical = canonicalSuffix(suffix);
    if (canonical === "") {
      errors.push("后缀不能只有点。");
    } else if (/[\s/\\]/.test(canonical)) {
      errors.push(`后缀 ${suffix} 不能含空白或路径分隔符。`);
    } else if (/[*?[]/.test(canonical)) {
      errors.push(`后缀 ${suffix} 不能含通配符（这里是字面后缀，不是 pattern）。`);
    } else if (hasControlChar(canonical)) {
      errors.push(`后缀 ${suffix} 不能含控制字符。`);
    } else if (byteLength(canonical) > MAX_SUFFIX_BYTES) {
      errors.push(`后缀 ${suffix} 过长（上限 ${MAX_SUFFIX_BYTES} 字节）。`);
    }
  }

  if (
    !(CUSTOM_LOG_MULTILINE_MODES as readonly string[]).includes(draft.multiline)
  ) {
    errors.push(`读法 ${draft.multiline} 不在词表内。`);
  }

  const excludeGlobs = parseLineList(draft.excludeGlobsText);
  for (const pattern of excludeGlobs) {
    if (!pattern.startsWith("/")) {
      errors.push(`排除项 ${pattern} 必须是绝对路径 glob。`);
    }
  }

  const dropIfContains = parseLineList(draft.dropIfContainsText);
  if (dropIfContains.length > MAX_DROP_IF_CONTAINS) {
    errors.push(`噪音行子串最多 ${MAX_DROP_IF_CONTAINS} 条。`);
  }
  for (const needle of dropIfContains) {
    if (byteLength(needle) > MAX_DROP_IF_CONTAINS_BYTES) {
      errors.push(`噪音子串过长（上限 ${MAX_DROP_IF_CONTAINS_BYTES} 字节）。`);
    }
    if (hasControlChar(needle)) {
      errors.push("噪音子串不能含控制字符。");
    }
  }

  const detail = draft.detail.trim();
  if (Array.from(detail).length > MAX_DETAIL_CHARS) {
    errors.push(`备注过长（上限 ${MAX_DETAIL_CHARS} 字符）。`);
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    payload: {
      dir,
      suffixes,
      multiline: draft.multiline,
      exclude_globs: excludeGlobs,
      drop_if_contains: dropIfContains,
      detail,
    },
  };
}

/** 读法的展示文案（值仍是代码，别把标签写进请求体）。 */
export function multilineLabel(mode: string): string {
  switch (mode) {
    case "indented":
      return "indented（缩进续行）";
    case "mysql_slow":
      return "mysql_slow（MySQL slow log）";
    case "postgres_csv":
      return "postgres_csv（PostgreSQL csvlog）";
    case "container_cri":
      return "container_cri（CRI 容器日志）";
    default:
      return "none（一行一条）";
  }
}

/** 从已存在的配置回填表单（编辑态）。 */
export function draftFromView(source: {
  sourceId: string;
  dir: string;
  suffixes: string[];
  multiline: string;
  excludeGlobs: string[];
  dropIfContains: string[];
  detail: string;
}): CustomLogSourceDraft {
  return {
    sourceId: source.sourceId,
    dir: source.dir,
    suffixesText: source.suffixes.join(", "),
    multiline: source.multiline,
    excludeGlobsText: source.excludeGlobs.join("\n"),
    dropIfContainsText: source.dropIfContains.join("\n"),
    detail: source.detail,
  };
}

/** 空表单（新增态）：读法固定 `none`，其余留空。 */
export function emptyDraft(): CustomLogSourceDraft {
  return {
    sourceId: "",
    dir: "",
    suffixesText: "",
    multiline: "none",
    excludeGlobsText: "",
    dropIfContainsText: "",
    detail: "",
  };
}
