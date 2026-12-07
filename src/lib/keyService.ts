import type { KeyServiceView } from "../api";
import { t } from "../i18n";

/**
 * 关键服务的**展示**（主机内的「关键服务」tab 用）。
 *
 * 为什么抽出来：同一个 stage 在多个入口出现，各写一份 label 必然漂（一处叫「已撤销」、
 * 一处叫「撤销」），现场会以为看到了两个不同的状态。
 *
 * 授权只有一个来源（实例级人工决定），所以不再区分「手动 / 默认」/「来自哪条策略」——
 * 策略机制 0.64 已从网关删除。
 */

export function keyServiceStageLabel(stage: string): string {
  switch (stage) {
    case "candidate":
      return t("候选", "Candidate");
    case "active":
      // `active` 是「实例在场、已按人工决定纳入」，**不是**采集状态 ——
      // 采集状态在「采集」列。叫「采集中」会与那一列直接矛盾。
      return t("在用", "In use");
    case "suspect":
      return t("疑似消失", "Suspect");
    case "pending_revoke":
      return t("待撤销", "Pending revoke");
    case "revoked":
      return t("已撤销", "Revoked");
    case "ignored":
      return t("已忽略", "Ignored");
    default:
      return stage;
  }
}

export function keyServiceGrantLabel(grant: string): string {
  switch (grant) {
    case "none":
      return t("未表态", "No grant");
    case "granted":
      return t("已授权", "Granted");
    case "denied":
      return t("已拒绝", "Denied");
    default:
      return grant;
  }
}

/** 授权列文案：只有「已授权 / 已拒绝 / 未表态」三种。 */
export function keyServiceGrantText(service: KeyServiceView): string {
  return keyServiceGrantLabel(service.grant);
}

/** 网关代码：同一实例已有一张未签发的采集审批单（HTTP 409）。 */
const PENDING_APPROVAL_CODE = "key_service_approval_pending";

/**
 * 「这个实例已经有一张待审批的单」——**流程状态，不是错误**。
 *
 * 重复点「申请采集」时网关会回 409，把原文（带 64 位容器 ID 的实例 key）直接糊到页面上
 * 既不友好也让人以为系统坏了。这里只把单号抽出来（`apv_…`），页面用它说人话。
 *
 * 返回 `null` = 不是这个情况；`""` = 是这个情况但报文里没带单号（旧网关）。
 * 用结构判断而不是 `instanceof ApiError`：这里不需要依赖 api 层。
 */
export function pendingCollectionApprovalId(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const { code, detail } = error as { code?: unknown; detail?: unknown };
  if (code !== PENDING_APPROVAL_CODE) return null;
  const match =
    typeof detail === "string" ? /apv_[A-Za-z0-9_-]+/.exec(detail) : null;
  return match?.[0] ?? "";
}

/** 可采集：有采集面，且 agentd 能到达它（宿主端点，或能进容器网络）。 */
export function keyServiceCollectable(service: KeyServiceView): boolean {
  if (typeof service.collectable === "boolean") return service.collectable;
  // 旧网关没有该字段时的近似口径（发布顺序：网关先于前端）；探针清单以网关为准。
  return (
    (service.endpoints.length > 0 || service.containerId !== null) &&
    ["postgres", "mysql", "doris", "kafka"].includes(service.serviceType)
  );
}

/** 服务类别（页面筛选口径）。 */
export type KeyServiceCategory =
  | "database"
  | "cache"
  | "message_queue"
  | "web_proxy"
  | "other";

/** 类别顺序：筛选下拉与类型分组共用同一顺序。 */
export const KEY_SERVICE_CATEGORIES: KeyServiceCategory[] = [
  "database",
  "cache",
  "message_queue",
  "web_proxy",
  "other",
];

/** 服务类型 → 类别。未登记的类型落到 `other`，不默认当成数据库。 */
const CATEGORY_BY_TYPE: Record<string, KeyServiceCategory> = {
  postgres: "database",
  mysql: "database",
  mongodb: "database",
  clickhouse: "database",
  doris: "database",
  oracle: "database",
  redis: "cache",
  memcached: "cache",
  kafka: "message_queue",
  rabbitmq: "message_queue",
  nats: "message_queue",
  pulsar: "message_queue",
  rocketmq: "message_queue",
  nginx: "web_proxy",
  httpd: "web_proxy",
  caddy: "web_proxy",
  haproxy: "web_proxy",
  traefik: "web_proxy",
  envoy: "web_proxy",
  varnish: "web_proxy",
};

export function keyServiceCategoryOf(serviceType: string): KeyServiceCategory {
  return CATEGORY_BY_TYPE[serviceType] ?? "other";
}

export function keyServiceCategoryLabel(category: KeyServiceCategory): string {
  switch (category) {
    case "database":
      return t("数据库", "Databases");
    case "cache":
      return t("缓存", "Caches");
    case "message_queue":
      return t("消息中间件", "Message queues");
    case "web_proxy":
      return t("Web / 代理", "Web / proxy");
    default:
      return t("其他", "Other");
  }
}

/** 可达性：agentd 能不能连上它（不是机器是否在线）。 */
export type KeyServiceReachability = "published" | "container" | "internal";

/**
 * 实例的可达性，三态：
 *
 * - `published`：有宿主侧端点；
 * - `container`：没有宿主端口，但有容器身份 —— agentd 读 `/proc/<pid>/net` 进容器网络直采；
 * - `internal`：两者都没有，采不到。
 */
export function keyServiceReachabilityOf(
  service: KeyServiceView,
): KeyServiceReachability {
  switch (service.exposure) {
    case "published":
      return "published";
    case "container":
      return "container";
    case "internal":
      return "internal";
    default:
      // 旧网关：按同一口径自己推。
      if (service.endpoints.length > 0) return "published";
      return service.containerId ? "container" : "internal";
  }
}

export function keyServiceReachabilityLabel(
  reachability: KeyServiceReachability,
): string {
  switch (reachability) {
    case "container":
      return t("可达（容器网络）", "Reachable (container network)");
    case "internal":
      return t("不可达（采不到）", "Unreachable (not collectable)");
    default:
      return t("可达（有宿主端口）", "Reachable (host port)");
  }
}

/** 失败原因太长会撑破表格：截断后再展示（完整文本在 agent 日志里）。 */
function shorten(text: string, max = 40): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * 需要「凭据开通」流程的服务类型。
 *
 * 网关只给这几种类型生成自动投放凭据（`collection_request::engine_for`）。
 * Kafka 等类型不需要投放（采集面授权了就能自探直采），其 `provisioning` 是
 * `not_required`（新网关）或 `null`（旧网关）—— **两者都不能读成「未开通」**。
 */
const PROVISIONED_SERVICE_TYPES = ["postgres", "mysql", "doris"];

function serviceNeedsProvisioning(serviceType: string): boolean {
  return PROVISIONED_SERVICE_TYPES.includes(serviceType);
}

/** 采集结论：标签 / 颜色 / 「是真失败吗」三样都从同一个判定派生。 */
export type KeyServiceCollectionTone = "ok" | "warn" | "crit" | "muted";

interface CollectionOutcome {
  label: string;
  tone: KeyServiceCollectionTone;
  /** 真的坏了。**只有这种**才把 agentd 的错误文本贴到页面上。 */
  failing: boolean;
}

/**
 * 单个实例的采集结论（唯一判定处）。
 *
 * 优先级：
 * 1. 实测成功 —— 已经有数据在采，别的都不用说；
 * 2. 开通流程（待审批 / 待签发 / 已签发待上报 / 已驳回 / 已过期 / 未开通）—— 凭据还没投放时
 *    agentd 必然报「读不到密码文件」，那是流程的**预期结果**，报成「采集失败」只会让人去修一个
 *    正在正常流转的流程；
 * 3. 真失败 / 准备中 / 暂停 / 不可采。
 */
function collectionOutcome(service: KeyServiceView): CollectionOutcome {
  const observed = service.observedCollection;
  const requested = service.provisioning?.state;

  // ① 一手事实优先。旧网关 / 没上报过 → `observedCollection` 为 null，回落 `collection`。
  if (observed?.status === "succeeded" || (!observed && service.collection === "on")) {
    return { label: t("采集中", "Collecting"), tone: "ok", failing: false };
  }

  // ② 开通流程："等人" 与 "没开通过" 都不是故障。
  switch (requested) {
    case "pending":
      return { label: t("待审批", "Awaiting approval"), tone: "warn", failing: false };
    case "approved":
      return { label: t("待签发", "Awaiting signature"), tone: "warn", failing: false };
    // 凭据已签发并投放，但 agentd 还没上报过一手结果（下一轮自探才读到密码 / 握手）。
    // 这是**流程正常流转中**，不是「没下发」。
    // 有失败观测就不在这里拦：继续往下走 ③，把 agentd 的错误文本贴出来。
    case "issued":
      if (!observed || observed.status === "pending") {
        return {
          label: t("已开通 · 等待上报", "Provisioned · awaiting report"),
          tone: "warn",
          failing: false,
        };
      }
      break;
    case "rejected":
      return {
        label: t("未开通 · 上次申请已驳回", "Not provisioned · request rejected"),
        tone: "muted",
        failing: false,
      };
    case "expired":
      return {
        label: t("未开通 · 上次申请已过期", "Not provisioned · request expired"),
        tone: "muted",
        failing: false,
      };
    // 该类型**不需要**开通（Kafka 等）：继续往下判实测结果，不伪造「未开通」。
    case "not_required":
      break;
    default:
      break;
  }
  // 新网关明确说「没有绑在这个实例上的单」：已授权且可采，那就是还没开通过。
  // 但只有**有开通流程的类型**才适用（Kafka 永远没有单，否则会恒显「未开通」）。
  // 手放凭据的人也会看到「未开通」，点一次申请就能修好，方向仍是错的。
  // `provisioning === undefined` = 旧网关没这个字段，不能这么说。
  if (
    service.provisioning === null &&
    serviceNeedsProvisioning(service.serviceType) &&
    service.grant === "granted" &&
    keyServiceCollectable(service)
  ) {
    return { label: t("未开通", "Not provisioned"), tone: "muted", failing: false };
  }

  // ③ 真失败（已签发 / 与审批无关）。
  if (observed?.status === "failed" || (!observed && service.collection === "failing")) {
    return { label: t("采集失败", "Failing"), tone: "crit", failing: true };
  }
  if (observed?.status === "pending") {
    return { label: t("采集准备中", "Preparing"), tone: "muted", failing: false };
  }
  if (!observed && service.collection === "paused") {
    return { label: t("已暂停", "Paused"), tone: "muted", failing: false };
  }

  // ④ 兜底：不可采 / 待下发。
  if (!keyServiceCollectable(service)) {
    // 「无宿主端口」不再是不可采的理由（容器能直采）：只有两个都没有才是真采不到。
    if (service.endpoints.length === 0 && !service.containerId) {
      return {
        label: t(
          "未采 · 采不到（无宿主端口，也不是容器）",
          "Off · not collectable (no host port, no container)",
        ),
        tone: "muted",
        failing: false,
      };
    }
    return {
      label: t("未采 · 无采集面", "Off · no collector"),
      tone: "muted",
      failing: false,
    };
  }
  return {
    label: t("未采 · 待下发", "Off · pending dispatch"),
    tone: "muted",
    failing: false,
  };
}

/** 「采集」一列的**短标签**（不含失败原因）：表格、卡片里的徒标都用它。 */
export function keyServiceCollectionLabel(service: KeyServiceView): string {
  return collectionOutcome(service).label;
}

/** 徒标颜色：与标签同源，不再另外判一遍（否则会出现红徒标写着「待审批」）。 */
export function keyServiceCollectionTone(
  service: KeyServiceView,
): KeyServiceCollectionTone {
  return collectionOutcome(service).tone;
}

/** 「采集」一列：短标签 +（**真失败**时）原因。 */
export function keyServiceCollectionText(service: KeyServiceView): string {
  const outcome = collectionOutcome(service);
  const error = service.observedCollection?.error;
  if (outcome.failing && error) {
    return t("采集失败：{error}", "Failing: {error}", {
      error: shorten(error),
    });
  }
  return outcome.label;
}

/**
 * 实例行要不要单独贴 agentd 的错误文本。
 *
 * **只有真失败才贴**：待审批 / 未开通时 agentd 也会报「读不到密码文件」，那是流程的
 * 预期结果；贴出来会让卡片变成「未开通 · 上次申请已驳回 + 一大段红色报错」的自相矛盾体。
 */
export function keyServiceCollectionReason(
  service: KeyServiceView,
): string | null {
  if (keyServiceCollectionTone(service) !== "crit") return null;
  return service.observedCollection?.error ?? null;
}

/** 阶段只在「异常」时占位：候选/在用已经由授权列说明了。 */
export function keyServiceAbnormalStage(service: KeyServiceView): string | null {
  switch (service.stage) {
    case "suspect":
    case "pending_revoke":
    case "revoked":
    case "ignored":
      return keyServiceStageLabel(service.stage);
    default:
      return null;
  }
}

/** 不可采集的原因（给 title 用）：能定位容器就只是缺探针，否则是真没有出口。 */
export function keyServiceBlockedReason(service: KeyServiceView): string {
  if (keyServiceCollectable(service)) return "";
  if (service.endpoints.length === 0 && !service.containerId) {
    return t(
      "宿主无端点，也不是容器（采不到）",
      "No host endpoint and no container identity",
    );
  }
  return t("该类型暂无采集面", "No collector for this type yet");
}

export function keyPolicyActionLabel(action: string): string {
  switch (action) {
    case "grant":
      return t("授权", "Grant");
    case "deny":
      return t("拒绝", "Deny");
    default:
      return t("候选", "Pending");
  }
}

export function keyServiceExposureLabel(exposure: string): string {
  switch (exposure) {
    case "container":
      return t("容器网络", "Container network");
    case "internal":
      return t("内部资源", "Internal");
    default:
      return t("宿主发布", "Published");
  }
}

/** 真的采不到：既没有宿主端点，也定位不到容器。 */
export function keyServiceIsInternal(service: KeyServiceView): boolean {
  return service.exposure === "internal";
}

/** 容器名：evidence 里的 `container=<name>`（部署者命名，重建不变）。 */
export function keyServiceContainerName(service: KeyServiceView): string | null {
  const line = service.evidence.find((item) => item.startsWith("container="));
  const name = line?.slice("container=".length).trim();
  return name ? name : null;
}

/**
 * 端点列的**逐条**展示（一行一条）。
 *
 * 列宽应该由「最长的一条端点」决定，而不是由「有多少条」决定：用「 · 」拼成一行时，
 * 一台宿主发布 4 个端口就能把那一格撑到 500px，整张表出横向滚动条、操作列被裁掉。
 */
export function keyServiceEndpointLines(service: KeyServiceView): string[] {
  if (service.endpoints.length === 0) {
    // 没有宿主端点时，容器名就是它的身份：三行长得一模一样会无法区分。
    const name = keyServiceContainerName(service);
    if (name) {
      return [t("{name}（容器内网）", "{name} (container network)", { name })];
    }
    if (service.containerId) return [t("容器内网", "Container network")];
    if (!keyServiceIsInternal(service)) return ["—"];
    return [t("宿主无端点", "No host endpoint")];
  }
  return service.endpoints.map(
    (endpoint) => `${endpoint.bindIp}:${endpoint.port}/${endpoint.protocol}`,
  );
}

/** 一条串（搜索、`title` 全文用）：与逐条展示同源，不会两处漂。 */
export function keyServiceEndpointsText(service: KeyServiceView): string {
  return keyServiceEndpointLines(service).join(" · ");
}
