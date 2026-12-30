import { useEffect, useState } from "react";
import { useHubSession } from "../hooks";
import { t } from "../i18n";
import {
  HUB_SESSION_CONFIG_OPEN_EVENT,
  getHubSessionConfig,
} from "../lib/hubSession";
import styles from "./HubSessionConfig.module.css";

/**
 * wist-hub 连接的**唯一**配置入口（install-package / 知识库 / 基线 / 审批程序共用）。
 *
 * 地址与访问令牌只保存在本标签页的登录会话（sessionStorage）里：填一次，四个录入页
 * 都能直接解析 / 录入；退出登录或关闭标签页即失效。它们只随解析 / 录入请求发给网关，
 * 不写入网关配置与数据库。
 */
export function HubSessionConfig() {
  const hub = useHubSession();
  const [open, setOpen] = useState(false);
  const [draftBaseUrl, setDraftBaseUrl] = useState("");
  const [draftToken, setDraftToken] = useState("");
  const [error, setError] = useState<string | null>(null);

  function openDialog() {
    const current = getHubSessionConfig();
    setDraftBaseUrl(current.baseUrl);
    setDraftToken(current.token);
    setError(null);
    setOpen(true);
  }

  useEffect(() => {
    const onOpenRequested = () => {
      const current = getHubSessionConfig();
      setDraftBaseUrl(current.baseUrl);
      setDraftToken(current.token);
      setError(null);
      setOpen(true);
    };
    window.addEventListener(HUB_SESSION_CONFIG_OPEN_EVENT, onOpenRequested);
    return () =>
      window.removeEventListener(HUB_SESSION_CONFIG_OPEN_EVENT, onOpenRequested);
  }, []);

  function closeDialog() {
    setOpen(false);
    setError(null);
  }

  function save() {
    const token = draftToken.trim();
    if (!token) {
      setError(t("请填写 wist-hub 访问令牌。", "Enter the wist-hub access token."));
      return;
    }
    hub.save({ baseUrl: draftBaseUrl, token });
    setOpen(false);
    setError(null);
  }

  const baseLabel =
    hub.config.baseUrl ||
    t("默认取网关 [hub].base_url", "gateway [hub].base_url default");

  return (
    <div className={styles.bar}>
      <div className={styles.summary}>
        {hub.configured ? (
          <>
            <span className={styles.badge}>{t("已配置", "Configured")}</span>
            <span>
              <strong>wist-hub</strong>：<code>{baseLabel}</code> ·{" "}
              {t("访问令牌已设置（本次登录有效）", "token set (valid for this login)")}
            </span>
          </>
        ) : (
          <span>
            {t(
              "尚未配置 wist-hub 连接（地址与令牌只在本次登录有效）",
              "wist-hub connection is not configured (base URL and token live for this login only)",
            )}
          </span>
        )}
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.button}
          onClick={openDialog}
        >
          {hub.configured
            ? t("修改", "Edit")
            : t("配置 wist-hub", "Configure wist-hub")}
        </button>
        {hub.configured ? (
          <button
            type="button"
            className={styles.button}
            onClick={() => hub.clear()}
          >
            {t("清除", "Clear")}
          </button>
        ) : null}
      </div>

      {open ? (
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={closeDialog}
        >
          <div
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="hub-session-config-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="hub-session-config-title" className={styles.dialogTitle}>
              {t("wist-hub 连接配置", "wist-hub connection")}
            </h2>
            <p className={styles.dialogBody}>
              {t(
                "地址与访问令牌只保存在本标签页的登录会话内，不写入网关配置与数据库；退出登录或关闭标签页后失效。",
                "The base URL and access token are kept only in this tab's login session, never written to gateway config or the database, and are cleared on logout or when the tab closes.",
              )}
            </p>
            <label className={styles.field}>
              <span className={styles.label}>
                {t(
                  "wist-hub 地址（可选，默认取网关 [hub].base_url）",
                  "wist-hub base URL (optional; defaults to gateway [hub].base_url)",
                )}
              </span>
              <input
                className={styles.input}
                type="text"
                value={draftBaseUrl}
                onChange={(event) => {
                  setDraftBaseUrl(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="https://hub.example:19445"
                autoComplete="off"
                spellCheck={false}
              />
              <small className={styles.hint}>
                {t(
                  "可填开放面基址（https://host 或 .../open/v1）或控制台入口（.../api）。",
                  "Open-API base (https://host or .../open/v1) or console entry (.../api).",
                )}
              </small>
            </label>
            <label className={styles.field}>
              <span className={styles.label}>
                {t("wist-hub 访问令牌（必填）", "wist-hub access token (required)")}
              </span>
              <input
                className={styles.input}
                type="password"
                value={draftToken}
                onChange={(event) => {
                  setDraftToken(event.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    save();
                  }
                }}
                placeholder="wcr_..."
                autoComplete="off"
                spellCheck={false}
              />
              <small className={styles.hint}>
                {t(
                  "Hub 的「下载」角色令牌；只随本次解析与录入请求发送。",
                  "A Hub token with the download role; sent only with resolve/import requests.",
                )}
              </small>
            </label>
            {error ? (
              <div className={styles.error} role="alert">
                {error}
              </div>
            ) : null}
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.button}
                onClick={closeDialog}
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="button"
                className={styles.buttonPrimary}
                onClick={save}
              >
                {t("保存", "Save")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
