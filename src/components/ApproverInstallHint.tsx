import { useState } from "react";
import { useAgentAdvertiseUrl } from "../hooks";
import { t } from "../i18n";
import {
  DEFAULT_APPROVER_TRIPLE,
  approverInstallCommand,
  approverPlatforms,
  type ApproverTriple,
} from "../lib/approverInstall";
import { CopyButton } from "./CopyButton";
import { ShellCode } from "./ShellCode";
import styles from "./ApproverInstallHint.module.css";

/**
 * 「怎么装审批终端」—— 页面给得出每一行的命令，前提是审批人的机器上**已经有** CLI。
 * 这一段补上「CLI 从哪来」：从**本网关**装（客户/隔离站点连不上 GitHub），
 * 二进制不含任何凭据，私钥由审批人自己在本机生成。
 *
 * 基址取管理面的「Agent 对外地址」（`useAgentAdvertiseUrl`：设置值优先，没设就用配置文件
 * 里的 `public_base_url`）。**不能**用页面自己的 `location`：页面在 `:8443`（nginx 终止
 * TLS），而 agent 与审批终端连的是网关的 `443`，两个入口是分开的。
 */
export function ApproverInstallHint() {
  const advertise = useAgentAdvertiseUrl();
  const base =
    (advertise.data?.url ?? "") || (advertise.data?.fallbackUrl ?? "");

  // 默认固定选 Linux x86_64（审批机多为 Linux 跳板机）；不再按浏览器 UA 预选。
  const [triple, setTriple] = useState<ApproverTriple>(DEFAULT_APPROVER_TRIPLE);

  const platforms = approverPlatforms();
  const command = base ? approverInstallCommand(base, triple) : "";

  return (
    <section className={styles.section}>
      <h2 className={styles.title}>
        {t("安装审批终端", "Install the approval CLI")}
      </h2>

      <div
        className={styles.platforms}
        role="group"
        aria-label={t("选择平台", "Choose platform")}
      >
        {platforms.map((platform) => {
          const active = platform.triple === triple;
          return (
            <button
              key={platform.triple}
              type="button"
              aria-pressed={active}
              className={
                active
                  ? `${styles.platform} ${styles.platformActive}`
                  : styles.platform
              }
              onClick={() => {
                setTriple(platform.triple);
              }}
            >
              {platform.label}
            </button>
          );
        })}
      </div>

      {advertise.isLoading ? (
        <p className={styles.hint}>
          {t("正在读取网关对外地址…", "Reading the gateway public address…")}
        </p>
      ) : advertise.isError ? (
        <p className={styles.warning} role="alert">
          {t(
            "读不到网关对外地址，给不出可执行的安装命令。请确认管理面可用后刷新本页。",
            "Cannot read the gateway public address, so no runnable install command can be shown. Make sure the admin API is reachable and refresh this page.",
          )}
        </p>
      ) : !base ? (
        <p className={styles.warning} role="alert">
          {t(
            "网关还没有「对外地址」：先到系统设置里设置 Agent 对外地址（就是 agent 连的那个入口），否则安装命令里的地址是错的。",
            "The gateway has no public address yet: set the Agent public address in settings (the entry agents connect to) first, otherwise the address in the install command is wrong.",
          )}
        </p>
      ) : (
        <div className={styles.commandRow}>
          <code className={styles.code}>
            <ShellCode code={command} />
          </code>
          <CopyButton text={command} label={t("复制命令", "Copy command")} />
        </div>
      )}
    </section>
  );
}
