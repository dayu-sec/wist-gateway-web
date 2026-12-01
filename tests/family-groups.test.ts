import { strict as assert } from "node:assert";
import {
  FAMILY_GROUPS,
  groupFamilies,
} from "../src/components/collectionFamilyGroups";

/**
 * 「采集面」分组的契约。
 *
 * 分组是**前端**维护的展示口径（知识库 `[[families]]` 没有分类字段），所以这里要钉两件事：
 *   1. 26 个面一个不多一个不少地被分到组里 —— 漏一个，那一面在页面上会掉进「其他」；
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
  "分组必须覆盖词表里的 26 个面（多了是词表已删/改名，少了会掉进「其他」）",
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

console.log("family groups: OK（26 面全覆盖 / 未知落「其他」/ 顺序与守恒）");
