import {
  ApiError,
  isRateLimitedError,
  type LightProbeRecordView,
} from "../api";
import { useLightProbeRecords } from "../hooks";
import { dateLocale, t } from "../i18n";
import { adminUnauthorizedMessage } from "./adminApiError";
import { RateLimitNotice } from "./RateLimitNotice";
import styles from "./SubsystemLightAuthorizationsPage.module.css";

/**
 * 「授权」页（路由 `/light-authorizations`，灯塔菜单）。
 *
 * 灯塔的测试许可（probe task）就是一次「授权」：中心下发一条带目标/有效期/取件号的许可，
 * agent 在有效期内认领并执行探测。这里分两段展示：
 *   · 当前授权：未完成、未撤销、未过期（pending / probing）；
 *   · 历史授权：其余记录，按创建时间倒序最多 20 条（完成 / 撤销 / 过期）。
 * 数据来自网关管理面代理 `/api/v1/admin/light/probe-records`（与灯塔探测页同源）。
 */

const HISTORY_LIMIT = 20;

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

function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case "reachable":
      return t("可达", "Reachable");
    case "refused":
      return t("拒绝连接", "Refused");
    case "timeout":
      return t("超时", "Timeout");
    case "unreachable":
      return t("不可达", "Unreachable");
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

type AuthState = "pending" | "probing" | "done" | "revoked" | "expired" | "unknown";

function isExpired(record: LightProbeRecordView, nowMs: number): boolean {
  const expires = Date.parse(record.expiresAt);
  return !Number.isNaN(expires) && expires <= nowMs;
}

function isActiveAuthorization(
  record: LightProbeRecordView,
  nowMs: number,
): boolean {
  return (
    record.status !== "done" &&
    !record.revokedAt &&
    !isExpired(record, nowMs)
  );
}

function authState(record: LightProbeRecordView, nowMs: number): AuthState {
  if (record.revokedAt) return "revoked";
  if (record.status === "done") return "done";
  if (isExpired(record, nowMs)) return "expired";
  switch (record.status) {
    case "pending":
      return "pending";
    case "probing":
      return "probing";
    default:
      return "unknown";
  }
}

function stateLabel(state: AuthState): string {
  switch (state) {
    case "pending":
      return t("等待认领", "Awaiting pickup");
    case "probing":
      return t("探测中", "Probing");
    case "done":
      return t("已完成", "Completed");
    case "revoked":
      return t("已撤销", "Revoked");
    case "expired":
      return t("已过期", "Expired");
    default:
      return t("未知", "Unknown");
  }
}

function stateTone(state: AuthState): "ok" | "active" | "pending" | "crit" | "muted" {
  switch (state) {
    case "done":
      return "ok";
    case "probing":
      return "active";
    case "pending":
      return "pending";
    case "revoked":
      return "crit";
    default:
      return "muted";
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
        "灯塔控制面不可达或返回错误：确认 wist-light-ctrl 容器在运行，且两边 admin_token 是同一份 SEC_ADMIN_TOKEN。",
        "The lighthouse control plane is unreachable or returned an error: check that the wist-light-ctrl container is running and that both sides use the same SEC_ADMIN_TOKEN.",
      );
    }
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 404) {
      return t(
        "网关没有灯塔授权接口（HTTP 404）：正在运行的 gateway 很可能是旧构建。",
        "The gateway has no lighthouse authorization endpoint (HTTP 404): the running gateway is probably an old build.",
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

function AuthorizationCard({
  record,
  nowMs,
  active,
}: {
  record: LightProbeRecordView;
  nowMs: number;
  active: boolean;
}) {
  const state = authState(record, nowMs);
  const results = record.result?.targets ?? [];
  return (
    <li className={styles.record}>
      <div className={styles.recordHead}>
        <span className={`${styles.badge} ${styles[`badge_${stateTone(state)}`]}`}>
          {stateLabel(state)}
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
            const outcome = results.find((item) => item.port === target.port);
            return (
              <span
                key={`${target.proto}-${target.family}-${target.port}`}
                className={`${styles.target} ${
                  outcome
                    ? styles[`outcome_${outcomeTone(outcome.outcome)}`]
                    : styles.outcome_pending
                }`}
              >
                {target.proto}/{target.family}:{target.port}
                {outcome
                  ? ` · ${outcomeLabel(outcome.outcome)} · ${outcome.latencyMs}ms`
                  : active
                    ? ` · ${t("等待探测", "Awaiting probe")}`
                    : ` · ${t("未探测", "Not probed")}`}
              </span>
            );
          })
        )}
      </div>
      <div className={styles.recordMeta}>
        <span>
          {t("授权单", "Grant")} {shortId(record.probeId)}
        </span>
        <span>
          {active
            ? t("有效期至 {at}", "Valid until {at}", {
                at: timestampText(record.expiresAt),
              })
            : t("到期 {at}", "Expires {at}", {
                at: timestampText(record.expiresAt),
              })}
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

export function SubsystemLightAuthorizationsPage() {
  const query = useLightProbeRecords(200);
  const view = query.data;
  const records = view?.records ?? [];
  const nowMs = Date.now();
  const current = records.filter((record) => isActiveAuthorization(record, nowMs));
  const history = records
    .filter((record) => !isActiveAuthorization(record, nowMs))
    .slice(0, HISTORY_LIMIT);

  return (
    <div className={styles.container}>
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>{t("授权", "Authorizations")}</h1>
          <p className={styles.pageSummary}>
            {t(
              "内部灯塔（wist-light-ctrl）的暴露面实测授权：当前有效授权与最近 20 条历史授权。记录经网关管理面代理读取，需要管理令牌；每 5 秒自动刷新。",
              "Exposure reachability authorizations from the internal lighthouse (wist-light-ctrl): currently valid authorizations and the latest 20 historical ones. Records are read through the gateway admin proxy, require the admin token, and refresh every 5 seconds.",
            )}
          </p>
        </header>

        {isRateLimitedError(query.error) ? (
          <RateLimitNotice error={query.error} />
        ) : null}

        {query.isError ? (
          <p className={styles.error} role="alert">
            {loadErrorMessage(query.error)}
          </p>
        ) : null}

        <section className={styles.card} aria-label={t("当前授权", "Current authorizations")}>
          <div className={styles.cardHead}>
            <h2 className={styles.cardTitle}>{t("当前授权", "Current authorizations")}</h2>
            <span className={styles.muted}>
              {t("{n} 条", "{n} total", { n: current.length })}
            </span>
          </div>
          {query.isLoading ? (
            <p className={styles.muted}>{t("正在读取授权…", "Loading authorizations…")}</p>
          ) : current.length === 0 ? (
            <p className={styles.muted}>
              {t(
                "暂无当前授权（等待中心下发暴露面实测许可）。",
                "No current authorizations (waiting for the center to dispatch an exposure reachability permit).",
              )}
            </p>
          ) : (
            <ul className={styles.records}>
              {current.map((record) => (
                <AuthorizationCard
                  key={record.probeId}
                  record={record}
                  nowMs={nowMs}
                  active
                />
              ))}
            </ul>
          )}
        </section>

        <section className={styles.card} aria-label={t("历史授权", "Authorization history")}>
          <div className={styles.cardHead}>
            <h2 className={styles.cardTitle}>{t("历史授权", "Authorization history")}</h2>
            <span className={styles.muted}>
              {t("最近 {n} 条", "Latest {n}", { n: history.length })}
            </span>
          </div>
          {query.isLoading ? (
            <p className={styles.muted}>{t("正在读取授权…", "Loading authorizations…")}</p>
          ) : history.length === 0 ? (
            <p className={styles.muted}>
              {t("暂无历史授权。", "No authorization history yet.")}
            </p>
          ) : (
            <ul className={styles.records}>
              {history.map((record) => (
                <AuthorizationCard
                  key={record.probeId}
                  record={record}
                  nowMs={nowMs}
                  active={false}
                />
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
