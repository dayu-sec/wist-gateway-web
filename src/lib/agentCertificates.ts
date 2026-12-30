/**
 * Agent 客户端证书到期口径（证书页的**唯一**判定处）。
 *
 * 为什么单独成模块：到期分级（正常 / 临近到期 / 已过期 / 未知）、排序、以及
 * 「更新后到期时间有没有变」这三件事在表格行与摘要里都要用，各算一份迟早漂。
 * 阈值与 agentd 的续签窗同源：进入 30 天即 `renew_due`（见 agentd `enrollment.rs`）。
 */

export type CertificateTone = "ok" | "warn" | "crit" | "unknown";

/** 续期窗天数（与 agentd 的 `RENEWAL_WINDOW_DAYS` 保持一致）。 */
export const RENEWAL_WINDOW_DAYS = 30;

export interface CertificateExpiryInfo {
  tone: CertificateTone;
  /** 距到期的整天数（向下取整）；负数 = 已过期天数；无法解析 = null。 */
  daysRemaining: number | null;
  /** 是否已过期（到期时间早于 now）。 */
  expired: boolean;
  /** 是否落在 30 天续期窗内（含已过期之前）。 */
  renewDue: boolean;
}

function parseTimestamp(value: string): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** 把 RFC3339 到期时间翻成分级 + 剩余天数；空串 / 非法值归为 `unknown`。 */
export function certificateExpiry(
  expiresAt: string,
  nowMs: number,
): CertificateExpiryInfo {
  const expiresMs = parseTimestamp(expiresAt);
  if (expiresMs === null) {
    return { tone: "unknown", daysRemaining: null, expired: false, renewDue: false };
  }
  const diffMs = expiresMs - nowMs;
  const daysRemaining = Math.floor(diffMs / 86_400_000);
  if (diffMs <= 0) {
    return {
      tone: "crit",
      daysRemaining,
      expired: true,
      renewDue: true,
    };
  }
  const renewDue = diffMs <= RENEWAL_WINDOW_DAYS * 86_400_000;
  return {
    tone: renewDue ? "warn" : "ok",
    daysRemaining,
    expired: false,
    renewDue,
  };
}

/**
 * 按证书到期时间升序排（最早到期的最前）；空串 / 非法值沉底。
 * 同值保持后端原顺序（稳定排序，不因每 5 秒轮询乱跳）。
 */
export function sortAgentsByCertificateExpiry<
  T extends { credentialExpiresAt: string },
>(agents: readonly T[]): T[] {
  return agents
    .map((agent, index) => ({ agent, index }))
    .sort((a, b) => {
      const aMs = parseTimestamp(a.agent.credentialExpiresAt);
      const bMs = parseTimestamp(b.agent.credentialExpiresAt);
      if (aMs === null && bMs === null) return a.index - b.index;
      if (aMs === null) return 1;
      if (bMs === null) return -1;
      if (aMs !== bMs) return aMs - bMs;
      return a.index - b.index;
    })
    .map(({ agent }) => agent);
}

/**
 * 更新是否生效：新到期时间**晚于**点击前的到期时间。
 *
 * 点击时 agent 还没执行续签，到期时间暂时不变 —— 不能立刻判失败；
 * 只有真正变成更晚的到期时间才算「已更新」。原值缺失时，只要现在有值就算更新。
 */
export function expiryAdvanced(previous: string, current: string): boolean {
  const currentMs = parseTimestamp(current);
  if (currentMs === null) return false;
  const previousMs = parseTimestamp(previous);
  if (previousMs === null) return true;
  return currentMs > previousMs;
}
