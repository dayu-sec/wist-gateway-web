import {
  RENEWAL_WINDOW_DAYS,
  certificateExpiry,
  expiryAdvanced,
  sortAgentsByCertificateExpiry,
} from "../src/lib/agentCertificates";

// 契约测试：Agent 客户端证书的到期分级 / 排序 / 续期成功判定（证书页）。
//
// 锁住四件容易漂移的事：
//   1. 续期窗与 agentd 同源（30 天）；边界前 1 秒 warn、边界后 1 秒 ok；
//   2. 已过期是 crit，未知 / 空串是 unknown（不能把空串当 0 天或「已过期」）；
//   3. 排序按到期升序、空值沉底、同值保持原顺序（每 5 秒轮询不能乱跳）；
//   4. 「更新成功」只认到期时间**变晚**：不变 / 变早 / 为空都不算。
//
// Usage: npm run test:agent-certificates

function check(cond: boolean, message: string): void {
  if (!cond) throw new Error(message);
}

const NOW = Date.parse("2026-12-30T00:00:00Z");
const fromNow = (days: number): string =>
  new Date(NOW + days * 86_400_000).toISOString();

// 1) 续期窗边界
check(RENEWAL_WINDOW_DAYS === 30, "续期窗应与 agentd 一致：30 天");
const edgeInside = certificateExpiry(
  new Date(NOW + RENEWAL_WINDOW_DAYS * 86_400_000 - 1000).toISOString(),
  NOW,
);
check(edgeInside.tone === "warn", "进入 30 天窗内 = warn");
check(edgeInside.renewDue, "renewDue 为 true");
check(!edgeInside.expired, "未过期");

const edgeOutside = certificateExpiry(
  new Date(NOW + RENEWAL_WINDOW_DAYS * 86_400_000 + 1000).toISOString(),
  NOW,
);
check(edgeOutside.tone === "ok", "超出 30 天窗 = ok");
check(!edgeOutside.renewDue, "renewDue 为 false");

// 2) 已过期 / 未知
const expired = certificateExpiry(fromNow(-2), NOW);
check(expired.tone === "crit", "已过期 = crit");
check(expired.expired, "expired 为 true");
check(expired.daysRemaining === -2, `已过期天数向下取整，实际 ${expired.daysRemaining}`);

for (const bad of ["", "not-a-date", "   "]) {
  const unknown = certificateExpiry(bad, NOW);
  check(unknown.tone === "unknown", `空 / 非法值应为 unknown：${JSON.stringify(bad)}`);
  check(unknown.daysRemaining === null, "未知不得给出天数");
  check(!unknown.expired, "未知不能判成已过期");
}

// 3) 排序：到期升序、空值沉底、同值稳定
const sorted = sortAgentsByCertificateExpiry([
  { id: "missing-a", credentialExpiresAt: "" },
  { id: "far", credentialExpiresAt: fromNow(200) },
  { id: "soon", credentialExpiresAt: fromNow(5) },
  { id: "missing-b", credentialExpiresAt: "bad" },
  { id: "near", credentialExpiresAt: fromNow(20) },
  { id: "same-1", credentialExpiresAt: fromNow(20) },
]);
check(
  sorted.map((agent) => agent.id).join(",") ===
    "soon,near,same-1,far,missing-a,missing-b",
  `排序结果不符：${sorted.map((agent) => agent.id).join(",")}`,
);

// 4) 续期成功判定：只认「变晚」
check(
  expiryAdvanced(fromNow(10), fromNow(100)),
  "到期时间变晚 = 已更新",
);
check(!expiryAdvanced(fromNow(100), fromNow(10)), "变早不算已更新");
check(!expiryAdvanced(fromNow(10), fromNow(10)), "未变化不算已更新");
check(!expiryAdvanced(fromNow(10), ""), "新值缺失不算已更新");
check(expiryAdvanced("", fromNow(100)), "原值缺失、现在有值也算已更新");

console.log(
  "agent certificates: OK（30 天窗边界 / 过期与未知 / 排序稳定 / 续期成功判定）",
);
