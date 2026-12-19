import { ApiError } from "../api";
import { t } from "../i18n";

/**
 * 本页只承载「Agent 升级」这一种任务 —— **不做任务类型选择**。
 *
 * 引擎（模型 `Control.Rollout`）本是通用的「分阶段灰度铺任务」，但页面对操作者只呈现这一种
 * 具体任务：固定 `action = upgrade`。将来日志清理、数据备份等各是一片独立的页（同一引擎、
 * 不同参数），不在这里变成下拉项。
 */
export const UPGRADE_ACTION = "upgrade";

/** 读取列表 / 安装包失败时的提示（口径与安装包设置页一致）。 */
export function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return t(
        "Admin Token 缺失或无效：请在右上角点钥匙按钮，粘贴 Admin Token 后点击“应用”。",
        "Admin Token missing or invalid: click the key button in the top bar, paste the Admin Token and click “Apply”.",
      );
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (error.status === 404)
      return t(
        "网关没有这个接口（HTTP 404）：正在运行的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
        "The gateway has no such endpoint (HTTP 404): the running gateway is likely an old build. Rebuild and restart the gateway, then retry.",
      );
    return error.detail
      ? t(
          "网关返回 HTTP {status}：{detail}",
          "Gateway returned HTTP {status}: {detail}",
          {
            status: error.status,
            detail: error.detail,
          },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "Gateway returned HTTP {status}; check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Load failed: the response does not match the current contract. Check the gateway and frontend versions.",
  );
}

/** 创建失败时的提示：网关对每种 400 都有明确原因，优先透出正文。 */
export function createErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return t(
        "Admin Token 缺失或无效：请在右上角点钥匙按钮，粘贴 Admin Token 后点击“应用”。",
        "Admin Token missing or invalid: click the key button in the top bar, paste the Admin Token and click “Apply”.",
      );
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (error.status === 404)
      return t(
        "网关没有这个接口（HTTP 404）：正在运行的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
        "The gateway has no such endpoint (HTTP 404): the running gateway is likely an old build. Rebuild and restart the gateway, then retry.",
      );
    if (error.detail)
      return t(
        "创建失败（HTTP {status}）：{detail}",
        "Create failed (HTTP {status}): {detail}",
        {
          status: error.status,
          detail: error.detail,
        },
      );
    return t(
      "创建失败（HTTP {status}），请检查网关日志。",
      "Create failed (HTTP {status}); check the gateway logs.",
      { status: error.status },
    );
  }
  return t(
    "创建失败：响应不符合当前契约，请检查网关与前端版本。",
    "Create failed: the response does not match the current contract. Check the gateway and frontend versions.",
  );
}
