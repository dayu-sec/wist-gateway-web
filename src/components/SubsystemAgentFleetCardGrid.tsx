import { t } from "../i18n";
import styles from "./SubsystemAgentFleetCardGrid.module.css";
import { SubsystemAgentFleetCard } from "./SubsystemAgentFleetCard";
import type { RecentOnlineRegisteredAgent } from "../api";

interface SubsystemAgentFleetCardGridProps {
  items?: RecentOnlineRegisteredAgent[];
  loading?: boolean;
  /** 判定在线所用的时刻（毫秒）；与分组时的时刻同源，见 lib/agentOnline.ts。 */
  nowMs?: number;
  /** 空列表的说明：在线 / 离线两页各自要有自己的说法。 */
  emptyText?: string;
  /** 删除一台离线 Agent（点一下只开确认框，由调用方控制二次确认）。 */
  onDelete?: (agent: RecentOnlineRegisteredAgent) => void;
}

export function SubsystemAgentFleetCardGrid({
  items = [],
  loading,
  nowMs,
  emptyText,
  onDelete,
}: SubsystemAgentFleetCardGridProps) {
  if (loading) {
    return <div className={styles.empty}>{t("正在加载机队", "Loading fleet")}</div>;
  }

  if (items.length === 0) {
    return (
      <div className={styles.empty}>
        {emptyText ?? t("暂无 Agent", "No agents")}
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {items.map((agent) => (
        <SubsystemAgentFleetCard
          key={agent.agentId}
          agent={agent}
          nowMs={nowMs}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
}
