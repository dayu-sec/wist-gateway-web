/**
 * 顶层导航分类（一级）：顶部切换 `agentd` / `灯塔` / `节点`；左侧只展示当前分类下的二级菜单。
 *
 * 路由到分类的映射放在这里而不是各组件各写一份：侧边栏（显示哪组二级项）、
 * 顶栏（哪个分类高亮）与面包屑（首段文案）必须一致，否则会出现「点着节点却在 agentd 菜单里」。
 */

import { t } from "../i18n";

export type NavSection = "agentd" | "lighthouse" | "node";

/** 顶部顺序：agentd → 灯塔 → 节点。 */
export const NAV_SECTIONS: readonly NavSection[] = ["agentd", "lighthouse", "node"];

/** 分类文案（渲染期取词 —— `t()` 不要模块顶层求值）。 */
export function navSectionLabel(section: NavSection): string {
  switch (section) {
    case "agentd":
      return t("agentd", "agentd");
    case "lighthouse":
      return t("灯塔", "Lighthouse");
    case "node":
      return t("节点", "Node");
  }
}

/** 切到该分类时落到的默认二级页。 */
export function navSectionEntry(section: NavSection): string {
  switch (section) {
    case "agentd":
      return "/";
    case "lighthouse":
      return "/light-probes";
    case "node":
      return "/gwlinkd";
  }
}

/** 归类到「灯塔」的路径前缀。 */
const LIGHTHOUSE_PREFIXES = ["/light-probes", "/light-authorizations"];

/** 归类到「节点」的路径前缀（网关自身：状态 / 配置 / 链接上级 / 制品 / 维护授权）。 */
const NODE_PREFIXES = [
  "/gwlinkd",
  "/gateway-info",
  "/gateway-init",
  "/uplink",
  "/agent-init",
  "/init",
  "/link-upstream",
  "/install-package",
  "/maintenance-grants",
];

/** 按路径判当前属于哪一档；其余（Agent / 采集 / 观测）都归 agentd。 */
export function navSectionOfPath(pathname: string): NavSection {
  if (
    LIGHTHOUSE_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )
  ) {
    return "lighthouse";
  }
  if (
    NODE_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    )
  ) {
    return "node";
  }
  return "agentd";
}
