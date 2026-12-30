import { Routes, Route, Navigate, useLocation } from "react-router-dom";

import { AppLayout } from "./components/AppLayout";
import { SubsystemAdminHomePage } from "./components/SubsystemAdminHomePage";
import { SubsystemAgentInstallPage } from "./components/SubsystemAgentInstallPage";
import { SubsystemLinkUpstreamPage } from "./components/SubsystemLinkUpstreamPage";
import { SubsystemGatewayInfoPage } from "./components/SubsystemGatewayInfoPage";
import { SubsystemMaintenanceGrantsPage } from "./components/SubsystemMaintenanceGrantsPage";
import { SubsystemGatewayStatusPage } from "./components/SubsystemGatewayStatusPage";
import { SubsystemLightProbesPage } from "./components/SubsystemLightProbesPage";
import { SubsystemLightAuthorizationsPage } from "./components/SubsystemLightAuthorizationsPage";
import { SubsystemAgentPackageListPage } from "./components/SubsystemAgentPackageListPage";
import { SubsystemAgentPackageAddPage } from "./components/SubsystemAgentPackageAddPage";
import { SubsystemApproverPackagePage } from "./components/SubsystemApproverPackagePage";
import { SubsystemKnowledgePage } from "./components/SubsystemKnowledgePage";
import { SubsystemHarvestPage } from "./components/SubsystemHarvestPage";
import { SubsystemDiscoverySnapshotPage } from "./components/SubsystemDiscoverySnapshotPage";

import { SubsystemAgentHostMetricsPage } from "./components/SubsystemAgentHostMetricsPage";
import { SubsystemAgentMetricsLabelsPage } from "./components/SubsystemAgentMetricsLabelsPage";
import { SubsystemAgentHostPage } from "./components/SubsystemAgentHostPage";
import { SubsystemPipelinePage } from "./components/SubsystemPipelinePage";
import { SubsystemAgentWorkPage } from "./components/SubsystemAgentWorkPage";
import { SubsystemAgentLinkPage } from "./components/SubsystemAgentLinkPage";
import { SubsystemAgentInvestigationsPage } from "./components/SubsystemAgentInvestigationsPage";
import { SubsystemAgentResponsePage } from "./components/SubsystemAgentResponsePage";
import { SubsystemAuthorizationPage } from "./components/SubsystemAuthorizationPage";
import { SubsystemAgentLogsPage } from "./components/SubsystemAgentLogsPage";
import { SubsystemAgentLogSourcesPage } from "./components/SubsystemAgentLogSourcesPage";
import { SubsystemAgentMetricSourcesPage } from "./components/SubsystemAgentMetricSourcesPage";
import { SubsystemAgentCertificatesPage } from "./components/SubsystemAgentCertificatesPage";
import { SubsystemAgentUpgradePage } from "./components/SubsystemAgentUpgradePage";
import { SubsystemAgentUpgradeCreatePage } from "./components/SubsystemAgentUpgradeCreatePage";

import { SubsystemAgentCommandQueuePage } from "./components/SubsystemAgentCommandQueuePage";
import { SubsystemAgentApprovalPage } from "./components/SubsystemAgentApprovalPage";

import { SubsystemAgentUpgradeDetailPage } from "./components/SubsystemAgentUpgradeDetailPage";


import { SubsystemAgentKeyServicesPage } from "./components/SubsystemAgentKeyServicesPage";
import { SubsystemServiceListPage } from "./components/SubsystemServiceListPage";
import { isConsoleProxyMode, consoleSections } from "./consoleMode";
import { navSectionEntry, navSectionOfPath } from "./lib/navigation";

/** 维护授权页只对客户网关管理员开放；中心托管的维护员模式直接回首页。 */
function MaintenanceGrantsRoute() {
  if (isConsoleProxyMode()) return <Navigate to="/" replace />;
  return <SubsystemMaintenanceGrantsPage />;
}

/** 旧采集指南路径重定向到知识库的「采集指南」tab，保留原有的 face / vendor 参数。 */
function CollectionGuideRedirect() {
  const location = useLocation();
  const incoming = new URLSearchParams(location.search);
  const next = new URLSearchParams({ view: "guide" });
  const face = incoming.get("face");
  if (face) next.set("face", face);
  const vendor = incoming.get("vendor");
  if (vendor) next.set("vendor", vendor);
  return <Navigate to={`/knowledge?${next.toString()}`} replace />;
}

export function App() {
  const location = useLocation();
  const sections = consoleSections();
  if (!sections.includes(navSectionOfPath(location.pathname))) {
    return <Navigate to={navSectionEntry(sections[0])} replace />;
  }
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<SubsystemAdminHomePage />} />
        <Route path="/install" element={<SubsystemAgentInstallPage />} />
        <Route path="/gateway-info" element={<SubsystemGatewayInfoPage />} />
        <Route
          path="/maintenance-grants"
          element={<MaintenanceGrantsRoute />}
        />
        <Route path="/gwlinkd" element={<SubsystemGatewayStatusPage />} />
        {/* 灯塔探测：办公灯塔（wist-light-ctrl）的只读控制面状态与探测记录（经网关管理面代理）。 */}
        <Route path="/light-probes" element={<SubsystemLightProbesPage />} />
        <Route
          path="/light-authorizations"
          element={<SubsystemLightAuthorizationsPage />}
        />
        <Route
          path="/install-package"
          element={<SubsystemAgentPackageListPage />}
        />
        <Route
          path="/install-package/add"
          element={<SubsystemAgentPackageAddPage />}
        />
        <Route
          path="/install-package/approver"
          element={<SubsystemApproverPackagePage />}
        />
        <Route path="/knowledge" element={<SubsystemKnowledgePage />} />
        {/* 采集指南已并入知识库页的「采集指南」tab；旧路径保留重定向。 */}
        <Route path="/collection-guide" element={<CollectionGuideRedirect />} />
        <Route path="/kafka-access" element={<CollectionGuideRedirect />} />
        <Route path="/link-upstream" element={<SubsystemLinkUpstreamPage />} />
        {/* 旧入口一律留重定向，外部链接与书签不至于落到 404：
            「Gateway 初始化 / /gateway-init」（与已并入它的 /uplink、/agent-init）已改名
            「网关配置 / /gateway-info」—— 网关对外地址**只读展示**，数据面上送地址与启用开关可改；
            「初始化 Gateway / /init」已改名「链接上级 / /link-upstream」。
            （安装包已从该页拆回独立页 /install-package，见上。）
            （知识库内容是独立页 /knowledge —— 它像安装包一样是「录入 + 切生效」的管理对象。）
            （已去掉的 /control 页落到下方的 `*` → 回首页。）
            （资产清单（/software）已下线：软件资产统一在计算区 field 看，网关不再保留副本。
             书签 / 深链落到下方的 `*` → 回首页。） */}
        <Route
          path="/gateway-init"
          element={<Navigate to="/gateway-info" replace />}
        />
        <Route
          path="/uplink"
          element={<Navigate to="/gateway-info" replace />}
        />
        <Route
          path="/agent-init"
          element={<Navigate to="/gateway-info" replace />}
        />
        <Route
          path="/init"
          element={<Navigate to="/link-upstream" replace />}
        />
        {/* 旧入口保留重定向：/work（机队索引）与 /fleet（Agent 列表）已并入总览；
            /revocations 已并入主机页。 */}
        <Route path="/work" element={<Navigate to="/collection-grants" replace />} />
        <Route path="/fleet" element={<Navigate to="/" replace />} />
        <Route path="/revocations" element={<Navigate to="/" replace />} />
        <Route path="/hosts" element={<SubsystemAgentHostPage />} />
        <Route path="/pipeline" element={<SubsystemPipelinePage />} />
        <Route path="/logs" element={<SubsystemAgentLogsPage />} />

        {/* 服务列表：整个机队识别出的关键服务实例 + 实例级授权（观测菜单）。 */}
        {/* 主机页的「关键服务」回答「这台机器上有什么」；这里回答「机队里有哪些、谁还没授权」。 */}
        <Route path="/key-services" element={<SubsystemServiceListPage />} />
        {/* 云资产采集：宿主 harvest worker + 采集计划 + 手动触发（从 网关配置页抽出来归到采集组）*/}
        <Route path="/harvest" element={<SubsystemHarvestPage />} />
        {/* 发现快照：机器上发现的资产清单（进程 / 端口 / 容器）多久向中心送一次。 */}
        <Route
          path="/discovery-snapshot"
          element={<SubsystemDiscoverySnapshotPage />}
        />
        <Route
          path="/collection-grants"
          element={<SubsystemAuthorizationPage />}
        />
        {/* 旧路径兼容：`/authorization` 指向同一页（书签 / 深链不报错）。 */}
        <Route
          path="/authorization"
          element={<Navigate to="/collection-grants" replace />}
        />
        {/* 客户端证书：每台 Agent 的到期时间 + 「更新证书」（续签后到期时间变化即成功）。 */}
        <Route path="/certificates" element={<SubsystemAgentCertificatesPage />} />
        <Route path="/upgrade" element={<SubsystemAgentUpgradePage />} />
        <Route
          path="/upgrade/new"
          element={<SubsystemAgentUpgradeCreatePage />}
        />

        {/* 任务队列：agentd 待执行 / 执行中 / 已回执的一次性命令（含中心下发）。只读观测面。 */}
        <Route path="/commands" element={<SubsystemAgentCommandQueuePage />} />
        {/* 处置审批：一次「处置」的决策面（投票 / 签发）。审批是下发的**前置**，
            所以它与任务队列相邻但顺序在前。 */}
        <Route path="/approvals" element={<SubsystemAgentApprovalPage />} />

        <Route
          path="/upgrade/:planId"
          element={<SubsystemAgentUpgradeDetailPage />}
        />
        <Route
          path="/agents/:agentId/metrics"
          element={<SubsystemAgentHostMetricsPage />}
        />
        <Route
          path="/agents/:agentId/link"
          element={<SubsystemAgentLinkPage />}
        />
        <Route
          path="/agents/:agentId/labels"
          element={<SubsystemAgentMetricsLabelsPage />}
        />
        <Route
          path="/agents/:agentId/purpose"
          element={<Navigate to="work" replace />}
        />
        <Route
          path="/agents/:agentId/work"
          element={<SubsystemAgentWorkPage />}
        />
        {/* 自定义采集目录（`ApplicationLog` 面）：目录 + 可选后缀，配置即授权。 */}
        <Route
          path="/agents/:agentId/log-sources"
          element={<SubsystemAgentLogSourcesPage />}
        />
        {/* 指标文件来源（通用 FileMetrics / ApplicationMetrics 工作）：文件路径 + 字段映射，配置即下发。 */}
        <Route
          path="/agents/:agentId/metric-sources"
          element={<SubsystemAgentMetricSourcesPage />}
        />
        {/* 单台主机的关键服务（从 DSNAP 识别出的服务实例；可就地批准/忽略）。 */}
        <Route
          path="/agents/:agentId/key-services"
          element={<SubsystemAgentKeyServicesPage />}
        />
        <Route
          path="/agents/:agentId/investigations"
          element={<SubsystemAgentInvestigationsPage />}
        />
        <Route
          path="/agents/:agentId/response"
          element={<SubsystemAgentResponsePage />}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
