import type { KeyCollectionPolicyCommand, KeyServiceView } from "../api";
import { dateLocale, t } from "../i18n";

/**
 * 关键服务的**展示与动作构造**（全局页与主机内 tab 共用）。
 *
 * 为什么抽出来：同一批状态在「关键服务」全局页与「主机 → 关键服务」tab 上都会出现，
 * 两处各写一份 label 必然漂（同一个 stage 一处叫「已撤销」、一处叫「撤销」），
 * 而现场会以为看到了两个不同的状态。动作（批准/忽略写哪条策略）同理：两处必须构造
 * 出**同一个 `policy_id`**，否则从两个入口点一次会留下两条范围重叠的策略。
 */

export function keyServiceStageLabel(stage: string): string {
  switch (stage) {
    case "candidate":
      return t("候选", "Candidate");
    case "active":
      return t("采集中", "Active");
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

export function keyServiceIntentLabel(intent: string): string {
  switch (intent) {
    case "on":
      return t("希望采集", "Wants collection");
    case "paused":
      return t("暂停", "Paused");
    default:
      return t("不采", "Off");
  }
}

export function keyServiceCollectionLabel(collection: string): string {
  switch (collection) {
    case "on":
      return t("采集中", "Collecting");
    case "paused":
      return t("已暂停", "Paused");
    case "failing":
      return t("采集失败", "Failing");
    default:
      return t("未采", "Off");
  }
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
    case "internal":
      return t("内部资源", "Internal");
    default:
      return t("宿主发布", "Published");
  }
}

/** 内部资源：只在容器内网，宿主没有任何端点 —— 授权可以给，但采不到。 */
export function keyServiceIsInternal(service: KeyServiceView): boolean {
  return service.exposure === "internal" || service.endpoints.length === 0;
}

export function keyServiceEndpointsText(service: KeyServiceView): string {
  if (service.endpoints.length === 0) {
    return keyServiceIsInternal(service) ? t("容器内网", "Container network") : "—";
  }
  return service.endpoints
    .map(
      (endpoint) =>
        `${endpoint.bindIp}:${endpoint.port}/${endpoint.protocol}`,
    )
    .join(" · ");
}

/** 两个入口共用同一个策略 id：同主机同类型的批准/忽略只有一个覆盖位。 */
export function keyServicePolicyId(
  action: "grant" | "deny",
  service: KeyServiceView,
): string {
  return `ui-${action}-${service.hostId}-${service.serviceType}`
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/g, "-");
}

/** 批准/忽略请求的操作对象（scope = 这台主机 × 这个类型）。 */
export function keyServicePolicyCommand(
  action: "grant" | "deny",
  service: KeyServiceView,
): KeyCollectionPolicyCommand {
  return {
    policy_id: keyServicePolicyId(action, service),
    scope: {
      tenantIds: [],
      environmentIds: [],
      hostIds: [service.hostId],
    },
    service_types: [service.serviceType],
    action,
  };
}

/** 时间列统一到「月/日 时:分」；空值与坏值都渲染成 `—`。 */
export function formatKeyServiceTimestamp(value: string): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(dateLocale(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
}
