import { readFileSync } from "node:fs";
import {
  classifyDetailLine,
  detailLines,
  evidenceOutcomeLabel,
  findingStatusLabel,
  legacyReachabilityHeadline,
  parseEvidenceNote,
} from "../src/lib/investigationReport";

// 契约测试：调查报告（证据表）的可读性整理。
//
// 锁住四件事：
//   1. 结论先行：`结论：` 行单独突出，新报告按换行分段、老报告按顶层 `；` 分段
//      （括号内的分号不能拆）；
//   2. 状态徽标不再直接把 `ok` / `unknown` 原样丢给用户；
//   3. `key=value; …` 证据备注拆成中文标签 + 值；普通说明（`all；nginx`）不能拆坏；
//   4. 页面确实接上了这些展示函数。
//
// Usage: npm run test:investigation-report

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

// ① 新报告：按换行拆，第一行是结论。
const modern = [
  "结论：全部 3 个目标均超时，且 agentd 自身验证端口也被挡：更像主机级入向路径不通（防火墙/安全组/路由），而不是单个服务未启动。",
  "观测：灯塔 internal-DAYU01（kind=internal, mode=existing_listener）probe_id=prb_1",
  "目标：3 个 → 可达 0 / 超时 3 / 拒绝 0 / 其它 0；观测源 IP 10.158.0.10（出口归属 direct_interface）；路径绑定 timeout（验证端口 8443）；窗口 t0 .. t1",
  "本机侧判断：超时目标 22,2379,2380 均在本次本机 LISTEN 快照中（快照时服务在监听，非端口未监听）",
  "声明：网络暴露等级 L2（dev，网关声明）；威胁等级 low",
].join("\n");
const modernLines = detailLines(modern);
assert(
  modernLines.length === 5,
  `新报告应按换行拆成 5 行：${modernLines.length}`,
);
assert(classifyDetailLine(modernLines[0]) === "conclusion", "结论行要能识别");
assert(
  classifyDetailLine(modernLines[2]) === "evidence",
  "观测/目标行必须降档",
);
assert(
  modernLines[2].includes("（出口归属 direct_interface）"),
  "括号内分号不能拆开",
);

// ② 老报告：一整行 `；` 也要拆开，且不能拆括号里的分号。
const legacy =
  "probe_id=prb_1 灯塔 internal-DAYU01（kind=internal, mode=existing_listener）回连实测 3 个目标：reachable 0；观测源 IP 10.158.0.10；出口归属 direct_interface；路径绑定 timeout（验证端口 8443）；本机侧判断：超时目标 22,2379,2380 均在本次本机 LISTEN 快照中（快照时服务在监听，非端口未监听）；agentd 自身的临时验证端口 8443 也被灯塔回连 timeout → 主机级入向路径不通；网络暴露等级 L2（dev，网关声明）；威胁等级 low";
const legacyLines = detailLines(legacy);
assert(legacyLines.length >= 6, `老报告应被拆成多行：${legacyLines.length}`);
assert(
  legacyLines.some((line) => line.startsWith("本机侧判断：")),
  "本机侧判断应单独成行",
);
assert(
  detailLines("第一段（括号里；不拆）；第二段").length === 2,
  "顶层；才拆",
);
// 老报告没有「结论：」行时，从证据行补一句结论（新报告已带结论时不重复）。
const legacyRows = [22, 2379, 2380].map((port) => ({
  label: `tcp/v4/${port}`,
  value: "timeout",
  note: `local_listener=listen_at_scan; binding_port=8443; binding_outcome=timeout; detail=connect timed out`,
}));
const headline = legacyReachabilityHeadline({
  id: "exposure.reachability",
  status: "ok",
  title: "外部可达性实测已记录",
  detail: legacy,
  rows: legacyRows,
});
assert(
  headline !== null && headline.includes("主机级入向路径不通"),
  `老报告要补结论：${headline}`,
);
assert(
  legacyReachabilityHeadline({
    id: "exposure.reachability",
    status: "ok",
    title: "外部可达性实测：3 个目标均超时",
    detail: modern,
    rows: legacyRows,
  }) === null,
  "新报告已带结论行，不能重复合成",
);
assert(
  legacyReachabilityHeadline({
    id: "exposure.listeners",
    status: "ok",
    title: "t",
    detail: legacy,
    rows: legacyRows,
  }) === null,
  "只给 exposure.reachability 做兼容",
);

// ③ 状态与结果值的中文标签。
assert(findingStatusLabel("ok", false) === "已记录", "证据型 ok 不是正常");
assert(findingStatusLabel("ok", true) === "正常", "判定型 ok 是正常");
assert(findingStatusLabel("unknown", false) === "未知", "unknown 不原样显示");
assert(evidenceOutcomeLabel("timeout") === "超时", "timeout 要翻译");
assert(evidenceOutcomeLabel("reachable") === "可达", "reachable 要翻译");
assert(evidenceOutcomeLabel("tcp / uid 0") === null, "普通值不能被当成枚举");

// ④ 证据备注：机器串拆成字段，普通说明保持原样。
const note =
  "terminated_at_host=unconfirmed; side_effect=tcp_handshake_only; vantage=internal-DAYU01; vantage_kind=internal; observed_source_ip=10.158.0.10; latency_ms=2000; egress_attribution=direct_interface; local_listener=listen_at_scan; binding_port=8443; binding_outcome=timeout; detail=connect timed out";
const fields = parseEvidenceNote(note);
assert(
  fields !== null && fields.length === 11,
  "key=value 备注应拆成 11 个字段",
);
const byKey = new Map(fields!.map((field) => [field.key, field]));
assert(
  byKey.get("terminated_at_host")?.label === "终止主机",
  "key 要有中文标签",
);
assert(
  byKey.get("terminated_at_host")?.display === "未确认",
  "unconfirmed 要翻译",
);
assert(
  byKey.get("side_effect")?.label === "探测方式",
  "side_effect 展示为探测方式（超时行不能误读成已发生握手）",
);
assert(
  byKey.get("side_effect")?.display ===
    "仅 TCP 连接尝试（成功则握手即关，不发送应用层数据）",
  "tcp_handshake_only 要说明是连接尝试而不是已握手",
);
assert(byKey.get("latency_ms")?.display === "2000 ms", "耗时带单位");
assert(
  byKey.get("egress_attribution")?.display === "源 IP 在本机网卡",
  "egress_attribution 要翻译",
);
assert(
  byKey.get("local_listener")?.display === "快照时在监听",
  "local_listener 要翻译",
);
assert(
  byKey.get("binding_outcome")?.display === "超时",
  "binding_outcome 要翻译",
);
assert(parseEvidenceNote("all；nginx") === null, "普通说明不能拆");
assert(parseEvidenceNote("loopback；postgres") === null, "普通说明不能拆");
assert(
  parseEvidenceNote("a=1; not-a-pair") === null,
  "非整串 key=value 时回退原文",
);
assert(parseEvidenceNote("a=1; bad key=2") === null, "非法 key 不能硬拆");

// ⑤ 页面确实接上了展示函数（不是只加了库没人用）。
const source = readFileSync(
  new URL(
    "../src/components/SubsystemAgentInvestigationsPage.tsx",
    import.meta.url,
  ),
  "utf8",
);
for (const needle of [
  "findingStatusLabel",
  "detailLines",
  "parseEvidenceNote",
  "FindingDetail",
  "EvidenceNote",
]) {
  assert(source.includes(needle), `证据表页面未接入 ${needle}`);
}

console.log(
  "investigation report presentation: OK (结论先行 / 中文状态 / 备注拆分 / 页面接入)",
);
