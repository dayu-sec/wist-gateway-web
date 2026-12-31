import type { BaselineStepView } from "../api";
import { t } from "../i18n";
import styles from "./SubsystemKnowledgePage.module.css";

/** Agent 基线状态闭集（与网关 report 校验同口径；仅用于筛选下拉与文案）。 */
export const BASELINE_STATE_OPTIONS = [
  "in_sync",
  "drifted",
  "not_managed",
  "not_installed",
  "install_failed",
  "install_partial",
  "apply_failed",
  "rollback_failed",
  "pending_reboot",
  "permission_denied",
  "dependency_unsatisfied",
  "unsupported_install",
  "not_applicable",
  "unavailable",
] as const;

export function baselineStateLabel(state: string): string {
  switch (state) {
    case "in_sync":
      return t("已同步", "In sync");
    case "drifted":
      return t("漂移", "Drifted");
    case "not_managed":
      return t("未受管", "Not managed");
    case "not_installed":
      return t("未安装", "Not installed");
    case "install_failed":
      return t("安装失败", "Install failed");
    case "install_partial":
      return t("安装不完整", "Install partial");
    case "apply_failed":
      return t("应用失败", "Apply failed");
    case "rollback_failed":
      return t("回滚失败", "Rollback failed");
    case "pending_reboot":
      return t("待重启", "Pending reboot");
    case "permission_denied":
      return t("权限不足", "Permission denied");
    case "dependency_unsatisfied":
      return t("依赖不满足", "Dependency unsatisfied");
    case "unsupported_install":
      return t("不支持安装", "Unsupported install");
    case "not_applicable":
      return t("不适用", "Not applicable");
    case "unavailable":
      return t("不可用", "Unavailable");
    default:
      return state;
  }
}

export function baselineStateBadgeClass(state: string): string {
  const ok = state === "in_sync";
  const bad =
    state === "drifted" ||
    state.endsWith("_failed") ||
    state === "permission_denied" ||
    state === "dependency_unsatisfied" ||
    state === "unsupported_install" ||
    state === "unavailable";
  return ok
    ? `${styles.badge} ${styles.badgeActive}`
    : bad
      ? `${styles.badge} ${styles.badgeGone}`
      : `${styles.badge} ${styles.badgeStored}`;
}

export function baselineStepSummary(
  steps: Record<string, BaselineStepView>,
): string {
  const entries = Object.entries(steps);
  if (entries.length === 0) return "—";
  return entries
    .map(
      ([name, step]) =>
        `${name}=${step.result}${step.reason ? `(${step.reason})` : ""}`,
    )
    .join(" · ");
}

export function observedSummary(observed: Record<string, unknown>): string {
  const entries = Object.entries(observed);
  if (entries.length === 0) return "—";
  const joined = entries
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      const short = text.length > 24 ? `${text.slice(0, 21)}…` : text;
      return `${key}=${short}`;
    })
    .join(" · ");
  return joined.length > 120 ? `${joined.slice(0, 117)}…` : joined;
}
