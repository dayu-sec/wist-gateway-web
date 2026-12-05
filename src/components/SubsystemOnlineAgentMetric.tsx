import { t } from "../i18n";
import { MetricTile } from "./MetricTile";

interface SubsystemOnlineAgentMetricProps {
  value: number;
  total?: number;
  loading?: boolean;
}

/**
 * 这一行的**主**指标：在线 / 已接入。
 *
 * 「在线」判定窗口是 5 分钟（`wist-gateway/src/api/overview.rs` 的
 * `ONLINE_WINDOW_SECONDS`，前端 `lib/agentOnline.ts` 用同一份）。
 *
 * 为什么它当主卡：总览页第一眼要回答的是「机队现在是不是都在」，而「在线 5 / 已接入 8」
 * 单独一个数字（5）看不出好坏 —— 5/5 是全绿，5/8 是掉了一半。分母写进副值、占比画成条，
 * 一个数就把「几台在线」和「占比多少」都说了。
 */
export function SubsystemOnlineAgentMetric({
  value,
  total,
  loading,
}: SubsystemOnlineAgentMetricProps) {
  const known = typeof total === "number" && total > 0;
  const percent = known ? Math.round((value / total) * 100) : 0;
  const offline = known ? Math.max(0, total - value) : 0;
  // 全在线 = ok；有掉线但主体还在 = warn；一台都不在线 = crit（此刻机队等于瞎了）。
  const tone = !known
    ? "unknown"
    : value === 0
      ? "crit"
      : offline > 0
        ? "warn"
        : "ok";
  return (
    <MetricTile
      size="lg"
      label={t("机队在线", "Fleet online")}
      value={String(value)}
      unit={known ? t("/ {total}", "/ {total}", { total }) : undefined}
      progress={known ? value / total : undefined}
      tone={tone}
      hint={
        !known
          ? t("还没有 Agent 接入", "No agent enrolled yet")
          : offline > 0
            ? t("{percent}% 在线 · {n} 台离线", "{percent}% online · {n} offline", {
                percent,
                n: offline,
              })
            : t("全部在线", "All online")
      }
      loading={loading}
    />
  );
}
