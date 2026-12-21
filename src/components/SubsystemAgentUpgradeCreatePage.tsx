import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { isRateLimitedError } from "../api";
import { jsonUpgradeSpec } from "../api/admin";
import {
  useCreateRolloutPlan,
  useInstallPackages,
  useRegisteredAgents,
} from "../hooks";
import {
  availablePhaseCounts,
  phaseScaleLabel,
  planPhases,
} from "@dayu-sec/wist-web-core/release";
import {
  canSubmitUpgrade,
  findVersionOption,
  isEmptyPackageHistory,
  recentVersionOptions,
  versionOptionLabel,
} from "./agentUpgradePackages";
import {
  resolveHostVersionFilter,
  selectUpgradeTargets,
} from "./agentUpgradeTargets";
import { platformLabel } from "./agentPackagePlatforms";
import { UNKNOWN_VERSION } from "../lib/agentVersions";
import { RateLimitNotice } from "./RateLimitNotice";
import {
  createErrorMessage,
  loadErrorMessage,
  UPGRADE_ACTION,
} from "./agentUpgradeMessages";
import { t } from "../i18n";
import styles from "./SubsystemAgentUpgradePage.module.css";

/** 把 Date 写成 `<input type="datetime-local">` 要的本地时间串。 */
function toLocalInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 默认截止：现在 + 24 小时。 */
function defaultDeadline(): string {
  return toLocalInputValue(new Date(Date.now() + 24 * 60 * 60 * 1000));
}

/** 主机版本桶的展示文字：未知版本不裸露内部哨兵值。 */
function hostVersionLabel(key: string): string {
  return key === UNKNOWN_VERSION ? t("未知", "Unknown") : key;
}

/** 表单里的 `datetime-local` 值折成紧凑读法（`9/26 22:30`），用于提交前摘要。 */
function formatDeadlineHint(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${at.getMonth() + 1}/${at.getDate()} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/**
 * 新建升级计划页（模型 `Control.Rollout` 的 `CreateRolloutPlan`）。
 *
 * 独立页面：列表页右上角「新建计划」进入这里，创建成功后跳到新计划的详情页。
 * 灰度阶段先让运维按**主机当前版本**收敛目标集合（默认全部在线主机），再选**阶段数**
 * （2/3/4/5）；每个阶段的 agent_id 由 `planPhases` 按固定阶梯**自动分配**，不用手填。
 * 升级只选**一个版本** —— 每个 Agent 对应平台的制品由网关在派活时按目标 agent 的平台自动挑好。
 */
export function SubsystemAgentUpgradeCreatePage() {
  const agents = useRegisteredAgents();
  const packages = useInstallPackages();
  const create = useCreateRolloutPlan();
  const navigate = useNavigate();

  // ── 表单状态 ────────────────────────────────────────────────────────────
  const [selectedVersion, setSelectedVersion] = useState("");
  // 空串 = 全部在线主机；否则按主机**当前运行版本**收敛目标集合。
  const [selectedHostVersion, setSelectedHostVersion] = useState("");
  const [allowDowngrade, setAllowDowngrade] = useState(false);
  const [deadline, setDeadline] = useState(defaultDeadline);
  const [timeoutSeconds, setTimeoutSeconds] = useState("600");
  const [batchSize, setBatchSize] = useState("0");
  const [phaseCount, setPhaseCount] = useState(3);
  const [formError, setFormError] = useState<string | null>(null);

  // 升级目标：先排离线，再按当前版本收敛（默认全部在线主机）。
  const allTargets = useMemo(
    () => selectUpgradeTargets(agents.data ?? []),
    [agents.data],
  );
  const versionBuckets = allTargets.versionBuckets;
  // 机队刷新后选中版本可能消失（该版本主机都升上去了 / 离线了）—— 自动回落到「全部」。
  const activeHostVersion = resolveHostVersionFilter(
    versionBuckets,
    selectedHostVersion,
  );
  useEffect(() => {
    if (activeHostVersion !== selectedHostVersion) {
      setSelectedHostVersion(activeHostVersion);
    }
  }, [activeHostVersion, selectedHostVersion]);
  const { agentIds, offlineCount } = useMemo(
    () =>
      activeHostVersion
        ? selectUpgradeTargets(agents.data ?? [], activeHostVersion)
        : allTargets,
    [agents.data, activeHostVersion, allTargets],
  );

  const installPackages = packages.data ?? [];
  // 目标版本只摆最近录入的 3 个（历史已按 created_at 倒序），用 tab 选择块呈现。
  const versionOptions = useMemo(
    () => recentVersionOptions(packages.data ?? []),
    [packages.data],
  );
  const selectedVersionOption = findVersionOption(versionOptions, selectedVersion);

  // 版本列表到货后默认选中最新的一份；选中项消失（重新录入 / 刷新）时也回退到最新。
  useEffect(() => {
    if (versionOptions.length === 0) return;
    if (!versionOptions.some((option) => option.version === selectedVersion)) {
      setSelectedVersion(versionOptions[0].version);
    }
  }, [versionOptions, selectedVersion]);

  // 阶段数按机队台数收窄：每段至少 1 台，小机队就不再多轮。
  const phaseCounts = useMemo(
    () => availablePhaseCounts(agentIds.length),
    [agentIds.length],
  );
  const effectivePhaseCount = phaseCounts.includes(phaseCount)
    ? phaseCount
    : (phaseCounts[phaseCounts.length - 1] ?? phaseCount);

  // 阶段分配（纯派生，跟着机队与阶段数走）。
  const phasePlan = useMemo(
    () => planPhases(agentIds, effectivePhaseCount),
    [agentIds, effectivePhaseCount],
  );

  /**
   * 把表单折算成创建命令。校验放在提交前，是为了在**本地**说清「哪一段不成立」，
   * 而不是让网关回一个只说第一条错的 400。
   */
  function buildCommand(): {
    spec: string;
    targetIds: string[];
    phaseCount: number;
    deadlineAt: string;
    timeout: number;
    batch: number;
  } | null {
    if (!selectedVersionOption) {
      setFormError(t("请先选择一个目标版本。", "Pick a target version first."));
      return null;
    }
    const at = new Date(deadline);
    if (Number.isNaN(at.getTime())) {
      setFormError(t("截止时间不是合法的时间。", "The deadline is not a valid time."));
      return null;
    }
    const timeout = Number(timeoutSeconds);
    if (!Number.isInteger(timeout) || timeout <= 0) {
      setFormError(
        t(
          "单个 Agent 的升级超时必须是正整数秒。",
          "The per-agent upgrade timeout must be a positive whole number of seconds.",
        ),
      );
      return null;
    }
    const batch = Number(batchSize);
    if (!Number.isInteger(batch) || batch < 0) {
      setFormError(
        t(
          "阶段内并发必须是非负整数（0 = 不节流）。",
          "Concurrency per phase must be a non-negative whole number (0 = unthrottled).",
        ),
      );
      return null;
    }
    if (phasePlan.error) {
      setFormError(phasePlan.error);
      return null;
    }
    setFormError(null);
    return {
      // 只写 target_version：制品由**网关**在派活时按每个目标 agent 的平台解析（不手选制品）。
      // 不写 target_version 以外的包字段 —— 那才是「按版本」这一路径的判据。
      spec: jsonUpgradeSpec({
        targetVersion: selectedVersionOption.version,
        allowDowngrade,
      }),
      // 阶段交给服务端切（只给目标 + 段数）；上面的 `phasePlan` 只用于预览。
      targetIds: agentIds,
      phaseCount: effectivePhaseCount,
      deadlineAt: at.toISOString(),
      timeout,
      batch,
    };
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const built = buildCommand();
    if (!built) return;
    create.mutate(
      {
        action: UPGRADE_ACTION,
        spec: built.spec,
        targetIds: built.targetIds,
        phaseCount: built.phaseCount,
        deadlineAt: built.deadlineAt,
        timeoutSeconds: built.timeout,
        batchSize: built.batch,
      },
      {
        onSuccess: (plan) =>
          navigate(`/upgrade/${encodeURIComponent(plan.planId)}`),
      },
    );
  }

  return (
    <div className={styles.container}>
      <header className={styles.pageHeader}>
        <Link className={styles.back} to="/upgrade">
          <span aria-hidden="true">←</span>{" "}
          {t("返回升级计划", "Back to upgrade plans")}
        </Link>
        <div className={styles.titleRow}>
          <h1 className={styles.pageTitle}>
            {t("新建升级计划", "New upgrade plan")}
          </h1>
        </div>
      </header>

      <section
        className={styles.panel}
        aria-label={t("新建升级计划", "New upgrade plan")}
      >
        <form className={styles.form} onSubmit={handleSubmit}>
          <section className={styles.formSection}>
            {packages.isError ? (
              isRateLimitedError(packages.error) ? (
                <RateLimitNotice error={packages.error} />
              ) : (
                <div className={styles.errorBanner} role="alert">
                  {loadErrorMessage(packages.error)}
                </div>
              )
            ) : null}

            {isEmptyPackageHistory({
              isLoading: packages.isLoading,
              isError: packages.isError,
              count: installPackages.length,
            }) ? (
              <div className={styles.packageEmpty}>
                <strong>
                  {t("还没有录入过安装包", "No install packages recorded yet")}
                </strong>
                <span>
                  {t("去", "Go to the")}{" "}
                  <Link to="/install-package">{t("制品管理", "Artifact management")}</Link>{" "}
                  {t(
                    "页填「安装包来源」（本地路径或 https 均可），网关会把它存进自己的包目录，之后这里就能选。",
                    "page and fill in the package source (a local path or https both work); the gateway stores it in its own package catalog, and it becomes selectable here.",
                  )}
                </span>
              </div>
            ) : null}

            {packages.isLoading || versionOptions.length > 0 ? (
              <div className={styles.formBlock}>
                <div className={styles.blockHead}>
                  <span className={styles.blockTitle}>
                    {t("目标版本", "Target version")}
                  </span>
                  {installPackages.length > 0 ? (
                    <label className={styles.toggle}>
                      <input
                        type="checkbox"
                        checked={allowDowngrade}
                        onChange={(event) =>
                          setAllowDowngrade(event.target.checked)
                        }
                      />
                      <span>{t("允许降级", "Allow downgrade")}</span>
                    </label>
                  ) : null}
                </div>

                {packages.isLoading ? (
                  <span className={styles.packageDetailLabel}>
                    {t("正在读取可用版本…", "Loading available versions…")}
                  </span>
                ) : (
                  <>
                    <div
                      className={`${styles.countTabs} ${styles.versionTabs}`}
                      role="group"
                      aria-label={t("目标版本", "Target version")}
                    >
                      {versionOptions.map((option) => (
                        <button
                          key={option.version}
                          type="button"
                          className={
                            selectedVersion === option.version
                              ? `${styles.countTab} ${styles.countTabActive}`
                              : styles.countTab
                          }
                          aria-pressed={selectedVersion === option.version}
                          title={versionOptionLabel(option)}
                          onClick={() => setSelectedVersion(option.version)}
                        >
                          {option.version}
                        </button>
                      ))}
                    </div>

                    {selectedVersionOption ? (
                      <div className={styles.platformRow}>
                        <span className={styles.platformLabel}>
                          {t("已覆盖平台", "Covered platforms")}
                        </span>
                        <span className={styles.platformChips}>
                          {selectedVersionOption.platforms.length > 0 ? (
                            selectedVersionOption.platforms.map((platform) => (
                              <span
                                key={platform}
                                className={styles.platformChip}
                              >
                                {platformLabel(platform)}
                              </span>
                            ))
                          ) : (
                            <span className={styles.platformChipMuted}>
                              {t(
                                "未识别平台（请到「制品管理」页确认包是否完整）",
                                "Platform not recognized (check on the Artifact management page whether the package is complete)",
                              )}
                            </span>
                          )}
                        </span>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}

            {installPackages.length > 0 && versionOptions.length === 0 ? (
              <div className={styles.packageEmpty}>
                <strong>
                  {t(
                    "已录入的安装包都读不出身份",
                    "None of the recorded install packages has a readable identity",
                  )}
                </strong>
                <span>
                  {t(
                    "包内目录名里没有可识别的「版本 + 平台」，无法按版本升级 —— 到",
                    "The package directory name has no recognizable version + platform, so version-based upgrades are impossible — go to the",
                  )}{" "}
                  <Link to="/install-package">{t("制品管理", "Artifact management")}</Link>{" "}
                  {t("页重新录入带身份的包。", "page and record a package with an identity.")}
                </span>
              </div>
            ) : null}
          </section>

          <section className={styles.formSection}>
            <div className={styles.sectionHead}>
              <h3 className={styles.formSectionTitle}>
                {t("升级节奏", "Rollout pacing")}
              </h3>
            </div>
            <div className={styles.pacingGrid}>
              <label className={`${styles.field} ${styles.pacingCard}`}>
                <span>{t("截止时间", "Deadline")}</span>
                <input
                  type="datetime-local"
                  value={deadline}
                  onChange={(event) => setDeadline(event.target.value)}
                  required
                />
              </label>
              <label className={`${styles.field} ${styles.pacingCard}`}>
                <span>
                  {t("单个 Agent 升级超时", "Per-agent upgrade timeout")}
                </span>
                <span className={styles.inputWrap}>
                  <input
                    type="number"
                    min="1"
                    value={timeoutSeconds}
                    onChange={(event) => setTimeoutSeconds(event.target.value)}
                    required
                  />
                  <span className={styles.inputUnit}>{t("秒", "s")}</span>
                </span>
              </label>
              <label className={`${styles.field} ${styles.pacingCard}`}>
                <span>{t("阶段内并发", "Concurrency per phase")}</span>
                <span className={styles.inputWrap}>
                  <input
                    type="number"
                    min="0"
                    value={batchSize}
                    onChange={(event) => setBatchSize(event.target.value)}
                    required
                  />
                  <span className={styles.inputUnit}>{t("台", "hosts")}</span>
                </span>
                <small>
                  {t(
                    "0 = 不节流；N = 每阶段最多 N 台同时升级。",
                    "0 = unthrottled; N = at most N hosts upgrade at the same time per phase.",
                  )}
                </small>
              </label>
            </div>
          </section>

          <section className={styles.formSection}>
            <div className={styles.sectionHead}>
              <h3 className={styles.formSectionTitle}>
                {t("灰度阶段", "Rollout phases")}
              </h3>
              <span className={styles.sectionNote}>
                {t(
                  "先按主机当前版本选目标（默认全部在线主机），再选阶段数 —— 按 1 台 → 10% → 30% → 70% → 全量的阶梯自动分配 Agent",
                  "Narrow the targets by current host version (all online hosts by default), then pick the number of phases — agents are assigned automatically along the 1 → 10% → 30% → 70% → full ladder",
                )}
              </span>
            </div>

            {agents.data && versionBuckets.length > 0 ? (
              <div className={styles.hostVersionRow}>
                <span className={styles.hostVersionLabel}>
                  {t("主机版本", "Host version")}
                </span>
                {versionBuckets.length > 1 ? (
                  <div
                    className={styles.hostVersionTabs}
                    role="group"
                    aria-label={t(
                      "按主机当前版本筛选升级目标",
                      "Filter upgrade targets by current host version",
                    )}
                  >
                    <button
                      type="button"
                      className={
                        activeHostVersion === ""
                          ? styles.hostVersionTabActive
                          : styles.hostVersionTab
                      }
                      aria-pressed={activeHostVersion === ""}
                      onClick={() => setSelectedHostVersion("")}
                    >
                      {t("全部版本", "All versions")}
                      <span className={styles.hostVersionCount}>
                        {allTargets.agentIds.length}
                      </span>
                    </button>
                    {versionBuckets.map((bucket) => (
                      <button
                        key={bucket.key}
                        type="button"
                        className={
                          activeHostVersion === bucket.key
                            ? styles.hostVersionTabActive
                            : styles.hostVersionTab
                        }
                        aria-pressed={activeHostVersion === bucket.key}
                        onClick={() => setSelectedHostVersion(bucket.key)}
                      >
                        {hostVersionLabel(bucket.key)}
                        <span className={styles.hostVersionCount}>
                          {bucket.count}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className={styles.hostVersionOnly}>
                    {t(
                      "全部在线主机运行 {version}",
                      "All online hosts run {version}",
                      { version: hostVersionLabel(versionBuckets[0].key) },
                    )}
                  </span>
                )}
              </div>
            ) : null}

            {phaseCounts.length > 0 ? (
              <div
                className={styles.countTabs}
                role="group"
                aria-label={t("灰度阶段数", "Number of rollout phases")}
              >
                {phaseCounts.map((count) => (
                  <button
                    key={count}
                    type="button"
                    className={
                      count === effectivePhaseCount
                        ? `${styles.countTab} ${styles.countTabActive}`
                        : styles.countTab
                    }
                    aria-pressed={count === effectivePhaseCount}
                    onClick={() => setPhaseCount(count)}
                  >
                    {t("{count} 阶段", "{count} phases", { count })}
                  </button>
                ))}
              </div>
            ) : null}


            {agents.isLoading ? (
              <span className={styles.packageDetailLabel}>
                {t("正在读取机队…", "Loading the agent fleet…")}
              </span>
            ) : agents.isError ? (
              isRateLimitedError(agents.error) ? (
                <RateLimitNotice error={agents.error} />
              ) : (
                <div className={styles.errorBanner} role="alert">
                  {loadErrorMessage(agents.error)}
                </div>
              )
            ) : phasePlan.error ? (
              <div className={styles.errorBanner} role="alert">
                {phasePlan.error}
              </div>
            ) : (
              <ol className={styles.phaseList}>
                {phasePlan.phases.map((phase) => (
                  <li key={phase.index} className={styles.phaseItem}>
                    <div className={styles.phaseRail} aria-hidden="true">
                      <span
                        className={`${styles.railDot} ${
                          phase.isCanary
                            ? styles.railDotCanary
                            : phase.isFinal
                              ? styles.railDotFinal
                              : ""
                        }`}
                      >
                        {phase.index}
                      </span>
                      <span className={styles.railLine} />
                    </div>
                    <div className={styles.phaseBody}>
                      <div className={styles.phaseTop}>
                        <span className={styles.phaseIndex}>
                          {t("第 {index} 批", "Batch {index}", {
                            index: phase.index,
                          })}
                        </span>
                        <span
                          className={`${styles.phaseScale} ${
                            phase.isCanary
                              ? styles.phaseScaleCanary
                              : phase.isFinal
                                ? styles.phaseScaleFinal
                                : ""
                          }`}
                        >
                          {phase.isFinal
                            ? t("全量（剩余）", "Full (remaining)")
                            : phaseScaleLabel(phase)}
                        </span>
                        <span className={styles.phaseMeta}>
                          {t("新增 {n} 台", "{n} added", {
                            n: phase.targetIds.length,
                          })}
                        </span>
                      </div>
                      <div className={styles.phaseAgents}>
                        {phase.targetIds.map((id) => (
                          <span key={id} className={styles.agentChip}>
                            {id}
                          </span>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {agents.data && offlineCount > 0 ? (
              <span className={styles.packageDetailLabel}>
                {t(
                  "已排除 {n} 台离线 Agent（离线机器会让批次卡住）。",
                  "{n} offline agents were excluded (offline hosts would stall a batch).",
                  { n: offlineCount },
                )}
              </span>
            ) : null}
          </section>

          {formError ? (
            <div className={styles.errorBanner} role="alert">
              {formError}
            </div>
          ) : null}
          {create.isError ? (
            <div className={styles.errorBanner} role="alert">
              {createErrorMessage(create.error)}
            </div>
          ) : null}

          <div className={styles.formActions}>
            <button
              type="submit"
              className={styles.primaryButton}
              disabled={
                !canSubmitUpgrade({
                  isPending: create.isPending,
                  phaseError: phasePlan.error,
                  selectedVersion,
                })
              }
            >
              {create.isPending
                ? t("正在创建…", "Creating…")
                : t("创建升级计划", "Create upgrade plan")}
            </button>
            {/* 提交前把「这份计划长什么样」摊开：阶段 / 目标 / 并发 / 降级 / 截止。 */}
            <dl className={styles.planSummary}>
              <div className={styles.planSummaryItem}>
                <dt>{t("阶段", "Phases")}</dt>
                <dd>
                  {phasePlan.error
                    ? "—"
                    : t("{n} 批", "{n} batches", { n: effectivePhaseCount })}
                </dd>
              </div>
              <div className={styles.planSummaryItem}>
                <dt>{t("目标", "Targets")}</dt>
                <dd>{t("{n} 台", "{n} hosts", { n: agentIds.length })}</dd>
              </div>
              <div className={styles.planSummaryItem}>
                <dt>{t("并发", "Concurrency")}</dt>
                <dd>
                  {batchSize.trim() === "0"
                    ? t("不节流", "Unthrottled")
                    : t("{n} 台 / 批", "{n} hosts / batch", { n: batchSize })}
                </dd>
              </div>
              <div className={styles.planSummaryItem}>
                <dt>{t("降级", "Downgrade")}</dt>
                <dd>
                  {allowDowngrade
                    ? t("允许", "Allowed")
                    : t("不允许", "Not allowed")}
                </dd>
              </div>
              <div className={styles.planSummaryItem}>
                <dt>{t("截止", "Deadline")}</dt>
                <dd>{formatDeadlineHint(deadline)}</dd>
              </div>
            </dl>
          </div>
        </form>
      </section>
    </div>
  );
}
