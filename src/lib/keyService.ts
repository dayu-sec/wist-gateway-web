import type { KeyServiceView } from "../api";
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
      // `active` 是「实例在场、已按策略纳入」，**不是**采集状态 ——
      // 采集状态在「实际采集」列。叫「采集中」会与那一列直接矛盾。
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

/** 授权列文案：区分「手动」（单行/批量）与「默认」（策略或不表态）。 */
export function keyServiceGrantText(service: KeyServiceView): string {
  const base = keyServiceGrantLabel(service.grant);
  if (service.grant === "none") return base;
  return service.grantSource === "manual"
    ? t("{base}（手动）", "{base} (manual)", { base })
    : t("{base}（默认）", "{base} (default)", { base });
}

/** 可采集：有采集面且有宿主端点（网关派生 `collectable`）。 */
export function keyServiceCollectable(service: KeyServiceView): boolean {
  if (typeof service.collectable === "boolean") return service.collectable;
  // 旧网关没有该字段时的近似口径（发布顺序：网关先于前端）；探针清单以网关为准。
  return (
    service.endpoints.length > 0 &&
    ["postgres", "mysql", "doris", "kafka"].includes(service.serviceType)
  );
}

/** 「采集」一列：实际状态 + 不可采的原因合在一起（不再拆两列占宽度）。 */
export function keyServiceCollectionText(service: KeyServiceView): string {
  switch (service.collection) {
    case "on":
      return t("采集中", "Collecting");
    case "failing":
      return t("采集失败", "Failing");
    case "paused":
      return t("已暂停", "Paused");
    default:
      break;
  }
  if (!keyServiceCollectable(service)) {
    return service.endpoints.length === 0
      ? t("未采 · 宿主不可达", "Off · unreachable")
      : t("未采 · 无采集面", "Off · no collector");
  }
  return t("未采 · 待下发", "Off · pending dispatch");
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

/** 不可采集的原因（给 title 用）：无端点 = 宿主不可达；有端点 = 该类型暂无采集面。 */
export function keyServiceBlockedReason(service: KeyServiceView): string {
  if (keyServiceCollectable(service)) return "";
  return service.endpoints.length === 0
    ? t("宿主不可达（内部资源）", "Unreachable from the host (internal)")
    : t("该类型暂无采集面", "No collector for this type yet");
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

/** 容器名：evidence 里的 `container=<name>`（部署者命名，重建不变）。 */
export function keyServiceContainerName(service: KeyServiceView): string | null {
  const line = service.evidence.find((item) => item.startsWith("container="));
  const name = line?.slice("container=".length).trim();
  return name ? name : null;
}

export function keyServiceEndpointsText(service: KeyServiceView): string {
  if (service.endpoints.length === 0) {
    if (!keyServiceIsInternal(service)) return "—";
    // 内部资源没有端点，容器名就是它的身份：不写出来三行长得一模一样，无法区分。
    const name = keyServiceContainerName(service);
    return name
      ? t("{name}（容器内网）", "{name} (container network)", { name })
      : t("宿主无端点", "No host endpoint");
  }
  return service.endpoints
    .map(
      (endpoint) =>
        `${endpoint.bindIp}:${endpoint.port}/${endpoint.protocol}`,
    )
    .join(" · ");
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
