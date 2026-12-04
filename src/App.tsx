import { Routes, Route, Navigate } from "react-router-dom";

import { AppLayout } from "./components/AppLayout";
import { SubsystemAdminHomePage } from "./components/SubsystemAdminHomePage";
import { SubsystemAgentInstallPage } from "./components/SubsystemAgentInstallPage";
import { SubsystemLinkUpstreamPage } from "./components/SubsystemLinkUpstreamPage";
import { SubsystemGatewayInfoPage } from "./components/SubsystemGatewayInfoPage";
import { SubsystemGatewayStatusPage } from "./components/SubsystemGatewayStatusPage";
import { SubsystemAgentPackageListPage } from "./components/SubsystemAgentPackageListPage";
import { SubsystemAgentPackageAddPage } from "./components/SubsystemAgentPackageAddPage";
import { SubsystemApproverPackagePage } from "./components/SubsystemApproverPackagePage";
import { SubsystemKnowledgePage } from "./components/SubsystemKnowledgePage";
import { SubsystemHarvestPage } from "./components/SubsystemHarvestPage";
import { SubsystemKafkaAccessPage } from "./components/SubsystemKafkaAccessPage";
import { SubsystemAgentHostMetricsPage } from "./components/SubsystemAgentHostMetricsPage";
import { SubsystemAgentMetricsLabelsPage } from "./components/SubsystemAgentMetricsLabelsPage";
import { SubsystemAgentPurposePage } from "./components/SubsystemAgentPurposePage";
import { SubsystemAgentHostPage } from "./components/SubsystemAgentHostPage";
import { SubsystemPipelinePage } from "./components/SubsystemPipelinePage";
import { SubsystemAgentWorkPage } from "./components/SubsystemAgentWorkPage";
import { SubsystemAgentInvestigationsPage } from "./components/SubsystemAgentInvestigationsPage";
import { SubsystemAgentResponsePage } from "./components/SubsystemAgentResponsePage";
import { SubsystemAuthorizationPage } from "./components/SubsystemAuthorizationPage";
import { SubsystemAgentLogsPage } from "./components/SubsystemAgentLogsPage";
import { SubsystemAgentLogSourcesPage } from "./components/SubsystemAgentLogSourcesPage";
import { SubsystemAgentUpgradePage } from "./components/SubsystemAgentUpgradePage";
import { SubsystemAgentFleetPage } from "./components/SubsystemAgentFleetPage";
import { SubsystemAgentCommandQueuePage } from "./components/SubsystemAgentCommandQueuePage";
import { SubsystemAgentApprovalPage } from "./components/SubsystemAgentApprovalPage";
import { SubsystemAgentRevocationPage } from "./components/SubsystemAgentRevocationPage";
import { SubsystemAgentUpgradeDetailPage } from "./components/SubsystemAgentUpgradeDetailPage";
import { SubsystemWorkListPage } from "./components/SubsystemWorkListPage";
import { SubsystemKeyServicePage } from "./components/SubsystemKeyServicePage";
import { SubsystemAgentKeyServicesPage } from "./components/SubsystemAgentKeyServicesPage";

export function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<SubsystemAdminHomePage />} />
        <Route path="/install" element={<SubsystemAgentInstallPage />} />
        <Route path="/gateway-info" element={<SubsystemGatewayInfoPage />} />
        <Route path="/gwlinkd" element={<SubsystemGatewayStatusPage />} />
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
        <Route
          path="/collection-guide"
          element={<SubsystemKafkaAccessPage />}
        />
        {/* 旧路径兼容：`/kafka-access` 改名前后都在用（书签 / 外部链接）。 */}
        <Route
          path="/kafka-access"
          element={<Navigate to="/collection-guide" replace />}
        />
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
        <Route path="/hosts" element={<SubsystemAgentHostPage />} />
        <Route path="/pipeline" element={<SubsystemPipelinePage />} />
        <Route path="/logs" element={<SubsystemAgentLogsPage />} />
        <Route path="/work" element={<SubsystemWorkListPage />} />
        {/* 关键服务：从发现快照识别出的服务实例 + 待授权候选 + 预授权策略。 */}
        <Route path="/key-services" element={<SubsystemKeyServicePage />} />
        {/* 云资产采集：宿主 harvest worker + 采集计划 + 手动触发（从 网关配置页抽出来归到采集组）*/}
        <Route path="/harvest" element={<SubsystemHarvestPage />} />
        <Route
          path="/collection-grants"
          element={<SubsystemAuthorizationPage />}
        />
        {/* 旧路径兼容：`/authorization` 指向同一页（书签 / 深链不报错）。 */}
        <Route
          path="/authorization"
          element={<Navigate to="/collection-grants" replace />}
        />
        <Route path="/upgrade" element={<SubsystemAgentUpgradePage />} />
        <Route path="/fleet" element={<SubsystemAgentFleetPage />} />
        {/* 任务队列：agentd 待执行 / 执行中 / 已回执的一次性命令（含中心下发）。只读观测面。 */}
        <Route path="/commands" element={<SubsystemAgentCommandQueuePage />} />
        {/* 处置审批：一次「处置」的决策面（投票 / 签发）。审批是下发的**前置**，
            所以它与任务队列相邻但顺序在前。 */}
        <Route path="/approvals" element={<SubsystemAgentApprovalPage />} />
        <Route path="/revocations" element={<SubsystemAgentRevocationPage />} />
        <Route
          path="/upgrade/:planId"
          element={<SubsystemAgentUpgradeDetailPage />}
        />
        <Route
          path="/agents/:agentId/metrics"
          element={<SubsystemAgentHostMetricsPage />}
        />
        <Route
          path="/agents/:agentId/labels"
          element={<SubsystemAgentMetricsLabelsPage />}
        />
        <Route
          path="/agents/:agentId/purpose"
          element={<SubsystemAgentPurposePage />}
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
