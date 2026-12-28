/**
 * 轮询查询的「粘性错误」状态推导。
 *
 * React Query 在**没有数据**时发起下一次拉取会把 `status` 重置为 `pending` 并清空 `error`
 * （见 `fetchState`），而管理面查询大多带 `refetchInterval`。结果是一次失败后：
 *   - 默认重试 3 次 × 中心代理 30s 超时 → 页面停在 loading 约两分钟；
 *   - 重试耗尽后错误只显示到下一次轮询触发，随后又被 loading 盖住。
 * 这里把最近一次失败保留到下一次成功，页面才能在重试期间继续显示可读的错误内容。
 */

export interface QueryErrorSnapshot {
  isError: boolean;
  isSuccess: boolean;
  error: unknown;
}

/**
 * 根据本次查询状态决定下一个粘性错误：
 * - 失败：记录错误（错误对象缺失时也留一个占位，避免空横幅）；
 * - 成功：清空；
 * - 其它（loading / fetching / 无凭据禁用）：沿用上一次结果。
 *
 * 抽成纯函数是为了能脱离 React 测试环境在契约测试里钉住，避免以后被“优化”回只在 isError 时显示。
 */
export function nextStickyQueryError(
  previous: unknown | null,
  next: QueryErrorSnapshot,
): unknown | null {
  if (next.isError) {
    return next.error ?? new Error("request failed");
  }
  if (next.isSuccess) return null;
  return previous;
}

/**
 * 当前应该展示的错误：成功时立刻清掉（不等 effect），失败时优先本次 error，
 * 后台重拉（pending）期间沿用粘性错误。
 */
export function visibleQueryError(
  sticky: unknown | null,
  next: QueryErrorSnapshot,
): unknown | null {
  if (next.isSuccess) return null;
  if (next.isError) return next.error ?? sticky;
  return sticky;
}
