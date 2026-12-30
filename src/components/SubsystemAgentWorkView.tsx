import { AgentFlowInterfaceField } from "./AgentFlowInterfaceField";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type {
  AgentLocalStandingWorkView,
  AgentLocalTaskView,
  AgentLocalWorkView,
  AgentWorkView,
  ContentCatalogView,
  GrantOrigin,
  MachineClass,
  StandingWork,
  StandingWorkStatus,
} from "../types";
import type { GrantableFamily } from "./agentWorkStatus";
import type { GrantStandingWorkCommand } from "../api/admin";
import {
  STANDING_STATUS_LABEL,
  STANDING_STATUS_TONE,
  collectionDetailText,
  collectionAbsentPaths,
  collectionIsBroken,
  collectionLabelOf,
  collectionToneOf,
  blockedFamilies,
  collectedLogFiles,
  observedFlowPlanes,
  ACK_STATE_BADGE_LABEL,
  ACK_STATE_LABEL,
  ACK_STATE_TONE,
  effectiveMachineClassForHost,
  driftingCountAt,
  standingAckState,
  duplicatedCollectedPaths,
  grantableFamilies,
  metricIntervalSeconds,
  platformForMachineClass,
  sourceText,
  specCounts,
  ungrantedFamilies,
  unsupportedSourceCount,
  unsupportedSourceReason,
} from "./agentWorkStatus";
import {
  collectionFamilyName,
  collectionFamilySummary,
  indexCollectionFamilies,
  type CollectionFamilyTextIndex,
} from "./collectionFamilyText";
import { t, dateLocale } from "../i18n";
import { familyScope } from "./collectionFamilyGroups";
import styles from "./SubsystemAgentWorkView.module.css";

export interface WorkActionCommand {
  kind: "pause" | "resume" | "revoke";
  workId: string;
  reasonCode?: string;
}

/** 读出当前卡片网格实际有几列：同行的卡片分组要用它，不能写死 2 列。 */
function useGridColumnCount(ref: RefObject<HTMLElement | null>): number {
  const [columns, setColumns] = useState(1);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => {
      const template = getComputedStyle(element).gridTemplateColumns;
      const count = template.split(" ").filter(Boolean).length;
      setColumns(count > 0 ? count : 1);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return columns;
}

interface SubsystemAgentWorkViewProps {
  agentWorkView: AgentWorkView;
  /** 采集内容目录；`null` = 未加载/未装载（表单会说明并禁用）。 */
  catalog: ContentCatalogView | null;
  /** 内容目录是「网关没配 `[content]`」（503），不是加载失败。 */
  catalogUnavailable: boolean;
  /** 这台机器**生效的机器类别**（平台基线）；`null` = 还没事实 = 不知道平台。 */
  machineClass: MachineClass | null;
  /**
   * 已观测到的平台（`factSummary.os`）；`null` = 还没上报过事实。
   *
   * 它与 `machineClass` **不是**同一件事：升级前上过事实的存量机器，网关会把它
   * 归成平台基线类别（哪怕分类行暂时还没落库）。拿 `machineClass` 当“有没有事实”用，
   * 会出现「agentd 在报、页面却说没上报」的假结论（现场已撞）。
   */
  platform: string | null;
  /** 有操作在提交（按钮禁用，避免重复点击）。 */
  pending: boolean;
  /** 「全部授权」正在逐面提交（与 `pending` 分开：它只用来换按钮文案）。 */
  grantAllPending: boolean;
  actionError: string | null;
  actionNotice: string | null;
  onAction: (command: WorkActionCommand) => void;
  onGrantStanding: (command: GrantStandingWorkCommand) => void;
  /** 一次授权多份还没授权的常驻工作（面名列表）。 */
  onGrantAll: (families: string[]) => void;
}

function formatTimestamp(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString(dateLocale(), { hour12: false });
}

function grantOriginLabel(origin: GrantOrigin): string {
  switch (origin) {
    case "template":
      return t("模板", "Template");
    case "key_service":
      return t("关键服务", "Key service");
    case "auto_baseline":
      return t("自动基线", "Auto baseline");
    default:
      return t("人工", "Manual");
  }
}

function toneClass(tone: string): string {
  switch (tone) {
    case "ok":
      return styles.toneOk;
    case "warn":
      return styles.toneWarn;
    case "crit":
      return styles.toneCrit;
    default:
      return styles.toneUnknown;
  }
}

/**
 * Agent 工作视图（模型 `WorkGrant` + 授权/撤回/暂停/恢复的入口）。
 *
 * 常驻工作那一节就是**一个采集面一格卡**，三种面在里面各就各位：
 *   · 已授权（生效中 / 已暂停）—— 卡上是「期望」与「本机实际」的对照；
 *   · 可派未授权 —— 卡上就一个「授权这份工作」，不用另开一节、再在下拉里把面挑一遍；
 *   · 不能派 —— 卡里放不下（它不是一件事），收在节末的理由里。
 *
 * 每张已授权的卡说两件事：上半是网关的**期望**（授权里写了什么、谁改的、漂移到哪一步），
 * 下半是 agentd 自报的**本机实际**（它手上是哪一版、实际从什么时候起效、真在采哪些文件）。
 * 两者对不上才是要查的事 —— 所以自报不单独占一节：同一批采集面列两遍，读者就得自己
 * 逐行对差，那正是这个视图该替他做的事。自报里「网关这边根本没有」的部分
 * （本机残留的工作、手工加的输入）无处可并，单独列一节。
 */
export function SubsystemAgentWorkView({
  agentWorkView,
  catalog,
  catalogUnavailable,
  machineClass,
  platform,
  pending,
  grantAllPending,
  actionError,
  actionNotice,
  onAction,
  onGrantStanding,
  onGrantAll,
}: SubsystemAgentWorkViewProps) {
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [originFilter, setOriginFilter] = useState<GrantOrigin | "all">("all");
  const cardListRef = useRef<HTMLUListElement>(null);
  const columns = useGridColumnCount(cardListRef);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(new Set());
  const expandRow = useCallback((row: number) => {
    setExpandedRows((current) =>
      current.has(row) ? current : new Set(current).add(row),
    );
  }, []);
  const toggleRow = useCallback((row: number) => {
    setExpandedRows((current) => {
      const next = new Set(current);
      if (next.has(row)) next.delete(row);
      else next.add(row);
      return next;
    });
  }, []);
  // 面名与说明来自知识库（网关随内容目录返回），不是前端硬编码：新增面不用发前端。
  // 旧网关不返回词表时这里是空索引，卡片回落成面 ID。
  const familyText = useMemo(
    () => indexCollectionFamilies(catalog?.families),
    [catalog],
  );
  // 带时间的漂移计数：「等待首次确认」（刚授权 90 秒内）不算漂移，免得刚授权就报「漂移 N」。
  // 页面每 5 秒轮询重渲染一次，所以宽限期一到，徽标/计数会自己转过来。
  // 这一页只放**系统面**：服务面（DatabaseMetrics / DatabaseService /
  // MessageQueueMetrics）按服务实例授权，随服务走，见「关键服务 → 服务采集」。
  const systemStanding = agentWorkView.standing.filter(
    (work) => familyScope(work.family, catalog) === "system",
  );
  const visibleStanding =
    originFilter === "all"
      ? systemStanding
      : systemStanding.filter((work) => work.grantOrigin === originFilter);
  const drift = driftingCountAt(systemStanding, Date.now());
  // 类别缺失就用**平台基线**兜底：网关侧本来就这么算（`template_for` 回退到平台基线模板），
  // 页面不兜底就会“网关能派、页面说没面”。口径只有一份：`effectiveMachineClassForHost`。
  const effectiveClass = effectiveMachineClassForHost(machineClass, platform);
  const grantable =
    catalog && effectiveClass ? grantableFamilies(catalog, effectiveClass) : [];
  // 能派但还没授权的面：它们也占一格卡（授权按钮就在卡上），不再另开一节挑面。
  const ungranted = ungrantedFamilies(grantable, agentWorkView.standing);
  const systemUngranted = ungranted.filter(
    (entry) => familyScope(entry.family, catalog) === "system",
  );
  const blocked = (
    catalog && effectiveClass ? blockedFamilies(catalog, effectiveClass) : []
  ).filter((entry) => familyScope(entry.family, catalog) === "system");
  // 自报存在且解析成功时才有「本机实际」可言：`null` 是没上报（旧 agentd），
  // `error` 是有上报但读不了 —— 两种都不该把卡片标成「本机没在做」。
  const local =
    agentWorkView.local && !agentWorkView.local.error
      ? agentWorkView.local
      : null;
  const lag = local ? agentWorkView.sequence - local.gatewaySequence : 0;
  // 本机报了、网关这边没有的工作：撤回刚发生而 Agent 还没跟到下一版快照，或本机残留。
  const orphanStanding = local
    ? local.standing.filter(
        (work) =>
          !agentWorkView.standing.some((entry) => entry.workId === work.workId),
      )
    : [];
  const manualInputs = local ? local.localInputs : [];
  const sharedPaths = duplicatedCollectedPaths(agentWorkView.standing);
  // 采集异常（failed / degraded）：与「漂移」（确认回执）分开 —— 那是没拉到授权，
  // 这是拉到了但真没采成（文件不存在 / 导出器没装 / 指标目标全挂）。
  const collectionProblems = systemStanding.filter((work) => {
    const collection = local?.standing.find((entry) => entry.workId === work.workId)
      ?.collection;
    return collection ? collectionIsBroken(collection) : false;
  }).length;

  return (
    <div className={styles.view}>
      <section
        className={styles.summary}
        aria-label={t("工作摘要", "Work summary")}
      >
        <div
          className={`${styles.summaryItem} ${lag > 0 ? styles.summaryWarn : ""}`}
        >
          <span className={styles.summaryLabel}>
            {t("授权序号", "Grant sequence")}
          </span>
          <span className={styles.summaryValue}>{agentWorkView.sequence}</span>
        </div>
        <div className={styles.summaryItem}>
          <span className={styles.summaryLabel}>{t("生效中", "Active")}</span>
          <span className={styles.summaryValue}>
            {systemStanding.length}
          </span>
        </div>
        <div
          className={`${styles.summaryItem} ${drift > 0 ? styles.summaryAlert : ""}`}
        >
          <span className={styles.summaryLabel}>{t("漂移", "Drift")}</span>
          <span className={styles.summaryValue}>{drift}</span>
        </div>
        <div
          className={`${styles.summaryItem} ${
            collectionProblems > 0 ? styles.summaryAlert : ""
          }`}
        >
          <span className={styles.summaryLabel}>
            {t("采集异常", "Collection issues")}
          </span>
          <span className={styles.summaryValue}>{collectionProblems}</span>
        </div>
      </section>

      {actionError ? (
        <div className={styles.errorBanner} role="alert">
          {actionError}
        </div>
      ) : null}
      {actionNotice ? (
        <div className={styles.noticeBanner} role="status">
          {actionNotice}
        </div>
      ) : null}

      <section
        className={styles.section}
        aria-labelledby="agent-work-standing-title"
      >
        <header className={styles.sectionHeader}>
          <h2 className={styles.sectionTitle} id="agent-work-standing-title">
            {t("常驻工作", "Standing work")}
          </h2>
          <label className={styles.originFilter}>
            <span>{t("授权来源", "Grant origin")}</span>
            <select
              value={originFilter}
              onChange={(event) =>
                setOriginFilter(event.target.value as GrantOrigin | "all")
              }
            >
              <option value="all">{t("全部", "All")}</option>
              <option value="admin">{t("人工", "Manual")}</option>
              <option value="template">{t("模板", "Template")}</option>
              <option value="key_service">{t("关键服务", "Key service")}</option>
              <option value="auto_baseline">{t("自动基线", "Auto baseline")}</option>
            </select>
          </label>
          {/* 多于一格待授权卡时才给「全部授权」：一格时卡上那个按钮就是全部。 */}
          {systemUngranted.length > 1 ? (
            <button
              type="button"
              className={`${styles.grantButton} ${styles.grantAllButton}`}
              disabled={pending}
              onClick={() => onGrantAll(systemUngranted.map((entry) => entry.family))}
              title={t("逐面授权：{families}", "Grant per family: {families}", {
                families: systemUngranted.map((entry) => entry.family).join(" / "),
              })}
            >
              {grantAllPending
                ? t("授权中…", "Granting…")
                : t("全部授权（{n}）", "Grant all ({n})", {
                    n: systemUngranted.length,
                  })}
            </button>
          ) : null}
        </header>

        {visibleStanding.length === 0 &&
        (originFilter !== "all" || systemUngranted.length === 0) ? (
          <p className={styles.emptyNotice}>
            {originFilter !== "all" ? (
              t(
                "当前授权来源筛选下没有常驻工作。",
                "No standing work matches the selected grant origin.",
              )
            ) : (
              <>
                {t("这台机器当前", "This machine currently has ")}
                <strong>{t("没有", "no")}</strong>
                {t(
                  "生效中的常驻工作，也没有可派的采集面。",
                  " standing work in effect and no grantable collection families.",
                )}
              </>
            )}
          </p>
        ) : (
          <ul className={styles.cardList} ref={cardListRef}>
            {visibleStanding.map((work, index) => {
              const row = Math.floor(index / columns);
              return (
                <StandingWorkCard
                  key={work.workId}
                  agentId={agentWorkView.agentId}
                  work={work}
                  local={local}
                  sharedPaths={sharedPaths}
                  familyText={familyText}
                  pending={pending}
                  onAction={onAction}
                  revokeTarget={revokeTarget}
                  revokeReason={revokeReason}
                  setRevokeTarget={setRevokeTarget}
                  setRevokeReason={setRevokeReason}
                  row={row}
                  expanded={expandedRows.has(row)}
                  onToggle={() => toggleRow(row)}
                  onRequestExpand={expandRow}
                />
              );
            })}
            {originFilter === "all" &&
              systemUngranted.map((entry, index) => {
                const row = Math.floor(
                  (visibleStanding.length + index) / columns,
                );
              return (
                  <GrantCandidateCard
                    key={entry.family}
                    entry={entry}
                    familyText={familyText}
                    pending={pending}
                    onSubmit={onGrantStanding}
                    expanded={expandedRows.has(row)}
                    onToggle={() => toggleRow(row)}
                  />
                );
              })}
          </ul>
        )}

        {/* 派活的前置与摆不到卡上的面：卡里放不下的部分，在这里说清。 */}
        {!effectiveClass ? (
          <p className={styles.blockedNotice}>
            {t(
              "网关还没拿到这台机器的平台事实（Agent 还没上报，或平台不受支持），因此不知道该派哪些采集面。等它上报后再来。",
              "The gateway does not know this host's platform yet (no fact report, or an unsupported platform), so it cannot tell which collection families apply. Come back after it reports.",
            )}
          </p>
        ) : catalogUnavailable ? (
          <p className={styles.blockedNotice}>
            {t(
              "采集内容目录未装载（网关未配置",
              "The content catalog is not loaded (the gateway has no ",
            )}
            <span className={styles.mono}>[content]</span>
            {t(
              " 三件套）：无法展开工作参数，也就无法派活。配好内容目录并重启网关后再来。",
              " triple configured): work parameters cannot be expanded, so work cannot be granted. Configure the content catalog, restart the gateway, then come back.",
            )}
          </p>
        ) : !catalog ? null : (
          <>
            {grantable.length === 0 ? (
              <p className={styles.blockedNotice}>
                <strong>{effectiveClass}</strong>
                {t("（{platform}）当前", " ({platform}) currently has ", {
                  platform: (() => {
                    const key = platformForMachineClass(effectiveClass);
                    return key === "windows" ? "Windows" : key === "macos" ? "macOS" : key === "linux" ? "Linux" : key;
                  })(),
                })}
                <strong>
                  {t("没有任何可采的采集面", "no grantable collection family")}
                </strong>
                {t(
                  "：所有面都还没有采集就绪的单元（没有 ",
                  ": every family still has no collection-ready unit (no ",
                )}
                <span className={styles.mono}>status = active</span>
                {t("），因此无可授权。", "), so nothing can be granted.")}
              </p>
            ) : null}
            {blocked.length > 0 ? (
              <details className={styles.blockedDetails}>
                <summary className={styles.muted}>
                  {t(
                    "另有 {n} 个面还不能派（采集未就绪 / 平台不适用）",
                    "{n} more families cannot be granted yet (collection not ready / platform not applicable)",
                    { n: blocked.length },
                  )}
                </summary>
                <ul className={styles.blockedList}>
                  {blocked.map((entry) => (
                    <li key={entry.family}>
                      <span className={styles.mono}>{entry.family}</span> ——{" "}
                      {entry.reason}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </section>

      {orphanStanding.length > 0 || manualInputs.length > 0 ? (
        <LocalOnlySection
          orphanStanding={orphanStanding}
          manualInputs={manualInputs}
        />
      ) : null}
    </div>
  );
}

/**
 * agentd 自报的元信息：一行说清这份自报有多新、覆盖到哪。
 *
 * 自报的**内容**都并进了各工作卡（每张卡的「本机实际」），这里只留那些「没有归属」
 * 的事实：它什么时候报的、指标多久上送一次。不摆成独立一节 —— 独立一节就得把
 * 五个采集面再列一遍，与下面的卡片逐行重复。
 *
 * 三种状态分开呈现，因为处置不同：
 *   · `null`：旧版 agentd 不上报 ——「没数据」，卡片上的「本机实际」整行都不显示；
 *   · `error`：报了但读不了（多半是网关与 agentd 版本不一致）——「有数据但读不了」，要修版本。
 */
export function LocalReportStrip({
  local,
  variant = "work",
}: {
  local: AgentLocalWorkView | null;
  variant?: "work" | "link";
}) {
  if (!local) {
    return (
      <p className={styles.localStripEmpty}>
        {variant === "link"
          ? t(
              "这台 Agent 还没上报本机视图（旧版本 agentd 不上报此字段）。",
              "This agent has not reported its local view yet (older agentd versions do not report this field).",
            )
          : t(
              "这台 Agent 还没上报本机视图（旧版本 agentd 不上报此字段）—— 下面每张工作卡的「本机实际」都看不到。",
              "This agent has not reported its local view yet (older agentd versions do not report this field) — the “Local actual” line on every work card below is unavailable.",
            )}
      </p>
    );
  }

  if (local.error) {
    return (
      <p className={styles.localStripError} role="alert">
        {t(
          "本机工作上报无法解析（可能是网关与 agentd 版本不一致）：{detail}",
          "The local work report cannot be parsed (possibly a gateway/agentd version mismatch): {detail}",
          { detail: local.error },
        )}
      </p>
    );
  }

  return (
    <div
      className={styles.localStrip}
      aria-label={t("agentd 自报", "agentd self-report")}
    >
      <span className={styles.localStripLabel}>
        {t("agentd 自报", "agentd self-report")}
      </span>
      <span className={styles.localStripItem}>
        {t("上报于", "Reported at")}{" "}
        <span className={styles.localStripValue}>
          {formatTimestamp(local.recordedAt)}
        </span>
      </span>
      <span className={styles.localStripItem}>
        {t("指标上送周期", "Metrics push interval")}{" "}
        <span className={styles.localStripValue}>
          {local.metricsIntervalSeconds === null
            ? "—"
            : `${local.metricsIntervalSeconds}s`}
        </span>
      </span>
    </div>
  );
}

/**
 * 「本机多出来的」：agentd 报的、而网关这边没有对应授权的东西。
 *
 * 这一类**无处可并**，所以要单独列：上面每张卡都是「网关期望一份、本机对着它回话」，
 * 而这两样东西在网关侧根本没有对象 —— 网关撤不回它们，也不该假装它们不存在。
 *
 * 两类成因不同，文案要分开说，否则运维会去网关找一个不存在的开关：
 *   · 本机手上还有的工作：多半是刚撤回、Agent 还没跟到下一版快照；也可能是本机残留；
 *   · 本机手工加的输入：本机配置里的运维逃生舱，网关从来不知道它。
 */
function LocalOnlySection({
  orphanStanding,
  manualInputs,
}: {
  orphanStanding: AgentLocalStandingWorkView[];
  manualInputs: AgentLocalTaskView[];
}) {
  return (
    <section
      className={styles.section}
      aria-labelledby="agent-work-localonly-title"
    >
      <header className={styles.sectionHeader}>
        <h2 className={styles.sectionTitle} id="agent-work-localonly-title">
          {t("本机多出来的", "Extra on this machine")}
        </h2>
        <span className={styles.sectionHint}>
          {t(
            "本机在做、网关这边没有对应授权的东西：网关撤不回，也不在上面那些卡片里",
            "Things this machine is doing that have no matching grant on the gateway: the gateway cannot revoke them, and they are not in the cards above",
          )}
        </span>
      </header>

      {orphanStanding.length > 0 ? (
        <div className={styles.localGroup}>
          <span className={styles.localGroupTitle}>
            {t(
              "本机手上还有的工作（{n}）",
              "Work the agent still holds ({n})",
              {
                n: orphanStanding.length,
              },
            )}
          </span>
          <ul className={styles.localList}>
            {orphanStanding.map((work) => (
              <li key={work.workId} className={styles.localItem}>
                <span className={styles.mono}>{work.family}</span>
                <span
                  className={`${styles.badge} ${toneClass(
                    STANDING_STATUS_TONE[work.status as StandingWorkStatus] ??
                      "unknown",
                  )}`}
                >
                  {STANDING_STATUS_LABEL[work.status as StandingWorkStatus] ??
                    work.status}
                </span>
                <span className={styles.localItemMeta}>
                  v{work.planVersion} ·{" "}
                  {t("{n} 个采集任务", "{n} collection tasks", {
                    n: work.tasks.length,
                  })}{" "}
                  ·{" "}
                  {t("生效自 {at}", "effective from {at}", {
                    at: formatTimestamp(work.effectiveFrom),
                  })}
                </span>
              </li>
            ))}
          </ul>
          <p className={styles.localNote}>
            {t(
              "网关这边已经没有这些工作的授权了 —— 多半是刚撤回、本机还没拉到下一版快照；若它一直不退，就是本机残留，只能在本机处理。",
              "The gateway no longer has grants for this work — usually a recent revocation that the machine has not pulled the next snapshot for yet; if it never goes away it is a local leftover and can only be handled on the machine itself.",
            )}
          </p>
        </div>
      ) : null}

      {manualInputs.length > 0 ? (
        <div className={styles.localGroup}>
          <span className={styles.localGroupTitle}>
            {t(
              "本机手工加的输入（{n}）",
              "Manually added inputs on this machine ({n})",
              {
                n: manualInputs.length,
              },
            )}
          </span>
          <ul className={styles.localFileList}>
            {manualInputs.map((input) => (
              <li key={input.path} className={styles.localFileRow}>
                <span className={styles.mono}>{input.path}</span>
                <span className={`${styles.badge} ${styles.toneWarn}`}>
                  {t("本机手工加的", "Manually added locally")}
                </span>
              </li>
            ))}
          </ul>
          <p className={styles.localNote}>
            {t(
              "它们来自本机配置（",
              "They come from the local configuration (",
            )}
            <span className={styles.mono}>[telemetry.logs] file_inputs</span>
            {t(
              "，运维逃生舱），不来自任何采集面：网关不知道、也不会撤回，该不该留只在本机判。",
              ", the operations escape hatch), not from any collection family: the gateway neither knows about them nor revokes them, so whether to keep them is a local decision.",
            )}
          </p>
        </div>
      ) : null}
    </section>
  );
}

interface StandingWorkCardProps {
  /** 这台 Agent 的 id（「指定网卡」是**按主机**的配置）。 */
  agentId: string;
  work: StandingWork;
  /** agentd 自报（解析成功才是非 null）；`null` = 这份自报看不到，卡片不出现「本机实际」行。 */
  local: AgentLocalWorkView | null;
  /** 被两份以上工作声明的路径 → 声明它的采集面（重复采集要标出来）。 */
  sharedPaths: Map<string, string[]>;
  /** 面名与说明（来自知识库；缺项回落成面 ID）。 */
  familyText: CollectionFamilyTextIndex;
  pending: boolean;
  onAction: (command: WorkActionCommand) => void;
  revokeTarget: string | null;
  revokeReason: string;
  setRevokeTarget: (workId: string | null) => void;
  setRevokeReason: (reason: string) => void;
  /** 卡片所在的视觉行：同一行共用展开状态。 */
  row: number;
  expanded: boolean;
  onToggle: () => void;
  onRequestExpand: (row: number) => void;
}

function StandingWorkCard({
  agentId,
  work,
  local,
  sharedPaths,
  familyText,
  pending,
  onAction,
  revokeTarget,
  revokeReason,
  setRevokeTarget,
  setRevokeReason,
  row,
  expanded,
  onToggle,
  onRequestExpand,
}: StandingWorkCardProps) {
  const ackState = standingAckState(work, Date.now());
  const counts = specCounts(work.spec);
  const interval = metricIntervalSeconds(work.spec);
  // 「今天真会去 tail 的文件」：与 agentd `state/work.json` 的 tasks 同口径。
  const files = collectedLogFiles(work.spec);
  // 常驻观测面（`HostFlow` / `InterfaceFlow`）：它们**没有文件**，不能用「在采几个文件」量。
  const flows = observedFlowPlanes(work.spec);
  // 「今天采不到」的来源条数：授权里可能有 agentd 还不承接的 kind（通配 / 导出器 / 谓词），
  // 页面要把它标出来，否则看起来和真采上的一样。
  const unsupported = unsupportedSourceCount(work.spec);
  // 本机对这份工作的自报：`null` = 网关这边有、agent 没报（它还没拉到这一版授权）。
  const localWork = local
    ? (local.standing.find((entry) => entry.workId === work.workId) ?? null)
    : null;
  // 本机自报的**采集结果**：与工作状态 / 确认版本分开，回答「到底采成没采成」。
  const collection = localWork?.collection ?? null;
  const collectionBroken = collection ? collectionIsBroken(collection) : false;
  // agentd 报「本机没有这个路径」的来源：**不适用**，不是故障（口径见 `collectionAbsentPaths`）。
  const absentPaths = collection ? collectionAbsentPaths(collection) : [];
  // 真正会去 tail 的文件：期望清单里扣掉“本机根本没有”的那几条。
  const collectedFiles = files.filter((path) => !absentPaths.includes(path));
  // 本机自报「实际在采」的文件：与上面的 `files`（期望折算）配对，两者不同就要说清差在哪。
  const localFiles = localWork
    ? localWork.tasks.map((task) => task.path)
    : null;
  const filesMismatch =
    localFiles !== null &&
    (localFiles.some((path) => !files.includes(path)) ||
      files.some((path) => !localFiles.includes(path)));
  // 同一路径还有别的工作在采 = agentd 会把它 tail 两遍，藏在两张卡里谁也看不见。
  const sharedFiles = files.filter((path) => {
    const owners = sharedPaths.get(path);
    return owners ? owners.some((family) => family !== work.family) : false;
  });
  // 本机手上还不是当前版本：比「漂移」更靠前一步 —— 漂移说的是确认回执，这是它手里那一份。
  const staleLocalVersion = localWork
    ? localWork.planVersion < work.planVersion
    : false;
  const localAckBehind = localWork
    ? localWork.acknowledgedVersion !== localWork.planVersion
    : false;
  // 展开状态提到父级按「视觉行」共享：点一张卡，同一行的卡一起展开。
  // 默认收起；只有点开或进入撤回流程时才展开（不因问题自动展开）。
  useEffect(() => {
    if (revokeTarget === work.workId) onRequestExpand(row);
  }, [revokeTarget, work.workId, row, onRequestExpand]);
  const detailsId = `standing-${work.workId}-details`;
  const familySummary = collectionFamilySummary(work.family, familyText);
  return (
    <li
      className={styles.card}
      // 审计信息（目录版本 / 谁改的 / 本机生效自 / 采集任务数）不常看，收进 tooltip，
      // 不占正文行 —— 正文只留「现在该知道的」。
      title={[
        t(
          "目录 v{v}（换版不追改）",
          "Catalog v{v} (not retrofitted on version change)",
          {
            v: work.catalogVersion,
          },
        ),
        t("{by} 改于 {at}", "changed by {by} at {at}", {
          by: work.updatedBy,
          at: formatTimestamp(work.updatedAt),
        }),
        localWork
          ? t(
              "本机生效自 {at}，{n} 个采集任务",
              "effective locally from {at}, {n} collection tasks",
              {
                at: formatTimestamp(localWork.effectiveFrom),
                n: localWork.tasks.length,
              },
            )
          : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      <button
        type="button"
        className={`${styles.cardHeader} ${styles.cardToggle}`}
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={onToggle}
      >
        <span className={styles.workName}>
          {collectionFamilyName(work.family, familyText)}
        </span>
        <span className={styles.workNameCode}>{work.family}</span>
        <span className={styles.cardBadges}>
          <span
            className={`${styles.badge} ${toneClass(STANDING_STATUS_TONE[work.status])}`}
          >
            {STANDING_STATUS_LABEL[work.status]}
          </span>
          <span
            className={styles.badge}
            title={t("授权来源", "Grant origin")}
          >
            {grantOriginLabel(work.grantOrigin)}
          </span>
          <span
            className={`${styles.badge} ${toneClass(ACK_STATE_TONE[ackState])}`}
            title={ACK_STATE_LABEL[ackState]}
          >
            {ACK_STATE_BADGE_LABEL[ackState]}
          </span>
          {collection ? (
            <span
              className={`${styles.badge} ${toneClass(
                collectionToneOf(collection),
              )}`}
              title={collectionDetailText(collection) || undefined}
            >
              {collectionLabelOf(collection)}
            </span>
          ) : null}
        </span>
        <span className={styles.cardChevron} aria-hidden="true">
          {expanded ? "▾" : "▸"}
        </span>
      </button>

      {expanded ? (
        <div className={styles.cardDetails} id={detailsId}>
          {familySummary ? (
            <p className={styles.workSummary}>{familySummary}</p>
          ) : null}

          {collection ? (
            <div className={styles.localRow}>
              <span className={styles.localRowLabel}>
                {t("采集结果", "Collection")}
              </span>
              <span
                className={`${styles.badge} ${toneClass(
                  collectionToneOf(collection),
                )}`}
              >
                {collectionLabelOf(collection)}
              </span>
              <span className={styles.mono}>
                {formatTimestamp(collection.observedAt)}
              </span>
              {collectionDetailText(collection) ? (
                <span
                  className={collectionBroken ? styles.critText : styles.muted}
                >
                  {collectionDetailText(collection)}
                </span>
              ) : null}
            </div>
          ) : null}

          {/* 全流量面：目录只声明“在平台指定的网卡上采”，名字按这台主机指定。 */}
          {work.family === "NetworkFlow" ? (
            <AgentFlowInterfaceField agentId={agentId} />
          ) : null}

          {work.spec.error ? (
            <span className={styles.critText}>
              {t(
                "参数无法解析：{detail}",
                "Parameters cannot be parsed: {detail}",
                {
                  detail: work.spec.error,
                },
              )}
            </span>
          ) : (
            <div className={styles.workMeta}>
              <span className={styles.workMetaMain}>
                <span className={styles.mono}>v{work.planVersion}</span>
                {/* 已确认且版本一致时，「确认」这件事没什么可说 —— 对不上的时候才值得占一行。 */}
                {ackState === "in-sync" ? null : (
                  <span className={styles.mono}>
                    {work.ack
                      ? t("已确认 v{v}", "Acknowledged v{v}", {
                          v: work.ack.planVersion,
                        })
                      : ackState === "awaiting-ack"
                        ? t(
                            "等 Agent 首次快照",
                            "Awaiting the Agent's first snapshot",
                          )
                        : t("尚未确认", "Not acknowledged yet")}
                  </span>
                )}
                <span className={styles.mono}>
                  {t(
                    "{units} 单元 · {sources} 来源",
                    "{units} units · {sources} sources",
                    {
                      units: counts.units,
                      sources: counts.sources,
                    },
                  )}
                  {unsupported > 0
                    ? t(" · {n} 未接", " · {n} not supported", {
                        n: unsupported,
                      })
                    : ""}
                  {interval === null
                    ? ""
                    : t(" · 指标 {seconds}s", " · metrics {seconds}s", {
                        seconds: interval,
                      })}
                </span>
              </span>
            </div>
          )}

          {/* 徽标只放短文案；解释在展开详情里给全（没有 hover 的触屏也能读到）。 */}
          {ackState !== "in-sync" ? (
            <p className={styles.workSummary}>{ACK_STATE_LABEL[ackState]}</p>
          ) : null}

          {work.selectionBasis ? (
            <div className={styles.localRow}>
              <span className={styles.localRowLabel}>
                {t("选中依据", "Selection basis")}
              </span>
              <span className={styles.mono}>{work.selectionBasis.mode}</span>
              {work.selectionBasis.templateId ? (
                <span className={styles.mono}>
                  {work.selectionBasis.templateId}
                  {work.selectionBasis.templateVersion !== null
                    ? `@${work.selectionBasis.templateVersion}`
                    : ""}
                </span>
              ) : null}
              <span className={styles.muted}>
                {t(
                  "选中 {n} 单元",
                  "{n} selected units",
                  { n: work.selectionBasis.selectedUnits.length },
                )}
                {work.selectionBasis.selectedUnitOrigins.length > 0
                  ? t(
                      " · 单元来源 {list}",
                      " · unit origins {list}",
                      {
                        list: work.selectionBasis.selectedUnitOrigins
                          .map((item) => `${item.unitId}=${item.origin}`)
                          .join(", "),
                      },
                    )
                  : ""}
                {work.selectionBasis.excludedUnits.length > 0
                  ? t(
                      " · 排除 {list}",
                      " · excluded {list}",
                      {
                        list: work.selectionBasis.excludedUnits
                          .map((item) => `${item.unitId}=${item.reasonCode}`)
                          .join(", "),
                      },
                    )
                  : ""}
                {work.selectionBasis.selectedTargets.length > 0
                  ? t(
                      " · 选中容器 {list}",
                      " · selected containers {list}",
                      {
                        list: work.selectionBasis.selectedTargets.join(", "),
                      },
                    )
                  : ""}
                {work.selectionBasis.excludedTargets.length > 0
                  ? t(
                      " · 排除容器 {list}",
                      " · excluded containers {list}",
                      {
                        list: work.selectionBasis.excludedTargets
                          .map((item) => `${item.target}=${item.reasonCode}`)
                          .join(", "),
                      },
                    )
                  : ""}
              </span>
            </div>
          ) : null}

          {/* 「本机实际」只在**对不上**时才出现：一致就是没话说，不必占一行。 */}
          {local && localWork === null ? (
            <div className={styles.localRow}>
              <span className={styles.localRowLabel}>
                {t("本机实际", "Local actual")}
              </span>
              <span className={`${styles.badge} ${styles.toneWarn}`}>
                {t(
                  "本机未报这份工作",
                  "The machine has not reported this work",
                )}
              </span>
              <span className={styles.muted}>
                {t(
                  "它还没拉到这一版授权（每 30 秒拉一次快照）",
                  "It has not pulled this version of the grant yet (it pulls a snapshot every 30 seconds)",
                )}
              </span>
            </div>
          ) : null}

          {local &&
          localWork !== null &&
          (localWork.status !== work.status ||
            staleLocalVersion ||
            localAckBehind) ? (
            <div className={styles.localRow}>
              <span className={styles.localRowLabel}>
                {t("本机实际", "Local actual")}
              </span>
              <span className={styles.mono}>
                {STANDING_STATUS_LABEL[
                  localWork.status as StandingWorkStatus
                ] ?? localWork.status}
              </span>
              {localWork.status !== work.status ? (
                <span className={`${styles.badge} ${styles.toneWarn}`}>
                  {t("网关期望「{status}」", "Gateway expects “{status}”", {
                    status: STANDING_STATUS_LABEL[work.status],
                  })}
                </span>
              ) : null}
              {staleLocalVersion ? (
                <span className={`${styles.badge} ${styles.toneWarn}`}>
                  {t("手上还是 v{v}", "Still holds v{v}", {
                    v: localWork.planVersion,
                  })}
                </span>
              ) : null}
              {localAckBehind ? (
                <span className={`${styles.badge} ${styles.toneWarn}`}>
                  {t("只确认到 v{v}", "Acknowledged only up to v{v}", {
                    v: localWork.acknowledgedVersion,
                  })}
                </span>
              ) : null}
            </div>
          ) : null}

          {!work.spec.error && flows.length > 0 ? (
            // 流面是「一直在看」，不是「今天采 N 个文件」——单独一行，别拿文件数去量它。
            <div className={styles.collectedInline}>
              <span className={styles.collectedLabel}>
                {work.status === "paused"
                  ? t("恢复后观测", "Will observe after resume")
                  : t("常驻观测", "Continuous observation")}
              </span>
              <span className={styles.mono}>{flows.join(" · ")}</span>
            </div>
          ) : null}

          {!work.spec.error && (files.length > 0 || flows.length === 0) ? (
            <div
              className={`${styles.collectedInline} ${
                filesMismatch ? styles.collectedAlert : ""
              }`}
            >
              <span className={styles.collectedLabel}>
                {work.status === "paused"
                  ? t("恢复后将采（{n}）", "Will collect after resume ({n})", {
                      n: collectedFiles.length,
                    })
                  : t("在采（{n}）", "Collecting ({n})", {
                      n: collectedFiles.length,
                    })}
              </span>
              {localFiles !== null && filesMismatch ? (
                // 对不上就把两份清单各写各的：只报两个数字、清单却取自期望，
                // 读者会把「本机 1」看成在采期望那一个，正好把差异读反。
                <>
                  <span className={styles.mono}>
                    {t("期望 {n}（{list}）", "Expected {n} ({list})", {
                      n: files.length,
                      list: files.join(" · ") || "—",
                    })}
                  </span>
                  <span className={styles.mono}>
                    {t("本机 {n}（{list}）", "Local {n} ({list})", {
                      n: localFiles.length,
                      list: localFiles.join(" · ") || "—",
                    })}
                  </span>
                </>
              ) : collectedFiles.length === 0 ? (
                <span className={styles.muted}>
                  {t(
                    "—（这份授权里没有今天能采的日志文件）",
                    "— (this grant has no log files collectable today)",
                  )}
                </span>
              ) : (
                // 一致时不重复「期望 1 / 本机 1」：一致就是没话说，只列文件。
                <span className={styles.mono}>{collectedFiles.join(" · ")}</span>
              )}
              {absentPaths.length > 0 ? (
                // 本机不适用：不算采集失败，也不占「在采」的数。单独一行说清楚哪几条。
                <span className={styles.muted}>
                  {t(
                    "本机无此路径（不适用）：{paths}",
                    "Not present on this host (not applicable): {paths}",
                    { paths: absentPaths.join(" · ") },
                  )}
                </span>
              ) : null}
              {sharedFiles.length > 0 ? (
                <span className={`${styles.badge} ${styles.toneWarn}`}>
                  {t(
                    "{files} 另有一份工作在采",
                    "{files} is also collected by another work item",
                    {
                      files: sharedFiles.join(" · "),
                    },
                  )}
                </span>
              ) : null}
            </div>
          ) : null}

          {work.spec.error ? (
            <pre className={styles.specRaw}>{work.spec.raw}</pre>
          ) : (
            <ul className={styles.unitList}>
              {work.spec.units.map((unit) => (
                <li key={unit.unitId} className={styles.unitItem}>
                  <span className={styles.unitHead}>
                    <span className={styles.unitId}>{unit.unitId}</span>
                    <span className={styles.unitMeta}>
                      {unit.capability}
                      {unit.ruleRef ? ` · ${unit.ruleRef}` : ""}
                      {unit.requiresPrivilege &&
                      unit.requiresPrivilege !== "none"
                        ? t(" · 需 {privilege}", " · requires {privilege}", {
                            privilege: unit.requiresPrivilege,
                          })
                        : ""}
                    </span>
                  </span>
                  {unit.sources.length === 0 ? (
                    <span className={styles.unitMeta}>
                      {t("无来源声明", "No source declared")}
                    </span>
                  ) : (
                    <ul className={styles.sourceList}>
                      {unit.sources.map((source, index) => {
                        const reason = unsupportedSourceReason(
                          source.kind,
                          source.target,
                        );
                        return (
                          <li
                            key={`${index}-${source.kind}-${source.target}`}
                            className={styles.sourceRow}
                          >
                            <span className={styles.mono}>
                              {sourceText(source)}
                            </span>
                            <span
                              className={`${styles.badge} ${
                                reason === null
                                  ? styles.toneOk
                                  : styles.toneWarn
                              }`}
                              // 完整解释放 hover：「未接」的含义一句话就能记住，不必每张卡重复一长句。
                              title={
                                reason === null
                                  ? t(
                                      "本地采集器今天能 tail 这个来源",
                                      "The local collector can tail this source today",
                                    )
                                  : t(
                                      "{reason}：agentd 今天还采不到，已在授权里如实列出",
                                      "{reason}: agentd cannot collect this yet; it is listed as-is in the grant",
                                      { reason },
                                    )
                              }
                            >
                              {reason === null
                                ? t("可采", "Collectable")
                                : t("未接", "Not supported")}
                            </span>
                            {reason === null ? null : (
                              <span className={styles.muted}>{reason}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className={styles.cardActions}>
            {work.status === "active" ? (
              <button
                type="button"
                className={styles.actionButton}
                disabled={pending}
                onClick={() => onAction({ kind: "pause", workId: work.workId })}
              >
                {t("暂停", "Pause")}
              </button>
            ) : null}
            {work.status === "paused" ? (
              <button
                type="button"
                className={styles.actionButton}
                disabled={pending}
                onClick={() =>
                  onAction({ kind: "resume", workId: work.workId })
                }
              >
                {t("恢复（沿用同一版本）", "Resume (same version)")}
              </button>
            ) : null}
            {/* 撤回不走告警色：它是生命周期里的普通一步（要改这份采什么就撤回后重新授权），
                不是故障，也不是不可逆的删数据 —— 红色留给漂移/失败这类真要看的东西。 */}
            {work.status !== "revoked" ? (
              <button
                type="button"
                className={styles.actionButton}
                disabled={pending}
                onClick={() =>
                  setRevokeTarget(
                    revokeTarget === work.workId ? null : work.workId,
                  )
                }
              >
                {t("撤回授权", "Revoke grant")}
              </button>
            ) : null}
          </div>

          {revokeTarget === work.workId ? (
            <div className={styles.revokeRow}>
              <label className={styles.fieldLabel}>
                {t("撤回原因（留痕）", "Revocation reason (audit trail)")}
                <input
                  className={styles.input}
                  value={revokeReason}
                  placeholder={t(
                    "例如：不再需要这类采集",
                    "For example: this kind of collection is no longer needed",
                  )}
                  onChange={(event) => setRevokeReason(event.target.value)}
                />
              </label>
              <button
                type="button"
                className={styles.actionButton}
                disabled={pending}
                onClick={() => {
                  onAction({
                    kind: "revoke",
                    workId: work.workId,
                    reasonCode: revokeReason.trim(),
                  });
                  setRevokeTarget(null);
                  setRevokeReason("");
                }}
              >
                {t("确认撤回", "Confirm revocation")}
              </button>
              <span className={styles.muted}>
                {t(
                  "撤回后 Agent 不再收到这份工作；要改这份采什么，就撤回后重新授权 —— 同一份工作（id 不变）、版本 +1，并按最新事实重新派生",
                  "After revocation the agent no longer receives this work; to change what it collects, revoke and grant again — the same work (same id), version +1, re-derived from the latest facts",
                )}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

interface GrantCandidateCardProps {
  entry: GrantableFamily;
  /** 面名与说明（来自知识库；缺项回落成面 ID）。 */
  familyText: CollectionFamilyTextIndex;
  pending: boolean;
  onSubmit: (command: GrantStandingWorkCommand) => void;
  expanded: boolean;
  onToggle: () => void;
}

/**
 * 一个**还没授权**的采集面，就摆成一格卡 —— 授权按钮在卡上，与旁边的已授权卡同一片网格。
 *
 * 「哪些面在采」与「哪些面还能派」于是是同一屏里的一件事：不需要另开一节、再在下拉里
 * 把这台机器的面挑一遍（同一批面列两遍，读者还得自己对着看）。面名就是卡头，所以
 * 也没有「选错面」这一步。
 *
 * 卡上**不**给「手写采集单元」的口子：派什么都由网关按这台机器的事实从采集目录展开
 * （`derive_spec` —— 逐单元求目录里的 `match`），手写就是绕过它，而且这个页面上
 * 根本看不到该面的目录单元 id。要让某台机器多采/少采一个单元，改的是目录，不是这张卡。
 */
function GrantCandidateCard({
  entry,
  familyText,
  pending,
  onSubmit,
  expanded,
  onToggle,
}: GrantCandidateCardProps) {
  const familySummary = collectionFamilySummary(entry.family, familyText);
  const detailsId = `grant-${entry.family}-details`;
  return (
    <li className={styles.card}>
      <button
        type="button"
        className={`${styles.cardHeader} ${styles.cardToggle}`}
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={onToggle}
      >
        <span className={styles.workName}>
          {collectionFamilyName(entry.family, familyText)}
        </span>
        <span className={styles.workNameCode}>{entry.family}</span>
        <span className={styles.cardBadges}>
          <span className={`${styles.badge} ${styles.toneUnknown}`}>
            {t("未授权", "Not granted")}
          </span>
          {entry.hostConfigured ? (
            <span className={`${styles.badge} ${styles.toneOk}`}>
              {t("按主机配置", "Per host")}
            </span>
          ) : entry.parseReady ? null : (
            <span className={styles.muted}>
              {t("原文未归类", "Raw text not classified")}
            </span>
          )}
        </span>
        <span className={styles.cardChevron} aria-hidden="true">
          {expanded ? "▾" : "▸"}
        </span>
      </button>

      {expanded ? (
        <div className={styles.cardDetails} id={detailsId}>
          {familySummary ? (
            <p className={styles.workSummary}>{familySummary}</p>
          ) : null}

          <div className={styles.workMeta}>
            <span className={styles.workMetaMain}>
              {entry.hostConfigured ? (
                <span className={styles.muted}>
                  {entry.family === "ApplicationMetrics"
                    ? t(
                        "指标来源在「指标采集」页配置；未配置时网关会拒绝授权。",
                        "Metric sources are configured on the “Metric collection” page; the gateway refuses the grant when none is configured.",
                      )
                    : t(
                        "采集目录与可选后缀在「日志采集」页配置；未配置时网关会拒绝授权。",
                        "Directories and optional suffixes are configured on the “Log collection” page; the gateway refuses the grant when none is configured.",
                      )}
                </span>
              ) : (
                <>
                  <span className={styles.mono}>
                    {t(
                      "{active}/{total} 单元可采",
                      "{active}/{total} units collectable",
                      {
                        active: entry.activeUnits,
                        total: entry.totalUnits,
                      },
                    )}
                  </span>
                  <span className={styles.muted}>
                    {t(
                      "—— 授权后由网关按这台机器的事实展开",
                      "— expanded by the gateway from this machine's facts after granting",
                    )}
                  </span>
                </>
              )}
            </span>
          </div>

          <div className={styles.cardActions}>
            <button
              type="button"
              className={styles.grantButton}
              disabled={pending}
              onClick={() => onSubmit({ family: entry.family })}
            >
              {pending
                ? t("提交中…", "Submitting…")
                : t("授权这份工作", "Grant this work")}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
