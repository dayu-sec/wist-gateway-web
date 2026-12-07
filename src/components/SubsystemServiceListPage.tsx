import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError, getAdminApiToken } from "../api";
import {
  useKeyServices,
  usePutKeyServiceGrants,
  useRegisteredAgents,
  useRequestDatabaseCollection,
} from "../hooks";
import { t } from "../i18n";
import {
  KEY_SERVICE_CATEGORIES,
  keyServiceAbnormalStage,
  keyServiceBlockedReason,
  keyServiceCategoryLabel,
  keyServiceCategoryOf,
  keyServiceCollectionLabel,
  keyServiceCollectionReason,
  keyServiceCollectionTone,
  keyServiceEndpointsText,
  keyServiceExposureLabel,
  keyServiceGrantText,
  keyServiceReachabilityLabel,
  keyServiceReachabilityOf,
  pendingCollectionApprovalId,
} from "../lib/keyService";
import type {
  KeyServiceCategory,
  KeyServiceCollectionTone,
  KeyServiceReachability,
} from "../lib/keyService";
import { useRowSelection } from "../lib/rowSelection";
import { KeyServiceEndpointsCell } from "./KeyServiceEndpointsCell";
import pageStyles from "./SubsystemServiceListPage.module.css";
import styles from "./SubsystemAgentKeyServicesPage.module.css";

/**
 * 「服务列表」页（路由 `/key-services`，观测菜单）。
 *
 * 主机页的「关键服务」回答「**这台机器**上有什么」；这一页回答「**整个机队**识别出了
 * 哪些服务、谁还没授权」。数据来自同一份 `/key-services` 快照（不带 `host_id`）。
 *
 * 授权口径与主机页完全一致（同一组接口 / 同一套判定）：
 * - 数据库（postgres / mysql / doris）走 `POST /key-services/collection-requests`，
 *   生成审批单，签发并开通账号后才真正开始采集；
 * - 其它服务面没有凭据投放，直接写实例级 grant。
 */

/** 需要「审批 + 自动开通账号」的数据库服务类型。 */
const DATABASE_SERVICE_TYPES = new Set(["postgres", "mysql", "doris"]);

/** 实例级状态色与标签同源（`keyServiceCollectionTone`）：不会出现红徽标写着「待审批」。 */
const CHIP_BY_TONE: Record<KeyServiceCollectionTone, string> = {
  ok: styles.chipOk,
  warn: styles.chipWarn,
  crit: styles.chipCrit,
  muted: styles.chipMuted,
};

type GrantAction = "grant" | "deny" | "inherit";

function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return t(
        "Admin Token 缺失或无效：点右上角钥匙按钮，粘贴 Admin Token 后点击「应用」。",
        "Admin Token missing or invalid: click the key button in the top bar, paste the Admin Token and click “Apply”.",
      );
    }
    if (error.status === 404) {
      return t(
        "网关没有关键服务接口（HTTP 404）：正在运行的 gateway 很可能是旧构建。",
        "The gateway has no key-service endpoint (HTTP 404): the running gateway is probably an older build.",
      );
    }
    return error.detail
      ? t(
          "网关返回 HTTP {status}：{detail}",
          "The gateway returned HTTP {status}: {detail}",
          { status: error.status, detail: error.detail },
        )
      : t(
          "网关返回 HTTP {status}，请检查网关日志。",
          "The gateway returned HTTP {status}; check the gateway logs.",
          { status: error.status },
        );
  }
  return t(
    "读取失败：响应不符合当前契约，请检查网关与前端版本。",
    "Load failed: the response does not match the current contract. Check the gateway and front-end versions.",
  );
}

export function SubsystemServiceListPage() {
  const list = useKeyServices();
  const agents = useRegisteredAgents();
  const putGrants = usePutKeyServiceGrants();
  const requestCollection = useRequestDatabaseCollection();
  const selection = useRowSelection();

  const [hostFilter, setHostFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<KeyServiceCategory | "">("");
  const [reachabilityFilter, setReachabilityFilter] = useState<
    KeyServiceReachability | ""
  >("");
  const [grantFilter, setGrantFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [query, setQuery] = useState("");

  const rows = list.data?.services ?? [];
  const counts = list.data?.counts;
  // 重复申请：网关回 409 = 这个实例已经有一张待审批的单。这是**流程状态**，不是错误，
  // 不能用红错栏、更不能把带 64 位容器 ID 的原文直接贴给人看。
  const pendingApproval = requestCollection.isError
    ? pendingCollectionApprovalId(requestCollection.error)
    : null;

  const hostNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const agent of agents.data ?? []) {
      const name = agent.hostname.trim();
      map.set(agent.agentId, name || agent.agentId);
    }
    return map;
  }, [agents.data]);

  const hostOptions = useMemo(() => {
    const ids = [...new Set(rows.map((service) => service.hostId))];
    ids.sort((left, right) =>
      (hostNames.get(left) ?? left).localeCompare(hostNames.get(right) ?? right),
    );
    return ids;
  }, [rows, hostNames]);

  const typeOptions = useMemo(
    () => [...new Set(rows.map((service) => service.serviceType))].sort(),
    [rows],
  );

  const visibleRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((service) => {
      if (hostFilter && service.hostId !== hostFilter) return false;
      if (typeFilter && service.serviceType !== typeFilter) return false;
      if (
        categoryFilter &&
        keyServiceCategoryOf(service.serviceType) !== categoryFilter
      ) {
        return false;
      }
      if (
        reachabilityFilter &&
        keyServiceReachabilityOf(service) !== reachabilityFilter
      ) {
        return false;
      }
      if (grantFilter && service.grant !== grantFilter) return false;
      if (stageFilter && service.stage !== stageFilter) return false;
      if (!needle) return true;
      const haystack = [
        service.key,
        service.serviceType,
        service.identity.kind,
        service.identity.value,
        service.hostId,
        hostNames.get(service.hostId) ?? "",
        keyServiceEndpointsText(service),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [
    rows,
    hostFilter,
    typeFilter,
    categoryFilter,
    reachabilityFilter,
    grantFilter,
    stageFilter,
    query,
    hostNames,
  ]);

  const rowKeys = visibleRows.map((service) => service.key);
  const selectedKeys = selection.selectedKeys(rowKeys);
  const rowByKey = useMemo(
    () => new Map(rows.map((service) => [service.key, service])),
    [rows],
  );
  const serviceTypeByKey = useMemo(
    () => new Map(rows.map((service) => [service.key, service.serviceType])),
    [rows],
  );
  // 数据库实例即使已授权，也要能再发起采集审批（用于补投放凭据）；
  // 非数据库的已授权实例再点「允许」只是白写一次，先滤掉。
  const selectedGrantableKeys = selectedKeys.filter((key) => {
    const grant = rowByKey.get(key)?.grant ?? "none";
    return DATABASE_SERVICE_TYPES.has(serviceTypeByKey.get(key) ?? "")
      ? grant !== "denied"
      : grant !== "granted";
  });
  // 「恢复默认」只对已表态的实例有意义；未表态的本就没有例外可删。
  const selectedManualKeys = selectedKeys.filter(
    (key) => (rowByKey.get(key)?.grant ?? "none") !== "none",
  );
  // 全是数据库实例时「允许采集」实际是发起审批：按钮文案要跟行为一致。
  const selectedOnlyDatabase =
    selectedGrantableKeys.length > 0 &&
    selectedGrantableKeys.every((key) =>
      DATABASE_SERVICE_TYPES.has(serviceTypeByKey.get(key) ?? ""),
    );

  const busy = putGrants.isPending || requestCollection.isPending;

  function decide(action: GrantAction, keys: string[]) {
    if (keys.length === 0) return;
    if (action !== "grant") {
      putGrants.mutate(
        { keys, action },
        { onSuccess: () => selection.clear() },
      );
      return;
    }
    // 数据库实例先走审批；其它服务面没有凭据投放，直接写 grant。
    const databaseKeys = keys.filter((key) =>
      DATABASE_SERVICE_TYPES.has(serviceTypeByKey.get(key) ?? ""),
    );
    const directKeys = keys.filter(
      (key) =>
        !DATABASE_SERVICE_TYPES.has(serviceTypeByKey.get(key) ?? "") &&
        (rowByKey.get(key)?.grant ?? "none") !== "granted",
    );
    if (directKeys.length > 0) {
      putGrants.mutate({ keys: directKeys, action: "grant" });
    }
    if (databaseKeys.length > 0) {
      requestCollection.mutate(
        databaseKeys.map((key) => ({ key })),
        { onSuccess: () => selection.clear() },
      );
    }
  }

  function clearFilters() {
    setHostFilter("");
    setTypeFilter("");
    setCategoryFilter("");
    setReachabilityFilter("");
    setGrantFilter("");
    setStageFilter("");
    setQuery("");
  }

  const filtersActive =
    hostFilter !== "" ||
    typeFilter !== "" ||
    categoryFilter !== "" ||
    reachabilityFilter !== "" ||
    grantFilter !== "" ||
    stageFilter !== "" ||
    query.trim() !== "";

  return (
    <div className={styles.container}>
      <main className={styles.main}>
        <header className={pageStyles.pageHeader}>
          <div>
            <h1 className={pageStyles.pageTitle}>
              {t("服务列表", "Service list")}
            </h1>
            <p className={pageStyles.pageHint}>
              {t(
                "整个机队从发现快照里识别出的关键服务实例。勾选后批量授权；数据库实例会先提交采集审批，签名并开通账号后才开始采集。",
                "Key services identified across the whole fleet from discovery snapshots. Select rows to grant in bulk; database instances go through collection approval first and start collecting only after signing and account provisioning.",
              )}
            </p>
          </div>
          <Link className={pageStyles.crossLink} to="/hosts">
            {t("按主机查看 →", "By host →")}
          </Link>
        </header>

        {counts ? (
          <div className={pageStyles.summary}>
            <span>
              {t("共 {n} 个实例", "{n} instances", { n: counts.total })}
            </span>
            <span>
              {t("已授权 {n}", "{n} granted", { n: counts.granted })}
            </span>
            <span>
              {t("未表态 {n}", "{n} pending", { n: counts.pending })}
            </span>
            <span>{t("已拒绝 {n}", "{n} denied", { n: counts.denied })}</span>
            <span>
              {t("当前显示 {n}", "{n} shown", { n: visibleRows.length })}
            </span>
          </div>
        ) : null}

        <div className={pageStyles.toolbar}>
          <input
            type="search"
            className={pageStyles.searchInput}
            placeholder={t(
              "搜索主机 / 服务类型 / 实例 / 端点",
              "Search host, service type, instance, or endpoint",
            )}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <select
            className={pageStyles.select}
            aria-label={t("按主机筛选", "Filter by host")}
            value={hostFilter}
            onChange={(event) => setHostFilter(event.target.value)}
          >
            <option value="">{t("全部主机", "All hosts")}</option>
            {hostOptions.map((hostId) => (
              <option key={hostId} value={hostId}>
                {hostNames.get(hostId) ?? hostId}
              </option>
            ))}
          </select>
          <select
            className={pageStyles.select}
            aria-label={t("按可达性筛选", "Filter by reachability")}
            value={reachabilityFilter}
            onChange={(event) =>
              setReachabilityFilter(
                event.target.value as KeyServiceReachability | "",
              )
            }
          >
            <option value="">{t("全部可达性", "All reachability")}</option>
            <option value="published">
              {keyServiceReachabilityLabel("published")}
            </option>
            <option value="container">
              {keyServiceReachabilityLabel("container")}
            </option>
            <option value="internal">
              {keyServiceReachabilityLabel("internal")}
            </option>
          </select>
          <select
            className={pageStyles.select}
            aria-label={t("按服务类别筛选", "Filter by category")}
            value={categoryFilter}
            onChange={(event) =>
              setCategoryFilter(event.target.value as KeyServiceCategory | "")
            }
          >
            <option value="">{t("全部类别", "All categories")}</option>
            {KEY_SERVICE_CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {keyServiceCategoryLabel(category)}
              </option>
            ))}
          </select>
          <select
            className={pageStyles.select}
            aria-label={t("按服务类型筛选", "Filter by service type")}
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
          >
            <option value="">{t("全部类型", "All types")}</option>
            {KEY_SERVICE_CATEGORIES.map((category) => {
              const types = typeOptions.filter(
                (type) => keyServiceCategoryOf(type) === category,
              );
              if (types.length === 0) return null;
              return (
                <optgroup
                  key={category}
                  label={keyServiceCategoryLabel(category)}
                >
                  {types.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          <select
            className={pageStyles.select}
            aria-label={t("按授权状态筛选", "Filter by grant")}
            value={grantFilter}
            onChange={(event) => setGrantFilter(event.target.value)}
          >
            <option value="">{t("全部授权状态", "All grants")}</option>
            <option value="none">{t("未表态", "No grant")}</option>
            <option value="granted">{t("已授权", "Granted")}</option>
            <option value="denied">{t("已拒绝", "Denied")}</option>
          </select>
          <select
            className={pageStyles.select}
            aria-label={t("按生命周期筛选", "Filter by stage")}
            value={stageFilter}
            onChange={(event) => setStageFilter(event.target.value)}
          >
            <option value="">{t("全部状态", "All stages")}</option>
            <option value="candidate">{t("候选", "Candidate")}</option>
            <option value="active">{t("在用", "In use")}</option>
            <option value="suspect">{t("疑似消失", "Suspect")}</option>
            <option value="pending_revoke">{t("待撤销", "Pending revoke")}</option>
            <option value="revoked">{t("已撤销", "Revoked")}</option>
            <option value="ignored">{t("已忽略", "Ignored")}</option>
          </select>
          {filtersActive ? (
            <button type="button" className={styles.linkButton} onClick={clearFilters}>
              {t("清除筛选", "Clear filters")}
            </button>
          ) : null}
        </div>

        {list.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(list.error)}
          </div>
        ) : null}

        {putGrants.isSuccess ? (
          <div className={styles.notice} role="status">
            {t(
              "已提交（{n} 个实例）。状态机在下一轮轮询（约 10 秒）后重新判定。",
              "Submitted ({n} instances). The state machine re-evaluates on its next tick (about 10 seconds).",
              { n: putGrants.data.updated },
            )}
          </div>
        ) : null}

        {putGrants.isError ? (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(putGrants.error)}
          </div>
        ) : null}

        {requestCollection.isSuccess ? (
          <div className={styles.notice} role="status">
            {t(
              "已提交采集审批：{ids}。审批需由审批人用私钥在 wist-approve 上外部签名（网关不自签）；通过并完成账号开通后，采集面会自动开启。",
              "Collection approval requested: {ids}. The approver must sign it externally with their key in wist-approve (the gateway will not self-sign); collection starts automatically after approval and account provisioning.",
              {
                ids: requestCollection.data
                  .map((item) => item.approvalId)
                  .join(", "),
              },
            )}
          </div>
        ) : null}

        {requestCollection.isError ? (
          pendingApproval === null ? (
            <div className={styles.errorBanner} role="alert">
              {loadErrorMessage(requestCollection.error)}
            </div>
          ) : (
            <div className={styles.notice} role="status">
              {pendingApproval
                ? t(
                    "这个实例已有一张待审批的采集申请（{id}），不用重复提交；审批并开通账号后会自动开始采集。",
                    "This instance already has a pending collection request ({id}); no need to resubmit — collection starts automatically once it is approved and the account is provisioned.",
                    { id: pendingApproval },
                  )
                : t(
                    "这个实例已有一张待审批的采集申请，不用重复提交；审批并开通账号后会自动开始采集。",
                    "This instance already has a pending collection request; no need to resubmit — collection starts automatically once it is approved and the account is provisioned.",
                  )}{" "}
              <Link className={pageStyles.crossLink} to="/approvals">
                {t("去审批页查看 →", "Open approvals →")}
              </Link>
            </div>
          )
        ) : null}

        {!getAdminApiToken() ? (
          <div className={styles.empty} role="status">
            <strong>{t("未设置 Admin Token", "No Admin Token")}</strong>
            <span>
              {t(
                "在右上角钥匙按钮里填入 Admin Token 后才会向管理面请求数据。",
                "Enter the Admin Token via the key button in the top bar to query the admin plane.",
              )}
            </span>
          </div>
        ) : list.isLoading ? (
          <div className={styles.empty} role="status">
            {t("正在读取…", "Loading…")}
          </div>
        ) : !list.isError && rows.length === 0 ? (
          <div className={styles.empty}>
            <strong>
              {t("还没有识别出任何关键服务", "No key services identified yet")}
            </strong>
            <span>
              {t(
                "需要各主机 agentd 上报发现快照（DSNAP），且网关已开启关键服务订阅。快照约每 5 分钟更新一次。",
                "Hosts must report discovery snapshots (DSNAP) and the gateway must have the key-service subscriber enabled. Snapshots refresh about every 5 minutes.",
              )}
            </span>
          </div>
        ) : null}

        {rows.length > 0 && visibleRows.length === 0 ? (
          <div className={styles.empty}>
            <strong>{t("当前筛选没有匹配实例", "No instances match the filters")}</strong>
            <span>
              {t("清掉筛选可以看到全部服务实例。", "Clear the filters to see every service instance.")}
            </span>
          </div>
        ) : null}

        {visibleRows.length > 0 ? (
          <>
            {selectedKeys.length > 0 ? (
              <div
                className={styles.batchBar}
                role="region"
                aria-label={t("批量授权", "Batch grant")}
              >
                <span className={styles.batchCount}>
                  {t("已选 {n} 个", "{n} selected", { n: selectedKeys.length })}
                </span>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy || selectedGrantableKeys.length === 0}
                  title={
                    selectedOnlyDatabase
                      ? t(
                          "数据库实例先提交采集审批；审批需审批人用私钥外部签名（网关不自签），通过并开通账号后自动开始采集。",
                          "Database instances go through collection approval; the approver signs externally with their key (the gateway will not self-sign), and collection starts after approval and account provisioning.",
                        )
                      : undefined
                  }
                  onClick={() => decide("grant", selectedGrantableKeys)}
                >
                  {selectedOnlyDatabase
                    ? t("申请采集", "Request collection")
                    : t("允许采集", "Allow")}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={busy}
                  onClick={() => decide("deny", selectedKeys)}
                >
                  {t("禁止采集", "Deny")}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={busy || selectedManualKeys.length === 0}
                  title={t(
                    "只清除选中实例里的人工决定；没有人工决定的实例不受影响",
                    "Only clears manual decisions among the selected instances",
                  )}
                  onClick={() => decide("inherit", selectedManualKeys)}
                >
                  {t("恢复默认", "Reset to default")}
                </button>
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={selection.clear}
                >
                  {t("取消选择", "Clear")}
                </button>
              </div>
            ) : null}

            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th className={styles.checkCell}>
                      <input
                        type="checkbox"
                        aria-label={t("全选", "Select all")}
                        checked={selection.allSelected(rowKeys)}
                        onChange={() => selection.toggleAll(rowKeys)}
                      />
                    </th>
                    <th>{t("主机", "Host")}</th>
                    <th>{t("服务", "Service")}</th>
                    <th>{t("端点", "Endpoints")}</th>
                    <th>{t("授权", "Grant")}</th>
                    <th>{t("采集", "Collection")}</th>
                    <th>{t("状态", "State")}</th>
                    <th>{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((service) => {
                    const tone = keyServiceCollectionTone(service);
                    const reason =
                      keyServiceCollectionReason(service) ||
                      keyServiceBlockedReason(service) ||
                      undefined;
                    const isDatabase = DATABASE_SERVICE_TYPES.has(
                      service.serviceType,
                    );
                    // 数据库：已授权也能再申请（补投放凭据）；被拒绝要先「恢复默认」。
                    // 其它服务面：已授权就不必再允许。
                    const canGrant = isDatabase
                      ? service.grant !== "denied"
                      : service.grant !== "granted";
                    // 已经在审批链路里的数据库实例：动作位直接显示「待审批 / 待签发」（可点去审批页），
                    // 而不是继续挂一个点了就 409 的「申请采集」。
                    const provisioningState = service.provisioning?.state;
                    const awaitingApproval =
                      isDatabase &&
                      (provisioningState === "pending" ||
                        provisioningState === "approved");
                    return (
                      <tr
                        key={service.key}
                        className={
                          selection.isSelected(service.key)
                            ? styles.rowSelected
                            : undefined
                        }
                      >
                        <td className={styles.checkCell}>
                          <input
                            type="checkbox"
                            aria-label={t("选择 {key}", "Select {key}", {
                              key: service.key,
                            })}
                            checked={selection.isSelected(service.key)}
                            onChange={() => selection.toggle(service.key)}
                          />
                        </td>
                        <td>
                          <Link
                            className={pageStyles.hostLink}
                            to={`/agents/${encodeURIComponent(service.hostId)}/key-services`}
                            title={service.hostId}
                          >
                            {hostNames.get(service.hostId) ?? service.hostId}
                          </Link>
                          <span className={pageStyles.hostId}>
                            {service.hostId}
                          </span>
                        </td>
                        <td>
                          <div className={styles.serviceName}>
                            <span className={styles.typeName}>
                              {service.serviceType}
                            </span>
                            {service.exposure !== "published" ? (
                              <span className={styles.internalBadge}>
                                {keyServiceExposureLabel(service.exposure)}
                              </span>
                            ) : null}
                          </div>
                          <span className={styles.serviceMeta}>
                            {service.version ?? "—"}
                            {service.identity.value !== service.serviceType
                              ? ` · ${service.identity.kind}:${service.identity.value}`
                              : ""}
                          </span>
                        </td>
                        <td
                          className={styles.mono}
                          title={keyServiceEndpointsText(service)}
                        >
                          <KeyServiceEndpointsCell service={service} />
                        </td>
                        <td>{keyServiceGrantText(service)}</td>
                        <td title={reason}>
                          <span className={CHIP_BY_TONE[tone]}>
                            {keyServiceCollectionLabel(service)}
                          </span>
                        </td>
                        <td>
                          {keyServiceAbnormalStage(service) ? (
                            <span className={styles.stageBadge}>
                              {keyServiceAbnormalStage(service)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <div className={pageStyles.rowActions}>
                            {awaitingApproval ? (
                              <Link
                                className={styles.linkButton}
                                to="/approvals"
                                title={service.provisioning?.approvalId || undefined}
                              >
                                {provisioningState === "pending"
                                  ? t("待审批", "Pending")
                                  : t("待签发", "Signing")}
                              </Link>
                            ) : canGrant ? (
                              <button
                                type="button"
                                className={styles.linkButton}
                                disabled={busy}
                                onClick={() => decide("grant", [service.key])}
                              >
                                {isDatabase
                                  ? t("申请采集", "Request collection")
                                  : t("允许采集", "Allow")}
                              </button>
                            ) : null}
                            {service.grant !== "denied" ? (
                              <button
                                type="button"
                                className={styles.linkButton}
                                disabled={busy}
                                onClick={() => decide("deny", [service.key])}
                              >
                                {t("禁止", "Deny")}
                              </button>
                            ) : null}
                            {service.grant !== "none" ? (
                              <button
                                type="button"
                                className={styles.linkButton}
                                disabled={busy}
                                onClick={() => decide("inherit", [service.key])}
                              >
                                {t("恢复默认", "Reset")}
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
}
