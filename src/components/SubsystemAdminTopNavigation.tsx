import { NavLink, useLocation } from "react-router-dom";
import { centerReturnPath, consoleSections } from "../consoleMode";
import { t } from "../i18n";
import {
  navSectionLabel,
  navSectionOfPath,
  type NavSection,
} from "../lib/navigation";
import { SubsystemVersionFooter } from "./SubsystemVersionFooter";
import styles from "./SubsystemAdminTopNavigation.module.css";

interface SubsystemAdminTopNavigationProps {
  children?: React.ReactNode;
}

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

function IconOverview() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <rect
        x="1.6"
        y="1.6"
        width="5.2"
        height="5.2"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <rect
        x="9.2"
        y="1.6"
        width="5.2"
        height="5.2"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <rect
        x="1.6"
        y="9.2"
        width="5.2"
        height="5.2"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <rect
        x="9.2"
        y="9.2"
        width="5.2"
        height="5.2"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

function IconHost() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <rect
        x="1.8"
        y="2.4"
        width="12.4"
        height="4.6"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <rect
        x="1.8"
        y="9"
        width="12.4"
        height="4.6"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <circle cx="4.6" cy="4.7" r="0.9" fill="currentColor" />
      <circle cx="4.6" cy="11.3" r="0.9" fill="currentColor" />
    </svg>
  );
}

function IconService() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="3.2" cy="3.5" r="1.1" fill="currentColor" />
      <circle cx="3.2" cy="8" r="1.1" fill="currentColor" />
      <circle cx="3.2" cy="12.5" r="1.1" fill="currentColor" />
      <path
        d="M6.4 3.5h7.4M6.4 8h7.4M6.4 12.5h7.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconPipeline() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle
        cx="3.4"
        cy="8"
        r="1.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M5.1 8h2.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <circle
        cx="9.2"
        cy="4.4"
        r="1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <circle
        cx="9.2"
        cy="11.6"
        r="1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M7.2 8 9.2 5.6M7.2 8l2 2.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M10.7 4.4h2.2M10.7 11.6h2.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * 链接上级：本机向上接入上级控制中心 —— 上面那圈是**上级侧的插槽**（开口朝下），
 * 下面实心圆点是本网关，中间一截须把两者接上。
 *
 * 为什么不用箭头：运维组已有「Agent 升级 ↑」与「安装 Agent ↓」，
 * 再加一支向上的箭头，三项在 15px 下会读成同一个东西。所以这里只留「凹槽 + 节点」
 * （2026-09-26 先试过带箭头的版本，就是被这条否掉的，见产物目录里的候选对照图）。
 * 此前用的电源符号（IconInit）是历史遗留：那图形的语义是「通电/开关」，
 * 与本页「把网关挂到上级」是两件事。
 */
function IconLinkUpstream() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M3.3 7V4.2a1.6 1.6 0 0 1 1.6-1.6h6.2a1.6 1.6 0 0 1 1.6 1.6V7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M8 9.6V7.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="8" cy="11.6" r="1.9" fill="currentColor" />
    </svg>
  );
}

function IconInstall() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M8 1.8v7.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M4.9 6.4 8 9.5l3.1-3.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.6 12.6h10.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}


/** 网关信息：齿轮 —— 网关侧两项（网关对外地址 / 数据面上送目标）的归口。 */
function IconGatewayInfo() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="5.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <circle
        cx="8"
        cy="8"
        r="2.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M8 1.2v1.8M8 13v1.8M1.2 8h1.8M13 8h1.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 安装包：包裹 / 箱子外形 —— 网关包目录里的安装制品。 */
function IconPackage() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M2 5.1 8 2.2l6 2.9v5.8L8 13.8 2 10.9Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M2 5.1 8 8l6-2.9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M8 8v5.8" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/** 采集日志：日志文件外形 —— 数据面（wparse）输出文件的 tail -f。 */
function IconLogs() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <rect
        x="2.6"
        y="1.8"
        width="10.8"
        height="12.4"
        rx="1.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M5.4 5.2h5.2M5.4 8h5.2M5.4 10.8h3.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Agent 升级：向上的箭头 + 底托 —— 把机器上的 agentd 升到更高版本。 */
function IconUpgrade() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M8 12.4V3.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M4.7 6.7 8 3.4l3.3 3.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3 14.2h10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}


function IconGrant() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M8 1.9 13.4 4v4.1c0 3.2-2.2 5.7-5.4 6.9-3.2-1.2-5.4-3.7-5.4-6.9V4Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="m5.7 7.8 1.6 1.6 3.1-3.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 发现快照：同心扫描波纹 —— 机器上发现的资产清单定期上报。 */
function IconSnapshot() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle cx="8" cy="8" r="1.4" fill="currentColor" />
      <circle
        cx="8"
        cy="8"
        r="4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeDasharray="2.4 2.2"
      />
      <path
        d="M2.2 8a5.8 5.8 0 0 1 11.6 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 授权：钥匙 —— 灯塔测试许可（当前 / 历史）。 */
function IconAuthorization() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle
        cx="5.2"
        cy="8"
        r="2.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M7.6 8h6.8M11.4 8v2.2M13.6 8v1.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 灯塔探测：灯塔外形 + 光束 —— 暴露面实测记录的观测入口。 */
function IconLighthouse() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M6.4 13.6 5.2 6.4h5.6l-1.2 7.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M5.6 6.4V4.4h4.8v2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M8 2.6V1.6M4.4 3.4 3.7 2.7M11.6 3.4l.7-.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 任务队列：一叠带勾的条目 —— agentd 要执行的一队命令（含中心下发）。 */
function IconQueue() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M2.4 3.6h2.2M2.4 8h2.2M2.4 12.4h2.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M6.6 3.6h7M6.6 8h7M6.6 12.4h4.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}




function IconHarvest() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M4.6 11.4a2.6 2.6 0 0 1-.3-5.18 3.6 3.6 0 0 1 6.9.6 2.9 2.9 0 0 1 .2 5.78"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 13.4V9.6m0 0L6.7 10.9M8 9.6l1.3 1.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconKnowledge() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M8 3.5C6.6 2.6 4.6 2.5 2.6 3v9.4c2-.5 4-.4 5.4.5 1.4-.9 3.4-1 5.4-.5V3c-2-.5-4-.4-5.4.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M8 3.5v9.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

function IconGwlinkd() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M6.6 9.4 9.4 6.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M6 10.5 4.9 11.6a2.2 2.2 0 0 1-3.1-3.1L3 7.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M10 5.5 11.1 4.4a2.2 2.2 0 0 1 3.1 3.1L13 8.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 处置审批：一份带勾选的单子 —— 批的是「这一份」计划。 */
function IconApproval() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <path
        d="M3.4 1.9h6.2l3 3v9.2H3.4z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M9.6 1.9v3h3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="m5.4 9.6 1.5 1.5 2.9-3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 客户端证书：一张带绶带的证书印章。 */
function IconCertificate() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <circle
        cx="8"
        cy="6.2"
        r="3.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M6 9.2 5 14l3-1.6L11 14l-1-4.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 二级导航（左侧）：按顶部三档分类（`agentd` / `灯塔` / `节点`）分组，只展示当前分类的条目。
 *
 * **必须是函数**：写成模块级常量的话 `t()` 只在导入时求值一次，切语言不会变 ——
 * 全站文案都守这条（渲染期求值，见 `src/i18n/index.ts`）。
 */
function navItemsBySection(): Record<NavSection, NavItem[]> {
  return {
    agentd: [
      {
        to: "/",
        label: t("Agent 总览", "Agent overview"),
        icon: <IconOverview />,
        end: true,
      },
      {
        to: "/hosts",
        label: t("主机指标", "Host metrics"),
        icon: <IconHost />,
      },
      {
        // 跨主机的服务实例清单：主机页回答「这台机器上有什么」，这里回答「机队里有哪些」。
        to: "/key-services",
        label: t("服务列表", "Service list"),
        icon: <IconService />,
      },
      // 发现快照：资产清单（进程 / 端口 / 容器）的上送周期，全局 + 单机覆盖。
      {
        to: "/discovery-snapshot",
        label: t("发现快照", "Discovery snapshot"),
        icon: <IconSnapshot />,
      },
      // 资产清单（/software）已下线：软件资产统一在计算区 field 看，
      // 网关不再保留「按机器/按软件」的副本（两套口径迟早漂）。
      // 数据面（wparse）的吞吐与规则；不叫「数据采集」，免得和「采集」组撞词。
      {
        to: "/pipeline",
        label: t("数据链路", "Data pipeline"),
        icon: <IconPipeline />,
      },
      // agentd 的采集日志：读的是"采下来/没采下来"的证据，属于观测而非配置动作。
      {
        to: "/logs",
        label: t("日志观测", "Log observation"),
        icon: <IconLogs />,
      },
      // 任务队列：机器身上正在发生什么（待执行 / 执行中 / 已回执）—— 也是观测。
      {
        to: "/commands",
        label: t("任务队列", "Command queue"),
        icon: <IconQueue />,
      },
      // 采集与机器生命周期合在 agentd：按使用频率从高到低排。
      {
        to: "/collection-grants",
        label: t("工作授权", "Work grants"),
        icon: <IconGrant />,
      },
      {
        to: "/install",
        label: t("安装 Agent", "Install agent"),
        icon: <IconInstall />,
      },
      {
        to: "/upgrade",
        label: t("Agent 升级", "Agent upgrade"),
        icon: <IconUpgrade />,
      },
      // 客户端证书：到期时间 + 「更新证书」（验证续期是否成功）。
      {
        to: "/certificates",
        label: t("客户端证书", "Client certificates"),
        icon: <IconCertificate />,
      },
      // 云资产采集：宿主 harvest worker 拉取采集计划、手动触发与记录。
      {
        to: "/harvest",
        label: t("云资产采集", "Cloud asset harvest"),
        icon: <IconHarvest />,
      },
      // 审批是下发的**前置**：先批、再签发、然后才排进任务队列。
      {
        to: "/approvals",
        label: t("处置审批", "Disposition approvals"),
        icon: <IconApproval />,
      },
      {
        to: "/knowledge",
        label: t("知识库", "Knowledge base"),
        icon: <IconKnowledge />,
      },
    ],
    lighthouse: [
      // 灯塔探测：随本栈集成的办公灯塔（wist-light-ctrl）的只读控制面状态与探测记录。
      {
        to: "/light-probes",
        label: t("灯塔探测", "Lighthouse probes"),
        icon: <IconLighthouse />,
      },
      // 授权：当前有效授权 + 最近 20 条历史授权（测试许可账本）。
      {
        to: "/light-authorizations",
        label: t("授权", "Authorizations"),
        icon: <IconAuthorization />,
      },
    ],
    node: [
      {
        to: "/gwlinkd",
        label: t("节点状态", "Node status"),
        icon: <IconGwlinkd />,
      },
      {
        to: "/gateway-info",
        label: t("节点配置", "Node config"),
        icon: <IconGatewayInfo />,
      },
      {
        to: "/link-upstream",
        label: t("链接上级", "Link upstream"),
        icon: <IconLinkUpstream />,
      },
      // 安装包是网关**托管并分发**的制品（网关读 /packages、按 /packages/<文件名> 登记来源），
      // 放在节点组更贴合它实际的职责；机器侧只管“装/升/剔”。
      {
        to: "/install-package",
        label: t("制品管理", "Artifact management"),
        icon: <IconPackage />,
      },
    ],
  };
}

export function SubsystemAdminTopNavigation({
  children,
}: SubsystemAdminTopNavigationProps) {
  const returnPath = centerReturnPath();
  const { pathname } = useLocation();
  const allowedSections = consoleSections();
  const section = navSectionOfPath(pathname);
  const activeSection = allowedSections.includes(section)
    ? section
    : allowedSections[0];
  const items = navItemsBySection()[activeSection];
  return (
    <aside className={styles.container}>
      {children ?? (
        <>
          {returnPath ? (
            <a
              className={styles.backToCenter}
              href={returnPath}
              title={t("返回中心网关详情页", "Back to the gateway detail page in center")}
            >
              ← {t("返回中心", "Back to center")}
            </a>
          ) : null}
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              <svg viewBox="0 0 20 20" width="17" height="17">
                <path
                  d="M10 2.4 17 6.2v7.6L10 17.6 3 13.8V6.2Z"
                  fill="none"
                  stroke="#fff"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                <circle cx="10" cy="10" r="2.1" fill="#fff" />
              </svg>
            </span>
            <span className={styles.brandCopy}>
              <span className={styles.brandText}>WarpGateway</span>
              <span className={styles.brandSub}>
                {t("主机与 Agent 管理台", "Host & Agent console")}
              </span>
            </span>
          </div>

          <nav
            className={styles.links}
            aria-label={t("主导航", "Main navigation")}
          >
            <div className={styles.navGroup}>
              <span className={styles.navLabel}>{navSectionLabel(activeSection)}</span>
              {items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    isActive ? `${styles.link} ${styles.active}` : styles.link
                  }
                >
                  <span className={styles.linkIcon}>{item.icon}</span>
                  {item.label}
                </NavLink>
              ))}
            </div>
          </nav>

          <SubsystemVersionFooter />
        </>
      )}
    </aside>
  );
}
