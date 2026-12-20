import { t } from "../i18n";
import styles from "./SubsystemWindowsInstallCode.module.css";
import { ShellCode } from "./ShellCode";
import { CopyButton } from "./CopyButton";
import {
  copyableWindowsInstallCommand,
  displayWindowsInstallCommand,
} from "./installCommand";

interface SubsystemWindowsInstallCodeProps {
  command?: string;
  token?: string;
  loading?: boolean;
  label?: string;
  /** 重装模式：命令前多一行 `$env:WIST_AGENTD_REINSTALL='1'`，让 install.ps1 替换本机客户端证书。 */
  reinstall?: boolean;
  children?: React.ReactNode;
}

export function SubsystemWindowsInstallCode({
  command,
  token,
  loading,
  // 默认值在**调用期**（渲染期）求值，可以放 `t()`。
  label = t("Windows 安装命令", "Windows install command"),
  reinstall = false,
  children,
}: SubsystemWindowsInstallCodeProps) {
  const displayCommand = loading
    ? t("安装代码加载中...", "Loading install code…")
    : (displayWindowsInstallCommand(command, reinstall) ??
      t("暂无安装代码", "No install command available"));
  const fullCommand = copyableWindowsInstallCommand(command, token, reinstall);

  return (
    <div className={styles.container}>
      <div className={styles.label}>{label}</div>
      <code className={styles.code}>
        <ShellCode code={displayCommand} />
      </code>
      <div className={styles.actions}>
        <CopyButton
          text={fullCommand}
          label={t("复制命令", "Copy command")}
          className={styles.copyButton}
        />
      </div>
      {children}
    </div>
  );
}
