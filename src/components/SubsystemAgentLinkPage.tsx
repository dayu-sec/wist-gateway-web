import { useParams } from "react-router-dom";
import { ApiError, isRateLimitedError } from "../api";
import { useAgentRuntimeStatus, useAgentWork } from "../hooks";
import { RateLimitNotice } from "./RateLimitNotice";
import { t } from "../i18n";
import { AgentPageHeader } from "./AgentPageHeader";
import { SubsystemAgentIdentityPanel } from "./SubsystemAgentIdentityPanel";
import { SubsystemAgentUplinkStatusPanel } from "./SubsystemAgentUplinkStatusPanel";
import { SubsystemAgentWorkTasksPanel } from "./SubsystemAgentWorkTasksPanel";
import { LocalReportStrip } from "./SubsystemAgentWorkView";
import styles from "./SubsystemAgentLinkPage.module.css";

function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return t(
        "Admin Token 缺失或无效：请在右上角点钥匙按钮，粘贴 Admin Token 后点击「应用」。",
        "Admin Token is missing or invalid: click the key button in the top bar, paste the correct Admin Token and click “Apply”.",
      );
    if (error.status === 429)
      return t("认证失败次数过多，请稍后再试。", "Too many failed authentication attempts. Try again later.");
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
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Load failed: the response does not match the current contract. Check the gateway and web versions.",
  );
}

/**
 * 单机「工作状态」页（路由仍为 `/link`）：agentd 工作与任务 + 数据面上送状态 + 身份与证书。
 *
 * 这两块回答的是「这台机器与控制面/数据面的链路通不通、身份还在不在」—— 与采集授权无关，
 * 所以从授权页拆出来，与「主机指标」并列。
 */
export function SubsystemAgentLinkPage() {
  const { agentId = "" } = useParams<{ agentId: string }>();
  const runtime = useAgentRuntimeStatus(agentId);
  const work = useAgentWork(agentId);
  const loadError =
    runtime.isError && !isRateLimitedError(runtime.error)
      ? loadErrorMessage(runtime.error)
      : null;
  const workError = work.isError && !work.isLoading ? work.error : null;

  return (
    <div className={styles.container}>
      <AgentPageHeader agentId={agentId} active="link" />
      {isRateLimitedError(runtime.error) ? (
        <RateLimitNotice error={runtime.error} />
      ) : null}
      {workError ? (
        isRateLimitedError(workError) ? (
          <RateLimitNotice error={workError} />
        ) : (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(workError)}
          </div>
        )
      ) : null}
      <div className={styles.viewWrap}>
        <SubsystemAgentUplinkStatusPanel
          uplinkState={runtime.data?.uplinkState ?? null}
          loading={runtime.isLoading}
          loadError={loadError}
        />
        <SubsystemAgentIdentityPanel
          agentId={agentId}
          certificateStatus={runtime.data?.certificateStatus ?? null}
          revoked={runtime.data?.revoked ?? false}
          loading={runtime.isLoading}
          loadError={loadError}
        />
        <SubsystemAgentWorkTasksPanel
          key={agentId}
          agentId={agentId}
          work={work.data ?? null}
          loading={work.isLoading}
          loadError={
            workError && !isRateLimitedError(workError)
              ? loadErrorMessage(workError)
              : null
          }
        />
        {work.isLoading ? (
          <p className={styles.loadingNote} role="status">
            {t("正在读取 agentd 自报…", "Loading the agentd self-report…")}
          </p>
        ) : work.data ? (
          <LocalReportStrip local={work.data.local ?? null} variant="link" />
        ) : null}
      </div>
    </div>
  );
}
