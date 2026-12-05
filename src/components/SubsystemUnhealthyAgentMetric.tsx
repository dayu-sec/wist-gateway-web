import { MetricTile } from "./MetricTile";
import { t } from "../i18n";

interface SubsystemUnhealthyAgentMetricProps {
  value: number;
  loading?: boolean;
}

/**
 * ⚠️ 网关当前**固定**返回 `unhealthyAgents = 0`（`wist-gateway/src/api/overview.rs:163`），
 * 异常判定尚未实现（`abnormal_agents` 同样恒为空，见 `overview.rs:167`）。
 *
 * 所以这张卡现在恒为 0：它不是「系统健康」的证据。0 保持 unknown 灰（不染绿），
 * 就是为了不把「后端还没做」渲染成「一切正常」。真正可用的告警信号是「最久未上报」
 * 与下面「需要关注」区里的离线机器。
 */
export function SubsystemUnhealthyAgentMetric({
  value,
  loading,
}: SubsystemUnhealthyAgentMetricProps) {
  return (
    <MetricTile
      label={t("异常 Agent", "Unhealthy agents")}
      value={String(value)}
      tone={value > 0 ? "crit" : "unknown"}
      loading={loading}
    />
  );
}
