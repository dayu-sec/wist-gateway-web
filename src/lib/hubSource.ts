/**
 * wist-hub 来源的录入解析：把页面上的单行输入拆成 `{component, version?, target?}`。
 *
 * 支持 `组件[@版本][#target]`（也接受 `组件/版本` 写法）：
 * 例：`wist-agentd`（最新）、`wist-agentd@v0.89.2-alpha`、
 * `wist-agentd@v0.89.2-alpha#txc-cn`。组件名只允许 `[A-Za-z0-9._-]`，
 * 输入不是这个形状时返回 null（页面给提示，不把非法字符串送给网关）。
 */
export interface ParsedHubResolveInput {
  component: string;
  version?: string;
  target?: string;
}

export function parseHubResolveInput(
  input: string,
): ParsedHubResolveInput | null {
  const raw = input.trim();
  if (!raw) return null;
  const [headRaw, ...targetParts] = raw.split("#");
  const head = headRaw.trim();
  const target = targetParts.join("#").trim() || undefined;
  let component = head;
  let version: string | undefined;
  const at = head.indexOf("@");
  if (at >= 0) {
    version = head.slice(at + 1).trim() || undefined;
    component = head.slice(0, at).trim();
  } else {
    const slash = head.indexOf("/");
    if (slash > 0) {
      version = head.slice(slash + 1).trim() || undefined;
      component = head.slice(0, slash).trim();
    }
  }
  if (!/^[A-Za-z0-9._-]+$/.test(component)) return null;
  return {
    component,
    ...(version ? { version } : {}),
    ...(target ? { target } : {}),
  };
}
