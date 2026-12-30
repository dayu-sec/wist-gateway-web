import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, isRateLimitedError, type AgentListEntryView } from "../api";
import {
  useAllRegisteredAgents,
  useBatchRefreshAgentCredentials,
  useStickyQueryError,
} from "../hooks";
import { t, dateLocale } from "../i18n";
import { RateLimitNotice } from "./RateLimitNotice";
import {
  adminApiErrorMessage,
  adminUnauthorizedMessage,
} from "./adminApiError";
import { EMPTY } from "../lib/format";
import {
  RENEWAL_WINDOW_DAYS,
  certificateExpiry,
  expiryAdvanced,
  sortAgentsByCertificateExpiry,
} from "../lib/agentCertificates";
import styles from "./SubsystemAgentCertificatesPage.module.css";

/** 点击更新后，多久还没看到到期时间变化就提示「未执行」。 */
const REFRESH_WAIT_MS = 120_000;

interface RefreshRequest {
  /** 点击更新前的到期时间（空串 = 当时没有到期数据）。 */
  previous: string;
  /** 点击时刻（毫秒）。 */
  at: number;
}

function formatExpiry(value: string): string {
  if (!value) return EMPTY;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString(dateLocale(), { hour12: false });
}

function credentialStatusLabel(status: string): string {
  switch (status) {
    case "active":
      return t("有效", "Active");
    case "expired":
      return t("已过期", "Expired");
    case "revoked":
      return t("已吊销", "Revoked");
    case "":
      return EMPTY;
    default:
      return status;
  }
}

/** 剩余时间的一句话（与到期分级同源）。 */
function remainingText(expiresAt: string, nowMs: number): string {
  const info = certificateExpiry(expiresAt, nowMs);
  if (info.daysRemaining === null) return EMPTY;
  if (info.expired) {
    // 用毫秒差自己算整天数：`daysRemaining` 是向下取整的，过期 1 秒也会变成 -1 天。
    const expiredMs = nowMs - new Date(expiresAt).getTime();
    const days = Math.floor(expiredMs / 86_400_000);
    return days >= 1
      ? t("已过期 {days} 天", "Expired {days}d ago", { days })
      : t("已过期不足 1 天", "Expired <1 day");
  }
  if (info.daysRemaining === 0) {
    return t("不足 1 天", "<1 day");
  }
  return t("{days} 天", "{days} days", { days: info.daysRemaining });
}

function refreshErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (error.status === 404)
      return error.detail
        ? t(
            "没发成：网关找不到这台 Agent（可能刚被删掉），刷新后再试。",
            "Not sent: the gateway cannot find this agent (it may have just been deleted); refresh and retry.",
          )
        : t(
            "没发成（HTTP 404）：网关没有这个续期接口 —— 线上的 gateway 很可能是旧构建，升级网关后重试。",
            "Not sent (HTTP 404): the gateway has no such renew endpoint — the running gateway is probably an old build; upgrade and retry.",
          );
    return error.detail
      ? t(
          "更新失败（HTTP {status}）：{detail}",
          "Update failed (HTTP {status}): {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "The gateway returned HTTP {status}; check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "更新失败：响应不符合当前契约，请检查网关与前端版本。",
    "Update failed: the response does not match the current contract. Check the gateway and front-end versions.",
  );
}

type UpdateStatus =
  | { kind: "queuing" }
  | { kind: "updated"; previous: string; current: string }
  | { kind: "waiting"; elapsedSeconds: number; offline: boolean }
  | { kind: "stalled"; elapsedSeconds: number; offline: boolean };

function deriveUpdateStatus(
  agent: AgentListEntryView,
  request: RefreshRequest | undefined,
  nowMs: number,
  queuing: boolean,
): UpdateStatus | null {
  if (queuing) return { kind: "queuing" };
  if (!request) return null;
  const current = agent.credentialExpiresAt;
  if (expiryAdvanced(request.previous, current)) {
    return { kind: "updated", previous: request.previous, current };
  }
  const elapsedSeconds = Math.max(
    0,
    Math.round((nowMs - request.at) / 1000),
  );
  const offline = agent.status !== "online";
  if (nowMs - request.at < REFRESH_WAIT_MS) {
    return { kind: "waiting", elapsedSeconds, offline };
  }
  return { kind: "stalled", elapsedSeconds, offline };
}

/**
 * 客户端证书页（路由 `/certificates`，agentd 菜单）。
 *
 * 回答两件事：① 每台 Agent 的客户端证书**什么时候到期**（按最早到期排序）；
 * ② 点「更新证书」后**有没有真的换到新证书** —— 到期时间变了才算成功
 * （列表每 5 秒轮询，agent 执行续签并回执后新到期时间会自动出现）。
 *
 * 数据源是注册表列表 `GET /api/v1/admin/agents` 的 `credential_status` /
 * `credential_expires_at`（续签成功后网关会更新到新证书的 `notAfter`），不再逐台拉
 * runtime-status 造成 N+1。
 */
export function SubsystemAgentCertificatesPage() {
  const agentsQuery = useAllRegisteredAgents();
  const { data, isLoading } = agentsQuery;
  const stickyError = useStickyQueryError(agentsQuery);
  const failed = stickyError !== null && stickyError !== undefined;
  const loading = isLoading && !failed;
  const agents = data ?? [];
  const rows = useMemo(() => sortAgentsByCertificateExpiry(agents), [agents]);

  const refreshCredentials = useBatchRefreshAgentCredentials();
  const [requests, setRequests] = useState<Record<string, RefreshRequest>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [confirmAll, setConfirmAll] = useState(false);

  const nowMs = Date.now();
  const queuingIds = refreshCredentials.isPending
    ? (refreshCredentials.variables ?? [])
    : [];

  const expiringCount = rows.filter((agent) => {
    const info = certificateExpiry(agent.credentialExpiresAt, nowMs);
    return info.renewDue && !info.expired;
  }).length;
  const expiredCount = rows.filter(
    (agent) => certificateExpiry(agent.credentialExpiresAt, nowMs).expired,
  ).length;
  const unknownCount = rows.filter(
    (agent) =>
      certificateExpiry(agent.credentialExpiresAt, nowMs).tone === "unknown",
  ).length;

  let summary: string;
  if (loading) {
    summary = t("正在读取 Agent 证书…", "Reading agent certificates…");
  } else if (failed && !data) {
    summary = t(
      "读取 Agent 证书失败。",
      "Failed to read agent certificates.",
    );
  } else if (rows.length === 0) {
    summary = t(
      "这台网关还没有接入任何 Agent。",
      "No agent is enrolled on this gateway yet.",
    );
  } else {
    summary = t(
      "{total} 台 Agent · {expiring} 台将在 {days} 天内到期 · {expired} 台已过期",
      "{total} agent(s) · {expiring} expiring within {days} days · {expired} expired",
      {
        total: rows.length,
        expiring: expiringCount,
        days: RENEWAL_WINDOW_DAYS,
        expired: expiredCount,
      },
    );
  }

  function queueRenewal(ids: string[]) {
    if (ids.length === 0) return;
    const at = Date.now();
    refreshCredentials.reset();
    setActionError(null);
    setNotice(null);
    // 先记下点击前的到期时间：成功后靠「到期时间变晚」判定，未变则继续等 agent 执行。
    setRequests((previous) => {
      const next = { ...previous };
      for (const id of ids) {
        const agent = agents.find((item) => item.agentId === id);
        next[id] = { previous: agent?.credentialExpiresAt ?? "", at };
      }
      return next;
    });
    refreshCredentials.mutate(ids, {
      onSuccess: (result) => {
        setNotice(
          t(
            "已为 {count} 台 Agent 排入证书续期命令：agent 下次状态上报时执行，到期时间刷新后即更新。",
            "Queued certificate renewal for {count} agent(s): runs on the next status report, and the expiry time updates once it completes.",
            { count: result.requested },
          ),
        );
        setConfirmAll(false);
      },
      onError: (error) => {
        setActionError(error);
        setRequests((previous) => {
          const next = { ...previous };
          for (const id of ids) delete next[id];
          return next;
        });
      },
    });
  }

  return (
    <div className={styles.container}>
      <header className={styles.pageHeader}>
        <div className={styles.headerMain}>
          <div>
            <h1 className={styles.pageTitle}>
              {t("客户端证书", "Client certificates")}
            </h1>
            <p className={styles.pageSummary}>{summary}</p>
          </div>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={rows.length === 0 || refreshCredentials.isPending}
            onClick={() => {
              refreshCredentials.reset();
              setActionError(null);
              setConfirmAll(true);
            }}
          >
            {t("全部更新证书", "Update all certificates")}
          </button>
        </div>
      </header>

      {failed ? (
        isRateLimitedError(stickyError) ? (
          <RateLimitNotice error={stickyError} />
        ) : (
          <div className={styles.errorBanner} role="alert">
            {adminApiErrorMessage(stickyError)}
          </div>
        )
      ) : null}

      {!loading && rows.length > 0 && unknownCount === rows.length ? (
        <div className={styles.warnBanner} role="status">
          {t(
            "网关没有返回证书到期时间（可能是旧版本网关）：升级网关后这里才能显示到期时间。",
            "The gateway did not return certificate expiry times (it may be an old version); upgrade the gateway to see expiry times here.",
          )}
        </div>
      ) : null}

      {notice ? (
        <div className={styles.noticeBanner} role="status">
          {notice}
        </div>
      ) : null}

      {actionError ? (
        <div className={styles.errorBanner} role="alert">
          {refreshErrorMessage(actionError)}
        </div>
      ) : null}

      {loading ? (
        <div className={styles.emptyBox}>
          {t("正在加载机队", "Loading fleet")}
        </div>
      ) : rows.length === 0 ? (
        <div className={styles.emptyBox}>
          {t("暂无 Agent", "No agents")}
        </div>
      ) : (
        <div className={styles.scroller}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.colHost}>{t("主机", "Host")}</th>
                <th>{t("状态", "Status")}</th>
                <th>{t("版本", "Version")}</th>
                <th>{t("证书状态", "Certificate")}</th>
                <th>{t("证书到期时间", "Certificate expires")}</th>
                <th>{t("剩余", "Remaining")}</th>
                <th className={styles.colAction}>{t("更新证书", "Renew")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((agent) => {
                const host = agent.hostname.trim() || agent.agentId;
                const online = agent.status === "online";
                const expiry = certificateExpiry(
                  agent.credentialExpiresAt,
                  nowMs,
                );
                const isQueuing = queuingIds.includes(agent.agentId);
                const update = deriveUpdateStatus(
                  agent,
                  requests[agent.agentId],
                  nowMs,
                  isQueuing,
                );
                return (
                  <tr key={agent.agentId}>
                    <td className={styles.colHost}>
                      <Link
                        className={styles.hostLink}
                        to={`/agents/${encodeURIComponent(agent.agentId)}/link`}
                        title={agent.agentId}
                      >
                        {host}
                      </Link>
                      <span className={styles.hostMeta} title={agent.agentId}>
                        {agent.agentId}
                      </span>
                    </td>
                    <td>
                      <span
                        className={online ? styles.online : styles.offline}
                      >
                        <span
                          className={
                            online ? styles.dotOnline : styles.dotOffline
                          }
                          aria-hidden="true"
                        />
                        {online ? t("在线", "Online") : t("离线", "Offline")}
                      </span>
                    </td>
                    <td className={styles.mono}>{agent.version || EMPTY}</td>
                    <td>{credentialStatusLabel(agent.credentialStatus)}</td>
                    <td className={styles.mono}>
                      {formatExpiry(agent.credentialExpiresAt)}
                    </td>
                    <td>
                      <span className={styles[expiry.tone]}>
                        {remainingText(agent.credentialExpiresAt, nowMs)}
                      </span>
                    </td>
                    <td className={styles.colAction}>
                      <div className={styles.actionCell}>
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={refreshCredentials.isPending}
                          title={
                            online
                              ? t(
                                  "强制续期这台 Agent 的客户端证书（补上缺失的中间 CA 链）",
                                  "Force-renew this agent's client certificate (adds the missing intermediate CA chain)",
                                )
                              : t(
                                  "Agent 离线：命令会排入队列，等它重新上线后的第一次上报时执行",
                                  "The agent is offline: the command is queued and runs on its first report after it comes back",
                                )
                          }
                          onClick={() => queueRenewal([agent.agentId])}
                        >
                          {isQueuing
                            ? t("正在排队…", "Queuing…")
                            : t("更新证书", "Update")}
                        </button>
                        {update ? (
                          <UpdateStatusLine update={update} />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className={styles.footnote}>
        {t(
          "本页列出本网关注册表中的全部 Agent（含离线，自动翻页）。到期时间来自当前客户端证书记录，每 5 秒自动刷新；点「更新证书」后，agent 执行续签完成时这一列会变成新的到期时间（才是更新成功）。",
          "This page lists every agent in this gateway's registry (including offline ones, with automatic paging). Expiry times come from the current client certificate record and refresh every 5 seconds; after Update, this column changes to the new expiry once the agent completes renewal (that is the proof it worked).",
        )}
      </p>

      {confirmAll ? (
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={() => {
            if (refreshCredentials.isPending) return;
            setConfirmAll(false);
          }}
        >
          <div
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="certificates-confirm-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2
              id="certificates-confirm-title"
              className={styles.dialogTitle}
            >
              {t("为全部 Agent 更新证书？", "Update certificates for all agents?")}
            </h2>
            <p className={styles.dialogBody}>
              {t(
                "将为列表内的 ",
                "This queues credential renewal for all ",
              )}
              <strong>{rows.length}</strong>
              {t(
                " 台 Agent 排入证书续期命令（强制重新签发，并带上中间 CA 链）。命令在每台下次状态上报时执行，通常十几秒内生效；不会重启服务，也不改变 Agent 身份。",
                " listed agent(s) (forced re-issue with the intermediate CA chain). Each runs on its next status report, usually within seconds; nothing restarts and the agent identity is unchanged.",
              )}
            </p>
            {refreshCredentials.isError ? (
              <div className={styles.errorBanner} role="alert">
                {refreshErrorMessage(refreshCredentials.error)}
              </div>
            ) : null}
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => setConfirmAll(false)}
                disabled={refreshCredentials.isPending}
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => queueRenewal(rows.map((agent) => agent.agentId))}
                disabled={refreshCredentials.isPending || rows.length === 0}
              >
                {refreshCredentials.isPending
                  ? t("正在排队…", "Queuing…")
                  : t("确认更新", "Confirm update")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function UpdateStatusLine({ update }: { update: UpdateStatus }) {
  switch (update.kind) {
    case "queuing":
      return <span className={styles.updateWaiting}>{t("发送命令…", "Sending…")}</span>;
    case "updated":
      return (
        <span className={styles.updateDone}>
          {t("已更新", "Updated")}
          {update.previous ? (
            <>
              {t("：{previous} → ", ": {previous} → ", {
                previous: formatExpiry(update.previous),
              })}
              {formatExpiry(update.current)}
            </>
          ) : (
            t("：{current}", ": {current}", {
              current: formatExpiry(update.current),
            })
          )}
        </span>
      );
    case "waiting":
      return (
        <span className={styles.updateWaiting}>
          {update.offline
            ? t("等待上线后执行…", "Waiting for the agent to come back…")
            : t("等待 agent 执行…（{seconds} 秒）", "Waiting for the agent… ({seconds}s)", {
                seconds: update.elapsedSeconds,
              })}
        </span>
      );
    case "stalled":
      return (
        <span className={styles.updateStalled}>
          {update.offline
            ? t(
                "未更新：Agent 离线，命令仍在排队",
                "Not updated: the agent is offline and the command is still queued",
              )
            : t(
                "未更新：已等 {seconds} 秒，去任务队列看回执",
                "Not updated: waited {seconds}s; check the command queue",
                { seconds: update.elapsedSeconds },
              )}
        </span>
      );
  }
}
