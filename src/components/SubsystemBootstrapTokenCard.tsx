import { useEffect, useState } from "react";
import { t } from "../i18n";
import styles from "./SubsystemBootstrapTokenCard.module.css";
import { remainingSeconds } from "./installCodeExpiry";

interface SubsystemBootstrapTokenCardProps {
  token?: string;
  loading?: boolean;
  /** 重装模式：这张 token 的用途是「给某台机器换一张新证书」，而不是「新机器加入集群」。 */
  reinstall?: boolean;
  /** 批量安装模式：同一张 token 在短窗口内可给多台主机用（不是一次性）。 */
  batch?: boolean;
  /** 引导包到期时间（RFC3339，来自网关）；批量模式据此显示倒计时。 */
  expiresAt?: string;
  /** 批量码最多可注册的台数（网关配置）；取不到时不编数字。 */
  maxUses?: number;
}

/** 每秒重算一次剩余秒数；`active=false`（非批量模式）时不启动计时器。 */
function useRemainingSeconds(expiresAt?: string, active = false) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || !expiresAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active, expiresAt]);
  return remainingSeconds(expiresAt, now);
}

/**
 * Bootstrap Token 只用来**看一眼**：它已经拼在下面的命令里（复制那一个「复制命令（含 Token）」
 * 就够了），所以这里不另外给复制，也不写「怎么手工注入 Token」—— 那些只在照着命令手敲时才有用。
 */
export function SubsystemBootstrapTokenCard({
  token,
  loading,
  reinstall = false,
  batch = false,
  expiresAt,
  maxUses,
}: SubsystemBootstrapTokenCardProps) {
  const remainingSeconds = useRemainingSeconds(
    expiresAt,
    batch && Boolean(token),
  );
  const display = loading
    ? t("加载中...", "Loading...")
    : (token ??
      t("暂无（请先设置 Admin Token）", "None yet (set an Admin Token first)"));

  const title = batch
    ? t("批量安装 Token（短时）", "Batch install token (short-lived)")
    : t("Bootstrap Token", "Bootstrap Token");

  return (
    <section className={styles.container}>
      <h2 className={styles.title}>{title}</h2>
      <code className={styles.token}>{display}</code>
      {batch && token ? (
        <p className={styles.countdown}>
          {remainingSeconds === undefined
            ? t(
                "有效期以网关为准（默认 5 分钟）",
                "Validity is enforced by the gateway (5 minutes by default)",
              )
            : remainingSeconds > 0
              ? t(
                  `剩余 ${remainingSeconds} 秒`,
                  `${remainingSeconds}s remaining`,
                )
              : t("已过期，请重新生成一张", "Expired — generate a new one")}
        </p>
      ) : null}
    </section>
  );
}
