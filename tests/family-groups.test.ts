import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FAMILY_GROUPS,
  FAMILY_SCOPES,
  familyScope,
  groupFamilies,
} from "../src/components/collectionFamilyGroups";

/**
 * 「采集面」分组的契约。
 *
 * 分组是**前端**维护的展示口径（知识库 `[[families]]` 没有分类字段），所以这里要钉两件事：
 *   1. 27 个面一个不多一个不少地被分到组里 —— 漏一个，那一面在页面上会掉进「其他」；
 *   2. 词表里新加的面（网关不发版就能生效）不能被吞掉 —— 必须落进「其他」看得见。
 *
 * Usage: npm run test:family-groups
 */

/** 与 `wist-knowledge/catalog.toml` 的 `[[families]]` 一一对应（26 个）。 */
const CATALOG_FAMILIES = [
  "LoginSession",
  "PrivilegeExecution",
  "SoftwareChange",
  "ServiceLifecycle",
  "CrashPanic",
  "NetworkFirewall",
  "RebootPower",
  "MiscSystem",
  "ApplicationLog",
  "HostMetrics",
  "DatabaseMetrics",
  "MessageQueueMetrics",
  "ProcessMetrics",
  "ContainerMetrics",
  "PrivacyTcc",
  "GatekeeperQuarantine",
  "DevToolchain",
  "KernelSystem",
  "DatabaseService",
  "StorageHealth",
  "ContainerWorkload",
  "ComputeWorkload",
  "BackupJob",
  "NetworkService",
  "TrafficInspection",
  "NetworkFlow",
  "InternalFlow",
];

// ── 覆盖：每个面恰好属于一个分组 ────────────────────────────────────────────
const owner = new Map<string, string>();
for (const group of FAMILY_GROUPS) {
  assert.ok(
    group.families.length > 0,
    `分组 ${group.id} 是空的（要么删掉它，要么补成员）`,
  );
  assert.ok(
    group.labelZh.trim().length > 0 && group.labelEn.trim().length > 0,
    `分组 ${group.id} 两种语言都不能留空`,
  );
  for (const family of group.families) {
    assert.ok(
      !owner.has(family),
      `${family} 同时属于 ${owner.get(family)} 和 ${group.id}`,
    );
    owner.set(family, group.id);
  }
}

assert.deepEqual(
  [...owner.keys()].sort(),
  [...CATALOG_FAMILIES].sort(),
  "分组必须覆盖词表里的 27 个面（多了是词表已删/改名，少了会掉进「其他」）",
);

// ── 未知面：进「其他」并排在最后，不能丢 ────────────────────────────────────
const unknownRows = [
  { family: { id: "LoginSession" } },
  { family: { id: "BrandNewFamily" } },
  { family: { id: "HostMetrics" } },
];
const buckets = groupFamilies(unknownRows);
const last = buckets[buckets.length - 1];
assert.equal(last.group.id, "other", "未知分组必须排最后");
assert.deepEqual(
  last.rows.map((row) => row.family.id),
  ["BrandNewFamily"],
  "未知面不能被吞掉",
);
assert.equal(
  buckets.reduce((sum, bucket) => sum + bucket.rows.length, 0),
  unknownRows.length,
  "分组后总条数必须守恒",
);

// ── 顺序：按 FAMILY_GROUPS 顺序，组内保持传入（= 词表）顺序 ─────────────────
const grouped = groupFamilies([
  { family: { id: "HostMetrics" } },
  { family: { id: "LoginSession" } },
  { family: { id: "KernelSystem" } },
  { family: { id: "PrivilegeExecution" } },
]);
assert.deepEqual(
  grouped.map((bucket) => bucket.group.id),
  ["host", "security"],
  "分组顺序固定；空分组不返回",
);
assert.deepEqual(
  grouped[0].rows.map((row) => row.family.id),
  ["HostMetrics", "KernelSystem"],
  "组内保持传入顺序（词表顺序），不要重排",
);
assert.deepEqual(
  grouped[1].rows.map((row) => row.family.id),
  ["LoginSession", "PrivilegeExecution"],
);

// ── 分组粒度：不能出现「一大桶 + 一堆单项」 ──────────────────────────────────
for (const group of FAMILY_GROUPS) {
  assert.ok(
    group.families.length >= 2,
    `分组 ${group.id} 只有 ${group.families.length} 项：单项分组等于没分，并到邻近语义里`,
  );
}

assert.deepEqual(groupFamilies([]), [], "空列表不造分组");

// ── 大类 tab：系统 / 服务 ────────────────────────────────────────────────
//
// 服务面的判定来自知识库 `scope = service_instance`（D4：前端不再维护手写常量）；
// 这里用一份按闭集构造的目录验证「一个面只能归一个大类、而且不能漏」。
const SERVICE_FAMILIES = [
  "DatabaseMetrics",
  "DatabaseService",
  "MessageQueueMetrics",
  "NetworkService",
];

const mockCatalog = {
  families: CATALOG_FAMILIES.map((id) => ({
    id,
    scope: SERVICE_FAMILIES.includes(id)
      ? "service_instance"
      : "host",
  })),
} as Parameters<typeof familyScope>[1];

assert.deepEqual(
  FAMILY_SCOPES.map((scope) => scope.id),
  ["system", "service"],
  "tab 顺序固定：系统在前（底座），服务在后",
);

const scopedOwner = new Map<string, string>();
for (const family of CATALOG_FAMILIES) {
  const id = familyScope(family, mockCatalog);
  assert.ok(
    !scopedOwner.has(family),
    `${family} 同时落进两个大类（${scopedOwner.get(family)} / ${id}）`,
  );
  scopedOwner.set(family, id);
}
assert.deepEqual(
  [...scopedOwner.entries()]
    .filter(([, scope]) => scope === "service")
    .map(([family]) => family)
    .sort(),
  [...SERVICE_FAMILIES].sort(),
  "服务面只能是这四个（多一个/少一个都说明前端与网关的 family 判定漂了）",
);
assert.equal(
  [...scopedOwner.values()].filter((scope) => scope === "system").length,
  CATALOG_FAMILIES.length - SERVICE_FAMILIES.length,
  "两个 tab 的计数相加必须等于词表总数（tab 里不能瘪掉面）",
);

console.log(
  "family groups: OK（27 面全覆盖 / 未知落「其他」/ 顺序与守恒 / 系统-服务两个 tab）",
);

// ── 两个页面必须共用同一个大类 tab 控件 ──────────────────────────────────────
//
// 「采集授权」与「知识库 → 采集面」都按系统/服务切。之前两边各写一份样式，
// 一处改文案、一处改配色就开始漂 —— 这里钉住“只认共用组件”，不认自己画一份。
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readSource = (relative: string) =>
  readFileSync(join(root, relative), "utf8");
for (const page of [
  "src/components/SubsystemCollectionGrantPage.tsx",
  "src/components/ContentFamilyOverview.tsx",
]) {
  const source = readSource(page);
  assert.ok(
    source.includes('from "./CollectionScopeTabs"'),
    `${page} 没有用共用的大类 tab（会与另一个页面漂成两套）`,
  );
}
