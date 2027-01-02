import { readFileSync } from "node:fs";
import {
  classifyDetailLine,
  detailLines,
  evidenceOutcomeLabel,
  findingStatusLabel,
  legacyReachabilityHeadline,
  parseEvidenceNote,
  pickLocalized,
  pickLocalizedList,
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
  "目标：3 个 → 可访问 0 / 超时 3 / 拒绝 0 / 其它 0；观测源 IP 10.158.0.10（出口归属 direct_interface）；路径绑定 timeout（验证端口 8443）；窗口 t0 .. t1",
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
  classifyDetailLine("Conclusion: reachable") === "conclusion",
  "英文结论行也要识别",
);
assert(
  classifyDetailLine("Local inbound observation: confirmed") === "evidence",
  "英文证据行要降档",
);
assert(
  classifyDetailLine("Declaration: network exposure level L2") === "evidence",
  "英文声明行要降档",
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
  title: "外部可访问性实测已记录",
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
    title: "外部可访问性实测：3 个目标均超时",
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

// ⓪ 双语报告：英文界面优先英文版，缺失回退中文。
assert(pickLocalized("中文", "English", true) === "English", "英文取英文");
assert(pickLocalized("中文", "English", false) === "中文", "中文取中文");
assert(pickLocalized("中文", "", true) === "中文", "英文缺失回退中文");
assert(
  pickLocalizedList(["中"], ["EN"], true).join(",") === "EN",
  "英文 limits 优先",
);
assert(
  pickLocalizedList(["中"], [], true).join(",") === "中",
  "英文 limits 缺失回退中文",
);
assert(
  legacyReachabilityHeadline({
    id: "exposure.reachability",
    status: "ok",
    title: "t",
    detail: "Conclusion: done\nLocal host analysis: ok",
    rows: legacyRows,
  }) === null,
  "英文结论行也不能重复合成",
);

// ③ 状态与结果值的中文标签。
assert(findingStatusLabel("ok", false) === "已记录", "证据型 ok 不是正常");
assert(findingStatusLabel("ok", true) === "正常", "判定型 ok 是正常");
assert(findingStatusLabel("unknown", false) === "未知", "unknown 不原样显示");
assert(evidenceOutcomeLabel("timeout") === "超时", "timeout 要翻译");
assert(evidenceOutcomeLabel("reachable") === "可访问", "reachable 要翻译");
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
  byKey.get("terminated_at_host")?.label === "TCP 到达本机",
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
const inbound = parseEvidenceNote(
  "terminated_at_host=confirmed; local_inbound=syn_from_1.2.3.4:51000",
);
const inboundByKey = new Map((inbound ?? []).map((field) => [field.key, field]));
assert(
  inboundByKey.get("terminated_at_host")?.display === "已确认",
  "confirmed 要翻译（TCP 到达本机）",
);
assert(
  inboundByKey.get("local_inbound")?.label === "本机入站观测",
  "local_inbound 要有中文标签",
);
assert(
  inboundByKey.get("local_inbound")?.display === "入站 SYN（来自 1.2.3.4:51000）",
  "入站 SYN 要展示来源",
);
const noInbound = parseEvidenceNote(
  "terminated_at_host=unconfirmed; local_inbound=not_observed",
);
const noInboundByKey = new Map(
  (noInbound ?? []).map((field) => [field.key, field]),
);
assert(
  noInboundByKey.get("local_inbound")?.display === "未观察到",
  "not_observed 要翻译",
);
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

// ④b 外部地址可访问性（v3）note token 的中文标签与值翻译。
const externalNote = parseEvidenceNote(
  "external_ip=203.0.113.10; external_port=443; external_kind=eip; external_sharing=shared; local_port=8443; terminated_at_host=confirmed; local_inbound=syn_from_198.51.100.7:51000; port_source=scan_fresh; scan_state=partial; scanned_at=2026-12-28T07:00:00Z; scan_expires_at=2026-12-28T08:00:00Z; latency_ms=3",
);
assert(
  externalNote !== null,
  "外部地址 note 必须是合法 key=value 机器串",
);
const externalByKey = new Map(
  (externalNote ?? []).map((field) => [field.key, field]),
);
for (const [key, label] of [
  ["external_ip", "外部 IP"],
  ["external_port", "外部端口"],
  ["external_kind", "外部地址类型"],
  ["external_sharing", "共享属性"],
  ["local_port", "本机端口"],
  ["port_source", "端口来源"],
  ["scan_state", "扫描状态"],
  ["scanned_at", "扫描时间"],
  ["scan_expires_at", "扫描缓存过期"],
]) {
  assert(
    externalByKey.get(key)?.label === label,
    `${key} 要有中文标签：${externalByKey.get(key)?.label}`,
  );
}
assert(
  externalByKey.get("external_kind")?.display === "弹性公网 IP",
  "external_kind 要翻译",
);
assert(
  externalByKey.get("external_sharing")?.display === "共享",
  "external_sharing 要翻译",
);
assert(
  externalByKey.get("port_source")?.display === "本次扫描",
  "port_source 要翻译",
);
assert(
  externalByKey.get("scan_state")?.display === "部分完成",
  "scan_state 要翻译",
);
const ambiguousNote = parseEvidenceNote(
  "terminated_at_host=unconfirmed; inbound_ambiguous=true",
);
assert(ambiguousNote !== null, "inbound_ambiguous note 应可解析");
const ambiguousByKey = new Map(
  (ambiguousNote ?? []).map((field) => [field.key, field]),
);
assert(
  ambiguousByKey.get("inbound_ambiguous")?.label === "入站 SYN 归属",
  "inbound_ambiguous 要有中文标签",
);
assert(
  ambiguousByKey.get("inbound_ambiguous")?.display ===
    "存在歧义（无法唯一归属）",
  "inbound_ambiguous=true 要翻译为存在歧义",
);
const markerNote = parseEvidenceNote(
  "terminated_at_host=confirmed; inbound_match=probe_marker; marker_hops=6; dscp_cleared=true",
);
assert(markerNote !== null, "信标 note 应可解析");
const markerByKey = new Map(
  (markerNote ?? []).map((field) => [field.key, field]),
);
assert(
  markerByKey.get("inbound_match")?.label === "本机归属依据",
  "inbound_match 要有中文标签",
);
assert(
  markerByKey.get("inbound_match")?.display === "探测信标（TTL+DSCP）",
  "inbound_match=probe_marker 要翻译",
);
assert(
  markerByKey.get("marker_hops")?.label === "信标跳数",
  "marker_hops 要有中文标签",
);
assert(
  markerByKey.get("dscp_cleared")?.display === "是（退回 TTL）",
  "dscp_cleared=true 要翻译",
);
const notExposedNote = parseEvidenceNote("terminated_at_host=not_exposed");
assert(
  notExposedNote?.[0]?.display === "未到达本机",
  "not_exposed 要翻译为未到达本机",
);
assert(
  parseEvidenceNote("inbound_match=source_tuple")?.[0]?.display ===
    "源 IP+源端口",
  "inbound_match=source_tuple 要翻译",
);
assert(
  parseEvidenceNote("local_port=unknown")?.[0]?.display === "未知",
  "local_port unknown 要翻译",
);
assert(
  classifyDetailLine("扫描：external_ip=203.0.113.10") === "evidence",
  "扫描行要降档",
);
assert(
  classifyDetailLine("External address results: tcp/v4/203.0.113.10:443=reachable") ===
    "evidence",
  "外部地址结果紧凑摘要行要降档",
);
assert(
  classifyDetailLine("证明：") === "evidence",
  "证明标题要降档",
);
assert(
  classifyDetailLine("证伪：") === "evidence",
  "证伪标题要降档",
);
assert(
  classifyDetailLine("未决：") === "evidence",
  "未决标题要降档",
);
assert(
  classifyDetailLine("证据：灯塔 vantage-1 窗口 …") === "evidence",
  "证据行要降档",
);
assert(
  classifyDetailLine("- 命题：tcp/v4/203.0.113.10:443 经 NAT/转发终止在本机") ===
    "plain",
  "命题行保持普通正文",
);
assert(
  classifyDetailLine("Proof:") === "evidence" &&
    classifyDetailLine("Disproof:") === "evidence" &&
    classifyDetailLine("Undecided:") === "evidence" &&
    classifyDetailLine("Evidence: lighthouse vantage-1 …") === "evidence",
  "英文证明/证伪行要降档",
);
assert(
  classifyDetailLine("- Claim: tcp/v4/203.0.113.10:443 terminates on this host") ===
    "plain",
  "英文命题行保持普通正文",
);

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
