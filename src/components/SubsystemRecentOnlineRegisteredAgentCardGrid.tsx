import { t } from "../i18n";
import styles from "./SubsystemRecentOnlineRegisteredAgentCardGrid.module.css";
import { SubsystemRecentOnlineRegisteredAgentCard } from "./SubsystemRecentOnlineRegisteredAgentCard";
import type { RecentOnlineRegisteredAgent } from "../api";

interface SubsystemRecentOnlineRegisteredAgentCardGridProps {
  items?: RecentOnlineRegisteredAgent[];
  loading?: boolean;
  /** 判定在线所用的时刻（毫秒）；与分组时的时刻同源，见 lib/agentOnline.ts。 */
  nowMs?: number;
  /** 空列表的说明：在线 / 离线两页各自要有自己的说法。 */
  emptyText?: string;
  children?: React.ReactNode;
}

export function SubsystemRecentOnlineRegisteredAgentCardGrid({
  items = [],
  loading,
  nowMs,
  emptyText,
}: SubsystemRecentOnlineRegisteredAgentCardGridProps) {
  if (loading) {
    return (
      <div className={styles.empty}>
        {t(
          "正在加载最近上线注册 Agent",
          "Loading recently online registered agents",
        )}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className={styles.empty}>
        {emptyText ??
          t("暂无最近上线注册 Agent", "No recently online registered agents")}
      </div>
    );
  }

  return (
    <div className={styles.container}>
      {items.map((agent) => (
        <SubsystemRecentOnlineRegisteredAgentCard
          key={agent.agentId}
          agent={agent}
          nowMs={nowMs}
        />
      ))}
    </div>
  );
}
