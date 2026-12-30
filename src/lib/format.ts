/**
 * 指标页通用格式化与阈值判定。
 *
 * 约定：
 * - 缺失值统一渲染为 "—"，绝不用 0 或空白冒充实测数据；
 * - 未知量纲的数值一律不做猜测性换算。
 *
 * 文案：这里是**纯函数**，但返回值会直接进界面（时长单位、分级说法、万/亿量级），
 * 所以文案在函数体内取（`t()` 在调用那一刻求值）——调用点都在渲染期，切语言会重新求值。
 * 量级缩写（万/亿 ↔ K/M）两边的**阈值都不同**，不只是换后缀，故这类分支用
 * 共享包的 `isEnglish()`（见 `@dayu-sec/wist-web-core/i18n` 的说明）。
 */

import { isEnglish } from "@dayu-sec/wist-web-core/i18n";
import { t, dateLocale } from "../i18n";

export const EMPTY = "—";

export function formatKiB(kb?: number | null): string {
  if (kb === undefined || kb === null || !Number.isFinite(kb)) return EMPTY;
  const bytes = kb * 1024;
  const units: [number, string][] = [
    [1024 ** 4, "TB"],
    [1024 ** 3, "GB"],
    [1024 ** 2, "MB"],
    [1024, "KB"],
  ];
  for (const [scale, unit] of units) {
    if (Math.abs(bytes) >= scale) {
      const value = bytes / scale;
      return `${value.toFixed(value >= 100 ? 0 : 1)} ${unit}`;
    }
  }
  return `${bytes.toFixed(0)} B`;
}

export function formatPercent(
  value?: number | null,
  digits = 1,
): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return EMPTY;
  }
  return `${value.toFixed(digits)}%`;
}

export function formatNumber(value?: number | null, digits = 2): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return EMPTY;
  }
  return value.toFixed(digits);
}

/** 秒 → 人类可读时长，保留两级单位。 */
export function formatUptime(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) {
    return EMPTY;
  }
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return t("{d} 天 {h} 小时", "{d}d {h}h", { d: days, h: hours });
  if (hours > 0)
    return t("{h} 小时 {m} 分钟", "{h}h {m}m", { h: hours, m: minutes });
  if (minutes > 0) return t("{m} 分钟", "{m}m", { m: minutes });
  return t("{s} 秒", "{s}s", { s: total });
}

/**
 * 秒 → 相对时间描述（"3 天前"）。
 * 用于上报延迟：比"5456 分钟"这种原始数字更好读。
 */
export function formatRelativeSeconds(seconds?: number | null): {
  text: string;
  seconds: number | null;
} {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) {
    return { text: EMPTY, seconds: null };
  }
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return { text: t("{s} 秒", "{s}s", { s }), seconds: s };
  if (s < 3600)
    return {
      text: t("{m} 分钟", "{m}m", { m: Math.floor(s / 60) }),
      seconds: s,
    };
  if (s < 86400) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return {
      text:
        m > 0
          ? t("{h} 小时 {m} 分", "{h}h {m}m", { h, m })
          : t("{h} 小时", "{h}h", { h }),
      seconds: s,
    };
  }
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  return {
    text:
      h > 0
        ? t("{d} 天 {h} 小时", "{d}d {h}h", { d, h })
        : t("{d} 天", "{d}d", { d }),
    seconds: s,
  };
}

export type Severity = "ok" | "warn" | "crit" | "unknown";

/** 百分比型指标（内存/磁盘使用率）的分级阈值。 */
export function severityForUsage(percent?: number | null): Severity {
  if (percent === undefined || percent === null || !Number.isFinite(percent)) {
    return "unknown";
  }
  if (percent >= 90) return "crit";
  if (percent >= 75) return "warn";
  return "ok";
}

/** 1 分钟负载分级：按逻辑核数归一（缺核数时以 8 核为保守基准）。 */
export function severityForLoad(load?: number | null, cores = 8): Severity {
  if (load === undefined || load === null || !Number.isFinite(load)) {
    return "unknown";
  }
  const ratio = load / Math.max(1, cores);
  if (ratio >= 1) return "crit";
  if (ratio >= 0.7) return "warn";
  return "ok";
}

/**
 * 分级说法表。
 *
 * 本仓约定：`t()` 必须**渲染期**求值，模块顶层常量里不能直接写 `t(...)`（只求值一次，切语言不变）。
 * 故这里做成**取值器**表：每次属性访问（`SEVERITY_LABEL[row.severity]`，调用方都在渲染期）才求值，
 * 切语言重新渲染读到的就是新语言；文案本体在下面的 `severityLabel()`（函数形态，新代码直接用）。
 */
export const SEVERITY_LABEL: Record<Severity, string> = {
  get ok() {
    return severityLabel("ok");
  },
  get warn() {
    return severityLabel("warn");
  },
  get crit() {
    return severityLabel("crit");
  },
  get unknown() {
    return severityLabel("unknown");
  },
};

/** 分级说法（函数形态；渲染期调用）。 */
export function severityLabel(severity: Severity): string {
  switch (severity) {
    case "ok":
      return t("正常", "Normal");
    case "warn":
      return t("偏高", "Elevated");
    case "crit":
      return t("危急", "Critical");
    default:
      return t("无数据", "No data");
  }
}

/** 序列最后一点的取值，用于卡片上展示"当前值"。 */
export function lastValue(
  points?: [number, number][] | null,
): number | undefined {
  if (!points || points.length === 0) return undefined;
  return points[points.length - 1][1];
}

/** 速率（e/s）：小于 10 保留两位，避免 0.29 被压成 0.3。 */
export function formatRate(value?: number | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return EMPTY;
  }
  if (value === 0) return "0 e/s";
  if (Math.abs(value) < 10) return value.toFixed(2) + " e/s";
  if (Math.abs(value) < 10_000) {
    return value.toLocaleString(dateLocale(), { maximumFractionDigits: 1 }) + " e/s";
  }
  return (value / 1000).toFixed(1) + "K e/s";
}

/**
 * 累计计数：按中文习惯用「万 / 亿」分级，而不是 K/M。
 * 运维界面上 12.7 万 比 127.2K 更容易一眼读出量级。
 *
 * 英文没有「万 / 亿」这两个量级，**换的不只是后缀**（阈值也得跟着换），故按语言分叉：
 * 英文走 K / M / B。
 */
export function formatCount(value?: number | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return EMPTY;
  }
  const abs = Math.abs(value);
  if (abs < 10_000) {
    return value.toLocaleString(dateLocale(), { maximumFractionDigits: 0 });
  }
  if (isEnglish()) {
    if (abs < 1_000_000) return (value / 1_000).toFixed(1) + "K";
    if (abs < 1_000_000_000) return (value / 1_000_000).toFixed(2) + "M";
    return (value / 1_000_000_000).toFixed(2) + "B";
  }
  if (abs < 100_000_000) return (value / 10_000).toFixed(1) + " 万";
  return (value / 100_000_000).toFixed(2) + " 亿";
}

/** 占比：用于「未落存储占入流比例」这类判断。 */
export function formatShare(part: number, whole: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) {
    return EMPTY;
  }
  const percent = (part / whole) * 100;
  if (percent > 0 && percent < 0.01) return "<0.01%";
  return percent.toFixed(2) + "%";
}

/**
 * 坐标轴标签专用的紧凑数值：不带单位、按量级缩写。
 * 轴宽有限，带千分位和 "e/s" 的长标签会被画布左边缘裁掉。
 *
 * 与 `formatCount` 同理：中文按「万 / 亿」，英文按 K / M / B（阈值不同，不只是后缀）。
 */
export function formatAxis(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (isEnglish()) {
    if (abs >= 1_000_000_000) return (value / 1_000_000_000).toFixed(1) + "B";
    if (abs >= 1_000_000) return (value / 1_000_000).toFixed(1) + "M";
    if (abs >= 1000) return (value / 1000).toFixed(1) + "k";
    if (abs < 10) return value.toFixed(2);
    return value.toFixed(0);
  }
  if (abs >= 100_000_000) return (value / 100_000_000).toFixed(1) + "亿";
  if (abs >= 10_000) {
    // 三位数以上的「万」不再留小数 —— "1000.0万" 读起来很别扭。
    const wan = value / 10_000;
    return (Math.abs(wan) >= 100 ? wan.toFixed(0) : wan.toFixed(1)) + "万";
  }
  if (abs >= 1000) return (value / 1000).toFixed(1) + "k";
  if (abs < 10) return value.toFixed(2);
  return value.toFixed(0);
}

/**
 * RFC3339 时刻 → 本地时间 `YYYY-MM-DD HH:mm:ss`。
 *
 * 解析不了就原样透出（别把服务端给的时刻吞成空）；空值显示 "—"。
 */
export function formatLocalDateTime(value?: string | null): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
}

/** 采样时刻（unix 秒）→ 本地时钟 "HH:MM:SS"。 */
export function formatClock(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) {
    return EMPTY;
  }
  return new Date(seconds * 1000).toLocaleTimeString(dateLocale(), {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/**
 * RFC3339 时刻 → 「月/日 时:分」。
 *
 * 总览页的列表里出现过三份各写一遍的 `Intl.DateTimeFormat`（卡片、异常卡、表格），
 * 格式一改就要改三处 —— 收在这里，列表类组件统一用它。**不带年份**：总览看的是
 * 「最近」，跨年的老机器在别处（Agent 列表 / 主机详情）能看到完整时间。
 */
export function formatDateTimeShort(value?: string | null): string {
  if (!value) return EMPTY;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return EMPTY;
  return new Intl.DateTimeFormat(dateLocale(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
}

/**
 * 网卡地址的展示摘要。
 *
 * `ip_addresses` 是注册表里的**原样**记录（agentd 报什么存什么，形如 `en0 192.168.3.178/24`）。
 * 一台多网卡主机一次就能报十几条 —— 大量每卡一条的 IPv6 链路本地（`fe80::`），外加
 * `bridge*` / `utun*` / `llw*` / `awdl*` 这类虚拟网卡。全量铺进表格既读不出重点，又把一行撑爆。
 *
 * 这里只在**展示层**挑出一个「主地址」，并把完整清单留给 tooltip：不改契约、不丢数据。
 * 采集侧（agentd 的 `local_ip_addresses`）现在也会在**源头**滤掉同样的噪声；这里的过滤是
 * **展示层兜底**（老数据 / 旧版本 agent 已经存进注册表的记录）。
 */
export interface AddressSummary {
  /** 挑选出的主地址（不带网卡名/掩码）；没有可用地址时为 null。 */
  primary: string | null;
  /** 除主地址外，仍值得展示的地址条数。 */
  others: number;
  /** 展示清单的换行拼接（含主地址），供 `title` 提示用；无数据时为空串。 */
  full: string;
}

interface ParsedAddress {
  iface: string;
  address: string;
  raw: string;
}

/** 一条记录形如 `<iface> <addr>/<prefix>`；容忍缺网卡名（纯地址）与含空格的多段网卡名。 */
function parseAddressEntry(entry: string): ParsedAddress {
  const raw = entry.trim();
  const tokens = raw.split(/\s+/).filter((token) => token.length > 0);
  // 地址取**最后一段**：网卡名可能带空格，地址（host/prefix）不会。
  const spec = tokens.length > 1 ? tokens[tokens.length - 1] : raw;
  const iface = tokens.length > 1 ? tokens.slice(0, -1).join(" ") : "";
  return { iface, address: spec.split("/")[0], raw };
}

/**
 * 对运维没有信息量的地址：回环、IPv6 链路本地（`fe80::/10`，每张网卡一条）、未指定、IPv4 自分配。
 *
 * 口径与采集侧 agentd 的 `is_meaningless_address` 对齐（都用完整地址段判断，不是只认 `fe80:`）——
 * 这里只是兜底老数据；新数据在采集侧已经过滤过了。
 */
function isNoise(address: string): boolean {
  const lower = address.toLowerCase();
  if (lower.includes(":")) {
    if (lower === "::" || lower === "::1") return true;
    // fe80::/10：首个 hextet 落在 fe80–febf。
    return /^fe[89ab][0-9a-f]:/.test(lower);
  }
  if (lower === "0.0.0.0") return true;
  return lower.startsWith("127.") || lower.startsWith("169.254.");
}

/** 物理网卡（`en0` / `eth0` / `wlan0`…）优先于虚拟网卡（`bridge*` / `utun*` / `docker*`…）。 */
function isPhysicalInterface(iface: string): boolean {
  return /^(en|eth|wl|wlan|ens|enp|eno|em)\d/i.test(iface);
}

/** 越小越优先：先物理网卡、再虚拟网卡；同类里先 IPv4、再 IPv6。 */
function addressRank(parsed: ParsedAddress): number {
  const virtual = isPhysicalInterface(parsed.iface) ? 0 : 1;
  const isV6 = parsed.address.includes(":") ? 1 : 0;
  return virtual * 2 + isV6;
}

export function summarizeAddresses(entries: string[]): AddressSummary {
  const parsed = entries
    .map(parseAddressEntry)
    .filter((item) => item.address.length > 0);
  const usable = parsed.filter((item) => !isNoise(item.address));
  // 全被过滤（例如只剩链路本地）时回退到原始条目，别把「有数据」显示成空。
  const shown = (usable.length > 0 ? usable : parsed).sort(
    (left, right) => addressRank(left) - addressRank(right),
  );
  if (shown.length === 0) {
    return { primary: null, others: 0, full: "" };
  }
  return {
    primary: shown[0].address,
    others: shown.length - 1,
    full: shown.map((item) => item.raw).join("\n"),
  };
}
