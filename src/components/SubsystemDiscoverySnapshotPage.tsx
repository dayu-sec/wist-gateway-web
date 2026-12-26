import { t } from "../i18n";
import { SubsystemDiscoverySnapshotSection } from "./SubsystemDiscoverySnapshotSection";
import styles from "./SubsystemDiscoverySnapshotPage.module.css";

/**
 * 发现快照**独立页**（路由 `/discovery-snapshot`，agentd 菜单）。
 *
 * 原先它是「节点配置」页里的一张卡（原文快照上送）：那一页讲的是**节点自己**的对外地址与
 * 接入；发现快照管的是**机器上发现到的资产清单**（进程 / 端口 / 容器）多久向中心送一次，
 * 属于 agentd 侧，所以抽成独立页并归到 agentd 菜单。
 */
export function SubsystemDiscoverySnapshotPage() {
  return (
    <div className={styles.container}>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>{t("发现快照", "Discovery snapshot")}</h1>
      </header>

      <SubsystemDiscoverySnapshotSection />
    </div>
  );
}
