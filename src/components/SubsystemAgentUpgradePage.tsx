import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { isRateLimitedError } from "../api";
import { parseUpgradeSpec } from "../api/admin";
import { useInstallPackages, useRolloutPlans } from "../hooks";
import {
  LATEST_PLAN_LIMIT,
  filterRolloutPlans,
  latestPlans,
  planStatusFilters,
  planStatusLabel,
  planStatusTone,
  planTargetCount,
  planTimeRanges,
  type PlanStatusFilter,
  type PlanTimeRange,
} from "@dayu-sec/wist-web-core/release";
import { indexPackagesByUrl, planVersionCellLabel } from "./agentUpgradePackages";
import { RateLimitNotice } from "./RateLimitNotice";
import { loadErrorMessage, UPGRADE_ACTION } from "./agentUpgradeMessages";
import { SubsystemAgentUpgradeDetailPage } from "./SubsystemAgentUpgradeDetailPage";
import { t, dateLocale } from "../i18n";
import type { RolloutPlanView } from "../types";
import styles from "./SubsystemAgentUpgradePage.module.css";

function formatTimestamp(value: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString(dateLocale(), { hour12: false });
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

/** 历史升级任务表（复用原升级计划表格）。 */
function PlanTable({
  plans,
  packageByUrl,
}: {
  plans: readonly RolloutPlanView[];
  packageByUrl: ReturnType<typeof indexPackagesByUrl>;
}) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t("计划", "Plan")}</th>
            <th scope="col" className={styles.pkgCol}>
              {t("目标版本", "Target version")}
            </th>
            <th scope="col">{t("状态", "Status")}</th>
            <th scope="col">{t("阶段", "Phase")}</th>
            <th scope="col" className={styles.thNum}>
              {t("目标台数", "Targets")}
            </th>
            <th scope="col">{t("创建", "Created")}</th>
          </tr>
        </thead>
        <tbody>
          {plans.map((plan) => {
            const done = plan.phases.filter(
              (phase) => phase.status === "completed",
            ).length;
            const spec = parseUpgradeSpec(plan.spec);
            return (
              <tr key={plan.planId}>
                <td>
                  <Link
                    className={styles.planLink}
                    to={`/upgrade/${encodeURIComponent(plan.planId)}`}
                  >
                    {plan.planId}
                    <span className={styles.planArrow} aria-hidden="true">
                      →
                    </span>
                  </Link>
                </td>
                <td className={styles.pkgCol}>
                  <span
                    className={styles.pkgCell}
                    title={spec.targetVersion ?? spec.packageUrl ?? undefined}
                  >
                    {planVersionCellLabel(spec, packageByUrl)}
                  </span>
                </td>
                <td>
                  <span
                    className={`${styles.badge} ${toneClass(planStatusTone(plan.status))}`}
                  >
                    {planStatusLabel(plan.status)}
                  </span>
                </td>
                <td>
                  <span
                    className={styles.phaseCell}
                    title={t(
                      "已走完 {done} 批，共 {total} 批",
                      "{done} of {total} batches done",
                      { done, total: plan.phases.length },
                    )}
                  >
                    <span className={styles.phaseDots} aria-hidden="true">
                      {plan.phases.map((phase) => (
                        <span
                          key={phase.phaseIndex}
                          className={`${styles.phaseDot} ${
                            phase.status === "completed"
                              ? styles.phaseDotDone
                              : phase.status === "rolling"
                                ? styles.phaseDotActive
                                : ""
                          }`}
                        />
                      ))}
                    </span>
                    <span className={styles.mono}>
                      {plan.currentPhase > 0 ? plan.currentPhase : 0} /{" "}
                      {plan.phases.length}
                    </span>
                  </span>
                </td>
                <td className={`${styles.tdNum} ${styles.mono}`}>
                  {planTargetCount(plan)}
                </td>
                <td>
                  <span className={styles.timeCell}>
                    {formatTimestamp(plan.createdAt)}
                    <span className={styles.timeMeta}>{plan.createdBy}</span>
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Agent 升级列表页（模型 `Control.Rollout` 的 `ListRolloutPlans` + `ViewRolloutPlan` 入口）。
 *
 * 列表分「当前升级中的任务」与「历史升级任务」；新建计划在独立页 `/upgrade/new`
 * （`SubsystemAgentUpgradeCreatePage`），批准 / 推进 / 放弃在详情页。
 */
export function SubsystemAgentUpgradePage() {
  const plans = useRolloutPlans();
  // 可选的升级包 = 网关**已录入**的安装包历史（历史表里按下载地址反查版本用）。
  const packages = useInstallPackages();

  // 升级计划**列表**的筛选（状态分页 + 时间窗）。
  const [statusFilter, setStatusFilter] = useState<PlanStatusFilter>("all");
  const [timeRange, setTimeRange] = useState<PlanTimeRange>("all");

  const installPackages = packages.data ?? [];
  // 计划 → 包（仅旧计划 / 显式制品兑底显示用）：按下载地址反查「哪个包」。
  const packageByUrl = indexPackagesByUrl(installPackages);

  // 本页只呈现「Agent 升级」这一种任务；引擎里可能还有别的 action（将来）。
  const upgradePlans = useMemo(
    () => (plans.data ?? []).filter((plan) => plan.action === UPGRADE_ACTION),
    [plans.data],
  );

  // 当前升级中的任务 = 仍可推进（草稿待批准 / 灰度中）；其余进历史。
  // 列表接口按 created_at 倒序返回，所以当前列表的第一份就是最新的一份。
  const currentPlans = useMemo(
    () => upgradePlans.filter((plan) => plan.status === "rolling" || plan.status === "draft"),
    [upgradePlans],
  );
  const latestCurrentPlan = currentPlans[0] ?? null;
  const historyPlans = useMemo(
    () => upgradePlans.filter((plan) => plan.status !== "rolling" && plan.status !== "draft"),
    [upgradePlans],
  );

  // 先按「状态 + 时间窗」筛，再取**最近** LATEST_PLAN_LIMIT 条（后端已按 created_at 倒序）。
  // 总数与「筛出数」都按全量算，免得「共 N 份」被裁成 5 份 —— 展示条数与统计是两件事。
  const filtering = statusFilter !== "all" || timeRange !== "all";
  const filteredPlans = useMemo(
    () =>
      filterRolloutPlans(
        historyPlans,
        { status: statusFilter, timeRange },
        new Date(),
      ),
    [historyPlans, statusFilter, timeRange],
  );
  // 未筛选时只铺**最近** LATEST_PLAN_LIMIT 条（列表默认视图保持精简）；一旦按状态 / 时间窗
  // 筛过了，就把命中的全铺出来 —— 筛完还被裁掉几条会让人以为「搜不到」。
  const visiblePlans = useMemo(
    () => (filtering ? filteredPlans : latestPlans(filteredPlans)),
    [filtering, filteredPlans],
  );


  // 筛选选项的文案跟着语言走（共享包里的 `PLAN_STATUS_FILTERS` / `PLAN_TIME_RANGES` 是 zh 原文表）。
  const statusFilters = planStatusFilters();
  const historyStatusFilters = statusFilters.filter(
    (option) => option.value !== "rolling",
  );
  const timeRanges = planTimeRanges();

  return (
    <div className={styles.container}>
      <header className={styles.pageHeader}>
        <div className={styles.headerTop}>
          <div className={styles.titleRow}>
            <h1 className={styles.pageTitle}>{t("Agent 升级", "Agent upgrade")}</h1>
            <Link className={styles.crossLink} to="/gateway-info">
              {t("网关配置", "Gateway info")} <span aria-hidden="true">→</span>
            </Link>
          </div>
          <Link className={styles.primaryButton} to="/upgrade/new">
            {t("新建计划", "New plan")}
          </Link>
        </div>

      </header>

      <section className={styles.panel} aria-labelledby="upgrade-current-title">
        <header className={styles.panelHead}>
          <h2 className={styles.panelTitle} id="upgrade-current-title">
            {t("当前升级中的任务", "Active upgrade tasks")}
          </h2>
          <span className={styles.panelHint}>
            {plans.isLoading
              ? t("读取中…", "Loading…")
              : currentPlans.length > 1
                ? t("共 {n} 份 · 仅显示最新", "{n} active · latest shown", {
                    n: currentPlans.length,
                  })
                : ""}
          </span>
        </header>

        {plans.isError ? (
          isRateLimitedError(plans.error) ? (
            <RateLimitNotice error={plans.error} />
          ) : (
            <div className={styles.errorBanner} role="alert">
              {loadErrorMessage(plans.error)}
            </div>
          )
        ) : null}

        {!plans.isError && plans.isLoading ? (
          <div className={styles.skeletonWrap}>
            {[0, 1].map((index) => (
              <div key={index} className={styles.skeletonRow} />
            ))}
          </div>
        ) : null}

        {!plans.isError && !plans.isLoading && currentPlans.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyText}>
              {t("当前没有进行中的升级任务。", "No active upgrade tasks.")}
            </span>
          </div>
        ) : null}

        {!plans.isError && latestCurrentPlan ? (
          <SubsystemAgentUpgradeDetailPage
            key={latestCurrentPlan.planId}
            planId={latestCurrentPlan.planId}
            embedded
          />
        ) : null}
      </section>

      <section className={styles.panel} aria-labelledby="upgrade-history-title">
        <header className={styles.panelHead}>
          <h2 className={styles.panelTitle} id="upgrade-history-title">
            {t("历史升级任务", "Upgrade history")}
          </h2>
          <span className={styles.panelHint}>
            {historyPlans.length > 0
              ? filtering
                ? t(
                    "共 {total} 份 · 筛出 {filtered} 份 · ",
                    "{total} total · {filtered} matched · ",
                    {
                      total: historyPlans.length,
                      filtered: filteredPlans.length,
                    },
                  )
                : t("共 {total} 份 · ", "{total} total · ", {
                    total: historyPlans.length,
                  })
              : ""}
            {!filtering && filteredPlans.length > LATEST_PLAN_LIMIT
              ? t(
                  "列表只列最近 {limit} 条 · ",
                  "List shows the latest {limit} · ",
                  { limit: LATEST_PLAN_LIMIT },
                )
              : ""}
            {t(
              "不自动轮询：只有创建 / 批准 / 推进会改变计划，操作后自动重取",
              "No auto-polling: only create / approve / advance changes a plan, and the list refetches after those actions",
            )}
          </span>
        </header>

        {historyPlans.length > 0 ? (
          <div className={styles.planFilters}>
            <div
              className={styles.countTabs}
              role="group"
              aria-label={t("按状态筛选", "Filter by status")}
            >
              {historyStatusFilters.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={
                    option.value === statusFilter
                      ? `${styles.countTab} ${styles.countTabActive}`
                      : styles.countTab
                  }
                  aria-pressed={option.value === statusFilter}
                  onClick={() => setStatusFilter(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <label className={styles.planRangeFilter}>
              <span>{t("时间", "Time")}</span>
              <select
                value={timeRange}
                onChange={(event) =>
                  setTimeRange(event.target.value as PlanTimeRange)
                }
              >
                {timeRanges.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}

        {!plans.isError &&
        !plans.isLoading &&
        historyPlans.length === 0 ? (
          <div className={styles.empty}>
            <span className={styles.emptyText}>
              {t("还没有历史升级任务。", "No upgrade history yet.")}
            </span>
          </div>
        ) : null}

        {!plans.isError &&
        !plans.isLoading &&
        historyPlans.length > 0 &&
        filteredPlans.length === 0 ? (
          <div className={styles.empty}>
            <strong className={styles.emptyTitle}>
              {t("没有符合条件的计划", "No plans match")}
            </strong>
            <span className={styles.emptyText}>
              {t(
                "共 {total} 份，但当前「状态 + 时间」筛不出计划 —— 换一个状态或时间范围试试。",
                "{total} plans in total, but the current status + time filter matches none — try another status or time range.",
                { total: historyPlans.length },
              )}
            </span>
          </div>
        ) : null}

        {visiblePlans.length > 0 ? (
          <PlanTable plans={visiblePlans} packageByUrl={packageByUrl} />
        ) : null}
      </section>
    </div>
  );
}
