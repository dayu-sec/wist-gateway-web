import { adminUnauthorizedMessage } from "./adminApiError";
import { ApiError, isRateLimitedError } from "../api";
import { RateLimitNotice } from "./RateLimitNotice";
import { t } from "../i18n";
import styles from "./SubsystemAgentPackages.module.css";

export type ResolveSource = "github" | "cos" | "hub";

export {
  parseHubResolveInput,
  type ParsedHubResolveInput,
} from "../lib/hubSource";

/**
 * 安装包两个页面（安装包管理 / 安装包录入）共用的提示与时间格式。
 *
 * 放在这里而不是各写一份：两页读的是同一批端点，401 / 404 / 429 的处置必须逐字一致 ——
 * 否则同一故障在两页会给出不同的话，操作者会以为是两个不同的问题。
 */

/** 读取失败时的提示（设置与包目录共用）。 */
export function packageLoadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    // 404 特指「路由不存在」：网关进程在应答（否则会是网络错误），只是没有这个接口，
    // 绝大多数情况是在跑旧构建的 gateway，而不是服务未启动。
    if (error.status === 404)
      return t(
        "网关没有这个接口（HTTP 404）：正在运行的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
        "The gateway has no such endpoint (HTTP 404): the running gateway is most likely an old build. Rebuild and restart the gateway, then retry.",
      );
    return error.detail
      ? t(
          "网关返回 HTTP {status}：{detail}",
          "The gateway returned HTTP {status}: {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "The gateway returned HTTP {status}. Check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Read failed: the response does not match the current contract. Check the gateway and frontend versions.",
  );
}

/** 录入失败时的提示（400 = 地址/摘要不合规，或摘要与来源内容不符；502 = 来源拉不到）。 */
export function packageAddErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (error.status === 404)
      return t(
        "网关没有这个接口（HTTP 404）：正在运行的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
        "The gateway has no such endpoint (HTTP 404): the running gateway is most likely an old build. Rebuild and restart the gateway, then retry.",
      );
    // 后端已把具体原因写在正文里，优先透出它，操作者才知道该改哪里。
    if (error.detail)
      return t(
        "添加失败（HTTP {status}）：{detail}",
        "Add failed (HTTP {status}): {detail}",
        { status: error.status, detail: error.detail },
      );
    if (error.status === 400)
      return t(
        "地址或摘要不符合要求：地址必须是 https:// 链接或本机绝对路径；摘要必须是 64 位十六进制（可带 sha256: 前缀）。",
        "The address or digest is not acceptable: the address must be an https:// link or an absolute local path, and the digest must be 64 hex characters (a sha256: prefix is allowed).",
      );
    return t(
      "网关返回 HTTP {status}，请检查网关日志。",
      "The gateway returned HTTP {status}. Check the gateway logs.",
      { status: error.status },
    );
  }
  return t(
    "添加失败：响应不符合当前契约，请检查网关与前端版本。",
    "Add failed: the response does not match the current contract. Check the gateway and frontend versions.",
  );
}

/**
 * 解析失败（GitHub Release / COS 路径）的提示。
 *
 * 与「提交失败」分开：解析是**读远端**，502 多半是路径 / 桶权限 / region 的问题，而不是
 * 表单字段不合法；把「添加失败」套在解析上会让操作者去改字段，方向就错了。
 */
export function resolveSourceErrorMessage(
  error: unknown,
  source: ResolveSource,
): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (error.status === 404)
      return t(
        "网关没有这个接口（HTTP 404）：正在运行的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
        "The gateway has no such endpoint (HTTP 404): the running gateway is most likely an old build. Rebuild and restart the gateway, then retry.",
      );
    if (error.status === 502) {
      if (source === "hub") {
        return t(
          "网关拉取 wist-hub 失败（HTTP 502）：确认组件/版本写对、wist-hub 地址可访问且 [hub] 的 token 有效；网关日志里有具体原因。",
          "The gateway could not fetch from wist-hub (HTTP 502): check the component/version, that the wist-hub address is reachable and the [hub] token is valid; the gateway log has the reason.",
        );
      }
      return source === "cos"
        ? t(
            "网关拉取 COS 失败（HTTP 502）：确认桶 / 组件 / 版本写对、对象是公有读，且上传时带了 sha256 元数据；网关日志里有尝试过的 region 与具体原因。",
            "The gateway could not fetch from COS (HTTP 502): check the bucket/component/version, that the objects are public-read and carry the sha256 metadata; the gateway log records the regions tried and the reason.",
          )
        : t(
            "网关拉取 GitHub Release 失败（HTTP 502）：确认 release 地址、网络与（私有仓时的）token；网关日志里有具体原因。",
            "The gateway could not fetch the GitHub release (HTTP 502): check the release URL, network access, and (for private repos) the token; the gateway log has the reason.",
          );
    }
    if (error.status === 504) {
      if (source === "hub") {
        return t(
          "网关解析超时（HTTP 504）：wist-hub 在超时内没有返回，请检查网关到 Hub 的网络后重试。",
          "The resolve timed out (HTTP 504): wist-hub did not answer in time. Check the gateway-to-hub network and retry.",
        );
      }
      return source === "cos"
        ? t(
            "网关解析超时（HTTP 504）：COS 的 region 探测在 60 秒内没有命中。确认桶 / 组件 / 版本正确；若能确定 region，可在网关环境里设 WIST_GATEWAY_COS_REGION 直接指定，省掉逐个探测。",
            "The resolve timed out (HTTP 504): COS region probing did not hit within 60 seconds. Check the bucket/component/version; if the region is known, set WIST_GATEWAY_COS_REGION on the gateway to skip probing.",
          )
        : t(
            "网关解析超时（HTTP 504）：远端在超时内没有返回，请检查网关网络后重试。",
            "The resolve timed out (HTTP 504): the remote did not answer in time. Check the gateway's network and retry.",
          );
    }
    if (error.status === 400 && source === "hub") {
      return error.detail
        ? t(
            "解析失败（HTTP 400）：{detail}",
            "Resolve failed (HTTP 400): {detail}",
            { detail: error.detail },
          )
        : t(
            "wist-hub 未配置或组件名不合法：请检查网关 [hub] 配置与输入的组件名。",
            "wist-hub is not configured or the component name is invalid: check the gateway [hub] config and the component input.",
          );
    }
    if (error.status === 400)
      return t(
        "解析地址不符合要求：请检查输入的地址 / 路径格式。",
        "The resolve input is not acceptable: check the address or path format.",
      );
    return error.detail
      ? t(
          "解析失败（HTTP {status}）：{detail}",
          "Resolve failed (HTTP {status}): {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "解析失败（HTTP {status}），请检查网关日志。",
          "Resolve failed (HTTP {status}). Check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "解析失败：响应不符合当前契约，请检查网关与前端版本。",
    "Resolve failed: the response does not match the current contract. Check the gateway and frontend versions.",
  );
}

/** 时间戳显示（读不出时原样回显，不编一个时间）。 */
export function timestampText(value: string | null): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString();
}

/** 读取中 / 读取失败的提示条。 */
export function LoadNotice({
  loading,
  error,
}: {
  loading: boolean;
  error: unknown;
}) {
  if (loading) {
    return (
      <div className={styles.notice} role="status">
        {t("正在读取…", "Reading…")}
      </div>
    );
  }
  if (!error) return null;
  if (isRateLimitedError(error)) return <RateLimitNotice error={error} />;
  return (
    <div className={styles.noticeDanger} role="alert">
      {packageLoadErrorMessage(error)}
    </div>
  );
}
