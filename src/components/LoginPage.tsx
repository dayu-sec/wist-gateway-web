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
 * 独立登录页：未持有管理令牌 / 中心管理会话时只渲染这一页，不渲染侧边栏与首页壳。
 * 「退出登录」清掉令牌后也会回到这里。
 *
 * 中心托管模式下维护授权码由平台统一托管，页面不再要求输入；这里只提示从中心进入。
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

        {consoleMode ? (
          <>
            <h1 className={styles.title}>{t("网关控制台", "Gateway console")}</h1>
            <p className={styles.subtitle}>
              {t(
                "网关维护授权码由平台统一托管，无需在此输入。",
                "The gateway maintenance code is managed by the platform; no need to enter it here.",
              )}
            </p>
            <p className={styles.warn}>
              {centerSessionMissing
                ? t(
                    "未检测到中心登录会话：请从中心网关详情页的「网关控制台」在同一标签页进入。",
                    "No center session found: open the gateway console from the gateway detail page in center in this same tab.",
                  )
                : t(
                    "请从中心网关详情页的「网关控制台」进入。",
                    "Open the gateway console from the gateway detail page in center.",
                  )}
            </p>
            {returnPath ? (
              <a className={styles.back} href={returnPath}>
                ← {t("返回中心", "Back to center")}
              </a>
            ) : null}
          </>
        ) : (
          <>
            <h1 className={styles.title}>Admin Token</h1>
            <p className={styles.subtitle}>
              {t(
                "请输入网关管理令牌以进入控制台；令牌仅存于本浏览器会话标签页。",
                "Enter the gateway admin token to open the console; it is kept in this browser tab only.",
              )}
            </p>

            <form className={styles.form} onSubmit={handleSubmit}>
              <label className={styles.label} htmlFor="gateway-login-token">
                {t("管理令牌", "Admin token")}
              </label>
              <input
                id="gateway-login-token"
                className={styles.input}
                type="password"
                autoComplete="off"
                autoFocus
                placeholder={t("粘贴管理令牌", "Paste admin token")}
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
          </>
        )}
      </div>
    </div>
  );
}
