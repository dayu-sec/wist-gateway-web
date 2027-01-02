import {
  ApiError,
  isRateLimitedError,
  type LightProbeRecordView,
  type LightProbeTargetResultView,
} from "../api";
import { useLightProbeRecords } from "../hooks";
import { dateLocale, t } from "../i18n";
import { adminUnauthorizedMessage } from "./adminApiError";
import { RateLimitNotice } from "./RateLimitNotice";
import styles from "./SubsystemLightProbesPage.module.css";

/**
 * 「灯塔探测」页（路由 `/light-probes`，观测菜单）。
 *
 * 展示随 gateway-stack 集成的**办公灯塔**（`wist-light-ctrl`，kind = internal）的控制面标识与
 * 最近探测记录（暴露面实测）。数据经网关管理面 `GET /api/v1/admin/light/probe-records` 代理：
 * 灯塔的只读接口只监听 compose 内网，浏览器不直连；鉴权与其它管理面一致（admin token / 维护员只读）。
 */

function timestampText(value: string | null | undefined): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString(dateLocale(), { hour12: false });
}

function shortId(raw: string, max = 12): string {
  if (raw.length <= max) return raw;
  return `${raw.slice(0, max)}…`;
}

function statusLabel(status: string): string {
  switch (status) {
    case "pending":
      return t("等待认领", "Awaiting pickup");
    case "probing":
      return t("探测中", "Probing");
    case "done":
      return t("已完成", "Done");
    default:
      return status;
  }
}

function statusTone(status: string): "pending" | "active" | "done" | "unknown" {
  switch (status) {
    case "pending":
      return "pending";
    case "probing":
      return "active";
    case "done":
      return "done";
    default:
      return "unknown";
  }
}

function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case "reachable":
      return t("可访问", "Reachable");
    case "refused":
      return t("拒绝连接", "Refused");
    case "timeout":
      return t("超时", "Timeout");
    case "unreachable":
      return t("不可访问", "Unreachable");
    default:
      return t("未知", "Unknown");
  }
}

function outcomeTone(outcome: string): "ok" | "warn" | "crit" | "muted" {
  switch (outcome) {
    case "reachable":
      return "ok";
    case "refused":
      return "warn";
    case "timeout":
    case "unreachable":
      return "crit";
    default:
      return "muted";
  }
}

function modeLabel(mode: string): string {
  switch (mode) {
    case "existing_listener":
      return t("现有监听", "Existing listener");
    case "test_listener":
      return t("测试监听", "Test listener");
    default:
      return mode;
  }
}

function vantageKindLabel(kind: string): string {
  switch (kind) {
    case "internal":
      return t("内部", "Internal");
    case "internet":
      return t("互联网", "Internet");
    case "":
      return "—";
    default:
      return kind;
  }
}

function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "light_probe_records_unavailable") {
      return t(
        "本网关未集成内部灯塔控制面（配置里没有 [light].probe_records_url）。",
        "This gateway does not integrate the internal lighthouse control plane ([light].probe_records_url is not configured).",
      );
    }
    if (error.code === "light_probe_records_upstream_failed") {
      return t(
        "灯塔控制面不可访问或返回错误：确认 wist-light-ctrl 容器在运行，且两边 admin_token 是同一份 SEC_ADMIN_TOKEN。",
        "The lighthouse control plane is unreachable or returned an error: check that the wist-light-ctrl container is running and that both sides use the same SEC_ADMIN_TOKEN.",
      );
    }
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 404) {
      return t(
        "网关没有灯塔探测接口（HTTP 404）：正在运行的 gateway 很可能是旧构建。",
        "The gateway has no lighthouse probe endpoint (HTTP 404): the running gateway is probably an old build.",
      );
    }
    return error.detail
      ? t("网关返回 HTTP {status}：{detail}", "Gateway returned HTTP {status}: {detail}", {
          status: error.status,
          detail: error.detail,
        })
      : t("网关返回 HTTP {status}，请检查网关日志。", "Gateway returned HTTP {status}; check the gateway logs.", {
          status: error.status,
        });
  }
  return t(
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Load failed: the response does not match the current contract. Check the gateway and front-end versions.",
  );
}

function resultForPort(
  result: LightProbeTargetResultView[] | null,
  port: number,
): LightProbeTargetResultView | null {
  if (!result) return null;
  return result.find((item) => item.port === port) ?? null;
}

function ProbeRecordCard({ record }: { record: LightProbeRecordView }) {
  const tone = statusTone(record.status);
  const results = record.result?.targets ?? null;
  return (
    <li className={styles.record}>
      <div className={styles.recordHead}>
        <span className={`${styles.badge} ${styles[`badge_${tone}`]}`}>
          {statusLabel(record.status)}
        </span>
        <span className={styles.recordTime}>{timestampText(record.createdAt)}</span>
        <span className={styles.recordAgent}>{record.agentId}</span>
        <span className={styles.recordMuted}>
          {record.tenantId} / {record.envId}
        </span>
        <span className={styles.recordMode}>{modeLabel(record.mode)}</span>
      </div>
      <div className={styles.targets}>
        {record.targets.length === 0 ? (
          <span className={styles.muted}>{t("没有探测目标", "No probe target")}</span>
        ) : (
          record.targets.map((target) => {
            const outcome = resultForPort(results, target.port);
            const outcomeClass = outcome
              ? styles[`outcome_${outcomeTone(outcome.outcome)}`]
              : styles.outcome_pending;
            return (
              <span
                key={`${target.proto}-${target.family}-${target.port}`}
                className={`${styles.target} ${outcomeClass}`}
              >
                {target.proto}/{target.family}:{target.port}
                {outcome
                  ? ` · ${outcomeLabel(outcome.outcome)} · ${outcome.latencyMs}ms`
                  : ` · ${t("等待探测", "Awaiting probe")}`}
              </span>
            );
          })
        )}
      </div>
      <div className={styles.recordMeta}>
        <span>
          {t("探测单", "Probe")} {shortId(record.probeId)}
        </span>
        {record.result ? (
          <span>
            {t("源 IP", "Source IP")} {record.result.observedSourceIp || "—"}
          </span>
        ) : null}
        {record.result ? (
          <span>
            {t("完成", "Finished")} {timestampText(record.result.finishedAt)}
          </span>
        ) : null}
        {record.revokedAt ? (
          <span>
            {t("撤销", "Revoked")} {timestampText(record.revokedAt)}
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function SubsystemLightProbesPage() {
  const query = useLightProbeRecords();
  const view = query.data;
  const records = view?.records ?? [];

  return (
    <div className={styles.container}>
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>{t("灯塔探测", "Lighthouse probes")}</h1>
          <p className={styles.pageSummary}>
            {t(
              "内部灯塔（wist-light-ctrl）随本网关栈集成：这里只读展示控制面状态与最近的暴露面实测记录。记录经网关管理面代理读取，需要管理令牌；每 5 秒自动刷新。",
              "The internal lighthouse (wist-light-ctrl) is integrated with this gateway stack: this page shows the control plane state and recent exposure. Reachability probe records are read through the gateway admin proxy, require the admin token, and refresh every 5 seconds.",
            )}
          </p>
        </header>

        {isRateLimitedError(query.error) ? (
          <RateLimitNotice error={query.error} />
        ) : null}

        <section className={styles.card} aria-label={t("灯塔控制面", "Lighthouse control plane")}>
          <h2 className={styles.cardTitle}>{t("控制面状态", "Control plane")}</h2>
          {view ? (
            <dl className={styles.facts}>
              <div className={styles.fact}>
                <dt>{t("灯塔称谓", "Vantage")}</dt>
                <dd>{view.vantageId}</dd>
              </div>
              <div className={styles.fact}>
                <dt>{t("类型", "Kind")}</dt>
                <dd>{vantageKindLabel(view.vantageKind)}</dd>
              </div>
              <div className={styles.fact}>
                <dt>{t("记录数", "Records")}</dt>
                <dd>{records.length}</dd>
              </div>
            </dl>
          ) : query.isLoading ? (
            <p className={styles.muted}>{t("正在读取…", "Loading…")}</p>
          ) : null}
        </section>

        <section className={styles.card} aria-label={t("探测记录", "Probe records")}>
          <div className={styles.cardHead}>
            <h2 className={styles.cardTitle}>{t("探测记录", "Probe records")}</h2>
            {records.length > 0 ? (
              <span className={styles.muted}>
                {t("最近 {n} 条", "Latest {n}", { n: records.length })}
              </span>
            ) : null}
          </div>

          {query.isError ? (
            <p className={styles.error} role="alert">
              {loadErrorMessage(query.error)}
            </p>
          ) : null}

          {query.isLoading ? (
            <p className={styles.muted}>{t("正在读取探测记录…", "Loading probe records…")}</p>
          ) : null}

          {!query.isLoading && !query.isError && records.length === 0 ? (
            <p className={styles.muted}>
              {t(
                "暂无探测记录（等待中心下发暴露面实测许可）。",
                "No probe records yet (waiting for the center to dispatch an exposure reachability probe).",
              )}
            </p>
          ) : null}

          {records.length > 0 ? (
            <ul className={styles.records}>
              {records.map((record) => (
                <ProbeRecordCard key={record.probeId} record={record} />
              ))}
            </ul>
          ) : null}
        </section>
      </main>
    </div>
  );
}

