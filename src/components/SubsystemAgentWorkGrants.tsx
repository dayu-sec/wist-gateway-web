import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  getAdminApiToken,
  type ResponseGrantState,
} from "../api";
import {
  useAgentInvestigations,
  usePutResponseGrant,
  useResponseGrant,
  useRevokeResponseGrant,
  useSetAgentInvestigationGrant,
} from "../hooks";
import { dateLocale, t } from "../i18n";
import {
  INVESTIGATION_TOPICS,
  investigationTopicLabel as topicLabel,
} from "../lib/investigationTopics";
import {
  resolveSurfaceGrantState,
  surfaceGrantTopics,
} from "./investigationGrantState";
import styles from "./SubsystemAgentWorkGrants.module.css";

/** 一期授权单能覆盖的最高风险（与网关 `MAX_GRANT_RISK` 对齐）。 */
const MAX_GRANT_RISK = "R2";
const RISK_OPTIONS = ["R0", "R1", "R2"] as const;
/** 时长预设（分钟）。最短 15min、最长 7d —— 与网关的上下界一致。 */
const DURATION_OPTIONS = [15, 60, 24 * 60, 7 * 24 * 60] as const;

function grantApiError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return t(
        "Admin Token 缺失或无效：请在右上角点钥匙按钮，粘贴 Admin Token 后点击「应用」。",
        "Admin Token is missing or invalid: click the key button in the top bar, paste the Admin Token and click “Apply”.",
      );
    if (error.status === 429)
      return t("认证失败次数过多，请稍后再试。", "Too many failed authentication attempts. Try again later.");
    switch (error.code) {
      case "response_grant_invalid":
        return t(
          "参数不合法：风险上限最高 R2，时长必须在 15 分钟到 7 天之间；opcode 白名单不能为空数组。",
          "Invalid parameters: max risk is R2, duration must be 15 minutes to 7 days, and an opcode allow-list must not be empty.",
        );
      case "response_grant_store_failed":
        return t(
          "网关读写授权单失败（可能是磁盘或权限问题）。检查网关日志后重试。",
          "The gateway failed to read or write the grant (likely disk or permission issues). Check the gateway logs and retry.",
        );
      case "agent_not_found":
        return t(
          "这台机器不在册（可能已被删除）。刷新列表后重试。",
          "This agent is not registered (it may have been deleted). Refresh the list and retry.",
        );
      default:
        break;
    }
    if (error.detail) {
      return t(
        "网关返回 HTTP {status}：{detail}",
        "Gateway returned HTTP {status}: {detail}",
        { status: error.status, detail: error.detail },
      );
    }
    return t(
      "网关返回 HTTP {status}，请检查网关日志。",
      "Gateway returned HTTP {status}. Check the gateway logs.",
      { status: error.status },
    );
  }
  return t(
    "请求失败：响应不符合当前契约，请检查网关与前端版本。",
    "Request failed: the response does not match the current contract. Check the gateway and front-end versions.",
  );
}

function formatTime(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(dateLocale(), { hour12: false });
}

function durationLabel(minutes: number): string {
  if (minutes < 60) return t("{n} 分钟", "{n} min", { n: minutes });
  if (minutes < 24 * 60) return t("{n} 小时", "{n} h", { n: minutes / 60 });
  return t("{n} 天", "{n} d", { n: minutes / (24 * 60) });
}

function responseStateLabel(state: ResponseGrantState): string {
  switch (state) {
    case "active":
      return t("生效中", "Active");
    case "pending":
      return t("未到生效时间", "Not yet valid");
    case "expired":
      return t("已过期", "Expired");
    case "revoked":
      return t("已撤销", "Revoked");
    default:
      return state;
  }
}

/** 单机「调查授权」tab：按调查面开启 / 关闭这台机器的调查授权。 */
export function AgentInvestigationGrantTab({ agentId }: { agentId: string }) {
  const hasToken = Boolean(getAdminApiToken());
  const query = useAgentInvestigations(agentId);
  const save = useSetAgentInvestigationGrant(agentId);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setNotice(null);
    setError(null);
  }, [agentId]);
  const view = query.data;

  const rows = useMemo(
    () =>
      INVESTIGATION_TOPICS.map((topic) => ({
        topic,
        state: resolveSurfaceGrantState({
          agentId,
          view,
          loading: query.isLoading,
          error: query.isError,
          surface: topic,
        }),
      })),
    [agentId, view, query.isLoading, query.isError],
  );

  function toggle(topic: string, desired: boolean) {
    const row = rows.find((item) => item.topic === topic);
    if (!row) return;
    const next = surfaceGrantTopics(row.state, topic, desired);
    if (next === null) return;
    setNotice(null);
    setError(null);
    save.mutate(next, {
      onSuccess: () => {
        setNotice(
          t(
            "已更新这台机器的调查授权。",
            "Updated the investigation grant for this host.",
          ),
        );
      },
      onError: (err) => setError(grantApiError(err)),
    });
  }

  return (
    <section className={styles.panel}>
      <header>
        <h2 className={styles.title}>{t("调查授权", "Investigation grants")}</h2>
      </header>

      {!hasToken ? (
        <p className={styles.note}>
          {t(
            "未设置 Admin Token：先在右上角填入 Token 才能读取和修改授权。",
            "No Admin Token is set: enter one from the top right before reading or changing grants.",
          )}
        </p>
      ) : null}
      {query.isLoading ? (
        <p className={styles.note}>{t("正在读取…", "Loading…")}</p>
      ) : null}
      {query.isError ? (
        <p className={styles.error}>{grantApiError(query.error)}</p>
      ) : null}
      {notice ? (
        <p className={styles.notice} role="status">{notice}</p>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert">{error}</p>
      ) : null}

      {view ? (
        <div className={styles.rows}>
          {rows.map((row) => {
            const granted = row.state.granted;
            return (
              <div key={row.topic} className={styles.row}>
                <div className={styles.rowMain}>
                  <span className={styles.rowName}>{topicLabel(row.topic)}</span>
                </div>
                <span
                  className={`${styles.badge} ${granted ? styles.badgeOn : styles.badgeOff}`}
                >
                  {granted ? t("已开启", "On") : t("未开启", "Off")}
                </span>
                <span className={styles.rowReason}>{row.state.reason ?? ""}</span>
                <button
                  type="button"
                  className={styles.button}
                  disabled={!row.state.canToggle || save.isPending || !hasToken}
                  onClick={() => toggle(row.topic, !granted)}
                >
                  {granted ? t("关闭", "Turn off") : t("开启", "Turn on")}
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

/** 单机「处置授权」tab：为这台机器签发 / 重新签发 / 撤销时间窗授权单。 */
export function AgentResponseGrantTab({ agentId }: { agentId: string }) {
  const hasToken = Boolean(getAdminApiToken());
  const query = useResponseGrant(agentId);
  const put = usePutResponseGrant();
  const revoke = useRevokeResponseGrant();
  const [maxRisk, setMaxRisk] = useState<string>(MAX_GRANT_RISK);
  const [durationMinutes, setDurationMinutes] = useState<number>(24 * 60);
  const [opcodesText, setOpcodesText] = useState("");
  const [reason, setReason] = useState("");
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setMaxRisk(MAX_GRANT_RISK);
    setDurationMinutes(24 * 60);
    setOpcodesText("");
    setReason("");
    setConfirmingRevoke(false);
    setNotice(null);
    setError(null);
  }, [agentId]);

  const grant = query.data?.grant ?? null;
  const state: ResponseGrantState | "none" = grant ? grant.state : "none";

  function submit() {
    setNotice(null);
    setError(null);
    const opcodes = opcodesText
      .split(/[\s,]+/)
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    put.mutate(
      {
        agentId,
        maxRisk,
        opcodes: opcodes.length > 0 ? opcodes : undefined,
        durationMinutes,
        reason,
      },
      {
        onSuccess: () => {
          setOpcodesText("");
          setReason("");
          setNotice(t("处置授权单已签发。", "Disposition grant issued."));
        },
        onError: (err) => setError(grantApiError(err)),
      },
    );
  }

  return (
    <section className={styles.panel}>
      <header>
        <h2 className={styles.title}>{t("处置授权", "Disposition grants")}</h2>
        <p className={styles.summary}>
          {t(
            "给这台机器签发一段有期限的授权窗口。窗口内、风险上限以内的动作可以直接下发；高风险（R3）必须一次一议。",
            "Issue a time-boxed authorization window for this host. Within the window and under the risk cap, actions can be dispatched directly; R3 (destructive) must be approved case by case.",
          )}
        </p>
      </header>

      {!hasToken ? (
        <p className={styles.note}>
          {t(
            "未设置 Admin Token：先在右上角填入 Token 才能读取和签发授权。",
            "No Admin Token is set: enter one from the top right before reading or issuing grants.",
          )}
        </p>
      ) : null}
      {query.isLoading ? (
        <p className={styles.note}>{t("正在读取…", "Loading…")}</p>
      ) : null}
      {query.isError ? (
        <p className={styles.error}>{grantApiError(query.error)}</p>
      ) : null}
      {notice ? (
        <p className={styles.notice} role="status">{notice}</p>
      ) : null}
      {error || put.error || revoke.error ? (
        <p className={styles.error} role="alert">
          {error ?? grantApiError(put.error ?? revoke.error)}
        </p>
      ) : null}

      {query.data ? (
        <dl className={styles.meta}>
          <dt>{t("当前状态", "Current state")}</dt>
          <dd>
            <span
              className={`${styles.badge} ${
                state === "active"
                  ? styles.badgeOn
                  : state === "pending"
                    ? styles.badgeWarn
                    : styles.badgeOff
              }`}
            >
              {state === "none" ? t("未签发", "Not issued") : responseStateLabel(state)}
            </span>
            {grant && grant.state === "active" ? (
              <span className={styles.metaMuted}>
                {t("剩 {time}", "{time} left", {
                  time: durationLabel(
                    Math.max(1, Math.round(grant.remainingSeconds / 60)),
                  ),
                })}
              </span>
            ) : null}
          </dd>
          <dt>{t("风险上限", "Risk cap")}</dt>
          <dd>{grant?.maxRisk ?? "—"}</dd>
          <dt>{t("到期", "Expires")}</dt>
          <dd>{grant ? formatTime(grant.notAfter) : "—"}</dd>
          {grant?.opcodes && grant.opcodes.length > 0 ? (
            <>
              <dt>{t("opcode 白名单", "Opcode allow-list")}</dt>
              <dd>{grant.opcodes.join(", ")}</dd>
            </>
          ) : null}
          {grant?.reason ? (
            <>
              <dt>{t("理由", "Reason")}</dt>
              <dd>{grant.reason}</dd>
            </>
          ) : null}
        </dl>
      ) : null}

      <div className={styles.form}>
        <label className={styles.field}>
          <span>{t("风险上限", "Risk cap")}</span>
          <select
            value={maxRisk}
            onChange={(event) => setMaxRisk(event.target.value)}
            disabled={!hasToken || put.isPending}
          >
            {RISK_OPTIONS.map((risk) => (
              <option key={risk} value={risk}>
                {risk}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t("有效期", "Duration")}</span>
          <select
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(Number(event.target.value))}
            disabled={!hasToken || put.isPending}
          >
            {DURATION_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {durationLabel(option)}
              </option>
            ))}
          </select>
        </label>
        <label className={`${styles.field} ${styles.fieldWide}`}>
          <span>
            {t("opcode 白名单（可选，逗号分隔）", "Opcode allow-list (optional, comma separated)")}
          </span>
          <input
            type="text"
            placeholder="log.rotate, log.archive"
            value={opcodesText}
            onChange={(event) => setOpcodesText(event.target.value)}
            disabled={!hasToken || put.isPending}
          />
        </label>
        <label className={styles.field}>
          <span>{t("理由（可选）", "Reason (optional)")}</span>
          <input
            type="text"
            maxLength={200}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={!hasToken || put.isPending}
          />
        </label>
        <div className={styles.formActions}>
          <button
            type="button"
            className={styles.buttonPrimary}
            disabled={!hasToken || put.isPending || revoke.isPending}
            onClick={submit}
          >
            {put.isPending
              ? t("签发中…", "Issuing…")
              : state === "active"
                ? t("重新签发", "Re-issue")
                : t("签发", "Issue")}
          </button>
          {grant && grant.state === "active" ? (
            confirmingRevoke ? (
              <>
                <button
                  type="button"
                  className={styles.buttonDanger}
                  disabled={revoke.isPending || put.isPending}
                  onClick={() => {
                    setError(null);
                    revoke.mutate(agentId, {
                      onSuccess: () => {
                        setConfirmingRevoke(false);
                        setNotice(t("处置授权单已撤销。", "Disposition grant revoked."));
                      },
                      onError: (err) => setError(grantApiError(err)),
                    });
                  }}
                >
                  {t("确认撤销", "Confirm revoke")}
                </button>
                <button
                  type="button"
                  className={styles.button}
                  disabled={revoke.isPending}
                  onClick={() => setConfirmingRevoke(false)}
                >
                  {t("取消", "Cancel")}
                </button>
              </>
            ) : (
              <button
                type="button"
                className={styles.buttonDanger}
                disabled={revoke.isPending || put.isPending}
                onClick={() => setConfirmingRevoke(true)}
              >
                {t("撤销", "Revoke")}
              </button>
            )
          ) : null}
        </div>
        <p className={styles.hint}>
          {t(
            "窗口从签发时刻开始，不能无限期；白名单留空 = 只受风险上限约束。",
            "The window starts now and can never be open-ended. An empty allow-list means only the risk cap applies.",
          )}
        </p>
      </div>
    </section>
  );
}
