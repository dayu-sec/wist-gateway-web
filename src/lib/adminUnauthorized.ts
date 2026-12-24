import { isConsoleProxyMode } from "../consoleMode";
import { t } from "../i18n";

/**
 * 401 的统一处置文案（页面自己的错误包装也走这里，避免在托管模式下误导用户去「点钥匙按钮」）：
 * - 中心会话失效（代理模式）：回中心重新登录；
 * - 中心托管模式：网关拒绝了平台托管的维护码（或尚未托管），联系管理员到「资源管理」处理；
 * - 直连模式：管理令牌缺失/无效，回登录页重输。
 *
 * 刻意只依赖 `consoleMode` 与 `i18n`（不 import `../api`），这样纯文案测试
 * （如 `approvalError` 的 Node 单测）不会被 `createAdminAuth` / `localStorage` 拖进来。
 */
export function adminUnauthorizedMessage(error: { code?: string | null }): string {
  if (error.code === "center_admin_session_invalid") {
    return t(
      "中心管理会话缺失或失效：请回到中心重新登录后，从网关详情页的「网关控制台」在同一标签页进入。",
      "Center admin session is missing or expired: sign in to center again, then open the gateway console from the gateway detail page in the same tab.",
    );
  }
  if (error.code === "admin_credential_revoked") {
    if (isConsoleProxyMode()) {
      return t(
        "该网关的平台托管维护授权码已被撤销或删除，控制台访问已失效。请联系管理员在中心「资源管理」中为该网关重新录入维护码后再试。",
        "The platform-hosted maintenance code for this gateway has been revoked or deleted, so console access is no longer valid. Ask an administrator to add this gateway's maintenance code again under Resource management, then retry.",
      );
    }
    return t(
      "维护授权码已被撤销或删除，请重新签发维护授权码后再试。",
      "The maintenance code has been revoked or deleted; issue a new one and retry.",
    );
  }
  if (error.code === "admin_credential_expired") {
    if (isConsoleProxyMode()) {
      return t(
        "该网关的平台托管维护授权码已过期，控制台访问已失效。请联系管理员在中心「资源管理」中更新该网关维护码后再试。",
        "The platform-hosted maintenance code for this gateway has expired, so console access is no longer valid. Ask an administrator to update this gateway's maintenance code under Resource management, then retry.",
      );
    }
    return t(
      "维护授权码已过期，请重新签发后再试。",
      "The maintenance code has expired; issue a new one and retry.",
    );
  }
  if (error.code === "admin_credential_unknown") {
    if (isConsoleProxyMode()) {
      return t(
        "网关不认识当前托管的维护授权码（可能已被删除或替换）。请联系管理员在中心「资源管理」中更新该网关维护码后再试。",
        "The gateway does not recognize the currently hosted maintenance code (it may have been deleted or replaced). Ask an administrator to update this gateway's maintenance code under Resource management, then retry.",
      );
    }
    return t(
      "维护授权码无效或已失效，请重新签发后再试。",
      "The maintenance code is invalid or no longer valid; issue a new one and retry.",
    );
  }
  if (isConsoleProxyMode()) {
    return t(
      "网关拒绝了平台托管的维护授权码（可能已失效）：请联系管理员在「资源管理」更新该网关条目后重试。",
      "The gateway rejected the platform-hosted maintenance code (it may have expired): ask an administrator to update this gateway's entry under Resource management, then retry.",
    );
  }
  return t(
    "Admin Token 缺失或无效：请退出后在登录页重新输入管理令牌。",
    "Admin token is missing or invalid: sign out and re-enter the admin token on the login page.",
  );
}
