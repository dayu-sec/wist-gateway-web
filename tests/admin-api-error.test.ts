import { ApiError } from "../src/api/admin";
import { adminApiErrorMessage } from "../src/components/adminApiError";
import {
  nextStickyQueryError,
  visibleQueryError,
} from "../src/lib/queryError";

// 契约测试：管理接口读取失败的**文案**（`adminApiErrorMessage`）。
//
// 为什么单测这几行字符串：这三个页面（Agent 总览 / 主机指标 / 安装 Agent）以前把任何取数失败
// 一律说成「请确认 warp-insight-admin 已启动」，而服务端**已经返回了能照着做的正文**。
// 2026-10-01 真踩到：装 Agent 报「请确认服务已启动」，实际是管理面没录入安装包。
// 所以这里钉住的核心是一条：**服务端正文必须透出来，通用话只能兜底**。

let passed = 0;

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(`FAIL: ${message}`);
  passed += 1;
}

// ① 服务端给了正文 → 必须原样透出（这是本模块存在的理由）
const withText = adminApiErrorMessage(
  new ApiError(500, "/api/v1/agent/install-code", {
    detail:
      "failed to issue install code: 没有可用的 agent 安装包：管理面未录入来源，或录入的副本已不在",
  }),
);
check(
  withText.includes("没有可用的 agent 安装包"),
  `500 的正文必须透出来（否则运维去查一个不存在的问题）：${withText}`,
);
check(
  withText.includes("HTTP 500"),
  `透出正文时也要带上状态码：${withText}`,
);
check(
  !withText.includes("已启动"),
  `有正文时不该再吐"服务没启动"这类猜测：${withText}`,
);

// ② 正文是管理面的 {code,message} JSON → 只取 message，别把 JSON 摊到页面上
const withJson = adminApiErrorMessage(
  new ApiError(422, "/x", {
    detail: '{"code":"package_source_unavailable","message":"来源拉不到"}',
  }),
);
check(
  withJson.includes("来源拉不到") && !withJson.includes("{"),
  `JSON 正文要解出 message、不摊括号：${withJson}`,
);

// ③ 截断的 JSON（ApiError.detail 只留 300 字符）→ 当纯文本用，不能因此丢掉内容
const truncatedJson = adminApiErrorMessage(
  new ApiError(500, "/x", { detail: '{"code":"boom","message":"前半段被截' }),
);
check(
  truncatedJson.includes("boom") || truncatedJson.includes("前半段被截"),
  `截断的 JSON 也要把已有内容透出来：${truncatedJson}`,
);

// ④ 空正文 5xx → 这才该说"请求很可能没到网关"（含 proxy 线索）
const emptyBody = adminApiErrorMessage(new ApiError(502, "/x"));
check(
  emptyBody.includes("网关没有应答") && emptyBody.includes("WARP_INSIGHT_WEB_PROXY_TARGET"),
  `空正文 5xx 要说"没应答"并给 proxy 线索：${emptyBody}`,
);

// ⑤ 401 / 404 有各自更准的话，不能被通用分支吞掉
const unauthorized = adminApiErrorMessage(new ApiError(401, "/x"));
check(
  unauthorized.includes("Admin Token") && unauthorized.includes("登录页"),
  `401 要指向 Admin Token / 登录页：${unauthorized}`,
);
// 代理模式下中心会话 401 要明确指向中心重新登录，不能误导去改维护码。
const centerSession = adminApiErrorMessage(
  new ApiError(401, "/x", { code: "center_admin_session_invalid" }),
);
check(
  centerSession.includes("中心") && centerSession.includes("登录"),
  `center_admin_session_invalid 要指向中心重新登录：${centerSession}`,
);
check(
  !centerSession.includes("维护授权码"),
  `中心会话失效不应提示改维护授权码：${centerSession}`,
);
const directRoleDenied = adminApiErrorMessage(
  new ApiError(403, "/x", { code: "admin_role_required" }),
);
check(
  directRoleDenied.includes("当前管理令牌") &&
    !directRoleDenied.includes("平台托管"),
  `直连模式 403 不应说成平台托管的维护码：${directRoleDenied}`,
);
const notFound = adminApiErrorMessage(new ApiError(404, "/x"));
check(
  notFound.includes("旧构建"),
  `404 要提示网关很可能是旧构建：${notFound}`,
);

// ⑤b 中心托管模式：网关 401 / 缺托管码要指向管理员去「资源管理」处理，不叫用户重输维护码。
(globalThis as unknown as { window: unknown }).window = {
  __WIST_GATEWAY_CONSOLE__: { apiProxyPrefix: "/api/v1/admin/gateways/gw-1/proxy" },
};
const proxyGateway401 = adminApiErrorMessage(
  new ApiError(401, "/x", { code: "invalid_admin_bearer_token" }),
);
check(
  proxyGateway401.includes("资源管理") && proxyGateway401.includes("管理员"),
  `托管模式网关 401 要引导联系管理员到资源管理更新：${proxyGateway401}`,
);
check(
  !proxyGateway401.includes("登录页"),
  `托管模式网关 401 不应让用户回登录页重输维护码：${proxyGateway401}`,
);
const proxyRequiresCode = adminApiErrorMessage(
  new ApiError(400, "/x", { code: "gateway_proxy_maintenance_code_required" }),
);
check(
  proxyRequiresCode.includes("尚未托管") && proxyRequiresCode.includes("资源管理"),
  `未托管维护码时要提示管理员在资源管理录入：${proxyRequiresCode}`,
);
// 维护码被撤销/删除或过期：必须明确说“已撤销/已过期”并指向资源管理，
// 不能被笼统的“认证失败/限流”盖住。
for (const [code, expected] of [
  ["admin_credential_revoked", "撤销"],
  ["admin_credential_expired", "过期"],
  ["admin_credential_unknown", "不认识"],
] as const) {
  const message = adminApiErrorMessage(new ApiError(401, "/x", { code }));
  check(
    message.includes(expected) &&
      message.includes("资源管理") &&
      !message.includes("认证失败次数过多"),
    `${code} 要给出具体的维护码状态与资源管理入口：${message}`,
  );
}
const proxyRoleDenied = adminApiErrorMessage(
  new ApiError(403, "/x", { code: "admin_role_required" }),
);
check(
  proxyRoleDenied.includes("平台托管"),
  `托管模式 403 要说明平台托管维护码权限不足：${proxyRoleDenied}`,
);

// ⑤c 中心托管模式：代理等待网关回执超时（中心 504 gateway_proxy_timeout）要给出可操作指引，
// 不能把 504 说成“网关没有应答”这种无信息量提示。
const proxyTimeout = adminApiErrorMessage(
  new ApiError(504, "/x", { code: "gateway_proxy_timeout" }),
);
check(
  proxyTimeout.includes("超时") &&
    proxyTimeout.includes("gwlinkd") &&
    proxyTimeout.includes("gateway_proxy"),
  `代理超时要指向 gwlinkd 与 [gateway_proxy] 配置：${proxyTimeout}`,
);

// ⑤d 轮询查询的错误要能跨“下一次拉取”保留：失败记录 → pending 期间仍可见 → 成功才清掉。
const failed = new Error("gateway_proxy_timeout");
const sticky = nextStickyQueryError(null, {
  isError: true,
  isSuccess: false,
  error: failed,
});
check(sticky === failed, "失败时要记录错误对象");
const pending = nextStickyQueryError(sticky, {
  isError: false,
  isSuccess: false,
  error: null,
});
check(pending === failed, "后台重拉（pending）期间要保留上一次错误，不能清成 loading");
check(
  visibleQueryError(pending, { isError: false, isSuccess: false, error: null }) ===
    failed,
  "pending 期间可见错误应沿用粘性错误",
);
check(
  nextStickyQueryError(sticky, {
    isError: false,
    isSuccess: true,
    error: null,
  }) === null,
  "成功后才清掉粘性错误",
);
check(
  visibleQueryError(sticky, { isError: false, isSuccess: true, error: null }) ===
    null,
  "成功渲染时要立刻隐藏旧错误",
);
check(
  nextStickyQueryError(null, {
    isError: true,
    isSuccess: false,
    error: undefined,
  }) instanceof Error,
  "失败但缺 error 对象时要有占位错误，避免空横幅",
);

// ⑥ 不是 ApiError（响应形状都不对）→ 指向版本不符，而不是"服务没启动"
const shape = adminApiErrorMessage(new Error("boom"));
check(
  shape.includes("契约") && shape.includes("版本"),
  `非 ApiError 要指向前后端版本：${shape}`,
);

// ⑦ 空 detail（undefined / 空白）等同于"没有正文"
check(
  adminApiErrorMessage(new ApiError(500, "/x", { detail: "   " })).includes("网关没有应答"),
  "空白正文要按「没有正文」处理",
);

console.log(`admin-api-error contract test passed (${passed} checks)`);
