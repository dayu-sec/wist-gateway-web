import { adminUnauthorizedMessage } from "./adminApiError";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { ApiError, hasAdminAuth, isRateLimitedError } from "../api";
import {
  useAgentInvestigationReport,
  useAgentInvestigations,
  useLaunchAgentInvestigation,
} from "../hooks";
import { RateLimitNotice } from "./RateLimitNotice";
import { CopyButton } from "./CopyButton";
import { t } from "../i18n";
import { isEnglish } from "@dayu-sec/wist-web-core/i18n";
import {
  INVESTIGATION_TOPICS as TOPICS,
  investigationTopicLabel as topicLabel,
  investigationTopicName as topicName,
  type InvestigationTopic,
} from "../lib/investigationTopics";
import { buildInvestigationLaunchInput } from "../lib/investigationLaunch";
import { formatLocalDateTime } from "../lib/format";
import {
  classifyDetailLine,
  detailLines,
  evidenceOutcomeLabel,
  findingStatusLabel,
  legacyReachabilityHeadline,
  parseEvidenceNote,
  pickLocalized,
  pickLocalizedList,
} from "../lib/investigationReport";
import { AgentPageHeader } from "./AgentPageHeader";
import styles from "./SubsystemAgentInvestigationsPage.module.css";

interface SubsystemAgentInvestigationsPageProps {
  children?: React.ReactNode;
}


/**
 * 调查错误码 → 处置建议。
 *
 * 这五个码**都是“人该做什么”不同**，不能合并成一句“操作失败”：
 * 403 要改网关配置，409 要升级 / 提权 agent，429 要等额度，404 是保留期或还没落盘。
 * （码由 `wist-gateway` 的 `src/api/codes.rs` 定义。）
 */
function investigationErrorAdvice(
  code: string,
  detail?: string | null,
): string | null {
  switch (code) {
    case "investigation_not_allowed":
      return t(
        "本网关关闭了这个调查面（[investigations] allowed_topics）：要开放请改网关配置并重启。",
        "This gateway has disabled this investigation surface ([investigations] allowed_topics): change the gateway config and restart to enable it.",
      );
    case "investigation_unsupported":
      return t(
        "这台 Agent 不支持这个调查面：确认 agentd 已升级，并以 root / 系统服务运行。",
        "This agent does not support this investigation surface: check that agentd is upgraded and runs as root / a system service.",
      );
    case "investigation_quota_exceeded":
      return t(
        "这台 Agent 本小时的调查次数已用完（[investigations] max_per_agent_per_hour）：等额度恢复，或调高配置。",
        "This agent has used up its investigations for the hour ([investigations] max_per_agent_per_hour): wait for the quota to recover, or raise the limit.",
      );
    case "investigation_unknown_topic":
      return t(
        "网关不认识这个题目（只认网关词表里的调查主题）。",
        "The gateway does not know this topic (only topics in the gateway vocabulary are accepted).",
      );
    case "investigation_topic_moved":
      return t(
        "这个题目已迁出调查通道：自检、主机清单、限时观测、进程事实都有各自入口。",
        "This topic has moved out of the investigation channel: self-check, host inventory, timed watch and process facts each have their own entry.",
      );
    case "investigation_bad_params":
      return detail
        ? t("参数不合法：{detail}", "Invalid parameters: {detail}", {
            detail,
          })
        : t(
            "参数不合法（路径必须是绝对路径且不含 ..；条目 / 深度 / 时长由网关与 agentd 夹紧）。",
            "Invalid parameters (the path must be absolute and free of ..; count / depth / duration are clamped by the gateway and agentd).",
          );
    case "investigation_report_not_found":
      return t(
        "报告不在可见范围内：可能还没落盘（数据面回传要几十秒），或已超出保留期（[investigations] report_retention_days）。",
        "The report is not in the visible range: it may not have landed yet (the data plane takes tens of seconds), or it is older than the retention window ([investigations] report_retention_days).",
      );
    default:
      return null;
  }
}

function isUnknownAgentError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    /unknown agent/i.test(error.detail ?? "")
  );
}

function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // 调查专属码先看：它们各自的“人该做什么”完全不同（403 改配置 / 409 升级 / 429 等额度）。
    const advice = error.code
      ? investigationErrorAdvice(error.code, error.detail)
      : null;
    if (advice) return advice;
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (isUnknownAgentError(error))
      return t("网关不认识这台主机。", "The gateway does not know this host.");
    if (error.status === 404)
      return t(
        "网关没有这个接口（HTTP 404）：正在运行的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
        "The gateway has no such endpoint (HTTP 404): the running gateway is most likely an old build. Rebuild and restart it, then retry.",
      );
    return error.detail
      ? t(
          "网关返回 HTTP {status}：{detail}",
          "Gateway returned HTTP {status}: {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "Gateway returned HTTP {status}. Check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Load failed: the response does not match the current contract. Check the gateway and web versions.",
  );
}

function actionErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // 上送额度 429 与“鉴权失败太多” 429 同状态码：必须先按 `code` 分开，否则会把“等额度”
    // 说成“token 错了”。
    const advice = error.code
      ? investigationErrorAdvice(error.code, error.detail)
      : null;
    if (advice) return advice;
    if (error.status === 400) {
      return error.detail
        ? t("请求被拒绝：{detail}", "Request rejected: {detail}", {
            detail: error.detail,
          })
        : t("请求被拒绝（参数不合法）。", "Request rejected (invalid parameters).");
    }
    return loadErrorMessage(error);
  }
  return t("下发失败，请稍后重试。", "Failed to dispatch. Try again later.");
}

/**
 * 命令结果的显示文案（与 `wist_api::status::command_outcome` 同一词表）。
 *
 * `claimedAt` 不为空 = agent 已经取走、正在跑（阶段回报 `accepted`）：这时**不能**再显示
 * 「等待认领」—— 一条 `disk` 调查默认要扫 120s，整段扫描都会被误读成「命令丢了」。
 */
function outcomeLabel(outcome: string | null, claimedAt: string | null): string {
  switch (outcome) {
    case null:
      return claimedAt ? t("调查中", "Running") : t("等待认领", "Awaiting pickup");
    case "succeeded":
      return t("已完成", "Succeeded");
    case "failed":
      return t("失败", "Failed");
    case "no_uplink":
      return t("已完成（无上送通道）", "Succeeded (no uplink)");
    case "throttled":
      return t("已节流", "Throttled");
    case "stale":
      return t("已过期", "Stale");
    case "unsupported":
      return t("Agent 不支持", "Unsupported by agent");
    case "superseded":
      return t("已被后续请求取代", "Superseded");
    case "expired":
      return t("下发超时", "Expired");
    default:
      return outcome;
  }
}

function overallLabel(overall: string, judged: boolean): string {
  // 证据型题目（`judged=false`）：`ok` 不代表“这台机器安全”，只能说“表列完了”。
  if (!judged) return t("证据", "Evidence");
  switch (overall) {
    case "ok":
      return t("正常", "OK");
    case "warn":
      return t("警告", "Warning");
    case "fail":
      return t("有失败项", "Failures");
    default:
      return t("未知", "Unknown");
  }
}

interface ReportRow {
  label: string;
  value: string;
  note: string;
  noteEn: string;
}

interface ReportCoverage {
  checked: number;
  denied: number;
  skipped: number;
}

interface ReportFinding {
  id: string;
  status: string;
  title: string;
  titleEn: string;
  detail: string;
  detailEn: string;
  hint: string;
  hintEn: string;
  rows: ReportRow[];
  /** 读不到 / 被拒 / 跳过；旧报告与 `disk`/`load` 没有这一节。 */
  coverage: ReportCoverage | null;
}

interface ReportBody {
  verdict: string;
  verdictEn: string;
  observedAt: string;
  /** `false` = 只出证据、不做安全判定（当前 `exposure`）。 */
  judged: boolean;
  /** 能力边界（快照 / 未覆盖容器 / 非 root…）：不得被当成结论。 */
  limits: string[];
  limitsEn: string[];
  findings: ReportFinding[];
}

function readCoverage(value: unknown): ReportCoverage | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const number = (key: string) =>
    typeof record[key] === "number" ? (record[key] as number) : 0;
  return {
    checked: number("checked"),
    denied: number("denied"),
    skipped: number("skipped"),
  };
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

/**
 * 把报告正文收窄成页面能画的结构。
 *
 * `report` 是 **agentd 的原样对象**（网关不做字段建模），所以这里必须**防御式**读：
 * 结构对不上就返回 `null`，由页面降级成「原文」展示 —— 不猜、不把未知版本渲染成空表。
 */
function readReportBody(report: unknown): ReportBody | null {
  if (typeof report !== "object" || report === null) return null;
  const record = report as Record<string, unknown>;
  if (!Array.isArray(record.findings)) return null;
  const findings: ReportFinding[] = [];
  for (const item of record.findings) {
    if (typeof item !== "object" || item === null) continue;
    const finding = item as Record<string, unknown>;
    const rows: ReportRow[] = [];
    if (Array.isArray(finding.rows)) {
      for (const row of finding.rows) {
        if (typeof row !== "object" || row === null) continue;
        const cell = row as Record<string, unknown>;
        rows.push({
          label: stringField(cell, "label"),
          value: stringField(cell, "value"),
          note: stringField(cell, "note"),
          noteEn: stringField(cell, "note_en"),
        });
      }
    }
    findings.push({
      id: stringField(finding, "id"),
      status: stringField(finding, "status"),
      title: stringField(finding, "title"),
      titleEn: stringField(finding, "title_en"),
      detail: stringField(finding, "detail"),
      detailEn: stringField(finding, "detail_en"),
      hint: stringField(finding, "hint"),
      hintEn: stringField(finding, "hint_en"),
      rows,
      coverage: readCoverage(finding.coverage),
    });
  }
  return {
    verdict: stringField(record, "verdict"),
    verdictEn: stringField(record, "verdict_en"),
    observedAt: stringField(record, "observed_at"),
    // 旧报告没有这个字段：那些题都做安全判定，默认 true 是安全的。
    judged: record.judged !== false,
    limits: Array.isArray(record.limits)
      ? record.limits.filter((item): item is string => typeof item === "string")
      : [],
    limitsEn: Array.isArray(record.limits_en)
      ? record.limits_en.filter((item): item is string => typeof item === "string")
      : [],
    findings,
  };
}

/** 英文界面优先用报告里的 `_en` 字段；缺失时回退中文，保证旧报告仍可读。 */
function localizeReportBody(body: ReportBody, english: boolean): ReportBody {
  if (!english) return body;
  return {
    ...body,
    verdict: pickLocalized(body.verdict, body.verdictEn, true),
    limits: pickLocalizedList(body.limits, body.limitsEn, true),
    findings: body.findings.map((finding) => ({
      ...finding,
      title: pickLocalized(finding.title, finding.titleEn, true),
      detail: pickLocalized(finding.detail, finding.detailEn, true),
      hint: pickLocalized(finding.hint, finding.hintEn, true),
      rows: finding.rows.map((row) => ({
        ...row,
        note: pickLocalized(row.note, row.noteEn, true),
      })),
    })),
  };
}

function findingStatusClass(status: string): string {
  switch (status) {
    case "ok":
    case "warn":
    case "fail":
    case "unknown":
      return status;
    default:
      return "unknown";
  }
}

/** 结论行突出；观测/原因行降一档；拆老报告的一整行 `；` 文本为多行。 */
function FindingDetail({ finding }: { finding: ReportFinding }) {
  const headline = legacyReachabilityHeadline(finding);
  const lines = detailLines(finding.detail);
  if (headline === null && lines.length === 0) return null;
  return (
    <div className={styles.findingDetail}>
      {headline === null ? null : (
        <p className={styles.detailConclusion}>{headline}</p>
      )}
      {lines.map((line, index) => {
        const kind = classifyDetailLine(line);
        const className =
          kind === "conclusion"
            ? styles.detailConclusion
            : kind === "evidence"
              ? styles.detailEvidence
              : styles.detailLine;
        return (
          <p key={index} className={className}>
            {line}
          </p>
        );
      })}
    </div>
  );
}

/** 证据值列：可访问性闭集（reachable / timeout / …）显示中文，原始码放 title。 */
function EvidenceValue({ value }: { value: string }) {
  const label = evidenceOutcomeLabel(value);
  if (label === null) return <>{value}</>;
  return (
    <span className={styles.rowValue} title={value}>
      {label}
    </span>
  );
}

/** 证据备注：`key=value; …` 机器串拆成字段；普通说明保留原文。 */
function EvidenceNote({ note }: { note: string }) {
  if (note === "") return <>—</>;
  const fields = parseEvidenceNote(note);
  if (fields === null) return <span className={styles.rowNoteText}>{note}</span>;
  return (
    <span className={styles.noteFields}>
      {fields.map((field, index) => (
        <span
          key={`${field.key}-${index}`}
          className={styles.noteField}
          title={`${field.key}=${field.value}`}
        >
          <span className={styles.noteKey}>{field.label}：</span>
          <span className={styles.noteValue}>{field.display}</span>
        </span>
      ))}
    </span>
  );
}

export function SubsystemAgentInvestigationsPage(
  _props: SubsystemAgentInvestigationsPageProps,
) {
  const { agentId = "" } = useParams<{ agentId: string }>();
  const [topic, setTopic] = useState<string>(TOPICS[0]);
  const [path, setPath] = useState("");
  const [top, setTop] = useState("10");
  const [source, setSource] = useState("");
  const [since, setSince] = useState("");
  const [selectedCommandId, setSelectedCommandId] = useState<string | null>(
    null,
  );

  const investigations = useAgentInvestigations(agentId);
  const launch = useLaunchAgentInvestigation(agentId);
  const report = useAgentInvestigationReport(agentId, selectedCommandId);

  const view = investigations.data;
  const latest = view?.latestCommand;
  const hasToken = hasAdminAuth();

  /**
   * 网关是 S2 构建：`allowed_topics` / `capabilities` / `retention_days` 是 S3 才有的。
   * 用「`allowed_topics` 缺字段」当判据——不能把它当成「`[]` = 一个都不许」，否则旧网关会把菜单全锁死。
   */
  const legacyGateway = view !== undefined && view.allowedTopics === null;

  const capabilities = view?.capabilities ?? null;

  /**
   * 菜单可用性 = **本网关允许的面（配置 ∩ 词表）∩ agent 自报的面**。
   *
   * 两个条件的“为什么不能点”不同，所以分开留理由；一句“不可用”会让人不知道去找网关还是找 agent。
   */
  const topicStates = useMemo(() => {
    return TOPICS.map((item) => {
      if (view === undefined) return { topic: item, selectable: true, reason: "" };
      if (view.allowedTopics !== null && !view.allowedTopics.includes(item)) {
        return {
          topic: item,
          selectable: false,
          reason: t(
            "本网关没有开启这个调查面",
            "this gateway has not enabled it",
          ),
        };
      }
      if (!legacyGateway && view.effectiveTopics !== null) {
        if (view.effectiveTopics.includes(item)) {
          return { topic: item, selectable: true, reason: "" };
        }
        // 生效集漏了它：要么机器不会，要么这台机器没被授权 —— 两句得分开说。
        if (!capabilities?.surfaces.includes(item)) {
          return {
            topic: item,
            selectable: false,
            reason: t(
              "这台 Agent 没有上报这个调查面（旧 agentd / 未实现 / 当前平台不支持）",
              "this agent has not reported it (old agentd / not implemented / unsupported on this platform)",
            ),
          };
        }
        return {
            topic: item,
            selectable: false,
            reason: t(
              "这台机器未被授权（去「授权 → 调查授权」勾选）",
              "not granted to this agent (grant it on the Authorization page)",
            ),
          };
        }
        if (!legacyGateway && !capabilities?.surfaces.includes(item)) {
          return {
            topic: item,
            selectable: false,
            reason: t(
              "这台 Agent 没有上报这个调查面（旧 agentd / 未实现 / 当前平台不支持）",
              "this agent has not reported it (old agentd / not implemented / unsupported on this platform)",
            ),
          };
        }
      return { topic: item, selectable: true, reason: "" };
    });
  }, [view, capabilities, legacyGateway]);

  const selectableTopics = topicStates
    .filter((item) => item.selectable)
    .map((item) => item.topic);

  /** 当前选中的题目一旦变得不可点，就落到第一个可点的：不让表单停在一个必定被拒的值上。 */
  const effectiveTopic: InvestigationTopic | null = selectableTopics.includes(
    topic as InvestigationTopic,
  )
    ? (topic as InvestigationTopic)
    : (selectableTopics[0] ?? null);

  /** 「最近一次命令的报告到了没有」：没到就一直显示「报告未到」，别让人以为调查没做。 */
  const latestHasReport = useMemo(() => {
    if (!latest?.commandId || !view) return false;
    return view.reports.some((item) => item.commandId === latest.commandId);
  }, [latest?.commandId, view]);

  const reportBody = report.data
    ? (() => {
        const body = readReportBody(report.data.report);
        return body === null ? null : localizeReportBody(body, isEnglish());
      })()
    : null;

  return (
    <section className={styles.container}>
      {isRateLimitedError(investigations.error) ? (
        <RateLimitNotice error={investigations.error} />
      ) : null}

      <AgentPageHeader agentId={agentId} active="investigations" />

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>{t("发起调查", "Launch an investigation")}</h2>
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault();
            if (effectiveTopic === null) return;
            launch.mutate(
              buildInvestigationLaunchInput({
                topic: effectiveTopic,
                path,
                top,
                source,
                since,
              }),
            );
          }}
        >
          <div className={styles.topicBlock}>
            <span className={styles.topicBlockLabel}>{t("题目", "Topic")}</span>
            <div
              className={styles.topicTabs}
              role="tablist"
              aria-label={t("调查题目", "Investigation topic")}
            >
              {topicStates.map((item) => {
                const active = item.topic === effectiveTopic;
                const reason = item.selectable ? "" : ` — ${item.reason}`;
                return (
                  <button
                    key={item.topic}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={`${topicLabel(item.topic)}${reason}`}
                    className={`${styles.topicTab} ${active ? styles.topicTabActive : ""}`}
                    disabled={!item.selectable || !hasToken || launch.isPending}
                    onClick={() => setTopic(item.topic)}
                  >
                    <span className={styles.topicTabName}>
                      {topicName(item.topic)}
                    </span>
                    <span className={styles.topicTabId}>{item.topic}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {/* 扫描根只对 `disk` 有意义；新三题不接这个参数，显示出来只会让人以为能限定范围。 */}
          {effectiveTopic === "disk" ? (
            <label className={styles.field}>
              <span>{t("扫描根（可空）", "Scan root (optional)")}</span>
              <input
                type="text"
                value={path}
                placeholder={t(
                  "留空 = 由题目挑最紧张的挂载点",
                  "Empty = the topic picks the fullest mount",
                )}
                onChange={(event) => setPath(event.target.value)}
                disabled={!hasToken || launch.isPending}
              />
            </label>
          ) : null}
          {effectiveTopic === "logins" ? (
            <>
              <label className={styles.field}>
                <span>{t("来源 IP / CIDR（可空）", "Source IP / CIDR (optional)")}</span>
                <input
                  type="text"
                  value={source}
                  placeholder="10.0.0.0/24"
                  onChange={(event) => setSource(event.target.value)}
                  disabled={!hasToken || launch.isPending}
                />
              </label>
              <label className={`${styles.field} ${styles.fieldNarrow}`}>
                <span>{t("起始时间 unix 秒（可空）", "Since unix sec (optional)")}</span>
                <input
                  type="number"
                  min={0}
                  value={since}
                  onChange={(event) => setSince(event.target.value)}
                  disabled={!hasToken || launch.isPending}
                />
              </label>
            </>
          ) : null}
          {effectiveTopic === "disk" || effectiveTopic === "logins" ? (
            <label className={`${styles.field} ${styles.fieldNarrow}`}>
              <span>
                {effectiveTopic === "logins"
                  ? t("每节最多 N 条", "Max rows per section")
                  : t("列前 N 条", "Top N")}
              </span>
              <input
                type="number"
                min={1}
                max={effectiveTopic === "logins" ? 200 : 50}
                value={top}
                onChange={(event) => setTop(event.target.value)}
                disabled={!hasToken || launch.isPending}
              />
            </label>
          ) : null}
          <button
            type="submit"
            className={styles.primaryButton}
            disabled={!hasToken || launch.isPending || effectiveTopic === null}
          >
            {launch.isPending
              ? t("下发中…", "Dispatching…")
              : t("开始调查", "Start investigation")}
          </button>
        </form>
        {/* 走到这里 = 一个面都点不了。旧网关不进来（它会全列为可点），所以分三种原因。 */}
        {effectiveTopic === null ? (
          <p className={styles.warn}>
            {view?.allowedTopics?.length === 0
              ? t(
                  "本网关关闭了所有调查面（[investigations] allowed_topics = []）：要么改配置，要么用别的网关。",
                  "This gateway has disabled every investigation surface ([investigations] allowed_topics = []): change the config or use another gateway.",
                )
              : !legacyGateway &&
                  view?.grant !== null &&
                  view?.grant.topics.length === 0
                ? t(
                    "这台机器还没被授权任何调查面（默认全关，与采集面一致）：先到「授权 → 调查授权」勾选并保存。",
                    "No investigation surface is granted to this host yet (deny-by-default, same as collection families): grant it on the Authorization page first.",
                  )
                : t(
                    "这台 Agent 还没上报调查能力（旧 agentd / 刚升级）：等它下一次状态上报（≤3s）后再刷新。",
                    "This agent has not reported its investigation capabilities yet (old agentd / just upgraded): refresh after its next status report (≤3s).",
                  )}
          </p>
        ) : null}
        {capabilities && !capabilities.privileged ? (
          <p className={styles.warn}>
            {t(
              "这台 Agent 不是以 root / 系统服务运行：结果是部分答案（例如别的用户的目录大小可能算不全）。要完整答案请以 root 重跑。",
              "This agent does not run as root / a system service: the answer is partial (e.g. other users' directories may be undercounted). Re-run as root for the full picture.",
            )}
          </p>
        ) : null}
        {legacyGateway ? (
          <p className={styles.note}>
            {t(
              "网关是旧构建：没给按面授权与能力强求，菜单暂时全列出来，点下去仍可能被 403 / 409 拒。",
              "The gateway is an old build: it reports neither the allow-list nor capabilities, so every topic is listed for now; pressing it may still be rejected with 403 / 409.",
            )}
          </p>
        ) : null}
        {!hasToken ? (
          <p className={styles.note}>
            {t(
              "请先在登录页输入网关管理令牌后才能下发。",
              "Fill in the Admin Token in the top bar before dispatching.",
            )}
          </p>
        ) : null}
        {launch.error ? (
          <p className={styles.error}>{actionErrorMessage(launch.error)}</p>
        ) : null}

        {/*
         * 授权与额度：以前只有一条 403/429 的报错，人得去翻代码才知道“找哪个开关”。这里把
         * **生效值** 直接列出来，并在下面一行写清改哪里 —— 控制台只读，改完重启。
         */}
        {view ? (
          <>
            <dl className={styles.statusGrid}>
              <dt>{t("本小时额度", "Hourly quota")}</dt>
              <dd>
                {view.quota === null
                  ? t("未知（网关是旧构建）", "Unknown (old gateway build)")
                  : view.quota.limitPerHour === 0
                    ? t("不限", "Unlimited")
                    : `${view.quota.usedLastHour ?? "—"} / ${view.quota.limitPerHour}`}
              </dd>
              <dt>{t("报告保留", "Report retention")}</dt>
              <dd>
                {view.retentionDays === null
                  ? t("未知（网关是旧构建）", "Unknown (old gateway build)")
                  : view.retentionDays === 0
                    ? t("不限", "Unlimited")
                    : t("{days} 天", "{days} day(s)", { days: view.retentionDays })}
              </dd>
            </dl>
          </>
        ) : null}
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>{t("最近一次下发", "Latest dispatch")}</h2>
        {investigations.isLoading ? (
          <p className={styles.note}>{t("读取中…", "Loading…")}</p>
        ) : investigations.error ? (
          <p className={styles.error}>{loadErrorMessage(investigations.error)}</p>
        ) : latest?.commandId ? (
          <dl className={styles.statusGrid}>
            <dt>{t("命令", "Command")}</dt>
            <dd>
              <code>{latest.commandId}</code>
            </dd>
            {latest.requestedBy ? (
              <>
                <dt>{t("发起人", "Requested by")}</dt>
                <dd>
                  <code>{latest.requestedBy}</code>
                </dd>
              </>
            ) : null}
            <dt>{t("状态", "Status")}</dt>
            <dd>
              <span className={styles.statusPill}>{outcomeLabel(latest.outcome, latest.claimedAt)}</span>
              {latest.detail ? <span className={styles.statusDetail}>{latest.detail}</span> : null}
            </dd>
            <dt>{t("下发时刻", "Requested at")}</dt>
            <dd title={latest.requestedAt ?? undefined}>
              {formatLocalDateTime(latest.requestedAt)}
            </dd>
            <dt>{t("报告", "Report")}</dt>
            <dd>
              {latestHasReport
                ? t("已落盘", "Stored")
                : latest.outcome === null
                  ? latest.claimedAt
                    ? t(
                        "调查中（结果要等扫描结束，经数据面回传）",
                        "Running (the report arrives via the data plane once the scan finishes)",
                      )
                    : t("等 Agent 认领（≤3s）", "Waiting for the agent to pick it up (≤3s)")
                  : t(
                      "还没到（经数据面回传，可能要几十秒；也可能数据面没接这条通道）",
                      "Not here yet (it travels via the data plane; may take tens of seconds, or the data plane may not route it)",
                    )}
            </dd>
          </dl>
        ) : (
          <p className={styles.note}>
            {t("这台主机还没有下发过调查。", "No investigation has been dispatched to this host yet.")}
          </p>
        )}
        {view && !view.reportDir.configured ? (
          <p className={styles.note}>
            {t(
              "网关没有可读的报告目录（[data_plane] work_dir 与 [investigations] report_dir 都没配）：只能看到下发状态，看不到完整报告。",
              "The gateway has no readable report directory ([data_plane] work_dir and [investigations] report_dir are both unset): only the dispatch status is visible, not the full report.",
            )}
          </p>
        ) : null}
      </div>

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>{t("报告", "Reports")}</h2>
        {view && view.retentionDays !== null && view.retentionDays > 0 ? (
          <p className={styles.note}>
            {t(
              "只显示最近 {days} 天的报告（[investigations] report_retention_days）；更早的报告仍在报告目录里，网关不删。",
              "Only reports from the last {days} day(s) are listed ([investigations] report_retention_days); older ones stay in the report directory — the gateway never deletes them.",
              { days: view.retentionDays },
            )}
          </p>
        ) : null}
        {view && view.reportDir.configured && view.reports.length === 0 ? (
          <p className={styles.note}>
            {t("报告目录里还没有这台主机的报告。", "The report directory has no reports for this host yet.")}
          </p>
        ) : null}
        {view && view.reports.length > 0 ? (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t("调查时间", "Observed at")}</th>
                <th>{t("题目", "Topic")}</th>
                <th>{t("调查 ID", "Investigation ID")}</th>
                <th>{t("结论", "Overall")}</th>
                <th>{t("判定", "Verdict")}</th>
                <th>{t("命令", "Command")}</th>
              </tr>
            </thead>
            <tbody>
              {view.reports.map((item) => (
                <tr
                  key={item.commandId}
                  className={
                    selectedCommandId === item.commandId ? styles.rowSelected : undefined
                  }
                >
                  <td title={item.observedAt || undefined}>
                    {formatLocalDateTime(item.observedAt)}
                  </td>
                  <td>{item.topic}</td>
                  {/* 调查 ID 是「数据面那份报告」与「控制面这条命令」的唯一关联键：
                      现场排查时直接拿它 `rg` 报告文件，或贴回这里查。 */}
                  <td className={styles.idCell}>
                    <code title={item.commandId}>{item.commandId}</code>
                    <CopyButton
                      text={item.commandId}
                      label={t("复制", "Copy")}
                      className={styles.copyInline}
                    />
                  </td>
                  <td>
                    <span className={styles[`overall_${item.overall}`] ?? styles.overall_unknown}>
                      {overallLabel(item.overall, item.judged)}
                    </span>
                    <span className={styles.counts}>
                      {item.findingsOk}/{item.findingsWarn}/{item.findingsFail}/
                      {item.findingsUnknown}
                    </span>
                  </td>
                  <td className={styles.verdictCell}>{item.verdict || "—"}</td>
                  <td>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => setSelectedCommandId(item.commandId)}
                    >
                      {t("查看证据表", "Open evidence")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        {selectedCommandId ? (
          <div className={styles.reportPanel}>
            <div className={styles.reportHeader}>
              <h3 className={styles.reportTitle}>
                {t("证据表", "Evidence")} <code>{selectedCommandId}</code>
              </h3>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setSelectedCommandId(null)}
              >
                {t("关闭", "Close")}
              </button>
            </div>
            {report.isLoading ? (
              <p className={styles.note}>{t("读取中…", "Loading…")}</p>
            ) : report.error ? (
              <p className={styles.error}>{loadErrorMessage(report.error)}</p>
            ) : reportBody === null ? (
              <pre className={styles.rawReport}>
                {JSON.stringify(report.data?.report ?? null, null, 2)}
              </pre>
            ) : (
              <>
                <p className={styles.reportVerdict}>{reportBody.verdict}</p>
                {/* 证据型题目：`ok` 不是“安全”，必须在正文里说清。 */}
                {reportBody.judged ? null : (
                  <p className={styles.note}>
                    {t(
                      "本调查只出证据，不做安全判定：上面的结论不表示这台机器是否安全。",
                      "This investigation is evidence-only: the verdict above does not say whether the host is secure.",
                    )}
                  </p>
                )}
                {reportBody.limits.length > 0 ? (
                  <div className={styles.note}>
                    <strong>{t("能力边界", "Limits")}</strong>
                    <ul>
                      {reportBody.limits.map((limit) => (
                        <li key={limit}>{limit}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {reportBody.findings.map((finding, findingIndex) => (
                  <div
                    key={`${finding.id}-${findingIndex}`}
                    className={styles.finding}
                  >
                    <div className={styles.findingHead}>
                      <span
                        className={
                          styles[`finding_${findingStatusClass(finding.status)}`] ??
                          styles.finding_unknown
                        }
                      >
                        {findingStatusLabel(finding.status, reportBody.judged)}
                      </span>
                      <strong>{finding.title}</strong>
                    </div>
                    <FindingDetail finding={finding} />
                    {finding.hint ? (
                      <p className={styles.findingHint}>→ {finding.hint}</p>
                    ) : null}
                    {finding.coverage &&
                    (finding.coverage.denied > 0 ||
                      finding.coverage.skipped > 0) ? (
                      <p className={styles.note}>
                        {t(
                          `覆盖：读到 ${finding.coverage.checked} / 被拒 ${finding.coverage.denied} / 跳过 ${finding.coverage.skipped}`,
                          `Coverage: checked ${finding.coverage.checked} / denied ${finding.coverage.denied} / skipped ${finding.coverage.skipped}`,
                        )}
                      </p>
                    ) : null}
                    {finding.rows.length > 0 ? (
                      <table className={styles.rowsTable}>
                        <thead>
                          <tr>
                            <th>{t("项", "Item")}</th>
                            <th>{t("值", "Value")}</th>
                            <th>{t("备注", "Note")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {finding.rows.map((row, index) => (
                            <tr key={`${finding.id}-${index}`}>
                              <td>{row.label}</td>
                              <td>
                                <EvidenceValue value={row.value} />
                              </td>
                              <td>
                                <EvidenceNote note={row.note} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : null}
                  </div>
                ))}
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
