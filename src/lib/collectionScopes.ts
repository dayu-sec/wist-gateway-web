/**
 * 采集面的作用域分类（服务面 vs 系统面）。
 *
 * **过渡实现**：知识库 `catalog.toml` 还没有 `scope` 字段（设计稿
 * `collection-faces-ia.md` 的 P1）。在此之前，前端用这一份常量把服务面从
 * 「系统采集」里分流出去；P1 落地后改为读 `/faces` 接口返回的 `scope`，
 * 这份常量随之删除。
 *
 * 服务面 = 跟着**服务实例**走的面（DatabaseMetrics / DatabaseService /
 * MessageQueueMetrics / NetworkService）；其余（HostMetrics、系统日志组、
 * ApplicationLog、Container*、NetworkFlow…）都是系统面。
 */
export const SERVICE_FAMILIES: readonly string[] = [
  "DatabaseMetrics",
  "DatabaseService",
  "MessageQueueMetrics",
  "NetworkService",
];

const SERVICE_FAMILY_SET = new Set<string>(SERVICE_FAMILIES);

export function isServiceFamily(family: string): boolean {
  return SERVICE_FAMILY_SET.has(family);
}

/**
 * 服务类型 → 服务面（过渡常量，与网关 `family_for_service_type` 同口径）。
 * 没有采集面的类型（nginx / redis…）返回 `null`。P1 后改读 `/faces`。
 */
const SERVICE_TYPE_FAMILY: Record<string, string> = {
  postgres: "DatabaseMetrics",
  mysql: "DatabaseMetrics",
  doris: "DatabaseMetrics",
  kafka: "MessageQueueMetrics",
};

export function serviceFamilyOf(serviceType: string): string | null {
  return SERVICE_TYPE_FAMILY[serviceType] ?? null;
}
