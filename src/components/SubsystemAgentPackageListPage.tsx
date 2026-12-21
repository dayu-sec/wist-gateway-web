import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import {
  useAgentInstallPackage,
  useApproverPackages,
  useInstallPackages,
} from "../hooks";
import { t } from "../i18n";
import { AGENTD_PLATFORMS, platformLabel } from "./agentPackagePlatforms";
import {
  PACKAGE_LIST_LIMIT,
  activePackageCount,
  managedPackageRows,
  missingPlatforms,
  visibleManagedPackageRows,
  type ManagedPackageStatus,
} from "./agentPackageRegistry";
import { CompatibilityBadge, CompatibilityDetail } from "./Compatibility";
import { compatSummary } from "./compatReport";
import { LoadNotice, timestampText } from "./agentPackageUi";
import { ApproverPackageRegistry } from "./ApproverPackageRegistry";
import styles from "./SubsystemAgentPackages.module.css";

/** 网关只托管 agentd 这一个组件（中心的「已托管包」表有五个组件，这里只有一行的那一个）。 */
const COMPONENT_NAME = "WistAgentd";

/** 行状态文案：与中心「已托管包」的 已录入/已过期 同一套位置，网关侧按**本机当前分发**判定。 */
function statusLabel(status: ManagedPackageStatus): string {
  switch (status) {
    case "live":
      return t("在用", "In use");
    case "partial":
      return t("部分在用", "Partly in use");
    default:
      return t("已归档", "Archived");
  }
}

function statusClass(status: ManagedPackageStatus): string {
  switch (status) {
    case "live":
      return `${styles.statusBadge} ${styles.statusBadgeLive}`;
    case "partial":
      return `${styles.statusBadge} ${styles.statusBadgePartial}`;
    default:
      return `${styles.statusBadge} ${styles.statusBadgeArchived}`;
  }
}

/**
 * 「安装包管理」页（路由 `/install-package`）：网关已托管的安装包一览。
 *
 * 形态对齐中心 `/packages` 的「已托管包」表：**一行 = 一个版本**，平台是行内的 chips，
 * 状态与录入时间在行上；录入新版本在独立页「安装包录入」（右上角进入）。
 *
 * 与中心的两点差别（都在数据里，不在排版里）：
 * ① 网关只有 agentd 一个组件，所以「组件」列恒为 WistAgentd；
 * ② 没有「操作」列 —— 网关没有「标记过期/恢复在用」这种状态开关，它的写操作是「一次覆盖各平台」
 *    的**录入**（在录入页），当前用什么由那次录入决定。
 *
 * 状态推导看 `agentPackageRegistry.ts`（行状态 = 该版本各平台是否就是本机当前分发的那一份）。
 * 另有一条**缺件**提示：某个平台还没有在用包时，该平台新签发的安装命令会明确报错（不给旧包）。
 */
export function SubsystemAgentPackageListPage() {
  const installPackage = useAgentInstallPackage();
  const packages = useInstallPackages();
  const approverPackages = useApproverPackages();
  // 展开的兼容性详情（key = 版本）：一行一个版本。
  const [expanded, setExpanded] = useState<string | null>(null);
  // 「已托管包」的两档：agentd 按版本托管，审批终端只有「当前那一份」，行语义不同，所以分档看。
  const [kind, setKind] = useState<"agentd" | "approver">("agentd");

  const current = installPackage.data?.packages ?? [];
  const history = packages.data ?? [];
  const rows = managedPackageRows(history, current);
  const visibleRows = visibleManagedPackageRows(rows);
  const missing = missingPlatforms(current, AGENTD_PLATFORMS);
  const loading = installPackage.isLoading || packages.isLoading;
  const error = installPackage.isError
    ? installPackage.error
    : packages.isError
      ? packages.error
      : null;

  return (
    <div className={styles.container}>
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>
            {t("制品管理", "Artifact management")}
          </h1>
        </header>

        <div className={`${styles.pageActions} ${styles.pageActionsEnd}`}>
          {/* 知识库与安装包是同一类管理对象（录入 + 切生效）：从这边给一个交叉入口，
              免得“要更新内容”的人只在安装包里转。详见 /knowledge 页头的主按钮。 */}
          <Link className={styles.actionLink} to="/knowledge">
            {t("本网关的知识库内容 →", "Knowledge base content →")}
          </Link>
          <Link className={styles.actionLink} to="/install-package/add">
            {t("安装包录入", "Install package entry")}
          </Link>
          <Link className={styles.actionLink} to="/install-package/approver">
            {t("审批终端安装包", "Approval CLI packages")}
          </Link>
        </div>

        <section
          className={styles.card}
          aria-labelledby="install-package-registry"
        >
          <header className={styles.cardHead}>
            <h2 id="install-package-registry">
              {t("已托管包", "Hosted packages")}
            </h2>
            <p>
              {kind === "agentd"
                ? t(
                    "共 {n} 个版本，在用 {m} 个。",
                    "{n} versions, {m} in use.",
                    {
                      n: rows.length,
                      m: activePackageCount(rows),
                    },
                  )+
                  (rows.length > PACKAGE_LIST_LIMIT
                    ? t(
                        " 只显示最新 {limit} 个。",
                        " Showing newest {limit}.",
                        { limit: PACKAGE_LIST_LIMIT },
                      )
                    : "")
                : approverPackages.isLoading
                  ? t("正在读取…", "Loading…")
                  : t("共 {n} 个平台。", "{n} platform(s).", {
                      n: approverPackages.data?.length ?? 0,
                    })}
            </p>
          </header>

          {/* 两档放在同一张卡里：都是「网关现在托管着什么」这个问题，只是包的类型不同。 */}
          <div
            className={styles.cardTabs}
            role="tablist"
            aria-label={t("包类型", "Package kind")}
          >
            {(
              [
                { id: "agentd", label: "WistAgentd" },
                {
                  id: "approver",
                  label: t(
                    "审批终端（wist-approve）",
                    "Approval CLI (wist-approve)",
                  ),
                },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={kind === item.id}
                className={
                  kind === item.id
                    ? `${styles.cardTab} ${styles.cardTabActive}`
                    : styles.cardTab
                }
                onClick={() => setKind(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          {kind === "approver" ? (
            <ApproverPackageRegistry />
          ) : loading || error ? (
            <div className={styles.noticeBlock}>
              <LoadNotice loading={loading} error={error} />
            </div>
          ) : rows.length === 0 ? (
            <div className={styles.packageEmpty}>
              <strong>
                {t("包目录还是空的", "The package catalog is still empty")}
              </strong>
              <span>
                {t(
                  "在「安装包录入」填一次来源，网关就会把制品读进这里。",
                  "Fill in sources once under Install package entry and the gateway will read the artifacts into this list.",
                )}
              </span>
            </div>
          ) : (
            <>
              <div className={styles.registry}>
                <div className={styles.registryHeader} aria-hidden="true">
                  <span>{t("组件", "Component")}</span>
                  <span>{t("版本", "Version")}</span>
                  <span>{t("平台", "Platforms")}</span>
                  <span>{t("状态", "Status")}</span>
                  <span>{t("兼容性", "Compatibility")}</span>
                  <span>{t("录入时间", "Recorded at")}</span>
                </div>
                {visibleRows.map((row) => (
                  <Fragment key={row.version}>
                    <div className={styles.registryRow}>
                      <strong className={styles.registryComponent}>
                        {COMPONENT_NAME}
                      </strong>
                      <span className={styles.registryVersion}>
                        {row.version}
                      </span>
                      <span className={styles.registryPlatform}>
                        {row.platforms.map((platform, index) => (
                          <span
                            key={`${platform.platform || "none"}/${index}`}
                            className={
                              platform.live
                                ? `${styles.platformChip} ${styles.platformChipLive}`
                                : styles.platformChip
                            }
                            // 在用的那一份顺手把本机缓存路径带出来（录入页的「最近录入」看来源，这里看落盘位置）。
                            title={platform.cachedPath ?? platform.entry.source}
                          >
                            {platform.platform === ""
                              ? "—"
                              : platformLabel(platform.platform)}
                          </span>
                        ))}
                      </span>
                      <span className={styles.registryStatus}>
                        <span className={statusClass(row.status)}>
                          {statusLabel(row.status)}
                        </span>
                      </span>
                      <span className={styles.registryCompat}>
                        <button
                          type="button"
                          className={styles.compatToggle}
                          aria-expanded={expanded === row.version}
                          onClick={() =>
                            setExpanded(
                              expanded === row.version ? null : row.version,
                            )
                          }
                          title={t(
                            "声明的兼容范围 + 检查结果",
                            "Declared compatibility ranges + check results",
                          )}
                        >
                          <CompatibilityBadge report={row.compatibility} />
                          <span className={styles.compatSummary}>
                            {compatSummary(row.compatibility)}
                          </span>
                        </button>
                      </span>
                      <span className={styles.registryTime}>
                        {timestampText(row.recordedAt)}
                      </span>
                    </div>
                    {expanded === row.version ? (
                      <div className={styles.compatDetail}>
                        <CompatibilityDetail report={row.compatibility} />
                      </div>
                    ) : null}
                  </Fragment>
                ))}
              </div>

              <p className={styles.registryNote}>
                {missing.length === 0 ? (
                  t(
                    "各平台都在用：macOS · ARM + Linux x86_64/ARM64 + Windows x86_64 各有当前分发包。",
                    "All platforms are in use: macOS · ARM, Linux x86_64/ARM64 and Windows x86_64 each have a current package.",
                  )
                ) : (
                  <>
                    {t(
                      "还没在用的平台：",
                      "Platforms without a package in use: ",
                    )}
                    <span className={styles.registryMissing}>
                      {missing
                        .map((platform) => platformLabel(platform))
                        .join(" / ")}
                    </span>
                    {t(
                      " —— 这些平台上新签发的安装命令会明确报错（不会默默给旧包）。",
                      " — newly issued install commands on these platforms fail explicitly (no silent fallback to an old package).",
                    )}
                  </>
                )}
              </p>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
