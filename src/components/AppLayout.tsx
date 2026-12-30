import { Outlet } from "react-router-dom";
import { useAdminToken } from "../hooks";
import { AppStatusBar } from "./AppStatusBar";
import { LoginPage } from "./LoginPage";
import { SubsystemAdminTopNavigation } from "./SubsystemAdminTopNavigation";
import styles from "./AppLayout.module.css";

/**
 * 应用级外壳：左侧深色侧边栏（品牌 + 导航 + 版本）+ 右侧内容区（顶部常驻状态条上带语言开关与管理令牌）。
 * 内容区顶部常驻全局状态条（一级导航 / 面包屑 / 语言 / 主题 / 部署模式 / 维护授权 / 退出），
 * 各页面通过子路由渲染进 <Outlet />。
 */
export function AppLayout() {
  const hasToken = useAdminToken();
  if (!hasToken) return <LoginPage />;
  return (
    <div className={styles.shell}>
      <SubsystemAdminTopNavigation />
      <div className={styles.body}>
        <AppStatusBar />
        <main className={styles.main}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
