import { useEffect, useState } from "react";
import { isRateLimitedError } from "../api";
import { isConsoleProxyMode } from "../consoleMode";
import { t } from "../i18n";
import styles from "./RateLimitNotice.module.css";

interface RateLimitNoticeProps {
  error: unknown;
}

function retryAfterSeconds(error: unknown): number | null {
  if (!isRateLimitedError(error)) return null;
  return error.retryAfterSeconds ?? 60;
}

/** Live countdown of the per-IP rate-limit block surfaced by HTTP 429. */
export function RateLimitNotice({ error }: RateLimitNoticeProps) {
  const seconds = retryAfterSeconds(error);
  const [remaining, setRemaining] = useState<number | null>(seconds);

  useEffect(() => {
    setRemaining(seconds);
    if (seconds === null || seconds <= 0) return;
    const timer = window.setInterval(() => {
      setRemaining((current) =>
        current === null || current <= 0 ? current : current - 1,
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [seconds]);

  if (remaining === null) return null;

  const secondsLeft = Math.max(remaining, 0);
  return (
    <div className={styles.banner} role="alert">
      {isConsoleProxyMode()
        ? t(
            "认证失败次数过多，已暂时限制本次维护会话重试（{seconds} 秒后恢复）。若刚撤销或删除过维护码，请联系管理员在中心「资源管理」更新该网关维护码。",
            "Too many failed authentication attempts: retries for this maintenance session are temporarily limited ({seconds}s). If the maintenance code was just revoked or deleted, ask an administrator to update this gateway's maintenance code under Resource management.",
            { seconds: secondsLeft },
          )
        : t(
            "认证失败次数过多，已暂时限制重试，请等待 {seconds} 秒后重试。",
            "Too many failed authentication attempts: retries are temporarily limited. Retry in {seconds}s.",
            { seconds: secondsLeft },
          )}
    </div>
  );
}
