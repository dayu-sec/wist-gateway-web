import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { ApiError, getAdminApiToken } from "../api";
import {
  useAgentKeyServices,
  useAgentWork,
  usePutKeyServiceGrants,
  useRequestDatabaseCollection,
} from "../hooks";
import { t } from "../i18n";
import {
  keyServiceAbnormalStage,
  keyServiceBlockedReason,
  keyServiceCollectionLabel,
  keyServiceCollectionReason,
  keyServiceCollectionText,
  keyServiceCollectionTone,
  keyServiceEndpointsText,
  keyServiceExposureLabel,
  keyServiceGrantText,
  pendingCollectionApprovalId,
} from "../lib/keyService";
import type { KeyServiceCollectionTone } from "../lib/keyService";
import { useRowSelection } from "../lib/rowSelection";
import {
  collectionDetailText,
  collectionLabelOf,
  collectionToneOf,
  standingStatusLabel,
} from "./agentWorkStatus";
import type { WorkTone } from "./agentWorkStatus";
import {
  groupKeyServicesByFamily,
  keyServiceInstanceLabel,
} from "./keyServiceFaceRows";
import type { AgentLocalCollectionView } from "../types";
import { AgentPageHeader } from "./AgentPageHeader";
import { KeyServiceEndpointsCell } from "./KeyServiceEndpointsCell";
import styles from "./SubsystemAgentKeyServicesPage.module.css";

/**
 * 主机页里的「关键服务」tab（`/agents/:id/key-services`）。
 *
 * 与观测菜单的「服务列表」（`/key-services`）分工：
 * - 服务列表回答「**整个机队**识别出了哪些服务、谁还没授权」；
 * - 这里回答「**这台机器**上识别出了什么」，只读 + 就地批准/忽略。
 *
 * 授权与采集正交（设计稿 `key-service-collection.md`）：
 * 「已授权」不等于「在采」；`intent` 是状态机希望采什么，`collection` 是实际状态。
 */
/** 需要「审批 + 自动开通账号」的数据库服务类型。 */
const DATABASE_SERVICE_TYPES = new Set(["postgres", "mysql", "doris"]);

/** 卡片里内联展示的实例行数；超出的是噪声（完整列表点下方下钻）。 */
const INLINE_INSTANCE_ROWS = 6;

/** 实例级状态色与标签同源（`keyServiceCollectionTone`）：不会出现红徽标写着「待审批」。 */
const CHIP_BY_TONE: Record<KeyServiceCollectionTone, string> = {
  ok: styles.chipOk,
  warn: styles.chipWarn,
  crit: styles.chipCrit,
  muted: styles.chipMuted,
};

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

export function SubsystemAgentKeyServicesPage() {
  const { agentId = "" } = useParams<{ agentId: string }>();
  const list = useAgentKeyServices(agentId);
  const putGrants = usePutKeyServiceGrants();
  const requestCollection = useRequestDatabaseCollection();
  const work = useAgentWork(agentId);
  const selection = useRowSelection();
  const [view, setView] = useState<"instances" | "collection">("instances");
  const [filterTypes, setFilterTypes] = useState<string[] | null>(null);

  const rows = list.data?.services ?? [];
  const counts = list.data?.counts;
  const visibleRows = filterTypes
    ? rows.filter((service) => filterTypes.includes(service.serviceType))
    : rows;
  const rowKeys = visibleRows.map((service) => service.key);
  const selectedKeys = selection.selectedKeys(rowKeys);
  const serviceTypeByKey = useMemo(
    () => new Map(rows.map((service) => [service.key, service.serviceType])),
    [rows],
  );
  // 全是数据库实例时「允许采集」实际是发起审批：按钮文案要跟行为一致。
  const selectedOnlyDatabase =
    selectedKeys.length > 0 &&
    selectedKeys.every((key) =>
      DATABASE_SERVICE_TYPES.has(serviceTypeByKey.get(key) ?? ""),
    );
  // 「恢复默认」（= 删掉这条人工决定）只对已表态的实例有意义；
  // 未表态的实例本来就没有例外可删，提交它只会得到 updated=0。
  const selectedManualKeys = rows
    .filter(
      (service) =>
        selection.isSelected(service.key) && service.grant !== "none",
    )
    .map((service) => service.key);

  // 服务面的「下发状态」来自工作视图（网关期望 + 本机自报），按 family 索引：
  // 关键服务记录里的 `collection` 只表示采集器启停，不等于工作是否失败。
  const workStatus = useMemo(() => {
    const map = new Map<
      string,
      { status: string; collection: AgentLocalCollectionView | null }
    >();
    for (const item of work.data?.standing ?? []) {
      const local = work.data?.local?.standing.find(
        (entry) => entry.workId === item.workId,
      );
      map.set(item.family, {
        status: item.status,
        collection: local?.collection ?? null,
      });
    }
    return map;
  }, [work.data]);

  // 「服务采集」：按服务面聚合本机实例（授权与是否真的在采）。
  //
  // 聚合口径（尤其「N 采集中」）在 `keyServiceFaceRows` 里固化成纯函数并有契约测试：
  // 实测优先，`collection` 只在旧网关没上报时回落。
  const faceGroups = useMemo(() => groupKeyServicesByFamily(rows), [rows]);

  const collectionChip = (tone: WorkTone) =>
    tone === "crit"
      ? styles.chipCrit
      : tone === "warn"
        ? styles.chipWarn
        : tone === "ok"
          ? styles.chipOk
          : styles.chipMuted;

  const decide = (action: "grant" | "deny" | "inherit", keys: string[]) => {
    if (keys.length === 0) return;
    if (action !== "grant") {
      putGrants.mutate(
        { keys, action },
        { onSuccess: () => selection.clear() },
      );
      return;
    }
    // 数据库实例不再直接写 grants.json：先发起采集审批，审批通过并开通账号后
    // 才由网关置 granted。其它服务面没有探针，保持直接授权。
    const databaseRequests = keys
      .filter((key) => DATABASE_SERVICE_TYPES.has(serviceTypeByKey.get(key) ?? ""))
      .map((key) => ({ key }));
    const directKeys = keys.filter(
      (key) => !databaseRequests.some((request) => request.key === key),
    );
    if (directKeys.length > 0) {
      putGrants.mutate({ keys: directKeys, action: "grant" });
    }
    if (databaseRequests.length > 0) {
      requestCollection.mutate(databaseRequests, {
        onSuccess: () => selection.clear(),
      });
    }
  };

  return (
    <div className={styles.container}>
      <AgentPageHeader
        agentId={agentId}
        active="key-services"
        badge={
          <span className={styles.badge}>
            {counts
              ? t("{total} 个服务", "{total} services", { total: counts.total })
              : t("关键服务", "Key services")}
          </span>
        }
      >
      </AgentPageHeader>
      <div className={styles.main}>

        <div className={styles.subTabs} role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={view === "instances"}
            className={`${styles.subTab} ${view === "instances" ? styles.subTabActive : ""}`}
            onClick={() => {
              selection.clear();
              setFilterTypes(null);
              setView("instances");
            }}
          >
            {t("服务实例", "Service instances")}
            <span className={styles.subTabCount}>{counts?.total ?? 0}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "collection"}
            className={`${styles.subTab} ${view === "collection" ? styles.subTabActive : ""}`}
            onClick={() => {
              selection.clear();
              setView("collection");
            }}
          >
            {t("服务采集", "Service collection")}
          </button>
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
          pendingCollectionApprovalId(requestCollection.error) === null ? (
            <div className={styles.errorBanner} role="alert">
              {loadErrorMessage(requestCollection.error)}
            </div>
          ) : (
            <div className={styles.notice} role="status">
              {t(
                "有实例已有一张待审批的采集申请，不用重复提交；审批并开通账号后会自动开始采集。",
                "Some instances already have a pending collection request; no need to resubmit — collection starts automatically once approved and the account is provisioned.",
              )}
            </div>
          )
        ) : null}
        {view === "instances" &&
        rows.some((service) => DATABASE_SERVICE_TYPES.has(service.serviceType)) ? (
          <div className={styles.notice} role="note">
            {t(
              "数据库实例的「申请采集」会生成一份开通计划：审批人必须用自己的私钥在 wist-approve 上外部签名，网关不会自签，页面上也没有「通过」按钮。",
              "Requesting collection for a database instance creates a provisioning plan: the approver must sign it externally with their own key in wist-approve. The gateway will not self-sign it, and there is no in-page “approve” button.",
            )}
          </div>
        ) : null}

        {view === "instances" ? (
          <>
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
              {t("这台机器还没有识别出关键服务", "No key services identified on this machine")}
            </strong>
            <span>
              {t(
                "需要 agentd 上报发现快照（DSNAP），且网关已开启关键服务订阅。快照约每 5 分钟更新一次；容器里的服务依赖镜像名，请使用 ≥ 0.51.2 的 agentd。",
                "agentd must report discovery snapshots (DSNAP) and the gateway must have the key-service subscriber enabled. Snapshots refresh about every 5 minutes; services in containers rely on image names, so use agentd ≥ 0.51.2.",
              )}
            </span>
          </div>
        ) : null}

        {filterTypes ? (
          <div className={styles.filterChip}>
            {t("筛选：{types}", "Filter: {types}", {
              types: filterTypes.join(" / "),
            })}
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => setFilterTypes(null)}
            >
              {t("清除", "Clear")}
            </button>
          </div>
        ) : null}

        {filterTypes && visibleRows.length === 0 ? (
          <div className={styles.empty}>
            <strong>
              {t("该采集面下没有实例", "No instances for this family")}
            </strong>
            <span>
              {t(
                "清掉筛选可以看到全部服务实例。",
                "Clear the filter to see every service instance.",
              )}
            </span>
          </div>
        ) : null}

        {rows.length > 0 && visibleRows.length > 0 ? (
          <>
            {selectedKeys.length > 0 ? (
              <div className={styles.batchBar} role="region" aria-label={t("批量授权", "Batch grant")}>
                <span className={styles.batchCount}>
                  {t("已选 {n} 个", "{n} selected", { n: selectedKeys.length })}
                </span>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={putGrants.isPending || requestCollection.isPending}
                  title={
                    selectedOnlyDatabase
                      ? t(
                          "数据库实例先提交采集审批；审批需审批人用私钥外部签名（网关不自签），通过并开通账号后自动开始采集。",
                          "Database instances go through collection approval; the approver signs externally with their key (the gateway will not self-sign), and collection starts after approval and account provisioning.",
                        )
                      : undefined
                  }
                  onClick={() => decide("grant", selectedKeys)}
                >
                  {selectedOnlyDatabase
                    ? t("申请采集", "Request collection")
                    : t("允许采集", "Allow")}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={putGrants.isPending || requestCollection.isPending}
                  onClick={() => decide("deny", selectedKeys)}
                >
                  {t("禁止采集", "Deny")}
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={
                    putGrants.isPending ||
                    requestCollection.isPending ||
                    selectedManualKeys.length === 0
                  }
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
                    <th>{t("服务", "Service")}</th>
                    <th>{t("位置", "Location")}</th>
                    <th>{t("授权", "Grant")}</th>
                    <th>{t("采集", "Collection")}</th>
                    <th>{t("状态", "State")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((service) => {
                    return (
                      <tr
                        key={service.key}
                        className={
                          selection.isSelected(service.key) ? styles.rowSelected : undefined
                        }
                      >
                        <td className={styles.checkCell}>
                          <input
                            type="checkbox"
                            aria-label={t("选择 {key}", "Select {key}", { key: service.key })}
                            checked={selection.isSelected(service.key)}
                            onChange={() => selection.toggle(service.key)}
                          />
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
                        <td title={keyServiceBlockedReason(service) || undefined}>
                          {keyServiceCollectionText(service)}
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

                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

          </>
        ) : (
          <section
            className={styles.facesPanel}
            aria-labelledby="agent-service-collection-title"
          >
            <header className={styles.facesHead}>
              <h2
                className={styles.facesTitle}
                id="agent-service-collection-title"
              >
                {t("服务采集", "Service collection")}
              </h2>
              <span className={styles.facesHint}>
                {t(
                  "一个采集面一张卡，卡内按实例列出实际状态（agentd 逐目标上报）。授权仍按实例做；点「查看实例」回到服务实例并筛出该面。",
                  "One card per collection family, listing each instance's actual state from the agent's per-target report. Grants stay per instance — click “View instances” to filter the instance list by this family.",
                )}
              </span>
            </header>
            {faceGroups.length === 0 ? (
              <div className={styles.empty}>
                <strong>
                  {t("还没有可聚合的服务实例", "No service instances to group yet")}
                </strong>
                <span>
                  {t(
                    "需要 Admin Token，且这台机器已上报发现快照；服务实例出现后，这里按采集面聚合。",
                    "An Admin Token is required and this host must have reported a discovery snapshot; once service instances appear they are grouped by collection family here.",
                  )}
                </span>
              </div>
            ) : null}
            <ul className={styles.familyCards}>
              {faceGroups.map((group) => {
                const info = group.family
                  ? workStatus.get(group.family)
                  : undefined;
                const collection = info?.collection ?? null;
                const types = [...group.types].sort();
                return (
                  <li key={group.family ?? "none"} className={styles.familyCard}>
                    <div className={styles.familyHead}>
                      <span className={styles.familyName}>
                        {group.family ?? t("暂无采集面", "No collector yet")}
                      </span>
                      {group.family === null ? (
                        <span className={styles.chipMuted}>
                          {t("该类型暂无采集面", "No collector for this type")}
                        </span>
                      ) : info ? (
                        <>
                          <span className={styles.chipMuted}>
                            {standingStatusLabel(info.status)}
                          </span>
                          {collection ? (
                            <span className={collectionChip(collectionToneOf(collection))}>
                              {collectionLabelOf(collection)}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className={styles.chipMuted}>
                          {t("未下发", "Not dispatched")}
                        </span>
                      )}
                    </div>
                    <p className={styles.familyMeta}>
                      {t(
                        "{types} × {n} · {collectable} 可采 · {granted} 已授权 · {collecting} 采集中",
                        "{types} × {n} · {collectable} collectable · {granted} granted · {collecting} collecting",
                        {
                          types: types.join(" / "),
                          n: group.total,
                          collectable: group.collectable,
                          granted: group.granted,
                          collecting: group.collecting,
                        },
                      )}
                      {group.failing > 0 ? (
                        <>
                          {" · "}
                          <span className={styles.familyFailing}>
                            {t("{n} 失败", "{n} failing", { n: group.failing })}
                          </span>
                        </>
                      ) : null}
                    </p>
                    {/* 分实例：面级聚合指不出「哪个库没采上」，而 agentd 已经逐目标上报。 */}
                    <ul className={styles.instanceList}>
                      {group.instances.slice(0, INLINE_INSTANCE_ROWS).map((service) => {
                        // 只有「真失败」才贴 agentd 的错误文本：待审批 / 未开通时
                        // 「读不到密码文件」是流程的预期结果，贴出来只会让人去修库。
                        // 与徒标同源（`keyServiceCollectionTone`），不会两边说法不一致。
                        const tone = keyServiceCollectionTone(service);
                        const reason = keyServiceCollectionReason(service);
                        return (
                          <li key={service.key} className={styles.instanceRow}>
                            <span
                              className={styles.instanceName}
                              title={service.key}
                            >
                              {keyServiceInstanceLabel(service)}
                            </span>
                            <span className={CHIP_BY_TONE[tone]}>
                              {keyServiceCollectionLabel(service)}
                            </span>
                            {service.grant !== "granted" ? (
                              <span className={styles.instanceGrant}>
                                {keyServiceGrantText(service)}
                              </span>
                            ) : null}
                            {reason ? (
                              <span className={styles.instanceReason} title={reason}>
                                {reason}
                              </span>
                            ) : null}
                          </li>
                        );
                      })}
                      {group.instances.length > INLINE_INSTANCE_ROWS ? (
                        <li className={styles.instanceMore}>
                          {t(
                            "还有 {n} 个实例（见下方完整列表）",
                            "{n} more instance(s) — see the full list below",
                            { n: group.instances.length - INLINE_INSTANCE_ROWS },
                          )}
                        </li>
                      ) : null}
                    </ul>
                    {collection ? (
                      <p className={styles.familyDetail}>
                        {collectionDetailText(collection)}
                      </p>
                    ) : null}
                    <button
                      type="button"
                      className={`${styles.linkButton} ${styles.familyLink}`}
                      onClick={() => {
                        setFilterTypes(types);
                        setView("instances");
                      }}
                    >
                      {t("查看 {n} 个实例 →", "View {n} instances →", {
                        n: group.total,
                      })}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
