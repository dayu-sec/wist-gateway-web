import { MetricTile } from "./MetricTile";
import { formatRelativeSeconds } from "../lib/format";
import { t } from "../i18n";
import { ONLINE_WINDOW_SECONDS } from "../lib/agentOnline";

interface SubsystemLastSeenLagMetricProps {
  seconds?: number;
  loading?: boolean;
}

/** 超过这个时长就按「失联」渲染（1 小时）。 */
const STALE_SECONDS = 3600;

/**
 * 「最久未上报」：所有 Agent 里 `last_seen_at` 距今最久的那一台有多久没上报了
 * （`wist-gateway/src/api/overview.rs:122` 对 `last_seen_at` 取
 * `seconds_until(now)` 的最大值）。
 *
 * ⚠️ 这张卡以前叫「最久未重新上线」，注释还写着「取自 `online_since`，一台持续在线的 Agent
 * 会让它单调增长，所以不做危急着色」。**口径是错的**：`overview.rs` 算的是 `last_seen_at`
 * （最后上报），而 `online_since` 在 store 路径里本来就等于 `last_seen_at`
 * （`overview.rs:180`）。既然是「最久没上报」，它超过 5 分钟就说明**至少有一台掉线**，
 * 超过 1 小时就是失联 —— 该着色，之前的「刻意不着色」是基于误读。
 *
 * 着色阈值与在线窗口对齐：≤ 窗口 = 全员都在报（ok）；≤ 1 小时 = 掉线但可能是重启（warn）；
 * 更久 = 失联（crit）。
 */
export function SubsystemLastSeenLagMetric({
  seconds,
  loading,
}: SubsystemLastSeenLagMetricProps) {
  const { text, seconds: value } = formatRelativeSeconds(seconds);
  const tone =
    value === null
      ? "unknown"
      : value <= ONLINE_WINDOW_SECONDS
        ? "ok"
        : value <= STALE_SECONDS
          ? "warn"
          : "crit";

  return (
    <MetricTile
      label={t("最久未上报", "Longest since last report")}
      value={text}
      tone={tone}
      loading={loading}
    />
  );
}
