import type { MachineClass } from "../types";
import { t } from "../i18n";

/**
 * 机器类别中文名（模型 `Content.MachineClass`）。
 *
 * **必须是函数**：模块级常量里的 `t()` 只在导入时求值一次，切语言不会变。
 */
export function machineClassLabel(machineClass: MachineClass): string {
  switch (machineClass) {
    case "MacDaily":
      return t("macOS 日常机", "macOS daily driver");
    case "MacDev":
      return t("macOS 开发机", "macOS developer machine");
    case "LinuxHost":
      return t("Linux 通用服务器", "Linux general-purpose server");
    case "LinuxCompute":
      return t("Linux 计算服务器", "Linux compute server");
    case "LinuxData":
      return t("Linux 数据服务器", "Linux data server");
    case "WindowsServer":
      return t("Windows 服务器", "Windows server");
  }
}
