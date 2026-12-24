import { useState, type FormEvent } from "react";
import {
  ApiError,
  type IssuedMaintenanceGrantView,
  type MaintenanceGrantView,
} from "../api";
import {
  useIssueMaintenanceGrant,
  useMaintenanceGrants,
  useRevokeMaintenanceGrant,
} from "../hooks";
import { t } from "../i18n";
import { adminUnauthorizedMessage } from "./adminApiError";
import styles from "./SubsystemMaintenanceGrantsPage.module.css";

function ttlOptions(): { seconds: number; label: string }[] {
  return [
    { seconds: 30 * 60, label: t("30 分钟", "30 minutes") },
    { seconds: 60 * 60, label: t("1 小时", "1 hour") },
    { seconds: 2 * 60 * 60, label: t("2 小时", "2 hours") },
    { seconds: 24 * 60 * 60, label: t("24 小时", "24 hours") },
    {
      seconds: 30 * 24 * 60 * 60,
      label: t("1 个月（30 天）", "1 month (30 days)"),
    },
    {
      seconds: 90 * 24 * 60 * 60,
      label: t("3 个月（90 天）", "3 months (90 days)"),
    },
  ];
}

function timeText(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  return new Date(seconds * 1000).toLocaleString();
}

type GrantStatus = "active" | "revoked" | "expired";

function grantStatus(grant: MaintenanceGrantView): GrantStatus {
  if (grant.revokedAt !== null) return "revoked";
  if (grant.expiresAt * 1000 <= Date.now()) return "expired";
  return "active";
}

function statusLabel(status: GrantStatus): string {
  switch (status) {
    case "active":
      return t("有效", "Active");
    case "revoked":
      return t("已撤销", "Revoked");
    default:
      return t("已过期", "Expired");
  }
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    return t("HTTP {status}：{detail}", "HTTP {status}: {detail}", {
      status: error.status,
      detail: error.detail ?? "",
    });
  }
  return t("操作失败，请稍后重试。", "Operation failed, please retry.");
}

/**
 * 「维护授权码」页（路由 `/maintenance-grants`）。
 *
 * 客户在本页签发一把**有时效**的维护授权码（`wmg_…`），由管理员登记到安全资源的「资源管理」托管；
 * 中心经 gwlinkd 代理访问本网关管理接口时自动带上平台托管的码，网关自己校时效与撤销。
 * 明文只在签发响应里出现一次，落盘只存摘要。
 */
export function SubsystemMaintenanceGrantsPage() {
  const grants = useMaintenanceGrants();
  const issueMutation = useIssueMaintenanceGrant();
  const revokeMutation = useRevokeMaintenanceGrant();
  const [subject, setSubject] = useState("");
  const [ttlSeconds, setTtlSeconds] = useState(60 * 60);
  const [issued, setIssued] = useState<IssuedMaintenanceGrantView | null>(null);
  const [copied, setCopied] = useState(false);

  function handleIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCopied(false);
    issueMutation.mutate(
      { ttlSeconds, subject: subject.trim() || undefined },
      { onSuccess: (data) => setIssued(data) },
    );
  }

  async function copyCode() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const list = grants.data ?? [];

  return (
    <div className={styles.container}>
      <main className={styles.main}>
        <header className={styles.pageHeader}>
          <h1 className={styles.pageTitle}>
            {t("维护授权码", "Maintenance codes")}
          </h1>
          <p className={styles.pageSummary}>
            {t(
              "给中心签发一把有时效的维护授权码。管理员把码登记到「资源管理」后，中心打开网关控制台时自动使用（经 gwlinkd 代理访问本网关管理接口）；到期或撤销后立即失效。",
              "Issue a time-limited maintenance code for center. Once an administrator registers it under Resource management, the gateway console uses it automatically (center reaches this gateway's admin API through gwlinkd); it stops working on expiry or revocation.",
            )}
          </p>
        </header>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>{t("签发", "Issue")}</h2>
          <form className={styles.form} onSubmit={handleIssue}>
            <label className={styles.field}>
              <span>{t("用途 / 备注（可选）", "Purpose / note (optional)")}</span>
              <input
                className={styles.input}
                value={subject}
                maxLength={80}
                placeholder="center maintenance"
                onChange={(event) => setSubject(event.target.value)}
              />
            </label>
            <label className={styles.field}>
              <span>{t("有效期", "Valid for")}</span>
              <select
                className={styles.input}
                value={ttlSeconds}
                onChange={(event) => setTtlSeconds(Number(event.target.value))}
              >
                {ttlOptions().map((option) => (
                  <option key={option.seconds} value={option.seconds}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              className={styles.primaryButton}
              type="submit"
              disabled={issueMutation.isPending}
            >
              {issueMutation.isPending
                ? t("签发中…", "Issuing…")
                : t("生成授权码", "Generate code")}
            </button>
          </form>
          {issueMutation.error ? (
            <p className={styles.error}>{errorText(issueMutation.error)}</p>
          ) : null}
          {issued ? (
            <div className={styles.issuedBox}>
              <div className={styles.issuedHead}>
                <strong>{t("授权码（仅显示一次）", "Code (shown once)")}</strong>
                <button
                  className={styles.smallButton}
                  type="button"
                  onClick={() => void copyCode()}
                >
                  {copied ? t("已复制", "Copied") : t("复制", "Copy")}
                </button>
              </div>
              <code className={styles.code}>{issued.code}</code>
              <p className={styles.meta}>
                {t("有效期至：{time}", "Expires at: {time}", {
                  time: timeText(issued.expiresAt),
                })}
              </p>
            </div>
          ) : null}
        </section>

        <section className={styles.card}>
          <h2 className={styles.cardTitle}>
            {t("已签发", "Issued")}
            <span className={styles.count}>{list.length}</span>
          </h2>
          {grants.error ? (
            <p className={styles.error}>{errorText(grants.error)}</p>
          ) : null}
          {revokeMutation.error ? (
            <p className={styles.error}>{errorText(revokeMutation.error)}</p>
          ) : null}
          {grants.isLoading ? (
            <p className={styles.meta}>{t("加载中…", "Loading…")}</p>
          ) : list.length === 0 ? (
            <p className={styles.meta}>
              {t("还没有签发过授权码。", "No codes issued yet.")}
            </p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("用途", "Subject")}</th>
                  <th>{t("签发时间", "Issued")}</th>
                  <th>{t("过期时间", "Expires")}</th>
                  <th>{t("状态", "Status")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((grant) => {
                  const status = grantStatus(grant);
                  return (
                    <tr key={grant.id}>
                      <td>
                        <span className={styles.subject}>
                          {grant.subject || "—"}
                        </span>
                        <span className={styles.grantId}>{grant.id}</span>
                      </td>
                      <td>{timeText(grant.issuedAt)}</td>
                      <td>{timeText(grant.expiresAt)}</td>
                      <td>
                        <span
                          className={`${styles.badge} ${styles[`badge_${status}`]}`}
                        >
                          {statusLabel(status)}
                        </span>
                      </td>
                      <td className={styles.actions}>
                        {status !== "revoked" ? (
                          <button
                            className={styles.smallButton}
                            type="button"
                            disabled={revokeMutation.isPending}
                            onClick={() => revokeMutation.mutate(grant.id)}
                          >
                            {t("撤销", "Revoke")}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </div>
  );
}
