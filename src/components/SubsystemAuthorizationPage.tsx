import { useSearchParams } from "react-router-dom";
import { InvestigationGrantsPanel } from "./InvestigationGrantsPanel";
import { KnowledgeTaskUpdatePanel } from "./KnowledgeTaskUpdatePanel";
import { ResponseGrantPanel } from "./ResponseGrantPanel";
import { SubsystemCollectionGrantPage } from "./SubsystemCollectionGrantPage";
import { t } from "../i18n";
import styles from "./SubsystemAuthorizationPage.module.css";

/**
 * 授权页的四个 tab：**采集面**、**调查面**、**处置**、**任务知识更新**。
 *
 * 前两个是「谁能读这台机器的什么」，第三个是「谁能动这台机器」—— 读与写分成两条轴，
 * 但都是「对某台机器的一次授权决定」，所以收在同一页。
 * 第四个是「已授权的工作按新采集目录对齐」：单机页仍保留逐台更新入口，这里给全机队
 * 一次完成的口子，避免一台台点「更新任务」。
 */
type GrantTab = "collection" | "investigation" | "response" | "task-update";

function parseTab(value: string | null): GrantTab {
  if (value === "investigation") return "investigation";
  if (value === "response") return "response";
  if (value === "task-update" || value === "knowledge") return "task-update";
  return "collection";
}

/**
 * 授权页（tab 壳）。
 *
 * 为什么不把两块合成一张表：采集授权是“按面选主机、批量下发常驻工作”，调查授权是
 * “按面选主机、批量开启调查面” —— 授权动作不同，但入口都收在采集面／调查面。
 */
export function SubsystemAuthorizationPage() {
  const [params, setParams] = useSearchParams();
  const tab: GrantTab = parseTab(params.get("tab"));
  const select = (next: GrantTab) => {
    const merged = new URLSearchParams(params);
    merged.set("tab", next);
    // tab 进 URL：刷新/分享都还能停在同一处。
    setParams(merged, { replace: true });
  };

  return (
    <>
      <nav className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "collection"}
          className={tab === "collection" ? styles.tabActive : styles.tab}
          onClick={() => select("collection")}
        >
          {t("采集面授权", "Collection grants")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "investigation"}
          className={tab === "investigation" ? styles.tabActive : styles.tab}
          onClick={() => select("investigation")}
        >
          {t("调查授权", "Investigation grants")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "response"}
          className={tab === "response" ? styles.tabActive : styles.tab}
          onClick={() => select("response")}
        >
          {t("处置授权", "Disposition grants")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "task-update"}
          className={tab === "task-update" ? styles.tabActive : styles.tab}
          onClick={() => select("task-update")}
        >
          {t("任务知识更新", "Task knowledge updates")}
        </button>
      </nav>
      {tab === "investigation" ? (
        <InvestigationGrantsPanel />
      ) : tab === "response" ? (
        <ResponseGrantPanel />
      ) : tab === "task-update" ? (
        <KnowledgeTaskUpdatePanel />
      ) : (
        <SubsystemCollectionGrantPage />
      )}
    </>
  );
}
