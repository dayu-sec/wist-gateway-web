import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import {
  isRateLimitedError,
  type KnowledgeLocksReconcileView,
  type ResolvedGitHubRelease,
} from "../api";
import {
  useActivateKnowledgePackage,
  useContentCatalog,
  useKnowledge,
  useKnowledgeLocks,
  useKnowledgePackages,
  useReconcileKnowledgeLocks,
  useRecordKnowledgePackage,
  useResolveCosPath,
  useResolveGitHubRelease,
} from "../hooks";
import { ContentFamilyOverview } from "./ContentFamilyOverview";
import { SubsystemKafkaAccessPage } from "./SubsystemKafkaAccessPage";
import { CopyButton } from "./CopyButton";
import { CompatibilityBadge, CompatibilityDetail } from "./Compatibility";
import { RateLimitNotice } from "./RateLimitNotice";
import { t } from "../i18n";
import { sha256Error } from "../sha256";
import {
  findActiveKnowledgePackage,
  knowledgeActionErrorMessage,
  knowledgeLoadErrorMessage,
  knowledgePackageVersionSummary,
  knowledgeShaLabel,
  knowledgeSignatureLabel,
  knowledgeSourceKind,
  knowledgeSourceText,
  knowledgeVersionLabel,
  knowledgeVersionSummary,
  pickKnowledgeArtifact,
  rollbackTarget,
  staleLocks,
  staleWorkTotal,
} from "./knowledgeContent";
import {
  resolveSourceErrorMessage,
  type ResolveSource,
} from "./agentPackageUi";
import styles from "./SubsystemKnowledgePage.module.css";

function timestampText(value: string | null): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString();
}

/** 两次确认的第二跳要干什么。 */
interface PendingAction {
  kind: "activate" | "rollback";
  packageId: string;
  /** 对话框里点名的对象（人读）。 */
  label: string;
}

/**
 * 「知识库」页（路由 `/knowledge`）：网关装载的**策展内容**（采集目录 / 包 / 模板 + 用途规则 +
 * 发现策略）的管理面 —— 录入、激活、回滚，以及「谁还锁在旧版目录」。
 *
 * 为什么要有这一页：这些内容过去靠改配置文件 + 重启网关，现场连「装的是哪一版」都答不上来；
 * 现在它像 Agent 安装包一样是**可下载的制品**（`wist-knowledge` 的 Release 附件），
 * 网关侧要有一个录入与切换的入口（设计
 * `wist-gateway/docs/design/knowledge-content-management.md` §12）。
 *
 * 三条语义在页面上必须看得见：
 * 1. **录入 ≠ 生效**：录入只落盘登记，激活才切指针；所以历史表里「已录入但没生效」是正常状态。
 * 2. **空载不是错误**：未配置时给「为什么会这样 + 怎么办」，而不是一个只能靠日志猜的哑谜（§8.7）。
 * 3. **换版不追改在跑的工作**（§8.3）：旧版目录上有工作就显示出来 —— 那是合规边界，不能悄悄扩大。
 *
 * 两个动作（激活 / 回滚）都要**两次确认**（同「删除离线 Agent」的既有口径）：它们改变的是
 * 全平台事实推断与派活的输入，点错的代价是「所有 Agent 的内容一起变了」。
 */
export function SubsystemKnowledgePage() {
  const knowledge = useKnowledge();
  const packages = useKnowledgePackages();
  const locks = useKnowledgeLocks();
  const catalog = useContentCatalog();
  const record = useRecordKnowledgePackage();
  const activate = useActivateKnowledgePackage();
  const reconcile = useReconcileKnowledgeLocks();
  const [reconcileResult, setReconcileResult] =
    useState<KnowledgeLocksReconcileView | null>(null);
  const reconcileDryRunning =
    reconcile.isPending && reconcile.variables?.dryRun === true;
  const reconcileApplying =
    reconcile.isPending && reconcile.variables?.dryRun === false;
  const githubResolve = useResolveGitHubRelease();
  const cosResolve = useResolveCosPath();

  // 两个 tab 答的是两个问题：「哪一版内容在生效」与「这一版里有哪些面」。
  // tab 落在 URL 上（`?view=families`）：可直接分享 / 收藏到全景页，刷新也不会跳回去。
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: "packages" | "families" | "record" | "guide" =
    searchParams.get("view") === "families"
      ? "families"
      : searchParams.get("view") === "record"
        ? "record"
        : searchParams.get("view") === "guide"
          ? "guide"
          : "packages";
  function selectTab(next: "packages" | "families" | "record" | "guide") {
    const params = new URLSearchParams(searchParams);
    // 默认视图不写进 URL：`/knowledge` 就是「知识包」，链接保持短。
    if (next === "families") params.set("view", "families");
    else if (next === "record") params.set("view", "record");
    else if (next === "guide") params.set("view", "guide");
    else params.delete("view");
    // 离开采集指南时清掉面/厂商参数，避免下次进入恢复旧面或把无关参数留在 URL 上。
    if (next !== "guide") {
      params.delete("face");
      params.delete("vendor");
    }
    // replace：切 tab 是换视图，不是导航，不该堆历史记录。
    setSearchParams(params, { replace: true });
  }

  const [source, setSource] = useState("");
  const [sha256, setSha256] = useState("");
  const [shaFormError, setShaFormError] = useState<string | null>(null);
  const [activateNow, setActivateNow] = useState(false);
  // 一键填充（GitHub Release / COS 路径）：知识库包是单制品，解析后直接填来源与摘要。
  const [resolveSource, setResolveSource] = useState<ResolveSource>("github");
  const [resolveInput, setResolveInput] = useState("");
  const [resolveNote, setResolveNote] = useState<string | null>(null);
  const resolve = resolveSource === "github" ? githubResolve : cosResolve;
  const [pending, setPending] = useState<PendingAction | null>(null);

  const current = knowledge.data ?? null;
  const history = packages.data ?? [];
  const activePackageId = current?.packageId ?? null;
  const activePkg = findActiveKnowledgePackage(history, activePackageId);
  const rollback = current ? rollbackTarget(current, history) : null;
  // 「已录入但没生效」是可以的，所以历史表要能一眼分出「生效」与「只是存着」。
  // 来源态：`package` 才走「生效包」那套（有 id、可回滚）；`dir` 是出厂初始包（有内容但不走
  // 管理面）；两者都不是才算过渡态。以前只认 `package`，于是初始包被说成「从配置文件装载（过渡态）」。
  const sourceKind = current ? knowledgeSourceKind(current.source) : "none";
  const isPackageMode = sourceKind === "package";

  const canSubmit = source.trim().length > 0 && !record.isPending;

  /**
   * 把一次解析结果填进「来源地址 + 摘要」。知识库包是**单制品**：只取 `.tar.gz` 本体，
   * 不碰 GitHub Release 同挂的 `.sha256` / `.sig` 旁文件。
   */
  function applyResolved(result: ResolvedGitHubRelease) {
    const artifact = pickKnowledgeArtifact(result.assets);
    if (!artifact) {
      setResolveNote(
        t(
          "解析结果里没有 .tar.gz 制品；请直接填写来源地址。",
          "The resolved assets contain no .tar.gz artifact; fill in the source URL manually.",
        ),
      );
      return;
    }
    setSource(artifact.artifactUrl);
    // 摘要跟着这一次的来源走：解析没给就清空，别留着上一份的摘要去校验新包。
    setSha256(artifact.sha256 ?? "");
    setShaFormError(null);
    setResolveNote(
      artifact.sha256
        ? t(
            "已按 {version} 填入来源与摘要。",
            "Filled the source and digest from {version}.",
            { version: result.version },
          )
        : t(
            "已按 {version} 填入来源；这次解析没有摘要（旧资产没有 digest），请在下方手动补。",
            "Filled the source from {version}; this resolve returned no digest (older assets have none), so fill it in below.",
            { version: result.version },
          ),
    );
  }

  function handleResolve() {
    const value = resolveInput.trim();
    if (!value) return;
    resolve.mutate(value, { onSuccess: applyResolved });
  }

  function selectResolveSource(next: ResolveSource) {
    if (next === resolveSource) return;
    setResolveSource(next);
    // 两种来源的输入不可互换（页面地址 vs 桶/前缀），切换就清掉。
    setResolveInput("");
    setResolveNote(null);
    githubResolve.reset();
    cosResolve.reset();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    const digest = sha256.trim();
    // 摘要是**必填**：提交前先拦一道，省一次注定 400 的往返，并当场说清哪里不对。
    const error = sha256Error(digest);
    if (error) {
      setShaFormError(error);
      return;
    }
    setShaFormError(null);
    record.mutate(
      {
        source: source.trim(),
        sha256: digest,
        activate: activateNow,
      },
      {
        onSuccess: () => {
          // 这一次的输入已经用掉了：清空输入，让「录入」复位于一个空表单（同安装包页）。
          // 摘要框本来就只描述**这一次**的期望值，留着必被拿去校验下一份内容而误报。
          setSource("");
          setSha256("");
          setShaFormError(null);
          setActivateNow(false);
          setResolveInput("");
          setResolveNote(null);
        },
      },
    );
  }

  function openConfirm(action: PendingAction) {
    activate.reset();
    setPending(action);
  }

  function closeConfirm() {
    if (activate.isPending) return;
    activate.reset();
    setPending(null);
  }

  function confirmAction() {
    if (!pending) return;
    activate.mutate(
      {
        packageId: pending.packageId,
        command: {
          reason: pending.kind === "rollback" ? "rollback" : "activate",
        },
      },
      {
        onSuccess: () => {
          setPending(null);
          // 换版后旧的对齐报告不再对应当前目录版本，清掉。
          setReconcileResult(null);
        },
      },
    );
  }

  function runReconcile(dryRun: boolean) {
    reconcile.mutate(
      { dryRun, allowExpand: false },
      { onSuccess: (view) => setReconcileResult(view) },
    );
  }

  return (
    <div className={styles.container}>
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>{t("知识库", "Knowledge base")}</h1>
        </header>

        {/* 出厂初始内容 / 空载时，把「下一步该干什么」摆在最上面：
            这两种状态下面包/采集面 tab 都是只读的，不给 CTA 就只能是“看完不知道怎么办”。 */}
        {tab !== "guide" &&
        current &&
        (sourceKind === "initial" || !current.configured) ? (
          <div className={styles.updateGuide} role="status">
            <div className={styles.updateGuideText}>
              <strong>
                {sourceKind === "initial"
                  ? t(
                      "当前用的是出厂初始内容",
                      "Currently on the factory initial content",
                    )
                  : t("知识库当前为空载", "Knowledge base is empty")}
              </strong>
              <span>
                {sourceKind === "initial"
                  ? t(
                      "网关装载的是部署时自带的初始包（[knowledge] source_dir），没有经过管理面登记 —— 它不在「录入历史」里，也没法回滚。要换到新版本：到「录入知识库」标签页录入新包，再到「知识包」标签页激活。",
                      "The gateway loaded the initial package shipped with the deployment ([knowledge] source_dir). It is not registered in the admin plane, so it does not appear in the record history and cannot be rolled back. To move to a newer version, record the package on the Record knowledge tab, then activate it on the Packages tab.",
                    )
                  : (current.hint ??
                    t(
                      "还没有装载任何策展内容：到「录入知识库」标签页录入一个包并激活。",
                      "No curated content is loaded yet: record a package on the Record knowledge tab and activate it.",
                    ))}
              </span>
            </div>
            <button
              type="button"
              className={styles.primaryButton}
              onClick={() => selectTab("record")}
            >
              {t("去录入", "Record now")}
            </button>
          </div>
        ) : null}

        <div
          className={styles.tabs}
          role="tablist"
          aria-label={t("知识库视图", "Knowledge views")}
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "packages"}
            className={`${styles.tab} ${tab === "packages" ? styles.tabActive : ""}`}
            onClick={() => selectTab("packages")}
          >
            {t("知识包", "Packages")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "families"}
            className={`${styles.tab} ${tab === "families" ? styles.tabActive : ""}`}
            onClick={() => selectTab("families")}
          >
            {t("采集面", "Collection families")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "guide"}
            className={`${styles.tab} ${tab === "guide" ? styles.tabActive : ""}`}
            onClick={() => selectTab("guide")}
          >
            {t("采集指南", "Collection guide")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "record"}
            className={`${styles.tab} ${tab === "record" ? styles.tabActive : ""}`}
            onClick={() => selectTab("record")}
          >
            {t("录入知识库", "Record knowledge")}
          </button>
        </div>

        {tab === "families" ? (
          <ContentFamilyOverview
            catalog={catalog.data ?? null}
            loading={catalog.isLoading}
            error={catalog.isError ? catalog.error : null}
          />
        ) : tab === "guide" ? (
          <SubsystemKafkaAccessPage embedded />
        ) : (
          <>
            {tab === "packages" ? (
              <>
                {/* ① 当前生效 */}
                <section
                  className={styles.card}
                  aria-labelledby="knowledge-current"
                >
                  <header className={styles.cardHead}>
                    <h2 id="knowledge-current">
                      {t("当前生效", "Currently active")}
                    </h2>
                  </header>

                  {knowledge.isLoading || knowledge.isError ? (
                    <div className={styles.noticeBlock}>
                      {knowledge.isLoading ? (
                        <div className={styles.notice} role="status">
                          {t(
                            "正在读取当前生效的知识库…",
                            "Loading the active knowledge base…",
                          )}
                        </div>
                      ) : null}
                      {knowledge.isError ? (
                        isRateLimitedError(knowledge.error) ? (
                          <RateLimitNotice error={knowledge.error} />
                        ) : (
                          <div className={styles.noticeDanger} role="alert">
                            {knowledgeLoadErrorMessage(knowledge.error)}
                          </div>
                        )
                      ) : null}
                    </div>
                  ) : null}

                  {current && !current.configured ? (
                    <div className={styles.empty}>
                      <strong>
                        {t(
                          "知识库未配置（空载）",
                          "Knowledge base not configured (empty)",
                        )}
                      </strong>
                      <span>
                        {current.hint ??
                          t(
                            "网关没有装载任何策展内容：不产「系统类型」建议，也没有采集目录可派活，发现策略用 agentd 内建默认值。录入一个包并激活即可。",
                            "The gateway has no curated content loaded: it produces no “system type” suggestion, has no catalog to grant work from, and the discovery policy falls back to agentd built-in defaults. Record a package and activate it to fix this.",
                          )}
                      </span>
                    </div>
                  ) : null}

                  {current && current.configured ? (
                    <div className={styles.currentBody}>
                      <div className={styles.currentLine}>
                        {isPackageMode ? (
                          activePkg ? (
                            <span className={styles.currentLabel}>
                              {knowledgeVersionLabel(activePkg)}
                            </span>
                          ) : (
                            // 生效态与录入历史是两个来源：对齐不上就如实说未识别，别装作有值。
                            <span className={styles.currentUnknown}>
                              {t(
                                "未识别（录入历史里没有这一版）",
                                "Unrecognized (this version is not in the record history)",
                              )}
                            </span>
                          )
                        ) : (
                          <span
                            className={
                              sourceKind === "initial"
                                ? styles.currentLabel
                                : styles.currentUnknown
                            }
                          >
                            {knowledgeSourceText(sourceKind)}
                          </span>
                        )}
                        <span className={styles.currentTime}>
                          {current.active
                            ? `${timestampText(current.active.activatedAt)} · ${current.active.activatedBy}`
                            : "—"}
                        </span>
                      </div>

                      <div className={styles.currentMeta}>
                        <span
                          className={`${styles.metaGroup} ${styles.metaGroupPkg}`}
                        >
                          <span className={styles.metaLabel}>
                            {t("包", "Package")}
                          </span>
                          <span
                            className={styles.metaValue}
                            title={activePackageId ?? ""}
                          >
                            {activePackageId ?? "—"}
                          </span>
                          {activePackageId ? (
                            <CopyButton
                              text={activePackageId}
                              label={t("复制", "Copy")}
                              className={styles.inlineCopyButton}
                            />
                          ) : null}
                        </span>
                        <span
                          className={`${styles.metaGroup} ${styles.metaGroupVersions}`}
                        >
                          <span className={styles.metaLabel}>
                            {t("内容版本", "Content version")}
                          </span>
                          <span className={styles.metaValue}>
                            {knowledgeVersionSummary(current) || "—"}
                          </span>
                        </span>
                        <span
                          className={`${styles.metaGroup} ${styles.metaGroupGeneration}`}
                        >
                          <span className={styles.metaLabel}>
                            {t("世代", "Generation")}
                          </span>
                          <span
                            className={styles.metaSha}
                            title={t(
                              "每次激活 +1；派生结果「算自哪一版」的表级锚",
                              "Increments by 1 on every activation; the table-level anchor for which version a derived result was computed from",
                            )}
                          >
                            {current.generation}
                          </span>
                        </span>
                      </div>

                      {rollback ? (
                        <div className={styles.rollbackRow}>
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            disabled={rollback.blockedReason !== null}
                            title={rollback.blockedReason ?? undefined}
                            onClick={() =>
                              openConfirm({
                                kind: "rollback",
                                packageId: rollback.packageId,
                                label: rollback.pkg
                                  ? knowledgeVersionLabel(rollback.pkg)
                                  : rollback.packageId,
                              })
                            }
                          >
                            {rollback.pkg
                              ? t(
                                  "回滚到上一版（{version}）",
                                  "Roll back to previous version ({version})",
                                  {
                                    version: knowledgeVersionLabel(
                                      rollback.pkg,
                                    ),
                                  },
                                )
                              : t(
                                  "回滚到上一版",
                                  "Roll back to previous version",
                                )}
                          </button>
                          {/* 只在**回滚不可用**时说原因；正常时不再用一句泛泛的说明占位。 */}
                          {rollback.blockedReason ? (
                            <span className={styles.actionHint}>
                              {rollback.blockedReason}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      {current.activations.length > 0 ? (
                        <div className={styles.switchLog}>
                          <span className={styles.metaLabel}>
                            {t("最近切换", "Recent switches")}
                          </span>
                          <ul className={styles.switchLogList}>
                            {current.activations.slice(0, 3).map((entry) => (
                              <li
                                key={`${entry.generation}-${entry.toPackage}`}
                                className={styles.switchLogRow}
                              >
                                <span className={styles.switchLogText}>
                                  {entry.fromPackage
                                    ? `${entry.fromPackage} → ${entry.toPackage}`
                                    : t("（首次）→ {pkg}", "(first) → {pkg}", {
                                        pkg: entry.toPackage,
                                      })}
                                </span>
                                <span className={styles.switchLogMeta}>
                                  {`#${entry.generation} ${entry.reason} · ${timestampText(entry.createdAt)} · ${entry.requestedBy}`}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </section>

                {/* ② 锁在旧版目录的工作（§8.3）：换版不追改在跑的工作，所以要看得见 */}
                {locks.data &&
                (staleWorkTotal(locks.data) > 0 || reconcileResult) ? (
                  <section
                    className={styles.card}
                    aria-labelledby="knowledge-locks"
                  >
                    <header className={styles.cardHead}>
                      <h2 id="knowledge-locks">
                        {t(
                          "锁在旧版目录的工作",
                          "Work locked to an older catalog",
                        )}
                      </h2>
                    </header>
                    <div className={styles.lockBody}>
                      <div className={styles.lockTotal}>
                        {locks.data.activeCatalogVersion !== null
                          ? staleWorkTotal(locks.data) > 0
                            ? t(
                                "共 {n} 件常驻工作锁在旧版目录上（当前生效目录版本：{version}）",
                                "{n} standing work items are locked to an older catalog (active catalog version: {version})",
                                {
                                  n: staleWorkTotal(locks.data),
                                  version: locks.data.activeCatalogVersion,
                                },
                              )
                            : t(
                                "全部工作已是最新（当前目录版本：{version}）",
                                "All work is up to date (active catalog version: {version})",
                                { version: locks.data.activeCatalogVersion },
                              )
                          : t(
                              "共 {n} 件常驻工作锁在旧版目录上",
                              "{n} standing work items are locked to an older catalog",
                              { n: staleWorkTotal(locks.data) },
                            )}
                      </div>
                      <ul className={styles.lockList}>
                        {staleLocks(locks.data).length > 0 ? (
                          staleLocks(locks.data).map((entry) => (
                            <li
                              key={entry.catalogVersion}
                              className={styles.lockRow}
                            >
                              <span className={styles.lockVersion}>
                                {t("目录 {version}", "Catalog {version}", {
                                  version: entry.catalogVersion,
                                })}
                              </span>
                              <span className={styles.lockWorks}>
                                {t("{n} 件", "{n} items", { n: entry.works })}
                              </span>
                            </li>
                          ))
                        ) : (
                          <li className={styles.lockRow}>
                            <span className={styles.lockWorks}>
                              {t(
                                "全部工作都已经在生效目录版本上。",
                                "All work is already on the active catalog version.",
                              )}
                            </span>
                          </li>
                        )}
                      </ul>
                      <div className={styles.lockActions}>
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          onClick={() => runReconcile(true)}
                          disabled={reconcile.isPending}
                        >
                          {reconcileDryRunning
                            ? t("正在对比…", "Comparing…")
                            : t(
                                "更新任务（预演）",
                                "Update tasks (dry run)",
                              )}
                        </button>
                      </div>
                      {reconcileResult ? (
                        <div className={styles.lockResult} role="status">
                          <div className={styles.lockTotal}>
                            {reconcileResult.dryRun
                              ? t(
                                  "预演：共 {total} 件旧目录任务 —— 等价 {same} / 收缩 {narrowed} / 已下线自动退场 {retired} / 需确认 {expanded} / 失败 {failed}",
                                  "Dry run: {total} tasks on older catalogs — same {same} / narrowed {narrowed} / retired {retired} / needs confirmation {expanded} / failed {failed}",
                                  {
                                    total: reconcileResult.total,
                                    same: reconcileResult.same,
                                    narrowed: reconcileResult.narrowed,
                                    retired: reconcileResult.retired,
                                    expanded: reconcileResult.expanded,
                                    failed: reconcileResult.failed,
                                  },
                                )
                              : t(
                                  "已更新：共 {total} 件，已应用 {applied} 件（含已下线退场 {retired}）；仍需确认 {expanded} / 失败 {failed}",
                                  "Updated: {total} tasks, {applied} applied (incl. {retired} retired); {expanded} need confirmation / {failed} failed",
                                  {
                                    total: reconcileResult.total,
                                    applied: reconcileResult.applied,
                                    retired: reconcileResult.retired,
                                    expanded: reconcileResult.expanded,
                                    failed: reconcileResult.failed,
                                  },
                                )}
                          </div>
                          {reconcileResult.dryRun ? (
                            <div className={styles.lockActions}>
                              {reconcileResult.same +
                                reconcileResult.narrowed >
                              0 ? (
                                <button
                                  type="button"
                                  className={styles.primaryButton}
                                  onClick={() => runReconcile(false)}
                                  disabled={reconcile.isPending}
                                >
                                  {reconcileApplying
                                    ? t("正在应用…", "Applying…")
                                    : t(
                                        "执行更新（{n}）",
                                        "Apply updates ({n})",
                                        {
                                          n:
                                            reconcileResult.same +
                                            reconcileResult.narrowed,
                                        },
                                      )}
                                </button>
                              ) : (
                                <span className={styles.lockWorks}>
                                  {t(
                                    "没有可自动更新的任务（等价/收缩为 0）",
                                    "No tasks can be updated automatically (same/narrowed = 0)",
                                  )}
                                </span>
                              )}
                            </div>
                          ) : null}
                          {reconcileResult.items.some(
                            (item) =>
                              item.action === "expanded" ||
                              item.action === "failed" ||
                              item.action === "retired",
                          ) ? (
                            <ul className={styles.lockList}>
                              {reconcileResult.items
                                .filter(
                                  (item) =>
                                    item.action === "expanded" ||
                                    item.action === "failed" ||
                                    item.action === "retired",
                                )
                                .map((item) => (
                                  <li
                                    key={item.workId}
                                    className={styles.lockRow}
                                  >
                                    <span className={styles.lockVersion}>
                                      {`${item.agentId} · ${item.family}`}
                                    </span>
                                    <span className={styles.lockWorks}>
                                      {item.action === "expanded"
                                        ? t(
                                            "范围扩张，需确认（新增 {added} / 移除 {removed} / 变更 {changed}）",
                                            "Scope expansion needs confirmation (added {added} / removed {removed} / changed {changed})",
                                            {
                                              added:
                                                item.addedUnits.join(", ") ||
                                                "—",
                                              removed:
                                                item.removedUnits.join(", ") ||
                                                "—",
                                              changed:
                                                item.changedUnits.join(", ") ||
                                                "—",
                                            },
                                          )
                                        : item.action === "retired"
                                          ? t(
                                              "采集面已下线，旧工作自动退场：{reason}",
                                              "Family retired, stale work retired: {reason}",
                                              { reason: item.reason ?? "—" },
                                            )
                                          : t(
                                              "派生失败：{reason}",
                                              "Derivation failed: {reason}",
                                              { reason: item.reason ?? "—" },
                                            )}
                                    </span>
                                  </li>
                                ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                      {reconcile.isError ? (
                        <div className={styles.errorBanner} role="alert">
                          {knowledgeActionErrorMessage(reconcile.error, "更新任务")}
                        </div>
                      ) : null}
                    </div>
                  </section>
                ) : null}

                {/* ③ 录入历史 */}
                <section
                  className={styles.card}
                  aria-labelledby="knowledge-history"
                >
                  <header className={styles.cardHead}>
                    <h2 id="knowledge-history">
                      {t("录入历史", "Record history")}
                    </h2>
                    <p>
                      {t(
                        "「设为生效」切的是全平台；已经派出去的工作不跟着改（见上一张卡）。",
                        "“Set active” switches the whole platform; already-dispatched work does not follow (see the card above).",
                      )}
                    </p>
                  </header>

                  {packages.isLoading || packages.isError ? (
                    <div className={styles.noticeBlock}>
                      {packages.isLoading ? (
                        <div className={styles.notice} role="status">
                          {t("正在读取录入历史…", "Loading record history…")}
                        </div>
                      ) : null}
                      {packages.isError ? (
                        isRateLimitedError(packages.error) ? (
                          <RateLimitNotice error={packages.error} />
                        ) : (
                          <div className={styles.noticeDanger} role="alert">
                            {knowledgeLoadErrorMessage(packages.error)}
                          </div>
                        )
                      ) : null}
                    </div>
                  ) : null}

                  {!packages.isLoading &&
                  !packages.isError &&
                  history.length === 0 ? (
                    <div className={styles.empty}>
                      <strong>
                        {t("还没有录入过任何包", "No packages recorded yet")}
                      </strong>
                      <span>
                        {t(
                          "到「录入知识库」标签页填一个来源保存一次。包来自 wist-knowledge 的 Release 附件（",
                          "Go to the “Record knowledge” tab, fill in a source and save once. Packages come from wist-knowledge Release assets (",
                        )}
                        <code className={styles.code}>.tar.gz</code>{" "}
                        {t("与其", "and the matching ")}
                        <code className={styles.code}>.sha256</code>
                        {t(
                          "）；离线环境用 stack 的 ",
                          "); in offline environments, deploy them with the stack's ",
                        )}
                        <code className={styles.code}>
                          scripts/import-knowledge.sh
                        </code>{" "}
                        {t("投放后再录。", "and then record them.")}
                      </span>
                      <button
                        type="button"
                        className={styles.activateButton}
                        onClick={() => selectTab("record")}
                      >
                        {t("去录入", "Record a package")}
                      </button>
                    </div>
                  ) : null}

                  {history.length > 0 ? (
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <thead>
                          <tr>
                            <th scope="col">{t("版本", "Version")}</th>
                            <th scope="col">
                              {t("内容版本", "Content version")}
                            </th>
                            <th scope="col">
                              {t("摘要 / 验签", "Digest / signature")}
                            </th>
                            <th scope="col">{t("录入", "Recorded")}</th>
                            <th scope="col">{t("兼容性", "Compatibility")}</th>
                            <th scope="col">{t("状态", "Status")}</th>
                            <th scope="col" className={styles.thAction}>
                              <span className={styles.srOnly}>
                                {t("操作", "Actions")}
                              </span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {history.map((pkg) => {
                            const isActive = pkg.packageId === activePackageId;
                            return (
                              <tr key={pkg.packageId}>
                                <td className={styles.tdVersion}>
                                  <span className={styles.versionLabel}>
                                    {knowledgeVersionLabel(pkg)}
                                  </span>
                                  <span
                                    className={styles.versionMeta}
                                    title={pkg.packageId}
                                  >
                                    {pkg.packageId}
                                  </span>
                                </td>
                                <td className={styles.tdMuted}>
                                  {knowledgePackageVersionSummary(pkg) || "—"}
                                </td>
                                <td className={styles.tdMuted}>
                                  <span
                                    className={styles.shaValue}
                                    title={pkg.packageSha256}
                                  >
                                    {knowledgeShaLabel(pkg.packageSha256)}
                                  </span>
                                  <span
                                    className={styles.signature}
                                    title={pkg.signedBy || undefined}
                                  >
                                    {knowledgeSignatureLabel(pkg)}
                                  </span>
                                </td>
                                <td className={styles.tdMuted}>
                                  <span className={styles.createdBy}>
                                    {pkg.createdBy || "—"}
                                  </span>
                                  <span className={styles.createdAt}>
                                    {timestampText(pkg.createdAt)}
                                  </span>
                                </td>
                                <td>
                                  <CompatibilityBadge
                                    report={pkg.compatibility}
                                  />
                                  <details className={styles.compatDetails}>
                                    <summary className={styles.compatSummary}>
                                      {t("范围与检查", "Ranges & checks")}
                                    </summary>
                                    <CompatibilityDetail
                                      report={pkg.compatibility}
                                    />
                                  </details>
                                </td>
                                <td>
                                  {isActive ? (
                                    <span
                                      className={`${styles.badge} ${styles.badgeActive}`}
                                    >
                                      {t("生效中", "Active")}
                                    </span>
                                  ) : !pkg.available ? (
                                    <span
                                      className={`${styles.badge} ${styles.badgeGone}`}
                                    >
                                      {t("副本缺失", "Copy missing")}
                                    </span>
                                  ) : (
                                    <span
                                      className={`${styles.badge} ${styles.badgeStored}`}
                                    >
                                      {t("已录入", "Recorded")}
                                    </span>
                                  )}
                                </td>
                                <td className={styles.tdAction}>
                                  <button
                                    type="button"
                                    className={styles.activateButton}
                                    disabled={isActive || !pkg.available}
                                    title={
                                      isActive
                                        ? t(
                                            "这一版已经在生效",
                                            "This version is already active",
                                          )
                                        : !pkg.available
                                          ? t(
                                              "副本已不在网关（包目录被手工清过，或备份还原不完整）",
                                              "The copy is no longer on the gateway (the package directory was cleaned up by hand, or a restore was incomplete)",
                                            )
                                          : t(
                                              "切到这一版（两次确认）",
                                              "Switch to this version (double confirmation)",
                                            )
                                    }
                                    onClick={() =>
                                      openConfirm({
                                        kind: "activate",
                                        packageId: pkg.packageId,
                                        label: knowledgeVersionLabel(pkg),
                                      })
                                    }
                                  >
                                    {t("设为生效", "Set active")}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </section>
              </>
            ) : null}

            {/* ④ 录入 */}
            {tab === "record" ? (
              <section
                className={styles.card}
                aria-labelledby="knowledge-record"
              >
                <header className={styles.cardHead}>
                  <h2 id="knowledge-record">
                    {t("录入知识库包", "Record knowledge package")}
                  </h2>
                  <p>
                    {t(
                      "录入只落盘登记；除非勾上「立即激活」，否则不改变现状。",
                      "Recording only writes a registration; unless “Activate immediately” is checked, nothing changes.",
                    )}
                  </p>
                </header>

                <form className={styles.form} onSubmit={handleSubmit}>
                  {/* 一键填充：与安装包录入页同一套入口（GitHub Release / COS 路径），
                解析后直接填「来源地址 + 摘要」——这两项本来就成对。 */}
                  <div
                    className={styles.sourceTabs}
                    role="tablist"
                    aria-label={t("解析来源", "Resolve source")}
                  >
                    {(["github", "cos"] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="tab"
                        aria-selected={resolveSource === value}
                        className={
                          resolveSource === value
                            ? `${styles.sourceTab} ${styles.sourceTabActive}`
                            : styles.sourceTab
                        }
                        onClick={() => selectResolveSource(value)}
                      >
                        {value === "github"
                          ? "GitHub Release"
                          : t("COS 路径", "COS path")}
                      </button>
                    ))}
                  </div>

                  <div className={styles.resolveField}>
                    <label
                      className={styles.resolveLabel}
                      htmlFor="knowledge-source-input"
                    >
                      {resolveSource === "github"
                        ? t(
                            "GitHub Release 地址（可选，一键填充）",
                            "GitHub Release URL (optional, one-click fill)",
                          )
                        : t(
                            "COS 路径（可选，一键填充）",
                            "COS path (optional, one-click fill)",
                          )}
                    </label>
                    <div className={styles.resolveControls}>
                      <input
                        id="knowledge-source-input"
                        className={styles.resolveInput}
                        type="text"
                        value={resolveInput}
                        onChange={(event) => {
                          setResolveInput(event.target.value);
                          if (resolveNote) setResolveNote(null);
                        }}
                        onKeyDown={(event) => {
                          // 回车是「解析」，别提交整个录入表单。
                          if (event.key === "Enter") {
                            event.preventDefault();
                            handleResolve();
                          }
                        }}
                        placeholder={
                          resolveSource === "github"
                            ? "https://github.com/dayu-sec/wist-knowledge/releases/tag/<tag>"
                            : t(
                                "桶/组件/版本，如 github-1347593047/wist-knowledge/v0.1.1",
                                "bucket/component/version, e.g. github-1347593047/wist-knowledge/v0.1.1",
                              )
                        }
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className={styles.resolveButton}
                        onClick={handleResolve}
                        disabled={resolve.isPending || !resolveInput.trim()}
                      >
                        {resolve.isPending
                          ? t("解析中…", "Resolving…")
                          : t("解析并填充", "Resolve and fill")}
                      </button>
                    </div>
                    <small className={styles.resolveHint}>
                      {resolveSource === "github"
                        ? t(
                            "填 release 页面地址后点「解析并填充」：网关拉该 release 的制品，取其中的 .tar.gz 地址与摘要填到下面。",
                            "Enter the release page URL and click Resolve and fill: the gateway fetches the release's assets and fills in the .tar.gz URL and its digest below.",
                          )
                        : t(
                            "填 COS 路径后点「解析并填充」：网关按命名约定找到该前缀下的 .tar.gz，并读回对象元数据里的 sha256；未指定 region 时会逐个探测，可能要十几秒。",
                            "Enter a COS path and click Resolve and fill: the gateway finds the .tar.gz under that prefix and reads its sha256 from object metadata; without a region it probes them in order, which can take a while.",
                          )}
                    </small>
                  </div>
                  {resolve.error ? (
                    <div className={styles.errorBanner} role="alert">
                      {t("解析失败：{detail}", "Resolve failed: {detail}", {
                        detail: resolveSourceErrorMessage(
                          resolve.error,
                          resolveSource,
                        ),
                      })}
                    </div>
                  ) : null}
                  {resolveNote ? (
                    <p className={styles.resolveNote}>{resolveNote}</p>
                  ) : null}

                  {/* 来源与摘要并排：它们是一对（摘要只校验这个来源），别再上下拉开一屏。 */}
                  <div className={styles.recordFields}>
                    <label className={styles.field}>
                      <span>{t("来源地址", "Source URL")}</span>
                      <input
                        type="text"
                        value={source}
                        onChange={(event) => {
                          setSource(event.target.value);
                          // 手动改了来源，上一次解析的说明就不再描述这次要录的东西了。
                          if (resolveNote) setResolveNote(null);
                        }}
                        placeholder={
                          resolveSource === "github"
                            ? "https://github.com/dayu-sec/wist-knowledge/releases/download/v0.1.1/wist-knowledge-0.1.1.tar.gz"
                            : t(
                                "https://<桶>.cos.<region>.myqcloud.com/wist-knowledge/v0.1.1/wist-knowledge-0.1.1.tar.gz",
                                "https://<bucket>.cos.<region>.myqcloud.com/wist-knowledge/v0.1.1/wist-knowledge-0.1.1.tar.gz",
                              )
                        }
                        autoComplete="off"
                        title={source || undefined}
                        required
                      />
                      <small>
                        {t(
                          "https:// 链接，或「网关容器内」的绝对路径（宿主路径在网关容器里看不见；离线投放见 stack 的 import-knowledge.sh）。不支持明文 http。",
                          "An https:// link, or an absolute path inside the gateway container (host paths are invisible in the container; for offline deployment see the stack's import-knowledge.sh). Plain http is not supported.",
                        )}
                      </small>
                    </label>
                    <label className={styles.field}>
                      <span>
                        {t(
                          "期望摘要 sha256（必填）",
                          "Expected digest sha256 (required)",
                        )}
                      </span>
                      <input
                        type="text"
                        value={sha256}
                        onChange={(event) => {
                          setSha256(event.target.value);
                          if (shaFormError) setShaFormError(null);
                          if (resolveNote) setResolveNote(null);
                        }}
                        placeholder={t(
                          "64 位十六进制，可带 sha256: 前缀",
                          "64 hex characters, optionally prefixed with sha256:",
                        )}
                        autoComplete="off"
                        spellCheck={false}
                        title={sha256 || undefined}
                        required
                        aria-invalid={shaFormError ? true : undefined}
                      />
                      <small>
                        {t(
                          "必填：填发布侧 *.sha256 里那串（算的是来源 tarball 的字节）；网关先校验，不符即拒绝。",
                          "Required: paste the value from the published *.sha256 (it covers the source tarball bytes); the gateway verifies it first and rejects a mismatch.",
                        )}
                      </small>
                    </label>
                  </div>
                  <label className={styles.checkboxField}>
                    <input
                      type="checkbox"
                      checked={activateNow}
                      onChange={(event) => setActivateNow(event.target.checked)}
                    />
                    <span>
                      {t("立即激活", "Activate immediately")}
                      <small>
                        {t(
                          "录入成功后马上切到这一版；不勾则先登记，之后在历史里点「设为生效」。",
                          "Switch to this version as soon as recording succeeds; if unchecked, it is only registered and you can click “Set active” in the history later.",
                        )}
                      </small>
                    </span>
                  </label>

                  {shaFormError ? (
                    <div className={styles.errorBanner} role="alert">
                      {shaFormError}
                    </div>
                  ) : null}
                  {record.isError ? (
                    <div className={styles.errorBanner} role="alert">
                      {knowledgeActionErrorMessage(record.error, "录入")}
                    </div>
                  ) : null}
                  {record.isSuccess ? (
                    <div className={styles.formNotice} role="status">
                      {record.data.active
                        ? t(
                            "已录入 {version}（{id}），并已切换为生效版本。",
                            "Recorded {version} ({id}) and switched to it as the active version.",
                            {
                              version: knowledgeVersionLabel(record.data),
                              id: record.data.packageId,
                            },
                          )
                        : t(
                            "已录入 {version}（{id}），尚未生效。",
                            "Recorded {version} ({id}); not active yet.",
                            {
                              version: knowledgeVersionLabel(record.data),
                              id: record.data.packageId,
                            },
                          )}
                    </div>
                  ) : null}

                  <div className={styles.formActions}>
                    <button
                      type="submit"
                      className={styles.primaryButton}
                      disabled={!canSubmit}
                    >
                      {record.isPending
                        ? t("正在录入…", "Recording…")
                        : t("录入", "Record")}
                    </button>
                    <span className={styles.actionHint}>
                      {t(
                        "网关会先取包、跑完整校验链（摘要 → manifest → 装载器 → 签名），任一不过整次录入都不生效。",
                        "The gateway fetches the package first and runs the full verification chain (digest → manifest → loader → signature); if any step fails the whole recording has no effect.",
                      )}
                    </span>
                  </div>
                </form>
              </section>
            ) : null}
          </>
        )}
      </main>

      {pending ? (
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={closeConfirm}
        >
          <div
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="knowledge-confirm-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="knowledge-confirm-title" className={styles.dialogTitle}>
              {pending.kind === "rollback"
                ? t("确认回滚到上一版？", "Roll back to the previous version?")
                : t("确认切换生效版本？", "Switch the active version?")}
            </h2>
            <p className={styles.dialogBody}>
              {t(
                "将把全平台生效的知识库切到 ",
                "This switches the platform-wide active knowledge base to ",
              )}
              <code className={styles.code}>{pending.label}</code>
              {pending.kind === "rollback"
                ? t("（上一版）", " (previous version)")
                : ""}
              {t("。", ". ")}
              <strong className={styles.dialogNote}>
                {t(
                  "已经派出去的工作不跟着改",
                  "Already-dispatched work does not follow",
                )}
              </strong>
              {t(
                "；新的事实入库与用途推断按新一版内容走。切换前网关会重新装载并校验，校验不过则完全不动现状。",
                "; new fact ingestion and purpose inference use the new version's content. The gateway reloads and verifies before switching; if verification fails, nothing changes.",
              )}
            </p>
            {activate.isError ? (
              <div className={styles.errorBanner} role="alert">
                {knowledgeActionErrorMessage(activate.error, "切换")}
              </div>
            ) : null}
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={closeConfirm}
                disabled={activate.isPending}
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={confirmAction}
                disabled={activate.isPending}
              >
                {activate.isPending
                  ? t("正在切换…", "Switching…")
                  : t("确认切换", "Confirm switch")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
