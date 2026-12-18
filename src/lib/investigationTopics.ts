import { t } from "../i18n";

/**
 * 调查题目词表（与 `wist-gateway` 的 `TOPICS` 同源口径：只增不改名）。
 *
 * 这是前端**唯一一份**词表：授权页与调查页都从这里取，不在组件里各写一份。
 * 新增题目 = 网关后端 + agentd + 这里一起加。
 */
export const INVESTIGATION_TOPICS = [
  "disk",
  "load",
  "accounts",
  "persistence",
  // 会话面（Windows）：此刻有谁在这台机器上、从哪进来。
  "sessions",
  // 软件清单（Windows）：装了什么，可分页翻。
  "packages",
  "exposure",
  "telemetry-health",
  "diagnose",
  "logins",
  "process",
  // 限时观测（WatchFlow）：按网段/端口在一段时间内采集内网会话，到期自动停采。
  "flow-watch",
] as const;

export type InvestigationTopic = (typeof INVESTIGATION_TOPICS)[number];

/** 题目的人话名字（下拉框与提示里同用一份）。 */
export function investigationTopicLabel(topic: string): string {
  if (topic === "disk") {
    return t("disk（磁盘与文件）", "disk (storage & files)");
  }
  if (topic === "load") {
    return t("load（负载、CPU 与内存）", "load (CPU & memory)");
  }
  if (topic === "accounts") {
    return t("accounts（账号与授权）", "accounts (accounts & privileges)");
  }
  if (topic === "persistence") {
    return t(
      "persistence（开机自启与定时任务）",
      "persistence (boot & scheduled)",
    );
  }
  if (topic === "sessions") {
    return t("sessions（当前会话）", "sessions (active sessions)");
  }
  if (topic === "packages") {
    return t("packages（软件清单）", "packages (installed software)");
  }
  if (topic === "exposure") {
    return t("exposure（监听端口与暴露面）", "exposure (listening ports)");
  }
  if (topic === "telemetry-health") {
    return t(
      "telemetry-health（遥测健康）",
      "telemetry-health (telemetry health)",
    );
  }
  if (topic === "diagnose") {
    return t("diagnose（全量本机诊断）", "diagnose (full local diagnose)");
  }
  if (topic === "logins") {
    return t("logins（登录历史）", "logins (login history)");
  }
  if (topic === "process") {
    return t(
      "process（进程与扩展事实）",
      "process (processes & extended facts)",
    );
  }
  if (topic === "flow-watch") {
    return t(
      "flow-watch（限时内网流量观测）",
      "flow-watch (timed internal traffic watch)",
    );
  }
  return topic;
}

/** 简称（授权面板的 tab 与摘要用）。 */
export function investigationTopicName(topic: string): string {
  if (topic === "disk") return t("磁盘与文件", "Storage & files");
  if (topic === "load") return t("负载、CPU 与内存", "CPU & memory");
  if (topic === "accounts") return t("账号与授权", "Accounts & privileges");
  if (topic === "persistence") return t("开机自启", "Persistence");
  if (topic === "sessions") return t("当前会话", "Active sessions");
  if (topic === "packages") return t("软件清单", "Software inventory");
  if (topic === "exposure") return t("监听端口", "Listening ports");
  if (topic === "telemetry-health") return t("遥测健康", "Telemetry health");
  if (topic === "diagnose") return t("全量本机诊断", "Full local diagnose");
  if (topic === "logins") return t("登录历史", "Login history");
  if (topic === "process")
    return t("进程与扩展事实", "Processes & extended facts");
  if (topic === "flow-watch")
    return t("限时流量观测", "Timed flow watch");
  return topic;
}
