import {
  adminApiErrorMessage,
  adminUnauthorizedMessage,
} from "./adminApiError";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ApiError,
  isRateLimitedError,
  type ExposureNetworkLevel,
  type ExposureSettingsView,
} from "../api";
import {
  useAgentAdvertiseUrl,
  useClearExposureSettings,
  useExposureSettings,
  useGatewayLinkdStatus,
  useUpdateExposureSettings,
} from "../hooks";
import { t } from "../i18n";
import { CopyButton } from "./CopyButton";
import { RateLimitNotice } from "./RateLimitNotice";
import { linkdSummary } from "./linkdStatus";
import styles from "./SubsystemGatewayInfoPage.module.css";

/** 读取当前设置失败时的提示。 */
function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentications — try again later.",
      );
    // 404 特指「路由不存在」：网关进程在应答（否则会是网络错误），只是没有这个接口，
    // 绝大多数情况是在跑旧构建的 gateway，而不是服务未启动。
    if (error.status === 404)
      return t(
        "网关没有这个接口（HTTP 404）：正在运行的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
        "The gateway has no such endpoint (HTTP 404): the running gateway is probably an old build — rebuild and restart the gateway, then retry.",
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
          "Gateway returned HTTP {status} — check the gateway logs.",
          {
            status: error.status,
          },
        );
  }
  return t(
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Load failed: the response does not match the current contract — check the gateway and frontend versions.",
  );
}

function updatedAtText(value: string | null): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString();
}

/**
 * 「这一行什么时候、由谁改的」：列为 null = 不是管理面录入的（值来自部署配置）。
 * 与页面上「来源」是同一个判据（`updatedAt`），不另造一套。
 */
function modifiedText(updatedAt: string | null, updatedBy: string): string {
  if (!updatedAt)
    return t("部署配置 · 未修改", "Deployment config, never edited");
  return updatedBy
    ? `${updatedAtText(updatedAt)} · ${updatedBy}`
    : updatedAtText(updatedAt);
}

/** 暴露面等级当前值的来源说明（管理面设置 / 未设置）。 */
function exposureSourceText(settings: ExposureSettingsView): string {
  if (settings.networkLevel === null) {
    return t(
      "未设置：报告 threat_level = unknown",
      "Unset: report threat_level = unknown",
    );
  }
  if (settings.updatedAt) {
    return t("管理面设置 · {at} · {by}", "Admin setting · {at} · {by}", {
      at: updatedAtText(settings.updatedAt),
      by: settings.updatedBy || "—",
    });
  }
  return t("管理面设置", "Admin setting");
}

/** 读取中 / 读取失败的提示条，两处查询共用一个实现。 */
function LoadNotice({ loading, error }: { loading: boolean; error: unknown }) {
  if (loading) {
    return (
      <div className={styles.notice} role="status">
        {t("正在读取当前设置…", "Reading current settings…")}
      </div>
    );
  }
  if (!error) return null;
  if (isRateLimitedError(error)) return <RateLimitNotice error={error} />;
  return (
    <div className={styles.noticeDanger} role="alert">
      {loadErrorMessage(error)}
    </div>
  );
}

/**
 * 「节点配置」页（路由 `/gateway-info`）。
 *
 * 只回答两件事：
 * ① 当前配置（只读）—— 接入地址由部署配置 `server.public_base_url` 决定，管理面没有录入入口；
 * ② 接入上级（只读状态）—— 宿主侧常驻 gwlinkd 由心跳环回推状态，纯观测。
 *
 * 数据面上送目标 / 开关（以及发现快照）不属于本页：发现快照有独立页 `/discovery-snapshot`，
 * 上送设置在节点配置页没有正确语义，已从本页移除。
 */
export function SubsystemGatewayInfoPage() {
  const advertise = useAgentAdvertiseUrl();
  // 宿主侧常驻 gwlinkd 的心跳（由它环回推来）—— 只读观测，与「链接上级」页同一口径。
  const linkdQuery = useGatewayLinkdStatus();
  const linkdView = linkdQuery.data;
  const linkd = linkdSummary(linkdView);
  // 与 ① 同纪律：**没取到就不下结论**（不能先闪一句「未检测到 gwlinkd」）。
  const linkdReady = Boolean(linkdView);

  // 只读区给「当前生效地址」：设置过就是设置值，没设置就是部署配置里的那个值。
  const effectiveAdvertiseUrl =
    (advertise.data?.url ?? "") || (advertise.data?.fallbackUrl ?? "");

  // 暴露面网络暴露等级：管理面覆盖 > 部署配置 > 未配置。
  const exposureQuery = useExposureSettings();
  const updateExposure = useUpdateExposureSettings();
  const clearExposure = useClearExposureSettings();
  const exposure = exposureQuery.data;
  const exposurePending = updateExposure.isPending || clearExposure.isPending;
  const [exposureDraft, setExposureDraft] = useState<string | null>(null);
  useEffect(() => {
    setExposureDraft(null);
  }, [exposure?.networkLevel, exposure?.updatedAt]);
  const currentExposureValue =
    exposure && exposure.networkLevel !== null
      ? String(exposure.networkLevel)
      : "";
  const selectedExposureValue = exposureDraft ?? currentExposureValue;
  const exposureDirty =
    exposure !== undefined && selectedExposureValue !== currentExposureValue;
  const exposureError = updateExposure.error ?? clearExposure.error;

  const saveExposure = () => {
    if (selectedExposureValue === "") {
      clearExposure.mutate();
      return;
    }
    updateExposure.mutate(
      Number(selectedExposureValue) as ExposureNetworkLevel,
    );
  };

  return (
    <div className={styles.container}>
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>
            {t("节点配置", "Node config")}
          </h1>
          <p className={styles.pageSummary}>
            {t(
              "网关的接入地址，以及宿主侧接入代理的运行状态。",
              "The gateway's enrollment address and the host-side link agent's status.",
            )}
          </p>
        </header>

        <section className={styles.card} aria-labelledby="gateway-info-current">
          <header className={styles.cardHead}>
            <div className={styles.cardTitleRow}>
              <h2 id="gateway-info-current">
                {t("当前配置", "Current settings")}
              </h2>
              <span className={styles.cardChip}>{t("只读", "Read-only")}</span>
            </div>
            <p className={styles.cardNote}>
              {t(
                "接入地址由部署配置 server.public_base_url 决定（改它要换域名和证书）。",
                "The enrollment address is set by server.public_base_url in the deployment config (changing it means a new domain and certificate).",
              )}
            </p>
          </header>

          <dl className={styles.configList}>
            <div className={styles.configRow}>
              <dt>{t("接入地址", "Enrollment address")}</dt>
              <dd className={styles.configValue}>
                {effectiveAdvertiseUrl ? (
                  <>
                    <span className={styles.configValueText}>
                      {effectiveAdvertiseUrl}
                    </span>
                    <CopyButton
                      text={effectiveAdvertiseUrl}
                      label={t("复制", "Copy")}
                      className={styles.inlineCopyButton}
                    />
                  </>
                ) : (
                  <span className={styles.configValueEmpty}>—</span>
                )}
              </dd>
              <dd className={styles.configMeta}>
                {advertise.data
                  ? modifiedText(
                      advertise.data.updatedAt,
                      advertise.data.updatedBy,
                    )
                  : "—"}
              </dd>
            </div>
          </dl>

          {advertise.isLoading || advertise.isError ? (
            <div className={styles.notices}>
              <LoadNotice
                loading={advertise.isLoading}
                error={advertise.isError ? advertise.error : null}
              />
            </div>
          ) : null}
        </section>

        <section
          className={styles.card}
          aria-labelledby="gateway-info-exposure"
        >
          <header className={styles.cardHead}>
            <div className={styles.cardTitleRow}>
              <h2 id="gateway-info-exposure">
                {t("暴露面等级", "Exposure level")}
              </h2>
              <span className={styles.cardChip}>
                {t("可配置", "Configurable")}
              </span>
            </div>
            <p className={styles.cardNote}>
              {t(
                "网关发起 exposure 调查时把网络暴露等级写入参数，agentd 在报告 exposure.reachability 上写 threat_level（0 互联网→high / 1 办公网→medium / 2 受限内网→low / 3 隔离→none；未设置→unknown）。保存后立即生效；它只是网络区域声明，不是实测危险判定。",
                "The gateway injects this network exposure level when launching an exposure investigation, and agentd writes threat_level on report findings (0 Internet → high / 1 Office → medium / 2 Restricted → low / 3 Isolated → none; unset → unknown). Takes effect immediately; it is a declared zone level, not a measured risk verdict.",
              )}
            </p>
          </header>

          {exposure ? (
            <div className={styles.form}>
              <div className={styles.fieldRow}>
                <label
                  className={styles.field}
                  htmlFor="exposure-network-level"
                >
                  {t("网络暴露等级", "Network exposure level")}
                  <select
                    id="exposure-network-level"
                    value={selectedExposureValue}
                    disabled={exposurePending}
                    onChange={(event) => setExposureDraft(event.target.value)}
                  >
                    <option value="">
                      {t(
                        "未设置（threat_level = unknown）",
                        "Unset (threat_level = unknown)",
                      )}
                    </option>
                    <option value="0">
                      {t(
                        "0 · 互联网暴露（high）",
                        "0 · Internet exposure (high)",
                      )}
                    </option>
                    <option value="1">
                      {t(
                        "1 · 办公网暴露（medium）",
                        "1 · Office exposure (medium)",
                      )}
                    </option>
                    <option value="2">
                      {t("2 · 受限内网（low）", "2 · Restricted network (low)")}
                    </option>
                    <option value="3">
                      {t("3 · 隔离（none）", "3 · Isolated (none)")}
                    </option>
                  </select>
                  <small>{exposureSourceText(exposure)}</small>
                </label>
              </div>
              <div className={styles.formActions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={!exposureDirty || exposurePending}
                  onClick={saveExposure}
                >
                  {exposurePending
                    ? t("保存中…", "Saving…")
                    : t("保存", "Save")}
                </button>
              </div>
              {exposureError ? (
                <div className={styles.errorBanner} role="alert">
                  {adminApiErrorMessage(exposureError)}
                </div>
              ) : null}
            </div>
          ) : null}

          {exposureQuery.isLoading || exposureQuery.isError ? (
            <div className={styles.notices}>
              <LoadNotice
                loading={exposureQuery.isLoading}
                error={exposureQuery.isError ? exposureQuery.error : null}
              />
            </div>
          ) : null}
        </section>

        <section className={styles.card} aria-labelledby="gateway-info-linkd">
          <header className={styles.cardHead}>
            <div className={styles.cardTitleRow}>
              <h2 id="gateway-info-linkd">{t("接入上级", "Upstream link")}</h2>
              <span className={styles.cardChip}>{t("状态", "Status")}</span>
            </div>
            <p className={styles.cardNote}>
              {t(
                "由宿主侧常驻进程 wist-gwlinkd 把本网关接入上级控制中心：它纯出站、页面拉不到它，状态靠它周期心跳环回推来。",
                "The host-side resident process wist-gwlinkd links this gateway to the upstream control center: it is outbound-only and cannot be polled by the page, so its status arrives through periodic heartbeat loopback.",
              )}
            </p>
          </header>

          <div className={styles.linkdBody}>
            <span
              className={`${styles.linkdValue} ${linkdReady ? styles[`linkd_${linkd.tone}`] : ""}`}
              aria-live="polite"
            >
              {linkdReady ? linkd.label : "—"}
            </span>
            {linkdReady ? (
              <span className={styles.linkdDetail}>{linkd.detail}</span>
            ) : null}
            {linkdView?.hasStatus ? (
              <span className={styles.linkdMeta}>
                {t("宿主依赖", "Host tools")} gops{" "}
                {linkdView.gopsVersion || t("未检测到", "not found")} · gx{" "}
                {linkdView.gxVersion || t("未检测到", "not found")}
              </span>
            ) : null}
            <Link className={styles.linkdLink} to="/gwlinkd">
              {t("查看「节点状态」页", "Node status page")}
              <span aria-hidden="true"> →</span>
            </Link>
          </div>

          {linkdQuery.isLoading || linkdQuery.isError ? (
            <div className={styles.notices}>
              <LoadNotice
                loading={linkdQuery.isLoading}
                error={linkdQuery.isError ? linkdQuery.error : null}
              />
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
