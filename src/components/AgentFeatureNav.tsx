import { Link } from "react-router-dom";
import { t } from "../i18n";
import styles from "./AgentFeatureNav.module.css";

/**
 * 同一台主机下的几个页面（工作状态 / 指标 / 关键服务 / 授权 / 采集目录 / 标签 / 调查 / 处置）。
 *
 * 为什么抽成一个组件：这几页以前各自在标题行里挂三四个「系统采集 →」「采集目录 →」纯文字
 * 链接，条目越加越多、位置各不相同 —— 现场反馈「不成体系、认不出当前在哪一页」
 * （2026-11-03）。抽成同一条 tab 条之后：五页共用一套顺序与措辞（整体性），
 * 当前页高亮并带下划线（辨识度），换页不会换位置。
 *
 * 活动项渲染成 `<span aria-current="page">` 而不是指向自身的链接：当前页再点一次没有意义，
 * 读屏也应该读成「当前位置」。
 */
export type AgentFeatureKey =
  | "metrics"
  | "link"
  | "work"
  | "log-sources"
  | "key-services"
  | "baseline"
  | "labels"
  | "investigations"
  | "response";

/** 顺序 = 从「机器怎么样」到「出事了去查」，与机队列表、Agent 卡片的用词保持同一套短标签。
 *  必须是函数：`t()` 在模块顶层求值一次的话，切语言不会变。 */
function features(): { key: AgentFeatureKey; label: string }[] {
  return [
    // 工作状态（agentd 工作与任务 + 数据面上送 + 身份与证书）：先看它在干什么、通不通。
    { key: "link", label: t("工作状态", "Work status") },
    { key: "metrics", label: t("主机指标", "Host metrics") },
    // 关键服务紧跟主机指标：它回答「这台机器在跑什么」，是主机画像的第一层，
    // 也是「该采什么」的上游事实。
    { key: "key-services", label: t("关键服务", "Key services") },
    // 基线紧跟在主机画像之后：它回答「这台机器应该收敛到什么安全终态」。
    { key: "baseline", label: t("基线", "Baseline") },
    { key: "work", label: t("授权", "Authorization") },
    // 采集目录紧跟授权后面：它是「这台机器额外采什么」的配置面，
    // 与工作清单（平台派了什么）是同一件事的两个人手。
    { key: "log-sources", label: t("采集目录", "Log directories") },
    { key: "labels", label: t("指标标签", "Metric labels") },
    { key: "investigations", label: t("调查", "Investigation") },
    // 处置在最后：调查是"看"，处置是"动"，顺序上跟在调查之后。
    { key: "response", label: t("处置", "Disposition") },
  ];
}

export function AgentFeatureNav({
  agentId,
  active,
}: {
  agentId: string;
  active: AgentFeatureKey;
}) {
  const encoded = encodeURIComponent(agentId);
  return (
    <nav className={styles.nav} aria-label={t("本机页面", "Host pages")}>
      {features().map((feature) =>
        feature.key === active ? (
          <span
            key={feature.key}
            className={`${styles.tab} ${styles.tabActive}`}
            aria-current="page"
          >
            {feature.label}
          </span>
        ) : (
          <Link
            key={feature.key}
            className={styles.tab}
            to={`/agents/${encoded}/${feature.key}`}
          >
            {feature.label}
          </Link>
        ),
      )}
    </nav>
  );
}
