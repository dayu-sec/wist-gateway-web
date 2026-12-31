import type {
  AgentClassification,
  AgentFactSummary,
  AgentLogRecord,
  AgentLogsView,
  AgentCollectionReasonView,
  AgentLocalOneShotWorkView,
  AgentLocalStandingWorkView,
  AgentLocalCollectionView,
  AgentLocalTaskView,
  AgentLocalWorkView,
  AgentPurposeView,
  AgentWorkView,
  ContentCatalogView,
  ContentFamilyView,
  ContentTemplateView,
  ContentUnitSourceView,
  ContentUnitView,
  ContainerFilters,
  GrantOrigin,
  FamilyReadinessView,
  MachineClass,
  OneShotWork,
  PurposeSignal,
  PurposeSuggestion,
  RolloutPhaseView,
  RolloutPlanDetailView,
  RolloutPlanEntryView,
  RolloutPlanView,
  SelectionBasisView,
  SpecOrigin,
  StandingWork,
  StandingWorkStatus,
  WorkAck,
  WorkKind,
  WorkReceipt,
  WorkResult,
  WorkSpec,
  WorkSpecSource,
} from "../types";
import { t } from "../i18n";
import {
  centerAdminToken,
  isConsoleProxyMode,
  resolveApiPath,
} from "../consoleMode";
import {
  AdminApiError as ApiError,
  createAdminAuth,
  isRateLimitedError,
  isUnauthorizedError,
  readAdminApiError,
} from "@dayu-sec/wist-web-core/auth";
import { clearHubSessionConfig } from "../lib/hubSession";

/**
 * Agent **实际生效**的数据面上送状态（`GET /api/v1/admin/agents/{agent_id}/runtime-status`
 * 的 `uplink_state`）。它与网关下发的「数据面上送授权」是一对：一个说「要它怎样」，
 * 一个说「它实际成了怎样」。
 *
 * 为什么页面需要它：**待命与故障别处长得一样** —— 两种情况都没数据。`enabled` 说开关、
 * `source` 说这份状态是谁定的（控制面 / 本机）、`outputWriteFailing` 说「启用了但发不出去」。
 * `null` = 这台 agent 还没上报过（旧版本 agentd 不发这个字段）。
 */
export interface AgentUplinkStateView {
  /** 生效总闸：false = 待命（不采集、不上送）。 */
  enabled: boolean;
  /** 生效输出类型：`tcp`（上送数据面）| `file`（写本机文件，不是上送）。 */
  kind: string;
  /** 生效目标（`tcp` 且有目标时）；null = 本机文件输出，或 tcp 但没目标。 */
  target: string | null;
  /** 这份状态的来源：`grant`（控制面下发）| `local`（未下发，用本机配置）。 */
  source: string;
  /** 最近的出口写失败是否**尚未恢复**（细节在 agentd 日志：目标与原因）。 */
  outputWriteFailing: boolean;
}

export interface AgentRuntimeStatusView {
  agentId: string;
  instanceId: string;
  version: string;
  status: "online" | "offline";
  health: "healthy" | "degraded" | "unhealthy";
  /** 机器名 / `nodeId` / 网卡地址：注册表里「这是哪台机器」的展示依据。 */
  nodeId: string;
  hostname: string;
  ipAddresses: string[];
  lastSeenAt: string;
  /** agent 实际生效的数据面上送状态；null = 还没上报过（旧版本 agentd 不发）。 */
  uplinkState: AgentUplinkStateView | null;
  /** agent 上报的客户端证书状态（mTLS）；null = 还没上报过 / 没证书。 */
  certificateStatus: AgentCertificateStatusView | null;
  /** 是否在**拒绝名单**内（被吊销）。true 时它的任何凭据路径都会被 401 `certificate_revoked`。 */
  revoked: boolean;
}

/**
 * agent 上报的**客户端证书状态**（`runtime-status` 的 `certificate_status`，§5.5）。
 *
 * 为什么只有本机能报：服务端在**握手期**就验完证书，过期证书根本进不来，所以
 * 「还剩多久 / 是不是该续了」只能由 agent 自己读 `notAfter` 上报。`null` = 还没报过 / 没证书。
 */
export interface AgentCertificateStatusView {
  /** 证书到期时间（RFC3339）。 */
  notAfter: string;
  /** 距到期的剩余秒数（agent 本地判定）。 */
  remainingSeconds: number;
  /** `valid` | `renew_due`（落在 30 天续期窗内）| `expired`。 */
  state: string;
  /** agent 本机**最近一次续签判定**（§5.5）；null = 老版本 agentd 没报过。 */
  lastRenewal: AgentCredentialRenewalView | null;
}

/**
 * agent 本机**最近一次续签判定**（`certificate_status.last_renewal`，§5.5）。
 *
 * 与 agentd 本地台账 `identity/renewal.json` 同口径：agentd 原样带上来，网关只存/展示。
 */
export interface AgentCredentialRenewalView {
  /** `not_due` / `renewed` / `failed` / `needs_reinstall` / `revoked`。 */
  outcome: string;
  /** 本次判定时刻（RFC3339）。 */
  checkedAt: string;
  /** 人读细节（失败原因 / 续到了什么时候…）；无内容时为空串。 */
  detail: string;
  /** 续签后证书的到期时刻（RFC3339）；无证书时为空串。 */
  notAfter: string;
}

/**
 * 拒绝名单（吊销状态表，§5.6）里的一条：按 `agent_id` 拒绝，续签、重签都还是同一个 id。
 *
 * 对应模型 `Agent.Certificate.AgentCertificateDenylistEntry`（字段与模型一致）。
 */
export interface AgentRevocationView {
  /** 代理主键（`denylist-<agent_id>`）。 */
  entryId: string;
  agentId: string;
  /** 吊销原因（人工填写，可空串）。 */
  reasonCode: string;
  /** 谁吊销的（管理面录入，可空串）。 */
  deniedBy: string;
  /** 加入名单的时刻（RFC3339）。 */
  deniedAt: string;
  /** GC 水位（RFC3339）：条目保留到被吊销证书的自然过期时间为止。 */
  retainUntil: string;
}

/**
 * **已注册** Agent 的一条（`GET /api/v1/admin/agents` = `list_agents`）。
 *
 * 为什么单独有它：机队索引页（升级 / 采集工作）要的是「**注册表里的机器**」，而不是
 * 「有主机指标的机器」—— 后者会把待命/新装的 Agent 漏掉（它们不上送指标），于是那些机器
 * 在页面上彻底不可见。
 */
export interface AgentListEntryView {
  agentId: string;
  instanceId: string;
  nodeId: string;
  hostname: string;
  /** 机器级网卡地址（形如 `en0 192.168.1.5/24`）；空数组 = 还没上报过。 */
  ipAddresses: string[];
  version: string;
  status: string;
  health: string;
}

export interface AgentOverviewMetrics {
  totalAgents: number;
  onlineAgents: number;
  unhealthyAgents: number;
  lastSeenLagSeconds: number;
}

export interface AgentMetricSample {
  at: string;
  memoryBytes?: number;
  /**
   * 单核口径的进程 CPU 占比（100% = 占满一个核，可能 > 100）。
   * 只统计 agent 进程自身，不代表整机负载。
   */
  cpuPercent?: number;
  /**
   * 整机口径的 CPU 占比（0..100），由网关按「单核占比 ÷ 逻辑核数」派生。
   * 缺省表示后端没测到，页面应当显示「—」而不是 0。
   */
  cpuPercentOfMachine?: number;
  /** agent 所在机器的逻辑核数；缺省表示后端没上报。 */
  cpuCores?: number;
  adminLatencyMs?: number;
}

export interface RecentOnlineRegisteredAgent {
  agentId: string;
  instanceId: string;
  /** 机器名：卡片主标题；老网关可能为空，页面回落到 agentId。 */
  hostname: string;
  /** 机器级最近一次已知网卡地址；老网关可能为空。 */
  ipAddresses: string[];
  version: string;
  registeredAt: string;
  onlineSince: string;
  onlineDurationSeconds: number;
  source: "real" | "example";
  memoryBytes?: number;
  /**
   * 单核口径的进程 CPU 占比（100% = 占满一个核，可能 > 100）。
   * 只统计 agent 进程自身，**不是**整机 CPU。
   */
  cpuPercent?: number;
  /**
   * 整机口径的 CPU 占比（0..100），由网关按「单核占比 ÷ 逻辑核数」派生。
   * 缺省表示后端没测到，页面显示「—」而不是 0。
   */
  cpuPercentOfMachine?: number;
  /** agent 所在机器的逻辑核数；缺省表示后端没上报。 */
  cpuCores?: number;
  adminLatencyMs?: number;
  metricsHistory?: AgentMetricSample[];
  /** agentd 自观测的补充读数；老网关没有这个键时各项都是「不知道」。 */
  selfObservation: AgentSelfObservationView;
}

/** 采集记账的一项：`targetKind × outcome` 的目标数（最近一批）。 */
export interface AgentCollectTargetCountView {
  /** `host` / `process` / `container`。 */
  targetKind: string;
  /** `succeeded` / `failed` / `dropped`。 */
  outcome: string;
  count: number;
}

/**
 * agentd 自观测里**不进趋势图**的三项补充读数。
 *
 * 缺省含义各不相同，页面不能一律当 0：
 * - `uplinkMetricsFailed*` / `collectTargets` 来自 VictoriaMetrics，`undefined` / 空 =
 *   VM 里没有这条序列（老版本 agentd，或没配 VM）；
 * - 采集记账里计数为 0 的项 agentd **不上送**，所以「没有 dropped 这一项」= 最近没有丢弃；
 * - `discoveryPolicyVersion` 来自注册表上报，与「发现」页的 `applied_policy_version`
 *   同一个字段；`undefined` = 这台 agent 还没拿到策略表。
 */
export interface AgentSelfObservationView {
  /** 进程生命周期内「指标帧上送失败」累计（counter，agentd 重启归零）。 */
  uplinkMetricsFailedTotal?: number;
  /** 上面那个计数器最近 1 小时内的增量 —— 只有它该进「需要关注」。 */
  uplinkMetricsFailedIncrease?: number;
  collectTargets: AgentCollectTargetCountView[];
  discoveryPolicyVersion?: number;
  /**
   * FLOW（主机流记录）的投递账。
   *
   * `undefined` = 这台没在采流（没授权 / 文件输出）或网关读不到 VM；
   * `pending*` 的 `undefined` 是「没这条序列」，`0` 是「队列真的空了」—— 页面要分开显示。
   */
  flowDelivery?: AgentFlowDeliveryView;
}

/**
 * FLOW 投递的四个增量 + 三个队列状态量。
 *
 * 不变量（同一时刻）：`collected = sent + pending + dropped`。重发只在 `pending → sent`
 * 移动，**不进** `collected` —— 重发不会把「丢了多少」算成负值。
 */
export interface AgentFlowDeliveryView {
  /** 最近 1 小时采集到的记录条数（增量，重发不入账）。 */
  collectedIncrease: number;
  /** 最近 1 小时真正送出去的条数（含重发成功）。 */
  sentIncrease: number;
  /** 其中靠**重发**救回来的条数。 */
  retriedIncrease: number;
  /** 最近 1 小时**最终丢弃**的条数（溢出 + 过期 + 写了一半）。 */
  droppedIncrease: number;
  /** 此刻待发队列里的条数；`0` = 已排空。 */
  pendingRecords?: number;
  pendingBytes?: number;
  /** 最老一条等了多久（秒）：逼近下游回看窗口时，重发已经没有意义。 */
  pendingOldestAgeSeconds?: number;
}

export interface AgentOverview {
  metrics: AgentOverviewMetrics;
  recentOnlineAgents: RecentOnlineRegisteredAgent[];
  abnormalAgents: AgentRuntimeStatusView[];
}

export interface AgentHostMetrics {
  agentId: string;
  /** 机器身份（来自注册表 join，数据面 VM 无这些标签）；缺画像时为空串 / 空数组。 */
  nodeId: string;
  hostname: string;
  ipAddresses: string[];
  loadAverage1m?: number;
  loadAverage5m?: number;
  loadAverage15m?: number;
  /** 整机 CPU 使用率（0–100）；Windows 无负载均值时页面用它。 */
  cpuUsagePercent?: number;
  uptimeSeconds?: number;
  memoryTotalKb?: number;
  memoryAvailableKb?: number;
  diskUsagePercent?: number;
  diskTotalKb?: number;
  diskAvailableKb?: number;
  /** 逐挂载点容量；旧网关不返回时为空。 */
  filesystems?: AgentFilesystemMetrics[];
  history?: AgentHostMetricsHistory;
}

export interface AgentFilesystemMetrics {
  mount: string;
  fstype?: string;
  usagePercent?: number;
  totalKb?: number;
  availableKb?: number;
}

export interface AgentHostMetricsHistory {
  loadAverage1m: [number, number][];
  loadAverage5m: [number, number][];
  loadAverage15m: [number, number][];
  cpuUsagePercent: [number, number][];
  memoryTotalKb: [number, number][];
  memoryAvailableKb: [number, number][];
  diskUsagePercent: [number, number][];
}

export interface AgentHostMetricsSummary {
  agentId: string;
  /** 机器身份，口径与 AgentHostMetrics 一致：注册表 join 而来，缺画像时为空。 */
  nodeId: string;
  hostname: string;
  ipAddresses: string[];
  loadAverage1m?: number;
  /** 整机 CPU 使用率（0–100）；Windows 无负载均值时列表用它。 */
  cpuUsagePercent?: number;
  memoryTotalKb?: number;
  memoryAvailableKb?: number;
  diskUsagePercent?: number;
  /** 当前最紧张的挂载点使用率；旧网关不返回。 */
  maxFilesystemUsagePercent?: number;
  /** 当前最紧张的挂载点路径；与百分比成对返回。 */
  maxFilesystemUsageMount?: string;
}

export interface AgentInstallCode {
    x86LinuxInstallCode: string;
    armLinuxInstallCode: string;
    macosInstallCode: string;
    /**
     * Windows 安装命令（PowerShell，网关的纯追加字段 `windows_install_code`）。
     *
     * 旧网关没有这个字段时为 `undefined`：页面仍显示 Windows 栏，但只能提示
     * 「暂无安装代码」，不能自己拼一条网关不认的命令。
     */
    windowsInstallCode?: string;
    bootstrapEnrollmentToken: string;
  /**
   * 引导包（也就是这张 token）的到期时间（RFC3339）。
   *
   * 旧网关不返回 `bootstrap_bundle`，此时为 `undefined` —— 页面不能自己按常量编一个窗口，
   * 真实有效期以网关为准（批量安装页的倒计时要读它）。
   */
  expiresAt?: string;
  /**
   * 批量码最多可注册的台数（仅批量接口返回，网关配置值）。
   *
   * 到上限后再拿这张码注册会被拒，且拒绝口径与其它 token 失败一致（不区分原因），
   * 所以页面必须把上限先告诉运维。旧网关不返回时为 `undefined`（不编数字）。
   */
  maxUses?: number;
}

/**
 * 批量安装码策略（管理面设置，`GET /api/v1/admin/agent/install-policy`）。
 *
 * `source=config` 表示管理面没设置过，生效值是部署配置的 `[agent] batch_bootstrap_*`。
 * `limits` 是允许上限（后端下发，页面不另写一份）。
 */
export interface AgentInstallPolicyView {
  batchTtlSeconds: number;
  batchMaxUses: number;
  source: string;
  updatedBy: string;
  updatedAt: string | null;
  limits: {
    batchTtlSeconds: number;
    batchMaxUses: number;
  };
}

export interface SetAgentInstallPolicyCommand {
  batchTtlSeconds: number;
  batchMaxUses: number;
  requestedBy?: string;
}

/**
 * 网关分发的 Agent 安装包地址（管理面设置）。
 *
 * `packageSha256` / `updatedAt` 为 null 表示从未在管理面添加过。地址仍会返回（网关自己的
 * 分端点，与当前生效值无关，便于页面直接展示）；但**没有添加过就没有可用包**。
 */
export interface AgentInstallPackagePlatform {
  /** 目标平台（target-triple，如 `aarch64-apple-darwin`）。 */
  platform: string;
  packageUrl: string;
  packageSha256: string | null;
  updatedBy: string;
  updatedAt: string | null;
}

export interface AgentInstallPackage {
  /** 已录入的平台安装包（每平台一行；空 = 还没添加过）。 */
  packages: AgentInstallPackagePlatform[];
}

export interface SetAgentInstallPackageArtifact {
  platform: string;
  packageUrl: string;
  /** 期望摘要（sha256，可带 `sha256:` 前缀）：网关拿块字节核对，不符即拒。 */
  packageSha256: string;
}

export interface SetAgentInstallPackageCommand {
  /** 多平台：一次提交各平台一份（缺任一都会被网关整体拒绝）。 */
  artifacts: SetAgentInstallPackageArtifact[];
  requestedBy?: string;
  /** wist-hub 访问令牌（可选，不落库）：解析/取包用 Hub 稳定链接时带上；缺省用网关 [hub] token。 */
  hubToken?: string;
  /** wist-hub 基地址（可选，不落库）：缺省用网关 [hub] base_url。 */
  hubBaseUrl?: string;
}

/** GitHub Release 里的一个资产（含平台槽位与 sha256）。 */
export interface ResolvedGitHubAsset {
  name: string;
  artifactUrl: string;
  sha256: string | null;
  platform: string | null;
}

export interface ResolvedGitHubRelease {
  version: string;
  assets: ResolvedGitHubAsset[];
}

/**
 * Agent 的数据面上送目标（生效值）。
 *
 * Agent 通过 TCP 把采集到的日志与指标上送到数据面的 `host:port`。
 * 它现在是**运行期**的目标：网关在 `uplink:poll` 上现算上送授权（是否启用 + 目标），
 * 所以改一次对**已在网**的 Agent 下一个 poll（≤30s）就生效，不需要重装。
 *
 * 目标有两级来源（见网关的 `effective_agent_uplink`）：
 * ① 管理面设过 → 用它（用于“数据面不在网关本机”的部署）；
 * ② 没设过 → 按部署配置派生：与网关对外地址同域 + 数据面端口（一台机器、一个域名）。
 *   此时 `updatedAt` 为 null —— 页面据此显示「来自部署配置」。
 *
 * 是否启用由两道**并集**决定（见网关 `build_agent_uplink_grant`）：
 * ① 该 Agent 有生效工作（派工即启用、撤回即待命）；
 * ② 部署级 `enabled` 开关打开 —— 它回答「这套网关现在收不收数据面数据」，与「这台干什么活」
 *    正交。新装的机器没有活，光靠 ① 会永远待命（注册成功却什么也干不了）。
 * 还有目标（两种来源都算）才能真启用；否则 Agent 待命
 * （不采集日志、也不向数据面上送；但事实摘要仍上报，见待命语义）。
 *
 * `updatedAt` 为 null = 不是管理面录入的值（`host` 可能是派生值）；
 * `host` 为空串才是真的没有目标（连派生都派不出）。
 */
export interface AgentUplink {
  settingId: string;
  host: string;
  port: number;
  /** 部署级启用开关的生效值（见上面的 ②）。 */
  enabled: boolean;
  /**
   * `enabled` 是不是管理面**录入**的（而不是派生的默认 `false`）。
   *
   * 为什么与 `enabled` 分开：页面要能区分「从未录入过」与「录入过一次、开着/关着」。
   * 与 `updatedAt` 同口径（同一个设置行的更新时刻）。
   */
  enabledConfigured: boolean;
  updatedBy: string;
  updatedAt: string | null;
}

export interface SetAgentUplinkCommand {
  host: string;
  port: number;
  /**
   * 部署级启用开关。**必填**：表单总是显式给出当前值。
   *
   * 后端对缺失值是「按 false 处理」（兼容老前端），所以这里不能依赖它 ——
   * 编辑地址时把开关忘了带上去，会被读成「关掉」而不是「不动」。
   */
  enabled: boolean;
  requestedBy?: string;
}

/**
 * 网关对外地址（管理面设置）：控制平台对 Agent **宣告**的地址。
 *
 * 它是「新装 Agent 会连到哪」的唯一来源 —— 渲染成初始配置里的
 * `[control_plane] endpoint`，同时是安装命令 / install.sh / 安装包分发 URL 的基址。
 * 之所以要能从管理面改：配置文件里的 `server.public_base_url` 是启动期值，而对外入口
 * （域名、端口、反代）常由部署侧决定并会随后调整；拿内部地址当 agent 的默认控制面
 * 地址，装出来的 agent 必然连不上。
 *
 * `updatedAt` 为 null 表示管理面从未设置过，此时网关实际用的是配置文件里的值，
 * 也就是 `fallbackUrl`。界面要显示「当前生效地址」，不能只显示一个空值。
 */
export interface AgentAdvertiseUrl {
  settingId: string;
  /** 管理面设置值；未设置时为空串。 */
  url: string;
  /** 未设置时网关**实际**使用的基址（配置文件值）。 */
  fallbackUrl: string;
  updatedBy: string;
  updatedAt: string | null;
}

export interface SetAgentAdvertiseUrlCommand {
  url: string;
  requestedBy?: string;
}

export type GatewayInstanceLifecycleState =
  "Provisioned" | "Initializing" | "Linked";

/** 网关「接入请求」视图（admin 面，**不含**接入券明文与 CA）。 */
export interface GatewayLinkRequestView {
  hasRequest: boolean;
  gatewayId: string;
  centerEndpoint: string;
  status: string;
  resultDetail: string;
  requestedBy: string;
  requestedAt: string;
}

/** 提交接入请求的命令（把 Center 页给的接入物落到本机网关）。 */
export interface SetGatewayLinkRequestCommand {
  centerEndpoint: string;
  linkToken: string;
  trustBundlePem: string;
  gatewayId?: string;
  requestedBy?: string;
}

export const ADMIN_AUTH_CHANGED_EVENT = "warpInsightAdminAuthChanged";

// 管理 token 的**存取 / 变更通知**、统一错误类型与 401/429 归类、`{error:{code,message}}` 信封解析
// 都收在共享包 `@dayu-sec/wist-web-core/auth`（与 wist-center-web 同一份实作，只有 key / 事件名不同）。
// 请求本身的实作仍在本文件：不同服务、不同的超时 / 回落策略。
const adminAuth = createAdminAuth({
  storageKey: "warpInsightAdminApiToken",
  authChangedEvent: ADMIN_AUTH_CHANGED_EVENT,
});

export function getAdminApiToken(): string | null {
  // 中心托管模式下，网关维护码由中心平台统一托管，浏览器不再持有/发送它。
  if (isConsoleProxyMode()) return null;
  return adminAuth.getAdminApiToken();
}

/**
 * 当前页面是否具备发起管理面请求的凭据：
 * - 中心托管模式：有中心管理会话令牌即可（维护码由平台代发）；
 * - 直连模式：需要本标签页的网关管理令牌。
 */
export function hasAdminAuth(): boolean {
  if (isConsoleProxyMode()) return Boolean(centerAdminToken());
  return Boolean(adminAuth.getAdminApiToken());
}

export function setAdminApiToken(next: string): void {
  if (isConsoleProxyMode()) return;
  const trimmed = typeof next === "string" ? next.trim() : "";
  adminAuth.setAdminApiToken(trimmed);
}

export function clearAdminApiToken(): void {
  // 退出登录 / 令牌失效：登录会话里的 wist-hub 连接一并清掉（“一次登录有效”）。
  clearHubSessionConfig();
  if (isConsoleProxyMode()) return;
  adminAuth.setAdminApiToken("");
}

// `ApiError` 在导入时就别名好了（实为共享包的 `AdminApiError`），各页面沿用原导出名。
export { ApiError, isRateLimitedError, isUnauthorizedError };

/**
 * 发一次管理面请求并把非 2xx 统一翻译成 `ApiError`（含 401 清 token、429 读 `Retry-After`）。
 *
 * 与「怎么读响应体」分开，是因为 `DELETE` 走 204：`response.json()` 在空 body 上会抛
 * `SyntaxError`，而错误映射必须与普通请求**逐字一致**（同一个 token 失效/限流语义）。
 */
async function request(path: string, init?: RequestInit): Promise<Response> {
  const proxyMode = isConsoleProxyMode();
  const adminToken = proxyMode ? null : getAdminApiToken();
  // 经中心托管时：走中心代理路径；Authorization 是中心 admin token。
  // 网关维护码由中心平台统一托管与代发，本应用不再携带/覆盖它。
  const requestPath = resolveApiPath(path);
  const authHeaders: Record<string, string> = {};
  if (proxyMode) {
    const centerToken = centerAdminToken();
    if (centerToken) authHeaders.authorization = `Bearer ${centerToken}`;
  } else if (adminToken) {
    authHeaders.authorization = `Bearer ${adminToken}`;
  }
  const response = await fetch(requestPath, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...authHeaders,
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const upstreamGateway =
      proxyMode && response.headers.get("x-wist-proxy-upstream") === "gateway";
    const { detail, code: rawCode } = await readAdminApiError(response);
    // 代理模式下「没有上游标记的 401」是中心管理会话失效，不是网关维护码错：
    // 它和网关上游 401 必须分开，页面才能给出正确的处置引导。
    const centerAuthFailed =
      proxyMode && response.status === 401 && !upstreamGateway;
    const code = centerAuthFailed ? "center_admin_session_invalid" : rawCode;
    // 直连模式下网关**明确**说这把 token 不对（`invalid_admin_bearer_token`）时就地清掉：
    // 否则浏览器会拿着坏 token 每 5s 轮询，把本机 IP 打到限流封禁（429）。
    // 代理模式下维护码在中心托管，浏览器没有可清的本地凭据。
    if (
      !proxyMode &&
      response.status === 401 &&
      rawCode === "invalid_admin_bearer_token"
    ) {
      clearAdminApiToken();
    }
    if (response.status === 429) {
      const retryAfter = Number.parseInt(
        response.headers.get("Retry-After") ?? "",
        10,
      );
      throw new ApiError(response.status, path, {
        code,
        detail,
        retryAfterSeconds:
          Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60,
      });
    }
    throw new ApiError(response.status, path, { code, detail });
  }
  return response;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await request(path, init);
  return (await response.json()) as T;
}

/** `DELETE` 的响应体是 204（没有 body），所以只走错误映射、不解析 JSON。 */
async function requestNoContent(
  path: string,
  init?: RequestInit,
): Promise<void> {
  await request(path, init);
}

function requiredString(value: unknown, fieldName: string): string {
  if (typeof value === "string") return value;
  throw new Error(`Invalid API response: missing ${fieldName}`);
}

function requiredNumber(value: unknown, fieldName: string): number {
  if (typeof value === "number") return value;
  throw new Error(`Invalid API response: missing ${fieldName}`);
}

function requiredBoolean(value: unknown, fieldName: string): boolean {
  if (typeof value === "boolean") return value;
  throw new Error(`Invalid API response: missing ${fieldName}`);
}

function requiredRecord(
  value: unknown,
  fieldName: string,
): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  throw new Error(`Invalid API response: missing ${fieldName}`);
}

function nullableString(value: unknown, fieldName: string): string | null {
  if (value === null) return null;
  return requiredString(value, fieldName);
}

function requiredArray(value: unknown, fieldName: string): any[] {
  if (Array.isArray(value)) return value;
  throw new Error(`Invalid API response: missing ${fieldName}`);
}

/**
 * 可选的字符串数组：**字段缺失 = 空数组**（契约里是 `#[serde(default)]` 且空数组不序列化）。
 *
 * 与 `presentField` 的分工：那些字段在线上**总是存在**，缺失就是契约漂移；
 * `exclude_globs` 这类「空就不发」的字段，缺失是正常形态。但值存在而类型不对、或元素不是字符串，
 * 仍然要报错 —— 那才是真漂移。
 */
function optionalStringArray(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): string[] {
  const key = keys.find((candidate) =>
    Object.prototype.hasOwnProperty.call(record, candidate),
  );
  if (key === undefined || record[key] === null) return [];
  return requiredArray(record[key], fieldName).map((value, index) =>
    requiredString(value, `${fieldName}[${index}]`),
  );
}

/**
 * 容器选源过滤器（W2）：字段缺失 = 空过滤器（网关上「空就不发」）。
 *
 * 与 `optionalStringArray` 同一口径：只存在于响应里就按契约解，形态不对就是漂移、
 * 直接报错 —— 不能“变成空过滤器”静默吞掉（那会让页面以为 pod/ns 选好了）。
 */
function optionalContainerFilters(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): ContainerFilters {
  const key = keys.find((candidate) =>
    Object.prototype.hasOwnProperty.call(record, candidate),
  );
  if (key === undefined || record[key] === null) {
    return { namespaceIn: [], podNotIn: [], nameIn: [], nameNotIn: [] };
  }
  const filters = requiredRecord(record[key], fieldName);
  return {
    namespaceIn: optionalStringArray(
      filters,
      ["namespace_in", "namespaceIn"],
      `${fieldName}.namespaceIn`,
    ),
    podNotIn: optionalStringArray(
      filters,
      ["pod_not_in", "podNotIn"],
      `${fieldName}.podNotIn`,
    ),
    nameIn: optionalStringArray(
      filters,
      ["name_in", "nameIn"],
      `${fieldName}.nameIn`,
    ),
    nameNotIn: optionalStringArray(
      filters,
      ["name_not_in", "nameNotIn"],
      `${fieldName}.nameNotIn`,
    ),
  };
}

function normalizeAgentStatus(
  value: unknown,
): AgentRuntimeStatusView["status"] {
  if (value === "online" || value === "offline") return value;
  throw new Error("Invalid API response: invalid agent status");
}

function normalizeAgentHealth(
  value: unknown,
): AgentRuntimeStatusView["health"] {
  if (value === "healthy" || value === "degraded" || value === "unhealthy")
    return value;
  throw new Error("Invalid API response: invalid agent health");
}

export function normalizeAgentInstallPackage(
  payload: any,
): AgentInstallPackage {
  const root = payload.install_package ?? payload.installPackage ?? payload;
  return {
    packages: requiredArray(root.packages, "agentInstallPackage.packages").map(
      (item, index) => {
        const at = `agentInstallPackage.packages[${index}]`;
        const record = requiredRecord(item, at);
        return {
          platform: requiredString(record.platform, `${at}.platform`),
          packageUrl: requiredString(
            record.package_url ?? record.packageUrl,
            `${at}.packageUrl`,
          ),
          packageSha256: nullableString(
            record.package_sha256 ?? record.packageSha256 ?? null,
            `${at}.packageSha256`,
          ),
          updatedBy: requiredString(
            record.updated_by ?? record.updatedBy,
            `${at}.updatedBy`,
          ),
          updatedAt: nullableString(
            record.updated_at ?? record.updatedAt ?? null,
            `${at}.updatedAt`,
          ),
        };
      },
    ),
  };
}

function normalizeInstallCode(payload: any): AgentInstallCode {
  const installCode = payload.install_code ?? payload.installCode ?? payload;
  const bundle = installCode.bootstrap_bundle ?? installCode.bootstrapBundle;
  const expiresAtRaw = bundle?.expires_at ?? bundle?.expiresAt;
  const maxUsesRaw = installCode.max_uses ?? installCode.maxUses;
  const windowsInstallCodeRaw =
    installCode.windows_install_code ?? installCode.windowsInstallCode;
  return {
    x86LinuxInstallCode: requiredString(
      installCode.x86_linux_install_code ?? installCode.x86LinuxInstallCode,
      "installCode.x86LinuxInstallCode",
    ),
    armLinuxInstallCode: requiredString(
      installCode.arm_linux_install_code ?? installCode.armLinuxInstallCode,
      "installCode.armLinuxInstallCode",
    ),
    macosInstallCode: requiredString(
      installCode.macos_install_code ?? installCode.macosInstallCode,
      "installCode.macosInstallCode",
    ),
    windowsInstallCode:
      typeof windowsInstallCodeRaw === "string" &&
      windowsInstallCodeRaw.length > 0
        ? windowsInstallCodeRaw
        : undefined,
    bootstrapEnrollmentToken: requiredString(
      installCode.bootstrap_enrollment_token ??
        installCode.bootstrapEnrollmentToken,
      "installCode.bootstrapEnrollmentToken",
    ),
    expiresAt:
      typeof expiresAtRaw === "string" && expiresAtRaw.length > 0
        ? expiresAtRaw
        : undefined,
    maxUses:
      typeof maxUsesRaw === "number" &&
      Number.isFinite(maxUsesRaw) &&
      maxUsesRaw > 0
        ? Math.floor(maxUsesRaw)
        : undefined,
  };
}

function normalizeAgentInstallPolicy(payload: any): AgentInstallPolicyView {
  const view = payload.install_policy ?? payload.installPolicy ?? payload;
  const limits = requiredRecord(view.limits, "agentInstallPolicy.limits");
  return {
    batchTtlSeconds: requiredNumber(
      view.batch_ttl_seconds ?? view.batchTtlSeconds,
      "agentInstallPolicy.batchTtlSeconds",
    ),
    batchMaxUses: requiredNumber(
      view.batch_max_uses ?? view.batchMaxUses,
      "agentInstallPolicy.batchMaxUses",
    ),
    source: requiredString(view.source, "agentInstallPolicy.source"),
    updatedBy: requiredString(
      view.updated_by ?? view.updatedBy ?? "",
      "agentInstallPolicy.updatedBy",
    ),
    updatedAt: nullableString(
      view.updated_at ?? view.updatedAt ?? null,
      "agentInstallPolicy.updatedAt",
    ),
    limits: {
      batchTtlSeconds: requiredNumber(
        limits.batch_ttl_seconds ?? limits.batchTtlSeconds,
        "agentInstallPolicy.limits.batchTtlSeconds",
      ),
      batchMaxUses: requiredNumber(
        limits.batch_max_uses ?? limits.batchMaxUses,
        "agentInstallPolicy.limits.batchMaxUses",
      ),
    },
  };
}

function normalizeAgentListEntry(
  payload: any,
  index: number,
): AgentListEntryView {
  const at = `agents[${index}]`;
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      `${at}.agentId`,
    ),
    instanceId: requiredString(
      payload.instance_id ?? payload.instanceId ?? "",
      `${at}.instanceId`,
    ),
    // 主机名大小写不敏感，界面统一小写展示。
    hostname: requiredString(payload.hostname ?? "", `${at}.hostname`).toLowerCase(),
    nodeId: requiredString(
      payload.node_id ?? payload.nodeId ?? "",
      `${at}.nodeId`,
    ),
    // 旧网关没有这个键 —— 缺省当空数组，不是形状错误（与 hostname 同口径）。
    ipAddresses: requiredStringArray(
      payload.ip_addresses ?? payload.ipAddresses ?? [],
      `${at}.ipAddresses`,
    ),
    version: requiredString(payload.version ?? "", `${at}.version`),
    status: requiredString(payload.status ?? "", `${at}.status`),
    health: requiredString(payload.health ?? "", `${at}.health`),
  };
}

function normalizeAgentUplinkState(
  value: unknown,
): AgentUplinkStateView | null {
  // 缺失或 null 都是「还没上报过」：与 `local_work` 同口径，不当作形状错误。
  if (value === null || value === undefined) return null;
  const record = requiredRecord(value, "agent.uplinkState");
  return {
    enabled: requiredBoolean(record.enabled, "agent.uplinkState.enabled"),
    kind: requiredString(record.kind, "agent.uplinkState.kind"),
    target: nullableString(record.target ?? null, "agent.uplinkState.target"),
    source: requiredString(record.source, "agent.uplinkState.source"),
    outputWriteFailing: requiredBoolean(
      record.output_write_failing ?? record.outputWriteFailing,
      "agent.uplinkState.outputWriteFailing",
    ),
  };
}

function normalizeAgentCredentialRenewal(
  value: unknown,
): AgentCredentialRenewalView | null {
  if (value === null || value === undefined) return null;
  const record = requiredRecord(value, "agent.certificateStatus.lastRenewal");
  return {
    outcome: requiredString(
      record.outcome,
      "agent.certificateStatus.lastRenewal.outcome",
    ),
    checkedAt: requiredString(
      record.checked_at ?? record.checkedAt,
      "agent.certificateStatus.lastRenewal.checkedAt",
    ),
    detail: requiredString(
      record.detail ?? "",
      "agent.certificateStatus.lastRenewal.detail",
    ),
    notAfter: requiredString(
      record.not_after ?? record.notAfter ?? "",
      "agent.certificateStatus.lastRenewal.notAfter",
    ),
  };
}

function normalizeAgentCertificateStatus(
  value: unknown,
): AgentCertificateStatusView | null {
  // 缺失或 null 都是「还没上报过 / 没证书」：不当作形状错误。
  if (value === null || value === undefined) return null;
  const record = requiredRecord(value, "agent.certificateStatus");
  return {
    notAfter: requiredString(
      record.not_after ?? record.notAfter,
      "agent.certificateStatus.notAfter",
    ),
    remainingSeconds: requiredNumber(
      record.remaining_seconds ?? record.remainingSeconds,
      "agent.certificateStatus.remainingSeconds",
    ),
    state: requiredString(record.state, "agent.certificateStatus.state"),
    lastRenewal: normalizeAgentCredentialRenewal(
      record.last_renewal ?? record.lastRenewal,
    ),
  };
}

function normalizeAgentRevocation(payload: any): AgentRevocationView {
  const record = requiredRecord(payload, "agentRevocation");
  return {
    entryId: requiredString(
      record.entry_id ?? record.entryId,
      "revocation.entryId",
    ),
    agentId: requiredString(
      record.agent_id ?? record.agentId,
      "revocation.agentId",
    ),
    reasonCode: requiredString(
      record.reason_code ?? record.reasonCode ?? "",
      "revocation.reasonCode",
    ),
    deniedBy: requiredString(
      record.denied_by ?? record.deniedBy ?? "",
      "revocation.deniedBy",
    ),
    deniedAt: requiredString(
      record.denied_at ?? record.deniedAt,
      "revocation.deniedAt",
    ),
    retainUntil: requiredString(
      record.retain_until ?? record.retainUntil,
      "revocation.retainUntil",
    ),
  };
}

function normalizeRuntimeStatus(payload: any): AgentRuntimeStatusView {
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "agent.agentId",
    ),
    instanceId: requiredString(
      payload.instance_id ?? payload.instanceId,
      "agent.instanceId",
    ),
    version: requiredString(payload.version, "agent.version"),
    status: normalizeAgentStatus(payload.status),
    health: normalizeAgentHealth(payload.health),
    nodeId: requiredString(
      payload.node_id ?? payload.nodeId ?? "",
      "agent.nodeId",
    ),
    hostname: requiredString(payload.hostname ?? "", "agent.hostname").toLowerCase(),
    ipAddresses: requiredStringArray(
      payload.ip_addresses ?? payload.ipAddresses ?? [],
      "agent.ipAddresses",
    ),
    lastSeenAt: requiredString(
      payload.last_seen_at ?? payload.lastSeenAt,
      "agent.lastSeenAt",
    ),
    uplinkState: normalizeAgentUplinkState(
      payload.uplink_state ?? payload.uplinkState,
    ),
    certificateStatus: normalizeAgentCertificateStatus(
      payload.certificate_status ?? payload.certificateStatus,
    ),
    // 缺字段（旧网关）按「未吊销」：不把自己不知道的事说成「被吊销」。
    revoked: requiredBoolean(payload.revoked ?? false, "agent.revoked"),
  };
}

function normalizeSelfObservation(payload: any): AgentSelfObservationView {
  const raw = payload?.self_observation ?? payload?.selfObservation;
  // 老网关没有这个键：整体缺省成「什么都不知道」，不是形状错误（与 hostname 同口径）。
  if (!raw || typeof raw !== "object") {
    return { collectTargets: [] };
  }
  const rawTargets = raw.collect_targets ?? raw.collectTargets ?? [];
  return {
    uplinkMetricsFailedTotal:
      raw.uplink_metrics_failed_total ?? raw.uplinkMetricsFailedTotal,
    uplinkMetricsFailedIncrease:
      raw.uplink_metrics_failed_increase ?? raw.uplinkMetricsFailedIncrease,
    discoveryPolicyVersion:
      raw.discovery_policy_version ?? raw.discoveryPolicyVersion,
    collectTargets: Array.isArray(rawTargets)
      ? rawTargets.map((item: any) => ({
          targetKind: requiredString(
            item?.target_kind ?? item?.targetKind,
            "selfObservation.collectTargets.targetKind",
          ),
          outcome: requiredString(
            item?.outcome,
            "selfObservation.collectTargets.outcome",
          ),
          count: requiredNumber(item?.count, "selfObservation.collectTargets.count"),
        }))
      : [],
    flowDelivery: normalizeFlowDelivery(raw.flow_delivery ?? raw.flowDelivery),
  };
}

/**
 * FLOW 投递账。
 *
 * 老网关没有这个键，新网关在「没在采流 / 读不到 VM」时也给 `null` —— 两种都回落成
 * `undefined`（「不知道」），不能补成 0，否则页面会报「采集 0 条、丢弃 0 条」这种假健康。
 */
function normalizeFlowDelivery(payload: any): AgentFlowDeliveryView | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  return {
    collectedIncrease: requiredNumber(
      payload.collected_increase ?? payload.collectedIncrease,
      "selfObservation.flowDelivery.collectedIncrease",
    ),
    sentIncrease: requiredNumber(
      payload.sent_increase ?? payload.sentIncrease,
      "selfObservation.flowDelivery.sentIncrease",
    ),
    retriedIncrease: requiredNumber(
      payload.retried_increase ?? payload.retriedIncrease,
      "selfObservation.flowDelivery.retriedIncrease",
    ),
    droppedIncrease: requiredNumber(
      payload.dropped_increase ?? payload.droppedIncrease,
      "selfObservation.flowDelivery.droppedIncrease",
    ),
    pendingRecords:
      optionalNumber(
        payload.pending_records ?? payload.pendingRecords,
        "selfObservation.flowDelivery.pendingRecords",
      ) ?? undefined,
    pendingBytes:
      optionalNumber(
        payload.pending_bytes ?? payload.pendingBytes,
        "selfObservation.flowDelivery.pendingBytes",
      ) ?? undefined,
    pendingOldestAgeSeconds:
      optionalNumber(
        payload.pending_oldest_age_seconds ?? payload.pendingOldestAgeSeconds,
        "selfObservation.flowDelivery.pendingOldestAgeSeconds",
      ) ?? undefined,
  };
}

function normalizeRecentOnlineAgent(payload: any): RecentOnlineRegisteredAgent {
  const source = payload.source ?? "real";
  if (source !== "real" && source !== "example") {
    throw new Error("Invalid API response: invalid recent online agent source");
  }
  const rawHistory = payload.metrics_history ?? payload.metricsHistory ?? [];
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "recentOnlineAgent.agentId",
    ),
    instanceId: requiredString(
      payload.instance_id ?? payload.instanceId,
      "recentOnlineAgent.instanceId",
    ),
    // 老网关没有这两个字段：回落空串 / 空数组，页面用 agentId 兜底，不把旧响应当坏形状。
    hostname: typeof payload.hostname === "string" ? payload.hostname.toLowerCase() : "",
    ipAddresses: requiredStringArray(
      payload.ip_addresses ?? payload.ipAddresses ?? [],
      "recentOnlineAgent.ipAddresses",
    ),
    version: requiredString(payload.version, "recentOnlineAgent.version"),
    registeredAt: requiredString(
      payload.registered_at ?? payload.registeredAt,
      "recentOnlineAgent.registeredAt",
    ),
    onlineSince: requiredString(
      payload.online_since ?? payload.onlineSince,
      "recentOnlineAgent.onlineSince",
    ),
    onlineDurationSeconds: requiredNumber(
      payload.online_duration_seconds ?? payload.onlineDurationSeconds,
      "recentOnlineAgent.onlineDurationSeconds",
    ),
    source,
    memoryBytes: payload.memory_bytes ?? payload.memoryBytes,
    cpuPercent: payload.cpu_percent ?? payload.cpuPercent,
    cpuPercentOfMachine:
      payload.cpu_percent_of_machine ?? payload.cpuPercentOfMachine,
    cpuCores: payload.cpu_cores ?? payload.cpuCores,
    adminLatencyMs: payload.admin_latency_ms ?? payload.adminLatencyMs,
    metricsHistory: rawHistory.map((sample: any) => ({
      at: sample.at,
      memoryBytes: sample.memory_bytes ?? sample.memoryBytes,
      cpuPercent: sample.cpu_percent ?? sample.cpuPercent,
      cpuPercentOfMachine:
        sample.cpu_percent_of_machine ?? sample.cpuPercentOfMachine,
      cpuCores: sample.cpu_cores ?? sample.cpuCores,
      adminLatencyMs: sample.admin_latency_ms ?? sample.adminLatencyMs,
    })),
    selfObservation: normalizeSelfObservation(payload),
  };
}

export function normalizeOverview(payload: any): AgentOverview {
  const metrics = payload.metrics;
  const recentOnlineAgents =
    payload.recent_online_agents ?? payload.recentOnlineAgents;
  const abnormalAgents = payload.abnormal_agents ?? payload.abnormalAgents;
  return {
    metrics: {
      totalAgents: requiredNumber(
        metrics?.total_agents ?? metrics?.totalAgents,
        "metrics.totalAgents",
      ),
      onlineAgents: requiredNumber(
        metrics?.online_agents ?? metrics?.onlineAgents,
        "metrics.onlineAgents",
      ),
      unhealthyAgents: requiredNumber(
        metrics?.unhealthy_agents ?? metrics?.unhealthyAgents,
        "metrics.unhealthyAgents",
      ),
      lastSeenLagSeconds: requiredNumber(
        metrics?.last_seen_lag_seconds ?? metrics?.lastSeenLagSeconds,
        "metrics.lastSeenLagSeconds",
      ),
    },
    recentOnlineAgents: requiredArray(
      recentOnlineAgents,
      "overview.recentOnlineAgents",
    ).map(normalizeRecentOnlineAgent),
    abnormalAgents: requiredArray(
      abnormalAgents,
      "overview.abnormalAgents",
    ).map(normalizeRuntimeStatus),
  };
}

function normalizeHostMetrics(payload: any): AgentHostMetrics {
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "host.agentId",
    ),
    // 旧网关没有这些键 —— 缺省当空串 / 空数组，不是形状错误（与 hostname 同口径）。
    nodeId: requiredString(
      payload.node_id ?? payload.nodeId ?? "",
      "host.nodeId",
    ),
    hostname: requiredString(payload.hostname ?? "", "host.hostname").toLowerCase(),
    ipAddresses: requiredStringArray(
      payload.ip_addresses ?? payload.ipAddresses ?? [],
      "host.ipAddresses",
    ),
    loadAverage1m: payload.load_average_1m ?? payload.loadAverage1m,
    loadAverage5m: payload.load_average_5m ?? payload.loadAverage5m,
    loadAverage15m: payload.load_average_15m ?? payload.loadAverage15m,
    cpuUsagePercent: payload.cpu_usage_percent ?? payload.cpuUsagePercent,
    uptimeSeconds: payload.uptime_seconds ?? payload.uptimeSeconds,
    memoryTotalKb: payload.memory_total_kb ?? payload.memoryTotalKb,
    memoryAvailableKb: payload.memory_available_kb ?? payload.memoryAvailableKb,
    diskUsagePercent: payload.disk_usage_percent ?? payload.diskUsagePercent,
    diskTotalKb: payload.disk_total_kb ?? payload.diskTotalKb,
    diskAvailableKb: payload.disk_available_kb ?? payload.diskAvailableKb,
    filesystems: Array.isArray(payload.filesystems)
      ? payload.filesystems.map(normalizeFilesystem)
      : undefined,
    history: payload.history
      ? normalizeHostMetricsHistory(payload.history)
      : undefined,
  };
}

function normalizeFilesystem(payload: any): AgentFilesystemMetrics {
  return {
    mount: requiredString(payload.mount ?? "", "filesystem.mount"),
    fstype:
      typeof payload.fstype === "string" && payload.fstype
        ? payload.fstype
        : undefined,
    usagePercent: optionalFiniteNumber(
      payload.usage_percent ?? payload.usagePercent,
    ),
    totalKb: optionalFiniteNumber(payload.total_kb ?? payload.totalKb),
    availableKb: optionalFiniteNumber(
      payload.available_kb ?? payload.availableKb,
    ),
  };
}

function optionalFiniteNumber(value: any): number | undefined {
  if (value === null || value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeHostMetricsHistory(payload: any): AgentHostMetricsHistory {
  return {
    loadAverage1m: normalizeSeries(
      payload.load_average_1m ?? payload.loadAverage1m,
    ),
    loadAverage5m: normalizeSeries(
      payload.load_average_5m ?? payload.loadAverage5m,
    ),
    loadAverage15m: normalizeSeries(
      payload.load_average_15m ?? payload.loadAverage15m,
    ),
    cpuUsagePercent: normalizeSeries(
      payload.cpu_usage_percent ?? payload.cpuUsagePercent,
    ),
    memoryTotalKb: normalizeSeries(
      payload.memory_total_kb ?? payload.memoryTotalKb,
    ),
    memoryAvailableKb: normalizeSeries(
      payload.memory_available_kb ?? payload.memoryAvailableKb,
    ),
    diskUsagePercent: normalizeSeries(
      payload.disk_usage_percent ?? payload.diskUsagePercent,
    ),
  };
}

function normalizeSeries(payload: any): [number, number][] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((point: any) => {
    if (!Array.isArray(point) || point.length < 2) return [];
    const timestamp = Number(point[0]);
    const value = Number(point[1]);
    if (!Number.isFinite(timestamp) || !Number.isFinite(value)) return [];
    return [[timestamp, value] as [number, number]];
  });
}

function normalizeHostMetricsSummaries(
  payload: any,
): AgentHostMetricsSummary[] {
  if (!Array.isArray(payload)) return [];
  return payload.map(normalizeHostMetricsSummary);
}

function normalizeHostMetricsSummary(payload: any): AgentHostMetricsSummary {
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "host.agentId",
    ),
    nodeId: requiredString(
      payload.node_id ?? payload.nodeId ?? "",
      "host.nodeId",
    ),
    hostname: requiredString(payload.hostname ?? "", "host.hostname").toLowerCase(),
    ipAddresses: requiredStringArray(
      payload.ip_addresses ?? payload.ipAddresses ?? [],
      "host.ipAddresses",
    ),
    loadAverage1m: payload.load_average_1m ?? payload.loadAverage1m,
    cpuUsagePercent: payload.cpu_usage_percent ?? payload.cpuUsagePercent,
    memoryTotalKb: payload.memory_total_kb ?? payload.memoryTotalKb,
    memoryAvailableKb: payload.memory_available_kb ?? payload.memoryAvailableKb,
    diskUsagePercent: payload.disk_usage_percent ?? payload.diskUsagePercent,
    maxFilesystemUsagePercent: optionalFiniteNumber(
      payload.max_filesystem_usage_percent ?? payload.maxFilesystemUsagePercent,
    ),
    maxFilesystemUsageMount:
      optionalStringField(
        payload,
        ["max_filesystem_usage_mount", "maxFilesystemUsageMount"],
        "max_filesystem_usage_mount",
      ) ?? undefined,
  };
}

export async function fetchAgentOverview(): Promise<AgentOverview> {
  const payload = await requestJson<unknown>("/api/v1/admin/agents/overview");
  return normalizeOverview(payload);
}

export async function fetchAgentHostMetrics(
  agentId: string,
): Promise<AgentHostMetrics> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/host-metrics`,
  );
  return normalizeHostMetrics(payload);
}

export async function fetchAllAgentsHostMetrics(): Promise<
  AgentHostMetricsSummary[]
> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agents/host-metrics",
  );
  return normalizeHostMetricsSummaries(payload);
}

/**
 * 单台 Agent 的运行态视图（`GET /api/v1/admin/agents/{agent_id}/runtime-status`）。
 *
 * 页面用它回答「这台为什么不上送」：`uplinkState` 是 agent **实际生效**的输出状态
 * （待命 / 已启用 / 出口失败），而不只是「网关下发了什么」。
 */
export async function fetchAgentRuntimeStatus(
  agentId: string,
): Promise<AgentRuntimeStatusView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/runtime-status`,
  );
  return normalizeRuntimeStatus(payload);
}

/**
 * 把一个 `agent_id` 加入**拒绝名单**（吊销，§5.6）。
 *
 * 与「吊销凭据」不同：那个吊销的是一份凭据（可换凭据 / 证书自续绕开），这个拒的是
 * **agent_id** 本身 —— 续签、重签同 id 仍被拒，也不管它是否还在续签。
 * 条目会在被吊销证书自然过期后被 GC（`retainUntil`）。
 */
export async function revokeAgent(
  agentId: string,
  reasonCode: string,
): Promise<AgentRevocationView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/revocation`,
    { method: "POST", body: JSON.stringify({ reason_code: reasonCode }) },
  );
  return normalizeAgentRevocation(payload);
}

/** 从拒绝名单移除（解除吊销）；不在名单里时返回 404。 */
export async function liftAgentRevocation(agentId: string): Promise<void> {
  await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/revocation`,
    { method: "DELETE" },
  );
}

/** 列出拒绝名单（管理面）。 */
export async function fetchAgentRevocations(): Promise<AgentRevocationView[]> {
  const payload = await requestJson<unknown>("/api/v1/admin/agent-revocations");
  const record = requiredRecord(payload, "agentRevocations");
  const items = record.revocations;
  if (!Array.isArray(items)) {
    throw new Error("Invalid API response: agentRevocations.revocations");
  }
  return items.map((item) => normalizeAgentRevocation(item));
}

/**
 * **已注册**的 Agent 清单（`GET /api/v1/admin/agents`）。
 *
 * 机队索引页（升级 / 采集工作）用它，而不是拿「有主机指标的 Agent」当机队：待命或新装的
 * Agent 不上送指标，用指标列表会让它们彻底从页面上消失（也就无法被升级 / 派活）。
 *
 * `limit` 封顶 500（网关侧 `MAX_AGENT_PAGE_LIMIT`）；超出得翻页 —— 当前页面只需要 id。
 */
export async function fetchRegisteredAgents(
  limit = 500,
): Promise<AgentListEntryView[]> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents?limit=${limit}`,
  );
  const root = requiredRecord(payload, "agents");
  return requiredArray(root.agents, "agents.agents").map(
    normalizeAgentListEntry,
  );
}

/** 删除一台离线 Agent 的结果（`DELETE /api/v1/admin/agents/{id}`）。 */
export interface AgentDeletionResult {
  agentId: string;
  deletedAt: string;
}

/**
 * 删除一台**离线** Agent —— **不可恢复**（连同实例、凭据与所有派生态数据）。
 *
 * 后端只允许离线：在线 → 409（判据与列表/运行态同一处）。调用方必须先把「不可恢复」讲清楚，
 * 并在拿到 409 时把原因如实转达，而不是报一句通用的“删除失败”。
 */
export async function deleteAgent(
  agentId: string,
): Promise<AgentDeletionResult> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}`,
    { method: "DELETE" },
  );
  const record = requiredRecord(payload, "agentDeletion");
  return {
    agentId: requiredString(
      record.agent_id ?? record.agentId,
      "agentDeletion.agentId",
    ),
    deletedAt: requiredString(
      record.deleted_at ?? record.deletedAt,
      "agentDeletion.deletedAt",
    ),
  };
}

/** 网关**已录入**的一个安装包（`GET /api/v1/admin/agent/install-packages` 的一项）。 */
export interface InstallPackageView {
  /** 网关在包目录里分配的 id，`agentPackageUrl` 也由它派生。 */
  packageId: string;
  /** 录入时给网关的取包来源：本机绝对路径或 https 链接（人读用）。 */
  source: string;
  /** 制品摘要，形如 `sha256:<64 hex>`。 */
  packageSha256: string;
  /** 包内 agentd 自报的版本。 */
  version: string;
  /** 目标架构（如 `aarch64-apple-darwin`）。 */
  arch: string;
  /** 网关**派生好**的、可直接给 agent 下载的地址（前端不要自己拼）。 */
  agentPackageUrl: string;
  createdBy: string;
  createdAt: string;
  /** 按**当前网关版本**算出的兼容性报告（包内没有 `compat.json` → `unknown`；
   *  旧后端不带这个字段 → null，页面显示「未检查」）。 */
  compatibility: CompatReport | null;
}

/** 兼容性结论（与 `wist-release::compat::CompatStatus` 同值）。 */
export type CompatStatus = "ok" | "warn" | "error" | "unknown";

/** 单条检查的严重级别。 */
export type CompatSeverity = "ok" | "warn" | "error";

/** 一条具体检查：某个 peer 的声明范围 vs 当前实际版本。 */
export interface CompatCheck {
  package: string;
  version: string;
  /** 对端组件名；无声明时是 `*`。 */
  peer: string;
  /** 声明的范围；无声明时是 `*`。 */
  required: string;
  /** 当前实际版本；拿不到时为空串。 */
  actual: string;
  ok: boolean;
  severity: CompatSeverity;
  /** 可读结论（页面直接展示这句话）。 */
  message: string;
}

/** 一次兼容性检查的完整报告（可直接渲染）。 */
export interface CompatReport {
  status: CompatStatus;
  checkedAt: string;
  /** 检查时掌握的 peer 版本（`component → version`）。 */
  current: Record<string, string>;
  checks: CompatCheck[];
}

const COMPAT_STATUSES: readonly CompatStatus[] = [
  "ok",
  "warn",
  "error",
  "unknown",
];

/** `component → range` 这种平表；缺 / 不是对象 → 空表。 */
function normalizeStringMap(payload: unknown): Record<string, string> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {};
  }
  const map: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    payload as Record<string, unknown>,
  )) {
    if (value === null || value === undefined) continue;
    map[key] = String(value);
  }
  return map;
}

/**
 * 兼容性报告 → 视图类型。
 *
 * 缺 `status` / 认不出的 `status` → `null`（页面显示“未检查”）：**不臆造 `ok`**。
 * 老网关不带这个字段，不能因此让整个列表读失败。
 */
export function normalizeCompatReport(payload: unknown): CompatReport | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  const status = record.status;
  if (typeof status !== "string") return null;
  if (!COMPAT_STATUSES.includes(status as CompatStatus)) return null;
  const rawChecks = record.checks;
  return {
    status: status as CompatStatus,
    checkedAt:
      typeof record.checked_at === "string"
        ? record.checked_at
        : typeof record.checkedAt === "string"
          ? record.checkedAt
          : "",
    current: normalizeStringMap(record.current),
    checks: Array.isArray(rawChecks)
      ? rawChecks
          .filter((item) => item && typeof item === "object")
          .map((item) => {
            const check = item as Record<string, unknown>;
            return {
              package: optionalStringValue(check.package),
              version: optionalStringValue(check.version),
              peer: optionalStringValue(check.peer),
              required: optionalStringValue(check.required),
              actual: optionalStringValue(check.actual),
              ok: check.ok === true,
              severity: (typeof check.severity === "string"
                ? check.severity
                : "warn") as CompatSeverity,
              message: optionalStringValue(check.message),
            };
          })
      : [],
  };
}

function optionalStringValue(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function normalizeInstallPackage(
  payload: unknown,
  index: number,
): InstallPackageView {
  const at = `packages[${index}]`;
  const record = requiredRecord(payload, at);
  return {
    packageId: requiredString(
      record.package_id ?? record.packageId,
      `${at}.packageId`,
    ),
    source: requiredString(record.source, `${at}.source`),
    packageSha256: requiredString(
      record.package_sha256 ?? record.packageSha256,
      `${at}.packageSha256`,
    ),
    version: requiredString(record.version, `${at}.version`),
    arch: requiredString(record.arch, `${at}.arch`),
    agentPackageUrl: requiredString(
      record.agent_package_url ?? record.agentPackageUrl,
      `${at}.agentPackageUrl`,
    ),
    createdBy: requiredString(
      record.created_by ?? record.createdBy,
      `${at}.createdBy`,
    ),
    createdAt: requiredString(
      record.created_at ?? record.createdAt,
      `${at}.createdAt`,
    ),
    compatibility: normalizeCompatReport(record.compatibility),
  };
}

/**
 * 网关**已录入**的安装包历史（`GET /api/v1/admin/agent/install-packages`）。
 *
 * 升级页从这里选包，而不是让操作者手输地址 + 摘要：来源在「安装包」页录入时由网关
 * 存进自己的包目录，`agent_package_url` 是网关派生好的下载地址。缺 `packages` 数组或某项缺
 * 必填字段都**显式抛错**，不静默成空列表 —— 那会让页面说“一个包都没录入”，比报错更难查。
 */
export async function fetchInstallPackages(): Promise<InstallPackageView[]> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agent/install-packages",
  );
  const root = requiredRecord(payload, "packages");
  return requiredArray(root.packages, "packages.packages").map(
    normalizeInstallPackage,
  );
}

export function normalizeAgentUplink(payload: any): AgentUplink {
  const setting = payload.uplink ?? payload;
  return {
    settingId: requiredString(
      setting.setting_id ?? setting.settingId,
      "agentUplink.settingId",
    ),
    host: requiredString(setting.host, "agentUplink.host"),
    port: requiredNumber(setting.port, "agentUplink.port"),
    enabled: requiredBoolean(setting.enabled, "agentUplink.enabled"),
    enabledConfigured: requiredBoolean(
      setting.enabled_configured ?? setting.enabledConfigured,
      "agentUplink.enabledConfigured",
    ),
    updatedBy: requiredString(
      setting.updated_by ?? setting.updatedBy,
      "agentUplink.updatedBy",
    ),
    updatedAt: nullableString(
      setting.updated_at ?? setting.updatedAt ?? null,
      "agentUplink.updatedAt",
    ),
  };
}

export function normalizeAgentAdvertiseUrl(payload: any): AgentAdvertiseUrl {
  const setting = payload.advertise_url ?? payload.advertiseUrl ?? payload;
  return {
    settingId: requiredString(
      setting.setting_id ?? setting.settingId,
      "agentAdvertiseUrl.settingId",
    ),
    // 未设置过时后端回空串（不是缺字段）：空串 = 没设置，与「设置成空」同义，
    // 真正的回落值在 fallbackUrl 里。
    url: requiredString(setting.url, "agentAdvertiseUrl.url"),
    fallbackUrl: requiredString(
      setting.fallback_url ?? setting.fallbackUrl,
      "agentAdvertiseUrl.fallbackUrl",
    ),
    updatedBy: requiredString(
      setting.updated_by ?? setting.updatedBy,
      "agentAdvertiseUrl.updatedBy",
    ),
    updatedAt: nullableString(
      setting.updated_at ?? setting.updatedAt ?? null,
      "agentAdvertiseUrl.updatedAt",
    ),
  };
}

export async function fetchAgentInstallCode(): Promise<AgentInstallCode> {
  const payload = await requestJson<unknown>("/api/v1/agent/install-code");
  return normalizeInstallCode(payload);
}

/**
 * 签发**批量安装码**：`POST /api/v1/agent/install-code/batch`。
 *
 * 返回形状与一次性安装码完全相同（同一套命令/引导包），差异在 token 的语义：
 * 它在网关配置的短窗口（默认 5 分钟）内可给**多台新主机**用，到点即失效。
 * 用 POST 而不是 GET：这是签发动作，不能因为预取/缓存就凭空铸出一把凭据。
 */
export async function issueAgentBatchInstallCode(): Promise<AgentInstallCode> {
  const payload = await requestJson<unknown>(
    "/api/v1/agent/install-code/batch",
    { method: "POST" },
  );
  return normalizeInstallCode(payload);
}

/**
 * 作废当前仍可用的批量安装码；返回被吊销张数（0 = 本来就没有）。
 *
 * 泄露时用它立即切断（不必干等窗口到期）。它只动批量码，一次性安装码不受影响；
 * 「重新生成」也会在服务端隐式完成同样的作废。
 */
export async function revokeAgentBatchInstallCode(): Promise<number> {
  const payload = await requestJson<unknown>(
    "/api/v1/agent/install-code/batch/revoke",
    { method: "POST" },
  );
  const record = requiredRecord(payload, "revokeBatchInstallCode");
  return requiredNumber(record.revoked, "revokeBatchInstallCode.revoked");
}

/** 批量安装码策略（生效值 + 允许上限）。 */
export async function fetchAgentInstallPolicy(): Promise<AgentInstallPolicyView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agent/install-policy",
  );
  return normalizeAgentInstallPolicy(payload);
}

/**
 * 保存批量安装码策略。
 *
 * 只影响**之后签发**的批量码：已经发出去的码按它自己的窗口 / 台数走，不会被提前作废，
 * 也不会被放宽。越界值后端 400（`agent_install_policy_invalid`），页面也会先拦一道。
 */
export async function setAgentInstallPolicy(
  command: SetAgentInstallPolicyCommand,
): Promise<AgentInstallPolicyView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agent/install-policy",
    {
      method: "POST",
      body: JSON.stringify({
        batch_ttl_seconds: command.batchTtlSeconds,
        batch_max_uses: command.batchMaxUses,
        requested_by: command.requestedBy,
      }),
    },
  );
  return normalizeAgentInstallPolicy(payload);
}

/**
 * 网关（后端）版本（`GET /api/v1/version`）。
 *
 * **公开端点**：未带 admin token 也能取（页面左下角在未登录时也要显示后端版本）。契约是扁平的
 * `{ version, stack_version? }`；`version` 缺失 / 不是字符串即视为契约漂移 —— 抛错而不是静默成
 * 空串，让调用方（版本块）把未知一律显示成 `—`，**绝不回落示例值**（一个假的版本号比没有更
 * 误导排障）。
 *
 * `stack_version` 是**可省字段**：老网关不返回它（全栈版本未知，显示 `—`）；一旦存在就必须是
 * 非空字符串 —— 同样不编造。
 */
export interface BackendVersionInfo {
  version: string;
  stackVersion?: string;
}

export function normalizeBackendVersion(payload: unknown): BackendVersionInfo {
  const record = requiredRecord(payload, "version");
  const stackVersion = optionalStringField(
    record,
    ["stack_version"],
    "stack_version",
  );
  if (stackVersion !== null && stackVersion.trim() === "") {
    // 契约里「返回了就一定是非空字符串」——空串是一种漂移，展示成 `—` 会掩盖问题。
    throw new Error("Invalid API response: missing stack_version");
  }
  return {
    version: requiredString(record.version, "version"),
    stackVersion: stackVersion ?? undefined,
  };
}

export async function fetchBackendVersion(): Promise<BackendVersionInfo> {
  const payload = await requestJson<unknown>("/api/v1/version");
  return normalizeBackendVersion(payload);
}

export async function fetchAgentInstallPackage(): Promise<AgentInstallPackage> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agent/install-package",
  );
  return normalizeAgentInstallPackage(payload);
}

/**
 * 设置网关分发的 Agent 安装包地址（管理面）。
 *
 * 地址必须是 https:// 链接或主机上的绝对路径（网关拒绝明文 http），
 * 摘要**必填**，必须是 64 位十六进制（可带 `sha256:` 前缀）—— 网关拿块字节核对，不符即拒。
 * 设置只影响之后新签发的安装代码与 install.sh，不影响已分发的安装命令。
 */
export async function setAgentInstallPackage(
  command: SetAgentInstallPackageCommand,
): Promise<AgentInstallPackage> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agent/install-package",
    {
      method: "POST",
      body: JSON.stringify({
        artifacts: command.artifacts.map((artifact) => ({
          platform: artifact.platform,
          package_url: artifact.packageUrl,
          package_sha256: artifact.packageSha256.trim(),
        })),
        requested_by: command.requestedBy,
        hub_token: command.hubToken?.trim() || undefined,
        hub_base_url: command.hubBaseUrl?.trim() || undefined,
      }),
    },
  );
  return normalizeAgentInstallPackage(payload);
}

/**
 * 解析响应归一化：GitHub Release 与 COS 路径两个解析接口**同形**
 * （`{version, assets:[{name, artifact_url, sha256, platform}]}`），共用这一份。
 */
function normalizeResolvedRelease(raw: {
  version?: unknown;
  assets?: Array<Record<string, unknown>>;
}): ResolvedGitHubRelease {
  const assets = Array.isArray(raw?.assets) ? raw.assets : [];
  return {
    version: typeof raw?.version === "string" ? raw.version : "",
    assets: assets.map((asset) => ({
      name: String(asset?.name ?? ""),
      artifactUrl: String(asset?.artifact_url ?? asset?.artifactUrl ?? ""),
      sha256: typeof asset?.sha256 === "string" ? asset.sha256 : null,
      platform: typeof asset?.platform === "string" ? asset.platform : null,
    })),
  };
}

/**
 * 解析 GitHub Release 页面地址：拉出 tag（版本）与各平台制品地址（含 sha256），供「安装包」页一键填充。
 *
 * 输入 `https://github.com/<owner>/<repo>/releases/tag/<tag>`。**不回落示例**：这是解析请求，失败要冒出来。
 */
export async function resolveGitHubRelease(
  releaseUrl: string,
): Promise<ResolvedGitHubRelease> {
  const raw = await requestJson<{
    version?: unknown;
    assets?: Array<Record<string, unknown>>;
  }>("/api/v1/admin/github-release/resolve", {
    method: "POST",
    body: JSON.stringify({ release_url: releaseUrl }),
  });
  return normalizeResolvedRelease(raw);
}

/**
 * 解析腾讯 COS 路径（桶/组件/版本，如 `github-1347593047/wist-agentd/v0.4.0-alpha`）：
 * 网关按发布命名约定展开该前缀下的各平台制品，并从对象自定义元数据读回 sha256。
 *
 * 与 GitHub 解析**同形**，供安装包页一键填充。**不回落示例**：这是解析请求，失败要冒出来。
 */
export async function resolveCosPath(
  cosPath: string,
): Promise<ResolvedGitHubRelease> {
  const raw = await requestJson<{
    version?: unknown;
    assets?: Array<Record<string, unknown>>;
  }>("/api/v1/admin/cos/resolve", {
    method: "POST",
    body: JSON.stringify({ cos_path: cosPath }),
  });
  return normalizeResolvedRelease(raw);
}

/**
 * 解析 wist-hub 上的组件/版本（缺省查最新）：返回与 GitHub / COS 解析同形的
 * `{version, assets}`（Hub 返回的下载地址、sha256、平台）。
 *
 * 口径与 wist-center 一致：`POST /api/v1/admin/hub/resolve`，请求体 `{component, version?, target?}`。
 */
export async function resolveHubRelease(
  component: string,
  version?: string,
  target?: string,
  token?: string,
  baseUrl?: string,
): Promise<ResolvedGitHubRelease> {
  const trimmedComponent = component.trim();
  const trimmedVersion = version?.trim();
  const trimmedTarget = target?.trim();
  const trimmedToken = token?.trim();
  const trimmedBaseUrl = baseUrl?.trim();
  const body: Record<string, unknown> = { component: trimmedComponent };
  if (trimmedVersion) body.version = trimmedVersion;
  if (trimmedTarget) body.target = trimmedTarget;
  if (trimmedToken) body.token = trimmedToken;
  if (trimmedBaseUrl) body.base_url = trimmedBaseUrl;
  const raw = await requestJson<{
    version?: unknown;
    assets?: Array<Record<string, unknown>>;
  }>("/api/v1/admin/hub/resolve", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return normalizeResolvedRelease(raw);
}

export async function fetchAgentUplink(): Promise<AgentUplink> {
  const payload = await requestJson<unknown>("/api/v1/admin/agent/uplink");
  return normalizeAgentUplink(payload);
}

/**
 * 设置 Agent 的数据面上送目标与启用开关（管理面）。
 *
 * 主机不能为空，端口必须是 1–65535 的整数；不符合要求时后端返回 400 纯文本。
 *
 * 它是**运行期**值：网关在 `uplink:poll` 上现算上送授权，所以保存后对**已在网**的 Agent
 * 下一个 poll（≤30s）就生效，不需要重装、也不需要重跑安装脚本。只有网关签发的初始配置
 * 始终是待命（安装脚本是死数据，开关必须是运行期的）。
 */
export async function setAgentUplink(
  command: SetAgentUplinkCommand,
): Promise<AgentUplink> {
  const payload = await requestJson<unknown>("/api/v1/admin/agent/uplink", {
    method: "POST",
    body: JSON.stringify({
      host: command.host,
      port: command.port,
      enabled: command.enabled,
      requested_by: command.requestedBy,
    }),
  });
  return normalizeAgentUplink(payload);
}

/**
 * 原文快照（DSNAP）的一层设置：全局默认或某台 Agent 的单机覆盖。
 *
 * 它只说「控制面要求什么」，**不保证机器已经在这么做** —— 实际生效值在
 * `DiscoverySnapshotApplied`，两者放在同一行比较，才能发现「配了 1 小时、实际还是 5 分钟」。
 */
export interface DiscoverySnapshotSetting {
  enabled: boolean;
  /** 上送周期（秒）。后端已夹到 `min_interval_seconds` 以上。 */
  intervalSeconds: number;
  updatedBy: string;
  updatedAt: string;
}

/** Agent 回传的**实际生效**配置（搭在 poll 请求上，不是一次独立上报）。 */
export interface DiscoverySnapshotApplied {
  enabled: boolean;
  intervalSeconds: number;
  /** `control_plane`（按网关下发）或 `local_config`（本机 `[discovery]`）。 */
  source: string;
  /**
   * 这个生效值自何时起就是它（值不变不写库）。
   * 与 `updatedAt` 的「最后改设置的时间」不是一回事，所以单独命名成 `since`。
   */
  since: string;
}

/** 表里的一台机器：单机覆盖（可为空）+ 实际生效值（可为空）。 */
export interface DiscoverySnapshotAgentRow {
  agentId: string;
  /** `null` = 没有单机覆盖，继承全局（全局也没有则用本机配置）。 */
  overrideSetting: DiscoverySnapshotSetting | null;
  /** `null` = 这台还没回传过生效值（旧 agentd / 未入网 / 还没拉取）。 */
  applied: DiscoverySnapshotApplied | null;
}

/** `GET /api/v1/admin/discovery/snapshot` 的整页视图。 */
export interface DiscoverySnapshotView {
  /** `null` = 从没设过全局：所有机器按各自本机配置跑。 */
  global: DiscoverySnapshotSetting | null;
  agents: DiscoverySnapshotAgentRow[];
  /** 周期下限（秒）：与后端拒绝 `interval_seconds < 60` 的口径同源。 */
  minIntervalSeconds: number;
  generatedAt: string;
}

export interface SetDiscoverySnapshotCommand {
  enabled: boolean;
  intervalSeconds: number;
  requestedBy?: string;
}

function normalizeDiscoverySnapshotSetting(
  payload: unknown,
  at: string,
): DiscoverySnapshotSetting {
  const record = requiredRecord(payload, at);
  return {
    enabled: requiredBoolean(record.enabled, `${at}.enabled`),
    intervalSeconds: requiredNumber(
      record.interval_seconds ?? record.intervalSeconds,
      `${at}.intervalSeconds`,
    ),
    updatedBy: requiredString(
      record.updated_by ?? record.updatedBy,
      `${at}.updatedBy`,
    ),
    // 设置对象是「存过就一定有 updated_at」：null 只出现在「没这一层设置」
    // （外层字段为 null），所以这里必须是非空字符串。
    updatedAt: requiredString(
      record.updated_at ?? record.updatedAt,
      `${at}.updatedAt`,
    ),
  };
}

function normalizeDiscoverySnapshotApplied(
  payload: unknown,
  at: string,
): DiscoverySnapshotApplied {
  const record = requiredRecord(payload, at);
  return {
    enabled: requiredBoolean(record.enabled, `${at}.enabled`),
    intervalSeconds: requiredNumber(
      record.interval_seconds ?? record.intervalSeconds,
      `${at}.intervalSeconds`,
    ),
    // `source` 是开放的两值集合：认不出的来源由页面原样显示，不在这里编一个值
    // （编错会让人以为机器在用控制面下发）。
    source: requiredString(record.source, `${at}.source`),
    since: requiredString(record.since, `${at}.since`),
  };
}

function normalizeDiscoverySnapshotAgentRow(
  payload: unknown,
  index: number,
): DiscoverySnapshotAgentRow {
  const at = `discoverySnapshot.agents[${index}]`;
  const record = requiredRecord(payload, at);
  // 键必须存在：`null` 是契约里的真实语义（没有覆盖 / 还没回传），
  // 缺失则是响应漂移 —— 不能把两者混成一个「空」字。
  const overrideSetting = presentField(
    record,
    ["override_setting", "overrideSetting"],
    `${at}.overrideSetting`,
  );
  const applied = presentField(record, ["applied"], `${at}.applied`);
  return {
    agentId: requiredString(record.agent_id ?? record.agentId, `${at}.agentId`),
    overrideSetting:
      overrideSetting === null
        ? null
        : normalizeDiscoverySnapshotSetting(
            overrideSetting,
            `${at}.overrideSetting`,
          ),
    applied:
      applied === null
        ? null
        : normalizeDiscoverySnapshotApplied(applied, `${at}.applied`),
  };
}

export function normalizeDiscoverySnapshot(
  payload: unknown,
): DiscoverySnapshotView {
  const record = requiredRecord(payload, "discoverySnapshot");
  const global = presentField(record, ["global"], "discoverySnapshot.global");
  return {
    global:
      global === null
        ? null
        : normalizeDiscoverySnapshotSetting(global, "discoverySnapshot.global"),
    agents: requiredArray(record.agents, "discoverySnapshot.agents").map(
      normalizeDiscoverySnapshotAgentRow,
    ),
    minIntervalSeconds: requiredNumber(
      record.min_interval_seconds ?? record.minIntervalSeconds,
      "discoverySnapshot.minIntervalSeconds",
    ),
    generatedAt: requiredString(
      record.generated_at ?? record.generatedAt,
      "discoverySnapshot.generatedAt",
    ),
  };
}

/**
 * 原文快照上送的整页视图（全局 + 每台机器的覆盖 / 实际生效）。
 *
 * 一次拉全表、不分页：这一屏要看的是「哪些机器与配置不一致」，漏一页就是漏一批机器。
 */
export async function fetchDiscoverySnapshot(): Promise<DiscoverySnapshotView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/discovery/snapshot",
  );
  return normalizeDiscoverySnapshot(payload);
}

function discoverySnapshotBody(command: SetDiscoverySnapshotCommand): string {
  return JSON.stringify({
    enabled: command.enabled,
    interval_seconds: command.intervalSeconds,
    requested_by: command.requestedBy,
  });
}

/** 设置全局的原文快照上送（本网关所有 Agent 的默认）。 */
export async function setDiscoverySnapshotGlobal(
  command: SetDiscoverySnapshotCommand,
): Promise<DiscoverySnapshotSetting> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/discovery/snapshot",
    { method: "POST", body: discoverySnapshotBody(command) },
  );
  return normalizeDiscoverySnapshotSetting(payload, "discoverySnapshot.global");
}

/** 清除全局设置：之后网关对该项不再下发，Agent 回落本机配置。 */
export async function clearDiscoverySnapshotGlobal(): Promise<void> {
  await requestNoContent("/api/v1/admin/discovery/snapshot", {
    method: "DELETE",
  });
}

/** 设置单台 Agent 的覆盖值（优先于全局）。 */
export async function setAgentDiscoverySnapshot(
  agentId: string,
  command: SetDiscoverySnapshotCommand,
): Promise<DiscoverySnapshotSetting> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/discovery/snapshot`,
    { method: "POST", body: discoverySnapshotBody(command) },
  );
  return normalizeDiscoverySnapshotSetting(
    payload,
    `discoverySnapshot.agents.${agentId}`,
  );
}

/** 清除单机覆盖：回落到全局设置（没有全局则回落本机配置）。 */
export async function clearAgentDiscoverySnapshot(
  agentId: string,
): Promise<void> {
  await requestNoContent(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/discovery/snapshot`,
    { method: "DELETE" },
  );
}

/**
 * 「重采 + 重报事实」命令的终态取值（网关与 agentd 共用的闭合集合）。
 *
 * 终态才是结果；`null` 代表命令还在路上或已认领未完成（见 `AgentFactRefreshCommand`）。
 */
export type AgentFactRefreshOutcome =
  | "succeeded"
  | "failed"
  | "no_uplink"
  | "throttled"
  | "stale"
  | "unsupported"
  | "superseded"
  | "expired";

/**
 * 某台 Agent 的最近一条 `refresh_facts` 命令（`GET` / `POST …/fact-refresh` 同形）。
 *
 * 为什么字段全是 `| null`：**`null` 在这里是语义**，不能和「缺字段」混为一谈 ——
 *   · `commandId === null` → 从没请过；
 *   · `acknowledgedAt === null`（而 `commandId` 非空）→ 已下发、等待认领；
 *   · `outcome === null` → 还没有结果（等待认领或已认领正在重采）；
 *   · `detail` → 给运维看的原因（失败 / 节流 / 不支持…），可能为空。
 */
export interface AgentFactRefreshCommand {
  agentId: string;
  commandId: string | null;
  kind: string | null;
  requestedAt: string | null;
  acknowledgedAt: string | null;
  outcome: AgentFactRefreshOutcome | null;
  detail: string | null;
}

function requiredAgentFactRefreshOutcome(
  value: unknown,
  fieldName: string,
): AgentFactRefreshOutcome {
  switch (value) {
    case "succeeded":
    case "failed":
    case "no_uplink":
    case "throttled":
    case "stale":
    case "unsupported":
    case "superseded":
    case "expired":
      return value;
  }
  // 终态是闭合集合：认不出来就是契约漂移，不能静默成一个「未知结果」。
  throw new Error(`Invalid API response: invalid ${fieldName}`);
}

export function normalizeAgentFactRefresh(
  payload: unknown,
): AgentFactRefreshCommand {
  const record = requiredRecord(payload, "agentFactRefresh");
  const outcome = presentField(record, ["outcome"], "agentFactRefresh.outcome");
  return {
    agentId: requiredString(
      record.agent_id ?? record.agentId,
      "agentFactRefresh.agentId",
    ),
    commandId: nullableStringField(
      record,
      ["command_id", "commandId"],
      "agentFactRefresh.commandId",
    ),
    kind: nullableStringField(record, ["kind"], "agentFactRefresh.kind"),
    requestedAt: nullableStringField(
      record,
      ["requested_at", "requestedAt"],
      "agentFactRefresh.requestedAt",
    ),
    acknowledgedAt: nullableStringField(
      record,
      ["acknowledged_at", "acknowledgedAt"],
      "agentFactRefresh.acknowledgedAt",
    ),
    outcome:
      outcome === null
        ? null
        : requiredAgentFactRefreshOutcome(outcome, "agentFactRefresh.outcome"),
    detail: nullableStringField(record, ["detail"], "agentFactRefresh.detail"),
  };
}

/** 某台 Agent 最近一条「重采事实」命令（页面轮询用）。 */
export async function fetchAgentFactRefresh(
  agentId: string,
): Promise<AgentFactRefreshCommand> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/fact-refresh`,
  );
  return normalizeAgentFactRefresh(payload);
}

/**
 * 发起一次「重采 + 重报事实」。
 *
 * 命令**不是立刻推送**：agent 没有入站通道，它在下一个状态上报的回执里认领
 * （上报间隔 3s 级）。所以这里的返回值只代表「命令已入队」。
 */
export async function requestAgentFactRefresh(
  agentId: string,
): Promise<AgentFactRefreshCommand> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/fact-refresh`,
    { method: "POST" },
  );
  return normalizeAgentFactRefresh(payload);
}

/**
 * 采集预检（collection preflight）：回答「这台机器为什么授权不了」。
 *
 * 两种用途，同一个形状：
 *   · `fetchAgentCollectionPreflight` 只读结论；
 *   · `runAgentCollectionPreflight` 让**机器自己**再探一次（命令入队，agentd 在下一个
 *     状态上报里认领 → 回传实测）。返回的视图里 `probe.pending = true`，
 *     页面轮询 `fetch` 直到它变 `false`。
 *
 * 为什么不是“让人去机器上跑个命令”：agentd 装在客户主机上，登录成本极高。
 */
export type CollectionPreflightVerdict =
  "grantable" | "partial" | "blocked" | "undetermined";

/** `verdict = undetermined` 时才有：平台侧答不了的原因（决定页面给哪个 CTA）。 */
export type CollectionPreflightUndeterminedReason =
  "no_content" | "unclassified" | "no_template" | "no_facts" | "catalog_error";

/**
 * 一个采集面在这台机器上的**结论**。
 *
 * 六种值就是六种处置：能授 / 机器确实没有 / 还没探 / 探不了（要权限）/ 策展没就绪 /
 * **服务在但找不到日志**（配人工覆盖或开搜索）。后两者分开报，是因为处置相反：
 * 前者再探也不会变，后者该去查权限。
 */
export type CollectionPreflightFamilyState =
  | "grantable"
  | "absent"
  | "unprobed"
  | "unreadable"
  | "not_ready"
  | "source_unresolved"
  | "agent_too_old";

export type CollectionPreflightUnitResult =
  | "selected"
  | "match_unsatisfied"
  | "fact_not_collected"
  | "unreadable"
  | "collect_not_ready"
  | "source_not_resolved"
  | "agent_too_old";

export type CollectionPreflightPathState =
  "present" | "absent" | "unreadable" | "unprobed";

/** 证据从哪来：本机实测 / 事实摘要里的路径 / 都没有。 */
export type CollectionPreflightProbeSource = "probe" | "reported" | "none";

export interface CollectionPreflightPathFact {
  path: string;
  state: CollectionPreflightPathState;
}

export interface CollectionPreflightUnit {
  unitId: string;
  result: CollectionPreflightUnitResult;
  matchExpr: string;
  paths: CollectionPreflightPathFact[];
  /** `source_not_resolved` 时点名“哪个服务没找到日志目录”（可能多个实例）。 */
  unresolvedSources: string[];
  /** `agent_too_old` 时：本单元要求的最低 agentd 版本。 */
  minAgentdVersion: string | null;
}

export interface CollectionPreflightFamily {
  family: string;
  state: CollectionPreflightFamilyState;
  /** 支撑该状态的一句话；`grantable` 时没有。 */
  reason: string | null;
  selectedUnits: string[];
  units: CollectionPreflightUnit[];
}

export interface CollectionPreflightUnreadablePath {
  path: string;
  error: string;
}

export interface CollectionPreflightProbe {
  source: CollectionPreflightProbeSource;
  observedAt: string | null;
  /** 超过网关的 10 分钟门槛：证据可能已经不符合现状。 */
  stale: boolean;
  /** 已下发探测命令、agent 还没回传（页面据此轮询）。 */
  pending: boolean;
  /** 命令入队时间：算「已经等了多久」—— 等 10 分钟就是机器/agentd 没在跑。 */
  pendingSince: string | null;
  probedPaths: string[];
  presentPaths: string[];
  unreadablePaths: CollectionPreflightUnreadablePath[];
  /** 目录要求探、但这次没探到的路径（非空 = 证据不完整）。 */
  notProbedPaths: string[];
}

export interface CollectionPreflightView {
  agentId: string;
  machineClass: MachineClass | null;
  platform: string | null;
  catalogVersion: number | null;
  verdict: CollectionPreflightVerdict;
  undeterminedReason: CollectionPreflightUndeterminedReason | null;
  /** 一句中文结论，可直接贴进工单。 */
  summary: string;
  probe: CollectionPreflightProbe;
  families: CollectionPreflightFamily[];
  generatedAt: string;
}

/** 闭合取值：认不出来就是契约漂移，不静默成「未知」。 */
function requiredClosedValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fieldName: string,
): T {
  if (
    typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
  ) {
    return value as T;
  }
  throw new Error(`Invalid API response: invalid ${fieldName}`);
}

const PREFLIGHT_VERDICTS: readonly CollectionPreflightVerdict[] = [
  "grantable",
  "partial",
  "blocked",
  "undetermined",
];
const PREFLIGHT_UNDETERMINED: readonly CollectionPreflightUndeterminedReason[] =
  ["no_content", "unclassified", "no_template", "no_facts", "catalog_error"];
const PREFLIGHT_FAMILY_STATES: readonly CollectionPreflightFamilyState[] = [
  "grantable",
  "absent",
  "unprobed",
  "unreadable",
  "not_ready",
  "source_unresolved",
  "agent_too_old",
];
const PREFLIGHT_UNIT_RESULTS: readonly CollectionPreflightUnitResult[] = [
  "selected",
  "match_unsatisfied",
  "fact_not_collected",
  "unreadable",
  "collect_not_ready",
  "source_not_resolved",
  "agent_too_old",
];
const PREFLIGHT_PATH_STATES: readonly CollectionPreflightPathState[] = [
  "present",
  "absent",
  "unreadable",
  "unprobed",
];
const PREFLIGHT_PROBE_SOURCES: readonly CollectionPreflightProbeSource[] = [
  "probe",
  "reported",
  "none",
];

function requiredArrayOf<T>(
  value: unknown,
  fieldName: string,
  element: (item: unknown, itemField: string) => T,
): T[] {
  return requiredArray(value, fieldName).map((item, index) =>
    element(item, `${fieldName}[${index}]`),
  );
}

function normalizePreflightPathFact(
  value: unknown,
  fieldName: string,
): CollectionPreflightPathFact {
  const record = requiredRecord(value, fieldName);
  return {
    path: requiredString(record.path, `${fieldName}.path`),
    state: requiredClosedValue(
      record.state,
      PREFLIGHT_PATH_STATES,
      `${fieldName}.state`,
    ),
  };
}

function normalizePreflightUnit(
  value: unknown,
  fieldName: string,
): CollectionPreflightUnit {
  const record = requiredRecord(value, fieldName);
  return {
    unitId: requiredString(
      record.unit_id ?? record.unitId,
      `${fieldName}.unitId`,
    ),
    result: requiredClosedValue(
      record.result,
      PREFLIGHT_UNIT_RESULTS,
      `${fieldName}.result`,
    ),
    matchExpr: requiredString(
      record.match_expr ?? record.matchExpr,
      `${fieldName}.matchExpr`,
    ),
    // `paths` 空就不发（只对 `path_exists` / `not_path_exists` 条件出现）。
    paths:
      record.paths === undefined || record.paths === null
        ? []
        : requiredArrayOf(
            record.paths,
            `${fieldName}.paths`,
            normalizePreflightPathFact,
          ),
    // `unresolved_sources` 空就不发（只在 `source_not_resolved` 时出现）。
    unresolvedSources:
      record.unresolved_sources === undefined ||
      record.unresolved_sources === null
        ? []
        : requiredArrayOf(
            record.unresolved_sources,
            `${fieldName}.unresolvedSources`,
            (item, itemField) => requiredString(item, itemField),
          ),
    // `min_agentd_version` 只在 `agent_too_old` 时出现。
    minAgentdVersion: optionalStringField(
      record,
      ["min_agentd_version", "minAgentdVersion"],
      `${fieldName}.minAgentdVersion`,
    ),
  };
}

function normalizePreflightFamily(
  value: unknown,
  fieldName: string,
): CollectionPreflightFamily {
  const record = requiredRecord(value, fieldName);
  const units = record.units;
  return {
    family: requiredString(record.family, `${fieldName}.family`),
    state: requiredClosedValue(
      record.state,
      PREFLIGHT_FAMILY_STATES,
      `${fieldName}.state`,
    ),
    // `grantable` 时网关不下发 `reason`。
    reason: optionalStringField(record, ["reason"], `${fieldName}.reason`),
    selectedUnits:
      record.selected_units === undefined || record.selected_units === null
        ? []
        : requiredStringArray(
            record.selected_units,
            `${fieldName}.selectedUnits`,
          ),
    units:
      units === undefined || units === null
        ? []
        : requiredArrayOf(units, `${fieldName}.units`, normalizePreflightUnit),
  };
}

function normalizePreflightProbe(
  value: unknown,
  fieldName: string,
): CollectionPreflightProbe {
  const record = requiredRecord(value, fieldName);
  const unreadable = record.unreadable_paths;
  return {
    source: requiredClosedValue(
      record.source,
      PREFLIGHT_PROBE_SOURCES,
      `${fieldName}.source`,
    ),
    observedAt: optionalStringField(
      record,
      ["observed_at", "observedAt"],
      `${fieldName}.observedAt`,
    ),
    stale: requiredBoolean(record.stale, `${fieldName}.stale`),
    pending: requiredBoolean(record.pending, `${fieldName}.pending`),
    pendingSince: optionalStringField(
      record,
      ["pending_since", "pendingSince"],
      `${fieldName}.pendingSince`,
    ),
    probedPaths: optionalStringArray(
      record,
      ["probed_paths", "probedPaths"],
      `${fieldName}.probedPaths`,
    ),
    presentPaths: optionalStringArray(
      record,
      ["present_paths", "presentPaths"],
      `${fieldName}.presentPaths`,
    ),
    unreadablePaths:
      unreadable === undefined || unreadable === null
        ? []
        : requiredArrayOf(
            unreadable,
            `${fieldName}.unreadablePaths`,
            (item, itemField) => {
              const itemRecord = requiredRecord(item, itemField);
              return {
                path: requiredString(itemRecord.path, `${itemField}.path`),
                error: requiredString(itemRecord.error, `${itemField}.error`),
              };
            },
          ),
    notProbedPaths: optionalStringArray(
      record,
      ["not_probed_paths", "notProbedPaths"],
      `${fieldName}.notProbedPaths`,
    ),
  };
}

export function normalizeCollectionPreflightView(
  payload: unknown,
): CollectionPreflightView {
  const record = requiredRecord(payload, "collectionPreflight");
  const families = record.families;
  return {
    agentId: requiredString(
      record.agent_id ?? record.agentId,
      "collectionPreflight.agentId",
    ),
    machineClass:
      record.machine_class === undefined || record.machine_class === null
        ? null
        : requiredMachineClass(
            record.machine_class,
            "collectionPreflight.machineClass",
          ),
    platform: optionalStringField(
      record,
      ["platform"],
      "collectionPreflight.platform",
    ),
    catalogVersion:
      record.catalog_version === undefined || record.catalog_version === null
        ? null
        : requiredNumber(
            record.catalog_version,
            "collectionPreflight.catalogVersion",
          ),
    verdict: requiredClosedValue(
      record.verdict,
      PREFLIGHT_VERDICTS,
      "collectionPreflight.verdict",
    ),
    // 只在 `verdict = undetermined` 时出现。
    undeterminedReason:
      record.undetermined_reason === undefined ||
      record.undetermined_reason === null
        ? null
        : requiredClosedValue(
            record.undetermined_reason,
            PREFLIGHT_UNDETERMINED,
            "collectionPreflight.undeterminedReason",
          ),
    summary: requiredString(record.summary, "collectionPreflight.summary"),
    probe: normalizePreflightProbe(record.probe, "collectionPreflight.probe"),
    families:
      families === undefined || families === null
        ? []
        : requiredArrayOf(
            families,
            "collectionPreflight.families",
            normalizePreflightFamily,
          ),
    generatedAt: requiredString(
      record.generated_at ?? record.generatedAt,
      "collectionPreflight.generatedAt",
    ),
  };
}

/** 读一台主机的采集预检结论（只读，不触发探测）。 */
export async function fetchAgentCollectionPreflight(
  agentId: string,
): Promise<CollectionPreflightView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/collection-preflight`,
  );
  return normalizeCollectionPreflightView(payload);
}

/**
 * 让**机器自己**再探一次（不需要任何人登录客户机）。
 *
 * 命令不直接推送：agentd 在下一个状态上报的回执里认领（≤3s），探完回传到网关。
 * 返回值里 `probe.pending` 为 `true`，调用方轮询 `fetch` 直到它变 `false`。
 */
export async function runAgentCollectionPreflight(
  agentId: string,
): Promise<CollectionPreflightView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/collection-preflight`,
    { method: "POST" },
  );
  return normalizeCollectionPreflightView(payload);
}

export async function fetchAgentAdvertiseUrl(): Promise<AgentAdvertiseUrl> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agent/advertise-url",
  );
  return normalizeAgentAdvertiseUrl(payload);
}

/**
 * 设置网关对外地址（管理面）。
 *
 * 必须是 https 基址 —— 它会被拼进安装命令与 install.sh 的 URL，并写成 Agent 的
 * 控制面 endpoint；后端拒绝明文 http、非 URL 以及含 shell 元字符的写法（400 纯文本）。
 * 尾斜杠由后端裁掉。设置只影响之后签发的安装代码与新装 Agent：已安装的 agent
 * 要重跑安装脚本才会拿到新值（初始配置只在安装时拉一次）。
 */
export async function setAgentAdvertiseUrl(
  command: SetAgentAdvertiseUrlCommand,
): Promise<AgentAdvertiseUrl> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/agent/advertise-url",
    {
      method: "POST",
      body: JSON.stringify({
        url: command.url,
        requested_by: command.requestedBy,
      }),
    },
  );
  return normalizeAgentAdvertiseUrl(payload);
}

/**
 * 提交「接入请求」到本机网关（admin 面）。
 *
 * 页面**不再直连 Center**：把 Center「连接 Gateway」页给的接入物（中心地址 + 一次性接入券 + CA-S）
 * 落到本机网关；宿主侧 `wist-gwlinkd` 环回拉取并完成 link-upstream / register。
 * 见设计 `wist-design/doc/design/edge/gateway-onboard-request.md`。
 */
export async function setGatewayLinkRequest(
  command: SetGatewayLinkRequestCommand,
): Promise<GatewayLinkRequestView> {
  const path = "/api/v1/admin/gateway/link-request";
  const payload = await requestJson(path, {
    method: "POST",
    body: JSON.stringify({
      gateway_id: command.gatewayId ?? "",
      center_endpoint: command.centerEndpoint,
      link_token: command.linkToken,
      trust_bundle_pem: command.trustBundlePem,
      requested_by: command.requestedBy ?? "operator",
    }),
  });
  return normalizeGatewayLinkRequestView(payload);
}

/** 读取接入请求状态（admin 面；页面轮询显示进度）。 */
export async function viewGatewayLinkRequest(): Promise<GatewayLinkRequestView> {
  const path = "/api/v1/admin/gateway/link-request";
  const payload = await requestJson(path);
  return normalizeGatewayLinkRequestView(payload);
}

/** 按网关 admin 面契约收敛接入请求视图。 */
export function normalizeGatewayLinkRequestView(
  payload: unknown,
): GatewayLinkRequestView {
  const view = requiredRecord(payload, "response");
  return {
    hasRequest: requiredBoolean(view.has_request, "has_request"),
    gatewayId: requiredString(view.gateway_id, "gateway_id"),
    centerEndpoint: requiredString(view.center_endpoint, "center_endpoint"),
    status: requiredString(view.status, "status"),
    resultDetail: requiredString(view.result_detail, "result_detail"),
    requestedBy: requiredString(view.requested_by, "requested_by"),
    requestedAt: requiredString(view.requested_at, "requested_at"),
  };
}

/**
 * gwlinkd 状态（心跳）。宿主侧常驻 gwlinkd 纯出站、页面拉不到它 —— 它每拍把自身状态环回推到网关，
 * 网关存单行；本视图即网关侧读回（含服务端算的 `ageSeconds` / `stale`）。
 */
export interface GatewayLinkdStatusView {
  hasStatus: boolean;
  gatewayId: string;
  instanceId: string;
  version: string;
  /** 宿主依赖工具 gops 的版本（空串 = 未安装 / 探测失败）。 */
  gopsVersion: string;
  gxVersion: string;
  centerEndpoint: string;
  state: string;
  credentialExpiresAt: string;
  lastCenterReportAt: string;
  lastError: string;
  reportedAt: string;
  receivedAt: string;
  /** 距最近一次心跳的秒数（服务端按网关时钟算）。 */
  ageSeconds: number;
  stale: boolean;
}

/** 读取 gwlinkd 状态（admin 面；页面轮询显示宿主侧常驻是否在跑）。 */
export async function viewGatewayLinkdStatus(): Promise<GatewayLinkdStatusView> {
  const path = "/api/v1/admin/gateway/linkd-status";
  const payload = await requestJson(path);
  return normalizeGatewayLinkdStatusView(payload);
}

/** 按网关 admin 面契约收敛 gwlinkd 状态视图。 */
export function normalizeGatewayLinkdStatusView(
  payload: unknown,
): GatewayLinkdStatusView {
  const view = requiredRecord(payload, "response");
  return {
    hasStatus: requiredBoolean(view.has_status, "has_status"),
    gatewayId: requiredString(view.gateway_id, "gateway_id"),
    instanceId: requiredString(view.instance_id, "instance_id"),
    version: requiredString(view.version, "version"),
    gopsVersion:
      optionalStringField(view, ["gops_version"], "gops_version") ?? "",
    gxVersion: optionalStringField(view, ["gx_version"], "gx_version") ?? "",
    centerEndpoint: requiredString(view.center_endpoint, "center_endpoint"),
    state: requiredString(view.state, "state"),
    credentialExpiresAt: requiredString(
      view.credential_expires_at,
      "credential_expires_at",
    ),
    lastCenterReportAt: requiredString(
      view.last_center_report_at,
      "last_center_report_at",
    ),
    lastError: requiredString(view.last_error, "last_error"),
    reportedAt: requiredString(view.reported_at, "reported_at"),
    receivedAt: requiredString(view.received_at, "received_at"),
    ageSeconds: requiredNumber(view.age_seconds, "age_seconds"),
    stale: requiredBoolean(view.stale, "stale"),
  };
}

/**
 * gwlinkd **心跳轨迹**（最近窗口的环形记录）：页面据此看「最近一小时稳不稳」（掉没掉线、心跳断没断）。
 *
 * `samples` 按时刻升序；相邻两点间隔远大于心跳周期（≈30s）= 那段 gwlinkd 没在跑。
 */
export interface GatewayLinkdHistory {
  /** 本次返回覆盖的窗口（秒）。 */
  windowSeconds: number;
  samples: GatewayLinkdHeartbeat[];
}

export interface GatewayLinkdHeartbeat {
  /** 网关收到心跳的时刻（unix 秒）。 */
  at: number;
  /** 那一刻 gwlinkd 自报的状态。 */
  state: string;
}

/** 读取 gwlinkd 心跳轨迹（admin 面；缺省 1 小时窗口）。 */
export async function viewGatewayLinkdHistory(
  windowSeconds = 3600,
): Promise<GatewayLinkdHistory> {
  const path = `/api/v1/admin/gateway/linkd-status/history?window_seconds=${encodeURIComponent(
    String(windowSeconds),
  )}`;
  const payload = await requestJson(path);
  return normalizeGatewayLinkdHistory(payload);
}

/** 按网关 admin 面契约收敛心跳轨迹。 */
export function normalizeGatewayLinkdHistory(
  payload: unknown,
): GatewayLinkdHistory {
  const view = requiredRecord(payload, "response");
  const raw = requiredArray(view.samples, "samples");
  return {
    windowSeconds: requiredNumber(view.window_seconds, "window_seconds"),
    samples: raw.map((sample, index) => {
      const at = `samples[${index}]`;
      const record = requiredRecord(sample, at);
      return {
        at: requiredNumber(record.at, `${at}.at`),
        state: requiredString(record.state, `${at}.state`),
      };
    }),
  };
}

/**
 * 网关（容器）**自述状态轨迹**（网关周期自采；页面「网关（容器）」tab 画趋势）。
 *
 * 与 gwlinkd 心跳轨迹同一形态：`samples` 按时刻升序；量不出的列是 `null`（趋势里显断线）。
 */
export interface GatewaySelfStateHistory {
  /** 本次返回覆盖的窗口（秒）。 */
  windowSeconds: number;
  samples: GatewaySelfStateSample[];
}

export interface GatewaySelfStateSample {
  /** 采样时刻（unix 秒）。 */
  at: number;
  cpuPercent: number | null;
  memoryBytes: number | null;
  load1m: number | null;
  onlineAgents: number;
  diskUsagePercent: number | null;
}

/** 读取网关自述状态轨迹（admin 面；缺省 1 小时窗口）。 */
export async function viewGatewaySelfStateHistory(
  windowSeconds = 3600,
): Promise<GatewaySelfStateHistory> {
  const path = `/api/v1/admin/gateway/self-state/history?window_seconds=${encodeURIComponent(
    String(windowSeconds),
  )}`;
  const payload = await requestJson(path);
  return normalizeGatewaySelfStateHistory(payload);
}

/** 按网关 admin 面契约收敛自述状态轨迹。 */
export function normalizeGatewaySelfStateHistory(
  payload: unknown,
): GatewaySelfStateHistory {
  const view = requiredRecord(payload, "response");
  const raw = requiredArray(view.samples, "samples");
  return {
    windowSeconds: requiredNumber(view.window_seconds, "window_seconds"),
    samples: raw.map((sample, index) => {
      const at = `samples[${index}]`;
      const record = requiredRecord(sample, at);
      return {
        at: requiredNumber(record.at, `${at}.at`),
        cpuPercent: nullableNumberField(
          record,
          ["cpu_percent", "cpuPercent"],
          `${at}.cpu_percent`,
        ),
        memoryBytes: nullableNumberField(
          record,
          ["memory_bytes", "memoryBytes"],
          `${at}.memory_bytes`,
        ),
        load1m: nullableNumberField(
          record,
          ["load_1m", "load1m"],
          `${at}.load_1m`,
        ),
        onlineAgents: requiredNumber(
          record.online_agents ?? record.onlineAgents,
          `${at}.online_agents`,
        ),
        diskUsagePercent: nullableNumberField(
          record,
          ["disk_usage_percent", "diskUsagePercent"],
          `${at}.disk_usage_percent`,
        ),
      };
    }),
  };
}

/**
 * 网关**自身**状态（自述面）在管理面的读投影。
 *
 * 与 gwlinkd 状态不同：这里描述的是**网关容器自己**（版本 / 存储健康 / 已登记 Agent 数 /
 * 数据面上送开关 / 最近错误），也正是 gwlinkd 上报中心的那份值 —— 页面上的 gwlinkd `version`
 * 是 gwlinkd 自己的，别混。
 */
export interface GatewaySelfStateView {
  gatewayId: string;
  version: string;
  collectedAt: string;
  storeHealthy: boolean;
  agentCount: number;
  lastError: string | null;
  /** 网关**进程**已运行秒数。 */
  uptimeSeconds: number;
  /** 网关**进程** CPU 占比（单核口径）；量不出时为 null。 */
  cpuPercent: number | null;
  /** 网关**进程**常驻内存（字节）；量不出时为 null。 */
  memoryBytes: number | null;
  /** 在线 / 离线 Agent 台数；`lastSeenLagSeconds` = 机队里最久没上报的滞后秒数。 */
  onlineAgents: number;
  offlineAgents: number;
  lastSeenLagSeconds: number;
  /** 存储大小（字节；SQLite 文件大小）。 */
  storeBytes: number;
  /** 累计接收 / 拒收的数据面事实条数（自进程启动）。 */
  ingestAcceptedTotal: number;
  ingestRejectedTotal: number;
  /** 最近一次接收事实的时刻；未接收过为 null。 */
  lastIngestAt: string | null;
  /** 主机（网关所在机器）内存总量（字节）。 */
  memoryTotalBytes: number | null;
  /** 主机 1 / 5 / 15 分钟负载。 */
  load1m: number | null;
  load5m: number | null;
  load15m: number | null;
  /** 主盘使用率（0..100）与总量 / 可用（字节）。 */
  diskUsagePercent: number | null;
  diskTotalBytes: number | null;
  diskAvailableBytes: number | null;
}

/** 读取网关自身状态（admin 面；页面轮询展示「网关（容器）」）。 */
export async function viewGatewaySelfState(): Promise<GatewaySelfStateView> {
  const path = "/api/v1/admin/gateway/self-state";
  const payload = await requestJson(path);
  return normalizeGatewaySelfStateView(payload);
}

/** 按网关 admin 面契约收敛网关自身状态视图。 */
export function normalizeGatewaySelfStateView(
  payload: unknown,
): GatewaySelfStateView {
  const view = requiredRecord(payload, "response");
  return {
    gatewayId: requiredString(view.gateway_id, "gateway_id"),
    version: requiredString(view.version, "version"),
    collectedAt: requiredString(view.collected_at, "collected_at"),
    storeHealthy: requiredBoolean(view.store_healthy, "store_healthy"),
    agentCount: requiredNumber(view.agent_count, "agent_count"),
    lastError: nullableString(view.last_error, "last_error"),
    uptimeSeconds: requiredNumber(view.uptime_seconds, "uptime_seconds"),
    // 进程资源：契约里总是**在场**，量不出时是 `null`（非缺失）—— 用 `nullableNumberField`。
    cpuPercent: nullableNumberField(view, ["cpu_percent"], "cpu_percent"),
    memoryBytes: nullableNumberField(view, ["memory_bytes"], "memory_bytes"),
    onlineAgents: requiredNumber(view.online_agents, "online_agents"),
    offlineAgents: requiredNumber(view.offline_agents, "offline_agents"),
    lastSeenLagSeconds: requiredNumber(
      view.last_seen_lag_seconds,
      "last_seen_lag_seconds",
    ),
    storeBytes: requiredNumber(view.store_bytes, "store_bytes"),
    ingestAcceptedTotal: requiredNumber(
      view.ingest_accepted_total,
      "ingest_accepted_total",
    ),
    ingestRejectedTotal: requiredNumber(
      view.ingest_rejected_total,
      "ingest_rejected_total",
    ),
    lastIngestAt: nullableString(view.last_ingest_at, "last_ingest_at"),
    memoryTotalBytes: nullableNumberField(
      view,
      ["memory_total_bytes"],
      "memory_total_bytes",
    ),
    load1m: nullableNumberField(view, ["load_1m"], "load_1m"),
    load5m: nullableNumberField(view, ["load_5m"], "load_5m"),
    load15m: nullableNumberField(view, ["load_15m"], "load_15m"),
    diskUsagePercent: nullableNumberField(
      view,
      ["disk_usage_percent"],
      "disk_usage_percent",
    ),
    diskTotalBytes: nullableNumberField(
      view,
      ["disk_total_bytes"],
      "disk_total_bytes",
    ),
    diskAvailableBytes: nullableNumberField(
      view,
      ["disk_available_bytes"],
      "disk_available_bytes",
    ),
  };
}

/* ------------------------------------------------------------------ *
 * 数据采集吞吐视图（/api/v1/admin/pipeline/topology）
 *
 * 口径提醒：后端返回的是 wparse 三层计数器的 1 分钟粒度速率，
 * 不是逐秒实时值（数据面写入 VictoriaMetrics 的粒度实测为 60 秒）。
 * ------------------------------------------------------------------ */

/** 采集单层里的一个节点（来源 / 解析规则 / 单个输出口）。 */
export interface PipelineNode {
  id: string;
  label: string;
  /** 当前速率（e/s） */
  rate: number;
  /** 进程启动至今累计 */
  total: number;
  /** `[unix 毫秒, e/s]` */
  series: [number, number][];
  /** `[unix 毫秒, 累计量]`，供「数量」视图切换 */
  totalSeries: [number, number][];
  /** `loss` 表示未落存储的出口（miss / residue / error） */
  kind?: string;
}

/** 解析层 / 输出层的分组（父级速率取自组输入，不等同于子项求和）。 */
export interface PipelineGroup {
  id: string;
  label: string;
  rate: number;
  total: number;
  series: [number, number][];
  totalSeries: [number, number][];
  children: PipelineNode[];
  kind?: string;
}

export interface PipelineSummary {
  ingressRate: number;
  parseRate: number;
  egressRate: number;
  lossRate: number;
  totalReceived: number;
  /** 入流合计曲线（各来源求和），供「接入与输出」节的汇总图 */
  ingressSeries: [number, number][];
  /** 落存储合计曲线（非 loss 输出口求和） */
  egressSeries: [number, number][];
  /** 解析合计曲线 */
  parseSeries: [number, number][];
}

export interface PipelineTopology {
  generatedAt: number;
  /** 所有序列里最新采样点（unix 秒）；窗口内无任何数据时为 undefined */
  latestSampleAt?: number;
  windowSeconds: number;
  stepSeconds: number;
  summary: PipelineSummary;
  sources: PipelineNode[];
  parses: PipelineGroup[];
  sinks: PipelineGroup[];
}

function normalizeSeriesPoints(payload: unknown): [number, number][] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((point) => {
    if (!Array.isArray(point) || point.length < 2) return [];
    const timestamp = Number(point[0]);
    const value = Number(point[1]);
    if (!Number.isFinite(timestamp) || !Number.isFinite(value)) return [];
    return [[timestamp, value] as [number, number]];
  });
}

function normalizePipelineNode(payload: any): PipelineNode {
  return {
    id: String(payload?.id ?? ""),
    label: String(payload?.label ?? payload?.id ?? ""),
    rate: Number(payload?.rate ?? 0),
    total: Number(payload?.total ?? 0),
    series: normalizeSeriesPoints(payload?.series),
    totalSeries: normalizeSeriesPoints(payload?.totalSeries),
    ...(payload?.kind ? { kind: String(payload.kind) } : {}),
  };
}

function normalizePipelineGroup(payload: any): PipelineGroup {
  const children = Array.isArray(payload?.children)
    ? payload.children.map(normalizePipelineNode)
    : [];
  return {
    id: String(payload?.id ?? ""),
    label: String(payload?.label ?? payload?.id ?? ""),
    rate: Number(payload?.rate ?? 0),
    total: Number(payload?.total ?? 0),
    series: normalizeSeriesPoints(payload?.series),
    totalSeries: normalizeSeriesPoints(payload?.totalSeries),
    children,
    ...(payload?.kind ? { kind: String(payload.kind) } : {}),
  };
}

function normalizePipelineTopology(payload: any): PipelineTopology {
  const summary = payload?.summary ?? {};
  const latestSampleAt = Number(payload?.latestSampleAt);
  return {
    generatedAt: Number(payload?.generatedAt ?? 0),
    ...(Number.isFinite(latestSampleAt) ? { latestSampleAt } : {}),
    windowSeconds: Number(payload?.windowSeconds ?? 0),
    stepSeconds: Number(payload?.stepSeconds ?? 60),
    summary: {
      ingressRate: Number(summary.ingressRate ?? 0),
      parseRate: Number(summary.parseRate ?? 0),
      egressRate: Number(summary.egressRate ?? 0),
      lossRate: Number(summary.lossRate ?? 0),
      totalReceived: Number(summary.totalReceived ?? 0),
      ingressSeries: normalizeSeriesPoints(summary.ingressSeries),
      egressSeries: normalizeSeriesPoints(summary.egressSeries),
      parseSeries: normalizeSeriesPoints(summary.parseSeries),
    },
    sources: Array.isArray(payload?.sources)
      ? payload.sources.map(normalizePipelineNode)
      : [],
    parses: Array.isArray(payload?.parses)
      ? payload.parses.map(normalizePipelineGroup)
      : [],
    sinks: Array.isArray(payload?.sinks)
      ? payload.sinks.map(normalizePipelineGroup)
      : [],
  };
}

export async function fetchPipelineTopology(
  windowSeconds = 1800,
): Promise<PipelineTopology> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/pipeline/topology?window=${windowSeconds}`,
  );
  return normalizePipelineTopology(payload);
}

/* ------------------------------------------------------------------ *
 * 数据面配置与规则（只读浏览）
 *
 * 数据：宿主 `data-plane-run/work` 只读挂在网关容器 `/data-plane`；网关侧只开放
 * `conf` / `topology` / `connectors` / `models` 与 `wparse.local.toml`
 * （白名单见 wist-gateway `api/data_plane.rs`）。前端只读展示，没有任何写入口。
 * ------------------------------------------------------------------ */

export type DataPlaneEntryKind = "dir" | "file";

/** 目录树里的一个条目（相对工作根的路径）。 */
export interface DataPlaneEntry {
  path: string;
  kind: DataPlaneEntryKind;
  size: number;
  /** RFC3339；拿不到时为 null。 */
  modified: string | null;
}

export interface DataPlaneTree {
  /** 容器内的工作根（页面用来告诉人「这是哪份目录」）。 */
  workDir: string;
  entries: DataPlaneEntry[];
  /** 条目数触顶：只列了前 4096 条。 */
  truncated: boolean;
}

export interface DataPlaneFile {
  path: string;
  size: number;
  modified: string | null;
  /** 超过 1 MiB：`content` 只是前缀。 */
  truncated: boolean;
  /** 不是合法 UTF-8：不返回正文。 */
  binary: boolean;
  content: string | null;
}

function requireRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Invalid API response: ${what} is not an object`);
  }
  return value as Record<string, unknown>;
}

/** 白名单目录树。 */
export async function fetchDataPlaneTree(): Promise<DataPlaneTree> {
  const payload = requireRecord(
    await requestJson<unknown>("/api/v1/admin/data-plane/files"),
    "data plane tree",
  );
  if (!Array.isArray(payload.entries)) {
    throw new Error("Invalid API response: data plane entries");
  }
  const entries = payload.entries.map((item, index) => {
    const record = requireRecord(item, `data plane entry #${index}`);
    const path = typeof record.path === "string" ? record.path : null;
    const kind =
      record.kind === "dir" || record.kind === "file" ? record.kind : null;
    if (path === null || kind === null) {
      throw new Error(`Invalid API response: data plane entry #${index}`);
    }
    return {
      path,
      kind,
      size: typeof record.size === "number" ? record.size : 0,
      modified: typeof record.modified === "string" ? record.modified : null,
    } satisfies DataPlaneEntry;
  });
  return {
    workDir: typeof payload.work_dir === "string" ? payload.work_dir : "",
    entries,
    truncated: payload.truncated === true,
  };
}

/* ------------------------------------------------------------------ *
 * 数据面输出文件（wparse file sink 的落点）
 *
 * 输出目录 `data/out_dat`（宿主 `data-plane-run/data`）由栈只读挂到网关
 * `/data-plane/data`，网关按 `work_dir/data/out_dat` 推导。页面「日志观测」
 * 用它做 tail -f：列文本文件 + 按字节偏移增量取新内容。
 *
 * 不列二进制输出（`file_arrow_sink` 等）：浏览器里没有可读性。
 * ------------------------------------------------------------------ */

/** 输出目录里的一个文本文件（相对输出目录的路径）。 */
export interface DataPlaneOutputFile {
  path: string;
  size: number;
  /** RFC3339；拿不到时为 null。 */
  modified: string | null;
}

export interface DataPlaneOutputs {
  /** 输出目录（容器内路径）。 */
  dir: string;
  /** 目录是否存在。false = 数据面还没写出过文件（不是网关故障）。 */
  available: boolean;
  files: DataPlaneOutputFile[];
  /** 条目数触顶：只列了前 512 条。 */
  truncated: boolean;
}

/** 一次 tail 的分片。 */
export interface DataPlaneOutputChunk {
  path: string;
  dir: string;
  /** 本次内容在文件里的起始字节偏移。 */
  offset: number;
  /** 下一次请求要带的偏移。 */
  nextOffset: number;
  size: number;
  modified: string | null;
  content: string;
  /** 本片之后还有多少字节未读（文件在读取期间继续增长时也可能非零）。 */
  pendingAfter: number;
  /** 客户端偏移已超过文件大小：文件被轮转 / 截断，已从新文件开头重读。 */
  reset: boolean;
}

/** 输出目录里的文本文件列表。 */
export async function fetchDataPlaneOutputs(): Promise<DataPlaneOutputs> {
  const payload = requireRecord(
    await requestJson<unknown>("/api/v1/admin/data-plane/output/files"),
    "data plane outputs",
  );
  if (!Array.isArray(payload.files)) {
    throw new Error("Invalid API response: data plane output files");
  }
  return {
    dir: requiredString(payload.dir, "data plane outputs.dir"),
    available: requiredBoolean(
      payload.available,
      "data plane outputs.available",
    ),
    files: payload.files.map((item, index) => {
      const record = requireRecord(item, `data plane output #${index}`);
      return {
        path: requiredString(record.path, `data plane output #${index}.path`),
        size: requiredNumber(record.size, `data plane output #${index}.size`),
        modified: nullableString(
          record.modified,
          `data plane output #${index}.modified`,
        ),
      } satisfies DataPlaneOutputFile;
    }),
    truncated: requiredBoolean(
      payload.truncated,
      "data plane outputs.truncated",
    ),
  };
}

/**
 * 取一段输出文本。
 *
 * `offset` 省略 = 首次 tail（服务端取文件尾部窗口并跳到下一行行首）；之后把上一次的
 * `nextOffset` 带回来即可增量读取。`maxBytes` 由服务端夹到 1 KiB..1 MiB（默认 256 KiB）。
 */
export async function fetchDataPlaneOutputTail(
  path: string,
  offset?: number,
  maxBytes?: number,
): Promise<DataPlaneOutputChunk> {
  const params = new URLSearchParams({ path });
  if (offset !== undefined) params.set("offset", String(offset));
  if (maxBytes !== undefined) params.set("max_bytes", String(maxBytes));
  const payload = requireRecord(
    await requestJson<unknown>(
      `/api/v1/admin/data-plane/output/tail?${params.toString()}`,
    ),
    "data plane output tail",
  );
  return {
    path: presentStringField(payload, ["path"], "data plane output.path"),
    dir: presentStringField(payload, ["dir"], "data plane output.dir"),
    offset: presentNumberField(payload, ["offset"], "data plane output.offset"),
    nextOffset: presentNumberField(
      payload,
      ["next_offset", "nextOffset"],
      "data plane output.nextOffset",
    ),
    size: presentNumberField(payload, ["size"], "data plane output.size"),
    modified: nullableStringField(
      payload,
      ["modified"],
      "data plane output.modified",
    ),
    content: presentStringField(
      payload,
      ["content"],
      "data plane output.content",
    ),
    pendingAfter: presentNumberField(
      payload,
      ["pending_after", "pendingAfter"],
      "data plane output.pendingAfter",
    ),
    reset: presentBooleanField(payload, ["reset"], "data plane output.reset"),
  };
}

/** 读一个白名单内的文本文件。 */
export async function fetchDataPlaneFile(path: string): Promise<DataPlaneFile> {
  const payload = requireRecord(
    await requestJson<unknown>(
      `/api/v1/admin/data-plane/file?path=${encodeURIComponent(path)}`,
    ),
    "data plane file",
  );
  return {
    path: typeof payload.path === "string" ? payload.path : path,
    size: typeof payload.size === "number" ? payload.size : 0,
    modified: typeof payload.modified === "string" ? payload.modified : null,
    truncated: payload.truncated === true,
    binary: payload.binary === true,
    content: typeof payload.content === "string" ? payload.content : null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Agent 用途（管理面）：事实 / 推断 / 判定三分并列
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 取一个「键必须存在」的字段。
 *
 * `?? null` 对 `undefined` 也返回 `null`，会把**键缺失/被改名**这个契约漂移
 * 静默成一个合法的空值 —— 而本页最忌讳的就是把「未知」与「空」混成一回事
 * （这与 `install-package-contract.test.ts` 的 `in` 断言同一口径）。
 */
function presentField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): unknown {
  const key = keys.find((candidate) =>
    Object.prototype.hasOwnProperty.call(record, candidate),
  );
  if (key === undefined) {
    throw new Error(`Invalid API response: missing ${fieldName}`);
  }
  return record[key];
}

/** 键必须存在、值可为 `null` 的对象字段（`null` 与「缺失」不同）。 */
function nullableRecordField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): Record<string, unknown> | null {
  const value = presentField(record, keys, fieldName);
  if (value === null) return null;
  return requiredRecord(value, fieldName);
}

/** 键必须存在、值可为 `null` 的字符串字段（`null` 与「缺失」不同）。 */
function nullableStringField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): string | null {
  const value = presentField(record, keys, fieldName);
  if (value === null) return null;
  return requiredString(value, fieldName);
}

/** 键必须存在、值可为 `null` 的数值字段（`null` 与「缺失」不同）。 */
function nullableNumberField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): number | null {
  const value = presentField(record, keys, fieldName);
  if (value === null) return null;
  return requiredNumber(value, fieldName);
}

/**
 * 键**可以不存在**的字符串字段：缺失 / `null` 都返回 `null`。
 *
 * 用于契约里**可省**的字段（如升级 spec 的 `target_version`）—— 那种字段用
 * `presentField` 会把「没写」误判成契约漂移。
 */
function optionalStringField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): string | null {
  const key = keys.find((candidate) =>
    Object.prototype.hasOwnProperty.call(record, candidate),
  );
  if (key === undefined) return null;
  const value = record[key];
  if (value === null || value === undefined) return null;
  return requiredString(value, fieldName);
}

function requiredStringArray(value: unknown, fieldName: string): string[] {
  return requiredArray(value, fieldName).map((item, index) =>
    requiredString(item, `${fieldName}[${index}]`),
  );
}

/**
 * 键**可以不存在**的布尔字段：缺失 / `null` 都返回 `false`。
 *
 * 用于契约里**可省**且缺省即关的字段（如升级 spec 的 `allow_downgrade`）。写成开关语义 ——
 * 没写就是默认的「不开启」，与 `optionalStringField` 把缺省读成 `null` 是同一套口径。
 */
function optionalBooleanField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): boolean {
  const key = keys.find((candidate) =>
    Object.prototype.hasOwnProperty.call(record, candidate),
  );
  if (key === undefined) return false;
  const value = record[key];
  if (value === null || value === undefined) return false;
  return requiredBoolean(value, fieldName);
}

/**
 * 机器类别是**闭合**取值（模型里的 variant）：认不出来就抛错，
 * 不静默渲染成一个没见过的类别名。
 */
function requiredMachineClass(value: unknown, fieldName: string): MachineClass {
  if (
    value === "MacDaily" ||
    value === "MacDev" ||
    value === "LinuxHost" ||
    value === "LinuxCompute" ||
    value === "LinuxData" ||
    value === "WindowsServer"
  ) {
    return value;
  }
  throw new Error(`Invalid API response: invalid ${fieldName}`);
}

function normalizeAgentFactSummary(payload: any): AgentFactSummary {
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "agentFactSummary.agentId",
    ),
    contentDigest: requiredString(
      payload.content_digest ?? payload.contentDigest,
      "agentFactSummary.contentDigest",
    ),
    revision: requiredNumber(payload.revision, "agentFactSummary.revision"),
    observedAt: requiredString(
      payload.observed_at ?? payload.observedAt,
      "agentFactSummary.observedAt",
    ),
    os: requiredString(payload.os, "agentFactSummary.os"),
    arch: requiredString(payload.arch, "agentFactSummary.arch"),
    processCount: requiredNumber(
      payload.process_count ?? payload.processCount,
      "agentFactSummary.processCount",
    ),
    // 空列表与「该字段缺失」是两回事：数组本身必须存在。
    processExecutables: requiredStringArray(
      payload.process_executables ?? payload.processExecutables,
      "agentFactSummary.processExecutables",
    ),
    packages: requiredStringArray(
      payload.packages,
      "agentFactSummary.packages",
    ),
    listenPorts: requiredStringArray(
      payload.listen_ports ?? payload.listenPorts,
      "agentFactSummary.listenPorts",
    ),
    // 展示字段：旧 agentd 不带它们，但网关侧是 NOT NULL DEFAULT，
    // 所以「没上报」以空串 / 空数组到达这里，而不是缺键。
    hostId: requiredString(
      payload.host_id ?? payload.hostId,
      "agentFactSummary.hostId",
    ),
    hostName: requiredString(
      payload.host_name ?? payload.hostName,
      "agentFactSummary.hostName",
    ),
    networkAddresses: requiredStringArray(
      payload.network_addresses ?? payload.networkAddresses,
      "agentFactSummary.networkAddresses",
    ),
    receivedAt: requiredString(
      payload.received_at ?? payload.receivedAt,
      "agentFactSummary.receivedAt",
    ),
  };
}

function normalizePurposeSignal(payload: any): PurposeSignal {
  return {
    ruleId: requiredString(
      payload.rule_id ?? payload.ruleId,
      "purposeSignal.ruleId",
    ),
    // kind 在模型里是开放字符串（process / process_path / ...），不校验枚举。
    kind: requiredString(payload.kind, "purposeSignal.kind"),
    value: requiredString(payload.value, "purposeSignal.value"),
    weight: requiredNumber(payload.weight, "purposeSignal.weight"),
  };
}

function normalizePurposeSuggestion(payload: any): PurposeSuggestion {
  return {
    suggestionId: requiredString(
      payload.suggestion_id ?? payload.suggestionId,
      "purposeSuggestion.suggestionId",
    ),
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "purposeSuggestion.agentId",
    ),
    suggestedClass: requiredMachineClass(
      payload.suggested_class ?? payload.suggestedClass,
      "purposeSuggestion.suggestedClass",
    ),
    confidence: requiredNumber(
      payload.confidence,
      "purposeSuggestion.confidence",
    ),
    // method 也是开放字符串（rule | model），同样不校验枚举。
    method: requiredString(payload.method, "purposeSuggestion.method"),
    ruleSetId: nullableStringField(
      payload,
      ["rule_set_id", "ruleSetId"],
      "purposeSuggestion.ruleSetId",
    ),
    signals: requiredArray(payload.signals, "purposeSuggestion.signals").map(
      normalizePurposeSignal,
    ),
    observedAt: requiredString(
      payload.observed_at ?? payload.observedAt,
      "purposeSuggestion.observedAt",
    ),
    computedAt: requiredString(
      payload.computed_at ?? payload.computedAt,
      "purposeSuggestion.computedAt",
    ),
  };
}

function normalizeAgentClassification(payload: any): AgentClassification {
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "agentClassification.agentId",
    ),
    machineClass: requiredMachineClass(
      payload.machine_class ?? payload.machineClass,
      "agentClassification.machineClass",
    ),
    // 采纳了哪次建议；人工直接判定/推翻建议时为空（不是 undefined）。
    suggestionId: nullableStringField(
      payload,
      ["suggestion_id", "suggestionId"],
      "agentClassification.suggestionId",
    ),
    decidedBy: requiredString(
      payload.decided_by ?? payload.decidedBy,
      "agentClassification.decidedBy",
    ),
    decidedAt: requiredString(
      payload.decided_at ?? payload.decidedAt,
      "agentClassification.decidedAt",
    ),
    note: nullableStringField(payload, ["note"], "agentClassification.note"),
  };
}

/**
 * 规范化 `AgentPurposeView`：`fact_summary` / `suggestion` / `classification`
 * 都可能为 `null`，且 **null 与缺失不同**（缺失说明契约漂移，要抛错）。
 */
export function normalizeAgentPurposeView(payload: any): AgentPurposeView {
  // 后端 admin_ops.rs 直接返回**扁平**载荷（不额外包一层 `{purpose: ...}`）。
  const root = requiredRecord(payload, "agentPurpose");
  const factSummary = nullableRecordField(
    root,
    ["fact_summary", "factSummary"],
    "agentPurpose.factSummary",
  );
  const suggestion = nullableRecordField(
    root,
    ["suggestion"],
    "agentPurpose.suggestion",
  );
  const classification = nullableRecordField(
    root,
    ["classification"],
    "agentPurpose.classification",
  );
  return {
    agentId: requiredString(
      root.agent_id ?? root.agentId,
      "agentPurpose.agentId",
    ),
    factSummary: factSummary ? normalizeAgentFactSummary(factSummary) : null,
    suggestion: suggestion ? normalizePurposeSuggestion(suggestion) : null,
    // 管理面还没实现判定的写入端点，服务端恒为 null；真出现时按模型如实解析。
    classification: classification
      ? normalizeAgentClassification(classification)
      : null,
    generatedAt: requiredString(
      root.generated_at ?? root.generatedAt,
      "agentPurpose.generatedAt",
    ),
  };
}

/**
 * 查看某台 Agent 的用途（对应模型 `AdminViewAgentPurpose`）。
 *
 * 未知 agent 由后端回 404（不是空视图）：调用方要用 `ApiError.status === 404`
 * 区分「这台机器不存在」与「它还没报过事实」。
 */
export async function fetchAgentPurpose(
  agentId: string,
): Promise<AgentPurposeView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/purpose`,
  );
  return normalizeAgentPurposeView(payload);
}

// ─────────────────────────────────────────────────────────────────────────────
// 字段规范化工具（多组 normalizer 共用）
// ─────────────────────────────────────────────────────────────────────────────

/** 键必须存在的字符串字段（`presentField` + `requiredString` 的合体，省去层层转写）。 */
function presentStringField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): string {
  return requiredString(presentField(record, keys, fieldName), fieldName);
}

function presentNumberField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): number {
  return requiredNumber(presentField(record, keys, fieldName), fieldName);
}

function presentBooleanField(
  record: Record<string, unknown>,
  keys: string[],
  fieldName: string,
): boolean {
  return requiredBoolean(presentField(record, keys, fieldName), fieldName);
}

// ─────────────────────────────────────────────────────────────────────────────
// 工作授权（模型 `Control.Agent.Work`）
//
// 网关授权 → Agent 拉快照 → 按版本确认。页面上要能回答三个问题：
//   这台机器**在采什么**（生效中的工作与它们的采集单元）、
//   **派下去的东西到了没有**（期望版本 vs 确认版本 = 漂移）、
//   以及**谁改的**（撤回/被取代的历史留在 retired/settled 里）。
// ─────────────────────────────────────────────────────────────────────────────

/** 授权一份常驻工作（按采集面）。`spec` 留空 = 网关按事实从采集目录展开。 */
export interface GrantStandingWorkCommand {
  family: string;
  /** 留空由网关展开；写了必须是该面上的目录单元（逗号分隔）。 */
  spec?: string;
  /** 可选：期望版本，必须**大于**当前版本（网关拒绝回退）。 */
  planVersion?: number;
}

/** 派一件一次性工作（按动作）。 */
export interface GrantOneShotWorkCommand {
  action: string;
  spec: string;
  /** RFC3339 绝对截止；必填（没有截止的一次性工作与常驻工作无从分辨）。 */
  deadlineAt: string;
  /** 执行预算（秒），必须为正。 */
  timeoutSeconds: number;
  /** 计划开始时间（RFC3339）；留空 = 立即。 */
  scheduledAt?: string;
}

/** 归档用途判定（模型 `AdminClassifyAgent`）。分类必须与机器平台一致，校验在网关。 */
export interface ClassifyAgentPurposeCommand {
  machineClass: MachineClass;
  /** 采纳了哪条建议；人工直判/推翻建议时留空。 */
  suggestionId?: string;
  note?: string;
}

/** 工作参数 v2/v3 里 FileGlob 的来源字段（其余 kind 没有这些参数）。 */
function workSpecFileGlobOptions(
  entry: Record<string, unknown>,
  field: string,
): Pick<
  WorkSpecSource,
  "multiline" | "suffixes" | "excludeGlobs" | "filters" | "dropIfContains"
> {
  return {
    multiline: requiredString(entry.multiline ?? "none", `${field}.multiline`),
    suffixes: optionalStringArray(entry, ["suffixes"], `${field}.suffixes`),
    excludeGlobs: optionalStringArray(
      entry,
      ["exclude_globs", "excludeGlobs"],
      `${field}.excludeGlobs`,
    ),
    filters: optionalContainerFilters(entry, ["filters"], `${field}.filters`),
    dropIfContains: optionalStringArray(
      entry,
      ["drop_if_contains", "dropIfContains"],
      `${field}.dropIfContains`,
    ),
  };
}

/** 只有 kind 与 target 的来源默认值（v1 平铺形状）。 */
function flatWorkSpecSource(kind: string, target: string): WorkSpecSource {
  return {
    kind,
    target,
    multiline: "none",
    suffixes: [],
    excludeGlobs: [],
    filters: { namespaceIn: [], podNotIn: [], nameIn: [], nameNotIn: [] },
    dropIfContains: [],
  };
}

/** v1 来源：`{kind, target}` 平铺；`target` 必填。 */
function normalizeWorkSpecSourceV1(
  entry: Record<string, unknown>,
  field: string,
): WorkSpecSource {
  return {
    kind: requiredString(entry.kind, `${field}.kind`),
    target: requiredString(entry.target, `${field}.target`),
    ...workSpecFileGlobOptions(entry, field),
  };
}

/** `target` 只能由本机自探决定的来源（v2/v3 不带 `target`，等价于 `auto`）。 */
const AUTO_TARGET_SOURCE_KINDS: readonly string[] = [
  "KafkaCluster",
  "MysqlInstance",
  "PostgresInstance",
  "DorisCluster",
  "ContainerMetrics",
  "HostFlow",
];

/**
 * v2/v3 来源：按 `kind` 强类型，每种 kind 只带自己的参数。
 *
 * 与 `wist_contracts::work::WorkSpecSourceV2` + `source_v2_to_v1` 同口径，统一还原成
 * 页面认识的 v1 形状（`kind` + `target`）：
 * - `Exporter`：`{id, arg?}` → `id` 或 `id:arg`；
 * - `UnifiedLogPredicate` / `MetricInterval`：`predicate` / `interval` → `target`；
 * - 自探类（Kafka / MySQL / PG / Doris / 容器 / HostFlow）：无参 → `auto`；
 * - 带 `target` 的其余 kind（`KeyProcessMetrics` / `InterfaceFlow` / `WatchFlow` / `SysmonFlow`）原样。
 */
function normalizeWorkSpecSourceV2(
  entry: Record<string, unknown>,
  field: string,
): WorkSpecSource {
  const kind = requiredString(entry.kind, `${field}.kind`);
  switch (kind) {
    case "FileGlob":
      return {
        kind,
        target: requiredString(entry.target, `${field}.target`),
        ...workSpecFileGlobOptions(entry, field),
      };
    case "Exporter": {
      const id = requiredString(entry.id, `${field}.id`);
      const arg = entry.arg;
      if (arg === undefined || arg === null) return flatWorkSpecSource(kind, id);
      return flatWorkSpecSource(
        kind,
        `${id}:${requiredString(arg, `${field}.arg`)}`,
      );
    }
    case "UnifiedLogPredicate":
      return flatWorkSpecSource(
        kind,
        requiredString(entry.predicate, `${field}.predicate`),
      );
    case "MetricInterval":
      return flatWorkSpecSource(
        kind,
        requiredString(entry.interval, `${field}.interval`),
      );
    case "KeyProcessMetrics":
    case "InterfaceFlow":
    case "WatchFlow":
    case "SysmonFlow":
      return flatWorkSpecSource(kind, requiredString(entry.target, `${field}.target`));
    default:
      if (AUTO_TARGET_SOURCE_KINDS.includes(kind)) {
        return flatWorkSpecSource(kind, "auto");
      }
      throw new Error(`Invalid API response: invalid ${field}.kind`);
  }
}

/** 工作参数 `spec` 的 v2/v3 schema 版本（闭集见 contracts `WORK_SPEC_SCHEMA_VERSIONS`）。 */
const TYPED_WORK_SPEC_SCHEMA_VERSIONS: readonly string[] = ["v2", "v3"];

/**
 * 解析工作参数（`StandingWork.spec` 的内容）。
 *
 * 解析失败**不抛错、也不当空工作**：那会把「网关发了坏参数」静默成「没什么可采的」，
 * 两种情形的处置完全不同。这里保留原文与原因，交给页面如实呈现。
 *
 * 支持 v1（无 `schema_version`，来源平铺 `{kind,target}`）与 v2/v3（带 `schema_version`，
 * 来源按 kind 强类型且大多没有 `target`）；v2/v3 统一还原成 v1 形状后再交给页面。
 */
export function parseWorkSpec(raw: string): WorkSpec {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch (error) {
    return {
      units: [],
      raw,
      error: t(
        "工作参数不是合法 JSON：{reason}",
        "Work spec is not valid JSON: {reason}",
        { reason: (error as Error).message },
      ),
    };
  }
  try {
    const record = requiredRecord(decoded, "workSpec");
    const schemaVersion = record.schema_version ?? record.schemaVersion;
    let normalizeSource = normalizeWorkSpecSourceV1;
    if (schemaVersion !== undefined) {
      if (
        typeof schemaVersion !== "string" ||
        !TYPED_WORK_SPEC_SCHEMA_VERSIONS.includes(schemaVersion)
      ) {
        throw new Error(
          `Invalid API response: unknown workSpec.schema_version ${JSON.stringify(schemaVersion)}`,
        );
      }
      normalizeSource = normalizeWorkSpecSourceV2;
    }
    const units = presentField(record, ["units"], "workSpec.units");
    return {
      units: requiredArray(units, "workSpec.units").map((item, index) => {
        const unit = requiredRecord(item, `workSpec.units[${index}]`);
        return {
          unitId: requiredString(
            unit.unit_id ?? unit.unitId,
            `workSpec.units[${index}].unitId`,
          ),
          capability: requiredString(
            unit.capability,
            `workSpec.units[${index}].capability`,
          ),
          ruleRef: requiredString(
            unit.rule_ref ?? unit.ruleRef,
            `workSpec.units[${index}].ruleRef`,
          ),
          requiresPrivilege: requiredString(
            unit.requires_privilege ?? unit.requiresPrivilege,
            `workSpec.units[${index}].requiresPrivilege`,
          ),
          sources: requiredArray(
            unit.sources ?? [],
            `workSpec.units[${index}].sources`,
          ).map((source, sourceIndex) => {
            const field = `workSpec.units[${index}].sources[${sourceIndex}]`;
            return normalizeSource(
              requiredRecord(source, field),
              field,
            );
          }),
        };
      }),
      raw,
      error: null,
    };
  } catch (error) {
    return { units: [], raw, error: (error as Error).message };
  }
}

/** 确认回执：`null` = 从没确认过（那就是漂移，与「版本旧了」分开）。 */
function normalizeWorkAck(payload: unknown): WorkAck | null {
  if (payload === null || payload === undefined) return null;
  const record = requiredRecord(payload, "workAck");
  return {
    workId: requiredString(record.work_id ?? record.workId, "workAck.workId"),
    agentId: requiredString(
      record.agent_id ?? record.agentId,
      "workAck.agentId",
    ),
    workKind: requiredWorkKind(
      record.work_kind ?? record.workKind,
      "workAck.workKind",
    ),
    planVersion: requiredNumber(
      record.plan_version ?? record.planVersion,
      "workAck.planVersion",
    ),
    acknowledgedAt: requiredString(
      record.acknowledged_at ?? record.acknowledgedAt,
      "workAck.acknowledgedAt",
    ),
  };
}

/** 工作类型是闭合取值（模型里的 variant）：认不出来就抛错。 */
function requiredWorkKind(value: unknown, fieldName: string): WorkKind {
  if (value === "Standing" || value === "OneShot") return value;
  throw new Error(`Invalid API response: invalid ${fieldName}`);
}

function requiredStandingWorkStatus(
  value: unknown,
  fieldName: string,
): StandingWorkStatus {
  if (
    value === "active" ||
    value === "paused" ||
    value === "superseded" ||
    value === "revoked"
  ) {
    return value;
  }
  throw new Error(`Invalid API response: invalid ${fieldName}`);
}

function normalizeGrantOrigin(value: unknown, updatedBy: string): GrantOrigin {
  if (
    value === "admin" ||
    value === "template" ||
    value === "key_service" ||
    value === "auto_baseline"
  ) {
    return value;
  }
  // 旧网关没有 `grant_origin`：按 `updated_by` 的旧口径推断（与网关 `from_actor` 同源）。
  if (updatedBy === "auto:baseline") return "auto_baseline";
  if (updatedBy === "key-service") return "key_service";
  if (updatedBy === "template") return "template";
  return "admin";
}

function normalizeSpecOrigin(value: unknown): SpecOrigin {
  if (value === "curated" || value === "host_config" || value === "manual") {
    return value;
  }
  return "curated";
}

function normalizeSelectionBasis(payload: unknown): SelectionBasisView | null {
  if (payload === null || payload === undefined) return null;
  const record = requiredRecord(payload, "selectionBasis");
  return {
    mode: requiredString(record.mode, "selectionBasis.mode"),
    catalogVersion: requiredNumber(
      record.catalog_version ?? record.catalogVersion,
      "selectionBasis.catalogVersion",
    ),
    catalogOrigin: optionalStringField(
      record,
      ["catalog_origin", "catalogOrigin"],
      "selectionBasis.catalogOrigin",
    ) ?? "",
    templateId: nullableStringField(
      record,
      ["template_id", "templateId"],
      "selectionBasis.templateId",
    ),
    templateVersion:
      record.template_version === null ||
      record.template_version === undefined
        ? record.templateVersion === null || record.templateVersion === undefined
          ? null
          : requiredNumber(record.templateVersion, "selectionBasis.templateVersion")
        : requiredNumber(record.template_version, "selectionBasis.templateVersion"),
    factsUsed: requiredArray(
      record.facts_used ?? record.factsUsed ?? [],
      "selectionBasis.factsUsed",
    ).map((value: any, index: number) => {
      const fact = requiredRecord(value, `selectionBasis.factsUsed[${index}]`);
      return {
        source: requiredString(fact.source, `selectionBasis.factsUsed[${index}].source`),
        key: requiredString(fact.key, `selectionBasis.factsUsed[${index}].key`),
        value: requiredString(fact.value, `selectionBasis.factsUsed[${index}].value`),
      };
    }),
    selectedUnits: requiredStringArray(
      record.selected_units ?? record.selectedUnits ?? [],
      "selectionBasis.selectedUnits",
    ),
    selectedUnitOrigins: requiredArray(
      record.selected_unit_origins ?? record.selectedUnitOrigins ?? [],
      "selectionBasis.selectedUnitOrigins",
    ).map((value: any, index: number) => {
      const item = requiredRecord(
        value,
        `selectionBasis.selectedUnitOrigins[${index}]`,
      );
      return {
        unitId: requiredString(
          item.unit_id ?? item.unitId,
          `selectionBasis.selectedUnitOrigins[${index}].unitId`,
        ),
        origin: requiredString(
          item.origin,
          `selectionBasis.selectedUnitOrigins[${index}].origin`,
        ),
      };
    }),
    excludedUnits: requiredArray(
      record.excluded_units ?? record.excludedUnits ?? [],
      "selectionBasis.excludedUnits",
    ).map((value: any, index: number) => {
      const item = requiredRecord(value, `selectionBasis.excludedUnits[${index}]`);
      return {
        unitId: requiredString(
          item.unit_id ?? item.unitId,
          `selectionBasis.excludedUnits[${index}].unitId`,
        ),
        reasonCode: requiredString(
          item.reason_code ?? item.reasonCode,
          `selectionBasis.excludedUnits[${index}].reasonCode`,
        ),
        condition: nullableStringField(
          item,
          ["condition"],
          `selectionBasis.excludedUnits[${index}].condition`,
        ),
      };
    }),
    selectedTargets: requiredStringArray(
      record.selected_targets ?? record.selectedTargets ?? [],
      "selectionBasis.selectedTargets",
    ),
    excludedTargets: requiredArray(
      record.excluded_targets ?? record.excludedTargets ?? [],
      "selectionBasis.excludedTargets",
    ).map((value: any, index: number) => {
      const item = requiredRecord(value, `selectionBasis.excludedTargets[${index}]`);
      return {
        target: requiredString(item.target, `selectionBasis.excludedTargets[${index}].target`),
        reasonCode: requiredString(
          item.reason_code ?? item.reasonCode,
          `selectionBasis.excludedTargets[${index}].reasonCode`,
        ),
        condition: nullableStringField(
          item,
          ["condition"],
          `selectionBasis.excludedTargets[${index}].condition`,
        ),
      };
    }),
    requiredPrivileges: requiredStringArray(
      record.required_privileges ?? record.requiredPrivileges ?? [],
      "selectionBasis.requiredPrivileges",
    ),
    decidedBy: requiredString(
      record.decided_by ?? record.decidedBy,
      "selectionBasis.decidedBy",
    ),
    decidedAt: requiredString(
      record.decided_at ?? record.decidedAt,
      "selectionBasis.decidedAt",
    ),
  };
}

function normalizeStandingWork(payload: any): StandingWork {
  const updatedBy = requiredString(
    payload.updated_by ?? payload.updatedBy,
    "standingWork.updatedBy",
  );
  return {
    workId: requiredString(
      payload.work_id ?? payload.workId,
      "standingWork.workId",
    ),
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "standingWork.agentId",
    ),
    family: requiredString(payload.family, "standingWork.family"),
    spec: parseWorkSpec(requiredString(payload.spec, "standingWork.spec")),
    catalogVersion: requiredNumber(
      payload.catalog_version ?? payload.catalogVersion,
      "standingWork.catalogVersion",
    ),
    planVersion: requiredNumber(
      payload.plan_version ?? payload.planVersion,
      "standingWork.planVersion",
    ),
    effectiveFrom: requiredString(
      payload.effective_from ?? payload.effectiveFrom,
      "standingWork.effectiveFrom",
    ),
    status: requiredStandingWorkStatus(payload.status, "standingWork.status"),
    grantOrigin: normalizeGrantOrigin(
      payload.grant_origin ?? payload.grantOrigin,
      updatedBy,
    ),
    specOrigin: normalizeSpecOrigin(payload.spec_origin ?? payload.specOrigin),
    selectionBasis: normalizeSelectionBasis(
      payload.selection_basis ?? payload.selectionBasis,
    ),
    updatedBy,
    updatedAt: requiredString(
      payload.updated_at ?? payload.updatedAt,
      "standingWork.updatedAt",
    ),
    ack: normalizeWorkAck(payload.ack),
  };
}

function normalizeWorkResult(payload: unknown): WorkResult | null {
  if (payload === null || payload === undefined) return null;
  const record = requiredRecord(payload, "workResult");
  return {
    workId: requiredString(
      record.work_id ?? record.workId,
      "workResult.workId",
    ),
    agentId: requiredString(
      record.agent_id ?? record.agentId,
      "workResult.agentId",
    ),
    status: requiredString(record.status, "workResult.status"),
    detail: requiredString(record.detail, "workResult.detail"),
    reportedAt: requiredString(
      record.reported_at ?? record.reportedAt,
      "workResult.reportedAt",
    ),
  };
}

function normalizeOneShotWork(payload: any): OneShotWork {
  return {
    workId: requiredString(
      payload.work_id ?? payload.workId,
      "oneShotWork.workId",
    ),
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "oneShotWork.agentId",
    ),
    action: requiredString(payload.action, "oneShotWork.action"),
    spec: requiredString(payload.spec, "oneShotWork.spec"),
    scheduledAt: requiredString(
      payload.scheduled_at ?? payload.scheduledAt,
      "oneShotWork.scheduledAt",
    ),
    deadlineAt: requiredString(
      payload.deadline_at ?? payload.deadlineAt,
      "oneShotWork.deadlineAt",
    ),
    timeoutSeconds: requiredNumber(
      payload.timeout_seconds ?? payload.timeoutSeconds,
      "oneShotWork.timeoutSeconds",
    ),
    interruptible: requiredBoolean(
      payload.interruptible,
      "oneShotWork.interruptible",
    ),
    status: requiredString(payload.status, "oneShotWork.status"),
    pausedAt: nullableStringField(
      payload,
      ["paused_at", "pausedAt"],
      "oneShotWork.pausedAt",
    ),
    pausedTotalSeconds: requiredNumber(
      payload.paused_total_seconds ?? payload.pausedTotalSeconds,
      "oneShotWork.pausedTotalSeconds",
    ),
    attempt: requiredNumber(payload.attempt, "oneShotWork.attempt"),
    issuedBy: requiredString(
      payload.issued_by ?? payload.issuedBy,
      "oneShotWork.issuedBy",
    ),
    issuedAt: requiredString(
      payload.issued_at ?? payload.issuedAt,
      "oneShotWork.issuedAt",
    ),
    ack: normalizeWorkAck(payload.ack),
    result: normalizeWorkResult(payload.result),
  };
}

/** 本机上报的一个采集任务 / 手工输入（两者形状相同）。 */
function normalizeAgentLocalTask(payload: any): AgentLocalTaskView {
  return {
    inputId: requiredString(
      payload.input_id ?? payload.inputId,
      "agentLocalTask.inputId",
    ),
    path: requiredString(payload.path, "agentLocalTask.path"),
    startupPosition: requiredString(
      payload.startup_position ?? payload.startupPosition,
      "agentLocalTask.startupPosition",
    ),
  };
}

function normalizeAgentLocalStandingWork(
  payload: any,
): AgentLocalStandingWorkView {
  return {
    workId: requiredString(
      payload.work_id ?? payload.workId,
      "agentLocalStandingWork.workId",
    ),
    family: requiredString(payload.family, "agentLocalStandingWork.family"),
    // 本机状态是 agent 自报的开放值：认不出来不编造，但也不因此把整块判成坏数据。
    status: requiredString(payload.status, "agentLocalStandingWork.status"),
    planVersion: requiredNumber(
      payload.plan_version ?? payload.planVersion,
      "agentLocalStandingWork.planVersion",
    ),
    acknowledgedVersion: requiredNumber(
      payload.acknowledged_version ?? payload.acknowledgedVersion,
      "agentLocalStandingWork.acknowledgedVersion",
    ),
    effectiveFrom: requiredString(
      payload.effective_from ?? payload.effectiveFrom,
      "agentLocalStandingWork.effectiveFrom",
    ),
    tasks: requiredArray(payload.tasks, "agentLocalStandingWork.tasks").map(
      normalizeAgentLocalTask,
    ),
    collection: normalizeAgentLocalCollection(payload.collection),
  };
}

function optionalStringOrNull(value: unknown): string | null {
  const text = optionalStringValue(value).trim();
  return text === "" ? null : text;
}

function normalizeAgentCollectionReasons(
  payload: unknown,
): AgentCollectionReasonView[] | null {
  if (payload === null || payload === undefined) return null;
  if (!Array.isArray(payload)) return null;
  return payload.map((item, index) => {
    const at = `agentLocalCollection.reasons[${index}]`;
    const record = requiredRecord(item, at);
    return {
      kind: requiredString(record.kind, `${at}.kind`),
      subject: optionalStringValue(record.subject),
      detail: optionalStringValue(record.detail),
    };
  });
}

function normalizeAgentLocalCollection(
  payload: unknown,
): AgentLocalCollectionView | null {
  // 字段可选：旧 agentd 不报「采集结果」是正常的（与「报了 unknown」不是一回事）。
  if (payload === null || payload === undefined) return null;
  const record = requiredRecord(payload, "agentLocalCollection");
  const prerequisites = optionalStringOrNull(record.prerequisites);
  const result = optionalStringOrNull(record.result);
  // 两者都没有 = 形状不对：不能静默当成一个正常结论。
  if (!result && !prerequisites) {
    throw new Error(
      "agentLocalCollection must carry result or prerequisites",
    );
  }
  return {
    prerequisites,
    result,
    reasons: normalizeAgentCollectionReasons(record.reasons),
    observedAt: requiredString(
      record.observed_at ?? record.observedAt,
      "agentLocalCollection.observedAt",
    ),
  };
}

function normalizeAgentLocalOneShotWork(
  payload: any,
): AgentLocalOneShotWorkView {
  return {
    workId: requiredString(
      payload.work_id ?? payload.workId,
      "agentLocalOneShotWork.workId",
    ),
    action: requiredString(payload.action, "agentLocalOneShotWork.action"),
    status: requiredString(payload.status, "agentLocalOneShotWork.status"),
    execution: requiredString(
      payload.execution,
      "agentLocalOneShotWork.execution",
    ),
    scheduledAt: requiredString(
      payload.scheduled_at ?? payload.scheduledAt,
      "agentLocalOneShotWork.scheduledAt",
    ),
    deadlineAt: requiredString(
      payload.deadline_at ?? payload.deadlineAt,
      "agentLocalOneShotWork.deadlineAt",
    ),
    timeoutSeconds: requiredNumber(
      payload.timeout_seconds ?? payload.timeoutSeconds,
      "agentLocalOneShotWork.timeoutSeconds",
    ),
  };
}

/**
 * 规范化 `AgentLocalWorkView`（`AgentWorkView.local`）。
 *
 * 与 `local` 缺失/为 `null` **分开**：这里只在字段确实存在时调用。形状不对时
 * **不抛错**（那会把一个整页视图弄挂），而是把原因放进 `error` 并返回空骨架 ——
 * 与 `parseWorkSpec` 同一口径：「上报了但对不上契约」要能说出来，不能静默成「没上报」。
 */
function normalizeAgentLocalWorkView(payload: any): AgentLocalWorkView {
  try {
    const record = requiredRecord(payload, "agentWork.local");
    return {
      recordedAt: requiredString(
        record.recorded_at ?? record.recordedAt,
        "agentWork.local.recordedAt",
      ),
      gatewaySequence: requiredNumber(
        record.gateway_sequence ?? record.gatewaySequence,
        "agentWork.local.gatewaySequence",
      ),
      standing: requiredArray(record.standing, "agentWork.local.standing").map(
        normalizeAgentLocalStandingWork,
      ),
      oneShot: requiredArray(
        record.one_shot ?? record.oneShot,
        "agentWork.local.oneShot",
      ).map(normalizeAgentLocalOneShotWork),
      localInputs: requiredArray(
        record.local_inputs ?? record.localInputs,
        "agentWork.local.localInputs",
      ).map(normalizeAgentLocalTask),
      metricsIntervalSeconds: nullableNumberField(
        record,
        ["metrics_interval_seconds", "metricsIntervalSeconds"],
        "agentWork.local.metricsIntervalSeconds",
      ),
      error: null,
    };
  } catch (error) {
    return {
      recordedAt: "",
      gatewaySequence: 0,
      standing: [],
      oneShot: [],
      localInputs: [],
      metricsIntervalSeconds: null,
      error: (error as Error).message,
    };
  }
}

/** 规范化 `AgentWorkView`（`GET /api/v1/admin/agents/{agent_id}/work`）。 */
export function normalizeAgentWorkView(payload: any): AgentWorkView {
  const hasLocal = Object.prototype.hasOwnProperty.call(payload, "local");
  return {
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "agentWork.agentId",
    ),
    sequence: requiredNumber(payload.sequence, "agentWork.sequence"),
    standing: requiredArray(payload.standing ?? [], "agentWork.standing").map(
      normalizeStandingWork,
    ),
    oneShot: requiredArray(
      payload.one_shot ?? payload.oneShot ?? [],
      "agentWork.oneShot",
    ).map(normalizeOneShotWork),
    retiredStanding: requiredArray(
      payload.retired_standing ?? payload.retiredStanding ?? [],
      "agentWork.retiredStanding",
    ).map(normalizeStandingWork),
    settledOneShot: requiredArray(
      payload.settled_one_shot ?? payload.settledOneShot ?? [],
      "agentWork.settledOneShot",
    ).map(normalizeOneShotWork),
    generatedAt: requiredString(
      payload.generated_at ?? payload.generatedAt,
      "agentWork.generatedAt",
    ),
    // 缺键 / `null` 都当 `null`：旧网关/旧 agent 没这个字段是正常的，不能抛错。
    local:
      hasLocal && payload.local !== null && payload.local !== undefined
        ? normalizeAgentLocalWorkView(payload.local)
        : null,
  };
}

/** 规范化 `WorkReceipt`。 */
export function normalizeWorkReceipt(payload: any): WorkReceipt {
  return {
    workId: requiredString(
      payload.work_id ?? payload.workId,
      "workReceipt.workId",
    ),
    agentId: requiredString(
      payload.agent_id ?? payload.agentId,
      "workReceipt.agentId",
    ),
    workKind: requiredWorkKind(
      payload.work_kind ?? payload.workKind,
      "workReceipt.workKind",
    ),
    status: requiredString(payload.status, "workReceipt.status"),
    planVersion: requiredNumber(
      payload.plan_version ?? payload.planVersion,
      "workReceipt.planVersion",
    ),
    createdAt: requiredString(
      payload.created_at ?? payload.createdAt,
      "workReceipt.createdAt",
    ),
  };
}

/**
 * 某台 Agent 手上的工作（生效中的 + 未了结的一次性 + 历史留痕）。
 *
 * 不轮询：授权是**人工声明**，只在管理面操作时变化；但 Agent 的确认会随后到达
 * （它按 30s 的节拍拉快照），所以页面在提交操作后会主动失效重取，让「确认到了没有」可见。
 */
export async function fetchAgentWork(agentId: string): Promise<AgentWorkView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/work`,
  );
  return normalizeAgentWorkView(payload);
}

/** 授权/更新一份常驻工作。同一面再授一次 = 改这一份（版本 +1），不是多出一份。 */
export async function grantStandingWork(
  agentId: string,
  command: GrantStandingWorkCommand,
): Promise<WorkReceipt> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/work`,
    {
      method: "POST",
      body: JSON.stringify({
        work_kind: "Standing",
        family: command.family,
        spec: command.spec ?? "",
        ...(command.planVersion === undefined
          ? {}
          : { plan_version: command.planVersion }),
      }),
    },
  );
  return normalizeWorkReceipt(payload);
}

/** 批量授权里**成功**的一份：够页面说清「授权了哪份、期望版本几」。 */
export interface GrantedStandingWork {
  family: string;
  workId: string;
  planVersion: number;
}

/** 批量授权里**失败**的一份：面名 + 一句话原因。 */
export interface FailedStandingGrant {
  family: string;
  message: string;
}

/** 批量授权的结果：成功与失败**都**带回来（单份失败不影响其余）。 */
export interface GrantStandingWorkAllOutcome {
  granted: GrantedStandingWork[];
  failed: FailedStandingGrant[];
}

/**
 * 一次授权多条常驻工作（工作页上的「全部授权」）。
 *
 * 网关只有**一份工作一个请求**的授权接口（没有批量端点），所以这里在前端**串行**提交：
 * 串行不会让多份授权同时去推网关的授权序号，部分失败时的先后也是确定的。
 * 单份失败**不中断**其余 —— 每一份的结果都带回来，页面据此说清哪一份没成（而不是
 * 一个「批量失败」把已经成功的几份也说得像没成）。
 */
export async function grantStandingWorkAll(
  agentId: string,
  families: readonly string[],
): Promise<GrantStandingWorkAllOutcome> {
  const granted: GrantedStandingWork[] = [];
  const failed: FailedStandingGrant[] = [];
  for (const family of families) {
    try {
      const receipt = await grantStandingWork(agentId, { family });
      granted.push({
        family,
        workId: receipt.workId,
        planVersion: receipt.planVersion,
      });
    } catch (error) {
      failed.push({ family, message: grantFailureMessage(error) });
    }
  }
  return { granted, failed };
}

/** 批量授权里单份失败的一句话原因（带状态码与后端正文，页面直接列出来）。 */
function grantFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.detail
      ? t("HTTP {status}：{detail}", "HTTP {status}: {detail}", {
          status: error.status,
          detail: error.detail,
        })
      : `HTTP ${error.status}`;
  }
  return t(
    "响应不符合当前契约",
    "Response does not match the current contract",
  );
}

/** 派一件一次性工作（有期限与终态；agentd 侧的执行尚未实现）。 */
export async function grantOneShotWork(
  agentId: string,
  command: GrantOneShotWorkCommand,
): Promise<WorkReceipt> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/work`,
    {
      method: "POST",
      body: JSON.stringify({
        work_kind: "OneShot",
        action: command.action,
        spec: command.spec,
        deadline_at: command.deadlineAt,
        timeout_seconds: command.timeoutSeconds,
        ...(command.scheduledAt ? { scheduled_at: command.scheduledAt } : {}),
      }),
    },
  );
  return normalizeWorkReceipt(payload);
}

/**
 * 撤回一份工作：常驻 → revoked（撤销授权），一次性 → canceled（取消未了结的活）。
 *
 * `reason_code` 是留痕用的（当前网关只收下、还没落库）。
 */
export async function revokeWork(
  agentId: string,
  workId: string,
  reasonCode: string,
): Promise<WorkReceipt> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/work/${encodeURIComponent(workId)}/revoke`,
    { method: "POST", body: JSON.stringify({ reason_code: reasonCode }) },
  );
  return normalizeWorkReceipt(payload);
}

/** 暂停一份工作：保留授权与版本，Agent「暂不做但仍持有」。 */
export async function pauseWork(
  agentId: string,
  workId: string,
): Promise<WorkReceipt> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/work/${encodeURIComponent(workId)}/pause`,
    { method: "POST" },
  );
  return normalizeWorkReceipt(payload);
}

/** 恢复一份被暂停的工作：仍用暂停前的同一版本，不重新审定。 */
export async function resumeWork(
  agentId: string,
  workId: string,
): Promise<WorkReceipt> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/work/${encodeURIComponent(workId)}/resume`,
    { method: "POST" },
  );
  return normalizeWorkReceipt(payload);
}

/**
 * 归档某台 Agent 的用途判定（采集范围变更的前置）。
 *
 * 分类必须与该机器**已观测到的平台**一致：网关在没上报过事实时回 400（不默认放行）。
 */
export async function classifyAgentPurpose(
  agentId: string,
  command: ClassifyAgentPurposeCommand,
): Promise<AgentClassification> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/classification`,
    {
      method: "POST",
      body: JSON.stringify({
        machine_class: command.machineClass,
        ...(command.suggestionId
          ? { suggestion_id: command.suggestionId }
          : {}),
        ...(command.note ? { note: command.note } : {}),
      }),
    },
  );
  return normalizeAgentClassification(payload);
}

// ─────────────────────────────────────────────────────────────────────────────
// 采集内容目录（管理面 `GET /api/v1/admin/content`）
// ─────────────────────────────────────────────────────────────────────────────

function normalizeFamilyReadiness(
  platform: string,
  payload: any,
): FamilyReadinessView {
  return {
    family: requiredString(payload.family, "familyReadiness.family"),
    // 平台在**父级**（网关的 readiness 是按平台分组的），这里摊平到每一条上，
    // 页面侧就只需要一份扁平清单（按平台筛选是取用方的事）。
    platform,
    activeUnits: requiredNumber(
      payload.active_units ?? payload.activeUnits,
      "familyReadiness.activeUnits",
    ),
    parseReadyUnits: requiredNumber(
      payload.parse_ready_units ?? payload.parseReadyUnits,
      "familyReadiness.parseReadyUnits",
    ),
    totalUnits: requiredNumber(
      payload.total_units ?? payload.totalUnits,
      "familyReadiness.totalUnits",
    ),
    ready: requiredBoolean(payload.ready, "familyReadiness.ready"),
    // 解析就绪是**独立**的一轴（不参与闸门）：缺字段时不当 false 默认，
    // 否则服务端一漂移，页面就会把“不知道能不能归类”默默说成“不能归类”。
    parseReady: requiredBoolean(
      payload.parse_ready,
      "familyReadiness.parseReady",
    ),
  };
}

function normalizeContentTemplate(payload: any): ContentTemplateView {
  return {
    templateId: requiredString(
      payload.template_id ?? payload.templateId,
      "contentTemplate.templateId",
    ),
    machineClass: requiredMachineClass(
      payload.machine_class ?? payload.machineClass,
      "contentTemplate.machineClass",
    ),
    platform: requiredString(payload.platform, "contentTemplate.platform"),
    status: requiredString(payload.status, "contentTemplate.status"),
    familyScope: requiredStringArray(
      payload.family_scope ?? payload.familyScope ?? [],
      "contentTemplate.familyScope",
    ),
    capabilityScope: requiredStringArray(
      payload.capability_scope ?? payload.capabilityScope ?? [],
      "contentTemplate.capabilityScope",
    ),
  };
}

function normalizeContentFamily(payload: any): ContentFamilyView {
  const record = requiredRecord(payload, "contentFamily");
  const contentKindRaw = record.content_kind ?? record.contentKind;
  const impactScopeRaw = record.impact_scope ?? record.impactScope;
  const exploitabilityRaw = record.exploitability;
  const policyTierRaw = record.policy_tier ?? record.policyTier;
  return {
    id: requiredString(record.id, "contentFamily.id"),
    scope:
      typeof record.scope === "string" && record.scope.trim() !== ""
        ? record.scope
        : undefined,
    contentKind: typeof contentKindRaw === "string" ? contentKindRaw : undefined,
    impactScope:
      typeof impactScopeRaw === "string" ? impactScopeRaw : undefined,
    exploitability:
      typeof exploitabilityRaw === "string" ? exploitabilityRaw : undefined,
    policyTier: typeof policyTierRaw === "string" ? policyTierRaw : undefined,
    platforms: requiredArray(
      record.platforms ?? [],
      "contentFamily.platforms",
    ).map((value, index) =>
      requiredString(value, `contentFamily.platforms[${index}]`),
    ),
    semanticsVersion: requiredNumber(
      record.semantics_version ?? record.semanticsVersion ?? 0,
      "contentFamily.semanticsVersion",
    ),
    // D8：优先读 origins；旧网关只有 host_configured 别名时派生兼容值。
    origins:
      Array.isArray(record.origins) && record.origins.length > 0
        ? record.origins.map((value: any, index: number) =>
            requiredString(value, `contentFamily.origins[${index}]`),
          )
        : (record.host_configured ?? record.hostConfigured) === true
          ? ["curated", "host_config"]
          : ["curated"],
    hostConfigured:
      (Array.isArray(record.origins) && record.origins.includes("host_config")) ||
      (record.host_configured ?? record.hostConfigured) === true,
    nameZh: requiredString(
      record.name_zh ?? record.nameZh ?? "",
      "contentFamily.nameZh",
    ),
    nameEn: requiredString(
      record.name_en ?? record.nameEn ?? "",
      "contentFamily.nameEn",
    ),
    summaryZh: requiredString(
      record.summary_zh ?? record.summaryZh ?? "",
      "contentFamily.summaryZh",
    ),
    summaryEn: requiredString(
      record.summary_en ?? record.summaryEn ?? "",
      "contentFamily.summaryEn",
    ),
  };
}

function normalizeContentUnitSource(
  payload: any,
  field: string,
): ContentUnitSourceView {
  const record = requiredRecord(payload, field);
  return {
    kind: requiredString(record.kind, `${field}.kind`),
    target: requiredString(record.target, `${field}.target`),
    multiline: requiredString(record.multiline ?? "none", `${field}.multiline`),
    suffixes: optionalStringArray(record, ["suffixes"], `${field}.suffixes`),
    excludeGlobs: optionalStringArray(
      record,
      ["exclude_globs", "excludeGlobs"],
      `${field}.excludeGlobs`,
    ),
    filters: optionalContainerFilters(record, ["filters"], `${field}.filters`),
    dropIfContains: optionalStringArray(
      record,
      ["drop_if_contains", "dropIfContains"],
      `${field}.dropIfContains`,
    ),
    executable: requiredBoolean(record.executable, `${field}.executable`),
  };
}

function normalizeContentUnit(payload: any, index: number): ContentUnitView {
  const field = `contentCatalog.units[${index}]`;
  const record = requiredRecord(payload, field);
  return {
    unitId: requiredString(record.unit_id ?? record.unitId, `${field}.unitId`),
    family: requiredString(record.family, `${field}.family`),
    platform: requiredString(record.platform, `${field}.platform`),
    capability: requiredString(record.capability, `${field}.capability`),
    match: requiredString(record.match ?? "", `${field}.match`),
    ruleRef: requiredString(
      record.rule_ref ?? record.ruleRef ?? "",
      `${field}.ruleRef`,
    ),
    requiresPrivilege: requiredString(
      record.requires_privilege ?? record.requiresPrivilege,
      `${field}.requiresPrivilege`,
    ),
    status: requiredString(record.status, `${field}.status`),
    collectReady: requiredBoolean(
      record.collect_ready ?? record.collectReady,
      `${field}.collectReady`,
    ),
    parseReady: requiredBoolean(
      record.parse_ready ?? record.parseReady,
      `${field}.parseReady`,
    ),
    executable: requiredBoolean(record.executable, `${field}.executable`),
    // `search_roots` / `min_agentd_version`：旧网关不返回，补空值（页面不显示那两列）。
    searchRoots: optionalStringArray(
      record,
      ["search_roots", "searchRoots"],
      `${field}.searchRoots`,
    ),
    minAgentdVersion: optionalStringField(
      record,
      ["min_agentd_version", "minAgentdVersion"],
      `${field}.minAgentdVersion`,
    ),
    sources: requiredArray(record.sources ?? [], `${field}.sources`).map(
      (source, sourceIndex) =>
        normalizeContentUnitSource(source, `${field}.sources[${sourceIndex}]`),
    ),
  };
}

export function normalizeContentCatalog(payload: any): ContentCatalogView {
  return {
    catalogVersion: requiredNumber(
      payload.catalog_version ?? payload.catalogVersion,
      "contentCatalog.catalogVersion",
    ),
    supersededBy: (() => {
      const value = presentField(
        payload,
        ["superseded_by", "supersededBy"],
        "contentCatalog.supersededBy",
      );
      if (value === null) return null;
      return requiredNumber(value, "contentCatalog.supersededBy");
    })(),
    // 词表是**数据**：旧网关不返回它，补空数组让页面回落成面 ID（不要编造文案）。
    families: requiredArray(
      payload.families ?? [],
      "contentCatalog.families",
    ).map(normalizeContentFamily),
    // 单元明细：旧网关不返回，补空数组（全景页只能列面，不能展开）。
    units: requiredArray(payload.units ?? [], "contentCatalog.units").map(
      normalizeContentUnit,
    ),
    templates: requiredArray(
      payload.templates ?? [],
      "contentCatalog.templates",
    ).map(normalizeContentTemplate),
    // 网关的 readiness 是**按平台分组**的（`[{platform, families:[…]}]`）；
    // 摊平成一条一面，因为页面的问题是「这个面能不能派」，而不是「有哪些平台」。
    readiness: requiredArray(
      payload.readiness ?? [],
      "contentCatalog.readiness",
    ).flatMap((group, index) => {
      const record = requiredRecord(
        group,
        `contentCatalog.readiness[${index}]`,
      );
      const platform = requiredString(
        record.platform,
        `contentCatalog.readiness[${index}].platform`,
      );
      return requiredArray(
        record.families ?? [],
        `contentCatalog.readiness[${index}].families`,
      ).map((entry) => normalizeFamilyReadiness(platform, entry));
    }),
  };
}

/**
 * 已装载的采集内容目录（模板 + 各平台各面的就绪度）。
 *
 * 关闭内容目录（未配 `[content]`）时网关回 503 —— 页面据此说「内容目录未装载」，
 * 而不是把它渲染成「一个面都不能派」。
 */
export async function fetchContentCatalog(): Promise<ContentCatalogView> {
  const payload = await requestJson<unknown>("/api/v1/admin/content");
  return normalizeContentCatalog(payload);
}

/** 采集运行时设置（D6）：`auto_baseline_enabled` 的管理面覆盖。 */
export interface CollectionSettingsView {
  autoBaselineEnabled: boolean;
  /** 生效值来源：`store`（管理面覆盖）| `config`（启动配置默认值）。 */
  source: "store" | "config";
  configDefault: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

function normalizeCollectionSettings(payload: any): CollectionSettingsView {
  const record = requiredRecord(payload, "collectionSettings");
  const enabled = record.auto_baseline_enabled ?? record.autoBaselineEnabled;
  if (typeof enabled !== "boolean") {
    throw new Error(
      "Invalid API response: missing collectionSettings.autoBaselineEnabled",
    );
  }
  const source = record.source === "store" ? "store" : "config";
  return {
    autoBaselineEnabled: enabled,
    source,
    configDefault:
      typeof record.config_default === "boolean"
        ? record.config_default
        : enabled,
    updatedBy: optionalStringOrNull(record.updated_by ?? record.updatedBy),
    updatedAt: optionalStringOrNull(record.updated_at ?? record.updatedAt),
  };
}

export async function fetchCollectionSettings(): Promise<CollectionSettingsView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/collection/settings",
  );
  return normalizeCollectionSettings(payload);
}

export async function updateCollectionSettings(input: {
  autoBaselineEnabled: boolean;
}): Promise<CollectionSettingsView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/collection/settings",
    {
      method: "PUT",
      body: JSON.stringify({ auto_baseline_enabled: input.autoBaselineEnabled }),
    },
  );
  return normalizeCollectionSettings(payload);
}

/** 暴露面网络暴露等级：0 互联网暴露 / 1 办公网暴露 / 2 开发网 / 3 生产网 / 4 机密网。 */
export type ExposureNetworkLevel = 0 | 1 | 2 | 3 | 4;

/** 暴露面网络暴露等级设置（管理面单例设置；未设置 = null → 报告 `threat_level = unknown`）。 */
export interface ExposureSettingsView {
  /** 当前网络暴露等级；null = 未设置。 */
  networkLevel: ExposureNetworkLevel | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

function parseExposureNetworkLevel(
  value: unknown,
  fieldName: string,
): ExposureNetworkLevel | null {
  const level = optionalNumber(value, fieldName);
  if (level === null) return null;
  if (level !== 0 && level !== 1 && level !== 2 && level !== 3 && level !== 4) {
    throw new Error(`Invalid API response: ${fieldName} out of range`);
  }
  return level;
}

export function normalizeExposureSettings(
  payload: unknown,
): ExposureSettingsView {
  const record = requiredRecord(payload, "exposureSettings");
  const rawLevel =
    "network_level" in record ? record.network_level : record.networkLevel;
  if (rawLevel === undefined) {
    throw new Error(
      "Invalid API response: missing exposureSettings.network_level",
    );
  }
  return {
    networkLevel: parseExposureNetworkLevel(
      rawLevel,
      "exposureSettings.network_level",
    ),
    updatedBy: optionalStringOrNull(record.updated_by ?? record.updatedBy),
    updatedAt: optionalStringOrNull(record.updated_at ?? record.updatedAt),
  };
}

export async function fetchExposureSettings(): Promise<ExposureSettingsView> {
  const payload = await requestJson<unknown>("/api/v1/admin/exposure/settings");
  return normalizeExposureSettings(payload);
}

/** 保存网络暴露等级（立即生效，不重启网关）。 */
export async function updateExposureSettings(input: {
  networkLevel: ExposureNetworkLevel;
}): Promise<ExposureSettingsView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/exposure/settings",
    {
      method: "PUT",
      body: JSON.stringify({ network_level: input.networkLevel }),
    },
  );
  return normalizeExposureSettings(payload);
}

/** 清除设置：回到未设置（报告 `threat_level = unknown`）。 */
export async function clearExposureSettings(): Promise<ExposureSettingsView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/exposure/settings",
    { method: "DELETE" },
  );
  return normalizeExposureSettings(payload);
}

/** 办公灯塔运行态开关（管理面单例设置；未设置时默认开启）。 */
export interface LightSettingsView {
  enabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export function normalizeLightSettings(payload: unknown): LightSettingsView {
  const record = requiredRecord(payload, "lightSettings");
  const rawEnabled = record.enabled;
  if (typeof rawEnabled !== "boolean") {
    throw new Error("Invalid API response: lightSettings.enabled must be boolean");
  }
  return {
    enabled: rawEnabled,
    updatedBy: optionalStringOrNull(record.updated_by ?? record.updatedBy),
    updatedAt: optionalStringOrNull(record.updated_at ?? record.updatedAt),
  };
}

export async function fetchLightSettings(): Promise<LightSettingsView> {
  const payload = await requestJson<unknown>("/api/v1/admin/light/settings");
  return normalizeLightSettings(payload);
}

/** 切换办公灯塔开关（立即生效，不重启网关）。 */
export async function updateLightSettings(input: {
  enabled: boolean;
}): Promise<LightSettingsView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/light/settings",
    { method: "PUT", body: JSON.stringify({ enabled: input.enabled }) },
  );
  return normalizeLightSettings(payload);
}

// ─────────────────────────────────────────────────────────────────────────────
// 采集日志（管理面 `GET /api/v1/admin/logs`）
//
// 日志链路：agentd → warp-parse（数据面）→ 网关内部接入端点 → 网关主机上的
// **本地 NDJSON 文件**（没有数据库表）。服务端读的是文件尾部窗口，返回最新的
// N 条（写入顺序，旧 → 新）；`truncated` 表示窗口被裁剪，`file` 指向原文文件。
// ─────────────────────────────────────────────────────────────────────────────

function normalizeAgentLogRecord(
  value: unknown,
  fieldName: string,
): AgentLogRecord {
  const record = requiredRecord(value, fieldName);
  return {
    agentId: presentStringField(
      record,
      ["agent_id", "agentId"],
      `${fieldName}.agentId`,
    ),
    // 采集面 / 采集单元：**由网关补齐**（落盘时就是字符串，本机手工输入的输入是空串），
    // 所以这两个键必须在响应里 —— 缺了说明对面不是当前契约，别默认成空值糊过去。
    family: presentStringField(record, ["family"], `${fieldName}.family`),
    unit: presentStringField(record, ["unit"], `${fieldName}.unit`),
    observedAt: presentStringField(
      record,
      ["observed_at", "observedAt"],
      `${fieldName}.observedAt`,
    ),
    seq: presentNumberField(record, ["seq"], `${fieldName}.seq`),
    category: presentStringField(record, ["category"], `${fieldName}.category`),
    logDesc: presentStringField(
      record,
      ["log_desc", "logDesc"],
      `${fieldName}.logDesc`,
    ),
    // 原文**可以含换行**：它是一个完整的字符串，不是「一行」。
    raw: presentStringField(record, ["raw"], `${fieldName}.raw`),
    receivedAt: presentStringField(
      record,
      ["received_at", "receivedAt"],
      `${fieldName}.receivedAt`,
    ),
  };
}

/**
 * 规范化「采集日志」视图。
 *
 * `logs` 数组本身必须存在 —— 与「暂时没有日志」是两回事：后者是 200 + 空数组，
 * 不是缺字段。`truncated` / `file` 是这一页判断「是不是全集」与「去哪个文件取原文」
 * 的两个依据，不能静默丢掉。
 */
export function normalizeAgentLogs(payload: unknown): AgentLogsView {
  const root = requiredRecord(payload, "agentLogs");
  return {
    logs: requiredArray(
      presentField(root, ["logs"], "agentLogs.logs"),
      "agentLogs.logs",
    ).map((entry, index) =>
      normalizeAgentLogRecord(entry, `agentLogs.logs[${index}]`),
    ),
    limit: presentNumberField(root, ["limit"], "agentLogs.limit"),
    truncated: presentBooleanField(root, ["truncated"], "agentLogs.truncated"),
    file: presentStringField(root, ["file"], "agentLogs.file"),
  };
}

/** 「采集日志」查询参数：三者都可选，省略即不约束。 */
export interface ViewAgentLogsQuery {
  /** 按 agent_id 过滤；省略 = 返回所有 Agent 的记录。 */
  agentId?: string;
  /**
   * 按**采集面**过滤（闭集，如 `ServiceLifecycle`）；省略 = 所有面。
   *
   * 为什么需要它：正文规则未就绪时 `category` 恒为泛化的 `agent.log`，
   * 面是唯一能把「这些是 launchd 的、那些是 wifi 的」分开的字段。
   * 值大小写敏感、原样透传 —— 它按面名逐字比对（不是模糊匹配）。
   */
  family?: string;
  /** 条数上限；后端夹到 1..1000（默认 200）。 */
  limit?: number;
}

/**
 * 读取网关主机上的采集日志（文件尾部窗口，最新 N 条）。
 *
 * `agent_id` / `family` / `limit` 都是可选查询参数：省略 agent_id 返回所有 Agent 的记录，
 * 省略 family 返回所有采集面的记录；limit 由后端夹到 1..1000（默认 200），前端**不重复夹取**
 * —— 夹取口径只留一处真相，页面据响应里的 `limit` / `truncated` 如实呈现。
 */
export async function viewAgentLogs(
  query: ViewAgentLogsQuery = {},
): Promise<AgentLogsView> {
  const params = new URLSearchParams();
  if (query.agentId) params.set("agent_id", query.agentId);
  if (query.family) params.set("family", query.family);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  const search = params.toString();
  const payload = await requestJson<unknown>(
    `/api/v1/admin/logs${search ? `?${search}` : ""}`,
  );
  return normalizeAgentLogs(payload);
}

// ─────────────────────────────────────────────────────────────────────────────
// 灰度发布计划（模型 `Control.Rollout`）
//
// 计划是**编排层**：把升级（今天唯一的动作）按阶段铺到机队。管理面要能回答：这份计划
// 铺到谁、铺到第几阶段、每台成没成、失败/回滚的原因。计划本身不存工作内容 —— `spec`
// 只在计划这一行，逐目标条目只记 work_id 与结果（由 agentd 上报回填，网关折算成条目状态）。
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 新建一份灰度发布计划（模型 `AdminCreateRolloutPlan`）。
 *
 * **阶段不由客户端切**：只给目标与阶段数，阶段切分与闸门策略由**服务端**按阶梯决定
 * （与中心同一套口径，见 `wist-release::rollout`）。前端的阶梯只用来**预览**。
 */
export interface CreateRolloutPlanCommand {
  /** 动作面：今天只有 `upgrade`。 */
  action: string;
  /** 动作参数（JSON 字符串）；`upgrade` 用 `jsonUpgradeSpec` 从结构化字段拼。 */
  spec: string;
  /** 计划要铺到的目标（agent_id）。 */
  targetIds: string[];
  /** 灰度阶段数（1 个金丝雀 → 10% → 30% → 70% → 全量）。 */
  phaseCount: number;
  /** RFC3339 绝对截止。 */
  deadlineAt: string;
  /** 执行预算（秒），必须为正。 */
  timeoutSeconds: number;
  /** 每个阶段内同时执行的台数（0 = 不节流、全量同时）。 */
  batchSize: number;
}

/**
 * 拼「升级计划」的 `spec`（与存储的计划同形，**不是** agentd 吃的形状）。
 *
 * 两种选择方式：
 * - **按版本**（推荐）：只给 `targetVersion`，制品由**网关**在派活时按每个目标 agent 的平台
 *   从已录入的安装包里解析（与中心按网关平台派生 gops/gx 制品同一思路）；
 * - **显式制品**（旧）：同时给 `packageUrl` 与 `packageSha256`，整份计划原样透传给所有目标。
 *
 * `package_url` / `package_sha256` **成对可省**：两个都非空才写；否则不写 —— 那就是「按版本」。
 * `target_version` 留空也不写。`allow_downgrade` 只有 `true` 才写（旧 spec 字节口径不变）。
 */
export function jsonUpgradeSpec(input: {
  targetVersion?: string;
  packageUrl?: string;
  packageSha256?: string;
  allowDowngrade?: boolean;
}): string {
  const target = input.targetVersion?.trim();
  const packageUrl = input.packageUrl?.trim() ?? "";
  const packageSha256 = input.packageSha256?.trim() ?? "";
  const hasExplicitPackage = packageUrl !== "" && packageSha256 !== "";
  return JSON.stringify({
    ...(target ? { target_version: target } : {}),
    ...(hasExplicitPackage
      ? { package_url: packageUrl, package_sha256: packageSha256 }
      : {}),
    ...(input.allowDowngrade === true ? { allow_downgrade: true } : {}),
  });
}

/**
 * 解析「升级计划」的 `spec`（与 `jsonUpgradeSpec` 反向）。
 *
 * `target_version` 与 `package_url` / `package_sha256` 都**可省**：
 * - 按版本的计划只有 `target_version`（制品由网关按目标平台解析），所以 `packageUrl` 缺省
 *   返回 `null`、**不当成错误**；
 * - 显式制品的旧计划则带 `package_url` / `package_sha256`。
 *
 * `allow_downgrade` 也是可省的，缺省读作 `false`。解析失败**不抛错**，而是把原文与原因交给
 * 页面如实呈现。
 */
export function parseUpgradeSpec(raw: string): {
  targetVersion: string | null;
  packageUrl: string | null;
  packageSha256: string | null;
  allowDowngrade: boolean;
  raw: string;
  error: string | null;
} {
  try {
    const record = requiredRecord(JSON.parse(raw), "upgradeSpec");
    return {
      targetVersion: optionalStringField(
        record,
        ["target_version", "targetVersion"],
        "upgradeSpec.targetVersion",
      ),
      packageUrl: optionalStringField(
        record,
        ["package_url", "packageUrl"],
        "upgradeSpec.packageUrl",
      ),
      packageSha256: optionalStringField(
        record,
        ["package_sha256", "packageSha256"],
        "upgradeSpec.packageSha256",
      ),
      allowDowngrade: optionalBooleanField(
        record,
        ["allow_downgrade", "allowDowngrade"],
        "upgradeSpec.allowDowngrade",
      ),
      raw,
      error: null,
    };
  } catch (error) {
    return {
      targetVersion: null,
      packageUrl: null,
      packageSha256: null,
      allowDowngrade: false,
      raw,
      error: (error as Error).message,
    };
  }
}

function normalizeRolloutPhase(payload: unknown): RolloutPhaseView {
  const record = requiredRecord(payload, "rolloutPhase");
  return {
    phaseIndex: requiredNumber(
      presentField(
        record,
        ["phase_index", "phaseIndex"],
        "rolloutPhase.phaseIndex",
      ),
      "rolloutPhase.phaseIndex",
    ),
    targetIds: requiredArray(
      presentField(
        record,
        ["target_ids", "targetIds"],
        "rolloutPhase.targetIds",
      ),
      "rolloutPhase.targetIds",
    ).map((target, index) =>
      requiredString(target, `rolloutPhase.targetIds[${index}]`),
    ),
    advanceRule: requiredString(
      presentField(
        record,
        ["advance_rule", "advanceRule"],
        "rolloutPhase.advanceRule",
      ),
      "rolloutPhase.advanceRule",
    ),
    status: requiredString(record.status, "rolloutPhase.status"),
  };
}

/** 规范化一份计划（`/rollout-plans` 列表项与单份返回同一形状）。 */
export function normalizeRolloutPlan(payload: unknown): RolloutPlanView {
  const record = requiredRecord(payload, "rolloutPlan");
  return {
    planId: requiredString(
      presentField(record, ["plan_id", "planId"], "rolloutPlan.planId"),
      "rolloutPlan.planId",
    ),
    action: requiredString(record.action, "rolloutPlan.action"),
    spec: requiredString(record.spec, "rolloutPlan.spec"),
    deadlineAt: requiredString(
      presentField(
        record,
        ["deadline_at", "deadlineAt"],
        "rolloutPlan.deadlineAt",
      ),
      "rolloutPlan.deadlineAt",
    ),
    timeoutSeconds: requiredNumber(
      presentField(
        record,
        ["timeout_seconds", "timeoutSeconds"],
        "rolloutPlan.timeoutSeconds",
      ),
      "rolloutPlan.timeoutSeconds",
    ),
    phases: requiredArray(record.phases, "rolloutPlan.phases").map(
      normalizeRolloutPhase,
    ),
    batchSize: requiredNumber(
      presentField(
        record,
        ["batch_size", "batchSize"],
        "rolloutPlan.batchSize",
      ),
      "rolloutPlan.batchSize",
    ),
    currentPhase: requiredNumber(
      presentField(
        record,
        ["current_phase", "currentPhase"],
        "rolloutPlan.currentPhase",
      ),
      "rolloutPlan.currentPhase",
    ),
    status: requiredString(record.status, "rolloutPlan.status"),
    createdBy: requiredString(
      presentField(
        record,
        ["created_by", "createdBy"],
        "rolloutPlan.createdBy",
      ),
      "rolloutPlan.createdBy",
    ),
    createdAt: requiredString(
      presentField(
        record,
        ["created_at", "createdAt"],
        "rolloutPlan.createdAt",
      ),
      "rolloutPlan.createdAt",
    ),
    approvedBy: nullableStringField(
      record,
      ["approved_by", "approvedBy"],
      "rolloutPlan.approvedBy",
    ),
    approvedAt: nullableStringField(
      record,
      ["approved_at", "approvedAt"],
      "rolloutPlan.approvedAt",
    ),
  };
}

function normalizeRolloutPlanEntry(payload: unknown): RolloutPlanEntryView {
  const record = requiredRecord(payload, "rolloutEntry");
  return {
    targetId: requiredString(
      presentField(record, ["target_id", "targetId"], "rolloutEntry.targetId"),
      "rolloutEntry.targetId",
    ),
    workId: nullableStringField(
      record,
      ["work_id", "workId"],
      "rolloutEntry.workId",
    ),
    status: requiredString(record.status, "rolloutEntry.status"),
    detail: requiredString(record.detail, "rolloutEntry.detail"),
    updatedAt: requiredString(
      presentField(
        record,
        ["updated_at", "updatedAt"],
        "rolloutEntry.updatedAt",
      ),
      "rolloutEntry.updatedAt",
    ),
  };
}

/** 规范化一份计划详情（`GET /api/v1/admin/rollout-plans/{plan_id}`）。 */
export function normalizeRolloutPlanDetail(
  payload: unknown,
): RolloutPlanDetailView {
  const record = requiredRecord(payload, "rolloutPlanDetail");
  return {
    plan: normalizeRolloutPlan(record.plan),
    entries: requiredArray(record.entries, "rolloutPlanDetail.entries").map(
      normalizeRolloutPlanEntry,
    ),
  };
}

/** 列出网关下的灰度发布计划（读投影，不轮询：只在管理面操作时变化）。 */
export async function fetchRolloutPlans(): Promise<RolloutPlanView[]> {
  const payload = await requestJson<unknown>("/api/v1/admin/rollout-plans");
  return requiredArray(payload, "rolloutPlans").map(normalizeRolloutPlan);
}

/** 查看一份计划及其逐台进度。 */
export async function fetchRolloutPlan(
  planId: string,
): Promise<RolloutPlanDetailView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/rollout-plans/${encodeURIComponent(planId)}`,
  );
  return normalizeRolloutPlanDetail(payload);
}

/** 创建一份计划（落成 `draft`，等批准后才展开成工作）。 */
export async function createRolloutPlan(
  command: CreateRolloutPlanCommand,
): Promise<RolloutPlanView> {
  const payload = await requestJson<unknown>("/api/v1/admin/rollout-plans", {
    method: "POST",
    body: JSON.stringify({
      action: command.action,
      spec: command.spec,
      target_ids: command.targetIds,
      phase_count: command.phaseCount,
      deadline_at: command.deadlineAt,
      timeout_seconds: command.timeoutSeconds,
      batch_size: command.batchSize,
    }),
  });
  return normalizeRolloutPlan(payload);
}

/** 批准一份计划：进入第一阶段，为阶段内每个 target 生成一件一次性工作。 */
export async function approveRolloutPlan(
  planId: string,
): Promise<RolloutPlanView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/rollout-plans/approve",
    { method: "POST", body: JSON.stringify({ plan_id: planId }) },
  );
  return normalizeRolloutPlan(payload);
}

/** 推进到下一阶段（`advance_rule = manual` 的阶段由人工确认后点这个）。 */
export async function advanceRolloutPlan(
  planId: string,
): Promise<RolloutPlanView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/rollout-plans/advance",
    { method: "POST", body: JSON.stringify({ plan_id: planId }) },
  );
  return normalizeRolloutPlan(payload);
}

/**
 * 重试计划里**失败**的目标。
 *
 * `targetIds` 省略 / 为空 = 该计划里**所有**失败目标。网关会为每个目标派一件**新**升级工作
 * （新的 `work_id` —— agentd 只对没跑过的 id 才起升级器），并把计划 / 阶段重开为 `rolling`。
 */
export async function retryRolloutPlan(
  planId: string,
  targetIds: string[] = [],
): Promise<RolloutPlanView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/rollout-plans/retry",
    {
      method: "POST",
      body: JSON.stringify({ plan_id: planId, target_ids: targetIds }),
    },
  );
  return normalizeRolloutPlan(payload);
}

/**
 * 放弃（取消）一份计划：只对 `draft` / `rolling` 有效。
 *
 * 网关把计划与未完成的阶段/条目标记 `canceled`，并撤回在飞的一次性升级工作；
 * 已成功 / 已失败的结果保留。取消后不可恢复（要继续升级请新建计划）。
 */
export async function cancelRolloutPlan(
  planId: string,
): Promise<RolloutPlanView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/rollout-plans/cancel",
    { method: "POST", body: JSON.stringify({ plan_id: planId }) },
  );
  return normalizeRolloutPlan(payload);
}

// ── 知识库内容（策展数据）的管理与发布 ───────────────────────────────────────
//
// 网关的「知识库」= 采集目录 / 采集包 / 采集模板 + 用途规则 + 发现策略这五份策展数据。
// 它们**不再**从配置文件装载（`[content]` / `[purpose]` / `[discovery]` 的 `*_file` 已退役），
// 而是像 Agent 安装包一样由管理面录入、激活、回滚，且**不重启热加载**（设计
// `wist-gateway/docs/design/knowledge-content-management.md` §8.1）。
//
// 三件事在这里被钉住：
//   1. **录入 ≠ 生效**：`POST …/packages` 只落盘登记，`POST …/packages/{id}/activate` 才切指针；
//   2. **空载不是错误**：`GET …/knowledge` 回 `configured: false` + `hint`，页面据此给「怎么办」；
//   3. **错误正文是统一信封 `{error:{code, message}}`**（`api::error::ProtocolError`），`requestJson`
//      统一解出 `code` / `message`（`ApiError.code` / `.detail`），页面靠 `code` 分辨「包不对」与「网关换了库」。

/** 网关**当前生效**的知识库内容（`GET /api/v1/admin/knowledge`）。 */
export interface KnowledgeView {
  /**
   * `none`（空载）| `config-files`（从配置文件装载，过渡态）| `package`（管理面登记的包）
   * | `dir`（**出厂初始包**：`[knowledge] source_dir`，有内容但不走管理面）。
   */
  source: string;
  /** `false` = 空载。**不是错误**：此时不产「系统类型」与用途建议，发现策略用 agentd 内建默认值。 */
  configured: boolean;
  /** 生效包的 id（`kbp-<tarball sha256 前 16>`）；空载 / 过渡态为 `null`。 */
  packageId: string | null;
  /** 世代号：每次激活 +1。派生结果「算自哪一版」的表级锚。 */
  generation: number;
  /** 五份数据各自声明的版本（取得到就报）。 */
  catalogVersion: number | null;
  templateVersion: number | null;
  policyVersion: number | null;
  purposeVersion: number | null;
  /** 生效包的登记信息（谁、什么时候切的）；空载或过渡态为 `null`。 */
  active: KnowledgeActiveView | null;
  /** 空载时给运维看的「为什么 + 怎么办」；有配置时为 `null`。 */
  hint: string | null;
  /** 最近几次切换（激活 / 回滚），最近优先。 */
  activations: KnowledgeActivationView[];
}

/** 生效包的登记信息（`GET …/knowledge` 的 `active`）。 */
export interface KnowledgeActiveView {
  packageId: string;
  activatedBy: string;
  activatedAt: string;
}

/** 一次切换（激活 / 回滚）的审计记录。 */
export interface KnowledgeActivationView {
  /** 切之前生效的是哪一版；首次激活为 `null` —— 它也就是「回滚到上一版」的目标。 */
  fromPackage: string | null;
  toPackage: string;
  generation: number;
  /** `activate` | `rollback` | `repair`。 */
  reason: string;
  requestedBy: string;
  createdAt: string;
}

/** 网关**已录入**的一个知识库包（`packages[]` 的一项 / 录入与激活的响应）。 */
export interface KnowledgePackageView {
  /** 内容寻址 id：`kbp-<来源 tarball 的 sha256 前 16>`。 */
  packageId: string;
  /** 录入时给的来源（只留痕）。 */
  source: string;
  /** 来源 tarball 的 sha256（**不带** `sha256:` 前缀）。 */
  packageSha256: string;
  /** 包自报版本（`wist-knowledge` 的 `version.txt`）。 */
  version: string;
  catalogVersion: number | null;
  templateVersion: number | null;
  policyVersion: number | null;
  purposeVersion: number | null;
  /** 验签通过时是公钥指纹；空串 = 网关**没配验签公钥**（只记了摘要，未验签）。 */
  signedBy: string;
  /** 网关侧副本目录（容器内路径）。 */
  cachedPath: string;
  createdBy: string;
  createdAt: string;
  /** 是不是**当前生效**的那一版。 */
  active: boolean;
  /** 副本还在不在（被手工删过 / 备份还原不完整时为 `false`）。 */
  available: boolean;
  /** 副本里实际有哪些文件（逐条 sha256）；副本不在时为空。 */
  files: KnowledgeFileView[];
  /** 按**当前网关版本**算出的兼容性报告（没有 `compat.json` → `unknown`）。 */
  compatibility: CompatReport | null;
}

/** 包副本里的一个文件。 */
export interface KnowledgeFileView {
  name: string;
  sha256: string;
  bytes: number;
}

/** **谁还锁在旧版目录**（`GET …/knowledge/locks`）。 */
export interface KnowledgeLocksView {
  /** 当前生效包声明的目录版本；切新版后，旧版工作仍锁在旧号上。 */
  activeCatalogVersion: number | null;
  /** 按 `catalog_version` 分组的**在跑**常驻工作数。 */
  locks: KnowledgeLockView[];
}

/** 一组锁在同一个目录版本上的工作数。 */
export interface KnowledgeLockView {
  catalogVersion: number;
  works: number;
}

/** 目录对齐的一项结果（`POST …/knowledge/locks:reconcile` 的 `items[]`）。 */
export interface KnowledgeLockReconcileItem {
  workId: string;
  agentId: string;
  family: string;
  fromCatalogVersion: number;
  toCatalogVersion: number;
  /** `same` | `narrowed` | `expanded` | `retired` | `failed` */
  action: string;
  applied: boolean;
  addedUnits: string[];
  removedUnits: string[];
  changedUnits: string[];
  reason: string | null;
}

/** 目录对齐的结果报告。缺省 `dryRun: true`（只报告，不写库）。 */
export interface KnowledgeLocksReconcileView {
  activeCatalogVersion: number;
  dryRun: boolean;
  allowExpand: boolean;
  total: number;
  applied: number;
  same: number;
  narrowed: number;
  expanded: number;
  failed: number;
  /** 采集面已从当前生效目录删除、旧常驻工作退场的数量（预演只报告）。 */
  retired: number;
  items: KnowledgeLockReconcileItem[];
}

/** 目录对齐命令（`POST …/knowledge/locks:reconcile`）。 */
export interface ReconcileKnowledgeLocksCommand {
  /** 只出报告不写库。缺省 `true`：预演后再显式传 `false` 才落地。 */
  dryRun?: boolean;
  /** 是否同时应用「范围扩张」项。缺省 `false`：保留旧锁、等人确认。 */
  allowExpand?: boolean;
  agentId?: string;
  family?: string;
  requestedBy?: string;
}

/** 录入一个知识库包。`activate` 缺省 `false`（录入 ≠ 生效）。 */
export interface RecordKnowledgePackageCommand {
  /** `https://…` 链接，或**容器内**绝对路径（宿主路径容器里看不见）。 */
  source: string;
  /** 期望摘要（发布侧 `*.sha256` 里那串），与来源字节核对。**必填**。 */
  sha256: string;
  /** 录入成功后是否立即激活。缺省 `false`。 */
  activate?: boolean;
  requestedBy?: string;
  /** wist-hub 访问令牌（可选，不入库）：随本次请求发送；缺省用 `[hub] token`。 */
  hubToken?: string;
  /** wist-hub 基地址（可选覆盖，不入库）：随本次请求发送；缺省用 `[hub] base_url`。 */
  hubBaseUrl?: string;
}

/** 切换生效指针。`reason` 缺省 `activate`；回滚就是「把指针指回上一版」。 */
export interface ActivateKnowledgePackageCommand {
  reason?: "activate" | "rollback" | "repair";
  requestedBy?: string;
}

function normalizeKnowledgeActivation(
  payload: unknown,
  index: number,
): KnowledgeActivationView {
  const at = `knowledge.activations[${index}]`;
  const record = requiredRecord(payload, at);
  return {
    fromPackage: nullableStringField(
      record,
      ["from_package", "fromPackage"],
      `${at}.fromPackage`,
    ),
    toPackage: requiredString(
      presentField(record, ["to_package", "toPackage"], `${at}.toPackage`),
      `${at}.toPackage`,
    ),
    generation: requiredNumber(
      presentField(record, ["generation"], `${at}.generation`),
      `${at}.generation`,
    ),
    reason: requiredString(
      presentField(record, ["reason"], `${at}.reason`),
      `${at}.reason`,
    ),
    requestedBy: requiredString(
      presentField(
        record,
        ["requested_by", "requestedBy"],
        `${at}.requestedBy`,
      ),
      `${at}.requestedBy`,
    ),
    createdAt: requiredString(
      presentField(record, ["created_at", "createdAt"], `${at}.createdAt`),
      `${at}.createdAt`,
    ),
  };
}

/** `GET /api/v1/admin/knowledge` 的解析。空载（`configured: false`）是**合法结果**，不是错误。 */
export function normalizeKnowledge(payload: unknown): KnowledgeView {
  const record = requiredRecord(payload, "knowledge");
  const active = nullableRecordField(record, ["active"], "knowledge.active");
  return {
    source: requiredString(
      presentField(record, ["source"], "knowledge.source"),
      "knowledge.source",
    ),
    configured: requiredBoolean(
      presentField(record, ["configured"], "knowledge.configured"),
      "knowledge.configured",
    ),
    packageId: nullableStringField(
      record,
      ["package_id", "packageId"],
      "knowledge.packageId",
    ),
    generation: requiredNumber(
      presentField(record, ["generation"], "knowledge.generation"),
      "knowledge.generation",
    ),
    catalogVersion: nullableNumberField(
      record,
      ["catalog_version", "catalogVersion"],
      "knowledge.catalogVersion",
    ),
    templateVersion: nullableNumberField(
      record,
      ["template_version", "templateVersion"],
      "knowledge.templateVersion",
    ),
    policyVersion: nullableNumberField(
      record,
      ["policy_version", "policyVersion"],
      "knowledge.policyVersion",
    ),
    purposeVersion: nullableNumberField(
      record,
      ["purpose_version", "purposeVersion"],
      "knowledge.purposeVersion",
    ),
    active: active
      ? {
          packageId: requiredString(
            presentField(
              active,
              ["package_id", "packageId"],
              "knowledge.active.packageId",
            ),
            "knowledge.active.packageId",
          ),
          activatedBy: requiredString(
            presentField(
              active,
              ["activated_by", "activatedBy"],
              "knowledge.active.activatedBy",
            ),
            "knowledge.active.activatedBy",
          ),
          activatedAt: requiredString(
            presentField(
              active,
              ["activated_at", "activatedAt"],
              "knowledge.active.activatedAt",
            ),
            "knowledge.active.activatedAt",
          ),
        }
      : null,
    hint: nullableStringField(record, ["hint"], "knowledge.hint"),
    activations: requiredArray(
      presentField(record, ["activations"], "knowledge.activations"),
      "knowledge.activations",
    ).map(normalizeKnowledgeActivation),
  };
}

function normalizeKnowledgeFile(
  payload: unknown,
  index: number,
): KnowledgeFileView {
  const at = `knowledgePackage.files[${index}]`;
  const record = requiredRecord(payload, at);
  return {
    name: requiredString(
      presentField(record, ["name"], `${at}.name`),
      `${at}.name`,
    ),
    sha256: requiredString(
      presentField(record, ["sha256"], `${at}.sha256`),
      `${at}.sha256`,
    ),
    bytes: requiredNumber(
      presentField(record, ["bytes"], `${at}.bytes`),
      `${at}.bytes`,
    ),
  };
}

/** 已录入包一项的解析（列表项、录入响应、激活响应都是这个形状）。 */
export function normalizeKnowledgePackage(
  payload: unknown,
): KnowledgePackageView {
  const record = requiredRecord(payload, "knowledgePackage");
  return {
    packageId: requiredString(
      presentField(
        record,
        ["package_id", "packageId"],
        "knowledgePackage.packageId",
      ),
      "knowledgePackage.packageId",
    ),
    source: requiredString(
      presentField(record, ["source"], "knowledgePackage.source"),
      "knowledgePackage.source",
    ),
    packageSha256: requiredString(
      presentField(
        record,
        ["package_sha256", "packageSha256"],
        "knowledgePackage.packageSha256",
      ),
      "knowledgePackage.packageSha256",
    ),
    version: requiredString(
      presentField(record, ["version"], "knowledgePackage.version"),
      "knowledgePackage.version",
    ),
    catalogVersion: nullableNumberField(
      record,
      ["catalog_version", "catalogVersion"],
      "knowledgePackage.catalogVersion",
    ),
    templateVersion: nullableNumberField(
      record,
      ["template_version", "templateVersion"],
      "knowledgePackage.templateVersion",
    ),
    policyVersion: nullableNumberField(
      record,
      ["policy_version", "policyVersion"],
      "knowledgePackage.policyVersion",
    ),
    purposeVersion: nullableNumberField(
      record,
      ["purpose_version", "purposeVersion"],
      "knowledgePackage.purposeVersion",
    ),
    signedBy: requiredString(
      presentField(
        record,
        ["signed_by", "signedBy"],
        "knowledgePackage.signedBy",
      ),
      "knowledgePackage.signedBy",
    ),
    cachedPath: requiredString(
      presentField(
        record,
        ["cached_path", "cachedPath"],
        "knowledgePackage.cachedPath",
      ),
      "knowledgePackage.cachedPath",
    ),
    createdBy: requiredString(
      presentField(
        record,
        ["created_by", "createdBy"],
        "knowledgePackage.createdBy",
      ),
      "knowledgePackage.createdBy",
    ),
    createdAt: requiredString(
      presentField(
        record,
        ["created_at", "createdAt"],
        "knowledgePackage.createdAt",
      ),
      "knowledgePackage.createdAt",
    ),
    active: requiredBoolean(
      presentField(record, ["active"], "knowledgePackage.active"),
      "knowledgePackage.active",
    ),
    available: requiredBoolean(
      presentField(record, ["available"], "knowledgePackage.available"),
      "knowledgePackage.available",
    ),
    files: requiredArray(
      presentField(record, ["files"], "knowledgePackage.files"),
      "knowledgePackage.files",
    ).map(normalizeKnowledgeFile),
    // 兼容性：网关总是带（没有 `compat.json` 时是 `unknown`）；老后端缺字段 → null。
    compatibility: normalizeCompatReport(record.compatibility),
  };
}

/** `GET …/knowledge/locks` 的解析。 */
export function normalizeKnowledgeLocks(payload: unknown): KnowledgeLocksView {
  const record = requiredRecord(payload, "knowledgeLocks");
  return {
    activeCatalogVersion: nullableNumberField(
      record,
      ["active_catalog_version", "activeCatalogVersion"],
      "knowledgeLocks.activeCatalogVersion",
    ),
    locks: requiredArray(
      presentField(record, ["locks"], "knowledgeLocks.locks"),
      "knowledgeLocks.locks",
    ).map((entry, index) => {
      const at = `knowledgeLocks.locks[${index}]`;
      const lock = requiredRecord(entry, at);
      return {
        catalogVersion: requiredNumber(
          presentField(
            lock,
            ["catalog_version", "catalogVersion"],
            `${at}.catalogVersion`,
          ),
          `${at}.catalogVersion`,
        ),
        works: requiredNumber(
          presentField(lock, ["works"], `${at}.works`),
          `${at}.works`,
        ),
      };
    }),
  };
}

/** `POST …/knowledge/locks:reconcile` 的解析。 */
export function normalizeKnowledgeLocksReconcile(
  payload: unknown,
): KnowledgeLocksReconcileView {
  const record = requiredRecord(payload, "knowledgeLocksReconcile");
  const at = "knowledgeLocksReconcile";
  return {
    activeCatalogVersion: requiredNumber(
      presentField(
        record,
        ["active_catalog_version", "activeCatalogVersion"],
        `${at}.activeCatalogVersion`,
      ),
      `${at}.activeCatalogVersion`,
    ),
    dryRun: requiredBoolean(
      presentField(record, ["dry_run", "dryRun"], `${at}.dryRun`),
      `${at}.dryRun`,
    ),
    allowExpand: requiredBoolean(
      presentField(record, ["allow_expand", "allowExpand"], `${at}.allowExpand`),
      `${at}.allowExpand`,
    ),
    total: requiredNumber(
      presentField(record, ["total"], `${at}.total`),
      `${at}.total`,
    ),
    applied: requiredNumber(
      presentField(record, ["applied"], `${at}.applied`),
      `${at}.applied`,
    ),
    same: requiredNumber(
      presentField(record, ["same"], `${at}.same`),
      `${at}.same`,
    ),
    narrowed: requiredNumber(
      presentField(record, ["narrowed"], `${at}.narrowed`),
      `${at}.narrowed`,
    ),
    expanded: requiredNumber(
      presentField(record, ["expanded"], `${at}.expanded`),
      `${at}.expanded`,
    ),
    failed: requiredNumber(
      presentField(record, ["failed"], `${at}.failed`),
      `${at}.failed`,
    ),
    // 旧网关（< 0.90.2）没有 retired 字段：缺省按 0，不把旧响应当坏形状。
    retired: optionalFiniteNumber(record.retired) ?? 0,
    items: requiredArray(
      presentField(record, ["items"], `${at}.items`),
      `${at}.items`,
    ).map((entry, index) => {
      const itemAt = `${at}.items[${index}]`;
      const item = requiredRecord(entry, itemAt);
      return {
        workId: requiredString(
          presentField(item, ["work_id", "workId"], `${itemAt}.workId`),
          `${itemAt}.workId`,
        ),
        agentId: requiredString(
          presentField(item, ["agent_id", "agentId"], `${itemAt}.agentId`),
          `${itemAt}.agentId`,
        ),
        family: requiredString(
          presentField(item, ["family"], `${itemAt}.family`),
          `${itemAt}.family`,
        ),
        fromCatalogVersion: requiredNumber(
          presentField(
            item,
            ["from_catalog_version", "fromCatalogVersion"],
            `${itemAt}.fromCatalogVersion`,
          ),
          `${itemAt}.fromCatalogVersion`,
        ),
        toCatalogVersion: requiredNumber(
          presentField(
            item,
            ["to_catalog_version", "toCatalogVersion"],
            `${itemAt}.toCatalogVersion`,
          ),
          `${itemAt}.toCatalogVersion`,
        ),
        action: requiredString(
          presentField(item, ["action"], `${itemAt}.action`),
          `${itemAt}.action`,
        ),
        applied: requiredBoolean(
          presentField(item, ["applied"], `${itemAt}.applied`),
          `${itemAt}.applied`,
        ),
        addedUnits: requiredStringArray(
          presentField(
            item,
            ["added_units", "addedUnits"],
            `${itemAt}.addedUnits`,
          ),
          `${itemAt}.addedUnits`,
        ),
        removedUnits: requiredStringArray(
          presentField(
            item,
            ["removed_units", "removedUnits"],
            `${itemAt}.removedUnits`,
          ),
          `${itemAt}.removedUnits`,
        ),
        changedUnits: requiredStringArray(
          presentField(
            item,
            ["changed_units", "changedUnits"],
            `${itemAt}.changedUnits`,
          ),
          `${itemAt}.changedUnits`,
        ),
        reason: nullableStringField(item, ["reason"], `${itemAt}.reason`),
      };
    }),
  };
}

/** 当前生效的知识库内容（空载时回 `configured: false`，**不是 503**）。 */
export async function fetchKnowledge(): Promise<KnowledgeView> {
  const payload = await requestJson<unknown>("/api/v1/admin/knowledge");
  return normalizeKnowledge(payload);
}

/** 录入过的知识库包（最近优先）。接口回的是**裸数组**（与安装包那条 `{packages:[]}` 不同）。 */
export async function fetchKnowledgePackages(): Promise<
  KnowledgePackageView[]
> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/knowledge/packages",
  );
  return requiredArray(payload, "knowledgePackages").map(
    normalizeKnowledgePackage,
  );
}

/** 单个包的明细（含副本里实际有哪些文件、是否还在）。 */
export async function fetchKnowledgePackage(
  packageId: string,
): Promise<KnowledgePackageView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/knowledge/packages/${encodeURIComponent(packageId)}`,
  );
  return normalizeKnowledgePackage(payload);
}

/**
 * 录入一个知识库包。**不激活**，除非 `activate: true`。
 *
 * 网关先取包、再跑完整校验链（sha256 → manifest 自洽 → 装载器校验 → 签名），
 * 任一不过整次录入都不生效 —— 既不落库也不覆盖已有副本。
 *
 * `sha256` **必填**（发布侧 `*.sha256` 里那串）：它是内容身份，缺了就没有可校验的事实来源。
 */
export async function recordKnowledgePackage(
  command: RecordKnowledgePackageCommand,
): Promise<KnowledgePackageView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/knowledge/packages",
    {
      method: "POST",
      body: JSON.stringify({
        source: command.source,
        sha256: command.sha256.trim(),
        activate: command.activate ?? false,
        requested_by: command.requestedBy,
        hub_token: command.hubToken?.trim() || undefined,
        hub_base_url: command.hubBaseUrl?.trim() || undefined,
      }),
    },
  );
  return normalizeKnowledgePackage(payload);
}

/** 切换生效指针（激活 / 回滚）。**先验后切**：装载校验失败就完全不动现状。 */
export async function activateKnowledgePackage(
  packageId: string,
  command: ActivateKnowledgePackageCommand = {},
): Promise<KnowledgePackageView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/knowledge/packages/${encodeURIComponent(packageId)}/activate`,
    {
      method: "POST",
      body: JSON.stringify({
        reason: command.reason,
        requested_by: command.requestedBy,
      }),
    },
  );
  return normalizeKnowledgePackage(payload);
}

/** **谁还锁在旧版目录**：换版不追改在跑的工作，所以要看得见。 */
export async function fetchKnowledgeLocks(): Promise<KnowledgeLocksView> {
  const payload = await requestJson<unknown>("/api/v1/admin/knowledge/locks");
  return normalizeKnowledgeLocks(payload);
}

/**
 * **目录版本对齐**：把锁在旧版目录的常驻工作按当前生效目录重算。
 *
 * 缺省 `dryRun: true`（只出报告）；等价/收缩项在 `dryRun: false` 时自动应用，
 * 范围扩张项默认保留、需要单独确认（`allowExpand`）。
 */
export async function reconcileKnowledgeLocks(
  command: ReconcileKnowledgeLocksCommand = {},
): Promise<KnowledgeLocksReconcileView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/knowledge/locks:reconcile",
    {
      method: "POST",
      body: JSON.stringify({
        dry_run: command.dryRun ?? true,
        allow_expand: command.allowExpand ?? false,
        agent_id: command.agentId,
        family: command.family,
        requested_by: command.requestedBy,
      }),
    },
  );
  return normalizeKnowledgeLocksReconcile(payload);
}

// ── 端点安全基线（`wist-baseline`）：录入 / 激活 / 回滚 ──────────────────────
//
// 与知识库包同一套生命周期（录入 ≠ 生效、内容寻址、留痕可回滚），但 baseline 强制验签，
// 且内容里包含配置 + 安装/开通 recipe。后端实现：`wist-gateway/src/app/baseline.rs` /
// `api/baseline_ops.rs`（B2）。

export interface BaselineRequiresView {
  tool: string;
  minVersion: string;
}

export interface BaselineArtifactView {
  role: string;
  /** `package`（包内文件）| `vendor`（仅 windows_sysmon installer，官方 URL 锁定）。 */
  source: string;
  sha256: string;
  size: number;
  /** artifact 内容是否已经在网关内容库（vendor 未拉取时为 false）。 */
  available: boolean;
  path: string | null;
  url: string | null;
  version: string | null;
  executable: string | null;
  executableSha256: string | null;
}

export interface BaselineEntryView {
  id: string;
  platform: string;
  version: string;
  recipe: string;
  requires: BaselineRequiresView | null;
  artifacts: BaselineArtifactView[];
}

export interface BaselineActivationView {
  fromPackage: string | null;
  toPackage: string;
  generation: number;
  reason: string;
  requestedBy: string;
  createdAt: string;
}

export interface BaselineActiveView {
  packageId: string;
  packageVersion: string | null;
  generation: number;
  activatedBy: string;
  activatedAt: string;
}

export interface BaselinesView {
  configured: boolean;
  packageId: string | null;
  packageVersion: string | null;
  generation: number;
  active: BaselineActiveView | null;
  baselines: BaselineEntryView[];
  activations: BaselineActivationView[];
  hint: string | null;
}

/** 基线验签公钥（信任锚）：录入或中心同步，不来自网关配置文件。 */
export interface BaselineTrustAnchorView {
  configured: boolean;
  /** 裸公钥 sha256 前 16 位 hex。 */
  fingerprint: string | null;
  publicKey: string | null;
  /** `admin` | `center` | null */
  source: string | null;
  sourceRef: string | null;
  addedBy: string | null;
  addedAt: string | null;
}

export interface BaselinePackageView {
  packageId: string;
  source: string;
  packageSha256: string;
  packageVersion: string;
  signedBy: string;
  cachedPath: string;
  createdBy: string;
  createdAt: string;
  active: boolean;
  available: boolean;
  baselines: BaselineEntryView[];
}

export interface BaselineStepView {
  result: string;
  reason: string | null;
  detail: string | null;
}

export interface BaselineStatusView {
  agentId: string;
  baselineId: string;
  version: string;
  state: string;
  reason: string | null;
  steps: Record<string, BaselineStepView>;
  observed: Record<string, unknown>;
  toolVersion: string | null;
  appliedAt: string | null;
  observedAt: string | null;
  backupRef: string | null;
  updatedAt: string;
  stale: boolean;
}

export interface BaselineStatusesView {
  statuses: BaselineStatusView[];
  staleAfterSeconds: number;
  returnedAt: string;
}

export interface BaselineStatusQuery {
  agentId?: string;
  baselineId?: string;
  state?: string;
}

export interface RecordBaselinePackageCommand {
  source: string;
  sha256: string;
  activate?: boolean;
  requestedBy?: string;
  /** wist-hub 访问令牌（可选，不入库）：随本次请求发送；缺省用 `[hub] token`。 */
  hubToken?: string;
  /** wist-hub 基地址（可选覆盖，不入库）：随本次请求发送；缺省用 `[hub] base_url`。 */
  hubBaseUrl?: string;
}

export interface ActivateBaselinePackageCommand {
  reason?: "activate" | "rollback";
  requestedBy?: string;
}

function optionalNullableStringField(
  record: Record<string, unknown>,
  key: string,
  fieldName: string,
): string | null {
  if (!(key in record)) return null;
  const value = record[key];
  if (value === null || value === undefined) return null;
  return requiredString(value, fieldName);
}

function normalizeBaselineStatus(
  payload: unknown,
  index: number,
): BaselineStatusView {
  const at = `baselineStatuses.statuses[${index}]`;
  const record = requiredRecord(payload, at);
  const stepsRecord = requiredRecord(
    presentField(record, ["steps"], `${at}.steps`),
    `${at}.steps`,
  );
  const steps: Record<string, BaselineStepView> = {};
  for (const [name, rawStep] of Object.entries(stepsRecord)) {
    const stepAt = `${at}.steps.${name}`;
    const step = requiredRecord(rawStep, stepAt);
    steps[name] = {
      result: requiredString(
        presentField(step, ["result"], `${stepAt}.result`),
        `${stepAt}.result`,
      ),
      reason: optionalNullableStringField(step, "reason", `${stepAt}.reason`),
      detail: optionalNullableStringField(step, "detail", `${stepAt}.detail`),
    };
  }
  return {
    agentId: requiredString(
      presentField(record, ["agent_id", "agentId"], `${at}.agentId`),
      `${at}.agentId`,
    ),
    baselineId: requiredString(
      presentField(record, ["baseline_id", "baselineId"], `${at}.baselineId`),
      `${at}.baselineId`,
    ),
    version: requiredString(
      presentField(record, ["version"], `${at}.version`),
      `${at}.version`,
    ),
    state: requiredString(
      presentField(record, ["state"], `${at}.state`),
      `${at}.state`,
    ),
    reason: nullableStringField(record, ["reason"], `${at}.reason`),
    steps,
    observed: requiredRecord(
      presentField(record, ["observed"], `${at}.observed`),
      `${at}.observed`,
    ),
    toolVersion: nullableStringField(
      record,
      ["tool_version", "toolVersion"],
      `${at}.toolVersion`,
    ),
    appliedAt: nullableStringField(
      record,
      ["applied_at", "appliedAt"],
      `${at}.appliedAt`,
    ),
    observedAt: nullableStringField(
      record,
      ["observed_at", "observedAt"],
      `${at}.observedAt`,
    ),
    backupRef: nullableStringField(
      record,
      ["backup_ref", "backupRef"],
      `${at}.backupRef`,
    ),
    updatedAt: requiredString(
      presentField(record, ["updated_at", "updatedAt"], `${at}.updatedAt`),
      `${at}.updatedAt`,
    ),
    stale: requiredBoolean(
      presentField(record, ["stale"], `${at}.stale`),
      `${at}.stale`,
    ),
  };
}

export function normalizeBaselineStatuses(
  payload: unknown,
): BaselineStatusesView {
  const record = requiredRecord(payload, "baselineStatuses");
  return {
    statuses: requiredArray(
      presentField(record, ["statuses"], "baselineStatuses.statuses"),
      "baselineStatuses.statuses",
    ).map(normalizeBaselineStatus),
    staleAfterSeconds: requiredNumber(
      presentField(
        record,
        ["stale_after_seconds", "staleAfterSeconds"],
        "baselineStatuses.staleAfterSeconds",
      ),
      "baselineStatuses.staleAfterSeconds",
    ),
    returnedAt: requiredString(
      presentField(record, ["returned_at", "returnedAt"], "baselineStatuses.returnedAt"),
      "baselineStatuses.returnedAt",
    ),
  };
}

function normalizeBaselineArtifact(
  payload: unknown,
  at: string,
): BaselineArtifactView {
  const record = requiredRecord(payload, at);
  return {
    role: requiredString(presentField(record, ["role"], `${at}.role`), `${at}.role`),
    source: requiredString(
      presentField(record, ["source"], `${at}.source`),
      `${at}.source`,
    ),
    sha256: requiredString(
      presentField(record, ["sha256"], `${at}.sha256`),
      `${at}.sha256`,
    ),
    size: requiredNumber(
      presentField(record, ["size"], `${at}.size`),
      `${at}.size`,
    ),
    available: requiredBoolean(
      presentField(record, ["available"], `${at}.available`),
      `${at}.available`,
    ),
    path: nullableStringField(record, ["path"], `${at}.path`),
    url: nullableStringField(record, ["url"], `${at}.url`),
    version: nullableStringField(record, ["version"], `${at}.version`),
    executable: nullableStringField(record, ["executable"], `${at}.executable`),
    executableSha256: nullableStringField(
      record,
      ["executable_sha256", "executableSha256"],
      `${at}.executableSha256`,
    ),
  };
}

function normalizeBaselineEntry(payload: unknown, at: string): BaselineEntryView {
  const record = requiredRecord(payload, at);
  const requiresRecord = nullableRecordField(record, ["requires"], `${at}.requires`);
  const artifacts = requiredArray(
    presentField(record, ["artifacts"], `${at}.artifacts`),
    `${at}.artifacts`,
  ).map((artifact, index) =>
    normalizeBaselineArtifact(artifact, `${at}.artifacts[${index}]`),
  );
  return {
    id: requiredString(presentField(record, ["id"], `${at}.id`), `${at}.id`),
    platform: requiredString(
      presentField(record, ["platform"], `${at}.platform`),
      `${at}.platform`,
    ),
    version: requiredString(
      presentField(record, ["version"], `${at}.version`),
      `${at}.version`,
    ),
    recipe: requiredString(
      presentField(record, ["recipe"], `${at}.recipe`),
      `${at}.recipe`,
    ),
    requires: requiresRecord
      ? {
          tool: requiredString(
            presentField(requiresRecord, ["tool"], `${at}.requires.tool`),
            `${at}.requires.tool`,
          ),
          minVersion: requiredString(
            presentField(
              requiresRecord,
              ["min_version", "minVersion"],
              `${at}.requires.minVersion`,
            ),
            `${at}.requires.minVersion`,
          ),
        }
      : null,
    artifacts,
  };
}

function normalizeBaselineActivation(
  payload: unknown,
  index: number,
): BaselineActivationView {
  const at = `baselines.activations[${index}]`;
  const record = requiredRecord(payload, at);
  return {
    fromPackage: nullableStringField(
      record,
      ["from_package", "fromPackage"],
      `${at}.fromPackage`,
    ),
    toPackage: requiredString(
      presentField(record, ["to_package", "toPackage"], `${at}.toPackage`),
      `${at}.toPackage`,
    ),
    generation: requiredNumber(
      presentField(record, ["generation"], `${at}.generation`),
      `${at}.generation`,
    ),
    reason: requiredString(
      presentField(record, ["reason"], `${at}.reason`),
      `${at}.reason`,
    ),
    requestedBy: requiredString(
      presentField(record, ["requested_by", "requestedBy"], `${at}.requestedBy`),
      `${at}.requestedBy`,
    ),
    createdAt: requiredString(
      presentField(record, ["created_at", "createdAt"], `${at}.createdAt`),
      `${at}.createdAt`,
    ),
  };
}

export function normalizeBaselines(payload: unknown): BaselinesView {
  const record = requiredRecord(payload, "baselines");
  const active = nullableRecordField(record, ["active"], "baselines.active");
  return {
    configured: requiredBoolean(
      presentField(record, ["configured"], "baselines.configured"),
      "baselines.configured",
    ),
    packageId: nullableStringField(
      record,
      ["package_id", "packageId"],
      "baselines.packageId",
    ),
    packageVersion: nullableStringField(
      record,
      ["package_version", "packageVersion"],
      "baselines.packageVersion",
    ),
    generation: requiredNumber(
      presentField(record, ["generation"], "baselines.generation"),
      "baselines.generation",
    ),
    active: active
      ? {
          packageId: requiredString(
            presentField(
              active,
              ["package_id", "packageId"],
              "baselines.active.packageId",
            ),
            "baselines.active.packageId",
          ),
          packageVersion: nullableStringField(
            active,
            ["package_version", "packageVersion"],
            "baselines.active.packageVersion",
          ),
          generation: requiredNumber(
            presentField(active, ["generation"], "baselines.active.generation"),
            "baselines.active.generation",
          ),
          activatedBy: requiredString(
            presentField(
              active,
              ["activated_by", "activatedBy"],
              "baselines.active.activatedBy",
            ),
            "baselines.active.activatedBy",
          ),
          activatedAt: requiredString(
            presentField(
              active,
              ["activated_at", "activatedAt"],
              "baselines.active.activatedAt",
            ),
            "baselines.active.activatedAt",
          ),
        }
      : null,
    baselines: requiredArray(
      presentField(record, ["baselines"], "baselines.baselines"),
      "baselines.baselines",
    ).map((entry, index) =>
      normalizeBaselineEntry(entry, `baselines.baselines[${index}]`),
    ),
    activations: requiredArray(
      presentField(record, ["activations"], "baselines.activations"),
      "baselines.activations",
    ).map(normalizeBaselineActivation),
    hint: nullableStringField(record, ["hint"], "baselines.hint"),
  };
}

export function normalizeBaselinePackage(
  payload: unknown,
): BaselinePackageView {
  const record = requiredRecord(payload, "baselinePackage");
  return {
    packageId: requiredString(
      presentField(
        record,
        ["package_id", "packageId"],
        "baselinePackage.packageId",
      ),
      "baselinePackage.packageId",
    ),
    source: requiredString(
      presentField(record, ["source"], "baselinePackage.source"),
      "baselinePackage.source",
    ),
    packageSha256: requiredString(
      presentField(
        record,
        ["package_sha256", "packageSha256"],
        "baselinePackage.packageSha256",
      ),
      "baselinePackage.packageSha256",
    ),
    packageVersion: requiredString(
      presentField(
        record,
        ["package_version", "packageVersion"],
        "baselinePackage.packageVersion",
      ),
      "baselinePackage.packageVersion",
    ),
    signedBy: requiredString(
      presentField(
        record,
        ["signed_by", "signedBy"],
        "baselinePackage.signedBy",
      ),
      "baselinePackage.signedBy",
    ),
    cachedPath: requiredString(
      presentField(
        record,
        ["cached_path", "cachedPath"],
        "baselinePackage.cachedPath",
      ),
      "baselinePackage.cachedPath",
    ),
    createdBy: requiredString(
      presentField(
        record,
        ["created_by", "createdBy"],
        "baselinePackage.createdBy",
      ),
      "baselinePackage.createdBy",
    ),
    createdAt: requiredString(
      presentField(
        record,
        ["created_at", "createdAt"],
        "baselinePackage.createdAt",
      ),
      "baselinePackage.createdAt",
    ),
    active: requiredBoolean(
      presentField(record, ["active"], "baselinePackage.active"),
      "baselinePackage.active",
    ),
    available: requiredBoolean(
      presentField(record, ["available"], "baselinePackage.available"),
      "baselinePackage.available",
    ),
    baselines: requiredArray(
      presentField(record, ["baselines"], "baselinePackage.baselines"),
      "baselinePackage.baselines",
    ).map((entry, index) =>
      normalizeBaselineEntry(entry, `baselinePackage.baselines[${index}]`),
    ),
  };
}

/** 当前生效的基线（未激活时 `configured: false` + `hint`，不是 503）。 */
export async function fetchBaselines(): Promise<BaselinesView> {
  const payload = await requestJson<unknown>("/api/v1/admin/baselines");
  return normalizeBaselines(payload);
}

export function normalizeBaselineTrustAnchor(
  payload: unknown,
): BaselineTrustAnchorView {
  const record = requiredRecord(payload, "baselineTrustAnchor");
  return {
    configured: requiredBoolean(
      presentField(record, ["configured"], "baselineTrustAnchor.configured"),
      "baselineTrustAnchor.configured",
    ),
    fingerprint: nullableStringField(
      record,
      ["fingerprint"],
      "baselineTrustAnchor.fingerprint",
    ),
    publicKey: nullableStringField(
      record,
      ["public_key", "publicKey"],
      "baselineTrustAnchor.publicKey",
    ),
    source: nullableStringField(
      record,
      ["source"],
      "baselineTrustAnchor.source",
    ),
    sourceRef: nullableStringField(
      record,
      ["source_ref", "sourceRef"],
      "baselineTrustAnchor.sourceRef",
    ),
    addedBy: nullableStringField(
      record,
      ["added_by", "addedBy"],
      "baselineTrustAnchor.addedBy",
    ),
    addedAt: nullableStringField(
      record,
      ["added_at", "addedAt"],
      "baselineTrustAnchor.addedAt",
    ),
  };
}

/** 当前基线验签公钥（未录入时 `configured: false`）。 */
export async function fetchBaselineTrustAnchor(): Promise<BaselineTrustAnchorView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/baselines/trust-anchor",
  );
  return normalizeBaselineTrustAnchor(payload);
}

/** 录入 / 轮换基线验签公钥（Ed25519 SPKI PEM）。 */
export async function recordBaselineTrustAnchor(
  publicKey: string,
): Promise<BaselineTrustAnchorView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/baselines/trust-anchor",
    {
      method: "POST",
      body: JSON.stringify({ public_key: publicKey }),
    },
  );
  return normalizeBaselineTrustAnchor(payload);
}

/** Agent 上报的基线最新状态（可按 baseline_id / state 过滤）。 */
export async function fetchBaselineStatuses(
  query: BaselineStatusQuery = {},
): Promise<BaselineStatusesView> {
  const params = new URLSearchParams();
  const agentId = query.agentId?.trim();
  if (agentId) params.set("agent_id", agentId);
  const baselineId = query.baselineId?.trim();
  if (baselineId) params.set("baseline_id", baselineId);
  const state = query.state?.trim();
  if (state) params.set("state", state);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const payload = await requestJson<unknown>(
    `/api/v1/admin/baselines/status${suffix}`,
  );
  return normalizeBaselineStatuses(payload);
}

/** 录入过的基线包（最近优先）。接口回的是裸数组。 */
export async function fetchBaselinePackages(): Promise<
  BaselinePackageView[]
> {
  const payload = await requestJson<unknown>("/api/v1/admin/baselines/packages");
  return requiredArray(payload, "baselinePackages").map(
    normalizeBaselinePackage,
  );
}

/** 录入一个基线包（不激活，除非 `activate: true`）。网关强制验签。 */
export async function recordBaselinePackage(
  command: RecordBaselinePackageCommand,
): Promise<BaselinePackageView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/baselines/packages",
    {
      method: "POST",
      body: JSON.stringify({
        source: command.source,
        sha256: command.sha256.trim(),
        activate: command.activate ?? false,
        requested_by: command.requestedBy,
        hub_token: command.hubToken?.trim() || undefined,
        hub_base_url: command.hubBaseUrl?.trim() || undefined,
      }),
    },
  );
  return normalizeBaselinePackage(payload);
}

/** 切基线生效指针（激活 / 回滚）。 */
export async function activateBaselinePackage(
  packageId: string,
  command: ActivateBaselinePackageCommand = {},
): Promise<BaselinePackageView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/baselines/packages/${encodeURIComponent(packageId)}/activate`,
    {
      method: "POST",
      body: JSON.stringify({
        reason: command.reason,
        requested_by: command.requestedBy,
      }),
    },
  );
  return normalizeBaselinePackage(payload);
}

// ── 一次性调查（`investigate`）───────────────────────────────────────────────
//
// 两条腿：**下发/状态**走控制面命令通道（与 `fact-refresh` 同形），**完整报告**是数据面
// 产物（wparse 落到网关本机 `data/ivsrep/`，网关只读）。所以：
//   · `latestCommand.outcome === null` = 还没认领 / 正在跑；
//   · `outcome !== null` 但 `reports` 里没有它 = 查完了、报告还在路上（或数据面没接上）；
//   · 两者都要能显示，不能把「报告没到」显示成「调查没做」。

/** 调查命令的终态词表与 `fact-refresh` **同一套**（`wist_api::status::command_outcome`）。 */
export type AgentInvestigationOutcome = AgentFactRefreshOutcome;

/** 最近一次调查下发（`null` 的语义与 `AgentFactRefreshCommand` 一致）。 */
export interface AgentInvestigationCommand {
  agentId: string;
  commandId: string | null;
  kind: string | null;
  /** 谁发起的（审计）：`admin:<token 指纹>`；`null` / 空串 = 本机命令或历史记录。 */
  requestedBy: string | null;
  requestedAt: string | null;
  /**
   * agent **取走**命令的时刻（阶段回报 `accepted`）；`null` = 还没被取走。
   *
   * 与 `acknowledgedAt`（终态）分开：一条 `disk` 调查默认要扫 120s，页面靠它把
   * 「等待认领」换成「调查中」，否则整段扫描看起来都像命令丢了。
   */
  claimedAt: string | null;
  acknowledgedAt: string | null;
  outcome: AgentInvestigationOutcome | null;
  detail: string | null;
}

/**
 * Agent 自报的调查能力（`surfaces` 与 agentd 的 `investigate::TOPICS` 同源）。
 *
 * `privileged = false` 不代表不能查，而是**部分答案**（例：非 root 看不到别的用户的目录大小）。
 */
export interface AgentInvestigationCapabilities {
  surfaces: string[];
  privileged: boolean;
}

/** 报告的**列表视图**（不含正文：列表不为几十 KB 的证据表付费）。 */
export interface AgentInvestigationReportSummary {
  commandId: string;
  topic: string;
  observedAt: string;
  /** `ok` / `warn` / `fail`；报告里没写就是 `unknown`。 */
  overall: string;
  verdict: string;
  findingsOk: number;
  findingsWarn: number;
  findingsFail: number;
  /** 无法判定（读不到 / 平台不支持）：不能省 —— 少了它，页面会把“没读到”当“正常”。 */
  findingsUnknown: number;
  /** 这一题做不做安全判定。`false`（如 `exposure`）时结论不得渲染成“正常”。 */
  judged: boolean;
}

/**
 * 按 agent 的调查授权（G1 的第二层）。
 *
 * **默认全关**（与采集面一致）：没有本机行 = 一个面都不开（`topics = []`）。
 * `inherited` 是旧构建的形态（没有本机行 = 跟随上界），新构建恒为 `false`；
 * 页面只在遇到旧构建时按它把上界当成已授权。
 */
export interface AgentInvestigationGrant {
  inherited: boolean;
  topics: string[];
  updatedAt: string | null;
  /** 谁改的（`admin:<token 指纹>`，不可反推）。 */
  updatedBy: string | null;
}

/** 保存 / 恢复默认后的回包：一次性拿回允许集与**生效集**（页面直接刷新菜单）。 */
export interface AgentInvestigationGrantView {
  agentId: string;
  grant: AgentInvestigationGrant;
  /** 真正能跑的面 = 上界 ∩ 本机授权 ∩ agent 自报能力。 */
  effectiveTopics: string[];
}

/** 本 agent 的调查额度（页面据此解释 429，并让人看到「还剩几次」）。 */
export interface AgentInvestigationQuota {
  /** `[investigations] max_per_agent_per_hour`；`0` = 不限。 */
  limitPerHour: number;
  /** 最近一小时已发起次数；`null` = 网关数不出来（不影响其余展示）。 */
  usedLastHour: number | null;
}

export interface AgentInvestigationsView {
  agentId: string;
  /**
   * 这台 Agent 自报的调查能力；`null` = 还没上报（旧 agentd / 刚升级）。
   *
   * 与 `allowedTopics` 一起构成菜单可用性：**两者交集**才是真正可点的面。
   */
  capabilities: AgentInvestigationCapabilities | null;
  /**
   /** 本网关允许的面（`[investigations] allowed_topics` ∩ 词表）——**上界**。
   *
   * `null` = 网关**没下发这个字段** —— 于是 `[]`（一个都不许）与「网关是 S2 构建」不会被混成同一件事。
   */
  allowedTopics: string[] | null;
  /** 按 agent 的允许集；`null` = 网关没下发这个字段（旧构建）。 */
  grant: AgentInvestigationGrant | null;
  /** 菜单该亮的集合（上界 ∩ 本机授权 ∩ 能力）；`null` = 旧构建，由页面自己算。 */
  effectiveTopics: string[] | null;
  /** 本 agent 的额度使用情况；`null` = 网关没下发这个字段（S2 构建）。 */
  quota: AgentInvestigationQuota | null;
  /** 报告可见保留天数（`0` = 不限）；`null` = 网关没下发这个字段（S2 构建）。 */
  retentionDays: number | null;
  /** 报告目录有没有挂进来；没挂时 `path` 为 `null`（页面要能说出这一点）。 */
  reportDir: { configured: boolean; path: string | null };
  latestCommand: AgentInvestigationCommand;
  reports: AgentInvestigationReportSummary[];
}

/** 完整报告：`report` 是 agentd 的原样对象（未知版本时页面降级成原文展示）。 */
export interface AgentInvestigationReport {
  agentId: string;
  commandId: string;
  report: unknown;
}

export interface LaunchInvestigationInput {
  /** 缺省 `disk`（网关只认词表里的题目）。 */
  topic?: string;
  /** 扫描根；必须是绝对路径。留空 = 由题目自己挑。 */
  path?: string;
  top?: number;
  minSize?: number;
  depth?: number;
  maxSeconds?: number;
  /** `logins`：只看该 unix 秒（含）之后的事件。 */
  since?: number;
  /** `logins`：每节最多返回多少条。 */
  limit?: number;
  /** `logins`：只看命中的来源（IP 或 CIDR）。 */
  source?: string;
}

function normalizeInvestigationCommand(
  payload: unknown,
  agentId: string,
): AgentInvestigationCommand {
  const record = requiredRecord(payload, "agentInvestigationCommand");
  const outcome = record.outcome ?? null;
  return {
    agentId,
    commandId: nullableString(
      record.command_id,
      "agentInvestigationCommand.command_id",
    ),
    kind: nullableString(record.kind, "agentInvestigationCommand.kind"),
    requestedBy: nullableString(
      record.requested_by,
      "agentInvestigationCommand.requested_by",
    ),
    requestedAt: nullableString(
      record.requested_at,
      "agentInvestigationCommand.requested_at",
    ),
    claimedAt:
      record.claimed_at === undefined
        ? null
        : nullableString(
            record.claimed_at,
            "agentInvestigationCommand.claimed_at",
          ),
    acknowledgedAt: nullableString(
      record.acknowledged_at,
      "agentInvestigationCommand.acknowledged_at",
    ),
    outcome:
      outcome === null
        ? null
        : requiredAgentFactRefreshOutcome(
            outcome,
            "agentInvestigationCommand.outcome",
          ),
    detail: nullableString(record.detail, "agentInvestigationCommand.detail"),
  };
}

function normalizeInvestigationReportSummary(
  value: unknown,
): AgentInvestigationReportSummary {
  const record = requiredRecord(value, "agentInvestigationReport");
  return {
    commandId: requiredString(
      record.command_id,
      "agentInvestigationReport.command_id",
    ),
    topic: requiredString(record.topic, "agentInvestigationReport.topic"),
    observedAt: requiredString(
      record.observed_at,
      "agentInvestigationReport.observed_at",
    ),
    overall: typeof record.overall === "string" ? record.overall : "unknown",
    verdict: typeof record.verdict === "string" ? record.verdict : "",
    findingsOk: requiredNumber(
      record.findings_ok,
      "agentInvestigationReport.findings_ok",
    ),
    findingsWarn: requiredNumber(
      record.findings_warn,
      "agentInvestigationReport.findings_warn",
    ),
    findingsFail: requiredNumber(
      record.findings_fail,
      "agentInvestigationReport.findings_fail",
    ),
    // 旧网关不下发这两个字段：那时只有做安全判定的题，所以 0 / true 是安全的默认。
    findingsUnknown:
      typeof record.findings_unknown === "number" ? record.findings_unknown : 0,
    judged: typeof record.judged === "boolean" ? record.judged : true,
  };
}

function normalizeInvestigationCapabilities(
  value: unknown,
  fieldName: string,
): AgentInvestigationCapabilities | null {
  // `null` / 缺字段 = 「没上报」：菜单据此置灰，但不能把整个页面读失败。
  if (value === null || value === undefined) return null;
  const record = requiredRecord(value, fieldName);
  return {
    surfaces: requiredStringArray(record.surfaces, `${fieldName}.surfaces`),
    privileged: requiredBoolean(record.privileged, `${fieldName}.privileged`),
  };
}

function normalizeInvestigationGrant(
  value: unknown,
  fieldName: string,
): AgentInvestigationGrant | null {
  if (value === null || value === undefined) return null;
  const record = requiredRecord(value, fieldName);
  return {
    inherited: requiredBoolean(record.inherited, `${fieldName}.inherited`),
    topics: requiredStringArray(record.topics, `${fieldName}.topics`),
    updatedAt: nullableString(record.updated_at, `${fieldName}.updated_at`),
    updatedBy: nullableString(record.updated_by, `${fieldName}.updated_by`),
  };
}

/** 保存/恢复默认的回包（两个写路径同一形状）。 */
export function normalizeInvestigationGrantView(
  payload: unknown,
): AgentInvestigationGrantView {
  const record = requiredRecord(payload, "agentInvestigationGrant");
  const grant = normalizeInvestigationGrant(
    record.grant,
    "agentInvestigationGrant.grant",
  );
  if (grant === null) {
    throw new Error(
      "Invalid API response: missing agentInvestigationGrant.grant",
    );
  }
  return {
    agentId: requiredString(
      record.agent_id,
      "agentInvestigationGrant.agent_id",
    ),
    grant,
    effectiveTopics: requiredStringArray(
      record.effective_topics,
      "agentInvestigationGrant.effective_topics",
    ),
  };
}

function normalizeInvestigationQuota(
  value: unknown,
  fieldName: string,
): AgentInvestigationQuota | null {
  if (value === null || value === undefined) return null;
  const record = requiredRecord(value, fieldName);
  return {
    limitPerHour: requiredNumber(
      record.limit_per_hour,
      `${fieldName}.limit_per_hour`,
    ),
    usedLastHour: optionalNumber(
      record.used_last_hour,
      `${fieldName}.used_last_hour`,
    ),
  };
}

/** 键**可以不存在**的字符串数组：缺字段/`null` → `null`（「不知道」），**不是** `[]`（「一个都没有」）。 */
function optionalStringArrayOrNull(
  value: unknown,
  fieldName: string,
): string[] | null {
  if (value === null || value === undefined) return null;
  return requiredStringArray(value, fieldName);
}

/** 键**可以不存在**的数字：缺字段/`null` → `null`。有值就必须是数字（类型漂移不静默）。 */
function optionalNumber(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined) return null;
  return requiredNumber(value, fieldName);
}

export function normalizeAgentInvestigations(
  payload: unknown,
): AgentInvestigationsView {
  const record = requiredRecord(payload, "agentInvestigations");
  const dir = requiredRecord(
    record.report_dir,
    "agentInvestigations.report_dir",
  );
  const reports = record.reports;
  if (!Array.isArray(reports)) {
    throw new Error(
      "Invalid API response: missing agentInvestigations.reports",
    );
  }
  const agentId = requiredString(
    record.agent_id,
    "agentInvestigations.agent_id",
  );
  return {
    agentId,
    capabilities: normalizeInvestigationCapabilities(
      record.capabilities,
      "agentInvestigations.capabilities",
    ),
    allowedTopics: optionalStringArrayOrNull(
      record.allowed_topics,
      "agentInvestigations.allowed_topics",
    ),
    grant: normalizeInvestigationGrant(
      record.grant,
      "agentInvestigations.grant",
    ),
    effectiveTopics: optionalStringArrayOrNull(
      record.effective_topics,
      "agentInvestigations.effective_topics",
    ),
    quota: normalizeInvestigationQuota(
      record.quota,
      "agentInvestigations.quota",
    ),
    retentionDays: optionalNumber(
      record.retention_days,
      "agentInvestigations.retention_days",
    ),
    reportDir: {
      configured: requiredBoolean(
        dir.configured,
        "agentInvestigations.report_dir.configured",
      ),
      path: nullableString(dir.path, "agentInvestigations.report_dir.path"),
    },
    // 命令视图里的 `agent_id` 在**外层**（它是同一台机器的列表），不重复下发。
    latestCommand: normalizeInvestigationCommand(
      record.latest_command,
      agentId,
    ),
    reports: reports.map(normalizeInvestigationReportSummary),
  };
}

/** 某台 Agent 的「最近一次调查 + 报告列表」（页面轮询这一个端点）。 */
export async function fetchAgentInvestigations(
  agentId: string,
): Promise<AgentInvestigationsView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/investigations`,
  );
  return normalizeAgentInvestigations(payload);
}

/**
 * 发起一次调查。
 *
 * 与「重采事实」一样，命令**不是立刻推送**：agent 在下一个状态上报回执里认领（≤3s）。
 * 这里的返回值只代表「命令已入队」；报告要等数据面写进网关本机目录后才拿得到。
 */
export async function launchAgentInvestigation(
  agentId: string,
  input: LaunchInvestigationInput = {},
): Promise<{
  agentId: string;
  capabilities: AgentInvestigationCapabilities | null;
  allowedTopics: string[] | null;
  command: AgentInvestigationCommand;
}> {
  const body: Record<string, unknown> = {};
  if (input.topic !== undefined) body.topic = input.topic;
  if (input.path !== undefined && input.path.trim() !== "")
    body.path = input.path.trim();
  if (input.top !== undefined) body.top = input.top;
  if (input.minSize !== undefined) body.min_size = input.minSize;
  if (input.depth !== undefined) body.depth = input.depth;
  if (input.maxSeconds !== undefined) body.max_seconds = input.maxSeconds;
  if (input.since !== undefined) body.since = input.since;
  if (input.limit !== undefined) body.limit = input.limit;
  if (input.source !== undefined && input.source.trim() !== "")
    body.source = input.source.trim();
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/investigations`,
    { method: "POST", body: JSON.stringify(body) },
  );
  const record = requiredRecord(payload, "agentInvestigationLaunch");
  const responseAgentId = requiredString(
    record.agent_id,
    "agentInvestigationLaunch.agent_id",
  );
  return {
    agentId: responseAgentId,
    capabilities: normalizeInvestigationCapabilities(
      record.capabilities,
      "agentInvestigationLaunch.capabilities",
    ),
    allowedTopics: optionalStringArrayOrNull(
      record.allowed_topics,
      "agentInvestigationLaunch.allowed_topics",
    ),
    command: normalizeInvestigationCommand(record.command, responseAgentId),
  };
}

/** 读回一份完整报告（证据表原样返回）。 */
export async function fetchAgentInvestigationReport(
  agentId: string,
  commandId: string,
): Promise<AgentInvestigationReport> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/investigations/${encodeURIComponent(commandId)}`,
  );
  const record = requiredRecord(payload, "agentInvestigationReport");
  return {
    agentId: requiredString(
      record.agent_id,
      "agentInvestigationReport.agent_id",
    ),
    commandId: requiredString(
      record.command_id,
      "agentInvestigationReport.command_id",
    ),
    report: record.report,
  };
}

/**
 * 设置这台机器的调查允许集（**下界**）。
 *
 * 只能在上界（`[investigations] allowed_topics`）之内收窄 —— 越界网关回 403，
 * 不会静默夹住（否则页面看到的结果会与配置对不上）。`[]` = 显式全关。
 */
export async function setAgentInvestigationGrant(
  agentId: string,
  topics: string[],
): Promise<AgentInvestigationGrantView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/investigations/grant`,
    { method: "PUT", body: JSON.stringify({ topics }) },
  );
  return normalizeInvestigationGrantView(payload);
}

/**
 * 清空这台机器的调查授权（删本机行）。
 *
 * 删行 = 回到**默认全关**（与采集面一致）。旧构建里这里是“恢复继承上界”，新构建不是。
 */
export async function resetAgentInvestigationGrant(
  agentId: string,
): Promise<AgentInvestigationGrantView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/investigations/grant`,
    { method: "DELETE" },
  );
  return normalizeInvestigationGrantView(payload);
}

/* ------------------------------------------------------------------ *
 * 指标选择类 label（env / cluster / app / role …）
 *
 * 后端：`GET|PUT|DELETE /api/v1/admin/agents/{agent_id}/metrics-labels`
 * 生效值 = 部署默认 ∪ 网关按事实推断 ∪ 每机手工覆盖（优先级依次升高）。
 * 规则正文见 `wist-agentd/docs/design/metrics-data-spec.md` §3.4；
 * 值的来源与优先级见同目录 `metrics-selection-labels.md`。
 * ------------------------------------------------------------------ */

/**
 * 选择类 label 的键闭集（与网关 `wist_api::metrics_labels::rules::KEYS` 同一份）。
 *
 * 键没有「自定义扩展」这一说：表外的键网关一律拒收，所以这里也不给输入框。
 */
export const METRIC_LABEL_KEYS = [
  "app",
  "env",
  "cluster",
  "role",
  "shard",
  "tier",
  "region",
  "zone",
] as const;

export type MetricLabelKey = (typeof METRIC_LABEL_KEYS)[number];

/** 每个键的来源：网关部署默认 / 网关按事实推断 / 管理面手工覆盖。 */
export type MetricLabelSource = "default" | "inferred" | "manual" | string;

/** 一台机器的选择类 label 视图（`AdminMetricsLabelsView`）。 */
export interface AgentMetricsLabelsView {
  agentId: string;
  /** 手工覆盖的版本号。0 = 从未写过覆盖；每次写入（含清空）+1，永远单调。 */
  revision: number;
  /** 生效值（三层合并后）。 */
  labels: Record<string, string>;
  /** 每个键的来源（只用于展示「这个值是谁给的」）。 */
  sources: Record<string, MetricLabelSource>;
  /** 只有手工覆盖的那部分 —— 表单的编辑基线与「删除单键」都以它为准。 */
  overrides: Record<string, string>;
  /** 最近一次写入时间；从未写过时为空串。 */
  updatedAt: string;
}

/** 只保留字符串值：label 表里出现非字符串说明对端坏了，丢掉比塞进界面安全。 */
function metricLabelMap(
  value: unknown,
  fieldName: string,
): Record<string, string> {
  const record = requiredRecord(value, fieldName);
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === "string") out[key] = entry;
  }
  return out;
}

export function normalizeAgentMetricsLabels(
  payload: unknown,
): AgentMetricsLabelsView {
  const record = requiredRecord(payload, "agentMetricsLabels");
  return {
    agentId: requiredString(record.agent_id, "agentMetricsLabels.agent_id"),
    revision: requiredNumber(record.revision, "agentMetricsLabels.revision"),
    labels: metricLabelMap(record.labels, "agentMetricsLabels.labels"),
    sources: metricLabelMap(record.sources, "agentMetricsLabels.sources"),
    overrides: metricLabelMap(record.overrides, "agentMetricsLabels.overrides"),
    // 从未手工覆盖过时网关给空串：它不是错误，别用 requiredString 逼死页面。
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : "",
  };
}

function agentMetricsLabelsPath(agentId: string): string {
  return `/api/v1/admin/agents/${encodeURIComponent(agentId)}/metrics-labels`;
}

/** 读一台机器的生效值 + 每键来源 + 手工覆盖。 */
export async function fetchAgentMetricsLabels(
  agentId: string,
): Promise<AgentMetricsLabelsView> {
  const payload = await requestJson<unknown>(agentMetricsLabelsPath(agentId));
  return normalizeAgentMetricsLabels(payload);
}

/**
 * 逐键设置 / 删除手工覆盖：`string` = 设置，`null` = 删掉该键的覆盖（回落推断或部署默认）。
 *
 * 未出现的键保持原状，所以「只改 cluster」不必先把整张表抄一遍。
 * 非法值网关回 400（稳定原因码在 `ApiError.code`，说明在 `ApiError.detail`），
 * 且**什么都不写** —— 半套生效的 label 会让序列按一半维度分段，比彻底没改更难查。
 */
export async function setAgentMetricsLabels(
  agentId: string,
  overrides: Partial<Record<MetricLabelKey, string | null>>,
): Promise<AgentMetricsLabelsView> {
  const payload = await requestJson<unknown>(agentMetricsLabelsPath(agentId), {
    method: "PUT",
    body: JSON.stringify({
      api_version: "v1",
      kind: "set_agent_metrics_labels",
      overrides,
    }),
  });
  return normalizeAgentMetricsLabels(payload);
}

/** 清空这台机器的全部手工覆盖（幂等）。返回清空后的生效值。 */
export async function clearAgentMetricsLabels(
  agentId: string,
): Promise<AgentMetricsLabelsView> {
  const payload = await requestJson<unknown>(agentMetricsLabelsPath(agentId), {
    method: "DELETE",
  });
  return normalizeAgentMetricsLabels(payload);
}

/**
 * 可手工刷新的来源（`wist_api::status::refresh_what::ALL` 的页面侧镜像）。
 *
 * 闭集：与 agentd CLI `refresh --only …` 是**同一套词**，命令台账里读到的值要能直接抄回去。
 * 页面只提供 `metrics-labels` 的入口；`uplink` / `credentials` 直接影响「发不发、发到哪」
 * 与凭据，误点代价大，只留给 CLI（见设计 §10.1）。
 */
export type RefreshSource =
  "facts" | "policies" | "work" | "metrics-labels" | "credentials" | "uplink";

/** 手工刷新的命令回执（与 `fact-refresh` 同形，这里只留“已入队”必需的四项）。 */
export interface AgentRefreshCommand {
  agentId: string;
  commandId: string;
  kind: string;
  requestedAt: string;
}

/**
 * 归一化命令回执。
 *
 * `command_id` **缺失即抛错**：没有它就无法在命令台账里对上这一条，页面会把
 * “根本没排队”渲染成“已下发”——这正是要避免的那种假成功。
 */
export function normalizeAgentRefresh(payload: unknown): AgentRefreshCommand {
  const record = requiredRecord(payload, "agentRefresh");
  return {
    agentId: requiredString(
      record.agent_id ?? record.agentId,
      "agentRefresh.agentId",
    ),
    commandId: requiredString(
      record.command_id ?? record.commandId,
      "agentRefresh.commandId",
    ),
    kind: requiredString(record.kind, "agentRefresh.kind"),
    requestedAt: requiredString(
      record.requested_at ?? record.requestedAt,
      "agentRefresh.requestedAt",
    ),
  };
}

/**
 * 手工刷新一组来源：`POST /api/v1/admin/agents/{agent_id}/refresh`。
 *
 * 它只是「再发一次」：正常写入路径（如 `PUT …/metrics-labels`）已经自动排刷新。
 * 返回值只代表**命令已入队**，不代表 agent 已经拉到 —— 命令在下一个状态上报的回执里被认领。
 */
export async function dispatchAgentRefresh(
  agentId: string,
  what: readonly RefreshSource[],
): Promise<AgentRefreshCommand> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/refresh`,
    { method: "POST", body: JSON.stringify({ what }) },
  );
  return normalizeAgentRefresh(payload);
}

// ── 命令队列（agentd 要执行的一次性命令：待执行 / 执行中 / 已回执）─────────────
//
// 后端两条只读口（`wist-gateway` 0.44+）：
//   · `GET /api/v1/admin/agents/{agent_id}/commands`（单机，agent 不存在 404）；
//   · `GET /api/v1/admin/agent-commands`（全机队，可按 `agent_id` 过滤）。
//
// 命令**不是推送**的：agent 在下一个状态上报里认领（≤3s），执行完再回一条回执。
// 所以 `queued` 久了不动 = 机器/agentd 没在跑，`claimed` 久了不动 = 命令还在跑（调查可能 120s）。
//
// `source` 由网关按 `requested_by` 派生（`center*` / `admin*` / 其它），页面不自己猜：
// 同一个字段在中心侧叫「下发人」，在网关侧叫「谁排的队」，两处口径必须一致。

/** 一条命令在网关队列里的状态（闭集）。 */
export type AgentCommandQueueState =
  "queued" | "claimed" | "acked" | "expired" | "superseded";

/** 查询过滤词：闭集 + `all`（不过滤）。 */
export type AgentCommandQueueFilter = "all" | AgentCommandQueueState;

/** 谁排的队：中心经 gwlinkd 下发 / 网关页面发起 / 系统自排。 */
export type AgentCommandSource = "center" | "admin" | "system";

const COMMAND_QUEUE_STATES: readonly AgentCommandQueueState[] = [
  "queued",
  "claimed",
  "acked",
  "expired",
  "superseded",
];
const COMMAND_QUEUE_FILTERS: readonly AgentCommandQueueFilter[] = [
  ...COMMAND_QUEUE_STATES,
  "all",
];
const COMMAND_SOURCES: readonly AgentCommandSource[] = [
  "center",
  "admin",
  "system",
];

/**
 * 队列里的一行。
 *
 * `expired` / `superseded` 也是终态（写了 `acknowledged_at`），但它们**没有执行过** ——
 * 页面必须能把这两种与「执行完（`acked`）」分开，否则会把「命令丢了」读成「做完了」。
 */
export interface AgentCommandQueueItem {
  commandId: string;
  agentId: string;
  kind: string;
  state: AgentCommandQueueState;
  source: AgentCommandSource;
  /** 原始发起人（`center:<actor>` / `admin:<token 指纹>`），审计回显用。 */
  requestedBy: string;
  /** 网关给的一行提示（调查 `topic=disk`、刷新 `what=a,b`）；没有就是空串。 */
  summary: string;
  requestedAt: string | null;
  claimedAt: string | null;
  acknowledgedAt: string | null;
  outcome: AgentFactRefreshOutcome | null;
  detail: string | null;
  /**
   * `action_plan` 命令才有：计划里的 `action_id`（其它种类恒为 `null`）。
   *
   * 队列行只有一行回执摘要；删了什么 / 为什么失败在执行结果里，页面靠它跳过去。
   */
  actionId: string | null;
}

/**
 * 队列态计数（**不受** `state` 过滤影响）。
 *
 * 只有 `queued` / `claimed` 两项：页面顶部的两个徽标用它回答「还有谁在等 / 谁在执行」。
 * 终态数量按时间窗分页看，不在这里给 —— 它一直是增长的，给一个总数只会误导。
 */
export interface AgentCommandQueueCounts {
  queued: number;
  claimed: number;
}

export interface AgentCommandQueueView {
  /** 单机口才有；全机队口不下发（列表本身就是多机）。 */
  agentId: string | null;
  /** 网关实际用的过滤词（回显，便于页面确认自己拿到的是哪一档）。 */
  state: AgentCommandQueueFilter;
  counts: AgentCommandQueueCounts;
  commands: AgentCommandQueueItem[];
}

export interface AgentCommandQueueQuery {
  /** 缺省 `all`；全机队口的网关缺省是 `queued`，页面总是显式传。 */
  state?: AgentCommandQueueFilter;
  /** 1..200，缺省 50。 */
  limit?: number;
  /** 只给全机队口用：按 Agent 过滤（走 query，不是路径）。 */
  agentId?: string;
}

function normalizeAgentCommandQueueItem(
  value: unknown,
  index: number,
): AgentCommandQueueItem {
  const at = `agentCommandQueue.commands[${index}]`;
  const record = requiredRecord(value, at);
  const outcome = presentField(record, ["outcome"], `${at}.outcome`);
  return {
    commandId: requiredString(record.command_id, `${at}.command_id`),
    agentId: requiredString(record.agent_id, `${at}.agent_id`),
    kind: requiredString(record.kind, `${at}.kind`),
    state: requiredClosedValue(
      record.state,
      COMMAND_QUEUE_STATES,
      `${at}.state`,
    ),
    source: requiredClosedValue(record.source, COMMAND_SOURCES, `${at}.source`),
    requestedBy: requiredString(record.requested_by, `${at}.requested_by`),
    // 空串是正常形态（参数里没有 topic / what），不是缺字段。
    summary: requiredString(record.summary, `${at}.summary`),
    requestedAt: nullableStringField(
      record,
      ["requested_at"],
      `${at}.requested_at`,
    ),
    claimedAt: nullableStringField(record, ["claimed_at"], `${at}.claimed_at`),
    acknowledgedAt: nullableStringField(
      record,
      ["acknowledged_at"],
      `${at}.acknowledged_at`,
    ),
    outcome:
      outcome === null
        ? null
        : requiredAgentFactRefreshOutcome(outcome, `${at}.outcome`),
    detail: nullableStringField(record, ["detail"], `${at}.detail`),
    // `action_id` 是**后加**的字段（网关 0.58.1+）：旧网关不下发时要读成 null，
    // 而不是整页报契约漂移 —— 前端与网关是分开升级的。
    actionId: optionalStringField(record, ["action_id"], `${at}.action_id`),
  };
}

/**
 * 归一化队列视图。
 *
 * `counts` **必须**是数字：读不到就让整页失败，不静默成 0 —— 0 会被读成「队列空了」，
 * 而真实情况可能是「这一版网关还不给计数」。
 */
export function normalizeAgentCommandQueue(
  payload: unknown,
): AgentCommandQueueView {
  const record = requiredRecord(payload, "agentCommandQueue");
  const counts = requiredRecord(record.counts, "agentCommandQueue.counts");
  const commands = requiredArray(record.commands, "agentCommandQueue.commands");
  return {
    agentId: optionalStringField(
      record,
      ["agent_id"],
      "agentCommandQueue.agent_id",
    ),
    state: requiredClosedValue(
      record.state,
      COMMAND_QUEUE_FILTERS,
      "agentCommandQueue.state",
    ),
    counts: {
      queued: requiredNumber(counts.queued, "agentCommandQueue.counts.queued"),
      claimed: requiredNumber(
        counts.claimed,
        "agentCommandQueue.counts.claimed",
      ),
    },
    commands: commands.map(normalizeAgentCommandQueueItem),
  };
}

/**
 * 读命令队列：给了 `agentId` 走单机口，否则走全机队口。
 *
 * 两条口返回**同一形状**，所以对调用方只暴露一个函数 —— 页面按 `agentId` 决定，
 * 不必知道后端挂了两条路由。
 */
export async function fetchAgentCommandQueue(
  query: AgentCommandQueueQuery = {},
): Promise<AgentCommandQueueView> {
  const params = new URLSearchParams();
  if (query.state) params.set("state", query.state);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  // 单机口的 agent 在路径里；全机队口才用 query 过滤（路径里的 agent 更权威，不重复发）。
  let path: string;
  if (query.agentId) {
    path = `/api/v1/admin/agents/${encodeURIComponent(query.agentId)}/commands`;
  } else {
    path = "/api/v1/admin/agent-commands";
  }
  const suffix = params.toString();
  const payload = await requestJson<unknown>(
    suffix ? `${path}?${suffix}` : path,
  );
  return normalizeAgentCommandQueue(payload);
}

/** 云资产采集（harvest）的工作授权视图：worker / 常驻工作 / 确认 / 漂移。
 *
 * 采集指令来自网关（`standing`），本机 `.toml` 只管「怎么连」。见网关仓
 * `docs/design/harvest-work-grant.md`。
 */
export interface HarvestWorker {
  workerId: string;
  sourceCode: string;
  instanceId: string;
  /** pending | active | revoked */
  status: string;
  enrolledAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  revokedBy: string;
  /** 上次自动采集（定时 / 重试，不含页面「立即采集」）。 */
  lastAutoRunStartedAt: string | null;
  lastAutoRunFinishedAt: string | null;
  /** succeeded | failed */
  lastAutoRunStatus: string | null;
  lastAutoRunDetail: string | null;
  /** 下一轮自动采集时间（含抖动）；未调度 / 暂停 / on_demand 为 null。 */
  nextAutoRunAt: string | null;
  scheduleReportedAt: string | null;
}

export interface HarvestAck {
  workId: string;
  workerId: string;
  workKind: string;
  planVersion: number;
  acknowledgedAt: string;
}

export interface HarvestCadence {
  mode: string;
  at?: string;
  jitterSeconds?: number;
  seconds?: number;
}

export interface HarvestSpec {
  credentialRef: string;
  vendor: string;
  assets: string[];
  regions: string | string[];
  cadence: HarvestCadence;
}

export interface HarvestWork {
  workerId: string;
  workId: string;
  family: string;
  spec: HarvestSpec;
  planVersion: number;
  /** active | paused */
  status: string;
  effectiveFrom: string;
  updatedBy: string;
  updatedAt: string;
  ack: HarvestAck | null;
  /** in_sync | awaiting_ack | drift | inactive */
  ackState: string;
  drift: boolean;
}

/** 一次性工作（页面「立即采集」/「忽略缓存重扫」）。 */
export interface HarvestOneShot {
  workerId: string;
  workId: string;
  /** `inventory.run` | `inventory.rescan` */
  action: string;
  /** dispatched | running | succeeded | failed | timed_out | canceled | expired */
  status: string;
  outstanding: boolean;
  scheduledAt: string;
  deadlineAt: string;
  issuedBy: string;
  issuedAt: string;
  result: {
    status: string;
    detail: string;
    reportedAt: string;
  } | null;
}

/**
 * 同步记录时间线的一条（手动一次性工作 + 自动采集轮次统一形状）。
 *
 * 自动轮次由采集器通过 `schedule:report` 上报、网关落历史；`trigger` 区分手动/自动。
 */
export interface HarvestRun {
  runId: string;
  workerId: string;
  /** `manual` | `auto` */
  trigger: string;
  /** 手动：`inventory.run` | `inventory.rescan`；自动：`inventory.auto` */
  action: string;
  /** 自动轮次的触发原因：`scheduled` | `retry`；手动为空。 */
  triggerDetail: string;
  /** dispatched | running | succeeded | failed | timed_out | canceled | expired */
  status: string;
  detail: string;
  startedAt: string;
  finishedAt: string | null;
  issuedBy: string;
  outstanding: boolean;
}

function asRecord(payload: unknown, label: string): Record<string, unknown> {
  if (typeof payload !== "object" || payload === null) {
    throw new Error(`Invalid API response: ${label}`);
  }
  return payload as Record<string, unknown>;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function normalizeHarvestWorker(payload: unknown): HarvestWorker {
  const record = asRecord(payload, "harvest worker");
  return {
    workerId: String(record.worker_id ?? ""),
    sourceCode: String(record.source_code ?? ""),
    instanceId: String(record.instance_id ?? ""),
    status: String(record.status ?? ""),
    enrolledAt: String(record.enrolled_at ?? ""),
    lastSeenAt: optionalString(record.last_seen_at),
    revokedAt: optionalString(record.revoked_at),
    revokedBy: String(record.revoked_by ?? ""),
    lastAutoRunStartedAt: optionalString(record.last_auto_run_started_at),
    lastAutoRunFinishedAt: optionalString(record.last_auto_run_finished_at),
    lastAutoRunStatus: optionalString(record.last_auto_run_status),
    lastAutoRunDetail: optionalString(record.last_auto_run_detail),
    nextAutoRunAt: optionalString(record.next_auto_run_at),
    scheduleReportedAt: optionalString(record.schedule_reported_at),
  };
}

function normalizeHarvestAck(payload: unknown): HarvestAck | null {
  if (typeof payload !== "object" || payload === null) return null;
  const record = payload as Record<string, unknown>;
  return {
    workId: String(record.work_id ?? ""),
    workerId: String(record.worker_id ?? ""),
    workKind: String(record.work_kind ?? ""),
    planVersion: Number(record.plan_version ?? 0),
    acknowledgedAt: String(record.acknowledged_at ?? ""),
  };
}

function normalizeHarvestCadence(payload: unknown): HarvestCadence {
  const record = asRecord(payload ?? {}, "harvest cadence");
  const cadence: HarvestCadence = { mode: String(record.mode ?? "") };
  if (typeof record.at === "string") cadence.at = record.at;
  if (typeof record.jitter_seconds === "number") {
    cadence.jitterSeconds = record.jitter_seconds;
  }
  if (typeof record.seconds === "number") cadence.seconds = record.seconds;
  return cadence;
}

function normalizeHarvestSpec(payload: unknown): HarvestSpec {
  const record = asRecord(payload ?? {}, "harvest spec");
  const regions = record.regions;
  return {
    credentialRef: String(record.credential_ref ?? ""),
    vendor: String(record.vendor ?? ""),
    assets: Array.isArray(record.assets) ? record.assets.map(String) : [],
    regions: Array.isArray(regions)
      ? regions.map(String)
      : typeof regions === "string"
        ? regions
        : "auto",
    cadence: normalizeHarvestCadence(record.cadence),
  };
}

function normalizeHarvestWork(payload: unknown): HarvestWork {
  const record = asRecord(payload, "harvest work");
  return {
    workerId: String(record.worker_id ?? ""),
    workId: String(record.work_id ?? ""),
    family: String(record.family ?? ""),
    spec: normalizeHarvestSpec(record.spec),
    planVersion: Number(record.plan_version ?? 0),
    status: String(record.status ?? ""),
    effectiveFrom: String(record.effective_from ?? ""),
    updatedBy: String(record.updated_by ?? ""),
    updatedAt: String(record.updated_at ?? ""),
    ack: normalizeHarvestAck(record.ack),
    ackState: String(record.ack_state ?? ""),
    drift: record.drift === true,
  };
}

export async function fetchHarvestWorkers(): Promise<HarvestWorker[]> {
  const payload = asRecord(
    await requestJson<unknown>("/api/v1/admin/harvest/workers"),
    "harvest workers",
  );
  const rows = Array.isArray(payload.workers) ? payload.workers : [];
  return rows.map(normalizeHarvestWorker);
}

export async function fetchHarvestWorks(): Promise<HarvestWork[]> {
  const payload = asRecord(
    await requestJson<unknown>("/api/v1/admin/harvest/works"),
    "harvest works",
  );
  const rows = Array.isArray(payload.works) ? payload.works : [];
  return rows.map(normalizeHarvestWork);
}

function normalizeHarvestOneShot(payload: unknown): HarvestOneShot {
  const record = asRecord(payload, "harvest one-shot");
  const rawResult = record.result;
  const result =
    typeof rawResult === "object" && rawResult !== null
      ? (() => {
          const row = rawResult as Record<string, unknown>;
          return {
            status: String(row.status ?? ""),
            detail: String(row.detail ?? ""),
            reportedAt: String(row.reported_at ?? ""),
          };
        })()
      : null;
  return {
    workerId: String(record.worker_id ?? ""),
    workId: String(record.work_id ?? ""),
    action: String(record.action ?? ""),
    status: String(record.status ?? ""),
    outstanding: record.outstanding === true,
    scheduledAt: String(record.scheduled_at ?? ""),
    deadlineAt: String(record.deadline_at ?? ""),
    issuedBy: String(record.issued_by ?? ""),
    issuedAt: String(record.issued_at ?? ""),
    result,
  };
}

/** 一次性工作的只读视图（与 `fetchHarvestWorks` 同一个端点，`one_shot` 数组合并）。 */
export async function fetchHarvestOneShots(): Promise<HarvestOneShot[]> {
  const payload = asRecord(
    await requestJson<unknown>("/api/v1/admin/harvest/works"),
    "harvest one-shot",
  );
  const rows = Array.isArray(payload.one_shot) ? payload.one_shot : [];
  return rows.map(normalizeHarvestOneShot);
}

function normalizeHarvestRun(payload: unknown): HarvestRun {
  const record = asRecord(payload, "harvest run");
  return {
    runId: String(record.run_id ?? ""),
    workerId: String(record.worker_id ?? ""),
    trigger: String(record.trigger ?? ""),
    action: String(record.action ?? ""),
    triggerDetail: String(record.trigger_detail ?? ""),
    status: String(record.status ?? ""),
    detail: String(record.detail ?? ""),
    startedAt: String(record.started_at ?? ""),
    finishedAt: optionalString(record.finished_at),
    issuedBy: String(record.issued_by ?? ""),
    outstanding: record.outstanding === true,
  };
}

/** 旧网关只有 `one_shot`：至少把手动记录按时间线形状返回。 */
function oneShotAsRun(entry: HarvestOneShot): HarvestRun {
  const settled = ["succeeded", "failed", "timed_out", "canceled", "expired"].includes(
    entry.status,
  );
  return {
    runId: entry.workId,
    workerId: entry.workerId,
    trigger: "manual",
    action: entry.action,
    triggerDetail: "",
    status: entry.status,
    detail: entry.result?.detail ?? "",
    startedAt: entry.issuedAt,
    finishedAt: settled && entry.result ? entry.result.reportedAt : null,
    issuedBy: entry.issuedBy,
    outstanding: entry.outstanding,
  };
}

/**
 * 同步记录时间线（`/api/v1/admin/harvest/works` 的 `runs` 字段）：自动 + 手动，新的在前。
 */
export async function fetchHarvestRuns(): Promise<HarvestRun[]> {
  const payload = asRecord(
    await requestJson<unknown>("/api/v1/admin/harvest/works"),
    "harvest runs",
  );
  if (Array.isArray(payload.runs)) {
    return payload.runs.map(normalizeHarvestRun);
  }
  const rows = Array.isArray(payload.one_shot) ? payload.one_shot : [];
  return rows.map(normalizeHarvestOneShot).map(oneShotAsRun).reverse();
}

/**
 * 派一件一次性工作（页面按钮）。
 *
 * `inventory.rescan` 的「忽略缓存」由网关强制（调用方写什么都会变成 fresh），
 * 所以这里不传 `spec` —— 采集面/地域仍用本机数据源配置。
 */
export async function dispatchHarvestOneShot(
  workerId: string,
  action: "inventory.run" | "inventory.rescan",
): Promise<void> {
  await requestJson<unknown>("/api/v1/admin/harvest/one-shot", {
    method: "POST",
    body: JSON.stringify({ worker_id: workerId, action }),
  });
}

/** 撤回还没跑完的一次性工作（已到终态的不会被改）。 */
export async function cancelHarvestOneShot(workId: string): Promise<void> {
  await requestJson<unknown>(
    `/api/v1/admin/harvest/one-shot/${encodeURIComponent(workId)}/cancel`,
    { method: "POST", body: JSON.stringify({}) },
  );
}
// ── 响应能力的审批与签发（B 线）────────────────────────────────────────────────
//
// 一次「响应」的控制面链路：提交计划 → 投票 → 签发（填 attestation）→ 下发。
// 审批绑的是**计划内容摘要**（`plan_digest`），不是 `action_id` —— 批的是「这一份」。
//
// 三个容易踩的点：
//   1. **列表不带计划原文**（`plan` / `issuedPlan` 为 null）：一页几十条会把响应撑大，
//      要看计划点进详情（`fetchActionApproval`）。
//   2. **票数是「人」不是「次」**：`(approval_id, approver)` 唯一，同一个人再投是覆盖。
//   3. **`issued` 与 `status` 是两件事**：`approved` 只说明票够了，`issued` 才说明签过了；
//      签发之后既不能再投也不能再签。

export interface ActionApprovalVoteView {
  approver: string;
  decision: "approve" | "reject";
  comment: string | null;
  votedAt: string;
}

export interface ActionApprovalView {
  approvalId: string;
  agentId: string;
  planDigest: string;
  /** 契约的 wire 名：`R0` / `R1` / `R2` / `R3`。 */
  riskLevel: string;
  requestedBy: string;
  reason: string | null;
  requestedAt: string;
  expiresAt: string;
  requiredApprovers: number;
  /** `pending` | `approved` | `rejected` | `expired` */
  status: string;
  approvedAt: string | null;
  votes: ActionApprovalVoteView[];
  /** 已签发（证明已写入库）：此时再投 / 再签都会被拒。 */
  issued: boolean;
  /** 审批时的计划原文（已由网关写入 `approval_ref`）。列表接口为 `null`。 */
  plan: unknown | null;
  /** 签发后的完整计划（含 attestation）。未签发为 `null`。 */
  issuedPlan: unknown | null;
}

export interface ActionApprovalIssueResult {
  approval: ActionApprovalView;
  /** 签发后自动下发时的命令 id；`dispatch=false` 时为 null。 */
  dispatchedCommandId: string | null;
}

export function normalizeActionApproval(payload: unknown): ActionApprovalView {
  const record = requiredRecord(payload, "approval");
  const votes = requiredArray(record.votes, "approval.votes").map((raw) => {
    const vote = requiredRecord(raw, "approval.votes[]");
    const decision = requiredString(vote.decision, "vote.decision");
    if (decision !== "approve" && decision !== "reject") {
      throw new Error(
        `Invalid API response: unknown vote decision ${decision}`,
      );
    }
    return {
      approver: requiredString(vote.approver, "vote.approver"),
      decision,
      comment: optionalString(vote.comment),
      votedAt: requiredString(vote.voted_at, "vote.voted_at"),
    } satisfies ActionApprovalVoteView;
  });
  return {
    approvalId: requiredString(record.approval_id, "approval.approval_id"),
    agentId: requiredString(record.agent_id, "approval.agent_id"),
    planDigest: requiredString(record.plan_digest, "approval.plan_digest"),
    riskLevel: requiredString(record.risk_level, "approval.risk_level"),
    requestedBy: requiredString(record.requested_by, "approval.requested_by"),
    reason: optionalString(record.reason),
    requestedAt: requiredString(record.requested_at, "approval.requested_at"),
    expiresAt: requiredString(record.expires_at, "approval.expires_at"),
    requiredApprovers: requiredNumber(
      record.required_approvers,
      "approval.required_approvers",
    ),
    status: requiredString(record.status, "approval.status"),
    approvedAt: optionalString(record.approved_at),
    votes,
    issued: requiredBoolean(record.issued, "approval.issued"),
    plan: record.plan ?? null,
    issuedPlan: record.issued_plan ?? null,
  };
}

/** 审批单列表（可选按机器过滤），按申请时间新 → 旧。 */
export async function fetchActionApprovals(
  agentId?: string,
): Promise<ActionApprovalView[]> {
  const query = agentId ? `?agent_id=${encodeURIComponent(agentId)}` : "";
  const payload = await requestJson<unknown>(`/api/v1/admin/approvals${query}`);
  if (!Array.isArray(payload)) {
    throw new Error("Invalid API response: approvals must be an array");
  }
  return payload.map(normalizeActionApproval);
}

/** 单张审批单（含计划原文与签发结果）。 */
export async function fetchActionApproval(
  approvalId: string,
): Promise<ActionApprovalView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/approvals/${encodeURIComponent(approvalId)}`,
  );
  return normalizeActionApproval(payload);
}

/**
 * 投一票。审批人身份由**服务端的 token 指纹**决定，客户端不能自填 ——
 * 请求体里只有 `decision` 与可选的 `comment`。
 *
 * 空评论不发：网关会把它当 `null`，与「不填」同一语义。
 */
export async function voteActionApproval(
  approvalId: string,
  decision: "approve" | "reject",
  comment?: string,
): Promise<ActionApprovalView> {
  const trimmed = comment?.trim() ?? "";
  const payload = await requestJson<unknown>(
    `/api/v1/admin/approvals/${encodeURIComponent(approvalId)}/votes`,
    {
      method: "POST",
      body: JSON.stringify({
        decision,
        ...(trimmed ? { comment: trimmed } : {}),
      }),
    },
  );
  return normalizeActionApproval(payload);
}

/**
 * 签发并（默认）下发。签发前网关会重算摘要与审批时比对 —— 内容被改过会回
 * `409 plan_changed_since_approval`，此时只能重新走审批。
 */
export async function issueActionApproval(
  approvalId: string,
  dispatch = true,
): Promise<ActionApprovalIssueResult> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/approvals/${encodeURIComponent(approvalId)}/issue?dispatch=${dispatch}`,
    { method: "POST" },
  );
  const record = requiredRecord(payload, "approvalIssue");
  return {
    approval: normalizeActionApproval(record),
    dispatchedCommandId: optionalString(record.dispatched_command_id),
  };
}

// ── 响应授权单（时间窗授权）──────────────────────────────────────────────────
//
// 与审批**并列**的第二条授权来源：给一台机器一段有期限的窗口，窗口内满足风险上限的
// 动作可以直接下发（不需要逐次审批）。设计见 `wist-体系设计规划.md` §2.9.1。
//
// 三条必须在前端守住的语义：
//   1. **期限由服务端算**：请求只发 `duration_minutes`，不发绝对时刻（客户端时钟不可信）；
//   2. **`state` 由服务端判定**（active / pending / expired / revoked），页面不自己比时间；
//   3. **撤销是软删**：撤销后仍然能读到这张单（`state = revoked`），它不是「不存在」。

/** 授权单的生效状态（服务端按自己的时钟判定）。 */
export type ResponseGrantState = "active" | "pending" | "expired" | "revoked";

export interface ResponseGrantView {
  grantId: string;
  /** `R0` / `R1` / `R2`。 */
  maxRisk: string;
  /** 可选 opcode 白名单；`null` = 不按 op 收窄。 */
  opcodes: string[] | null;
  notBefore: string;
  notAfter: string;
  reason: string | null;
  grantedBy: string;
  grantedAt: string;
  revokedAt: string | null;
  state: ResponseGrantState;
  /** 距到期秒数；非 `active` 时为 0。 */
  remainingSeconds: number;
}

export interface ResponseGrantEnvelope {
  agentId: string;
  /** `null` = 这台机器从未签发过授权单。 */
  grant: ResponseGrantView | null;
}

export interface PutResponseGrantInput {
  maxRisk: string;
  opcodes?: string[];
  /** 窗口长度（分钟）；省略 = 服务端默认 24h。永远不可能无限期。 */
  durationMinutes?: number;
  reason?: string;
}

const RESPONSE_GRANT_STATES: readonly ResponseGrantState[] = [
  "active",
  "pending",
  "expired",
  "revoked",
];

export function normalizeResponseGrantView(
  payload: unknown,
): ResponseGrantView {
  const record = requiredRecord(payload, "responseGrant");
  const state = requiredString(record.state, "responseGrant.state");
  if (!RESPONSE_GRANT_STATES.includes(state as ResponseGrantState)) {
    throw new Error(`Invalid API response: unknown grant state ${state}`);
  }
  return {
    grantId: requiredString(record.grant_id, "responseGrant.grant_id"),
    maxRisk: requiredString(record.max_risk, "responseGrant.max_risk"),
    opcodes: optionalStringArrayOrNull(record.opcodes, "responseGrant.opcodes"),
    notBefore: requiredString(record.not_before, "responseGrant.not_before"),
    notAfter: requiredString(record.not_after, "responseGrant.not_after"),
    reason: optionalStringOrNull(record.reason),
    grantedBy: requiredString(record.granted_by, "responseGrant.granted_by"),
    grantedAt: requiredString(record.granted_at, "responseGrant.granted_at"),
    revokedAt: optionalStringOrNull(record.revoked_at),
    state: state as ResponseGrantState,
    remainingSeconds:
      optionalNumber(
        record.remaining_seconds,
        "responseGrant.remaining_seconds",
      ) ?? 0,
  };
}

export function normalizeResponseGrantEnvelope(
  payload: unknown,
): ResponseGrantEnvelope {
  const record = requiredRecord(payload, "responseGrantEnvelope");
  const raw = record.grant;
  return {
    agentId: requiredString(record.agent_id, "responseGrantEnvelope.agent_id"),
    grant:
      raw === null || raw === undefined
        ? null
        : normalizeResponseGrantView(raw),
  };
}

/** 读这台机器当前的响应授权单（`null` = 从未签发）。 */
export async function fetchResponseGrant(
  agentId: string,
): Promise<ResponseGrantEnvelope> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/response-grant`,
  );
  return normalizeResponseGrantEnvelope(payload);
}

/** 签发 / 重新签发（覆盖）。重新签发会换一个新的 `grant_id`。 */
export async function putResponseGrant(
  agentId: string,
  input: PutResponseGrantInput,
): Promise<ResponseGrantEnvelope> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/response-grant`,
    {
      method: "PUT",
      body: JSON.stringify({
        max_risk: input.maxRisk,
        ...(input.opcodes && input.opcodes.length > 0
          ? { opcodes: input.opcodes }
          : {}),
        ...(input.durationMinutes !== undefined
          ? { duration_minutes: input.durationMinutes }
          : {}),
        ...(input.reason && input.reason.trim()
          ? { reason: input.reason.trim() }
          : {}),
      }),
    },
  );
  return normalizeResponseGrantEnvelope(payload);
}

/** 撤销（软删）。撤销后仍然能读到这张单，`state = revoked`。 */
export async function revokeResponseGrant(
  agentId: string,
): Promise<ResponseGrantEnvelope> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/response-grant`,
    { method: "DELETE" },
  );
  return normalizeResponseGrantEnvelope(payload);
}

// ── 发起响应：目标画像 / 执行结果 ────────────────────────────────────────────
//
// 两个只读端点，都服务于「发起响应」页：
//   * `plan-target`：把注册表 + 事实摘要拼成一份 `ActionPlan.target` 的形状。
//     `platform` / `arch` **只能来自 agent 上报的事实** —— 前端不编默认值
//     （一份会被签名的计划里写错系统信息，事后没法分辨是谁写错的）。
//   * `action-results`：执行结果。命令队列只有 `outcome` 与一行 `detail`，
//     清理类动作的价值全在产出里（扫出哪些文件、共多少字节）。

export interface PlanTargetView {
  agentId: string;
  instanceId: string | null;
  nodeId: string;
  hostName: string | null;
  /** 平台词表与 opcode 的 `platforms` 同源（`linux` / `macos`）。 */
  platform: string;
  arch: string;
}

export function normalizePlanTarget(payload: unknown): PlanTargetView {
  const record = requiredRecord(payload, "planTarget");
  return {
    agentId: requiredString(record.agent_id, "planTarget.agent_id"),
    instanceId: optionalStringOrNull(record.instance_id),
    nodeId: requiredString(record.node_id, "planTarget.node_id"),
    hostName: optionalStringOrNull(record.host_name),
    platform: requiredString(record.platform, "planTarget.platform"),
    arch: requiredString(record.arch, "planTarget.arch"),
  };
}

export async function fetchPlanTarget(
  agentId: string,
): Promise<PlanTargetView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/plan-target`,
  );
  return normalizePlanTarget(payload);
}

export interface ActionResultView {
  agentId: string;
  actionId: string;
  executionId: string;
  planDigest: string;
  /** 契约的 wire 值（`succeeded` / `failed` / `partial` …）。 */
  finalStatus: string;
  reportedAt: string;
  receivedAt: string;
  /** 整份 `ReportActionResult`（原样；形状由 wist-api 契约演进）。 */
  report: unknown;
}

export function normalizeActionResult(payload: unknown): ActionResultView {
  const record = requiredRecord(payload, "actionResult");
  return {
    agentId: requiredString(record.agent_id, "actionResult.agent_id"),
    actionId: requiredString(record.action_id, "actionResult.action_id"),
    executionId: requiredString(
      record.execution_id,
      "actionResult.execution_id",
    ),
    planDigest: requiredString(record.plan_digest, "actionResult.plan_digest"),
    finalStatus: requiredString(
      record.final_status,
      "actionResult.final_status",
    ),
    reportedAt: requiredString(record.reported_at, "actionResult.reported_at"),
    receivedAt: requiredString(record.received_at, "actionResult.received_at"),
    report: record.report,
  };
}

export async function fetchActionResult(
  agentId: string,
  actionId: string,
): Promise<ActionResultView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/action-results/${encodeURIComponent(actionId)}`,
  );
  return normalizeActionResult(payload);
}

export interface ActionResultListView {
  agentId: string;
  /** 时间倒序（最新在前），由网关排序，前端不再重排。 */
  results: ActionResultView[];
}

export function normalizeActionResults(payload: unknown): ActionResultListView {
  const record = requiredRecord(payload, "actionResults");
  return {
    agentId: requiredString(record.agent_id, "actionResults.agent_id"),
    results: requiredArrayOf(
      record.results,
      "actionResults.results",
      normalizeActionResult,
    ),
  };
}

/**
 * 这台机器最近的执行结果（`limit` 由网关夹到 1..=50，默认 10）。
 *
 * 为什么要有列表：单条结果只活在发起页当次会话里（`actionId` 一刷新就没），
 * 结果却是审计与复核要反复看的东西 —— 刷新后必须还有入口。
 */
export async function fetchActionResults(
  agentId: string,
  limit?: number,
): Promise<ActionResultListView> {
  const params = new URLSearchParams();
  if (limit !== undefined) params.set("limit", String(limit));
  const search = params.toString();
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/action-results${search ? `?${search}` : ""}`,
  );
  return normalizeActionResults(payload);
}

// ── 发起响应：下发计划 / 提交审批 ───────────────────────────────────────────

/** 一份执行计划的 wire 形状（与 agentd `run-plan --plan` 读的文件同形）。 */
export interface ActionPlanPayload {
  api_version: string;
  kind: string;
  meta: {
    action_id: string;
    request_id: string;
    template_id: string | null;
    tenant_id: string;
    environment_id: string;
    plan_version: number;
    compiled_at: string;
    expires_at: string;
  };
  target: {
    agent_id: string;
    instance_id: string | null;
    node_id: string;
    host_name: string | null;
    platform: string;
    arch: string;
    selectors: Record<string, string>;
  };
  constraints: {
    risk_level: string;
    approval_ref: string | null;
    approval_mode: string;
    requested_by: string;
    reason: string | null;
    max_total_duration_ms: number;
    step_timeout_default_ms: number;
    execution_profile: string;
    required_capabilities: string[];
  };
  program: {
    entry: string;
    steps: Array<{
      id: string;
      kind: string;
      op: string | null;
      args?: unknown;
    }>;
  };
}

/**
 * 直发一份计划（**必须有有效响应授权单**，否则网关回 403）。
 *
 * 只用于 R0/R1 的预览类动作；R2 请走 {@link submitActionApproval}（一次一审）。
 */
export async function dispatchActionPlan(
  agentId: string,
  plan: ActionPlanPayload,
): Promise<{ commandId: string | null }> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/plans`,
    { method: "POST", body: JSON.stringify(plan) },
  );
  const record = requiredRecord(payload, "dispatchActionPlan");
  return { commandId: optionalStringOrNull(record.command_id) };
}

/**
 * 提交一份计划等待审批（R2）。
 *
 * 审批人身份由 token 派生，前端不发；计划的 `approval_ref` 由网关铸号后覆盖，
 * 所以这里传 `null` 就行。
 */
export async function submitActionApproval(
  agentId: string,
  plan: ActionPlanPayload,
  reason?: string,
): Promise<ActionApprovalView> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/agents/${encodeURIComponent(agentId)}/approvals`,
    {
      method: "POST",
      body: JSON.stringify({
        plan,
        ...(reason && reason.trim() ? { reason: reason.trim() } : {}),
      }),
    },
  );
  return normalizeActionApproval(payload);
}

// ── 审批公钥（外部签发）──────────────────────────────────────────────────────
//
// 私钥在审批人手上的 `wist-approve`，网关只持有公钥：它的作用只有两个 ——
// 收到签名时验一遍（挡垃圾）、以及给页面和 CLI 一个**可以人工核对**的指纹。
// 真正的授权在执行侧（agentd 的锚），所以吊销公钥不会让已签发的计划失效。

export interface ApproverKeyView {
  keyId: string;
  /** `user:<id>` / `role:approver` …（审计与展示） */
  owner: string;
  /** DER 的 sha256 前 16 位 hex —— 页面与 `wist-approve key show` 核对的就是它。 */
  fingerprint: string;
  addedBy: string;
  addedAt: string;
  /** `null` = 生效中。 */
  revokedAt: string | null;
}

export function normalizeApproverKey(payload: unknown): ApproverKeyView {
  const record = requiredRecord(payload, "approverKey");
  return {
    keyId: requiredString(record.key_id, "approverKey.key_id"),
    owner: requiredString(record.owner, "approverKey.owner"),
    fingerprint: requiredString(record.fingerprint, "approverKey.fingerprint"),
    addedBy: requiredString(record.added_by, "approverKey.added_by"),
    addedAt: requiredString(record.added_at, "approverKey.added_at"),
    revokedAt: optionalStringOrNull(record.revoked_at),
  };
}

export async function fetchApproverKeys(): Promise<ApproverKeyView[]> {
  const payload = await requestJson<unknown>("/api/v1/admin/approver-keys");
  const record = requiredRecord(payload, "approverKeys");
  return requiredArrayOf(
    record.keys,
    "approverKeys.keys",
    normalizeApproverKey,
  );
}

export async function registerApproverKey(input: {
  keyId: string;
  owner: string;
  publicKey: string;
  /** 重新启用一把**已吊销**的钥匙；不传 = 保持吊销（网关回 409）。 */
  reactivate?: boolean;
}): Promise<ApproverKeyView> {
  const payload = await requestJson<unknown>("/api/v1/admin/approver-keys", {
    method: "POST",
    body: JSON.stringify({
      key_id: input.keyId,
      owner: input.owner,
      public_key: input.publicKey,
      ...(input.reactivate ? { reactivate: true } : {}),
    }),
  });
  return normalizeApproverKey(payload);
}

export async function revokeApproverKey(keyId: string): Promise<void> {
  await requestNoContent(
    `/api/v1/admin/approver-keys/${encodeURIComponent(keyId)}`,
    { method: "DELETE" },
  );
}

/**
 * 审批终端（`wist-approve`）安装包：网关的**包管理**（与 agent 安装包同一套）。
 *
 * 三个平台各自一条记录：`source` 是**网关能读到的**地址（`https://…` 或容器内绝对路径
 * 如 `/packages/<文件名>`），录入时网关会立刻拉取并缓存，之后分发端点只读缓存。
 * `available=false` 表示记录还在但缓存的副本没了（重新录入即可）。
 */
export interface ApproverPackageView {
  platform: string;
  source: string;
  packageSha256: string;
  version: string;
  updatedBy: string;
  updatedAt: string;
  available: boolean;
}

export function normalizeApproverPackage(
  payload: unknown,
  at: string,
): ApproverPackageView {
  const record = requiredRecord(payload, at);
  return {
    platform: requiredString(record.platform, `${at}.platform`),
    source: requiredString(record.source, `${at}.source`),
    packageSha256: requiredString(
      record.package_sha256 ?? record.packageSha256,
      `${at}.packageSha256`,
    ),
    version: optionalStringValue(record.version),
    updatedBy: optionalStringValue(record.updated_by ?? record.updatedBy),
    updatedAt: optionalStringValue(record.updated_at ?? record.updatedAt),
    available: record.available === true,
  };
}

export async function fetchApproverPackages(): Promise<ApproverPackageView[]> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/approver/install-package",
  );
  const record = requiredRecord(payload, "approverPackages");
  return requiredArrayOf(
    record.packages,
    "approverPackages.packages",
    normalizeApproverPackage,
  );
}

export async function registerApproverPackage(input: {
  platform: string;
  source: string;
  /** 可选：网关拿它核对拉下来的字节，不符即拒。 */
  packageSha256?: string;
  /** wist-hub 访问令牌（可选，不入库）：随本次请求发送；缺省用 `[hub] token`。 */
  hubToken?: string;
  /** wist-hub 基地址（可选覆盖，不入库）：随本次请求发送；缺省用 `[hub] base_url`。 */
  hubBaseUrl?: string;
}): Promise<ApproverPackageView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/approver/install-package",
    {
      method: "POST",
      body: JSON.stringify({
        platform: input.platform,
        source: input.source,
        ...(input.packageSha256?.trim()
          ? { package_sha256: input.packageSha256.trim() }
          : {}),
        hub_token: input.hubToken?.trim() || undefined,
        hub_base_url: input.hubBaseUrl?.trim() || undefined,
      }),
    },
  );
  return normalizeApproverPackage(payload, "approverPackage");
}

/** 撤销某平台的来源。只删记录、不删网关缓存的副本（现场回滚不必重新拉）。 */
export async function removeApproverPackage(
  platform: string,
): Promise<boolean> {
  const payload = await requestJson<unknown>(
    `/api/v1/admin/approver/install-package/${encodeURIComponent(platform)}`,
    { method: "DELETE" },
  );
  const record = requiredRecord(payload, "approverPackageRemoval");
  return record.removed === true;
}

// ── 自定义采集目录（`ApplicationLog` 面）──────────────────────────────────────
//
// 后端 `custom_log_sources.rs`：`GET / PUT / DELETE
// /api/v1/admin/agents/{agent_id}/custom-log-sources[/{source_id}]`。
// 配置即授权 —— 写入/删除会同步物化该面的常驻工作，`work_status` 是同步后的状态。

/** 一条自定义采集目录（`CustomLogSourceView`）。 */
export interface CustomLogSourceView {
  agentId: string;
  sourceId: string;
  /** 绝对路径目录（网关已限定在 `allowed_source_roots` 内）。 */
  dir: string;
  /** 只采文件名命中这些后缀的文件；空 = 不按后缀筛。 */
  suffixes: string[];
  multiline: string;
  excludeGlobs: string[];
  dropIfContains: string[];
  detail: string;
  updatedBy: string;
  updatedAt: string;
  /**
   * 这台 agent 现在**承接不了**的能力（空 = 能承接）。
   * 未上报能力的旧 agentd 给空表 ——「不知道」不等于「不会」，与网关派活同一条口径。
   */
  missingCapabilities: string[];
}

/** 一台机器的全部自定义采集目录 + roots + 该面工作状态（`CustomLogSourceList`）。 */
export interface CustomLogSourcesView {
  agentId: string;
  /** 网关当前允许落地的目录 roots —— 表单直接拿它做提示与校验。 */
  allowedSourceRoots: string[];
  /** `ApplicationLog` 面的常驻工作状态：`none` / `active` / `revoked`。 */
  workStatus: string;
  sources: CustomLogSourceView[];
}

/** `PUT` 的响应：写入后的那一条 + 同步后的工作状态。 */
export interface CustomLogSourceUpsertResult {
  source: CustomLogSourceView;
  workStatus: string;
}

function normalizeCustomLogSource(value: unknown): CustomLogSourceView {
  const record = requiredRecord(value, "customLogSource");
  return {
    agentId: requiredString(record.agent_id, "customLogSource.agent_id"),
    sourceId: requiredString(record.source_id, "customLogSource.source_id"),
    dir: requiredString(record.dir, "customLogSource.dir"),
    suffixes: optionalStringArray(record, ["suffixes"], "customLogSource.suffixes"),
    multiline:
      typeof record.multiline === "string" ? record.multiline : "none",
    excludeGlobs: optionalStringArray(
      record,
      ["exclude_globs", "excludeGlobs"],
      "customLogSource.excludeGlobs",
    ),
    dropIfContains: optionalStringArray(
      record,
      ["drop_if_contains", "dropIfContains"],
      "customLogSource.dropIfContains",
    ),
    detail: typeof record.detail === "string" ? record.detail : "",
    updatedBy: typeof record.updated_by === "string" ? record.updated_by : "",
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : "",
    missingCapabilities: optionalStringArray(
      record,
      ["missing_capabilities", "missingCapabilities"],
      "customLogSource.missingCapabilities",
    ),
  };
}

export function normalizeCustomLogSources(
  payload: unknown,
): CustomLogSourcesView {
  const record = requiredRecord(payload, "customLogSources");
  return {
    agentId: requiredString(record.agent_id, "customLogSources.agent_id"),
    allowedSourceRoots: optionalStringArray(
      record,
      ["allowed_source_roots", "allowedSourceRoots"],
      "customLogSources.allowedSourceRoots",
    ),
    workStatus:
      typeof record.work_status === "string" ? record.work_status : "none",
    sources: requiredArray(record.sources, "customLogSources.sources").map(
      normalizeCustomLogSource,
    ),
  };
}

function customLogSourcesPath(agentId: string, sourceId?: string): string {
  const base = `/api/v1/admin/agents/${encodeURIComponent(agentId)}/custom-log-sources`;
  return sourceId === undefined
    ? base
    : `${base}/${encodeURIComponent(sourceId)}`;
}

/** 读这台机器的自定义采集目录 + 允许的 roots + 该面工作状态。 */
export async function fetchCustomLogSources(
  agentId: string,
): Promise<CustomLogSourcesView> {
  const payload = await requestJson<unknown>(customLogSourcesPath(agentId));
  return normalizeCustomLogSources(payload);
}

/**
 * 写入/覆盖一条（按 `source_id` 定位；`source_id` 由「新增」时网关派生并返回）。
 *
 * 网关的拒收都是**可照着改**的：400 = 目录越界 / 后缀形状 / 读法不在词表，
 * 409 = 这台 agent 没声明所需能力（`code = custom_log_source_unsupported`）。
 */
export async function putCustomLogSource(
  agentId: string,
  sourceId: string,
  body: {
    dir: string;
    suffixes: string[];
    multiline: string;
    exclude_globs: string[];
    drop_if_contains: string[];
    detail: string;
  },
): Promise<CustomLogSourceUpsertResult> {
  const payload = await requestJson<unknown>(
    customLogSourcesPath(agentId, sourceId),
    { method: "PUT", body: JSON.stringify(body) },
  );
  const record = requiredRecord(payload, "customLogSourceUpsert");
  return {
    source: normalizeCustomLogSource(record.source),
    workStatus:
      typeof record.work_status === "string" ? record.work_status : "none",
  };
}

export async function createCustomLogSource(
  agentId: string,
  body: {
    dir: string;
    suffixes: string[];
    multiline: string;
    exclude_globs: string[];
    drop_if_contains: string[];
    detail: string;
  },
): Promise<CustomLogSourceUpsertResult> {
  const payload = await requestJson<unknown>(customLogSourcesPath(agentId), {
    method: "POST",
    body: JSON.stringify(body),
  });
  const record = requiredRecord(payload, "customLogSourceUpsert");
  return {
    source: normalizeCustomLogSource(record.source),
    workStatus:
      typeof record.work_status === "string" ? record.work_status : "none",
  };
}

/** 删一条。最后一条删完，该面工作会转 `revoked`。 */
export async function deleteCustomLogSource(
  agentId: string,
  sourceId: string,
): Promise<{ workStatus: string }> {
  const payload = await requestJson<unknown>(
    customLogSourcesPath(agentId, sourceId),
    { method: "DELETE" },
  );
  const record = requiredRecord(payload, "customLogSourceRemoval");
  return {
    workStatus:
      typeof record.work_status === "string" ? record.work_status : "none",
  };
}

// ── 关键服务（实例 / 候选 / 预授权策略）─────────────────────────────────────
//
// 后端契约见 `wist-gateway` 的 `api/key_services.rs`。线上字段是 snake_case；
// 这里统一归一成 camelCase，页面只认 camelCase（与其它 view 一致）。

export interface KeyServiceEndpointView {
  protocol: string;
  bindIp: string;
  port: number;
}

export interface KeyServiceIdentityView {
  /** `image` | `package` | `executable`。 */
  kind: string;
  value: string;
}

/** agentd 实测的逐实例采集结果（`local_work.standing[].collection.targets`）。 */
export interface ObservedCollectionView {
  /** `succeeded` | `failed` | `pending`（采集器原样给的）。 */
  status: string;
  /** 失败原因；成功/旧采集器时为空。 */
  error: string | null;
  /** 采集器最近一次观测的时刻。 */
  observedAt: string;
}

/** 开通采集的审批 / 签发进度（网关按审批单事实派生，不解析采集器错误文本）。 */
export interface ProvisioningView {
  /**
   * `pending` | `approved` | `issued` | `rejected` | `expired` | `unknown` | `not_required`。
   *
   * `not_required` = 该类型不需要凭据投放（Kafka 等）；`approvalId` / `expiresAt` 为空。
   */
  state: string;
  /** 这张（最靠前的）单的 id。`not_required` 时为空串（网关不序列化）。 */
  approvalId: string;
  /** 单的到期时刻。`not_required` 时为空串（网关不序列化）。 */
  expiresAt: string;
}

/** 一台机器上的一个关键服务实例（服务信息 + 状态机字段）。 */
export interface KeyServiceView {
  key: string;
  hostId: string;
  serviceType: string;
  version: string | null;
  identity: KeyServiceIdentityView;
  endpoints: KeyServiceEndpointView[];
  /** `published`（有宿主端点）/ `container`（无宿主端口，agentd 进容器网络直采）/ `internal`（采不到）。 */
  exposure: string;
  /** 有可采集面且 agentd 能到达它（网关派生）；旧网关不返回时前端按 metricFaces 近似。 */
  collectable: boolean;
  /** 服务自己的日志面（D4，来自知识库/软件知识库 profile）。 */
  logFaces: string[];
  /** 服务自己的指标面（D4，来自知识库/软件知识库 profile）。 */
  metricFaces: string[];
  containerId: string | null;
  evidence: string[];
  lastSeen: string;
  /** `candidate` | `active` | `suspect` | `pending_revoke` | `revoked` | `ignored`。 */
  stage: string;
  /** `none` | `granted` | `denied`。 */
  grant: string;
  /** `off` | `on` | `paused` | `failing`（**实际**采集状态）。 */
  collection: string;
  /** agentd 实测的**这个实例**最近一轮采集结果；`null` = 没报过 / 没匹配上。 */
  observedCollection: ObservedCollectionView | null;
  /**
   * 开通采集的审批进度。
   *
   * `null` = 网关说「没有绑在这个实例上的单」；`undefined` = 旧网关没这个字段
   * （两者要分开：前者可以说「未开通」，后者只能说「不知道」）。
   */
  provisioning?: ProvisioningView | null;
  /** `off` | `on` | `paused`（状态机**希望**采集器做什么）。 */
  intent: string;
  missedRounds: number;
  firstSeenAt: string;
  updatedAt: string;
}

export interface KeyServiceCountsView {
  total: number;
  granted: number;
  pending: number;
  denied: number;
}

export interface KeyServiceListView {
  /** 最近一帧 DSNAP 的接收时间；空串 = 还没有数据（不是“刚刷新”）。 */
  generatedAt: string;
  counts: KeyServiceCountsView;
  services: KeyServiceView[];
}

function normalizeKeyServiceExposure(
  value: unknown,
  endpoints: KeyServiceEndpointView[],
  containerId: string | null,
): string {
  // 网关由 `endpoints` + `container_id` 派生 `exposure`；旧网关没这个字段时按同一口径自己推。
  if (typeof value === "string" && value.trim() !== "") {
    return value;
  }
  if (endpoints.length > 0) return "published";
  return containerId ? "container" : "internal";
}

function normalizeKeyServiceCollectable(
  value: unknown,
  metricFaces: string[],
  endpoints: KeyServiceEndpointView[],
  containerId: string | null,
): boolean {
  if (typeof value === "boolean") return value;
  // 旧网关不返回 `collectable` / `metric_faces`：按可达性近似；没有指标面则不可采。
  return (
    metricFaces.length > 0 && (endpoints.length > 0 || containerId !== null)
  );
}

function normalizeKeyServiceEndpoint(
  value: unknown,
  fieldName: string,
): KeyServiceEndpointView {
  const record = requiredRecord(value, fieldName);
  return {
    protocol: requiredString(record.protocol, `${fieldName}.protocol`),
    bindIp: requiredString(record.bind_ip, `${fieldName}.bind_ip`),
    port: requiredNumber(record.port, `${fieldName}.port`),
  };
}

function normalizeKeyServiceIdentity(
  value: unknown,
  fieldName: string,
): KeyServiceIdentityView {
  const record = requiredRecord(value, fieldName);
  return {
    kind: requiredString(record.kind, `${fieldName}.kind`),
    value: requiredString(record.value, `${fieldName}.value`),
  };
}

function normalizeObservedCollection(
  value: unknown,
  fieldName: string,
): ObservedCollectionView | null {
  // 旧网关不返回这个字段：那时是 `undefined`，不是“没采”—— 返回 null 让展示回落到旧逻辑。
  if (value === null || value === undefined) return null;
  const record = requiredRecord(value, fieldName);
  return {
    status: requiredString(record.status, `${fieldName}.status`),
    // `error` 是 `#[serde(skip_serializing_if)]`，成功时整个键缺失。
    error:
      record.error === null || record.error === undefined
        ? null
        : requiredString(record.error, `${fieldName}.error`),
    observedAt: requiredString(record.observed_at, `${fieldName}.observed_at`),
  };
}

function normalizeProvisioning(
  value: unknown,
  fieldName: string,
): ProvisioningView | null | undefined {
  // 旧网关不返回这个字段：`undefined` = 不知道，不能等同于「没有单」（那会说成「未开通」）。
  if (value === undefined) return undefined;
  if (value === null) return null;
  const record = requiredRecord(value, fieldName);
  const state = requiredString(record.state, `${fieldName}.state`);
  // `not_required` 不需要单子，网关会省略 id / 到期时刻；其它状态缺字段仍是契约漂移。
  const optional = state === "not_required";
  return {
    state,
    approvalId: optional
      ? (optionalString(record.approval_id) ?? "")
      : requiredString(record.approval_id, `${fieldName}.approval_id`),
    expiresAt: optional
      ? (optionalString(record.expires_at) ?? "")
      : requiredString(record.expires_at, `${fieldName}.expires_at`),
  };
}

function normalizeKeyService(value: unknown, fieldName: string): KeyServiceView {
  const record = requiredRecord(value, fieldName);
  const endpoints = requiredArray(record.endpoints, `${fieldName}.endpoints`).map(
    (endpoint, index) =>
      normalizeKeyServiceEndpoint(endpoint, `${fieldName}.endpoints[${index}]`),
  );
  // 可达性/可采判定要读容器身份：先解析它，再算 exposure/collectable。
  const containerId = nullableString(
    record.container_id,
    `${fieldName}.container_id`,
  );
  const readFaces = (raw: unknown, name: string): string[] =>
    raw === undefined || raw === null
      ? []
      : requiredArray(raw, `${fieldName}.${name}`).map((value, index) =>
          requiredString(value, `${fieldName}.${name}[${index}]`),
        );
  const logFaces = readFaces(record.log_faces ?? record.logFaces, "logFaces");
  const metricFaces = readFaces(
    record.metric_faces ?? record.metricFaces,
    "metricFaces",
  );
  return {
    key: requiredString(record.key, `${fieldName}.key`),
    hostId: requiredString(record.host_id, `${fieldName}.host_id`),
    serviceType: requiredString(
      record.service_type,
      `${fieldName}.service_type`,
    ),
    version: nullableString(record.version, `${fieldName}.version`),
    identity: normalizeKeyServiceIdentity(
      record.identity,
      `${fieldName}.identity`,
    ),
    endpoints,
    exposure: normalizeKeyServiceExposure(record.exposure, endpoints, containerId),
    collectable: normalizeKeyServiceCollectable(
      record.collectable,
      metricFaces,
      endpoints,
      containerId,
    ),
    logFaces,
    metricFaces,
    containerId,
    evidence: requiredArray(record.evidence, `${fieldName}.evidence`).map(
      (line, index) => requiredString(line, `${fieldName}.evidence[${index}]`),
    ),
    lastSeen: requiredString(record.last_seen, `${fieldName}.last_seen`),
    stage: requiredString(record.stage, `${fieldName}.stage`),
    grant: requiredString(record.grant, `${fieldName}.grant`),
    collection: requiredString(record.collection, `${fieldName}.collection`),
    observedCollection: normalizeObservedCollection(
      record.observed_collection,
      `${fieldName}.observed_collection`,
    ),
    provisioning: normalizeProvisioning(
      record.provisioning,
      `${fieldName}.provisioning`,
    ),
    intent: requiredString(record.intent, `${fieldName}.intent`),
    missedRounds: requiredNumber(
      record.missed_rounds,
      `${fieldName}.missed_rounds`,
    ),
    firstSeenAt: requiredString(
      record.first_seen_at,
      `${fieldName}.first_seen_at`,
    ),
    updatedAt: requiredString(record.updated_at, `${fieldName}.updated_at`),
  };
}

export function normalizeKeyServiceList(payload: unknown): KeyServiceListView {
  const root = requiredRecord(payload, "keyServices");
  const counts = requiredRecord(root.counts, "keyServices.counts");
  return {
    generatedAt: requiredString(
      root.generated_at,
      "keyServices.generated_at",
    ),
    counts: {
      total: requiredNumber(counts.total, "keyServices.counts.total"),
      granted: requiredNumber(counts.granted, "keyServices.counts.granted"),
      pending: requiredNumber(counts.pending, "keyServices.counts.pending"),
      denied: requiredNumber(counts.denied, "keyServices.counts.denied"),
    },
    services: requiredArray(root.services, "keyServices.services").map(
      (service, index) => normalizeKeyService(service, `keyServices.services[${index}]`),
    ),
  };
}

/** 关键服务列表过滤（全部可选，AND）。 */
export interface KeyServiceFilter {
  grant?: string;
  stage?: string;
  serviceType?: string;
  hostId?: string;
}

/** 实例级人工授权：允许 / 禁止 / 恢复默认。 */
export interface KeyServiceGrantCommand {
  keys: string[];
  action: "grant" | "deny" | "inherit";
}

export interface KeyServiceGrantResult {
  updated: number;
  totalOverrides: number;
}

/** 批量写实例级例外（`grants.json`）；订阅端下一拍调和。 */
export async function putKeyServiceGrants(
  command: KeyServiceGrantCommand,
): Promise<KeyServiceGrantResult> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/key-services/grants",
    { method: "POST", body: JSON.stringify(command) },
  );
  const root = requiredRecord(payload, "keyServiceGrants");
  return {
    updated: requiredNumber(root.updated, "keyServiceGrants.updated"),
    totalOverrides: requiredNumber(
      root.total_overrides,
      "keyServiceGrants.total_overrides",
    ),
  };
}

/**
 * 数据库采集审批：网关把实例编成一份 `db.provision.apply` 计划，
 * 走与处置审批完全相同的「审批 → 签发 → 下发」链路。
 */
export interface CollectionApprovalResult {
  approvalId: string;
  agentId: string;
  key: string;
  engine: string;
  serviceKey: string;
  riskLevel: string;
}

export async function requestDatabaseCollection(
  key: string,
  reason?: string,
): Promise<CollectionApprovalResult> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/key-services/collection-requests",
    {
      method: "POST",
      body: JSON.stringify(reason ? { key, reason } : { key }),
    },
  );
  const root = requiredRecord(payload, "collectionApproval");
  return {
    approvalId: requiredString(
      root.approval_id,
      "collectionApproval.approval_id",
    ),
    agentId: requiredString(root.agent_id, "collectionApproval.agent_id"),
    key: requiredString(root.key, "collectionApproval.key"),
    engine: requiredString(root.engine, "collectionApproval.engine"),
    serviceKey: requiredString(
      root.service_key,
      "collectionApproval.service_key",
    ),
    riskLevel: requiredString(
      root.risk_level,
      "collectionApproval.risk_level",
    ),
  };
}

/** 实例清单（`?grant=` / `?host_id=` 等可只取子集）。 */
export async function fetchKeyServices(
  filter?: KeyServiceFilter,
): Promise<KeyServiceListView> {
  const params = new URLSearchParams();
  if (filter?.grant) params.set("grant", filter.grant);
  if (filter?.stage) params.set("stage", filter.stage);
  if (filter?.serviceType) params.set("service_type", filter.serviceType);
  if (filter?.hostId) params.set("host_id", filter.hostId);
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const payload = await requestJson<unknown>(
    `/api/v1/admin/key-services${suffix}`,
  );
  return normalizeKeyServiceList(payload);
}

/** 候选：`grant = none` 且仍在场的实例（撤销后的记录不算）。 */
export async function fetchKeyServiceCandidates(): Promise<KeyServiceListView> {
  const payload = await requestJson<unknown>(
    "/api/v1/admin/key-services/candidates",
  );
  return normalizeKeyServiceList(payload);
}

// ── 全流量面：平台为这台主机指定的网卡 ─────────────────────────────────────
//
// 后端：`GET|PUT|DELETE /api/v1/admin/agents/{agent_id}/flow-interface`
// （网关 0.76.0 起）。**没有站点级默认**：要采哪张卡，就按这台主机配。
// 目录里的 `target = "platform"` 会在派活前被替换成 `iface:<这里配的名字>`；
// 没配 = 那个单元今天不派（页面上是「待配置」，不是失败）。

export interface AgentFlowInterfaceView {
  agentId: string;
  /** `null` = 这台主机没指定网卡。 */
  ifname: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

function agentFlowInterfacePath(agentId: string): string {
  return `/api/v1/admin/agents/${encodeURIComponent(agentId)}/flow-interface`;
}

export function normalizeAgentFlowInterface(
  payload: unknown,
): AgentFlowInterfaceView {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("agent flow interface: response is not an object");
  }
  const record = payload as Record<string, unknown>;
  return {
    agentId: requiredString(record.agent_id, "agentFlowInterface.agentId"),
    ifname: typeof record.ifname === "string" ? record.ifname : null,
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
    updatedBy: typeof record.updated_by === "string" ? record.updated_by : null,
  };
}

/** 读这台主机当前指定的网卡（没配时 `ifname` 是 `null`，不是错误）。 */
export async function fetchAgentFlowInterface(
  agentId: string,
): Promise<AgentFlowInterfaceView> {
  const payload = await requestJson<unknown>(agentFlowInterfacePath(agentId));
  return normalizeAgentFlowInterface(payload);
}

/**
 * 指定网卡（裸名字或 `iface:<name>`；网关侧存裸名字）。
 *
 * 非法名字（`auto` / 空 / 超 15 字节 / 带空白）网关回 400 且**什么都不写**；
 * 成功后排一条 `refresh(facts)`，下一个状态上报就会按新网卡重建工作参数。
 */
export async function setAgentFlowInterface(
  agentId: string,
  ifname: string,
): Promise<AgentFlowInterfaceView> {
  const payload = await requestJson<unknown>(agentFlowInterfacePath(agentId), {
    method: "PUT",
    body: JSON.stringify({ ifname }),
  });
  return normalizeAgentFlowInterface(payload);
}

/** 撤掉这台主机的网卡配置（幂等）：全流量面那个单元从下一拍起不再派。 */
export async function clearAgentFlowInterface(
  agentId: string,
): Promise<AgentFlowInterfaceView> {
  const payload = await requestJson<unknown>(agentFlowInterfacePath(agentId), {
    method: "DELETE",
  });
  return normalizeAgentFlowInterface(payload);
}

// ── 维护授权码（客户签发给中心，作为临时 gateway-api 凭据） ──

export interface MaintenanceGrantView {
  id: string;
  subject: string;
  roles: string[];
  /** Unix 秒。 */
  issuedAt: number;
  /** Unix 秒。 */
  expiresAt: number;
  /** Unix 秒；null = 未撤销。 */
  revokedAt: number | null;
}

export interface IssuedMaintenanceGrantView {
  id: string;
  /** 明文只返回一次。 */
  code: string;
  subject: string;
  roles: string[];
  /** Unix 秒。 */
  expiresAt: number;
}

function optionalUnixSeconds(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined) return null;
  return requiredNumber(value, fieldName);
}

export async function listMaintenanceGrants(): Promise<MaintenanceGrantView[]> {
  const payload = await requestJson<unknown>("/api/v1/admin/maintenance-grants");
  return requiredArray(payload, "maintenanceGrants").map((item, index) => {
    const at = `maintenanceGrants[${index}]`;
    const record = requiredRecord(item, at);
    return {
      id: requiredString(record.id, `${at}.id`),
      subject: requiredString(record.subject, `${at}.subject`),
      roles: requiredStringArray(record.roles ?? [], `${at}.roles`),
      issuedAt: requiredNumber(record.issued_at, `${at}.issued_at`),
      expiresAt: requiredNumber(record.expires_at, `${at}.expires_at`),
      revokedAt: optionalUnixSeconds(record.revoked_at, `${at}.revoked_at`),
    };
  });
}

/** 签发一把维护授权码（明文只在本次响应里出现一次）。 */
export async function issueMaintenanceGrant(command: {
  ttlSeconds: number;
  subject?: string;
}): Promise<IssuedMaintenanceGrantView> {
  const subject = command.subject?.trim();
  const payload = await requestJson<unknown>("/api/v1/admin/maintenance-grants", {
    method: "POST",
    body: JSON.stringify({
      ttl_seconds: command.ttlSeconds,
      ...(subject ? { subject } : {}),
    }),
  });
  const record = requiredRecord(payload, "maintenanceGrant");
  return {
    id: requiredString(record.id, "maintenanceGrant.id"),
    code: requiredString(record.code, "maintenanceGrant.code"),
    subject: requiredString(record.subject, "maintenanceGrant.subject"),
    roles: requiredStringArray(record.roles ?? [], "maintenanceGrant.roles"),
    expiresAt: requiredNumber(record.expires_at, "maintenanceGrant.expires_at"),
  };
}

export async function revokeMaintenanceGrant(grantId: string): Promise<void> {
  await requestNoContent(
    `/api/v1/admin/maintenance-grants/${encodeURIComponent(grantId)}/revoke`,
    { method: "POST" },
  );
}

// ── 办公灯塔（wist-light）探测记录 ──────────────────────────────────────────
//
// 灯塔控制面（`wist-light-ctrl`）随 gateway-stack 集成；它的只读接口不直接暴露给浏览器，
// 而是由网关管理面代理成 `GET /api/v1/admin/light/probe-records`（走同一套 admin 鉴权）。

export interface LightProbeTargetView {
  proto: string;
  family: string;
  port: number;
}

export interface LightProbeTargetResultView {
  proto: string;
  family: string;
  port: number;
  outcome: string;
  latencyMs: number;
  detail: string;
}

export interface LightProbeResultView {
  probeId: string;
  tenantId: string;
  envId: string;
  agentId: string;
  vantageId: string;
  vantageKind: string;
  mode: string;
  observedSourceIp: string;
  targets: LightProbeTargetResultView[];
  startedAt: string;
  finishedAt: string;
}

export interface LightProbeRecordView {
  probeId: string;
  tenantId: string;
  envId: string;
  agentId: string;
  mode: string;
  targets: LightProbeTargetView[];
  status: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  result: LightProbeResultView | null;
}

export interface LightProbeRecordsView {
  vantageId: string;
  vantageKind: string;
  records: LightProbeRecordView[];
}

function normalizeLightProbeTarget(value: unknown, fieldName: string): LightProbeTargetView {
  const record = requiredRecord(value, fieldName);
  return {
    proto: requiredString(record.proto, `${fieldName}.proto`),
    family: requiredString(record.family, `${fieldName}.family`),
    port: requiredNumber(record.port, `${fieldName}.port`),
  };
}

function normalizeLightProbeTargetResult(
  value: unknown,
  fieldName: string,
): LightProbeTargetResultView {
  const record = requiredRecord(value, fieldName);
  return {
    proto: requiredString(record.proto, `${fieldName}.proto`),
    family: requiredString(record.family, `${fieldName}.family`),
    port: requiredNumber(record.port, `${fieldName}.port`),
    outcome: requiredString(record.outcome, `${fieldName}.outcome`),
    latencyMs: requiredNumber(record.latency_ms, `${fieldName}.latency_ms`),
    detail: typeof record.detail === "string" ? record.detail : "",
  };
}

function normalizeLightProbeResult(value: unknown, fieldName: string): LightProbeResultView {
  const record = requiredRecord(value, fieldName);
  return {
    probeId: requiredString(record.probe_id, `${fieldName}.probe_id`),
    tenantId: requiredString(record.tenant_id, `${fieldName}.tenant_id`),
    envId: requiredString(record.env_id, `${fieldName}.env_id`),
    agentId: requiredString(record.agent_id, `${fieldName}.agent_id`),
    vantageId: requiredString(record.vantage_id, `${fieldName}.vantage_id`),
    vantageKind: typeof record.vantage_kind === "string" ? record.vantage_kind : "",
    mode: requiredString(record.mode, `${fieldName}.mode`),
    observedSourceIp: requiredString(record.observed_source_ip, `${fieldName}.observed_source_ip`),
    targets: requiredArray(record.targets, `${fieldName}.targets`).map((target, index) =>
      normalizeLightProbeTargetResult(target, `${fieldName}.targets[${index}]`),
    ),
    startedAt: requiredString(record.started_at, `${fieldName}.started_at`),
    finishedAt: requiredString(record.finished_at, `${fieldName}.finished_at`),
  };
}

function normalizeLightProbeRecord(value: unknown, fieldName: string): LightProbeRecordView {
  const record = requiredRecord(value, fieldName);
  return {
    probeId: requiredString(record.probe_id, `${fieldName}.probe_id`),
    tenantId: requiredString(record.tenant_id, `${fieldName}.tenant_id`),
    envId: requiredString(record.env_id, `${fieldName}.env_id`),
    agentId: requiredString(record.agent_id, `${fieldName}.agent_id`),
    mode: requiredString(record.mode, `${fieldName}.mode`),
    targets: requiredArray(record.targets, `${fieldName}.targets`).map((target, index) =>
      normalizeLightProbeTarget(target, `${fieldName}.targets[${index}]`),
    ),
    status: requiredString(record.status, `${fieldName}.status`),
    createdAt: requiredString(record.created_at, `${fieldName}.created_at`),
    expiresAt: requiredString(record.expires_at, `${fieldName}.expires_at`),
    revokedAt:
      typeof record.revoked_at === "string" ? record.revoked_at : null,
    result:
      record.result === null || record.result === undefined
        ? null
        : normalizeLightProbeResult(record.result, `${fieldName}.result`),
  };
}

export function normalizeLightProbeRecords(payload: unknown): LightProbeRecordsView {
  const record = requiredRecord(payload, "lightProbeRecords");
  return {
    vantageId: requiredString(record.vantage_id, "lightProbeRecords.vantage_id"),
    vantageKind: typeof record.vantage_kind === "string" ? record.vantage_kind : "",
    records: requiredArray(record.records, "lightProbeRecords.records").map((item, index) =>
      normalizeLightProbeRecord(item, `lightProbeRecords.records[${index}]`),
    ),
  };
}

/** 办公灯塔最近探测记录（经网关管理面代理读；需要管理令牌）。 */
export async function fetchLightProbeRecords(
  limit = 50,
): Promise<LightProbeRecordsView> {
  const clamped = Math.min(Math.max(Math.trunc(limit), 1), 200);
  const payload = await requestJson<unknown>(
    `/api/v1/admin/light/probe-records?limit=${clamped}`,
  );
  return normalizeLightProbeRecords(payload);
}
