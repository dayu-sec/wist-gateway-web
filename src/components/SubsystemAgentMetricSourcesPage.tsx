import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import {
  ApiError,
  hasAdminAuth,
  isRateLimitedError,
  type FileMetricSourceView,
} from "../api";
import {
  useDeleteFileMetricSource,
  useFileMetricSources,
  useUpsertFileMetricSource,
} from "../hooks";
import { t } from "../i18n";
import {
  applyFileMetricSourcePreset,
  deriveFileMetricSourceId,
  emptyFileMetricSourceDraft,
  FILE_METRIC_SOURCE_PRESETS,
  fileMetricSourceDraftFromView,
  validateFileMetricSourceDraft,
  type FileMetricSourceDraft,
} from "../lib/fileMetricSources";
import { AgentPageHeader } from "./AgentPageHeader";
import { adminApiErrorMessage, adminUnauthorizedMessage } from "./adminApiError";
import { RateLimitNotice } from "./RateLimitNotice";
import styles from "./SubsystemAgentMetricSourcesPage.module.css";

function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return adminUnauthorizedMessage(error);
    if (error.status === 404) {
      return t(
        "网关没有这台 Agent，或网关还没有指标采集接口（HTTP 404）：先确认 agent_id，再检查网关是否为最新构建。",
        "The gateway has no such agent, or no file-metric-sources endpoint (HTTP 404): check the agent_id, then whether the gateway is a current build.",
      );
    }
  }
  return adminApiErrorMessage(error);
}

function workStatusLabel(status: string): string {
  switch (status) {
    case "active":
      return t("已下发", "Dispatched");
    case "revoked":
      return t("已撤销", "Revoked");
    default:
      return t("未配置", "Not configured");
  }
}

function workStatusTone(status: string): string {
  switch (status) {
    case "active":
      return styles.statusActive;
    case "revoked":
      return styles.statusRevoked;
    default:
      return styles.statusNone;
  }
}

/**
 * 每机「指标文件来源」（`ApplicationMetrics` 面的 `FileMetrics` 常驻工作）。
 *
 * 页面只配置**机制参数**（文件路径、周期、字段名、label 白名单），
 * 不改写指标名/值语义 —— agentd 按记录原样透传。
 */
export function SubsystemAgentMetricSourcesPage() {
  const { agentId = "" } = useParams<{ agentId: string }>();
  const query = useFileMetricSources(agentId);
  const upsert = useUpsertFileMetricSource(agentId);
  const remove = useDeleteFileMetricSource(agentId);

  const { reset: resetUpsert } = upsert;
  const { reset: resetRemove } = remove;

  const [draft, setDraft] = useState<FileMetricSourceDraft>(
    emptyFileMetricSourceDraft,
  );
  /** 正在编辑的 `source_id`；`null` = 新增。 */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  useEffect(() => {
    setDraft(emptyFileMetricSourceDraft());
    setEditingId(null);
    setErrors([]);
    setConfirmDelete(null);
    resetUpsert();
    resetRemove();
  }, [agentId, resetUpsert, resetRemove]);

  const { data, isLoading, isError, error } = query;
  const roots = data?.allowedSourceRoots ?? [];
  const busy = upsert.isPending || remove.isPending;

  function update(patch: Partial<FileMetricSourceDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors([]);
  }

  function applyPreset(preset: (typeof FILE_METRIC_SOURCE_PRESETS)[number]) {
    setDraft((current) => applyFileMetricSourcePreset(preset, current));
    setErrors([]);
  }

  function startEdit(source: FileMetricSourceView) {
    setDraft({
      ...fileMetricSourceDraftFromView(source),
      startupPosition: "tail",
    });
    setEditingId(source.sourceId);
    setErrors([]);
    setConfirmDelete(null);
    resetUpsert();
    resetRemove();
  }

  function cancelEdit() {
    setDraft(emptyFileMetricSourceDraft());
    setEditingId(null);
    setErrors([]);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const sourceId =
      editingId ??
      deriveFileMetricSourceId(
        draft.path,
        (data?.sources ?? []).map((source) => source.sourceId),
      );
    const validated = validateFileMetricSourceDraft(
      { ...draft, sourceId, startupPosition: "tail" },
      roots,
    );
    if (!validated.ok) {
      setErrors(validated.errors);
      return;
    }
    setErrors([]);
    upsert.mutate(
      { sourceId, payload: validated.payload },
      {
        onSuccess: () => {
          setDraft(emptyFileMetricSourceDraft());
          setEditingId(null);
        },
      },
    );
  }

  return (
    <div className={styles.container}>
      <AgentPageHeader
        agentId={agentId}
        active="metric-sources"
        badge={
          data ? (
            <span
              className={`${styles.statusChip} ${workStatusTone(data.workStatus)}`}
            >
              {t("指标采集：", "Metric collection: ")}
              {workStatusLabel(data.workStatus)}
            </span>
          ) : null
        }
      >
        <p className={styles.subtitle}>
          {t(
            "采集本机文件里的指标记录（如 wparse monitor.jsonl），原样透传指标名 / 值 / 时间戳 / label。",
            "Collect metric records from a local file (e.g. wparse monitor.jsonl) and pass name / value / timestamp / labels through unchanged.",
          )}
        </p>
      </AgentPageHeader>

      {isError ? (
        isRateLimitedError(error) ? (
          <div className={styles.noticeWrap}>
            <RateLimitNotice error={error} />
          </div>
        ) : (
          <div className={styles.errorBanner} role="alert">
            {loadErrorMessage(error)}
          </div>
        )
      ) : null}

      {!isError && !isLoading && !data ? (
        <div className={styles.idleNotice} role="status">
          {hasAdminAuth()
            ? t(
                "尚未取到配置，用右上角「刷新」重试。",
                "No configuration yet; retry with “Refresh” in the top-right corner.",
              )
            : t(
                "未登录：请先在登录页输入网关管理令牌后再查看数据。",
                "Not signed in: enter the gateway admin token on the login page before viewing data.",
              )}
        </div>
      ) : null}

      {isLoading ? (
        <div className={styles.skeletonWrap}>
          {[0, 1].map((index) => (
            <div key={index} className={styles.skeletonPanel} />
          ))}
        </div>
      ) : null}

      {data ? (
        <div className={styles.body}>
          <section className={styles.card}>
            <header className={styles.cardHeader}>
              <h2 className={styles.title}>
                {editingId
                  ? t("编辑指标采集", "Edit metric collection")
                  : t("新增指标采集", "Add metric collection")}
              </h2>
            </header>

            {roots.length === 0 ? (
              <p className={styles.warningNote}>
                {t(
                  "网关没有给出 allowed_source_roots（采集目录空白），暂时无法新增来源。",
                  "The gateway reported no allowed_source_roots (empty collection config), so new sources cannot be added yet.",
                )}
              </p>
            ) : (
              <p className={styles.hint}>
                {t("允许的路径 roots：", "Allowed path roots: ")}
                <code>{roots.join("  ")}</code>
              </p>
            )}

            <form className={styles.form} onSubmit={submit}>
              <div className={styles.presetRow}>
                <span className={styles.label}>
                  {t("常用应用模板", "Common app presets")}
                </span>
                <div className={styles.presetButtons}>
                  {FILE_METRIC_SOURCE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={styles.presetButton}
                      title={t(preset.descriptionZh, preset.descriptionEn)}
                      onClick={() => applyPreset(preset)}
                    >
                      {t(preset.labelZh, preset.labelEn)}
                    </button>
                  ))}
                </div>
                <span className={styles.fieldHint}>
                  {t(
                    "选择后自动填入文件路径示例、周期与 Label 字段；路径可按本机实际位置修改。",
                    "Selecting fills the example file path, interval, and label fields; adjust the path to match this host.",
                  )}
                </span>
              </div>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span className={styles.label}>{t("文件路径", "File path")}</span>
                  <input
                    className={styles.input}
                    value={draft.path}
                    placeholder="/data/data-plane-run/data/out_dat/monitor.jsonl"
                    onChange={(event) => update({ path: event.target.value })}
                  />
                </label>
                <div className={styles.field}>
                  <span className={styles.label}>{t("采集周期", "Interval")}</span>
                  <div
                    className={styles.segmented}
                    role="tablist"
                    aria-label={t("采集周期", "Interval")}
                  >
                    {["5s", "15s", "60s"].map((interval) => (
                      <button
                        key={interval}
                        type="button"
                        role="tab"
                        aria-selected={draft.interval === interval}
                        className={`${styles.segment} ${
                          draft.interval === interval ? styles.segmentActive : ""
                        }`}
                        onClick={() => update({ interval })}
                      >
                        {interval}
                      </button>
                    ))}
                    {!["5s", "15s", "60s"].includes(draft.interval) &&
                    draft.interval.trim() !== "" ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected
                        className={`${styles.segment} ${styles.segmentActive}`}
                      >
                        {draft.interval}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className={styles.grid}>
                <label className={styles.field}>
                  <span className={styles.label}>
                    {t(
                      "Label 字段白名单（可选，逗号或空白分隔）",
                      "Label field allow-list (optional, comma or space separated)",
                    )}
                  </span>
                  <input
                    className={styles.input}
                    value={draft.labelFieldsText}
                    placeholder="source_type, package_name, rule_name, sink_group, sink_name"
                    onChange={(event) =>
                      update({ labelFieldsText: event.target.value })
                    }
                  />
                </label>
              </div>

              {errors.length > 0 ? (
                <ul className={styles.errorList} role="alert">
                  {errors.map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              ) : null}

              {upsert.isError ? (
                isRateLimitedError(upsert.error) ? (
                  <RateLimitNotice error={upsert.error} />
                ) : (
                  <div className={styles.errorBanner} role="alert">
                    {adminApiErrorMessage(upsert.error)}
                  </div>
                )
              ) : null}

              <div className={styles.actions}>
                <button
                  type="submit"
                  className={styles.primary}
                  disabled={busy || roots.length === 0}
                >
                  {editingId
                    ? t("保存修改", "Save changes")
                    : t("保存并下发", "Save & dispatch")}
                </button>
                {editingId ? (
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={cancelEdit}
                  >
                    {t("取消编辑", "Cancel edit")}
                  </button>
                ) : null}
              </div>
            </form>
          </section>

          <section className={styles.card}>
            <header className={styles.cardHeader}>
              <h2 className={styles.title}>
                {t("已配置的指标采集", "Configured metric collections")}
              </h2>
            </header>

            {remove.isError ? (
              isRateLimitedError(remove.error) ? (
                <RateLimitNotice error={remove.error} />
              ) : (
                <div className={styles.errorBanner} role="alert">
                  {adminApiErrorMessage(remove.error)}
                </div>
              )
            ) : null}

            {data.sources.length === 0 ? (
              <p className={styles.emptyState}>
                {t(
                  "还没有配置任何指标采集：该机器不会采集本地指标记录。",
                  "No metric collection configured yet: this host collects no local metric records.",
                )}
              </p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{t("文件路径", "File path")}</th>
                    <th scope="col">{t("周期", "Interval")}</th>
                    <th scope="col">{t("Label 字段", "Label fields")}</th>
                    <th scope="col">{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sources.map((source) => (
                    <tr key={source.sourceId}>
                      <td className={styles.mono} title={source.path}>
                        {source.path}
                      </td>
                      <td className={styles.mono}>{source.interval}</td>
                      <td>
                        {source.labelFields.length === 0 ? (
                          <span className={styles.muted}>
                            {t("不透传 label", "no labels")}
                          </span>
                        ) : (
                          <span className={styles.chips}>
                            {source.labelFields.map((field) => (
                              <code key={field} className={styles.chip}>
                                {field}
                              </code>
                            ))}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className={styles.rowActions}>
                          <button
                            type="button"
                            className={styles.secondary}
                            disabled={busy}
                            onClick={() => startEdit(source)}
                          >
                            {t("编辑", "Edit")}
                          </button>
                          {confirmDelete === source.sourceId ? (
                            <>
                              <button
                                type="button"
                                className={styles.danger}
                                disabled={busy}
                                onClick={() =>
                                  remove.mutate(source.sourceId, {
                                    onSuccess: () => setConfirmDelete(null),
                                  })
                                }
                              >
                                {t("确认删除", "Confirm delete")}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDelete(null)}
                              >
                                {t("取消", "Cancel")}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className={styles.danger}
                              disabled={busy}
                              onClick={() => setConfirmDelete(source.sourceId)}
                            >
                              {t("删除", "Delete")}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
