/** 「日志观测」页输出文件的路径拼接与模糊过滤（纯逻辑，便于单测）。 */

/** 输出文件的绝对路径：`dir`（容器内绝对路径）与相对 `path` 拼接，不重复斜杠。 */
export function absoluteOutputPath(dir: string, path: string): string {
  const base = dir.replace(/\/+$/, "");
  const rel = path.replace(/^\/+/, "");
  if (!base) return `/${rel}`;
  return rel ? `${base}/${rel}` : base;
}

/**
 * 文件选择器的模糊过滤（忽略大小写）：
 *   - 匹配的是**相对输出目录的路径**（`file.path`，含子目录），不含固定的输出目录前缀 ——
 *     否则 `data` / `out` 这类词会命中目录前缀、把所有文件都筛出来；
 *   - 空白分词，所有 token 都要命中（AND）；
 *   - 每个 token 按**子序列**匹配：`r0` 命中 `log_record-r0.json`，
 *     `logrec` 也命中 `log_record-r0.json`。
 */
export function filterOutputFiles<T extends { path: string }>(
  files: T[],
  query: string,
): T[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return files;
  return files.filter((file) => {
    const haystack = file.path.toLowerCase();
    return tokens.every((token) => isSubsequence(token, haystack));
  });
}

function isSubsequence(needle: string, haystack: string): boolean {
  let index = 0;
  for (const ch of haystack) {
    if (index < needle.length && ch === needle[index]) index += 1;
    if (index === needle.length) return true;
  }
  return index === needle.length;
}
