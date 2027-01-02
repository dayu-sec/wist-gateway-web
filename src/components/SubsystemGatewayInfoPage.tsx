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
  useAgentUplink,
  useClearExposureSettings,
  useExposureSettings,
  useGatewayLinkdStatus,
  useLightSettings,
  useUpdateExposureSettings,
  useUpdateLightSettings,
} from "../hooks";
import { t } from "../i18n";
import { CopyButton } from "./CopyButton";
import { RateLimitNotice } from "./RateLimitNotice";
import { linkdSummary } from "./linkdStatus";
import styles from "./SubsystemGatewayInfoPage.module.css";

/** 关于「未设置」：不是「用默认值」，而是压根没有上送目标。
 * 文案在函数里取词 —— 模块顶层求值一次的话，切语言不会变。 */
function uplinkUnsetHint(): string {
  return t(
    "未设置时没有上送目标：即使派了活、即使打开了开关，Agent 也只能待命（不向数据面上送）。",
    "With no address set there is no reporting target: even with work assigned and the switch on, agents can only stand by (nothing is reported to the data plane).",
  );
}

/** 从接入地址 URL 里取主机名（没有 scheme 就直接当主机）；取不出时返回空串。 */
function hostOfUrl(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  try {
    return new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
  } catch {
    return "";
  }
}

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

const EXPOSURE_LEVEL_TABS: ReadonlyArray<{
  value: string;
  zh: string;
  en: string;
}> = [
  { value: "", zh: "未设置", en: "Unset" },
  { value: "0", zh: "0 · 互联网暴露", en: "0 · Internet exposure" },
  { value: "1", zh: "1 · 办公网暴露", en: "1 · Office exposure" },
  { value: "2", zh: "2 · 开发网", en: "2 · Development network" },
  { value: "3", zh: "3 · 生产网", en: "3 · Production network" },
  { value: "4", zh: "4 · 机密网", en: "4 · Classified network" },
];

/**
 * 「节点配置」页（路由 `/gateway-info`）。
 *
 * ① 当前配置（只读）—— 接入地址由部署配置 `server.public_base_url` 决定，管理面没有录入入口；
 *    上送地址（数据面入口 `host:port`）由部署配置派生
 *    （`[server] agent_uplink_port`，栈变量 `AGENT_UPLINK_PORT`），**不入库、管理面不可写**
 *    —— 配置在就能自动重建；接口人必须在页面上直接看得到（不能只留在接口或栈配置里）；
 * ② 接入上级（只读状态）—— 宿主侧常驻 gwlinkd 由心跳环回推状态，纯观测。
 */
export function SubsystemGatewayInfoPage() {
  const advertise = useAgentAdvertiseUrl();
  const uplink = useAgentUplink();
  // 宿主侧常驻 gwlinkd 的心跳（由它环回推来）—— 只读观测，与「链接上级」页同一口径。
  const linkdQuery = useGatewayLinkdStatus();
  const linkdView = linkdQuery.data;
  const linkd = linkdSummary(linkdView);
  // 与 ① 同纪律：**没取到就不下结论**（不能先闪一句「未检测到 gwlinkd」）。
  const linkdReady = Boolean(linkdView);

  // 只读区给「当前生效地址」：设置过就是设置值，没设置就是部署配置里的那个值。
  const effectiveAdvertiseUrl =
    (advertise.data?.url ?? "") || (advertise.data?.fallbackUrl ?? "");

  // 还没取到时（读取中 / 读失败）**不下结论**：`undefined` 不等于「未设置」。
  // 下面的行一律给 `—`，否则页面会先闪一句假状态。
  const uplinkKnown = Boolean(uplink.data);
  const currentUplinkAddress =
    uplink.data && uplink.data.host
      ? `${uplink.data.host}:${uplink.data.port}`
      : "";
  const uplinkMissingTarget = Boolean(uplink.data && !uplink.data.host);
  // 上送主机多半就是接入地址的主机（同一台网关、不同端口），这一行别把同一个主机名再写一遍；
  // 只有管理面把上送目标指到了别的主机时才显示完整 `host:port`。
  const advertiseHost = hostOfUrl(effectiveAdvertiseUrl);
  const uplinkSameHost =
    Boolean(uplink.data?.host) &&
    advertiseHost !== "" &&
    uplink.data?.host === advertiseHost;

  // 暴露面网络暴露等级：管理面覆盖 > 部署配置 > 未配置。
  const exposureQuery = useExposureSettings();
  const updateExposure = useUpdateExposureSettings();
  const clearExposure = useClearExposureSettings();
  const lightQuery = useLightSettings();
  const updateLight = useUpdateLightSettings();
  const light = lightQuery.data;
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
                "上送地址由部署配置决定（不入库）：改栈变量 AGENT_UPLINK_PORT（→ [server] agent_uplink_port），重启网关后生效 —— 已在网的 Agent 下一个上报周期（≤30s）自动切换，不需要重装。是否上送看该 Agent 有没有生效工作。",
                "The reporting address comes from the deployment config (not stored in the database): change the stack variable AGENT_UPLINK_PORT (→ [server] agent_uplink_port) and restart the gateway — enrolled agents switch on their next reporting cycle (≤30s); no reinstall needed. Whether an agent reports is decided by its effective work.",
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

            <div className={styles.configRow}>
              <dt>{t("上送地址", "Reporting address")}</dt>
              <dd className={styles.configValue}>
                {!uplinkKnown ? (
                  <span className={styles.configValueEmpty}>—</span>
                ) : currentUplinkAddress ? (
                  <>
                    <span className={styles.configValueText}>
                      {uplinkSameHost
                        ? t("端口 {port}（主机同接入地址）", "port {port} (same host as enrollment)", {
                            port: uplink.data?.port ?? "",
                          })
                        : currentUplinkAddress}
                    </span>
                    <CopyButton
                      text={currentUplinkAddress}
                      label={t("复制", "Copy")}
                      className={styles.inlineCopyButton}
                    />
                  </>
                ) : (
                  <span className={styles.configValueWarn}>
                    {t(
                      "未设置（还没有上送目标）",
                      "Not set (no reporting target yet)",
                    )}
                  </span>
                )}
              </dd>
              <dd className={styles.configMeta}>
                {uplink.data
                  ? modifiedText(uplink.data.updatedAt, uplink.data.updatedBy)
                  : "—"}
              </dd>
            </div>
          </dl>

          {advertise.isLoading ||
          advertise.isError ||
          uplink.isLoading ||
          uplink.isError ||
          uplinkMissingTarget ? (
            <div className={styles.notices}>
              {advertise.isLoading || uplink.isLoading ? (
                <LoadNotice loading error={null} />
              ) : null}
              {advertise.isError || uplink.isError ? (
                <LoadNotice
                  loading={false}
                  error={advertise.isError ? advertise.error : uplink.error}
                />
              ) : null}
              {!uplink.isError && uplinkMissingTarget ? (
                <div className={styles.noticeWarn} role="status">
                  {uplinkUnsetHint()}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        <section
          className={styles.card}
          aria-labelledby="gateway-info-light"
        >
          <header className={styles.cardHead}>
            <div className={styles.cardTitleRow}>
              <h2 id="gateway-info-light">
                {t("探测灯塔", "Probe lighthouse")}
              </h2>
              <span className={styles.cardChip}>
                {t("运行态开关", "Runtime switch")}
              </span>
            </div>
          </header>

          {light ? (
            <div className={styles.form}>
              <div className={styles.fieldRow}>
                <label className={styles.field} htmlFor="light-enabled">
                  <span>
                    <input
                      id="light-enabled"
                      type="checkbox"
                      checked={light.enabled}
                      disabled={updateLight.isPending}
                      onChange={(event) =>
                        updateLight.mutate(event.target.checked)
                      }
                    />{" "}
                    {light.enabled
                      ? t("已启用", "Enabled")
                      : t("已关闭", "Disabled")}
                  </span>
                  <small>
                    {light.updatedAt
                      ? modifiedText(light.updatedAt, light.updatedBy ?? "")
                      : t("部署默认 · 开启", "Deployment default · enabled")}
                  </small>
                </label>
              </div>
              {updateLight.error ? (
                <div className={styles.errorBanner} role="alert">
                  {adminApiErrorMessage(updateLight.error)}
                </div>
              ) : null}
            </div>
          ) : null}

          {lightQuery.isLoading || lightQuery.isError ? (
            <div className={styles.notices}>
              <LoadNotice
                loading={lightQuery.isLoading}
                error={lightQuery.isError ? lightQuery.error : null}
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
          </header>

          {exposure ? (
            <div className={styles.form}>
              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <span>{t("网络暴露等级", "Network exposure level")}</span>
                  <div
                    className={styles.exposureTabs}
                    role="tablist"
                    aria-label={t("威胁等级", "Threat level")}
                  >
                    {EXPOSURE_LEVEL_TABS.map((option) => {
                      const selected = selectedExposureValue === option.value;
                      return (
                        <button
                          key={option.value || "unset"}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          disabled={exposurePending}
                          className={
                            selected
                              ? `${styles.exposureTab} ${styles.exposureTabActive}`
                              : styles.exposureTab
                          }
                          onClick={() => setExposureDraft(option.value)}
                        >
                          {t(option.zh, option.en)}
                        </button>
                      );
                    })}
                  </div>
                  <small>{exposureSourceText(exposure)}</small>
                </div>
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
