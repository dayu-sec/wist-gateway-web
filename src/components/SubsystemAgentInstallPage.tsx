import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { t } from "../i18n";
import styles from "./SubsystemAgentInstallPage.module.css";
import { SubsystemBootstrapTokenCard } from "./SubsystemBootstrapTokenCard";
import { SubsystemAgentInstallPolicyForm } from "./SubsystemAgentInstallPolicyForm";
import { SubsystemX86LinuxInstallCode } from "./SubsystemX86LinuxInstallCode";
import { SubsystemArmLinuxInstallCode } from "./SubsystemArmLinuxInstallCode";
import { SubsystemMacOSInstallCode } from "./SubsystemMacOSInstallCode";
import { SubsystemWindowsInstallCode } from "./SubsystemWindowsInstallCode";
import { isRateLimitedError, type AgentInstallCode } from "../api";
import { adminApiErrorMessage } from "./adminApiError";
import {
  useAgentInstallCode,
  useIssueAgentBatchInstallCode,
  useRevokeAgentBatchInstallCode,
} from "../hooks";
import { RateLimitNotice } from "./RateLimitNotice";
import {
  readInstallMode,
  writeInstallMode,
  type InstallMode,
} from "./installMode";

const ARCH_TABS = [
  { key: "x86", label: "X86 Linux" },
  { key: "arm", label: "Arm Linux" },
  { key: "macos", label: "macOS" },
  { key: "windows", label: "Windows" },
] as const;

type ArchKey = (typeof ARCH_TABS)[number]["key"];

/** 用途：首次安装 / 重装（替换某台在网机器上的客户端证书）/ 批量安装（短时多机）。 */
const MODE_KEYS: readonly InstallMode[] = ["install", "reinstall", "batch"];

export function SubsystemAgentInstallPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const mode = readInstallMode(searchParams);
  const [activeArch, setActiveArch] = useState<ArchKey>("x86");

  // 用途走 URL（`?mode=reinstall`）：这样身份面板那条深链能直接把人送到重装模式，
  // 而且刷新 / 转发给同事都还是同一个模式。
  const reinstall = mode === "reinstall";
  const batch = mode === "batch";

  // 批量码的有效期很短（默认 5 分钟），**不能**像一次性码那样页面一打开就签发：
  // 那样等用户复制完命令，一半寿命已经烧掉了。批量码只由下面的按钮显式生成。
  const oneTime = useAgentInstallCode(!batch);
  const batchIssue = useIssueAgentBatchInstallCode();
  const revokeBatch = useRevokeAgentBatchInstallCode();
  const [batchCode, setBatchCode] = useState<AgentInstallCode>();
  const [revokeNotice, setRevokeNotice] = useState(false);

  const data = batch ? batchCode : oneTime.data;
  const token = data?.bootstrapEnrollmentToken;
  const isLoading = batch ? batchIssue.isPending : oneTime.isLoading;
  const isError =
    (batch ? batchIssue.isError : oneTime.isError) || revokeBatch.isError;
  const error = (batch ? batchIssue.error : oneTime.error) ?? revokeBatch.error;

  // 文案在**渲染期**求值：模块顶层的表只在导入时取一次词，切语言不会跟着变。
  const modeLabels: Record<InstallMode, string> = {
    install: t("首次安装", "First install"),
    reinstall: t("重装（替换证书）", "Reinstall (replace certificate)"),
    batch: t("批量安装", "Batch install"),
  };
  const commandLabel = reinstall
    ? t("重装命令", "Reinstall command")
    : t("安装命令", "Install command");

  const generateBatchCode = () => {
    setRevokeNotice(false);
    batchIssue.mutate(undefined, {
      onSuccess: (code) => setBatchCode(code),
    });
  };

  // 作废成功后把本地那张码也清掉：它已经死了，留着只会让人误复制。
  const revokeCurrentBatchCode = () => {
    revokeBatch.mutate(undefined, {
      onSuccess: () => {
        setBatchCode(undefined);
        setRevokeNotice(true);
      },
    });
  };

  return (
    <div className={styles.container}>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>{t("安装 Agent", "Install agent")}</h1>
        <div
          className={styles.modeSwitch}
          role="group"
          aria-label={t("用途", "Purpose")}
        >
          {MODE_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={mode === key}
              className={
                mode === key
                  ? `${styles.modeTab} ${styles.modeTabActive}`
                  : styles.modeTab
              }
              onClick={() =>
                setSearchParams(writeInstallMode(searchParams, key))
              }
            >
              {modeLabels[key]}
            </button>
          ))}
        </div>
      </header>
      {reinstall ? (
        <div className={styles.modeNotice}>
          <p className={styles.modeNoticeLead}>
            {t(
              "重装只影响这一台，但有几件事要先知道：",
              "A reinstall only affects this host, but a few things are worth knowing first:",
            )}
          </p>
          <ul className={styles.modeNoticeList}>
            <li>
              {t(
                "会替换这台主机的客户端证书 —— 它在网关上的身份不变，不会多出一台新机器；",
                "It replaces this host's client certificate — its identity on the gateway stays the same, so it will not show up as a new machine;",
              )}
            </li>
            <li>
              {t(
                "过程中这台主机的采集与上报会短暂中断，别挑关键窗口做；",
                "Collection and reporting from this host pause briefly, so avoid doing it in a critical window;",
              )}
            </li>
            <li>
              {t(
                "需要在那台主机上有管理员权限（安装是系统级的）；",
                "Administrator rights are required on that host (the install is system-wide);",
              )}
            </li>
            <li>
              {t(
                "命令里的一次性 Token 只能给一台主机用一次，用掉后回到本页重取。",
                "The one-time token in the command covers exactly one host; come back to this page for a new one after it is used.",
              )}
            </li>
          </ul>
          <p className={styles.modeNoticeFoot}>
            {t(
              "仅用于：证书已过期、换过网关、本机身份异常。证书正常的机器不需要重装。",
              "Use it only when the certificate has expired, the host moved to another gateway, or its local identity is broken. Hosts with a healthy certificate do not need it.",
            )}
          </p>
        </div>
      ) : null}
      {isError ? (
        isRateLimitedError(error) ? (
          <RateLimitNotice error={error} />
        ) : (
          // 不再自己编一句话：服务端的 500 正文（如“没有可用的 agent 安装包…”）比任何通用提示都准。
          <div className={styles.errorBanner}>
            {adminApiErrorMessage(error)}
          </div>
        )
      ) : null}
      {batch ? (
        <>
          <SubsystemAgentInstallPolicyForm />
          <section className={styles.batchPanel}>
            <div className={styles.batchPanelText}>
              <h2 className={styles.sectionTitle}>
                {t("生成批量 Token", "Generate a batch token")}
              </h2>
              {revokeNotice ? (
                <p className={styles.revokedNotice}>
                  {t(
                    "已作废当前批量 Token：未完成的主机需要用新 Token 重试。",
                    "The current batch token is revoked: unfinished hosts must retry with a new one.",
                  )}
                </p>
              ) : null}
            </div>
            <div className={styles.batchActions}>
              <button
                type="button"
                className={styles.batchButton}
                onClick={generateBatchCode}
                disabled={batchIssue.isPending}
              >
                {batchIssue.isPending
                  ? t("生成中...", "Generating...")
                  : batchCode
                    ? t("重新生成", "Regenerate")
                    : t("生成批量 Token", "Generate batch token")}
              </button>
              {batchCode ? (
                <button
                  type="button"
                  className={styles.dangerButton}
                  onClick={revokeCurrentBatchCode}
                  disabled={revokeBatch.isPending}
                >
                  {revokeBatch.isPending
                    ? t("作废中...", "Revoking...")
                    : t("作废本批 Token", "Revoke this token")}
                </button>
              ) : null}
            </div>
          </section>
        </>
      ) : null}
      {batch && !batchCode ? null : (
        <div className={styles.content}>
          <SubsystemBootstrapTokenCard
            token={token}
            loading={isLoading}
            reinstall={reinstall}
            batch={batch}
            expiresAt={batch ? data?.expiresAt : undefined}
            maxUses={batch ? data?.maxUses : undefined}
          />
          <section className={styles.commandsSection}>
            <div className={styles.commandsHead}>
              <h2 className={styles.sectionTitle}>
                {reinstall
                  ? t(
                      "按目标主机架构选择重装命令",
                      "Choose the reinstall command for the target host architecture",
                    )
                  : t(
                      "按目标主机架构选择安装命令",
                      "Choose the install command for the target host architecture",
                    )}
              </h2>
              <div
                className={styles.archTabs}
                role="tablist"
                aria-label={t("目标主机架构", "Target host architecture")}
              >
                {ARCH_TABS.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={activeArch === tab.key}
                    className={
                      activeArch === tab.key
                        ? `${styles.archTab} ${styles.archTabActive}`
                        : styles.archTab
                    }
                    onClick={() => setActiveArch(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            {/* 四份命令来自同一次请求，切换是纯本地状态，无重新取数。 */}
            <div role="tabpanel" className={styles.archPanel}>
              {activeArch === "x86" ? (
                <SubsystemX86LinuxInstallCode
                  command={data?.x86LinuxInstallCode}
                  token={token}
                  loading={isLoading}
                  reinstall={reinstall}
                  label={commandLabel}
                />
              ) : null}
              {activeArch === "arm" ? (
                <SubsystemArmLinuxInstallCode
                  command={data?.armLinuxInstallCode}
                  token={token}
                  loading={isLoading}
                  reinstall={reinstall}
                  label={commandLabel}
                />
              ) : null}
              {activeArch === "macos" ? (
                <SubsystemMacOSInstallCode
                  command={data?.macosInstallCode}
                  token={token}
                  loading={isLoading}
                  reinstall={reinstall}
                  label={commandLabel}
                />
              ) : null}
              {activeArch === "windows" ? (
                <>
                  <SubsystemWindowsInstallCode
                    command={data?.windowsInstallCode}
                    token={token}
                    loading={isLoading}
                    reinstall={reinstall}
                    label={commandLabel}
                  />
                  <p className={styles.platformNote}>
                    {t(
                      "Windows 命令在管理员 PowerShell 里运行；脚本会在非管理员时请求 UAC 提权。",
                      "Run the Windows command in an elevated PowerShell; the script requests UAC elevation when it is not already elevated.",
                    )}
                  </p>
                </>
              ) : null}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
