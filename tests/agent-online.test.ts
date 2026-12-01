import {
  ONLINE_WINDOW_SECONDS,
  isAgentOnline,
  onlineSecondsAgo,
  splitByOnline,
} from "../src/lib/agentOnline";

// 契约测试：「在线 / 离线」的判定与分组（Agent 总览页的 在线 / 离线 两个 tab）。
//
// 锁住三件容易漂移的事：
//   1. 窗口口径 = 网关侧 ONLINE_WINDOW_SECONDS（5 分钟），边界两侧各归一边；
//   2. 时钟漂移（`online_since` 在「现在」之后）不能算成离线 —— 机器时钟快几秒很常见，
//      那不是故障，硬判离线会让一台刚注册的机器立刻出现在离线页；
//   3. 分组**只分堆、不重排**：顺序仍是后端给的「最近上线」倒序，
//      否则离线的先冒到前面，在线列表看起来像乱序。
//
// Usage: npm run test:agent-online

function check(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

const NOW = Date.parse("2026-11-28T12:00:00Z");
const ago = (seconds: number): string =>
  new Date(NOW - seconds * 1000).toISOString();
const after = (seconds: number): string =>
  new Date(NOW + seconds * 1000).toISOString();

// 1) 窗口与边界
check(ONLINE_WINDOW_SECONDS === 300, "窗口应与网关一致：5 分钟");
check(isAgentOnline(ago(0), NOW), "刚上报 = 在线");
check(isAgentOnline(ago(ONLINE_WINDOW_SECONDS), NOW), "正好 5 分钟仍算在线");
check(
  !isAgentOnline(ago(ONLINE_WINDOW_SECONDS + 1), NOW),
  "超过 5 分钟 1 秒即为离线",
);
check(onlineSecondsAgo(ago(90), NOW) === 90, "秒数应精确");

// 2) 时钟漂移：online_since 在未来 → 秒数夹到 0，仍在线
check(onlineSecondsAgo(after(30), NOW) === 0, "未来时刻的秒数应夹到 0");
check(isAgentOnline(after(30), NOW), "时钟漂移不该把机器判成离线");

// 3) 分组：只分堆不重排，且两堆拼起来就是原列表
const agents = [
  { id: "slow-offline", onlineSince: ago(24 * 3600 + 1920) },
  { id: "just-online", onlineSince: ago(10) },
  { id: "edge-offline", onlineSince: ago(ONLINE_WINDOW_SECONDS + 1) },
  { id: "edge-online", onlineSince: ago(ONLINE_WINDOW_SECONDS) },
];
const { online, offline } = splitByOnline(agents, NOW);
check(
  online.map((agent) => agent.id).join(",") === "just-online,edge-online",
  `在线组顺序应沿用后端顺序，实际：${online.map((a) => a.id).join(",")}`,
);
check(
  offline.map((agent) => agent.id).join(",") === "slow-offline,edge-offline",
  `离线组顺序应沿用后端顺序，实际：${offline.map((a) => a.id).join(",")}`,
);
check(
  online.length + offline.length === agents.length,
  "分组不能丢机器（丢的那台在页面上等于不存在）",
);

// 空列表：两堆都是空，页面据此显示空态而不是报错
const empty = splitByOnline([], NOW);
check(
  empty.online.length === 0 && empty.offline.length === 0,
  "空列表应返回两个空组",
);

console.log("agent-online: ok");
