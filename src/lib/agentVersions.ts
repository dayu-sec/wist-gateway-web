// Agent 版本分桶（Agent 总览的「按版本筛选」用）。
//
// 为什么单独一个模块：版本号的排序不能用字符串序（`0.9.0` 会排在 `0.47.0` 后面），
// 而「还有哪几台没升级」是灰度期间最常被问的问题 —— 这段判断值得被测试钉住，
// 不该只活在组件里。

/** 未知版本的哨兵：老网关的条目可能没带 version，不能和「全部」共用空串。 */
export const UNKNOWN_VERSION = "unknown";

/** 版本号倒序比较：按数字段比；未知版本永远排最后（它不是「新版」也不是「旧版」）。
 *
 * 数字段全部相等时返回 0（`0.47` 与 `0.47.0`、`1.0.0` 与 `1.0.0+hotfix` 同档）：
 * 这里只用来给分桶排序，不承担「谁更新」的语义 —— 同档的顺序对筛选没有意义。
 */
export function compareVersions(a: string, b: string): number {
  if (a === UNKNOWN_VERSION || b === UNKNOWN_VERSION) {
    return a === b ? 0 : a === UNKNOWN_VERSION ? 1 : -1;
  }
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

/** 取一个条目的版本键：空 / 只有空白 → 未知。 */
export function versionKey(version: string | null | undefined): string {
  return (version ?? "").trim() || UNKNOWN_VERSION;
}

export interface VersionBucket {
  key: string;
  count: number;
}

/**
 * 按版本分桶，返回**从新到旧**的桶（未知排最后）。
 *
 * 计数口径由调用方决定（页面按当前「在线 / 离线」那一组算，这样 chip 上的数字
 * 永远等于点进去看到的张数）。
 */
export function bucketVersions(versions: (string | null | undefined)[]): VersionBucket[] {
  const counts = new Map<string, number>();
  for (const version of versions) {
    const key = versionKey(version);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((x, y) => {
      // 未知版本显式排最后，不依赖 compareVersions 的方向（倒序时它会被翻到最前）。
      if (x[0] === UNKNOWN_VERSION) return 1;
      if (y[0] === UNKNOWN_VERSION) return -1;
      return compareVersions(y[0], x[0]);
    })
    .map(([key, count]) => ({ key, count }));
}
