import { t } from "../i18n";
import type {
  AgentLocalCollectionView,
  ContainerFilters,
  ContentCatalogView,
  ContentTemplateView,
  MachineClass,
  StandingWork,
  StandingWorkStatus,
  WorkSpec,
  WorkSpecSource,
  WorkSpecUnit,
} from "../types";

/**
 * 工作状态与**漂移**的呈现口径（页面与契约测试共用一份，避免两处各写一套判断）。
 *
 * 漂移的定义来自模型：网关记的是**期望版本**（`plan_version`），Agent 回的是它手上
 * 那一版（确认回执）。两者不一致、或者从来没确认过，就是漂移 —— 前者说明 Agent 还没
 * 拉到新版本，后者说明它可能压根没拉到。两种要分开说，因为处置不同。
 */

/** 与全局设计变量同一套语气：ok / warn / crit / unknown。 */
export type WorkTone = "ok" | "warn" | "crit" | "unknown";

/** 采集结果（agentd 本机观测）。 */
export type CollectionStatus =
  | "ok"
  | "degraded"
  | "failed"
  | "unknown"
  | "paused";

/**
 * 采集结果的可读写法。逐项 getter 的理由同 [`STANDING_STATUS_LABEL`]（渲染期才求值）。
 *
 * `ok` 只代表**本轮没观测到失败**，不代表“有新数据”——安静的日志文件是正常态；
 * `paused` 不是故障（工作暂停 / 输出关闸）。这套语义的边界在契约里，别在页面上改。
 */
export const COLLECTION_STATUS_LABEL: Record<CollectionStatus, string> = {
  get ok() {
    return t("采集正常", "Collecting");
  },
  get degraded() {
    return t("部分失败", "Partially failing");
  },
  get failed() {
    return t("采集失败", "Collection failed");
  },
  get unknown() {
    return t("尚未观测", "Not observed yet");
  },
  get paused() {
    return t("未采集（暂停）", "Not collecting (paused)");
  },
};

export function collectionStatusLabel(status: string): string {
  const labels: Record<string, string> = COLLECTION_STATUS_LABEL;
  return labels[status] ?? status;
}

export const COLLECTION_STATUS_TONE: Record<CollectionStatus, WorkTone> = {
  ok: "ok",
  degraded: "warn",
  failed: "crit",
  unknown: "unknown",
  // 暂停不是错误：本就不该采（期望状态 / 输出关闸）。
  paused: "unknown",
};

export function collectionStatusTone(status: string): WorkTone {
  return COLLECTION_STATUS_TONE[status as CollectionStatus] ?? "unknown";
}

/**
 * 新模型（`prerequisites` / `result` / `reasons`）优先；旧 agentd 回退到 `status`。
 *
 * 采集结果的展示口径集中在这里，页面与契约测试共用一份。
 */
export function collectionLabelOf(collection: AgentLocalCollectionView): string {
  const result = collection.result;
  if (!result) {
    return collection.status
      ? collectionStatusLabel(collection.status)
      : t("未上报", "Not reported");
  }
  switch (result) {
    case "success":
      return t("采集正常", "Collecting");
    case "partial":
      return t("部分失败", "Partially failing");
    case "failure":
      return t("采集失败", "Collection failed");
    case "cancelled":
      return collection.prerequisites === "blocked"
        ? t("待就绪", "Not ready")
        : t("未采集（暂停）", "Not collecting (paused)");
    case "pending":
      return collection.prerequisites === "blocked"
        ? t("待就绪（等目标）", "Not ready (waiting)")
        : t("尚未观测", "Not observed yet");
    default:
      return result;
  }
}

export function collectionToneOf(collection: AgentLocalCollectionView): WorkTone {
  switch (collection.result) {
    case "success":
      return "ok";
    case "partial":
      return "warn";
    case "failure":
      return "crit";
    case "cancelled":
    case "pending":
      return "unknown";
    default:
      return collectionStatusTone(collection.status ?? "");
  }
}

/** 只有真正失败 / 部分失败才用醒目色；待就绪与未观测都是信息。 */
export function collectionIsBroken(
  collection: AgentLocalCollectionView,
): boolean {
  if (collection.result) {
    return collection.result === "failure" || collection.result === "partial";
  }
  // 旧 agentd 只有 `status`：failed / degraded 仍是故障，不能因为缺 `result` 就当正常。
  return collection.status === "failed" || collection.status === "degraded";
}

/** 「本机没有这个路径」的来源（agentd 报 `missing_input`）：**不适用**，不是故障。
 *
 * 采集目录是跳发行版的（`/var/log/secure` 只在 RHEL 系），一套清单在 Ubuntu 上必然
 * 有几条不存在。它们既不算“在采”，也不该被画成问题 —— 卡片单独一句
 * 「本机无此路径（不适用）」把它们列出来就够了。
 *
 * 面级已经坏了（failure / partial）时返回空：那时的原因行要留给**真正的原因**，
 * 而“本机没有”本身永远不会造成 failure（agentd 把它归为不适用）。
 */
export function collectionAbsentPaths(
  collection: AgentLocalCollectionView,
): string[] {
  if (collectionIsBroken(collection)) return [];
  return (collection.reasons ?? [])
    .filter((reason) => reason.kind === "missing_input" && reason.subject)
    .map((reason) => reason.subject);
}

/** 原因优先用结构化列表；旧 agentd 回退到 `detail`。
 *
 * 「本机没有这个路径」（`missing_input`）在面级**没坏**时不算问题：采集目录是跳发行版的，
 * Ubuntu 上必然缺 RHEL 那几条。那几条由卡片单独一句「本机无此路径（不适用）」说，
 * 不混进「采集结果」的毛病行里。面级确实失败了就照旧全列 —— 那时它就是失败的解释。
 */
export function collectionDetailText(
  collection: AgentLocalCollectionView,
): string {
  const reasons = collection.reasons ?? [];
  if (reasons.length > 0) {
    const broken = collectionIsBroken(collection);
    return reasons
      .filter((reason) => broken || reason.kind !== "missing_input")
      .map((reason) =>
        reason.subject ? `${reason.subject}: ${reason.detail}` : reason.detail,
      )
      .join("；");
  }
  return collection.detail;
}

/**
 * 常驻工作状态的可读写法。
 *
 * ⚠️ 每一项都写成 **getter**：`t()` 只能在**渲染期**求值 —— 写成普通字段就只算一次，
 * 切语言不会跟着变。保留 `LABEL[key]` 这种按 key 取的写法（页面与契约测试都那么用），
 * 到取值那一刻才按当前语言算。新代码可以用下面的 `standingStatusLabel()`。
 */
export const STANDING_STATUS_LABEL: Record<StandingWorkStatus, string> = {
  get active() {
    return t("生效中", "Active");
  },
  get paused() {
    return t("已暂停", "Paused");
  },
  get superseded() {
    return t("已被新版取代", "Superseded by a newer version");
  },
  get revoked() {
    return t("已撤回", "Revoked");
  },
};

/** 常驻工作状态的可读写法（渲染期函数）；认不出的状态原样露出，不编造。 */
export function standingStatusLabel(status: string): string {
  const labels: Record<string, string> = STANDING_STATUS_LABEL;
  return labels[status] ?? status;
}

export const STANDING_STATUS_TONE: Record<StandingWorkStatus, WorkTone> = {
  active: "ok",
  // 暂停不是错误：期望状态就是「暂不做」，Agent 没在做不算漂移。
  paused: "warn",
  superseded: "unknown",
  revoked: "unknown",
};

/** Agent 侧的执行状态（一次性工作）。逐项 getter 的理由同 [`STANDING_STATUS_LABEL`]。 */
export const ONE_SHOT_STATUS_LABEL: Record<string, string> = {
  get dispatched() {
    return t("已派发", "Dispatched");
  },
  get accepted() {
    return t("已接受", "Accepted");
  },
  get running() {
    return t("执行中", "Running");
  },
  get paused() {
    return t("已暂停", "Paused");
  },
  get succeeded() {
    return t("成功", "Succeeded");
  },
  get failed() {
    return t("失败", "Failed");
  },
  get timed_out() {
    return t("超时", "Timed out");
  },
  get canceled() {
    return t("已取消", "Canceled");
  },
  get expired() {
    return t("已过期", "Expired");
  },
};

export const ONE_SHOT_TERMINAL_STATUSES = [
  "succeeded",
  "failed",
  "timed_out",
  "canceled",
  "expired",
] as const;

export function oneShotStatusLabel(status: string): string {
  return ONE_SHOT_STATUS_LABEL[status] ?? status;
}

export function oneShotStatusTone(status: string): WorkTone {
  if (status === "succeeded") return "ok";
  if (status === "running" || status === "accepted") return "ok";
  if (status === "paused") return "warn";
  if (status === "failed" || status === "timed_out" || status === "expired")
    return "crit";
  return "unknown";
}

/** 漂移三态：从没确认 / 确认的是旧版本 / 已同步。 */
export type DriftKind = "never-acked" | "stale-ack" | "in-sync";

export function standingDrift(work: StandingWork): DriftKind {
  if (!work.ack) return "never-acked";
  if (work.ack.planVersion !== work.planVersion) return "stale-ack";
  return "in-sync";
}

/** 漂移三态的可读写法；逐项 getter 的理由同 [`STANDING_STATUS_LABEL`]。 */
export const DRIFT_LABEL: Record<DriftKind, string> = {
  get "never-acked"() {
    return t(
      "尚未确认：期望版本已下发，Agent 还没回报（它每 30 秒拉一次快照）",
      "Not acknowledged yet: the expected version was dispatched, but the Agent has not reported back (it polls a snapshot every 30 seconds)",
    );
  },
  get "stale-ack"() {
    return t(
      "确认的是旧版本：Agent 手上那份还没跟到当前版本",
      "Stale acknowledgement: the Agent's copy has not caught up with the current version",
    );
  },
  get "in-sync"() {
    return t("已确认", "Acknowledged");
  },
};

/** 漂移三态的可读写法（渲染期函数形式）。 */
export function driftLabel(kind: DriftKind): string {
  return DRIFT_LABEL[kind];
}

export const DRIFT_TONE: Record<DriftKind, WorkTone> = {
  "never-acked": "crit",
  "stale-ack": "warn",
  "in-sync": "ok",
};

/**
 * 「尚未确认」（原本写作「从未确认」）的**宽限期**（秒）。
 *
 * 授权刚下发时 Agent 还没来得及拉快照 —— 它每 30 秒拉一次，所以刚点完「授权」的几十秒内
 * `ack` 必然是 null。这时候把它标成红色「尚未确认：Agent 还没回报」是**冤枉它**（现场反馈
 * 「开授权时提示的信息过于危险」）。给 3 个拉取周期（90 秒）的余地，超过才按真的没回处理。
 */
export const FIRST_ACK_GRACE_SECONDS = 90;

/** 确认状态：比漂移三态多一个「刚授权，还在等 Agent 第一次快照」。 */
export type StandingAckState = DriftKind | "awaiting-ack";

/** 授权（或暂停/恢复等改动）距今多少秒；时间戳读不出来时返回 null（那就按老口径算漂移）。 */
function secondsSinceGrant(work: StandingWork, nowMs: number): number | null {
  const stamps = [work.effectiveFrom, work.updatedAt]
    .map((value) => Date.parse(value))
    .filter((value) => !Number.isNaN(value));
  if (stamps.length === 0) return null;
  return (nowMs - Math.max(...stamps)) / 1000;
}

/**
 * 带上**时间**的确认状态：刚授权（`FIRST_ACK_GRACE_SECONDS` 内）还没回确认 → `awaiting-ack`
 * （中性，不算漂移）；超过宽限期还没回 → `never-acked`（真漂移）。
 *
 * `nowMs` 由调用方在渲染期传进来 —— 这里是纯函数，便于单测；页面每次轮询重渲染时会重算，
 * 所以宽限期一到，徽标会在一个轮询周期内（≤5s）自己转成「尚未确认」并转红。
 */
export function standingAckState(
  work: StandingWork,
  nowMs: number,
): StandingAckState {
  const drift = standingDrift(work);
  if (drift !== "never-acked") return drift;
  const age = secondsSinceGrant(work, nowMs);
  if (age !== null && age <= FIRST_ACK_GRACE_SECONDS) return "awaiting-ack";
  return "never-acked";
}

/** 确认状态的可读写法；逐项 getter 的理由同 [`DRIFT_LABEL`]。 */
export const ACK_STATE_LABEL: Record<StandingAckState, string> = {
  get "awaiting-ack"() {
    return t(
      "等待首次确认：授权刚下发，Agent 每 30 秒拉一次快照，拉到后会回报",
      "Awaiting first acknowledgement: the authorization was just dispatched; the Agent polls a snapshot every 30 seconds and reports back afterwards",
    );
  },
  get "never-acked"() {
    return DRIFT_LABEL["never-acked"];
  },
  get "stale-ack"() {
    return DRIFT_LABEL["stale-ack"];
  },
  get "in-sync"() {
    return DRIFT_LABEL["in-sync"];
  },
};

/** 确认状态的色：等首次确认是**中性**（不是故障），真漂移才红/黄。 */
export const ACK_STATE_TONE: Record<StandingAckState, WorkTone> = {
  "awaiting-ack": "unknown",
  "never-acked": "crit",
  "stale-ack": "warn",
  "in-sync": "ok",
};

/** 该面由哪个采集器承接（工作不含工作级 capability，由单元各自决定）。 */
export function workCapabilities(spec: WorkSpec): string[] {
  const capabilities = new Set<string>();
  for (const unit of spec.units) capabilities.add(unit.capability);
  return [...capabilities].sort();
}

/** 一条采集来源的可读写法：`FileGlob /var/log/a*`。 */
export function sourceLabel(unit: WorkSpecUnit, index: number): string {
  const source = unit.sources[index];
  if (!source) return "";
  return sourceText(source);
}

/**
 * 一条来源的可读写法（`kind target`，带选择层）；与 [`sourceLabel`] 同一口径。
 *
 * 选择层（排除项 / 容器过滤器）不写出来的后果：同一个 `*.log` 在页面上看起来是
 * “采整个目录/整个集群”，而实际上剔掉了几个 —— 运维对账时会以为“该有的没采”。
 */
export function sourceText(source: WorkSpecSource): string {
  const parts: string[] = [];
  // 读法只在非默认时写：`none` 是绝大多数，写出来只是噪音。
  if (source.multiline && source.multiline !== "none") {
    parts.push(`read: ${source.multiline}`);
  }
  const selection = selectionText(source);
  if (selection) parts.push(selection);
  return `${source.kind} ${source.target}${parts.length ? ` (${parts.join("; ")})` : ""}`;
}

/**
 * 选择层（`excludeGlobs` + 容器过滤器 + 噪音行丢弃）的可读写法；空则返回空串。
 *
 * 抽出来给两处共用：派活视图（`WorkSpecSource`）与目录视图（`ContentUnitSourceView`）。
 * 两者字段同形，但以前只有前者写了排除项 —— 策展人在目录页看不到自己的选择。
 */
export function selectionText(source: {
  excludeGlobs: string[];
  /**
   * 文件名后缀白名单（自定义采集目录 / 策展目录）。旧数据里可能没有这个字段，所以是可选的。
   * 显示时补上点（`log` → `.log`）：与目录里的文件名形态一致，不会被误读成目录名。
   */
  suffixes?: string[];
  filters: ContainerFilters;
  /** 噪音行丢弃子串（W4）。旧数据里可能没有这个字段，所以是可选的。 */
  dropIfContains?: string[];
}): string {
  const parts: string[] = [];
  if (source.suffixes && source.suffixes.length > 0) {
    parts.push(
      `suffixes: ${source.suffixes
        .map((suffix) => (suffix.startsWith(".") ? suffix : `.${suffix}`))
        .join(", ")}`,
    );
  }
  if (source.excludeGlobs.length > 0) {
    parts.push(`exclude: ${source.excludeGlobs.join(", ")}`);
  }
  const filters: string[] = [];
  if (source.filters.namespaceIn.length > 0) {
    filters.push(`ns in [${source.filters.namespaceIn.join(", ")}]`);
  }
  if (source.filters.podNotIn.length > 0) {
    filters.push(`pod not in [${source.filters.podNotIn.join(", ")}]`);
  }
  // 容器名维度（M1.5）：k8s 与 Docker 两种载体都适用。文案用 `container` 而不是 `name`，
  // 与 pod 名区分开 —— 两者同时出现时，读起来才不会把“哪个名字”搞混。
  if (source.filters.nameIn.length > 0) {
    filters.push(`container in [${source.filters.nameIn.join(", ")}]`);
  }
  if (source.filters.nameNotIn.length > 0) {
    filters.push(`container not in [${source.filters.nameNotIn.join(", ")}]`);
  }
  if (filters.length > 0) {
    parts.push(filters.join("; "));
  }
  if (source.dropIfContains && source.dropIfContains.length > 0) {
    parts.push(`drop: ${source.dropIfContains.join(", ")}`);
  }
  return parts.join("; ");
}

/** 目标里有没有通配元字符（与模型 `has_glob_meta` 同一口径：`* ? [`）。 */
export function hasGlobMeta(target: string): boolean {
  return ["*", "?", "["].some((meta) => target.includes(meta));
}

/**
 * 这个目标是不是**显式单路径**：绝对路径、无通配。
 *
 * 只服务「单文件」语义（例如存在性裁剪只能对显式路径做）；带通配的目标走
 * [`isGlobPath`] / [`isFileTarget`]。
 */
export function isExplicitPath(target: string): boolean {
  return target.startsWith("/") && !hasGlobMeta(target);
}

/**
 * 这个目标是不是**受支持的文件族 glob**：绝对路径、有通配、不含 `**`。
 *
 * `**` 被拒不是保守：agentd 只扫 pattern 的固定前缀目录、`*` 不跨目录，
 * 递归展开既没实现也给不出上限（与 `wist_contracts::work::is_glob_path` 同口径）。
 */
export function isGlobPath(target: string): boolean {
  return (
    target.startsWith("/") && hasGlobMeta(target) && !target.includes("**")
  );
}

/** 采集端能承接的文件目标：显式绝对路径，或受支持的文件族 glob。 */
export function isFileTarget(target: string): boolean {
  return isExplicitPath(target) || isGlobPath(target);
}

/**
 * 定时导出器（`Exporter`）的已知 ID —— 与 `wist-contracts::work::EXPORTER_IDS` **同一份词表**。
 * 契约里没收录的 ID 一律不可采（旧网关发新 ID，或写错）。加一种就两侧一起改。
 */
export const EXPORTER_IDS = [
  "journalctl-unit",
  "journalctl-shutdown",
  "last-reboot",
  "nft-ruleset",
  "iptables-save",
  "smartctl",
  "dmesg",
  "auditd-execve",
  // 内核日志（W3）：有状态导出器（游标续读）；对页面而言仍是“可采来源”。
  "journalctl-kernel",
] as const;

/**
 * 把一个 `Exporter` 目标拆成 `(id, arg)`：`dmesg:panic` → `("dmesg", "panic")`。
 *
 * 与 `wist_contracts::work::parse_exporter_target` 同一口径：只按**第一个** `:` 拆；
 * 空 id / 含空白的 id 不是合法 ID。
 */
export function parseExporterTarget(target: string): { id: string; arg: string | null } | null {
  const [head, ...rest] = target.split(":");
  const id = head.trim();
  if (id === "" || /\s/.test(id)) return null;
  return { id, arg: rest.length > 0 ? rest.join(":") : null };
}

/** 这条 `Exporter` 目标的 ID 是不是**已知且已实现**的导出器。 */
export function isKnownExporter(target: string): boolean {
  const parsed = parseExporterTarget(target);
  return parsed !== null && (EXPORTER_IDS as readonly string[]).includes(parsed.id);
}

/** 关键进程签名前缀（与 `wist-contracts` 的 `KEY_PROCESS_SIGNATURE_PREFIXES` 同源）。 */
export const KEY_PROCESS_SIGNATURE_PREFIXES = [
  "unit",
  "exe",
  "port",
  "cmdline",
] as const;

/**
 * 校验 `KeyProcessMetrics` 的 `target`（签名列表）；能采返回 `null`，否则返回原因。
 *
 * 与 `wist-contracts::parse_key_process_target` **逐条对齐**：段两端空白容忍、值的内部
 * 不允许空白、前缀大小写敏感、`exe` 不许带路径、`port` 必须是 1..=65535 的十进制数。
 * 两侧判据不一致，页面就会把 agent 真能采的单元标成「未接」（或反过来）。
 */
export function keyProcessTargetIssue(target: string): string | null {
  if (target.trim() === "") return t("签名列表为空", "Empty signature list");
  for (const raw of target.split("|")) {
    const segment = raw.trim();
    if (segment === "")
      return t("`|` 之间有空段", "Empty segment between `|`");
    const colon = segment.indexOf(":");
    if (colon < 0) return t("缺少 `前缀:`", "Missing `prefix:`");
    const prefix = segment.slice(0, colon);
    if (prefix === "") return t("缺少签名前缀", "Missing signature prefix");
    if (!(KEY_PROCESS_SIGNATURE_PREFIXES as readonly string[]).includes(prefix))
      return t("未知签名前缀 {prefix}", "Unknown signature prefix {prefix}", {
        prefix,
      });
    const value = segment.slice(colon + 1);
    if (value === "")
      return t("`前缀:` 后面没有值", "Empty value after `prefix:`");
    if (/\s/.test(value))
      return t("值里不许有空白", "Whitespace is not allowed in the value");
    if (prefix === "exe" && value.includes("/"))
      return t(
        "exe 只认 basename（不要写路径）",
        "exe takes a basename, not a path",
      );
    if (prefix === "port") {
      if (!/^\d+$/.test(value))
        return t("port 必须是十进制数字", "port must be decimal digits");
      const port = Number(value);
      if (port < 1 || port > 65535)
        return t("port 必须在 1..=65535", "port must be within 1..=65535");
    }
  }
  return null;
}

/**
 * 一条来源今天**能不能被采**（与模型 / agentd 的 `is_executable_source` 同一口径）。
 *
 * 这个判据必须与 agentd 完全一致：不一致就会出现「页面说可采、agent 拿到后报 unsupported」
 * 这种没人能发现的矛盾。加一种可采 kind 时，两侧一起改。
 *
 * `KeyProcessMetrics` 的 target 不是路径也不是周期，而是**签名列表**（见
 * [`keyProcessTargetIssue`]）；不校验就直接说“可采”会把配错的授权显示成正常。
 */
export function isExecutableSource(kind: string, target: string): boolean {
  if (kind === "FileGlob") return isFileTarget(target);
  if (kind === "MetricInterval") return true;
  if (kind === "Exporter") return isKnownExporter(target);
  if (kind === "KeyProcessMetrics") return keyProcessTargetIssue(target) === null;
  // 主机流记录：观测哪张网卡是**本机事实**，`target` 只认空或 `auto`
  //（与 contracts 的 `auto_target_only` + `accepts_target` 逐条对齐；写死网卡名不可采）。
  if (kind === "HostFlow")
    return target.trim() === "" || target.trim().toLowerCase() === "auto";
  // 网卡全流量：与 `HostFlow` 刚好相反 —— 网卡由**下发方**指定（`iface:<name>`）。
  // 逐条对齐 `wist-contracts::work::parse_interface_flow_target`。
  if (kind === "InterfaceFlow") return interfaceFlowTargetIssue(target) === null;
  // 四个自探域 + 容器指标：端点/目标只来自 agentd 本机自探，`target` 只认空或 `auto`。
  // 与 `wist-contracts` 的 `auto_target_only` + `accepts_target` 逐条对齐 ——
  // 这里漏掉它们，页面会把本该可采的数据库/消息队列/容器指标标成「未接」。
  if (
    kind === "KafkaCluster" ||
    kind === "MysqlInstance" ||
    kind === "PostgresInstance" ||
    kind === "DorisCluster" ||
    // 容器：采哪些容器是本机发现的事实（运行时根目录 / Docker socket）。
    kind === "ContainerMetrics"
  )
    return target.trim() === "" || target.trim().toLowerCase() === "auto";
  return false;
}

/** 内核接口名上限：`IFNAMSIZ - 1`。 */
const IFNAME_MAX_LEN = 15;

/**
 * `InterfaceFlow` 的 target 是否合法：`iface:<网卡名>`（与 contracts 同一套规则）。
 *
 * 返回**采不到的原因**（能采返回 `null`）。规则和 `parse_interface_flow_target` 逐条对齐：
 * 前缀大小写敏感、名字 1..=15 字节、字符集 `[A-Za-z0-9_.@-]`、不许空白；
 * `iface:auto` 拒绝（自动选卡属于 `HostFlow`）、`platform` 拒绝（那是目录里的声明，
 * 网关必须先落实成具体网卡名）。
 */
export function interfaceFlowTargetIssue(target: string): string | null {
  const value = target.trim();
  if (value === "")
    return t(
      "target 为空：全流量面需要 `iface:<网卡名>`",
      "Empty target: the full-traffic plane needs `iface:<name>`",
    );
  const prefix = "iface:";
  if (!value.startsWith(prefix))
    return t(
      "target 必须写成 `iface:<网卡名>`（自动选卡请用 HostFlow:auto）",
      "Target must be `iface:<name>` (use HostFlow:auto for the auto-discovered NIC)",
    );
  const name = value.slice(prefix.length);
  if (name === "")
    return t("`iface:` 后面没有网卡名", "`iface:` needs a NIC name");
  if (/\s/.test(name))
    return t("网卡名里不许有空白", "NIC name must not contain whitespace");
  if (name.toLowerCase() === "auto")
    return t(
      "`iface:auto` 不是网卡名（自动选卡请用 HostFlow:auto）",
      "`iface:auto` is not a NIC name (use HostFlow:auto for auto discovery)",
    );
  if (name.length > IFNAME_MAX_LEN)
    return t(
      "网卡名超过 {n} 字节（内核接口名上限）",
      "NIC name is longer than {n} bytes (kernel IFNAMSIZ limit)",
      { n: String(IFNAME_MAX_LEN) },
    );
  if (!/^[A-Za-z0-9_.@-]+$/.test(name))
    return t(
      "网卡名只能包含字母、数字、`_`、`-`、`.`、`@`",
      "NIC name may only contain letters, digits, `_`, `-`, `.`, `@`",
    );
  return null;
}

/**
 * 指标专属来源（只能挂在 `collect_metrics` 单元上）。
 *
 * 与网关 `is_collectable_source` 同一个判据：kind 合法但能力不对时，agentd 会把它归成
 * `collect_not_ready`。页面必须说同一句话，否则“页面说采、agent 说不采”没人能解释。
 */
const METRICS_ONLY_KINDS: readonly string[] = [
  "KafkaCluster",
  "MysqlInstance",
  "PostgresInstance",
  "DorisCluster",
  "KeyProcessMetrics",
  "ContainerMetrics",
];

/** 一条来源在这份工作里今天到底会不会被采（kind + target + 单元能力）。 */
export function sourceIsCollectable(
  unit: WorkSpecUnit,
  source: WorkSpecSource,
): boolean {
  if (!isExecutableSource(source.kind, source.target)) return false;
  if (METRICS_ONLY_KINDS.includes(source.kind))
    return unit.capability === "collect_metrics";
  return true;
}

/**
 * 一条来源**今天采不到**的原因；能采返回 `null`。
 *
 * 页面要把它如实标出来 —— 否则通配路径/导出器看起来和普通路径一样，运维会以为「已经采上了」。
 */
export function unsupportedSourceReason(
  kind: string,
  target: string,
): string | null {
  if (isExecutableSource(kind, target)) return null;
  if (kind === "FileGlob")
    return t(
      "不可采的路径（需绝对路径；不支持 `**` 递归）",
      "Unsupported path (absolute only; `**` is not supported)",
    );
  if (kind === "Exporter")
    return t("未知导出器（未实现）", "Unknown exporter (not implemented)");
  if (kind === "KeyProcessMetrics")
    return (
      keyProcessTargetIssue(target) ??
      t("关键进程签名列表不合法", "Invalid key-process signature list")
    );
  if (kind === "HostFlow")
    return t(
      "流记录只观测 agent 本机判定的对外网卡（target 只认 auto）",
      "Flow records watch the host-decided egress NIC (only `auto`)",
    );
  if (kind === "InterfaceFlow")
    return (
      interfaceFlowTargetIssue(target) ??
      t("全流量面的 target 不合法", "Invalid full-traffic plane target")
    );
  if (kind === "ContainerMetrics")
    return t(
      "容器指标只采本机发现的容器（target 只认 auto，不能写容器 id 或运行时路径）",
      "Container metrics collect locally discovered containers only (target must be `auto`)",
    );
  if (kind === "UnifiedLogPredicate")
    return t("统一日志谓词", "Unified log predicate");
  return t("未知类型 {kind}", "Unknown kind {kind}", { kind });
}

/** 工作里「今天采不到」的来源条数（摘要与告警用）。 */
export function unsupportedSourceCount(spec: WorkSpec): number {
  let total = 0;
  for (const unit of spec.units) {
    for (const source of unit.sources) {
      if (!sourceIsCollectable(unit, source)) total += 1;
    }
  }
  return total;
}

/**
 * 本机**实际会去 tail 的日志文件**（从授权折算，去重）。
 *
 * 这就是 agentd `state/work.json` 里 `standing[].tasks[].path` 的来源：agentd 用**同一份判据**
 * 折算（`is_executable_source`）。只有「可采的 `FileGlob`」会成为采集任务 ——
 * 指标周期与导出器不是文件；`**` / `~` / 统一日志谓词今天采不到。
 *
 * 返回的是**路径模式**（可能是 glob）：页面把它当「这个面在看哪个位置」读。
 *
 * 注意：本机配置里手工加的 `[telemetry.logs] file_inputs`（运维逃生舱）**不**在这里，
 * 也**不在** `work.json` 里 —— 它不来自任何采集面，只网关不知道、agent 自己知道。
 */
export function collectedLogFiles(spec: WorkSpec): string[] {
  const files: string[] = [];
  for (const unit of spec.units) {
    for (const source of unit.sources) {
      if (source.kind !== "FileGlob") continue;
      if (!isExecutableSource(source.kind, source.target)) continue;
      if (!files.includes(source.target)) files.push(source.target);
    }
  }
  return files;
}

/**
 * 这份授权里的**常驻观测面**（流记录）：`HostFlow` → 公网面，`InterfaceFlow` → 指定网卡。
 *
 * 为什么需要单独一个口径：流面**没有文件**。用「在采（N 个日志文件）」去量它，
 * 永远是 0，现场只能读到「这份授权里没有今天能采的日志文件」——而实际上它正在采
 * （2026-12-11 现场：`wt0` 已在采、记录也在上送，卡片却写「在采（0）」）。
 *
 * 返回按面去重后的展示文案，直接拿去拼一行。
 */
export function observedFlowPlanes(spec: WorkSpec): string[] {
  const seen = new Set<string>();
  for (const unit of spec.units) {
    for (const source of unit.sources) {
      if (source.kind === "HostFlow") {
        seen.add(t("公网面（自动选卡）", "Internet plane (auto NIC)"));
      } else if (source.kind === "InterfaceFlow") {
        const target = source.target.trim();
        const name = target.startsWith("iface:")
          ? target.slice("iface:".length)
          : target;
        seen.add(
          t("全流量面（{nic}）", "Full-traffic plane ({nic})", {
            nic: name || "?",
          }),
        );
      }
    }
  }
  return [...seen];
}

/**
 * 同一个文件被**两份以上工作**声明的路径 → 声明它的采集面清单（去重后只留 2+）。
 *
 * 一条路径被两份工作采 = agentd 会把它 tail 两遍（重复采集）。原先这件事是靠
 * 「本机在采的日志文件」那张汇总表看出来的（同一路径只列一行、把归属都挂上），
 * 那份汇总表已并进各工作卡的「在采文件」行，这个判据就得单独留着 ——
 * 不标出来，重复采集会藏在两张卡里，谁都看不见。
 */
export function duplicatedCollectedPaths(
  works: StandingWork[],
): Map<string, string[]> {
  const byPath = new Map<string, string[]>();
  for (const work of works) {
    for (const path of collectedLogFiles(work.spec)) {
      const owners = byPath.get(path);
      if (!owners) {
        byPath.set(path, [work.family]);
      } else if (!owners.includes(work.family)) {
        owners.push(work.family);
      }
    }
  }
  for (const [path, owners] of byPath) {
    if (owners.length < 2) byPath.delete(path);
  }
  return byPath;
}

/** 本机侧一次性工作的执行阶段（`AgentLocalOneShotWorkView.execution`）。逐项 getter 同前。 */
export const LOCAL_EXECUTION_LABEL: Record<string, string> = {
  get unexecuted() {
    return t("未开始", "Not started");
  },
  get executing() {
    return t("执行中", "Running");
  },
  get executed() {
    return t("已执行", "Executed");
  },
};

export function localExecutionLabel(execution: string): string {
  return LOCAL_EXECUTION_LABEL[execution] ?? execution;
}

/**
 * 工作里声明的指标周期（秒）；没有 `MetricInterval` 来源时返回 `null`。
 *
 * 与 agentd 的口径一致：取**最密**的那一个 —— 要得最急的才是上送频率的下界。
 */
export function metricIntervalSeconds(spec: WorkSpec): number | null {
  let tightest: number | null = null;
  for (const unit of spec.units) {
    for (const source of unit.sources) {
      if (source.kind !== "MetricInterval") continue;
      const seconds = parseIntervalSeconds(source.target);
      if (seconds === null) continue;
      tightest = tightest === null ? seconds : Math.min(tightest, seconds);
    }
  }
  return tightest;
}

/** 解析 `15s` / `5m`（与采集目录的写法一致）；认不出来返回 `null`。 */
export function parseIntervalSeconds(raw: string): number | null {
  const text = raw.trim();
  if (text.endsWith("s")) {
    const value = Number.parseInt(text.slice(0, -1).trim(), 10);
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (text.endsWith("m")) {
    const value = Number.parseInt(text.slice(0, -1).trim(), 10);
    return Number.isFinite(value) && value > 0 ? value * 60 : null;
  }
  return null;
}

/**
 * 机器类别 → 平台。
 *
 * 这份映射在网关侧也有一份（`platform_for_machine_class`），这里重复是为了**只把
 * 网关肯接受的面摆给运维**：机器类别的平台归属是模型里的闭合关系（Mac* → macos，
 * Linux* → linux），不会各自漂移；而让网关去回一个 409 再让用户猜原因，体验差得多。
 */
export function platformForMachineClass(
  machineClass: MachineClass,
): "macos" | "linux" | "windows" {
  if (machineClass === "MacDaily" || machineClass === "MacDev") return "macos";
  if (machineClass === "WindowsServer") return "windows";
  return "linux";
}

/** 平台 → **基线类别**（该平台最小集模板的键）。与网关 `baseline_machine_class` 同口径。 */
export function baselineClassForPlatform(
  platform: "macos" | "linux" | "windows",
): MachineClass {
  if (platform === "macos") return "MacDaily";
  if (platform === "windows") return "WindowsServer";
  return "LinuxHost";
}

/**
 * 这台机器**生效的类别**：分类行优先，没有就用平台事实兜底。
 *
 * 与网关 `ContentSet::effective_machine_class` / `template_for` 同口径：网关在“还没有分类行”
 * 时也会回落到平台基线模板，**能派活**。页面若把“没有 `machineClass`”当成“没上报过事实”，
 * 就会出现「agentd 在报、页面说没上报、一条面都不显示」—— 0.73.0 升级现场已撞。
 *
 * `null` = 连平台事实都没有（或平台不受支持）：那才是真的不知道该派什么。
 */
export function effectiveMachineClassForHost(
  machineClass: MachineClass | null | undefined,
  platform: string | null | undefined,
): MachineClass | null {
  const knownPlatform =
    platform === "macos" || platform === "linux" || platform === "windows";
  // 分类行与**已观测平台**矛盾时不信分类行：网关 `effective_machine_class` 也只看
  // “这个类别的平台是不是当前平台”，否则会拿一个 mac 的模板去给 linux 机器派活。
  if (
    machineClass &&
    (!knownPlatform || platformForMachineClass(machineClass) === platform)
  ) {
    return machineClass;
  }
  if (knownPlatform) return baselineClassForPlatform(platform);
  return null;
}

/**
 * 类别 → 模板：**精确命中优先，否则落平台基线模板**。
 *
 * 为什么需要回退：Linux 已经把 compute / data / host 三份模板合成了**一份**（面由
 * 单元的事实门裁剪），而历史数据里还有机器被判成 `LinuxData` / `LinuxCompute`。
 * 不回退它们就会看到“当前没有任何可采的采集面”（模板找不到），而网关其实照常能派。
 */
export function templateForClass(
  catalog: ContentCatalogView,
  machineClass: MachineClass,
): ContentTemplateView | undefined {
  const exact = catalog.templates.find(
    (candidate) => candidate.machineClass === machineClass,
  );
  if (exact) return exact;
  const baseline = baselineClassForPlatform(
    platformForMachineClass(machineClass),
  );
  return catalog.templates.find(
    (candidate) => candidate.machineClass === baseline,
  );
}

/** 一个可派的采集面及其就绪度（页面上就是一张「待授权」卡）。 */
export interface GrantableFamily {
  family: string;
  activeUnits: number;
  totalUnits: number;
  parseReady: boolean;
  /** 单元由每台机器自己配置（`ApplicationLog`）：没有知识库单元，目录在「采集目录」页。 */
  hostConfigured?: boolean;
}

/**
 * 这台机器**能派**的采集面 = 该机器类别模板覆盖的面 ∩ 该平台上**采集就绪**的面。
 *
 * 两个条件都得满足，而且各有各的理由：
 *   · 模板覆盖：不在模板里的面派了也取不到内容（网关回 409「模板不含此面」）；
 *   · 采集就绪：还没有能采的单元（没有 `status = active`）的面不许授权（渐进启用）。
 * 把两者取交集，页面上就不会摆出注定失败的选项。
 *
 * **不看解析就绪**（`ruleRef`）：采原文不需要解析规则。`parseReady` 只是随行带出去，
 * 让卡片能如实标一句「原文未归类」，而不是把两者搅在一起。
 */
export function grantableFamilies(
  catalog: ContentCatalogView,
  machineClass: MachineClass,
): GrantableFamily[] {
  const platform = platformForMachineClass(machineClass);
  const template = templateForClass(catalog, machineClass);
  if (!template) return [];
  const readiness = new Map(
    catalog.readiness
      .filter((entry) => entry.platform === platform && entry.ready)
      .map((entry) => [entry.family, entry]),
  );
  const fromTemplate = template.familyScope
    .map((family) => {
      const entry = readiness.get(family);
      if (!entry) return null;
      return {
        family,
        activeUnits: entry.activeUnits,
        totalUnits: entry.totalUnits,
        parseReady: entry.parseReady,
      };
    })
    .filter((entry): entry is GrantableFamily => entry !== null);

  // 按主机配置的面（`ApplicationLog`）：**没有**知识库单元，也不在任何模板的组成里
  // （模板按 pack 展开，而这一面没有单元）。它的可用性只取决于平台；
  // 目录/后缀来自这台机器的「采集目录」页，授权时由网关按配置物化。
  const hostConfigured: GrantableFamily[] = catalog.families
    .filter(
      (family) =>
        (family.origins?.includes("host_config") ??
          family.hostConfigured === true) &&
        (family.platforms.length === 0 || family.platforms.includes(platform)) &&
        !template.familyScope.includes(family.id),
    )
    .map((family) => ({
      family: family.id,
      activeUnits: 0,
      totalUnits: 0,
      parseReady: false,
      hostConfigured: true,
    }));

  return [...fromTemplate, ...hostConfigured].sort((left, right) =>
    left.family.localeCompare(right.family),
  );
}

/**
 * **还没授权**的可派面 = 可派的面 − 已经有常驻工作的面。
 *
 * 页面直接把这份清单摆成待授权的卡（授权按钮就在卡上），于是「哪些面在采」与
 * 「哪些面还能派」是同一屏里的一件事，不必另开一节再挑一遍面。
 *
 * 已经有工作的面**不**在这里：那一份就在它自己的卡上改参数重授（版本 +1），
 * 再摆一张卡就是同一个面两张卡了；被撤回的面不在 `standing` 里，自然回到这里。
 */
export function ungrantedFamilies(
  grantable: GrantableFamily[],
  standing: StandingWork[],
): GrantableFamily[] {
  const granted = new Set(standing.map((work) => work.family));
  return grantable.filter((entry) => !granted.has(entry.family));
}

/**
 * 这台机器**不能派**的面及原因（正好是上一条的补集）。
 *
 * 为什么要列出来：只给一三个可选面、不说缺什么，运维会以为「平台就只支持这些」；
 * 而真相往往是「采集要素还没齐」（或者来源类型 agentd 还执行不了）——
 * 那是进度问题，不是能力问题。
 */
export function blockedFamilies(
  catalog: ContentCatalogView,
  machineClass: MachineClass,
): { family: string; reason: string }[] {
  const platform = platformForMachineClass(machineClass);
  const template = templateForClass(catalog, machineClass);
  if (!template) {
    return [
      {
        family: "-",
        reason: t(
          "采集目录里没有机器类别 {machineClass} 的模板（网关授权时会回 409）",
          "The content catalog has no template for machine class {machineClass} (the gateway returns HTTP 409 on grant)",
          { machineClass },
        ),
      },
    ];
  }
  const readiness = new Map(
    catalog.readiness
      .filter((entry) => entry.platform === platform)
      .map((entry) => [entry.family, entry]),
  );
  return template.familyScope
    .map((family) => {
      const entry = readiness.get(family);
      if (entry && entry.ready) return null;
      const detail = entry
        ? t(
            "该面还没有采集就绪（status = active）的单元（{active}/{total}）",
            "This family has no collection-ready unit yet (status = active) ({active}/{total})",
            { active: entry.activeUnits, total: entry.totalUnits },
          )
        : t(
            "该平台上没有这个面的采集单元",
            "There is no collection unit for this family on this platform",
          );
      return { family, reason: detail };
    })
    .filter((entry): entry is { family: string; reason: string } => entry !== null)
    .sort((left, right) => left.family.localeCompare(right.family));
}

/** 工作里出现的采集单元总数与来源总数（摘要条用）。 */
export function specCounts(spec: WorkSpec): { units: number; sources: number } {
  return {
    units: spec.units.length,
    sources: spec.units.reduce(
      (total, unit) => total + unit.sources.length,
      0,
    ),
  };
}

/** 漂移的工作数（期望版本与确认版本不一致，或从来没确认过）。不含宽限期内的「等待首次确认」。 */
export function driftingCount(works: StandingWork[]): number {
  return works.filter((work) => standingDrift(work) !== "in-sync").length;
}

/**
 * 带时间的漂移计数：**刚授权、还在等首次确认**的那些不算漂移 —— 否则刚点完授权，摘要就跳成
 * 「漂移 6」，看着像自己刚把六台机器弄坏了。`nowMs` 由调用方在渲染期传入。
 */
export function driftingCountAt(works: StandingWork[], nowMs: number): number {
  return works.filter((work) => {
    const state = standingAckState(work, nowMs);
    return state !== "in-sync" && state !== "awaiting-ack";
  }).length;
}
