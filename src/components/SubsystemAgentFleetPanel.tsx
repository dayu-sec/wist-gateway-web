import { adminUnauthorizedMessage } from "./adminApiError";
import { useState } from "react";
import { ApiError } from "../api";
import { useBatchRefreshAgentCredentials, useDeleteAgent } from "../hooks";
import { t } from "../i18n";
import styles from "./SubsystemAgentFleetPanel.module.css";
import { SubsystemAgentFleetCardGrid } from "./SubsystemAgentFleetCardGrid";
import { SubsystemAgentFleetTable } from "./SubsystemAgentFleetTable";
import { splitByOnline } from "../lib/agentOnline";
import {
  bucketVersions,
  UNKNOWN_VERSION,
  versionKey,
} from "../lib/agentVersions";
import type { RecentOnlineRegisteredAgent } from "../api";

/** 删除失败时的提示。409 不是一个「故障」，是「这台现在不能删」，要照实说。 */
function deleteErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (error.status === 409)
      return t(
        "这台 Agent 在线，不能删除；等它离线后再试。",
        "This agent is online and cannot be deleted; wait until it goes offline and retry.",
      );
    // 404 有两种来源，必须分开说：后端“agent 不存在”会带正文，路由根本没挂上时是空正文。
    if (error.status === 404)
      return error.detail
        ? t(
            "没删成：网关找不到这台 Agent（可能刚被删掉）。刷新看看。",
            "Delete failed: the gateway cannot find this agent (it may have just been deleted). Refresh.",
          )
        : t(
            "没删成（HTTP 404）：网关没有这个删除接口 —— 线上的 gateway 很可能是旧构建，请重新构建并重启网关后重试。",
            "Delete failed (HTTP 404): the gateway has no such delete endpoint — the running gateway is probably an old build. Rebuild and restart the gateway, then retry.",
          );
    return error.detail
      ? t(
          "删除失败（HTTP {status}）：{detail}",
          "Delete failed (HTTP {status}): {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "The gateway returned HTTP {status}; check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "删除失败：响应不符合当前契约，请检查网关与前端版本。",
    "Delete failed: the response does not match the current contract. Check the gateway and front-end versions.",
  );
}

/** 批量更新客户端证书失败时的提示。 */
function refreshCredentialsErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 429)
      return t(
        "认证失败次数过多，请稍后再试。",
        "Too many failed authentication attempts. Try again later.",
      );
    if (error.status === 404)
      return error.detail
        ? t(
            "没发成：网关找不到列表中的 Agent（可能刚被删掉），刷新后再试。",
            "Not sent: the gateway cannot find an agent in the list (it may have just been deleted); refresh and retry.",
          )
        : t(
            "没发成（HTTP 404）：网关没有这个批量续期接口 —— 线上的 gateway 很可能是旧构建，升级网关后重试。",
            "Not sent (HTTP 404): the gateway has no such batch renew endpoint — the running gateway is probably an old build; upgrade and retry.",
          );
    return error.detail
      ? t(
          "更新失败（HTTP {status}）：{detail}",
          "Update failed (HTTP {status}): {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "The gateway returned HTTP {status}; check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "更新失败：响应不符合当前契约，请检查网关与前端版本。",
    "Update failed: the response does not match the current contract. Check the gateway and front-end versions.",
  );
}

interface SubsystemAgentFleetPanelProps {
  agents?: RecentOnlineRegisteredAgent[];
  /** 网关登记的 Agent 总数：小于列表长度说明这里被上限截断了，页面要**说出来**。 */
  total?: number;
  loading?: boolean;
}

type OnlineTab = "online" | "offline";
type FleetView = "table" | "cards";

/**
 * 版本筛选（chip 形态）。
 *
 * 为什么要有：机队升版本是逐台灰度，中间态就是「同一个列表里好几个版本」，
 * 而「还有哪几台没升」只能靠逐张卡扫「版本」那一格。有了这个筛选，
 * 选旧版本剩下的就是待升级名单。
 *
 * 数量跟着当前「在线 / 离线」那一组算，所以 chip 上的数字永远等于点进去看到的条数。
 * **只有一个版本时不渲染**（改用一句「全部运行 x.y.z」）：那时「全部版本 4」和「0.51.0 4」
 * 两枚 chip 说的是同一件事，纯占位；改成一句话反而把「全机队同一档」这个结论直接说了出来。
 */
function VersionTabs({
  options,
  value,
  onChange,
}: {
  options: { key: string; count: number }[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (options.length < 2) return null;
  const total = options.reduce((sum, option) => sum + option.count, 0);
  const entries = [
    { key: "", label: t("全部版本", "All versions"), count: total },
    ...options.map((option) => ({
      key: option.key,
      label:
        option.key === UNKNOWN_VERSION ? t("未知", "Unknown") : option.key,
      count: option.count,
    })),
  ];
  return (
    <div
      className={styles.versionTabs}
      role="tablist"
      aria-label={t("按版本筛选", "Filter by version")}
    >
      {entries.map((entry) => {
        const selected = entry.key === value;
        return (
          <button
            key={entry.key || "all"}
            type="button"
            role="tab"
            aria-selected={selected}
            className={selected ? styles.versionTabActive : styles.versionTab}
            onClick={() => onChange(entry.key)}
          >
            {entry.label}
            <span className={styles.versionTabCount}>{entry.count}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * 在线 / 离线 切换（tab 形态，一次只列一组）。
 *
 * 为什么离线要单独一页：列表里会一直留着已经掉线的机器，而它们和在线机器长得几乎一样
 * （只有状态那一格不同），十几行里混进一台 24 小时没上报的，扫视时会被当成健康的。
 * 分页之后「在线」这一页就是纯粹的当前机队。
 *
 * 数量为 0 的一侧保留但禁用 —— 「离线 0」本身就是一条有用的健康信息，
 * 直接不渲染会让控件在「全在线 / 有离线」两种状态下长得不一样。
 */
function OnlineTabs({
  onlineCount,
  offlineCount,
  value,
  onChange,
}: {
  onlineCount: number;
  offlineCount: number;
  value: OnlineTab;
  onChange: (value: OnlineTab) => void;
}) {
  const entries: { key: OnlineTab; label: string; count: number }[] = [
    { key: "online", label: t("在线", "Online"), count: onlineCount },
    { key: "offline", label: t("离线", "Offline"), count: offlineCount },
  ];
  return (
    <div
      className={styles.tabs}
      role="tablist"
      aria-label={t("在线 / 离线", "Online / Offline")}
    >
      {entries.map((entry) => {
        const disabled = entry.count === 0;
        const selected = !disabled && entry.key === value;
        return (
          <button
            key={entry.key}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={disabled}
            className={selected ? styles.tabActive : styles.tab}
            onClick={() => onChange(entry.key)}
          >
            {entry.label}
            <span className={styles.tabCount}>{entry.count}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 表格 / 卡片：扫机队用表格，看单台走势用卡片（趋势图只在卡片里）。 */
function ViewSwitch({
  value,
  onChange,
}: {
  value: FleetView;
  onChange: (value: FleetView) => void;
}) {
  const entries: { key: FleetView; label: string }[] = [
    { key: "table", label: t("表格", "Table") },
    { key: "cards", label: t("卡片", "Cards") },
  ];
  return (
    <div
      className={styles.tabs}
      role="tablist"
      aria-label={t("列表视图", "List view")}
    >
      {entries.map((entry) => (
        <button
          key={entry.key}
          type="button"
          role="tab"
          aria-selected={entry.key === value}
          className={entry.key === value ? styles.tabActive : styles.tab}
          onClick={() => onChange(entry.key)}
        >
          {entry.label}
        </button>
      ))}
    </div>
  );
}

/**
 * 机队面板：在线 / 离线两组 × 版本筛选 × 表格 / 卡片两种视图。
 *
 * 头部只有两层：① 标题 + 在线/离线 + 视图切换 ② 版本 chip + 截断说明。
 * 「N 个」计数胶囊删掉了 —— 它和 tab 上的数字永远相等，是同一句话说两遍。
 */
export function SubsystemAgentFleetPanel({
  agents = [],
  total,
  loading,
}: SubsystemAgentFleetPanelProps) {
  // 只列出一部分时必须说清楚（以前截断到 6 张且一声不响，7 台的网关看起来就像少了一台）。
  const truncated = typeof total === "number" && total > agents.length;

  const [tab, setTab] = useState<OnlineTab>("online");
  const [versionTab, setVersionTab] = useState<string>("");
  const [view, setView] = useState<FleetView>("table");
  const remove = useDeleteAgent();
  const refreshCredentials = useBatchRefreshAgentCredentials();
  const [credentialsConfirmOpen, setCredentialsConfirmOpen] = useState(false);
  const [credentialsSuccess, setCredentialsSuccess] = useState<string | null>(
    null,
  );
  function openCredentialsConfirm() {
    refreshCredentials.reset();
    setCredentialsSuccess(null);
    setCredentialsConfirmOpen(true);
  }
  function closeCredentialsConfirm() {
    if (refreshCredentials.isPending) return;
    refreshCredentials.reset();
    setCredentialsConfirmOpen(false);
  }
  function confirmRefreshCredentials() {
    const ids = agents.map((agent) => agent.agentId);
    if (ids.length === 0) return;
    refreshCredentials.mutate(ids, {
      onSuccess: (result) => {
        setCredentialsSuccess(
          t(
            "已为 {count} 台 Agent 排入证书续期命令（下次状态上报时执行）。",
            "Queued credential renewal for {count} agent(s) (runs on the next status report).",
            { count: result.requested },
          ),
        );
        setCredentialsConfirmOpen(false);
      },
    });
  }
  // 两次确认：第一次点「删除」把目标放进来（只开框），第二次点「确认删除」才发请求。
  const [deleteTarget, setDeleteTarget] =
    useState<RecentOnlineRegisteredAgent | null>(null);
  function openDeleteConfirm(agent: RecentOnlineRegisteredAgent) {
    remove.reset();
    setDeleteTarget(agent);
  }
  function closeDeleteConfirm() {
    // 正在删就不让关：否则请求还在飞、对话框没了，操作者以为取消了。
    if (remove.isPending) return;
    remove.reset();
    setDeleteTarget(null);
  }
  function confirmDelete() {
    if (!deleteTarget) return;
    remove.mutate(deleteTarget.agentId, {
      onSuccess: () => setDeleteTarget(null),
    });
  }
  // 一次渲染只取一次「现在」：分组与行上的状态必须基于同一个时刻，
  // 否则正好卡在 5 分钟边界的机器会同时出现在两页的说法里。
  const nowMs = Date.now();
  const { online, offline } = splitByOnline(agents, nowMs);
  // 当前这一页空了、另一页还有内容就跳过去：页面每 5 秒刷新，机器随时会掉线 / 回来，
  // 坐在「离线」页看它恢复之后，不该留一个空白列表 + 两个都不高亮的 tab。
  const current = tab === "online" ? online : offline;
  const other = tab === "online" ? offline : online;
  const effectiveTab: OnlineTab =
    current.length === 0 && other.length > 0
      ? tab === "online"
        ? "offline"
        : "online"
      : tab;
  const visible = effectiveTab === "online" ? online : offline;

  // 版本分桶：只统计当前这一组（在线 / 离线），与列表同步。
  const versionOptions = bucketVersions(visible.map((agent) => agent.version));
  // 选中的版本不在当前组里了（切了在线/离线，或机器升级了）→ 回到「全部」，
  // 免得停在一个永远空的列表上。
  const activeVersion = versionOptions.some((o) => o.key === versionTab)
    ? versionTab
    : "";
  const shown = activeVersion
    ? visible.filter((agent) => versionKey(agent.version) === activeVersion)
    : visible;

  const singleVersion =
    versionOptions.length === 1 && versionOptions[0].key !== UNKNOWN_VERSION
      ? versionOptions[0].key
      : null;
  const hasExample = agents.some((agent) => agent.source === "example");
  const emptyText =
    effectiveTab === "offline"
      ? t(
          "没有离线的 Agent：最近上线过的机器现在都还在上报",
          "No offline agent: every recently online machine is still reporting",
        )
      : t("现在没有在线的 Agent", "No agent is online right now");

  return (
    <>
      <section className={styles.container}>
      <div className={styles.header}>
        <div className={styles.headerMain}>
          <h2 className={styles.title}>{t("机队", "Fleet")}</h2>
          <OnlineTabs
            onlineCount={online.length}
            offlineCount={offline.length}
            value={effectiveTab}
            onChange={setTab}
          />
          {hasExample ? (
            <span
              className={styles.exampleNote}
              title={t(
                "列表里混有演示数据，不是真实资产",
                "The list contains demo data, not real assets",
              )}
            >
              {t("含示例数据", "Includes sample data")}
            </span>
          ) : null}
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={openCredentialsConfirm}
            disabled={agents.length === 0 || refreshCredentials.isPending}
            title={t(
              "给当前列表内的 Agent 强制续期客户端证书（补上缺失的中间 CA 链）",
              "Force-renew client certificates for the listed agents (adds the missing intermediate CA chain)",
            )}
          >
            {t("更新客户端证书", "Update client certificates")}
          </button>
          <ViewSwitch value={view} onChange={setView} />
        </div>
      </div>

      {credentialsSuccess ? (
        <p className={styles.singleVersion} role="status">
          {credentialsSuccess}
        </p>
      ) : null}

      {versionOptions.length > 1 || singleVersion || truncated ? (
        <div className={styles.subHeader}>
          <VersionTabs
            options={versionOptions}
            value={activeVersion}
            onChange={setVersionTab}
          />
          {singleVersion ? (
            <span className={styles.singleVersion}>
              {t("全部运行 {version}", "All running {version}", {
                version: singleVersion,
              })}
            </span>
          ) : null}
          {truncated ? (
            <p className={styles.truncatedNote}>
              {t(
                "这里只列最近上线的 {shown} 台（共 {total} 台）。",
                "Showing the {shown} most recently online (of {total}).",
                { shown: agents.length, total },
              )}
            </p>
          ) : null}
        </div>
      ) : null}

      {view === "table" ? (
        <SubsystemAgentFleetTable
          items={shown}
          loading={loading}
          nowMs={nowMs}
          emptyText={emptyText}
          onDelete={openDeleteConfirm}
        />
      ) : (
        <SubsystemAgentFleetCardGrid
          items={shown}
          loading={loading}
          nowMs={nowMs}
          emptyText={emptyText}
          onDelete={openDeleteConfirm}
        />
      )}
      </section>

      {credentialsConfirmOpen ? (
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={closeCredentialsConfirm}
        >
          <div
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="fleet-credentials-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="fleet-credentials-title" className={styles.dialogTitle}>
              {t("批量更新客户端证书？", "Update client certificates?")}
            </h2>
            <p className={styles.dialogBody}>
              {t(
                "将为当前列表内的 ",
                "This queues credential renewal for the ",
              )}
              <strong>{agents.length}</strong>
              {t(
                " 台 Agent 排入证书续期命令（强制重新签发，并带上中间 CA 链）。命令在每台下次状态上报时执行，通常十几秒内生效；不会重启服务，也不改变 Agent 身份。",
                " listed agent(s) (forced re-issue with the intermediate CA chain). Each runs on its next status report, usually within seconds; nothing restarts and the agent identity is unchanged.",
              )}
              {truncated ? (
                <>
                  {" "}
                  {t(
                    "注意：列表被截断（共 ",
                    "Note: the list is truncated (",
                  )}
                  {total}
                  {t(" 台），只对已加载的这部分生效。", " in total); only the loaded agents are covered.")}
                </>
              ) : null}
            </p>
            {refreshCredentials.isError ? (
              <div className={styles.errorBanner} role="alert">
                {refreshCredentialsErrorMessage(refreshCredentials.error)}
              </div>
            ) : null}
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={closeCredentialsConfirm}
                disabled={refreshCredentials.isPending}
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={confirmRefreshCredentials}
                disabled={refreshCredentials.isPending || agents.length === 0}
              >
                {refreshCredentials.isPending
                  ? t("正在排队…", "Queuing…")
                  : t("确认更新", "Confirm update")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteTarget ? (
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={closeDeleteConfirm}
        >
          <div
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="fleet-delete-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="fleet-delete-title" className={styles.dialogTitle}>
              {t("确认删除这台 Agent？", "Delete this agent?")}
            </h2>
            <p className={styles.dialogBody}>
              {t("将删除 ", "This deletes ")}
              <code className={styles.code}>{deleteTarget.agentId}</code>
              {t(
                "，并连同它的实例、凭据与所有派生态数据一起清掉。",
                ", clearing its instance, credentials and all derived-state data along with it. ",
              )}
              <strong className={styles.dialogWarn}>
                {t("此操作不可恢复", "This cannot be undone")}
              </strong>
              {t(
                "；那台机器要重新接入必须重装（会得到一个新的 Agent ID）。",
                "; re-enrolling that machine requires a reinstall (it will get a new Agent ID).",
              )}
            </p>
            {remove.isError ? (
              <div className={styles.errorBanner} role="alert">
                {deleteErrorMessage(remove.error)}
              </div>
            ) : null}
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={closeDeleteConfirm}
                disabled={remove.isPending}
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="button"
                className={styles.dangerButton}
                onClick={confirmDelete}
                disabled={remove.isPending}
              >
                {remove.isPending
                  ? t("正在删除…", "Deleting…")
                  : t("确认删除", "Confirm delete")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
