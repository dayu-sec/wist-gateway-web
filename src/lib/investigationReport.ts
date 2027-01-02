import { t } from "../i18n";

/**
 * 调查报告的展示整理（只决定「怎么摆」，不改口径）。
 *
 * agentd 的 finding `detail` 是结论 + 证明/证伪 + 观测 + 本机侧判断 + 声明；新报告用换行分段，
 * 老报告是一整行 `；` 分隔。这里把两种都拆成可读的行，让「结论」先出现。
 *
 * 证据行 `note` 在 `exposure.reachability` 等节里是 `key=value; key=value` 机器串，
 * 直接甩进表格没人看；能拆就拆成「中文标签 + 值」的字段，拆不了的原样保留。
 */

/** finding 状态徽标：`ok` / `warn` / `fail` / `unknown` → 中文标签。 */
export function findingStatusLabel(status: string, judged: boolean): string {
  switch (status) {
    case "ok":
      // 证据型题目（`judged=false`）的 `ok` 只表示「看到了/记下了」，不是「正常」。
      return judged ? t("正常", "OK") : t("已记录", "Recorded");
    case "warn":
      return t("警告", "Warning");
    case "fail":
      return t("失败", "Failed");
    case "unknown":
      return t("未知", "Unknown");
    default:
      return status;
  }
}

export type DetailLineKind = "conclusion" | "evidence" | "plain";

/** `detail` 的一行属于哪类：结论行要突出，带标签的观测行降一档，其余按普通正文。 */
export function classifyDetailLine(line: string): DetailLineKind {
  if (line.startsWith("结论：") || line.startsWith("Conclusion:")) {
    return "conclusion";
  }
  if (
    line.startsWith("原因：") ||
    line.startsWith("Reason:") ||
    line.startsWith("观测：") ||
    line.startsWith("Observation:") ||
    line.startsWith("目标：") ||
    line.startsWith("Targets:") ||
    line.startsWith("本机侧判断：") ||
    line.startsWith("Local host analysis:") ||
    line.startsWith("本机入站观测：") ||
    line.startsWith("Local inbound observation:") ||
    line.startsWith("证明：") ||
    line.startsWith("证伪：") ||
    line.startsWith("未决：") ||
    line.startsWith("证据：") ||
    line.startsWith("Proof:") ||
    line.startsWith("Disproof:") ||
    line.startsWith("Undecided:") ||
    line.startsWith("Evidence:") ||
    line.startsWith("扫描：") ||
    line.startsWith("Scan: ") ||
    line.startsWith("外部地址结果：") ||
    line.startsWith("External address results: ") ||
    line.startsWith("声明：") ||
    line.startsWith("Declaration:")
  ) {
    return "evidence";
  }
  return "plain";
}

/** 双语报告取词：英文界面有对应英文版就用英文，否则回退中文原文。 */
export function pickLocalized(
  zh: string,
  en: string | null | undefined,
  english: boolean,
): string {
  if (!english) return zh;
  return en && en.trim() !== "" ? en : zh;
}

/** 双语列表取词（如报告级 `limits` / `limits_en`）。 */
export function pickLocalizedList(
  zh: string[],
  en: string[] | null | undefined,
  english: boolean,
): string[] {
  if (!english || !en || en.length === 0) return zh;
  return en;
}

/** 顶层 `；` 切分（括号内的分号不切）。 */
function splitTopLevelSemicolons(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    if (char === "（" || char === "(") {
      depth += 1;
    } else if ((char === "）" || char === ")") && depth > 0) {
      depth -= 1;
    }
    if (char === "；" && depth === 0) {
      const part = current.trim();
      if (part !== "") parts.push(part);
      current = "";
      continue;
    }
    current += char;
  }
  const tail = current.trim();
  if (tail !== "") parts.push(tail);
  return parts;
}

/** 把 `detail` 拆成展示行：新报告按 `\n`，老报告按顶层 `；`。 */
export function detailLines(detail: string): string[] {
  const trimmed = detail.trim();
  if (trimmed === "") return [];
  if (trimmed.includes("\n")) {
    return trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
  }
  return splitTopLevelSemicolons(trimmed);
}

export interface EvidenceNoteField {
  key: string;
  /** 中文标签（渲染期取词）；未知 key 原样显示。 */
  label: string;
  /** 原始值（机器串语义，保留在 title 提示里）。 */
  value: string;
  /** 展示值（已知枚举翻译成中文）。 */
  display: string;
}

function noteKeyLabel(key: string): string {
  switch (key) {
    case "terminated_at_host":
      return t("TCP 到达本机", "TCP reached host");
    case "inbound_match":
      return t("本机归属依据", "Inbound match basis");
    case "marker_hops":
      return t("信标跳数", "Marker hops");
    case "dscp_cleared":
      return t("DSCP 被改写", "DSCP rewritten");
    case "external_ip":
      return t("外部 IP", "External IP");
    case "external_port":
      return t("外部端口", "External port");
    case "external_kind":
      return t("外部地址类型", "External address kind");
    case "external_sharing":
      return t("共享属性", "Address sharing");
    case "local_port":
      return t("本机端口", "Local port");
    case "port_source":
      return t("端口来源", "Port source");
    case "scan_state":
      return t("扫描状态", "Scan state");
    case "scanned_at":
      return t("扫描时间", "Scanned at");
    case "scan_expires_at":
      return t("扫描缓存过期", "Scan cache expires");
    case "side_effect":
      return t("探测方式", "Probe method");
    case "vantage":
      return t("灯塔", "Lighthouse");
    case "vantage_kind":
      return t("灯塔类型", "Lighthouse kind");
    case "lighthouse_id":
      return t("灯塔 ID", "Lighthouse ID");
    case "observed_source_ip":
      return t("观测源 IP", "Observed source IP");
    case "started_at":
      return t("开始", "Started");
    case "finished_at":
      return t("结束", "Finished");
    case "latency_ms":
      return t("耗时", "Latency");
    case "egress_attribution":
      return t("出口归属", "Egress attribution");
    case "local_listener":
      return t("本机监听", "Local listener");
    case "local_inbound":
      return t("本机入站观测", "Local inbound observation");
    case "inbound_ambiguous":
      return t("入站 SYN 归属", "Inbound SYN attribution");
    case "binding_port":
      return t("验证端口", "Binding port");
    case "binding_outcome":
      return t("路径验证", "Binding outcome");
    case "detail":
      return t("细节", "Detail");
    default:
      return key;
  }
}

function noteValueLabel(key: string, value: string): string {
  switch (key) {
    case "terminated_at_host":
      switch (value) {
        case "unconfirmed":
          return t("未确认", "Unconfirmed");
        case "confirmed":
          return t("已确认", "Confirmed");
        case "not_exposed":
          return t("未到达本机", "Not reaching host");
        default:
          return value;
      }
    case "inbound_match":
      switch (value) {
        case "source_tuple":
          return t("源 IP+源端口", "Source IP + port");
        case "probe_marker":
          return t("探测信标（TTL+DSCP）", "Probe marker (TTL+DSCP)");
        case "legacy":
          return t("时间窗+端口（旧灯塔）", "Time window + port (legacy)");
        default:
          return value;
      }
    case "dscp_cleared":
      if (value === "true") return t("是（退回 TTL）", "Yes (TTL fallback)");
      if (value === "false") return t("否", "No");
      return value;
    case "local_inbound":
      if (value.startsWith("syn_from_")) {
        return t(
          `入站 SYN（来自 ${value.slice("syn_from_".length)}）`,
          `Inbound SYN from ${value.slice("syn_from_".length)}`,
        );
      }
      if (value === "not_observed") return t("未观察到", "Not observed");
      if (value === "unavailable") return t("不可用", "Unavailable");
      return value;
    case "inbound_ambiguous":
      if (value === "true") {
        return t(
          "存在歧义（无法唯一归属）",
          "Ambiguous (cannot be uniquely attributed)",
        );
      }
      if (value === "false") return t("无歧义", "Unambiguous");
      return value;
    case "external_kind":
      switch (value) {
        case "eip":
          return t("弹性公网 IP", "Elastic IP");
        case "wan_ip":
          return t("公网 IP", "WAN IP");
        case "eni_public_ip":
          return t("ENI 公网 IP", "ENI public IP");
        case "nat_public_ip":
          return t("NAT 公网 IP", "NAT public IP");
        case "load_balancer_vip":
          return t("负载均衡 VIP", "Load balancer VIP");
        case "unknown":
          return t("未知", "Unknown");
        default:
          return value;
      }
    case "external_sharing":
      switch (value) {
        case "dedicated":
          return t("独占", "Dedicated");
        case "shared":
          return t("共享", "Shared");
        case "unknown":
          return t("未知", "Unknown");
        default:
          return value;
      }
    case "local_port":
      return value === "unknown" ? t("未知", "Unknown") : value;
    case "port_source":
      switch (value) {
        case "atlas_hint":
          return t("资产提示端口", "Atlas hint");
        case "scan_cache":
          return t("扫描缓存命中", "Scan cache hit");
        case "scan_fresh":
          return t("本次扫描", "Fresh scan");
        default:
          return value;
      }
    case "scan_state":
      switch (value) {
        case "cache_hit":
          return t("缓存命中", "Cache hit");
        case "scanned":
          return t("已扫描", "Scanned");
        case "partial":
          return t("部分完成", "Partial");
        case "failed":
          return t("失败", "Failed");
        default:
          return value;
      }
    case "side_effect":
      return value === "tcp_handshake_only"
        ? t(
            "仅 TCP 连接尝试（成功则握手即关，不发送应用层数据）",
            "TCP connect attempt only (handshake then close; no application data)",
          )
        : value;
    case "vantage_kind":
      if (value === "internet") return t("互联网", "Internet");
      if (value === "internal") return t("内网", "Internal");
      return value;
    case "egress_attribution":
      switch (value) {
        case "direct_interface":
          return t("源 IP 在本机网卡", "Source IP on host interface");
        case "verified_path":
          return t("验证端口挑战成功", "Binding challenge verified");
        case "reachable_but_unauthenticated":
          return t("可访问但非 agentd", "Reachable, not agentd");
        case "egress_only":
          return t("仅出站观测", "Egress observation only");
        default:
          return value;
      }
    case "local_listener":
      switch (value) {
        case "listen_at_scan":
          return t("快照时在监听", "Listening at scan");
        case "not_in_scan":
          return t("快照中未见", "Not in scan");
        case "unscoped":
          return t("未覆盖（非 TCP IPv4）", "Unscoped (non-TCP/IPv4)");
        default:
          return value;
      }
    case "binding_outcome":
      switch (value) {
        case "verified":
          return t("验证成功", "Verified");
        case "timeout":
          return t("超时", "Timed out");
        case "unauthenticated":
          return t("未认证", "Unauthenticated");
        case "unreachable":
          return t("不可访问", "Unreachable");
        default:
          return value;
      }
    case "latency_ms":
      return /^\d+$/.test(value) ? `${value} ms` : value;
    default:
      return value;
  }
}

/**
 * 把 `key=value; key=value` 证据备注拆成字段。
 *
 * 只认「整串都是合法 key=value」的情况：任何一段不是 `^[a-z][a-z0-9_]*=` 就返回 null，
 * 让页面保留原文 —— 不把带分号/等号的普通说明（如 `all；nginx`、命令行）拆坏。
 */
export function parseEvidenceNote(note: string): EvidenceNoteField[] | null {
  const trimmed = note.trim();
  if (trimmed === "" || !trimmed.includes("=")) return null;
  const segments = trimmed
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (segments.length === 0) return null;
  const fields: EvidenceNoteField[] = [];
  for (const segment of segments) {
    const index = segment.indexOf("=");
    if (index <= 0) return null;
    const key = segment.slice(0, index).trim();
    if (!/^[a-z][a-z0-9_]*$/.test(key)) return null;
    const value = segment.slice(index + 1).trim();
    fields.push({
      key,
      label: noteKeyLabel(key),
      value,
      display: noteValueLabel(key, value),
    });
  }
  return fields;
}

export interface ReachabilityFindingView {
  id: string;
  status: string;
  title: string;
  detail: string;
  rows: { label: string; value: string; note: string }[];
}

/**
 * 老版 agentd 的 `exposure.reachability` 报告没有「结论：」行（detail 是一整行观测）。
 * 这里仅对旧形状补一句结论，让页面上仍先看到「看到了什么」；新报告已有结论行时返回 null。
 *
 * 只做展示兜底，不引入新的判定口径：`timeout` 不等于「未暴露」。
 */
export function legacyReachabilityHeadline(
  finding: ReachabilityFindingView,
): string | null {
  if (finding.id !== "exposure.reachability") return null;
  if (
    detailLines(finding.detail).some(
      (line) => line.startsWith("结论：") || line.startsWith("Conclusion:"),
    )
  ) {
    return null;
  }
  if (finding.rows.length === 0) return null;
  const total = finding.rows.length;
  let reachable = 0;
  let timeout = 0;
  let refused = 0;
  for (const row of finding.rows) {
    switch (row.value.trim()) {
      case "reachable":
        reachable += 1;
        break;
      case "timeout":
        timeout += 1;
        break;
      case "refused":
        refused += 1;
        break;
      default:
        break;
    }
  }
  if (reachable === total) {
    return t(
      "本次回连的 {total} 个目标全部可访问。",
      "All {total} targets were reachable from the lighthouse.",
      { total: String(total) },
    );
  }
  if (reachable > 0) {
    return t(
      "{total} 个目标中 {reachable} 个可访问、{rest} 个未建立连接。",
      "{reachable} of {total} targets were reachable; {rest} did not connect.",
      {
        total: String(total),
        reachable: String(reachable),
        rest: String(total - reachable),
      },
    );
  }
  if (timeout === total) {
    const bindingOutcomes = new Set<string>();
    for (const row of finding.rows) {
      for (const field of parseEvidenceNote(row.note) ?? []) {
        if (field.key === "binding_outcome") bindingOutcomes.add(field.value);
      }
    }
    const bindingBlocked =
      bindingOutcomes.has("timeout") || bindingOutcomes.has("unreachable");
    const bindingVerified = bindingOutcomes.has("verified");
    if (bindingBlocked) {
      return t(
        "全部 {total} 个目标均超时，且 agentd 自身验证端口也被挡：更像主机级入向路径不通，而不是单个服务未启动。",
        "All {total} targets timed out and the agentd binding port was blocked too: host-level inbound is more likely than a single stopped service.",
        { total: String(total) },
      );
    }
    if (bindingVerified) {
      return t(
        "全部 {total} 个目标均超时，但验证端口可访问 agentd：更像逐端口过滤。",
        "All {total} targets timed out, but the binding port reached agentd: per-port filtering is more likely.",
        { total: String(total) },
      );
    }
    return t("全部 {total} 个目标均超时。", "All {total} targets timed out.", {
      total: String(total),
    });
  }
  if (refused > 0) {
    return t(
      "{total} 个目标均未建立可访问连接：超时 {timeout} 个、拒绝 {refused} 个。",
      "None of the {total} targets connected: {timeout} timed out, {refused} refused.",
      {
        total: String(total),
        timeout: String(timeout),
        refused: String(refused),
      },
    );
  }
  return t(
    "{total} 个目标均未建立可访问连接。",
    "None of the {total} targets connected.",
    { total: String(total) },
  );
}

/** 可访问性结果的展示文案；不是闭集里的值（如 `tcp / uid 0`）返回 null。 */
export function evidenceOutcomeLabel(value: string): string | null {
  switch (value.trim()) {
    case "reachable":
      return t("可访问", "Reachable");
    case "timeout":
      return t("超时", "Timed out");
    case "refused":
      return t("拒绝", "Refused");
    case "unreachable":
      return t("不可访问", "Unreachable");
    case "unknown":
      return t("未知", "Unknown");
    default:
      return null;
  }
}
