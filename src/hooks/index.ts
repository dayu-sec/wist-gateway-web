import { useEffect, useRef, useState } from "react";
import {
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ADMIN_AUTH_CHANGED_EVENT,
  ApiError,
  activateBaselinePackage,
  activateKnowledgePackage,
  advanceRolloutPlan,
  approveRolloutPlan,
  cancelRolloutPlan,
  retryRolloutPlan,
  classifyAgentPurpose,
  clearAgentDiscoverySnapshot,
  clearAgentMetricsLabels,
  clearDiscoverySnapshotGlobal,
  clearExposureSettings,
  createRolloutPlan,
  deleteAgent,
  deleteCustomLogSource,
  dispatchAgentRefresh,
  fetchAgentAdvertiseUrl,
  fetchAgentCollectionPreflight,
  fetchAgentCommandQueue,
  fetchAgentFactRefresh,
  fetchAgentHostMetrics,
  fetchAgentInstallCode,
  fetchAgentInstallPolicy,
  issueAgentBatchInstallCode,
  revokeAgentBatchInstallCode,
  setAgentInstallPolicy,
  type SetAgentInstallPolicyCommand,
  fetchAgentInstallPackage,
  fetchAgentInvestigationReport,
  fetchAgentInvestigations,
  fetchAgentMetricsLabels,
  fetchCustomLogSources,
  createCustomLogSource,
  putCustomLogSource,
  launchAgentInvestigation,
  resetAgentInvestigationGrant,
  setAgentInvestigationGrant,
  fetchAgentOverview,
  fetchAgentPurpose,

  fetchAgentRuntimeStatus,
  fetchAgentUplink,
  fetchAgentWork,
  fetchAllAgentsHostMetrics,
  fetchBackendVersion,
  fetchCollectionSettings,
  fetchExposureSettings,
  fetchLightSettings,
  fetchContentCatalog,
  fetchDataPlaneFile,
  fetchDataPlaneOutputTail,
  fetchDataPlaneOutputs,
  fetchDataPlaneTree,
  fetchDiscoverySnapshot,
  fetchInstallPackages,
  issueMaintenanceGrant,
  listMaintenanceGrants,
  revokeMaintenanceGrant,
  fetchKeyServices,
  type KeyServiceGrantCommand,
  putKeyServiceGrants,
  requestDatabaseCollection,

  fetchBaselinePackages,
  fetchBaselines,
  fetchBaselineStatuses,
  fetchBaselineTrustAnchor,
  fetchKnowledge,
  fetchLightProbeRecords,
  fetchKnowledgeLocks,
  fetchKnowledgePackages,
  reconcileKnowledgeLocks,
  type ReconcileKnowledgeLocksCommand,
  fetchPipelineTopology,
  fetchRegisteredAgents,
  fetchRolloutPlan,
  fetchRolloutPlans,
  hasAdminAuth,
  grantOneShotWork,
  grantStandingWork,
  grantStandingWorkAll,
  liftAgentRevocation,
  pauseWork,
  recordBaselinePackage,
  recordBaselineTrustAnchor,
  recordKnowledgePackage,
  requestAgentFactRefresh,
  runAgentCollectionPreflight,
  resolveCosPath,
  resolveGitHubRelease,
  resolveHubRelease,
  resumeWork,
  revokeAgent,
  revokeWork,
  setAgentAdvertiseUrl,
  setAgentDiscoverySnapshot,
  setAgentInstallPackage,
  setAgentMetricsLabels,
  setAgentUplink,
  updateCollectionSettings,
  updateExposureSettings,
  updateLightSettings,
  setDiscoverySnapshotGlobal,
  setGatewayLinkRequest,
  viewAgentLogs,
  viewGatewayLinkRequest,
  viewGatewayLinkdHistory,
  viewGatewayLinkdStatus,
  viewGatewaySelfState,
  viewGatewaySelfStateHistory,
  type ActivateBaselinePackageCommand,
  type RecordBaselinePackageCommand,
  type ActivateKnowledgePackageCommand,
  type AgentCommandQueueQuery,
  type AgentFactRefreshCommand,
  type AgentInvestigationsView,
  type LightProbeRecordsView,
  type AgentMetricsLabelsView,
  type ExposureNetworkLevel,
  type CollectionPreflightView,
  type ClassifyAgentPurposeCommand,
  type CreateRolloutPlanCommand,
  type GrantOneShotWorkCommand,
  fetchActionApproval,
  fetchActionApprovals,
  fetchActionResult,
  fetchActionResults,
  fetchApproverKeys,
  fetchApproverPackages,
  fetchPlanTarget,
  fetchResponseGrant,
  issueActionApproval,
  putResponseGrant,
  registerApproverKey,
  registerApproverPackage,
  removeApproverPackage,
  revokeApproverKey,
  revokeResponseGrant,
  voteActionApproval,
  type GrantStandingWorkCommand,
  type LaunchInvestigationInput,
  type MetricLabelKey,
  type RecordKnowledgePackageCommand,
  type RefreshSource,
  type SetAgentAdvertiseUrlCommand,
  type SetAgentInstallPackageCommand,
  type SetAgentUplinkCommand,
  type SetDiscoverySnapshotCommand,
  type SetGatewayLinkRequestCommand,
} from "../api";
import type { WorkReceipt } from "../types";
import type { CustomLogSourcePayload } from "../lib/customLogSources";
import {
  HUB_SESSION_CHANGED_EVENT,
  clearHubSessionConfig,
  getHubSessionConfig,
  setHubSessionConfig,
  type HubSessionConfig as HubSessionConfigValue,
} from "../lib/hubSession";
import { preflightRefetchInterval } from "../components/collectionPreflightState";
import {
  nextStickyQueryError,
  visibleQueryError,
  type QueryErrorSnapshot,
} from "../lib/queryError";

/** 管理令牌是否存在（随 `ADMIN_AUTH_CHANGED_EVENT` 实时更新）。 */
export function useAdminToken(): boolean {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  return hasAdminAuth();
}

/**
 * 保留轮询查询最近一次失败，直到下一次成功 —— 见 `lib/queryError.ts`。
 *
 * 页面用它替代只看 `isError`：轮询查询在“失败 → 下一次 5s 轮询”之间会把 error 清掉并回到
 * loading，只看 isError 会让错误横幅几乎看不到。
 */
export function useStickyQueryError(query: QueryErrorSnapshot): unknown | null {
  const [sticky, setSticky] = useState<unknown | null>(null);
  const { isError, isSuccess, error } = query;
  useEffect(() => {
    setSticky((previous: unknown | null) =>
      nextStickyQueryError(previous, { isError, isSuccess, error }),
    );
  }, [isError, isSuccess, error]);
  return visibleQueryError(sticky, { isError, isSuccess, error });
}

/**
 * 5 秒轮询的查询不需要 React Query 的内置重试：下一次轮询本身就是重试，
 * 而中心代理超时一次要等 30 秒，默认 3 次重试会把错误遮住约两分钟。
 */
const POLLING_QUERY_RETRY = false;

export function useAgentOverview() {
  // Re-render when the admin token changes so the query can transition from
  // disabled (no token) to enabled (token entered) and fetch immediately.
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  // Do not poll before a token is entered: every unauth'ed request would
  // otherwise hit the admin's per-IP rate limiter (5 failures -> 60s block).
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["agent-overview"],
    queryFn: fetchAgentOverview,
    enabled,
    retry: POLLING_QUERY_RETRY,
    refetchInterval: enabled ? 5_000 : false,
  });
}

export function useAgentHostMetrics(agentId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(agentId);
  return useQuery({
    queryKey: ["agent-host-metrics", agentId],
    queryFn: () => fetchAgentHostMetrics(agentId),
    enabled,
    retry: POLLING_QUERY_RETRY,
    refetchInterval: enabled ? 5_000 : false,
  });
}

export function useAllAgentsHostMetrics() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["all-agents-host-metrics"],
    queryFn: fetchAllAgentsHostMetrics,
    enabled,
    retry: POLLING_QUERY_RETRY,
    refetchInterval: enabled ? 5_000 : false,
  });
}

/**
 * **已注册**的 Agent 清单（注册表口径，不是“有指标的 Agent”）。
 *
 * 机队索引页（升级 / 采集工作）用它当机队：待命 / 新装的 Agent 不上送指标，用主机指标列
 * 会让它们从页面上消失（也就无法被升级 / 派活）。所以两个口径要分开用：
 * 看指标用 `useAllAgentsHostMetrics`，选目标用本 hook。
 */
export function useRegisteredAgents() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["registered-agents"],
    queryFn: () => fetchRegisteredAgents(),
    enabled,
    retry: POLLING_QUERY_RETRY,
    refetchInterval: enabled ? 5_000 : false,
  });
}

/**
 * 删除一台**离线** Agent（不可恢复）。成功后刷新机队列表 —— 删掉的那台要立刻消失。
 *
 * 同时失效 `registered-agents` 与 `agent-overview`（总览与主机列表都缓存了机队派生量）。
 */
export function useDeleteAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => deleteAgent(agentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["registered-agents"] });
      void queryClient.invalidateQueries({ queryKey: ["agent-overview"] });
    },
  });
}

/**
 * 网关**已录入**的安装包历史。升级页从这里选包（而不是手输地址 + 摘要）；
 * 包只在「安装包」页录入时变化，所以不轮询。
 */
export function useInstallPackages() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["install-packages"],
    queryFn: fetchInstallPackages,
    enabled,
    // 兼容清单在网关录入包时就已落库，这里只是一次历史查询（不再逐包读归档）。
    // 它在页面之间是共享的（升级页 / 安装包页用同一个 key）：一分钟内来回切不复查。
    staleTime: 60_000,
    // 401（token 无效）是确定性的，重试只是白撞同一个错误，直接让页面提示重新填 token。
    retry: (failureCount, error) => {
      if (error instanceof ApiError && error.status === 401) return false;
      return failureCount < 3;
    },
  });
}

/** 维护授权码：客户签发给中心，作为临时 gateway-api 凭据。 */
export function useMaintenanceGrants() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["maintenance-grants"],
    queryFn: listMaintenanceGrants,
    enabled,
    refetchInterval: enabled ? 15_000 : false,
  });
}

export function useIssueMaintenanceGrant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: { ttlSeconds: number; subject?: string }) =>
      issueMaintenanceGrant(command),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["maintenance-grants"] });
    },
  });
}

export function useRevokeMaintenanceGrant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (grantId: string) => revokeMaintenanceGrant(grantId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["maintenance-grants"] });
    },
  });
}

export function useAgentInstallCode(enabled = true) {
  return useQuery({
    queryKey: ["agent-install-code"],
    queryFn: fetchAgentInstallCode,
    // 批量安装模式**不自动签发**：一次性码有几分钟，而批量码只活 5 分钟，
    // 页面一打开就铸一张只会让它白等（真正的签发由「生成」按钮触发）。
    enabled,
  });
}

/** 签发批量安装码（短时、窗口内可多机）。由页面上的「生成」按钮触发。 */
export function useIssueAgentBatchInstallCode() {
  return useMutation({
    mutationFn: () => issueAgentBatchInstallCode(),
  });
}

/** 作废当前批量码（泄露时立即切断；「重新生成」也会在服务端隐式作废旧码）。 */
export function useRevokeAgentBatchInstallCode() {
  return useMutation({
    mutationFn: () => revokeAgentBatchInstallCode(),
  });
}

/**
 * 批量安装码策略（生效值 + 允许上限 + 来源）。
 *
 * 不轮询：只在管理面变更时变，保存成功后由 `useSetAgentInstallPolicy` 失效重取。
 */
export function useAgentInstallPolicy() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["agent-install-policy"],
    queryFn: fetchAgentInstallPolicy,
    enabled,
  });
}

/** 保存批量安装码策略；成功后刷新生效值。只影响之后签发的批量码。 */
export function useSetAgentInstallPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: SetAgentInstallPolicyCommand) =>
      setAgentInstallPolicy(command),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-install-policy"],
      });
    },
  });
}

/**
 * 网关（后端）与部署栈的版本（`GET /api/v1/version`）。
 *
 * 与别的查询不同，这条**不**等 admin token：端点是公开的，未登录时也要显示后端版本。
 * 版本只在网关重启后才会变，`staleTime: Infinity` 让一次会话只取一次（切窗口不重拉）。
 * 失败不刷新成示例值：拿不到就是未知，由版本块显示成 `—`。
 */
export function useBackendVersion() {
  return useQuery({
    queryKey: ["backend-version"],
    queryFn: fetchBackendVersion,
    staleTime: Infinity,
  });
}

/**
 * 数据采集吞吐。轮询 30s —— 数据面写入 VM 的粒度实测是 60 秒，
 * 刷得比它更快只会重复读到同一个值。
 */
export function usePipelineTopology(windowSeconds = 1800, active = true) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && active;
  return useQuery({
    queryKey: ["pipeline-topology", windowSeconds],
    queryFn: () => fetchPipelineTopology(windowSeconds),
    enabled,
    refetchInterval: enabled ? 30_000 : false,
  });
}

/**
 * 数据面配置与规则的白名单目录树。
 *
 * 不轮询：这些文件只在发布 / 手动改配置时变，页面提供「刷新」。
 */
export function useDataPlaneTree() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["data-plane-tree"],
    queryFn: fetchDataPlaneTree,
    enabled,
    staleTime: 10_000,
  });
}

/* ------------------------------------------------------------------ *
 * 数据面输出文件（「日志观测」页）：文件列表 + `tail -f`
 * ------------------------------------------------------------------ */

/** 输出文件列表。文件在增长、新文件会出现，所以跟着页面轮询（10s 足够）。 */
export function useDataPlaneOutputs() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["data-plane-outputs"],
    queryFn: fetchDataPlaneOutputs,
    enabled,
    refetchInterval: enabled ? 10_000 : false,
    staleTime: 5_000,
  });
}

/** 单次 tail 的窗口：256 KiB 够放几百到几千行。 */
const TAIL_MAX_BYTES = 256 * 1024;
/** 轮询间隔：接近 `tail -f`，又不是每 100ms 打一次管理面。 */
const TAIL_POLL_MS = 1_000;
/** 页面里最多保留多少字符，防止一个不停增长的文件把浏览器内存吃满。 */
const TAIL_MAX_CHARS = 512 * 1024;

export interface DataPlaneOutputTailState {
  /** 已累积的正文（超出上限时从头部裁掉整行）。 */
  text: string;
  /** 最近一次分片在文件里的起始偏移。 */
  offset: number;
  /** 下一次请求要带的偏移。 */
  nextOffset: number;
  /** 文件当前大小。 */
  size: number;
  modified: string | null;
  /** 首次加载时跳过的字节数：>0 说明更早的内容没有加载。 */
  skippedBefore: number;
  /** 文件被轮转/截断后从头重读的次数。 */
  resetCount: number;
  isLoading: boolean;
  error: unknown;
}

const EMPTY_TAIL: DataPlaneOutputTailState = {
  text: "",
  offset: 0,
  nextOffset: 0,
  size: 0,
  modified: null,
  skippedBefore: 0,
  resetCount: 0,
  isLoading: false,
  error: null,
};

/** 当前标签页是否可见：隐藏时停掉 tail 轮询，切回来立刻补一次。 */
function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() =>
    typeof document === "undefined" ? true : !document.hidden,
  );
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onChange = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

/** 从头部裁到整行，别让保留窗口从半行开始。 */
function capTailText(text: string): string {
  if (text.length <= TAIL_MAX_CHARS) return text;
  let start = text.length - TAIL_MAX_CHARS;
  // 不要把代理对（emoji 等）切成两半。
  const code = text.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  const slice = text.slice(start);
  const newline = slice.indexOf("\n");
  return newline >= 0 ? slice.slice(newline + 1) : slice;
}

/**
 * 跟随一个输出文件（`tail -f`）。
 *
 * - `path` 变化 / Admin Token 变化时**重置**：偏移从「文件尾部窗口」重新开始；
 * - `follow = false` 时不再轮询，但改变 `refreshKey` 会立刻取一次（页面「刷新」用）；
 * - 文件被轮转（大小小于已读偏移）时服务端回 `reset`，这里清空已显示内容重新跟随。
 */
export function useDataPlaneOutputTail(
  path: string | null,
  follow: boolean,
  refreshKey = 0,
  clearKey = 0,
) {
  const [authVersion, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const visible = useDocumentVisible();
  const enabled = hasAdminAuth() && Boolean(path) && visible;
  const [tail, setTail] = useState<DataPlaneOutputTailState>(EMPTY_TAIL);
  const offsetRef = useRef<number | null>(null);

  // 换文件 / 换凭据：偏移与已显示内容都必须归零，否则新文件会从旧偏移接着读。
  useEffect(() => {
    offsetRef.current = null;
    setTail(EMPTY_TAIL);
  }, [path, authVersion]);

  // 「清空」只清屏：偏移不动，下一次轮询接着读新内容（不会把历史重新拉回来）。
  useEffect(() => {
    setTail((previous) => ({ ...previous, text: "" }));
  }, [clearKey]);

  useEffect(() => {
    if (!enabled || !path) return;
    const target = path;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (cancelled) return;
      try {
        const chunk = await fetchDataPlaneOutputTail(
          target,
          offsetRef.current ?? undefined,
          TAIL_MAX_BYTES,
        );
        if (cancelled) return;
        const first = offsetRef.current === null;
        offsetRef.current = chunk.nextOffset;
        setTail((previous) => ({
          text: capTailText(
            chunk.reset ? chunk.content : previous.text + chunk.content,
          ),
          offset: chunk.offset,
          nextOffset: chunk.nextOffset,
          size: chunk.size,
          modified: chunk.modified,
          skippedBefore:
            first || chunk.reset ? chunk.offset : previous.skippedBefore,
          resetCount: previous.resetCount + (chunk.reset ? 1 : 0),
          isLoading: false,
          error: null,
        }));
      } catch (error) {
        if (!cancelled) {
          setTail((previous) => ({ ...previous, isLoading: false, error }));
        }
      } finally {
        if (!cancelled && follow) timer = setTimeout(tick, TAIL_POLL_MS);
      }
    };

    setTail((previous) => ({ ...previous, isLoading: true }));
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, path, follow, refreshKey, authVersion]);

  return tail;
}

/** 单个配置 / 规则文件（`path` 为空时不请求）。 */
export function useDataPlaneFile(path: string | null) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(path);
  return useQuery({
    queryKey: ["data-plane-file", path],
    queryFn: () => fetchDataPlaneFile(path as string),
    enabled,
    staleTime: 10_000,
  });
}

/**
 * 当前生效的 Agent 安装包地址。设置项不轮询：值只在管理面变更时变化，
 * 保存成功后由 useSetAgentInstallPackage 失效重取。
 */
export function useAgentInstallPackage() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["agent-install-package"],
    queryFn: fetchAgentInstallPackage,
    enabled,
  });
}

/** 保存 Agent 安装包地址；成功后刷新当前生效值。 */
export function useSetAgentInstallPackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: SetAgentInstallPackageCommand) =>
      setAgentInstallPackage(command),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-install-package"],
      });
    },
  });
}

/** 解析 GitHub Release 页面地址（安装包页「一键填充」用）。不回落示例：失败要冒出来。 */
export function useResolveGitHubRelease() {
  return useMutation({
    mutationFn: (releaseUrl: string) => resolveGitHubRelease(releaseUrl),
  });
}

/**
 * 解析腾讯 COS 路径（安装包页「一键填充」用，与 GitHub 解析同形）。
 *
 * 同一个入口也覆盖「带 region 的 COS 下载地址」写法；region 解析由网关做（见网关 `infra::cos`）。
 */
export function useResolveCosPath() {
  return useMutation({
    mutationFn: (cosPath: string) => resolveCosPath(cosPath),
  });
}

/**
 * wist-hub 连接配置（登录会话级）：地址 + 访问令牌，四个录入页共用。
 *
 * 存 `sessionStorage`（关闭标签页 / 退出登录失效），不写入网关配置与数据库。
 */
export function useHubSession() {
  const [config, setConfig] = useState<HubSessionConfigValue>(() =>
    getHubSessionConfig(),
  );
  useEffect(() => {
    const sync = () => setConfig(getHubSessionConfig());
    window.addEventListener(HUB_SESSION_CHANGED_EVENT, sync);
    return () => window.removeEventListener(HUB_SESSION_CHANGED_EVENT, sync);
  }, []);
  return {
    config,
    configured: config.token.trim().length > 0,
    save: (next: HubSessionConfigValue) => setHubSessionConfig(next),
    clear: () => clearHubSessionConfig(),
  };
}

/** 解析 wist-hub 组件/版本（安装包录入页一键填充用，与 GitHub / COS 解析同形）。 */
export function useResolveHubRelease() {
  return useMutation({
    mutationFn: (input: {
      component: string;
      version?: string;
      target?: string;
      token?: string;
      baseUrl?: string;
    }) =>
      resolveHubRelease(
        input.component,
        input.version,
        input.target,
        input.token,
        input.baseUrl,
      ),
  });
}

/**
 * 当前生效的数据面上送目标（管理面设置值，没设过则是部署配置派生的值）。
 * 同样不轮询：值只在管理面变更时变化，保存成功后由 useSetAgentUplink 失效重取。
 */
export function useAgentUplink() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["agent-uplink"],
    queryFn: fetchAgentUplink,
    enabled,
  });
}

/**
 * 保存数据面上送目标与开关（覆盖派生值）；成功后刷新当前生效值。
 *
 * **失败也要刷新**：失败不等于没生效 —— 服务端可能已经写了、只是响应没回来，
 * 或者响应不合当前契约而解析报错。不刷的话，页面上方那张只读卡会一直显示旧值
 * （且“已保存”的提示与它并排），人就会以为没改成 —— 而开关是个影响全队的动作，
 * 它的真实值必须以服务端为准。
 */
export function useSetAgentUplink() {
  const queryClient = useQueryClient();
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ["agent-uplink"] });
  return useMutation({
    mutationFn: (command: SetAgentUplinkCommand) => setAgentUplink(command),
    onSuccess: refresh,
    onError: refresh,
  });
}

/**
 * 原文快照上送（DSNAP）的整页视图：全局设置 + 每台机器的覆盖与实际生效值。
 *
 * **要轮询**（与其他管理面设置不同）：`applied` 是 Agent 在 poll 时搭车上报的，
 * 改完设置后它要等下一个轮询（≤30s）才变 —— 不轮询的话「实际生效」会永远停在旧值，
 * 而这一屏的核心恰恰是「配置与生效是否一致」。
 */
export function useDiscoverySnapshot() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["discovery-snapshot"],
    queryFn: fetchDiscoverySnapshot,
    enabled,
    refetchInterval: enabled ? 30_000 : false,
  });
}

function invalidateDiscoverySnapshot(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["discovery-snapshot"] });
}

/**
 * 保存全局设置。**失败也刷新**：理由同 `useSetAgentUplink` —— 服务端可能已经写了、
 * 只是响应不合契约，页面必须以服务端为准，不能把「写失败」误当成「没写」。
 */
export function useSetDiscoverySnapshotGlobal() {
  const queryClient = useQueryClient();
  const refresh = () => invalidateDiscoverySnapshot(queryClient);
  return useMutation({
    mutationFn: (command: SetDiscoverySnapshotCommand) =>
      setDiscoverySnapshotGlobal(command),
    onSuccess: refresh,
    onError: refresh,
  });
}

/** 清除全局设置（之后所有机器回落到各自本机配置）。 */
export function useClearDiscoverySnapshotGlobal() {
  const queryClient = useQueryClient();
  const refresh = () => invalidateDiscoverySnapshot(queryClient);
  return useMutation({
    mutationFn: () => clearDiscoverySnapshotGlobal(),
    onSuccess: refresh,
    onError: refresh,
  });
}

/** 保存单台 Agent 的覆盖值（优先于全局）。 */
export function useSetAgentDiscoverySnapshot() {
  const queryClient = useQueryClient();
  const refresh = () => invalidateDiscoverySnapshot(queryClient);
  return useMutation({
    mutationFn: (variables: {
      agentId: string;
      command: SetDiscoverySnapshotCommand;
    }) => setAgentDiscoverySnapshot(variables.agentId, variables.command),
    onSuccess: refresh,
    onError: refresh,
  });
}

/** 清除单机覆盖（回落到全局；没有全局则回落本机配置）。 */
export function useClearAgentDiscoverySnapshot() {
  const queryClient = useQueryClient();
  const refresh = () => invalidateDiscoverySnapshot(queryClient);
  return useMutation({
    mutationFn: (agentId: string) => clearAgentDiscoverySnapshot(agentId),
    onSuccess: refresh,
    onError: refresh,
  });
}

/**
 * 当前生效的网关对外地址（管理面设置值 + 未设置时的配置文件回落值）。
 * 同样不轮询：值只在管理面变更时变化，保存成功后由 useSetAgentAdvertiseUrl 失效重取。
 */
export function useAgentAdvertiseUrl() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["agent-advertise-url"],
    queryFn: fetchAgentAdvertiseUrl,
    enabled,
  });
}

/** 保存网关对外地址；成功后刷新当前生效值。 */
export function useSetAgentAdvertiseUrl() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: SetAgentAdvertiseUrlCommand) =>
      setAgentAdvertiseUrl(command),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-advertise-url"] });
    },
  });
}

/**
 * 某台 Agent 的用途（事实 / 推断 / 判定三分并列）。
 *
 * 不轮询：事实摘要由 agentd 按周期上报（`duplicate` 时只刷留痕，内容与幂等键不动），
 * 建议只在内容或规则册变化时重算 —— 刷得比上报更快只会重复读到同一个值。
 * 需要重取时用右上角的「刷新」。
 */
export function useAgentPurpose(agentId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(agentId);
  return useQuery({
    queryKey: ["agent-purpose", agentId],
    queryFn: () => fetchAgentPurpose(agentId),
    enabled,
    // 401（token 无效）与 404（未知 Agent）是确定性的，重试只是白撞同一个错误，
    // 直接让页面渲染「未知 Agent / 请重新填 token」。
    // 其它错误（500、网络抖动）沿用仓库默认的重试策略（3 次 + 指数退避），
    // 不要把瞬时故障也变成立刻报错、必须手点刷新。
    retry: (failureCount, error) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 404)
      ) {
        return false;
      }
      return failureCount < 3;
    },
  });
}

/** 提交「接入请求」到本机网关（页面发起接入）。 */
export function useSetGatewayLinkRequest() {
  const queryClient = useQueryClient();
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ["gateway-link-request"] });
  return useMutation({
    mutationFn: (command: SetGatewayLinkRequestCommand) =>
      setGatewayLinkRequest(command),
    onSuccess: refresh,
    onError: refresh,
  });
}

/** 轮询接入请求状态（页面显示进度；仅在有管理凭证时）。 */
export function useGatewayLinkRequest() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["gateway-link-request"],
    queryFn: viewGatewayLinkRequest,
    enabled,
    // 非终态才轮询；Connected / Failed 后停（避免白跑）。
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "Connected" || status === "Failed") return false;
      return enabled ? 5000 : false;
    },
  });
}

/** 轮询 gwlinkd 状态（宿主侧常驻是否在跑；**持续观测**，永远轮询）。 */
export function useGatewayLinkdStatus() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["gateway-linkd-status"],
    queryFn: viewGatewayLinkdStatus,
    enabled,
    refetchInterval: enabled ? 5000 : false,
  });
}

/**
 * 轮询 gwlinkd **心跳轨迹**（最近 1 小时）。
 *
 * 变化很慢（30s 一拍、窗口 1h），不必跟状态卡同频：`1 分钟一取`就够，
 * 免得一小时里反复拉一份几乎不动的数组。
 */
export function useGatewayLinkdHistory(windowSeconds = 3600) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["gateway-linkd-history", windowSeconds],
    queryFn: () => viewGatewayLinkdHistory(windowSeconds),
    enabled,
    refetchInterval: enabled ? 60_000 : false,
  });
}

/**
 * 轮询网关（容器）**自述状态轨迹**（最近 1 小时；网关自己周期自采）。
 *
 * 与 gwlinkd 轨迹同频取数（1 分钟一取）：采样本身30s 一拍，再密也只会读到同一批点。
 */
export function useGatewaySelfStateHistory(windowSeconds = 3600) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["gateway-self-state-history", windowSeconds],
    queryFn: () => viewGatewaySelfStateHistory(windowSeconds),
    enabled,
    refetchInterval: enabled ? 60_000 : false,
  });
}

/** 轮询网关**自身**状态（自述面；**持续观测**）—— 与 gwlinkd 状态并列展示「网关（容器）」。 */
export function useGatewaySelfState() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["gateway-self-state"],
    queryFn: viewGatewaySelfState,
    enabled,
    refetchInterval: enabled ? 5000 : false,
  });
}

/**
 * 某台 Agent 手上的工作（生效中的常驻工作 + 未了结的一次性工作 + 历史留痕）。
 *
 * 不轮询：工作由管理面**人工**授权/暂停/撤回，值只在这些操作时变化；
 * 但 Agent 的确认（ack）随后才到（它按 30s 的节拍拉快照），所以每个操作成功后
 * 都失效这份查询 —— 让「派下去的活到了没有」在页面上可见。
 */
export function useAgentWork(agentId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(agentId);
  return useQuery({
    queryKey: ["agent-work", agentId],
    queryFn: () => fetchAgentWork(agentId),
    enabled,
    retry: (failureCount, error) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 404)
      ) {
        return false;
      }
      return failureCount < 3;
    },
  });
}

/**
 * 批量读取一组 Agent 的用途（机队页「按采集面授权」用）。
 *
 * 与 `useAgentPurpose` 同一个 queryKey：单台页已经取过的结果直接命中缓存。
 * **只对调用方传入的 agentId 发请求** —— 页面在选中采集面时检查当前筛选的前 N 台
 * （搜索后可「重新检查」），不做「一进页面就替整支机队扇出」。
 */
export function useAgentPurposes(agentIds: readonly string[]) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQueries({
    queries: agentIds.map((agentId) => ({
      queryKey: ["agent-purpose", agentId],
      queryFn: () => fetchAgentPurpose(agentId),
      enabled: enabled && Boolean(agentId),
      retry: (failureCount: number, error: unknown) => {
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 404)
        ) {
          return false;
        }
        return failureCount < 3;
      },
    })),
  });
}

/** 批量读取一组 Agent 的当前工作（与 `useAgentWork` 共用缓存键）。 */
export function useAgentWorks(agentIds: readonly string[]) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQueries({
    queries: agentIds.map((agentId) => ({
      queryKey: ["agent-work", agentId],
      queryFn: () => fetchAgentWork(agentId),
      enabled: enabled && Boolean(agentId),
      retry: (failureCount: number, error: unknown) => {
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 404)
        ) {
          return false;
        }
        return failureCount < 3;
      },
    })),
  });
}

/** 批量授权结果：每台一条，不让整批因为一台冲突而全部报成一个错。 */
export interface BatchGrantOutcome {
  agentId: string;
  ok: boolean;
  receipt?: WorkReceipt;
  error?: unknown;
}

/**
 * 与 `Promise.allSettled` 同形，但限制同时进行的请求数。
 *
 * 批量授权的选择可能有几十台；一次性全打给网关既没有必要，也会让本地限流/日志更难读。
 * 4 个并发足够快，也把峰值压住；每台的成败仍然独立收集。
 */
async function settleWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(items.length);
  if (items.length === 0) return results;
  let cursor = 0;
  const workers = Math.max(1, Math.min(limit, items.length));
  async function run(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = {
          status: "fulfilled",
          value: await worker(items[index]),
        };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, () => run()));
  return results;
}

/**
 * 一次给多台主机授权**同一个采集面**（每台一份常驻工作）。
 *
 * 逐台收口（最多 4 个并发）：网关对单台可能回 409（已授权/模板不含此面），
 * 一台失败不能把其它成功的主机说成失败。成功后按 agent 失效工作查询，
 * 页面上「已授权」标签会自己转过来（Agent 的确认随后才到）。
 */
export function useGrantStandingWorkBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      agentIds,
      family,
    }: {
      agentIds: readonly string[];
      family: string;
    }): Promise<BatchGrantOutcome[]> => {
      const settled = await settleWithConcurrency(agentIds, 4, (agentId) =>
        grantStandingWork(agentId, { family }),
      );
      return agentIds.map((agentId, index) => {
        const result = settled[index];
        return result.status === "fulfilled"
          ? { agentId, ok: true, receipt: result.value }
          : { agentId, ok: false, error: result.reason };
      });
    },
    onSettled: (_outcomes, _error, variables) => {
      for (const agentId of variables.agentIds) {
        void queryClient.invalidateQueries({
          queryKey: ["agent-work", agentId],
        });
      }
    },
  });
}

/**
 * 「重采事实」命令的轮询：认领靠 agent 的状态上报（3s 级），3s 一次足够。
 *
 * 三个停轮询的条件（都不影响页面继续展示已有状态）：
 *   ① `outcome` 非 null —— 终态；
 *   ② 已认领且超过 `FACT_REFRESH_ACK_TIMEOUT_MS` —— 全量重采通常秒级，
 *      再久就不是"快好了"而是结果不会再来了；
 *   ③ 一直没被认领且超过 `FACT_REFRESH_PENDING_TIMEOUT_MS` —— 网关侧要 1 小时
 *      才判 `expired`，页面不能陪一台离线机器每 3s 打一小时。超时后运维可再发起
 *      （新命令会取代旧的），轮询会随新的 `requested_at` 重新开始。
 */
const FACT_REFRESH_POLL_MS = 3_000;
const FACT_REFRESH_ACK_TIMEOUT_MS = 60_000;
const FACT_REFRESH_PENDING_TIMEOUT_MS = 5 * 60_000;

function factRefreshRefetchInterval(
  command: AgentFactRefreshCommand | undefined,
): number | false {
  if (!command || command.commandId === null) return false;
  if (command.outcome !== null) return false;
  const now = Date.now();
  if (command.acknowledgedAt !== null) {
    const acknowledgedAt = Date.parse(command.acknowledgedAt);
    if (
      Number.isFinite(acknowledgedAt) &&
      now - acknowledgedAt >= FACT_REFRESH_ACK_TIMEOUT_MS
    ) {
      return false;
    }
  } else if (command.requestedAt !== null) {
    const requestedAt = Date.parse(command.requestedAt);
    if (
      Number.isFinite(requestedAt) &&
      now - requestedAt >= FACT_REFRESH_PENDING_TIMEOUT_MS
    ) {
      return false;
    }
  }
  return FACT_REFRESH_POLL_MS;
}

/** 401（token 无效）/ 404（未知 Agent）是确定性错误，重试只是白撞同一个错误。 */
function factRefreshRetry(failureCount: number, error: Error): boolean {
  if (
    error instanceof ApiError &&
    (error.status === 401 || error.status === 404)
  ) {
    return false;
  }
  return failureCount < 3;
}

/**
 * 管理 token 变化时重渲染，并把「有没有 token」交给 query 的 `enabled`。
 * 新加的几个事实重采钩子共用（老的钩子保留各自的写法，不做无谓重构）。
 */
function useAdminQueryEnabled(): boolean {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  return hasAdminAuth();
}

/**
 * 某台 Agent 最近一条「重采事实」命令。
 *
 * `enabled` 由调用方控制（只对正在跟踪的主机开）；轮询到终态 / 超时即停，
 * 停条件见 `factRefreshRefetchInterval`。
 */
export function useAgentFactRefresh(agentId: string, enabled = false) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["agent-fact-refresh", agentId],
    queryFn: () => fetchAgentFactRefresh(agentId),
    enabled: authenticated && enabled && Boolean(agentId),
    refetchInterval: (query) => factRefreshRefetchInterval(query.state.data),
    retry: factRefreshRetry,
  });
}

/**
 * 批量版 `useAgentFactRefresh`（同一套 queryKey 与轮询策略）。
 *
 * 页面跟踪的是「一次发起的一批主机」，逐个在渲染里调 hook 会破坏 hooks 规则；
 * 与 `useAgentPurposes` / `useAgentWorks` 同一写法。
 */
export function useAgentFactRefreshes(agentIds: readonly string[]) {
  const authenticated = useAdminQueryEnabled();
  return useQueries({
    queries: agentIds.map((agentId) => ({
      queryKey: ["agent-fact-refresh", agentId],
      queryFn: () => fetchAgentFactRefresh(agentId),
      enabled: authenticated && Boolean(agentId),
      refetchInterval: (query: { state: { data?: AgentFactRefreshCommand } }) =>
        factRefreshRefetchInterval(query.state.data),
      retry: factRefreshRetry,
    })),
  });
}

/** 批量重采结果：每台一条，单台失败不影响其它台。 */
export interface BatchFactRefreshOutcome {
  agentId: string;
  ok: boolean;
  command?: AgentFactRefreshCommand;
  error?: unknown;
}

/**
 * 发起一批「重采事实」（最多 4 个并发，逐台收口）。
 *
 * POST 的返回值直接种进对应 query 缓存：页面不必等第一次 GET 才知道「已经发起」。
 * 之后仍要失效一次 —— 让已经在轮询的主机立刻拉一条最新状态。
 */
export function useRequestAgentFactRefresh() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      agentIds: readonly string[],
    ): Promise<BatchFactRefreshOutcome[]> => {
      const settled = await settleWithConcurrency(agentIds, 4, (agentId) =>
        requestAgentFactRefresh(agentId),
      );
      return agentIds.map((agentId, index) => {
        const result = settled[index];
        if (result.status === "fulfilled") {
          queryClient.setQueryData(
            ["agent-fact-refresh", agentId],
            result.value,
          );
          return { agentId, ok: true, command: result.value };
        }
        return { agentId, ok: false, error: result.reason };
      });
    },
    onSettled: (_outcomes, _error, variables) => {
      for (const agentId of variables) {
        void queryClient.invalidateQueries({
          queryKey: ["agent-fact-refresh", agentId],
        });
      }
    },
  });
}

/**
 * 某台 Agent 的采集预检结论。
 *
 * `enabled` 由调用方控制（只对正在跟踪的主机开）；`probe.pending` 为真时轮询，
 * 停条件见 `collectionPreflightState.ts::preflightRefetchInterval`。
 */
export function useAgentCollectionPreflight(agentId: string, enabled = false) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["agent-collection-preflight", agentId],
    queryFn: () => fetchAgentCollectionPreflight(agentId),
    enabled: authenticated && enabled && Boolean(agentId),
    refetchInterval: (query) =>
      preflightRefetchInterval(
        query.state.data as CollectionPreflightView | undefined,
      ),
    retry: factRefreshRetry,
  });
}

/**
 * 批量版 `useAgentCollectionPreflight`（同一套 queryKey 与轮询策略）。
 *
 * 页面跟踪的是「一次发起的一批主机」，逐个在渲染里调 hook 会破坏 hooks 规则；
 * 与 `useAgentFactRefreshes` 同一写法。
 */
export function useAgentCollectionPreflights(agentIds: readonly string[]) {
  const authenticated = useAdminQueryEnabled();
  return useQueries({
    queries: agentIds.map((agentId) => ({
      queryKey: ["agent-collection-preflight", agentId],
      queryFn: () => fetchAgentCollectionPreflight(agentId),
      enabled: authenticated && Boolean(agentId),
      refetchInterval: (query: { state: { data?: CollectionPreflightView } }) =>
        preflightRefetchInterval(query.state.data),
      retry: factRefreshRetry,
    })),
  });
}

/** 批量预检结果：每台一条，单台失败不影响其它台。 */
export interface BatchPreflightOutcome {
  agentId: string;
  ok: boolean;
  view?: CollectionPreflightView;
  error?: unknown;
}

/**
 * 让一批主机**自己**再探一次（最多 4 个并发）。
 *
 * POST 的返回值直接种进对应 query 缓存：页面不必等第一次 GET 才知道「已经发起」。
 * 之后仍要失效一次 —— 让已经在轮询的主机立即拉一条最新状态。
 *
 * 全程不需要任何人登录客户机：命令走 agentd 的状态上报回执，探完由 agentd 回传。
 */
export function useRunAgentCollectionPreflights() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      agentIds: readonly string[],
    ): Promise<BatchPreflightOutcome[]> => {
      const settled = await settleWithConcurrency(agentIds, 4, (agentId) =>
        runAgentCollectionPreflight(agentId),
      );
      return agentIds.map((agentId, index) => {
        const result = settled[index];
        if (result.status === "fulfilled") {
          queryClient.setQueryData(
            ["agent-collection-preflight", agentId],
            result.value,
          );
          return { agentId, ok: true, view: result.value };
        }
        return { agentId, ok: false, error: result.reason };
      });
    },
    onSettled: (_outcomes, _error, variables) => {
      for (const agentId of variables) {
        void queryClient.invalidateQueries({
          queryKey: ["agent-collection-preflight", agentId],
        });
      }
    },
  });
}

/**
 * 单台 Agent 的运行态（含**实际生效**的数据面上送状态）。
 *
 * 与工作页其它查询同一口径：401（token 无效）与 404（未知 Agent）是确定性的，不重试。
 * 数据是 agent 按节拍上报后落库的（网关现算不了），所以只读一次、靠右上角「刷新」重取。
 */
export function useAgentRuntimeStatus(agentId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(agentId);
  return useQuery({
    queryKey: ["agent-runtime-status", agentId],
    queryFn: () => fetchAgentRuntimeStatus(agentId),
    enabled,
    retry: (failureCount, error) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 404)
      ) {
        return false;
      }
      return failureCount < 3;
    },
  });
}


/** 把一台 Agent 加入拒绝名单（吊销）。
 *
 * 以 `{ agentId, reasonCode }` 为变量（而不是在 hook 上绑定 agentId）：由单台 Agent 面板等
 * 吊销入口共用。
 */
export function useRevokeAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: { agentId: string; reasonCode: string }) =>
      revokeAgent(command.agentId, command.reasonCode),
    onSuccess: (_created, command) => {
      invalidateRevocationState(queryClient, command.agentId);
    },
  });
}

/** 从拒绝名单移除（解除吊销）。变量是 `agentId`。 */
export function useLiftAgentRevocation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => liftAgentRevocation(agentId),
    onSuccess: (_lifted, agentId) => {
      invalidateRevocationState(queryClient, agentId);
    },
  });
}

/** 吊销状态一变，这三份查询都要重取：名单、该台的运行态（`revoked` 布尔）、机队列表。 */
function invalidateRevocationState(queryClient: QueryClient, agentId: string) {
  void queryClient.invalidateQueries({ queryKey: ["agent-revocations"] });
  void queryClient.invalidateQueries({
    queryKey: ["agent-runtime-status", agentId],
  });
  void queryClient.invalidateQueries({ queryKey: ["registered-agents"] });
}

/** 采集运行时设置（D6）：`auto_baseline_enabled` 的当前生效值与来源。 */
export function useCollectionSettings() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["collection-settings"],
    queryFn: fetchCollectionSettings,
    enabled,
    retry: false,
  });
}

/** 切换 `auto_baseline_enabled`（管理面覆盖，不重启网关）。 */
export function useUpdateCollectionSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (autoBaselineEnabled: boolean) =>
      updateCollectionSettings({ autoBaselineEnabled }),
    onSuccess: (view) => {
      queryClient.setQueryData(["collection-settings"], view);
    },
  });
}

/** 暴露面网络暴露等级（管理面单例设置；未设置 → 报告 `threat_level = unknown`）。 */
export function useExposureSettings() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["exposure-settings"],
    queryFn: fetchExposureSettings,
    enabled,
    retry: false,
  });
}

/** 保存网络暴露等级（立即生效，不重启网关）。 */
export function useUpdateExposureSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (networkLevel: ExposureNetworkLevel) =>
      updateExposureSettings({ networkLevel }),
    onSuccess: (view) => {
      queryClient.setQueryData(["exposure-settings"], view);
    },
  });
}

/** 清除设置：回到未设置（报告 `threat_level = unknown`）。 */
export function useClearExposureSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => clearExposureSettings(),
    onSuccess: (view) => {
      queryClient.setQueryData(["exposure-settings"], view);
    },
  });
}

/** 办公灯塔运行态开关（管理面单例设置；未设置时默认开启）。 */
export function useLightSettings() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["light-settings"],
    queryFn: fetchLightSettings,
    enabled,
    retry: false,
  });
}

/** 切换办公灯塔开关（立即生效，不重启网关）。 */
export function useUpdateLightSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => updateLightSettings({ enabled }),
    onSuccess: (view) => {
      queryClient.setQueryData(["light-settings"], view);
    },
  });
}

/** 采集内容目录（模板 + 各平台各面的就绪度）：派活表单的取值空间来自它。 */
export function useContentCatalog() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["content-catalog"],
    queryFn: fetchContentCatalog,
    enabled,
    // 内容目录是启动时装载的策展数据（改内容要重启网关），没必要轮询。
    retry: (failureCount, error) => {
      // 503 = 未配 `[content]`：这是「未装载」而不是故障，别重试。
      if (error instanceof ApiError && error.status === 503) return false;
      return failureCount < 3;
    },
  });
}

/**
 * 网关主机上的采集日志（文件尾部窗口，最新 N 条）。
 *
 * 不轮询：日志由数据面写入 NDJSON 文件后由网关读出来，刷新频率跟着采集走，
 * 而 `refetchInterval` 只会重复读到同一窗内容。需要重取时用右上角「刷新」
 * （它会失效所有查询）。
 *
 * `family`（采集面）与 `agentId` 一样进 queryKey：换面就是换一份数据，不能拿上一个面的
 * 缓存顶替。两者都参与缓存键，任一变化都要重新读文件尾窗。
 */
export function useAgentLogs(
  agentId: string | undefined,
  family: string | undefined,
  limit: number,
) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["agent-logs", agentId ?? "", family ?? "", limit],
    queryFn: () =>
      viewAgentLogs({
        agentId: agentId || undefined,
        family: family || undefined,
        limit,
      }),
    enabled,
  });
}

/** 授权/更新一份常驻工作；成功后刷新这台机器的工作视图。 */
export function useGrantStandingWork(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: GrantStandingWorkCommand) =>
      grantStandingWork(agentId, command),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-work", agentId] });
    },
  });
}

/** 一次授权多条常驻工作（「全部授权」）；成功后刷新工作视图（部分失败也刷新 —— 成功的那些已生效）。 */
export function useGrantAllStandingWork(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (families: readonly string[]) =>
      grantStandingWorkAll(agentId, families),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-work", agentId] });
    },
  });
}

/** 派一件一次性工作；成功后刷新工作视图。 */
export function useGrantOneShotWork(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: GrantOneShotWorkCommand) =>
      grantOneShotWork(agentId, command),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-work", agentId] });
    },
  });
}

/**
 * 对一份工作做暂停/恢复/撤回。
 *
 * 三个动作合成一个 mutation（而不是三个 hook）：它们在页面上是**同一组按钮**，
 * 失败提示与刷新策略也完全一样，拆开只会让调用方多写三份重复样板。
 */
export function useWorkAction(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: {
      kind: "pause" | "resume" | "revoke";
      workId: string;
      reasonCode?: string;
    }) => {
      switch (action.kind) {
        case "pause":
          return pauseWork(agentId, action.workId);
        case "resume":
          return resumeWork(agentId, action.workId);
        case "revoke":
          return revokeWork(agentId, action.workId, action.reasonCode ?? "");
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-work", agentId] });
    },
  });
}

/** 归档用途判定（采集范围变更的前置）；成功后刷新用途视图。 */
export function useClassifyAgentPurpose(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: ClassifyAgentPurposeCommand) =>
      classifyAgentPurpose(agentId, command),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-purpose", agentId],
      });
      // 判定是派活的前置：判完这台机器「能不能派活」就变了，一并刷新。
      void queryClient.invalidateQueries({ queryKey: ["agent-work", agentId] });
    },
  });
}

/**
 * 灰度发布计划列表（模型 `Control.Rollout`）。
 *
 * 不轮询：计划只在管理面操作（创建/批准/推进）时变化，而这些操作的 mutation
 * 会失效这份查询。需要重取时用右上角「刷新」。
 */
export function useRolloutPlans() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["rollout-plans"],
    queryFn: fetchRolloutPlans,
    enabled,
  });
}

/**
 * 一份计划及其逐台进度。
 *
 * 不轮询：条目状态由 agentd 上报回填（`ReportWorkResult`），而 Agent 按 30 秒的
 * 节拍拉快照 —— 提交批准/推进后会失效重取；要看最新进度用右上角「刷新」。
 * 404（未知计划）是确定性的，重试只是白撞同一个错误。
 */
export function useRolloutPlan(planId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(planId);
  return useQuery({
    queryKey: ["rollout-plan", planId],
    queryFn: () => fetchRolloutPlan(planId),
    enabled,
    retry: (failureCount, error) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 404)
      ) {
        return false;
      }
      return failureCount < 3;
    },
  });
}

/** 创建一份计划；成功后刷新计划列表。 */
export function useCreateRolloutPlan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: CreateRolloutPlanCommand) =>
      createRolloutPlan(command),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["rollout-plans"] });
    },
  });
}

/**
 * 批准 / 推进 / 重试 / 放弃一份计划。
 *
 * 四个动作合成一个 mutation（而不是四个 hook）：它们在详情页上是**相邻的按钮**，
 * 失败提示与刷新策略完全一样，拆开只会让调用方多写几份重复样板。
 */
export function useRolloutPlanAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: {
      kind: "approve" | "advance" | "retry" | "cancel";
      planId: string;
      targetIds?: string[];
    }) =>
      action.kind === "approve"
        ? approveRolloutPlan(action.planId)
        : action.kind === "advance"
          ? advanceRolloutPlan(action.planId)
          : action.kind === "cancel"
            ? cancelRolloutPlan(action.planId)
            : retryRolloutPlan(action.planId, action.targetIds ?? []),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ["rollout-plans"] });
      void queryClient.invalidateQueries({
        queryKey: ["rollout-plan", variables.planId],
      });
    },
  });
}

/**
 * 知识库三张查询（生效态 / 录入历史 / 锁旧版）共用的一段准备。
 *
 * 三者都是**管理面状态**：只在录入或激活时变化，不轮询；401（token 无效）是确定性错误，
 * 重试只是白撞同一个错误，直接让页面提示重新填 token。
 */
function useKnowledgeQueryEnabled(): boolean {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  return hasAdminAuth();
}

function knowledgeRetry(failureCount: number, error: Error): boolean {
  if (error instanceof ApiError && error.status === 401) return false;
  return failureCount < 3;
}

/**
 * 当前生效的知识库内容。**空载不是错误**：回 `configured: false` + `hint`，页面据此给「怎么办」。
 */
export function useKnowledge() {
  const enabled = useKnowledgeQueryEnabled();
  return useQuery({
    queryKey: ["knowledge"],
    queryFn: fetchKnowledge,
    enabled,
    retry: knowledgeRetry,
  });
}

/** 录入过的知识库包（最近优先）。页面从这份存档里激活 / 回滚。 */
export function useKnowledgePackages() {
  const enabled = useKnowledgeQueryEnabled();
  return useQuery({
    queryKey: ["knowledge-packages"],
    queryFn: fetchKnowledgePackages,
    enabled,
    retry: knowledgeRetry,
  });
}

/** **谁还锁在旧版目录**：换版不追改在跑的工作，所以要看得见。 */
export function useKnowledgeLocks() {
  const enabled = useKnowledgeQueryEnabled();
  return useQuery({
    queryKey: ["knowledge-locks"],
    queryFn: fetchKnowledgeLocks,
    enabled,
    retry: knowledgeRetry,
  });
}

/**
 * 目录版本对齐（预演 / 应用）。只有真正写库（`dryRun: false`）才失效知识库查询；
 * 预演不改任何状态，没必要刷新。
 */
export function useReconcileKnowledgeLocks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: ReconcileKnowledgeLocksCommand) =>
      reconcileKnowledgeLocks(command),
    onSuccess: (result) => {
      if (!result.dryRun) {
        invalidateKnowledge(queryClient);
        // 对齐改的是常驻工作（catalog_version / plan_version），单机与机队的工作视图
        // 都得跟着刷新，否则页面还显示旧的锁。
        void queryClient.invalidateQueries({ queryKey: ["agent-work"] });
      }
    },
  });
}

/**
 * 录入一个知识库包（缺省**不激活**）。
 *
 * 三个 key 一起失效：录入会落一个新包（历史 +1），`activate: true` 时还会连带切换生效态
 * 与锁旧版的分组；即使这次没激活，空载提示也不变，多失效一次只是白跑一趟查询。
 */
export function useRecordKnowledgePackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: RecordKnowledgePackageCommand) =>
      recordKnowledgePackage(command),
    onSuccess: () => invalidateKnowledge(queryClient),
  });
}

/** 激活 / 回滚到某一版（`reason` 区分，两者同一条接口）。 */
export function useActivateKnowledgePackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (variables: {
      packageId: string;
      command?: ActivateKnowledgePackageCommand;
    }) => activateKnowledgePackage(variables.packageId, variables.command),
    onSuccess: () => invalidateKnowledge(queryClient),
  });
}

function invalidateKnowledge(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["knowledge"] });
  void queryClient.invalidateQueries({ queryKey: ["knowledge-packages"] });
  void queryClient.invalidateQueries({ queryKey: ["knowledge-locks"] });
}

// ── 端点安全基线（`wist-baseline`）───────────────────────────────────────────

/** 当前生效基线（空载不是错误）。 */
export function useBaselines() {
  const enabled = useKnowledgeQueryEnabled();
  return useQuery({
    queryKey: ["baselines"],
    queryFn: fetchBaselines,
    enabled,
    retry: knowledgeRetry,
  });
}

/** Agent 上报的基线状态（管理面视图；15 秒自动刷新）。 */
export function useBaselineStatuses(
  query: { agentId?: string; baselineId?: string; state?: string } = {},
) {
  const enabled = useKnowledgeQueryEnabled();
  return useQuery({
    queryKey: [
      "baseline-statuses",
      query.agentId?.trim() ?? "",
      query.baselineId?.trim() ?? "",
      query.state?.trim() ?? "",
    ],
    queryFn: () => fetchBaselineStatuses(query),
    enabled,
    retry: knowledgeRetry,
    refetchInterval: enabled ? 15_000 : false,
  });
}

/** 录入过的基线包（最近优先）。 */
export function useBaselinePackages() {
  const enabled = useKnowledgeQueryEnabled();
  return useQuery({
    queryKey: ["baseline-packages"],
    queryFn: fetchBaselinePackages,
    enabled,
    retry: knowledgeRetry,
  });
}

export function useRecordBaselinePackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: RecordBaselinePackageCommand) =>
      recordBaselinePackage(command),
    onSuccess: () => invalidateBaselines(queryClient),
  });
}

export function useActivateBaselinePackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (variables: {
      packageId: string;
      command?: ActivateBaselinePackageCommand;
    }) => activateBaselinePackage(variables.packageId, variables.command),
    onSuccess: () => invalidateBaselines(queryClient),
  });
}

/** 基线验签公钥（信任锚；未录入时 configured=false）。 */
export function useBaselineTrustAnchor() {
  const enabled = useKnowledgeQueryEnabled();
  return useQuery({
    queryKey: ["baseline-trust-anchor"],
    queryFn: fetchBaselineTrustAnchor,
    enabled,
    retry: knowledgeRetry,
  });
}

/** 录入 / 轮换基线验签公钥。 */
export function useRecordBaselineTrustAnchor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (publicKey: string) => recordBaselineTrustAnchor(publicKey),
    onSuccess: () => invalidateBaselines(queryClient),
  });
}

function invalidateBaselines(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: ["baselines"] });
  void queryClient.invalidateQueries({ queryKey: ["baseline-packages"] });
  void queryClient.invalidateQueries({ queryKey: ["baseline-trust-anchor"] });
}

// ── 一次性调查（`investigate`）───────────────────────────────────────────────

/** 报告是**数据面**异步产物：认领后还要等「agent 发帧 → wparse 落盘」，所以要比命令轮询久。 */
const INVESTIGATION_POLL_MS = 3_000;
const INVESTIGATION_REPORT_GRACE_MS = 60_000;

/**
 * 什么时候还要继续轮询调查状态。
 *
 * 三个终态要分开：
 *   · 报告已经在这个 command_id 上 → 停；
 *   · 命令还没结果（`outcome === null`）→ 等认领 / 正在跑；
 *   · 有结果但报告没到 → 只再等一个宽限窗（通道可能慢，也可能数据面根本没接这条），
 *     超时就停 —— 页面会明确说「报告未到」，而不是无限转圈。
 */
function investigationRefetchInterval(
  view: AgentInvestigationsView | undefined,
): number | false {
  if (!view) return false;
  const command = view.latestCommand;
  if (command.commandId === null) return false;
  if (view.reports.some((report) => report.commandId === command.commandId)) {
    return false;
  }
  if (command.outcome === null) return INVESTIGATION_POLL_MS;
  const since = command.acknowledgedAt ?? command.requestedAt;
  if (since === null) return false;
  const at = Date.parse(since);
  if (!Number.isFinite(at)) return false;
  return Date.now() - at >= INVESTIGATION_REPORT_GRACE_MS
    ? false
    : INVESTIGATION_POLL_MS;
}

/** 某台 Agent 的「最近一次调查 + 报告列表」。 */
export function useAgentInvestigations(agentId: string, enabled = true) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["agent-investigations", agentId],
    queryFn: () => fetchAgentInvestigations(agentId),
    enabled: authenticated && enabled && Boolean(agentId),
    refetchInterval: (query) => investigationRefetchInterval(query.state.data),
    retry: factRefreshRetry,
  });
}

/** 发起一次调查；成功后立刻把返回值种进缓存，页面不必等第一次 GET。 */
export function useLaunchAgentInvestigation(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LaunchInvestigationInput) =>
      launchAgentInvestigation(agentId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-investigations", agentId],
      });
    },
  });
}

/** 一份完整报告（按 `command_id` 取；`null` = 不请求）。 */
export function useAgentInvestigationReport(
  agentId: string,
  commandId: string | null,
) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["agent-investigation-report", agentId, commandId],
    queryFn: () => fetchAgentInvestigationReport(agentId, commandId as string),
    enabled: authenticated && Boolean(agentId) && commandId !== null,
    retry: factRefreshRetry,
  });
}

/**
 * 保存这台机器的调查允许集（**下界**，只影响下发）。
 *
 * 成功后失效调查视图：生效集由网关算（上界 ∩ 本机授权 ∩ 能力），页面不自己拼。
 */
export function useSetAgentInvestigationGrant(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (topics: string[]) =>
      setAgentInvestigationGrant(agentId, topics),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-investigations", agentId],
      });
    },
  });
}

/** 清空这台机器的调查授权（删本机行 = 回到默认全关）。 */
export function useResetAgentInvestigationGrant(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => resetAgentInvestigationGrant(agentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["agent-investigations", agentId],
      });
    },
  });
}

/**
 * 一台机器的选择类 label（生效值 + 每键来源 + 手工覆盖）。
 *
 * 不轮询：标签只在管理面写入时变化，写成功后页面直接把响应回填进缓存。
 * 401 / 404 不重试（token 无效、Agent 不存在都是确定性错误，重试只是白撞同一个 404）。
 */
export function useAgentMetricsLabels(agentId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(agentId);
  return useQuery({
    queryKey: ["agent-metrics-labels", agentId],
    queryFn: () => fetchAgentMetricsLabels(agentId),
    enabled,
    retry: (failureCount, error) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 404)
      ) {
        return false;
      }
      return failureCount < 3;
    },
  });
}

/**
 * 逐键设置 / 删除手工覆盖。
 *
 * 用响应里的 `agent_id` 回填缓存，而不是闭包里的 `agentId`：请求在途时路由可能已经换到
 * 另一台机器，按闭包写会把 A 的结果缓存到 B 的键上。
 */
export function useSetAgentMetricsLabels(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (overrides: Partial<Record<MetricLabelKey, string | null>>) =>
      setAgentMetricsLabels(agentId, overrides),
    onSuccess: (view: AgentMetricsLabelsView) => {
      queryClient.setQueryData(["agent-metrics-labels", view.agentId], view);
    },
  });
}

/** 清空这台机器的全部手工覆盖（回落网关推断 / 部署默认）。 */
export function useClearAgentMetricsLabels(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => clearAgentMetricsLabels(agentId),
    onSuccess: (view: AgentMetricsLabelsView) => {
      queryClient.setQueryData(["agent-metrics-labels", view.agentId], view);
    },
  });
}

/**
 * 手工「重新下发」：让这台机器立刻重拉一组来源（页面只用 `metrics-labels`）。
 *
 * **不轮询 ack**：命令台账页已经能看结果，标签页再轮询只会多一份状态源（设计 §10.1）。
 * 成功后也不改 `agent-metrics-labels` 缓存：命令只是让 agent 去拉，值要等它下一次上报后
 * 由页面自己刷新，提前写缓存等于伪造一个“已生效”。
 */
export function useAgentRefresh(agentId: string) {
  return useMutation({
    mutationFn: (what: RefreshSource[]) => dispatchAgentRefresh(agentId, what),
  });
}

/**
 * 命令队列（全机队 / 单机，同一形状）。
 *
 * 一直轮询：这一页问的就是「**现在**谁在排队、谁在执行」，取一次的快照答不了。
 * 5 秒与状态条同步；agent 的认领/回执本身也是 3s 级的状态上报，再快没有意义。
 */
const COMMAND_QUEUE_POLL_MS = 5_000;

export function useAgentCommandQueue(query: AgentCommandQueueQuery) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    // 每个 (agent, state, limit) 一份缓存：切 tab 不会把上一档的数据当成这一档的。
    queryKey: [
      "agent-command-queue",
      query.agentId ?? "",
      query.state ?? "all",
      query.limit ?? 0,
    ],
    queryFn: () => fetchAgentCommandQueue(query),
    enabled: authenticated,
    refetchInterval: COMMAND_QUEUE_POLL_MS,
    retry: factRefreshRetry,
  });
}

// ── 响应能力的审批与签发（B 线）──────────────────────────────────────────────

/**
 * 审批单的轮询间隔。
 *
 * 为什么要轮询：这一页等的是**别人**动手（另一台机器上的管理员投票 / 签发）。
 * 不轮询的话 A 批完了 B 的页面还显示「待批」，两边看到的世界不一致。
 * 10s 与命令队列同一量级 —— 审批不是高频动作，没必要更密。
 */
const ACTION_APPROVAL_POLL_MS = 10_000;

/** 审批单列表（`agentId` 省略 = 全机队）。 */
export function useActionApprovals(agentId?: string) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["action-approvals", agentId ?? ""],
    queryFn: () => fetchActionApprovals(agentId),
    enabled: authenticated,
    refetchInterval: ACTION_APPROVAL_POLL_MS,
  });
}

/** 单张审批单（含计划原文）—— 只在展开详情 / 看签发结果时用。 */
export function useActionApproval(approvalId: string | null) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["action-approval", approvalId ?? ""],
    queryFn: () => fetchActionApproval(approvalId as string),
    enabled: authenticated && Boolean(approvalId),
  });
}

/** 投一票（通过 / 驳回）。同一人再投是**覆盖**，不是加一票。 */
export function useVoteActionApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      approvalId: string;
      decision: "approve" | "reject";
      comment?: string;
    }) => voteActionApproval(input.approvalId, input.decision, input.comment),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["action-approvals"] });
      void queryClient.invalidateQueries({ queryKey: ["action-approval"] });
    },
  });
}

/**
 * 签发（默认同时下发）。
 *
 * 成功后把**命令队列**一起失效：一次响应最终落在「任务队列」里，
 * 签发完那边还显示旧列表，会让人以为没发出去。
 */
export function useIssueActionApproval() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (approvalId: string) => issueActionApproval(approvalId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["action-approvals"] });
      void queryClient.invalidateQueries({ queryKey: ["action-approval"] });
      void queryClient.invalidateQueries({ queryKey: ["agent-command-queue"] });
    },
  });
}

// ── 响应授权单（时间窗授权）──────────────────────────────────────────────────

/**
 * 某台机器的响应授权单。
 *
 * 不轮询：授权单是**人手动签的**，不会自己变（唯一会变的是到期，而 `state` 是服务端
 * 按请求时刻算的，页面重新拉一次就准了 —— 停留时长的精度不值得每 10s 拉一遍）。
 */
export function useResponseGrant(agentId: string | null) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["response-grant", agentId ?? ""],
    queryFn: () => fetchResponseGrant(agentId as string),
    enabled: authenticated && Boolean(agentId),
  });
}

/**
 * 签发 / 重新签发。
 *
 * 成功后同时失效**命令队列**：授权变了就意味着"现在什么能发"变了，队列页的按钮状态
 * 要跟着刷新（与签发审批同一处理）。
 */
export function usePutResponseGrant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      agentId: string;
      maxRisk: string;
      opcodes?: string[];
      durationMinutes?: number;
      reason?: string;
    }) =>
      putResponseGrant(input.agentId, {
        maxRisk: input.maxRisk,
        opcodes: input.opcodes,
        durationMinutes: input.durationMinutes,
        reason: input.reason,
      }),
    onSuccess: (_result, input) => {
      void queryClient.invalidateQueries({
        queryKey: ["response-grant", input.agentId],
      });
      void queryClient.invalidateQueries({ queryKey: ["agent-command-queue"] });
    },
  });
}

/** 撤销（软删）。 */
export function useRevokeResponseGrant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => revokeResponseGrant(agentId),
    onSuccess: (_result, agentId) => {
      void queryClient.invalidateQueries({
        queryKey: ["response-grant", agentId],
      });
      void queryClient.invalidateQueries({ queryKey: ["agent-command-queue"] });
    },
  });
}

// ── 发起响应：目标画像 / 执行结果 ────────────────────────────────────────────

/** 目标画像（`platform` / `arch` 来自 agent 上报的事实；没报过会回 409）。 */
export function usePlanTarget(agentId: string | null) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["plan-target", agentId ?? ""],
    queryFn: () => fetchPlanTarget(agentId as string),
    enabled: authenticated && Boolean(agentId),
    // 事实摘要刷新后 os/arch 才会出现，所以 409 不重试 —— 页面给"先刷新事实"的提示。
    retry: false,
  });
}

/**
 * 一份计划的执行结果。
 *
 * `actionId` 为 `null` 时不请求。结果没到（404）之前会一直按 `pollMs` 轮询 ——
 * agentd 取命令到回报之间有真实延迟，页面必须能"等"。
 */
export function useActionResult(
  agentId: string | null,
  actionId: string | null,
  pollMs = 2000,
) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["action-result", agentId ?? "", actionId ?? ""],
    queryFn: () => fetchActionResult(agentId as string, actionId as string),
    enabled: authenticated && Boolean(agentId) && Boolean(actionId),
    // 还没结果时网关回 404；继续轮询直到拿到（真失败会带 error code）。
    retry: (failureCount, error) =>
      error instanceof ApiError && error.status === 404 && failureCount < 150,
    retryDelay: pollMs,
    refetchInterval: (query) => (query.state.error ? pollMs : false),
  });
}

/**
 * 这台机器最近的执行结果（时间倒序，最新在前）。
 *
 * 为什么要有它：单条结果只活在发起页当次会话里（`actionId` 一刷新就没），
 * 结果却是审计与复核要反复看的东西。列表是那个**持久入口**。
 *
 * 不轮询：结果到没到由上游发起的动作决定，轮询一个列表只会白刷。
 * 需要刷新时：窗口重新聚焦（React Query 默认）、手动点「刷新」，或由调用方在
 * 动作完成时 invalidate `[`action-results`, agentId]`。
 */
export function useActionResults(agentId: string | null, limit?: number) {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["action-results", agentId ?? "", limit ?? "default"],
    queryFn: () => fetchActionResults(agentId as string, limit),
    enabled: authenticated && Boolean(agentId),
  });
}

// ── 审批公钥（外部签发）──────────────────────────────────────────────────────

/**
 * 已登记 / 已吊销的审批公钥。
 *
 * 页面在这里只做两件事：导入、吊销 —— 以及把指纹显示给人核对。
 * **不在这里签名**：私钥在审批人的机器上（`wist-approve`），页面拿不到也不该拿到。
 */
export function useApproverKeys() {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["approver-keys"],
    queryFn: () => fetchApproverKeys(),
    enabled: authenticated,
  });
}

export function useRegisterApproverKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      keyId: string;
      owner: string;
      publicKey: string;
      reactivate?: boolean;
    }) => registerApproverKey(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["approver-keys"] });
    },
  });
}

export function useRevokeApproverKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keyId: string) => revokeApproverKey(keyId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["approver-keys"] });
    },
  });
}

/**
 * 审批终端安装包（网关包管理）：三个平台各自的来源与缓存状态。
 * 不轮询：录入 / 撤销成功后失效重取。
 */
export function useApproverPackages() {
  const authenticated = useAdminQueryEnabled();
  return useQuery({
    queryKey: ["approver-packages"],
    queryFn: () => fetchApproverPackages(),
    enabled: authenticated,
  });
}

export function useRegisterApproverPackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      platform: string;
      source: string;
      packageSha256?: string;
      hubToken?: string;
      hubBaseUrl?: string;
    }) => registerApproverPackage(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["approver-packages"] });
    },
  });
}

export function useRemoveApproverPackage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (platform: string) => removeApproverPackage(platform),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["approver-packages"] });
    },
  });
}

/**
 * 一台机器的自定义采集目录（`ApplicationLog` 面）。
 *
 * 不轮询：配置只在管理面写入时变，写成功后由 `useUpsert/useDelete` 让缓存失效重取。
 * 401 / 404 不重试（token 无效、Agent 不存在都是确定性错误）。
 */
export function useCustomLogSources(agentId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth() && Boolean(agentId);
  return useQuery({
    queryKey: ["custom-log-sources", agentId],
    queryFn: () => fetchCustomLogSources(agentId),
    enabled,
    retry: (failureCount, error) => {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 404)
      ) {
        return false;
      }
      return failureCount < 3;
    },
  });
}

/**
 * 写入/覆盖一条自定义采集目录。
 *
 * 成功后**失效整张表**（而不是把响应里那一条塞进缓存）：`work_status` 与
 * `missing_capabilities` 是整机属性，只更新一条会让页面上的状态半新半旧。
 */
export function useUpsertCustomLogSource(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      sourceId,
      payload,
    }: {
      /** `null` = 新增（`source_id` 由网关按目录派生）；否则按 id 覆盖。 */
      sourceId: string | null;
      payload: CustomLogSourcePayload;
    }) =>
      sourceId
        ? putCustomLogSource(agentId, sourceId, payload)
        : createCustomLogSource(agentId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["custom-log-sources", agentId],
      });
    },
  });
}

/** 删一条（最后一条删完该面工作转 `revoked`）。 */
export function useDeleteCustomLogSource(agentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sourceId: string) => deleteCustomLogSource(agentId, sourceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["custom-log-sources", agentId],
      });
    },
  });
}

// ── 关键服务（实例 / 实例级授权）───────────────────────────────────
//
// 数据来自网关订阅端发布的快照（每轮 DSNAP 刷新，≈5 分钟），所以列表 30s 轮询就够。
//
// 机队级的候选队列与预授权策略随机队页一并下线：授权的最小单位是**实例**，
// 所以只留「按主机取实例」与「实例级授权」两条；网关侧的 `/key-services`、
// `/key-services/candidates`、`/key-collection-policies` 仍然存在（见 `api/admin.ts`）。

/** 单台主机的关键服务（主机页 tab 用）；快照 ≈ 5 分钟一轮，30s 轮询足够。 */
export function useAgentKeyServices(agentId: string) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const hasToken = hasAdminAuth();
  const enabled = hasToken && Boolean(agentId);
  return useQuery({
    queryKey: ["key-services", "host", agentId],
    queryFn: () => fetchKeyServices({ hostId: agentId }),
    enabled,
    refetchInterval: enabled ? 30_000 : false,
  });
}

/** 整个机队的关键服务实例（跨主机清单 + 实例级授权）。 */
export function useKeyServices() {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery({
    queryKey: ["key-services", "all"],
    queryFn: () => fetchKeyServices(),
    enabled,
    refetchInterval: enabled ? 30_000 : false,
  });
}

/** 实例级人工授权（单行或批量）：允许 / 禁止 / 恢复默认。 */
export function usePutKeyServiceGrants() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (command: KeyServiceGrantCommand) => putKeyServiceGrants(command),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["key-services"] });
    },
  });
}

/** 提交数据库采集审批（每个实例一张单；审批通过并开通完成后才真正授权）。 */
export function useRequestDatabaseCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (requests: { key: string; reason?: string }[]) =>
      Promise.all(
        requests.map((request) =>
          requestDatabaseCollection(request.key, request.reason),
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["key-services"] });
    },
  });
}

// ── 办公灯塔（wist-light）探测记录 ──────────────────────────────────────────

/**
 * 办公灯塔最近探测记录（5 秒轮询：灯塔侧状态会从 pending → probing → done）。
 * 未登录时禁用 —— 与其它管理面查询同一口径，避免空 token 打限流桶。
 */
export function useLightProbeRecords(limit = 50) {
  const [, setAuthVersion] = useState(0);
  useEffect(() => {
    const onAuthChanged = () => setAuthVersion((version) => version + 1);
    window.addEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
    return () =>
      window.removeEventListener(ADMIN_AUTH_CHANGED_EVENT, onAuthChanged);
  }, []);
  const enabled = hasAdminAuth();
  return useQuery<LightProbeRecordsView>({
    queryKey: ["light-probe-records", limit],
    queryFn: () => fetchLightProbeRecords(limit),
    enabled,
    refetchInterval: enabled ? 5_000 : false,
  });
}
