/**
 * 经中心托管（center 控制台）时的运行态配置。
 *
 * 宿主页面在加载本应用前注入 `window.__WIST_GATEWAY_CONSOLE__`：
 *   - `basePath`：挂载前缀（如 `/gateways/gw-001/console/`），作为路由 basename；
 *   - `apiProxyPrefix`：中心代理前缀（如 `/api/v1/admin/gateways/gw-001/proxy`）；
 *   - `centerTokenStorageKey`：同源时读取中心 admin token 的 sessionStorage key；
 *   - `sections`：只暴露指定的一级分类（`agentd` / `lighthouse` / `node`）；
 *     灯塔独立部署（`wist-light-stack`）用 `["lighthouse"]` 关闭 agentd / 节点页面。
 *
 * 不给配置 = 原有直连模式（本应用独立部署在网关栈里）。
 */
import { NAV_SECTIONS, type NavSection } from "./lib/navigation";

export interface GatewayConsoleConfig {
  basePath?: string;
  apiProxyPrefix?: string;
  centerTokenStorageKey?: string;
  /** 返回中心（网关详情页）的路径；缺省按 `/gateways/<id>` 推导。 */
  centerReturnPath?: string;
  /** 可用的一级分类（缺省/空/无合法项 = 全部三类）。 */
  sections?: string[];
}

declare global {
  interface Window {
    __WIST_GATEWAY_CONSOLE__?: GatewayConsoleConfig;
  }
}

function rawConfig(): GatewayConsoleConfig {
  if (typeof window === "undefined") return {};
  const injected = window.__WIST_GATEWAY_CONSOLE__ ?? {};
  const pathname = window.location?.pathname;
  // 显式注入与路径推导是叠加关系，不是互斥：静态部署的默认 `console-config.js` 会注入 `{}`，
  // 空对象不能被当成「已显式配置」而阻止 `/gateways/<id>/console` 的代理前缀推导。
  const match =
    typeof pathname === "string"
      ? /^\/gateways\/([^/]+)\/console(?:\/|$)/.exec(pathname)
      : null;
  const derived: GatewayConsoleConfig = match
    ? {
        basePath: `/gateways/${match[1]}/console/`,
        apiProxyPrefix: `/api/v1/admin/gateways/${encodeURIComponent(
          decodeURIComponent(match[1]),
        )}/proxy`,
      }
    : {};
  return { ...derived, ...injected };
}

/** 挂载前缀（去掉尾部斜杠）；未配置 / 根路径返回 `undefined`。 */
export function consoleBasePath(): string | undefined {
  const base = rawConfig().basePath?.trim();
  if (!base || base === "/") return undefined;
  const normalized = base.startsWith("/") ? base : `/${base}`;
  return normalized.replace(/\/+$/, "") || undefined;
}

/** 是否以「经中心代理」模式运行。 */
export function isConsoleProxyMode(): boolean {
  return Boolean(rawConfig().apiProxyPrefix?.trim());
}

/**
 * 本节点的可用一级分类（按 `agentd → 灯塔 → 节点` 固定顺序）。
 * 未配置 / 全不合法时返回全部三类；配置了合法子集时只保留该子集。
 */
export function consoleSections(): NavSection[] {
  const configured = rawConfig().sections;
  if (!Array.isArray(configured)) return [...NAV_SECTIONS];
  const allowed = configured.filter((section): section is NavSection =>
    (NAV_SECTIONS as readonly string[]).includes(section),
  );
  if (allowed.length === 0) return [...NAV_SECTIONS];
  return NAV_SECTIONS.filter((section) => allowed.includes(section));
}

/** 把 `/api/...` 映射到中心代理前缀；非代理模式 / 非 `/api/` 路径原样返回。 */
export function resolveApiPath(path: string): string {
  const prefix = rawConfig().apiProxyPrefix?.trim().replace(/\/+$/, "");
  if (!prefix || !path.startsWith("/api/")) return path;
  return `${prefix}${path}`;
}

/** 控制台当前对应的网关 id（按 `/gateways/<id>/console/...` 或注入的代理前缀推导）。 */
export function consoleGatewayId(): string | null {
  if (typeof window === "undefined") return null;
  const pathname = window.location?.pathname;
  if (typeof pathname === "string") {
    const match = /^\/gateways\/([^/]+)\/console(?:\/|$)/.exec(pathname);
    if (match) return decodeURIComponent(match[1]);
  }
  const prefix = rawConfig().apiProxyPrefix?.trim();
  if (prefix) {
    const match = /\/gateways\/([^/]+)\/proxy(?:\/|$)/.exec(prefix);
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

/** 返回中心网关详情页的路径（非中心托管模式返回 null）。 */
export function centerReturnPath(): string | null {
  const configured = rawConfig().centerReturnPath?.trim();
  if (configured) return configured;
  const gatewayId = consoleGatewayId();
  return gatewayId
    ? `/gateways/${encodeURIComponent(gatewayId)}`
    : null;
}

/** 同源时取中心 admin token（本应用不持久化它）。 */
export function centerAdminToken(): string | null {
  if (typeof window === "undefined") return null;
  const key =
    rawConfig().centerTokenStorageKey?.trim() || "warpInsightCenterApiToken";
  try {
    const token = window.sessionStorage.getItem(key);
    return token && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}
