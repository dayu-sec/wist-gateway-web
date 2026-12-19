// 「采集面」的展示分组。
//
// 为什么分组在**前端**维护：知识库 `catalog.toml` 的 `[[families]]` 里没有分类字段
// （27 个面是扁平闭集），分类属于「怎么给人看」，不是协议事实 —— 加进协议会多一份
// 要跨仓同步的闭集。代价是这里要跟词表对齐，所以用测试钉住（`tests/family-groups.test.ts`）。
//
// 分组口径：**按被采对象**（主机 / 安全 / 变更 / 网络 / 数据 / 计算 / 应用），
// 不按平台（macOS 专有的面并入它语义所在的组）也不按「日志 vs 指标」——
// 后者会把 26 个面切成「18 个 + 5 个」的两大坨，等于没分。
//
// 每组 2–6 项：过大的组说明口径太粗（以前「系统与主机」塞了 6 项、还混进软件变更），
// 只有 1 项的组说明该并到邻近语义里。
//
// 上面那套「按被采对象」的分组之上还有一层：**系统 / 服务**。
// 它是采集面的作用域（设计稿 `collection-faces-ia.md`），页面上就是两个 tab ——
// 系统面跟着**主机**走（由工作模板授权），服务面跟着**服务实例**走
// （数据库 / 消息队列 / 网络服务，实例级授权在主机页的「关键服务」里做）。
// tab 内仍用语义分组：只分两层会把 22 个系统面揉成一大坨，语义分组才是「找得到」的关键。

import type { ContentCatalogView } from "../types/views";

export type FamilyGroupId =
  | "host"
  | "security"
  | "change"
  | "network"
  | "data"
  | "compute"
  | "app"
  | "other";

export interface FamilyGroup {
  id: FamilyGroupId;
  labelZh: string;
  labelEn: string;
  /** 成员：与知识库 `catalog.toml` 的 `[[families]] id` 一一对应。 */
  families: readonly string[];
}

/** 顺序即渲染顺序：从「机器」到「业务」。`other` 不在此列（由兜底逻辑生成）。 */
export const FAMILY_GROUPS: readonly FamilyGroup[] = [
  {
    id: "host",
    labelZh: "主机与操作系统",
    labelEn: "Host & OS",
    families: [
      "HostMetrics",
      "KernelSystem",
      "ServiceLifecycle",
      "RebootPower",
      "CrashPanic",
      "MiscSystem",
    ],
  },
  {
    id: "security",
    labelZh: "认证与安全",
    labelEn: "Auth & security",
    families: [
      "LoginSession",
      "PrivilegeExecution",
      "PrivacyTcc",
      "GatekeeperQuarantine",
    ],
  },
  {
    id: "change",
    labelZh: "变更与工具链",
    labelEn: "Changes & toolchains",
    families: ["SoftwareChange", "DevToolchain"],
  },
  {
    id: "network",
    labelZh: "网络",
    labelEn: "Network",
    families: [
      "NetworkFirewall",
      "NetworkService",
      "NetworkFlow",
      "InternalFlow",
      "TrafficInspection",
    ],
  },
  {
    id: "data",
    labelZh: "数据库与存储",
    labelEn: "Databases & storage",
    families: [
      "DatabaseMetrics",
      "DatabaseService",
      "MessageQueueMetrics",
      "StorageHealth",
    ],
  },
  {
    id: "compute",
    labelZh: "容器与计算",
    labelEn: "Containers & compute",
    families: [
      "ContainerMetrics",
      "ContainerWorkload",
      "ProcessMetrics",
      "ComputeWorkload",
    ],
  },
  {
    id: "app",
    labelZh: "应用与作业",
    labelEn: "Applications & jobs",
    families: ["ApplicationLog", "BackupJob"],
  },
];

const OTHER_GROUP: FamilyGroup = {
  id: "other",
  labelZh: "其他",
  labelEn: "Other",
  families: [],
};

// ── 上层：采集面的作用域（系统 / 服务）──────────────────────────────────────

export type FamilyScopeId = "system" | "service";

export interface FamilyScope {
  id: FamilyScopeId;
  labelZh: string;
  labelEn: string;
}

/** 顺序即渲染顺序：系统在前（面多、是底座），服务在后。 */
export const FAMILY_SCOPES: readonly FamilyScope[] = [
  { id: "system", labelZh: "系统", labelEn: "System" },
  { id: "service", labelZh: "服务", labelEn: "Service" },
];

/** 面 → 作用域（D4：读词表的 `scope = service_instance`，不再维护前端常量）。 */
export function familyScope(
  family: { id: string; scope?: string } | string,
  catalog?: ContentCatalogView | null,
): FamilyScopeId {
  const scope =
    typeof family === "string"
      ? catalog?.families?.find((entry) => entry.id === family)?.scope
      : family.scope;
  return scope === "service_instance" ? "service" : "system";
}

const GROUP_BY_FAMILY = new Map<string, FamilyGroup>(
  FAMILY_GROUPS.flatMap((group) =>
    group.families.map((family) => [family, group] as const),
  ),
);

export interface FamilyGroupBucket<T> {
  group: FamilyGroup;
  rows: T[];
}

/**
 * 按分组切分（保持传入顺序 = 词表顺序；空分组不返回）。
 *
 * 认不出的面落到「其他」——**不能吞掉**：新面只加词表、网关不发版，
 * 页面上也得看得见它，哪怕分类还没跟上。
 */
export function groupFamilies<T extends { family: { id: string } }>(
  rows: readonly T[],
): FamilyGroupBucket<T>[] {
  const buckets = new Map<FamilyGroupId, FamilyGroupBucket<T>>();
  for (const row of rows) {
    const group = GROUP_BY_FAMILY.get(row.family.id) ?? OTHER_GROUP;
    const bucket = buckets.get(group.id);
    if (bucket) bucket.rows.push(row);
    else buckets.set(group.id, { group, rows: [row] });
  }
  const ordered = FAMILY_GROUPS.map((group) => buckets.get(group.id)).filter(
    (bucket): bucket is FamilyGroupBucket<T> => bucket !== undefined,
  );
  const other = buckets.get("other");
  return other ? [...ordered, other] : ordered;
}
