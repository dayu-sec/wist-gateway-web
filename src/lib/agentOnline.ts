/**
 * 「在线 / 离线」的**唯一**前端判定口径。
 *
 * 网关侧按 `online_since` 距今 ≤ 5 分钟算在线（见
 * `wist-gateway/src/api/overview.rs` 的 `ONLINE_WINDOW_SECONDS`）。总览页现在要把卡片
 * 分成「在线 / 离线」两页，卡片上的胶囊也要说同一句话 —— 两处各算一次会出现
 * 「列表说在线、卡片说离线」这种自相矛盾的画面，所以判定只留这一份。
 */

/** 与网关侧 ONLINE_WINDOW_SECONDS 保持一致（5 分钟）。 */
export const ONLINE_WINDOW_SECONDS = 300;

/** `onlineSince` 距 `nowMs` 的秒数；时钟漂移导致的负值夹到 0。 */
export function onlineSecondsAgo(onlineSince: string, nowMs: number): number {
  return Math.max(0, (nowMs - new Date(onlineSince).getTime()) / 1000);
}

export function isAgentOnline(onlineSince: string, nowMs: number): boolean {
  return onlineSecondsAgo(onlineSince, nowMs) <= ONLINE_WINDOW_SECONDS;
}

/**
 * 按在线 / 离线分组。两组都保持后端给的「最近上线」顺序
 * （后端已按上线时间倒序返回，这里只分堆、不重排）。
 */
export function splitByOnline<T extends { onlineSince: string }>(
  agents: T[],
  nowMs: number,
): { online: T[]; offline: T[] } {
  const online: T[] = [];
  const offline: T[] = [];
  for (const agent of agents) {
    if (isAgentOnline(agent.onlineSince, nowMs)) online.push(agent);
    else offline.push(agent);
  }
  return { online, offline };
}
