import {
  HUB_SESSION_CHANGED_EVENT,
  HUB_SESSION_CONFIG_OPEN_EVENT,
  clearHubSessionConfig,
  getHubSessionConfig,
  requestHubSessionConfigOpen,
  setHubSessionConfig,
} from "../src/lib/hubSession";
import { clearAdminApiToken, setAdminApiToken } from "../src/api/admin";

// wist-hub 连接配置的会话级存储契约：
//   1. 地址 / 令牌去空白后存进 sessionStorage（不是 localStorage），跨页面读回一致；
//   2. 任何变更广播事件，页面里的 useHubSession 靠它同步；
//   3. 退出登录（clearAdminApiToken）一并清掉，做到“一次登录有效”。

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(`FAIL: ${message}`);
}

const storage = new Map<string, string>();
let events = 0;
let openRequests = 0;
let listenerCount = 0;

const fakeWindow = {
  sessionStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  },
  dispatchEvent: (event: Event) => {
    if (event.type === HUB_SESSION_CHANGED_EVENT) events += 1;
    if (event.type === HUB_SESSION_CONFIG_OPEN_EVENT) openRequests += 1;
    return true;
  },
  addEventListener: (name: string) => {
    if (name === HUB_SESSION_CHANGED_EVENT) listenerCount += 1;
  },
  removeEventListener: () => {},
};

(globalThis as unknown as { window: unknown }).window = fakeWindow;

check(
  JSON.stringify(getHubSessionConfig()) ===
    JSON.stringify({ baseUrl: "", token: "" }),
  "未配置时必须是空配置",
);
check(storage.size === 0, "未配置时不应写 sessionStorage");

setHubSessionConfig({
  baseUrl: "  https://hub.example:19445  ",
  token: "  wcr_session_token  ",
});
check(
  JSON.stringify(getHubSessionConfig()) ===
    JSON.stringify({
      baseUrl: "https://hub.example:19445",
      token: "wcr_session_token",
    }),
  "配置未按去空白后读回",
);
check(storage.size === 1, "配置应写进 sessionStorage（一次登录会话）");
const stored = JSON.parse([...storage.values()][0] ?? "{}") as {
  baseUrl?: string;
  token?: string;
};
check(
  stored.baseUrl === "https://hub.example:19445" &&
    stored.token === "wcr_session_token",
  "sessionStorage 内容不对",
);
check(events === 1, "保存必须广播变更事件");

setHubSessionConfig({ baseUrl: "", token: "wcr_only_token" });
check(
  getHubSessionConfig().baseUrl === "" &&
    getHubSessionConfig().token === "wcr_only_token",
  "只填令牌（地址留空用网关默认）也应可保存",
);

clearHubSessionConfig();
check(
  JSON.stringify(getHubSessionConfig()) ===
    JSON.stringify({ baseUrl: "", token: "" }) && storage.size === 0,
  "清除后必须为空且删掉 sessionStorage",
);

setHubSessionConfig({
  baseUrl: "https://hub.example:19445",
  token: "wcr_session_token",
});
setAdminApiToken("admin-token-under-test");
clearAdminApiToken();
check(
  JSON.stringify(getHubSessionConfig()) ===
    JSON.stringify({ baseUrl: "", token: "" }),
  "退出登录（clearAdminApiToken）必须清掉 Hub 连接",
);

check(listenerCount === 0, "模块本身不应注册全局监听（监听由 hook 负责）");

requestHubSessionConfigOpen();
check(openRequests === 1, "未配置就点解析时必须请求打开配置弹窗");
console.log("hub session contract test passed");
