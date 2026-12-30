/**
 * wist-hub 连接配置的**登录会话级**存储：`{ baseUrl, token }`。
 *
 * 为什么不放 localStorage：令牌只在本次登录有效，关闭标签页 / 退出登录就应失效；
 * 为什么不让每个录入表单各存一份：安装包、知识库、基线库、审批程序共用同一个 Hub，
 * 填一次即可，页面之间切换不用重填。
 *
 * 仍然**只随请求发给网关**（`hub_token` / `hub_base_url`），不写入网关配置与数据库。
 */
export interface HubSessionConfig {
  baseUrl: string;
  token: string;
}

export const HUB_SESSION_CHANGED_EVENT = "warpInsightHubSessionChanged";
/** 页面"未配置就点了解析"时用它请求打开统一配置弹窗。 */
export const HUB_SESSION_CONFIG_OPEN_EVENT = "warpInsightHubSessionOpen";

const STORAGE_KEY = "warpInsightHubSession";

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

function normalize(config: Partial<HubSessionConfig> | null): HubSessionConfig {
  return {
    baseUrl: typeof config?.baseUrl === "string" ? config.baseUrl.trim() : "",
    token: typeof config?.token === "string" ? config.token.trim() : "",
  };
}

export function getHubSessionConfig(): HubSessionConfig {
  if (!hasWindow()) return { baseUrl: "", token: "" };
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { baseUrl: "", token: "" };
    return normalize(JSON.parse(raw) as Partial<HubSessionConfig>);
  } catch {
    return { baseUrl: "", token: "" };
  }
}

export function setHubSessionConfig(next: HubSessionConfig): void {
  const config = normalize(next);
  if (!hasWindow()) return;
  try {
    if (config.baseUrl || config.token) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } else {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // 隐私模式 / 存储被禁用时退化为仅内存（页面内仍可用，刷新后需重填）。
  }
  window.dispatchEvent(new Event(HUB_SESSION_CHANGED_EVENT));
}

export function clearHubSessionConfig(): void {
  setHubSessionConfig({ baseUrl: "", token: "" });
}

/** 请求打开 wist-hub 连接配置弹窗（由 `HubSessionConfig` 监听）。 */
export function requestHubSessionConfigOpen(): void {
  if (!hasWindow()) return;
  window.dispatchEvent(new Event(HUB_SESSION_CONFIG_OPEN_EVENT));
}
