import { strict as assert } from "node:assert";
import {
  bucketVersions,
  compareVersions,
  UNKNOWN_VERSION,
  versionKey,
} from "../src/lib/agentVersions";

/**
 * Agent 版本分桶的契约。
 *
 * 钉住两件在灰度期间会出事的事：
 *   1. 版本号不能按字符串排序（`0.9.0` 会被排到 `0.47.0` 之后，「最新那一档」就错了）；
 *   2. 缺版本的老条目不能和「全部」共用空串，也不能混进任何真实版本档。
 *
 * Usage: npm run test:agent-versions
 */

// ── 排序：按数字段，不按字符 ────────────────────────────────────────────────
assert.ok(compareVersions("0.47.0", "0.9.0") > 0, "0.47.0 比 0.9.0 新（字符串序会说反）");
assert.ok(compareVersions("0.9.0", "0.47.0") < 0, "反向同理");
assert.ok(compareVersions("1.0.0", "0.99.9") > 0, "主版本优先");
assert.ok(compareVersions("0.47.0", "0.47.0") === 0, "同版本相等");
assert.ok(compareVersions("0.47", "0.47.0") === 0, "段数不同按缺省 0 补齐");

// ── 未知版本：永远排最后 ────────────────────────────────────────────────────
assert.ok(compareVersions("0.1.0", UNKNOWN_VERSION) < 0, "未知版本不是「最新」");
assert.ok(compareVersions(UNKNOWN_VERSION, "0.1.0") > 0, "未知版本排在最后");
assert.equal(versionKey(""), UNKNOWN_VERSION, "空串归一成未知");
assert.equal(versionKey("   "), UNKNOWN_VERSION, "空白同理");
assert.equal(versionKey(undefined), UNKNOWN_VERSION, "缺字段同理");
assert.equal(versionKey(" 0.47.0 "), "0.47.0", "两侧空白要修掉");

// ── 分桶：从新到旧，计数正确 ────────────────────────────────────────────────
const buckets = bucketVersions([
  "0.47.0",
  "0.9.0",
  "0.47.0",
  "",
  "0.47.0",
  undefined,
]);
assert.deepEqual(buckets, [
  { key: "0.47.0", count: 3 },
  { key: "0.9.0", count: 1 },
  { key: UNKNOWN_VERSION, count: 2 },
]);
assert.equal(
  buckets.reduce((sum, b) => sum + b.count, 0),
  6,
  "分桶总数必须等于输入条数（漏一台就是名单不全）",
);
assert.deepEqual(bucketVersions([]), [], "空列表不造桶");

console.log("agent versions: OK（数字段排序 / 未知排最后 / 分桶计数）");
