import type { KeyServiceView } from "../api";
import {
  keyServiceCollectable,
  keyServiceCollectionTone,
  keyServiceContainerName,
  keyServiceEndpointsText,
} from "../lib/keyService";

/**
 * 「服务采集」页的**纯**数据整形（无 React，可在 `tests/` 里直接跑）。
 *
 * 为什么单独一层：这一页最容易说错的一句话是「N 个采集中」。`KeyServiceView.collection`
 * 是采集器启停的旧字段（阶段 3 恒为 `off`），拿它数会在**真的采着**的时候显示 0；
 * 一手事实是 agentd 逐目标上报的 `observedCollection`。把口径固化成纯函数，
 * 就不会再被某个渲染分支悄悄改回去。
 */

/** 一个采集面在本机的聚合视图（实例行是真相，聚合只是汇总 + 下钻入口）。 */
export interface KeyServiceFaceGroup {
  family: string | null;
  types: string[];
  instances: KeyServiceView[];
  total: number;
  collectable: number;
  granted: number;
  collecting: number;
  failing: number;
}

/** 单实例展示名：容器名优先（重建不变），否则宿主端点。 */
export function keyServiceInstanceLabel(service: KeyServiceView): string {
  return keyServiceContainerName(service) ?? keyServiceEndpointsText(service);
}

/** 这个实例**此刻**在采：实测优先，旧网关（没报过）才回落到 `collection`。 */
export function keyServiceIsCollecting(service: KeyServiceView): boolean {
  const status = service.observedCollection?.status;
  if (status) return status === "succeeded";
  return service.collection === "on";
}

/** 这个实例**此刻**在失败。
 *
 * 用展示层的同一个判定（`keyServiceCollectionTone`）：待审批 / 未开通时 agentd 也会报
 * 「读不到密码文件」，那不是故障，不能计入「N 失败」。
 */
export function keyServiceIsFailing(service: KeyServiceView): boolean {
  return keyServiceCollectionTone(service) === "crit";
}

/**
 * 实例排序：问题优先。
 *
 * 0 失败 → 1 可采但没在采 → 2 在采 → 3 采不到（无宿主端口 / 无采集面）。
 * 运维打开这张卡是为了看「哪儿坏了」，把绿的排在前面等于让人往下翻。
 */
export function keyServiceInstanceRank(service: KeyServiceView): number {
  if (keyServiceIsFailing(service)) return 0;
  if (keyServiceIsCollecting(service)) return 2;
  if (!keyServiceCollectable(service)) return 3;
  return 1;
}

/** 把本机实例按采集面分组；组内按问题优先排序。 */
export function groupKeyServicesByFamily(
  rows: readonly KeyServiceView[],
): KeyServiceFaceGroup[] {
  const groups = new Map<string, KeyServiceFaceGroup>();
  for (const service of rows) {
    // D4：面来自网关（知识库/软件知识库 profile 投影），不再在前端手写类型映射。
    const family =
      service.metricFaces[0] ?? service.logFaces[0] ?? null;
    const key = family ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        family,
        types: [],
        instances: [],
        total: 0,
        collectable: 0,
        granted: 0,
        collecting: 0,
        failing: 0,
      };
      groups.set(key, group);
    }
    if (!group.types.includes(service.serviceType)) {
      group.types.push(service.serviceType);
    }
    group.instances.push(service);
    group.total += 1;
    if (keyServiceCollectable(service)) group.collectable += 1;
    if (service.grant === "granted") group.granted += 1;
    if (keyServiceIsCollecting(service)) group.collecting += 1;
    if (keyServiceIsFailing(service)) group.failing += 1;
  }
  for (const group of groups.values()) {
    group.types.sort();
    group.instances.sort(
      (left, right) =>
        keyServiceInstanceRank(left) - keyServiceInstanceRank(right) ||
        keyServiceInstanceLabel(left).localeCompare(keyServiceInstanceLabel(right)),
    );
  }
  return [...groups.values()].sort((left, right) =>
    (left.family ?? "~").localeCompare(right.family ?? "~"),
  );
}
