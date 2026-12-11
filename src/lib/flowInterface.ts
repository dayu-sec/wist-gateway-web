/**
 * 全流量面（`InterfaceFlow`）的网卡候选：从事实摘要的 `network_addresses` 里取。
 *
 * 事实摘要每条形如 `en0 192.168.1.5/24`（第一段是内核接口名）；同一接口多个地址去重。
 * **看不清就丢**（空串 / 只有名字没有地址段的条目），不猜 —— 候选只是输入提示，
 * 真值仍由网关按契约校验。
 */
export function interfaceNamesFromAddresses(addresses: string[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const entry of addresses) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const [name, ...rest] = trimmed.split(/\s+/);
    // 没有地址段 = 不是 `ifname addr` 形态，别把它当网卡名。
    if (!name || rest.length === 0) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}
