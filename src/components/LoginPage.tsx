import { useState, type FormEvent } from "react";
import {
  centerAdminToken,
  centerReturnPath,
  isConsoleProxyMode,
} from "../consoleMode";
import { setAdminApiToken } from "../api";
import { t } from "../i18n";
import styles from "./LoginPage.module.css";

/**
 * 独立登录页：未持有管理令牌 / 维护授权码时只渲染这一页，不渲染侧边栏与首页壳。
 * 「退出登录」清掉令牌后也会回到这里。
 */
export function LoginPage() {
  const consoleMode = isConsoleProxyMode();
  const [token, setToken] = useState("");
  const returnPath = centerReturnPath();
  const centerSessionMissing = consoleMode && !centerAdminToken();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = token.trim();
    if (!next) return;
    setAdminApiToken(next);
  }

  return (
    <div className={styles.page}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true">
            <svg viewBox="0 0 20 20" width="20" height="20">
              <path
                d="M10 2.4 17 6.2v7.6L10 17.6 3 13.8V6.2Z"
                fill="none"
                stroke="#fff"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <circle cx="10" cy="10" r="2.1" fill="#fff" />
            </svg>
          </span>
          <div>
            <div className={styles.brandTitle}>WarpGateway</div>
            <div className={styles.brandSub}>
              {t("主机与 Agent 管理台", "Host & Agent console")}
            </div>
          </div>
        </div>

        <h1 className={styles.title}>
          {consoleMode
            ? t("输入维护授权码", "Enter maintenance code")
            : "Admin Token"}
        </h1>
        <p className={styles.subtitle}>
          {consoleMode
            ? t(
                "由网关签发、有时效；经中心代理访问该网关的管理接口。",
                "Issued by the gateway, time-limited; accesses this gateway's admin API through center.",
              )
            : t(
                "请输入网关管理令牌以进入控制台；令牌仅存于本浏览器会话标签页。",
                "Enter the gateway admin token to open the console; it is kept in this browser tab only.",
              )}
        </p>

        {centerSessionMissing ? (
          <p className={styles.warn}>
            {t(
              "未检测到中心登录会话：请从中心网关详情页的「网关控制台」在同一标签页进入。",
              "No center session found: open the gateway console from the gateway detail page in center in this same tab.",
            )}
          </p>
        ) : null}

        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.label} htmlFor="gateway-login-token">
            {consoleMode
              ? t("维护授权码", "Maintenance code")
              : t("管理令牌", "Admin token")}
          </label>
          <input
            id="gateway-login-token"
            className={styles.input}
            type="password"
            autoComplete="off"
            autoFocus
            placeholder={
              consoleMode
                ? t("粘贴维护授权码（wmg_…）", "Paste maintenance code (wmg_…)")
                : t("粘贴管理令牌", "Paste admin token")
            }
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <button
            className={styles.submit}
            type="submit"
            disabled={!token.trim()}
          >
            {t("登录", "Log in")}
          </button>
        </form>

        {consoleMode && returnPath ? (
          <a className={styles.back} href={returnPath}>
            ← {t("返回中心", "Back to center")}
          </a>
        ) : null}
      </div>
    </div>
  );
}
