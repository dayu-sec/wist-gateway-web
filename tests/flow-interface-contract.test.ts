import { strict as assert } from "node:assert";
import { interfaceNamesFromAddresses } from "../src/lib/flowInterface";
import {
  clearAgentFlowInterface,
  fetchAgentFlowInterface,
  normalizeAgentFlowInterface,
  setAdminApiToken,
  setAgentFlowInterface,
} from "../src/api/admin";

/**
 * 契约测试：管理面「平台为这台主机指定的网卡」（`/agents/{id}/flow-interface`）。
 *
 * 后端（网关 0.76+）返回扁平 snake_case：`ifname` 在**没配时是 null**（不是空串），
 * `updated_at` / `updated_by` 同理。这里锁住最容易漂移的几件事：
 *   1. 请求形状：路径 + agent_id 编码、Bearer、方法、PUT 报文（只有 `ifname`）；
 *   2. `null` 原样保留（页面据此显示「未配置：全流量面当前不派」）；
 *   3. 缺 `agent_id` 抛错（对端坏掉时不能渲染一张空表）；
 *   4. 删除是 `DELETE`，且返回同样形状（幂等）。
 *
 * Usage: npm run test:flow-interface
 */

interface Recorded {
  url: string;
  method: string;
  authorization: string;
  body: string;
}

let recorded: Recorded[] = [];
let responder: () => Response = () =>
  Response.json({
    agent_id: "agent-001",
    ifname: "wt0",
    updated_at: "2026-12-11T03:42:18+00:00",
    updated_by: "admin:0c5d6fe50c8a",
  });

setAdminApiToken("token-1");

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  recorded.push({
    url: String(input),
    method: init?.method ?? "GET",
    authorization: headers.get("authorization") ?? "",
    body: typeof init?.body === "string" ? init.body : "",
  });
  return responder();
};

function last(): Recorded {
  const entry = recorded[recorded.length - 1];
  assert.ok(entry, "没有记录到请求");
  return entry;
}

// 读：路径带编码 + Bearer；字段 snake_case → camelCase。
const view = await fetchAgentFlowInterface("agent 001");
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent%20001/flow-interface",
  "路径与 agent_id 编码",
);
assert.equal(last().method, "GET", "读用 GET");
assert.equal(last().authorization, "Bearer token-1", "管理面带 Bearer");
assert.equal(view.agentId, "agent-001");
assert.equal(view.ifname, "wt0");
assert.equal(view.updatedBy, "admin:0c5d6fe50c8a");

// 写：PUT 报文只有 `ifname`（前缀剥前剥后都行，剥不剥是后端的事）。
await setAgentFlowInterface("agent-001", "iface:eth0");
assert.equal(last().method, "PUT", "写用 PUT");
assert.equal(
  last().url,
  "/api/v1/admin/agents/agent-001/flow-interface",
  "写入路径",
);
assert.deepEqual(
  JSON.parse(last().body),
  { ifname: "iface:eth0" },
  "PUT 报文形状",
);

// 未配置：`ifname` 是 null（页面显示「待配置」，不是错误）。
responder = () =>
  Response.json({
    agent_id: "agent-002",
    ifname: null,
    updated_at: null,
    updated_by: null,
  });
const unset = await fetchAgentFlowInterface("agent-002");
assert.equal(unset.ifname, null, "未配置时 ifname 是 null");
assert.equal(unset.updatedAt, null);

// 删除：幂等，返回同样形状（这里回 null）。
const cleared = await clearAgentFlowInterface("agent-001");
assert.equal(last().method, "DELETE", "撤销用 DELETE");
assert.equal(cleared.ifname, null, "撤销后回到未配置");

// 归一化：缺失 agent_id 直接抛错（不能把 undefined 塞进界面）。
assert.throws(
  () => normalizeAgentFlowInterface({ ifname: "wt0" }),
  /agentFlowInterface\.agentId/,
  "缺 agent_id 必须报契约不符",
);
// 非字符串的 ifname 当作未配置，而不是把数字/对象渲染出来。
const noisy = normalizeAgentFlowInterface({
  agent_id: "agent-003",
  ifname: 42,
  updated_at: 7,
});
assert.equal(noisy.ifname, null, "非字符串 ifname 当作未配置");
assert.equal(noisy.updatedAt, null);

// 候选网卡：从事实摘要的 `network_addresses`（`en0 192.168.1.5/24`）里取第一段。
assert.deepEqual(
  interfaceNamesFromAddresses([
    "eth0 10.11.0.14/24",
    "wt0 100.64.0.2/32",
    "eth0 10.11.0.15/24",
    "",
    "lo",
  ]),
  ["eth0", "wt0"],
  "取第一段、去重、丢掉没有地址段的条目",
);

console.log("flow-interface contract ok");
