import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import {
  ApiError,
  getAdminApiToken,
  isRateLimitedError,
  type CustomLogSourceView,
} from "../api";
import {
  useCustomLogSources,
  useDeleteCustomLogSource,
  useUpsertCustomLogSource,
} from "../hooks";
import { t } from "../i18n";
import {
  CUSTOM_LOG_MULTILINE_MODES,
  draftFromView,
  emptyDraft,
  multilineLabel,
  validateCustomLogSourceDraft,
  type CustomLogSourceDraft,
} from "../lib/customLogSources";
import { AgentPageHeader } from "./AgentPageHeader";
import { adminApiErrorMessage } from "./adminApiError";
import { RateLimitNotice } from "./RateLimitNotice";
import styles from "./SubsystemAgentLogSourcesPage.module.css";

/** 读取失败的文案与其它 Agent 页同口径（401 / 404 先说）。 */
function loadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return t(
        "Admin Token 缺失或无效：请在右上角点钥匙按钮，粘贴 Admin Token 后点击「应用」。",
        "Admin Token missing or invalid: click the key button in the top bar, paste the Admin Token and click “Apply”.",
      );
    }
    if (error.status === 404) {
      return t(
        "网关没有这台 Agent，或网关还没有自定义采集目录接口（HTTP 404）：先确认 agent_id，再检查网关是否为最新构建。",
        "The gateway has no such agent, or no custom-log-sources endpoint (HTTP 404): check the agent_id, then whether the gateway is a current build.",
      );
    }
  }
  return adminApiErrorMessage(error);
}

/** 工作状态 → 人话（`none` 表示这台机器还没配过任何目录）。 */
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
 * 每机「自定义采集目录」（`ApplicationLog` 面）。
 *
 * 为什么按机器而不是按服务：目录是**这台机器上的事实**（业务自己把日志写在
 * `/data/logs/myproj`），既没有知识库单元可引用，也没有进程证据可反推。
 * 配置即授权 —— 保存/删除会同步物化该面的常驻工作，页面上的「已下发/已撤销」
 * 就是同步后的真实状态，不是本地乐观值。
 */
export function SubsystemAgentLogSourcesPage() {
  const { agentId = "" } = useParams<{ agentId: string }>();
  const query = useCustomLogSources(agentId);
  const upsert = useUpsertCustomLogSource(agentId);
  const remove = useDeleteCustomLogSource(agentId);

  const { reset: resetUpsert } = upsert;
  const { reset: resetRemove } = remove;

  const [draft, setDraft] = useState<CustomLogSourceDraft>(emptyDraft);
  /** 正在编辑的 `source_id`；`null` = 新增。编辑态下 id 不可改（它是主键）。 */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  // 换一台机器就丢掉上一台的草稿与结果，否则 A 的输入 / 报错会挂在 B 的页面上。
  useEffect(() => {
    setDraft(emptyDraft());
    setEditingId(null);
    setErrors([]);
    setConfirmDelete(null);
    resetUpsert();
    resetRemove();
  }, [agentId, resetUpsert, resetRemove]);

  const { data, isLoading, isError, error } = query;
  const roots = data?.allowedSourceRoots ?? [];
  const busy = upsert.isPending || remove.isPending;

  function update(patch: Partial<CustomLogSourceDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    // 改一个字段就清掉上一轮的错误：否则用户改完了，旧报错还挂在下面。
    setErrors([]);
  }

  function startEdit(source: CustomLogSourceView) {
    setDraft(draftFromView(source));
    setEditingId(source.sourceId);
    setErrors([]);
    setConfirmDelete(null);
    resetUpsert();
    resetRemove();
  }

  function cancelEdit() {
    setDraft(emptyDraft());
    setEditingId(null);
    setErrors([]);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const validated = validateCustomLogSourceDraft(draft, roots);
    if (!validated.ok) {
      setErrors(validated.errors);
      return;
    }
    setErrors([]);
    upsert.mutate(
      { sourceId: draft.sourceId.trim(), payload: validated.payload },
      {
        onSuccess: () => {
          setDraft(emptyDraft());
          setEditingId(null);
        },
      },
    );
  }

  return (
    <div className={styles.container}>
      <AgentPageHeader
        agentId={agentId}
        active="log-sources"
        badge={
          data ? (
            <span className={`${styles.statusChip} ${workStatusTone(data.workStatus)}`}>
              {t("自定义采集：", "Custom logs: ")}
              {workStatusLabel(data.workStatus)}
            </span>
          ) : null
        }
      >
        <p>
          {t(
            "给这台机器指定一个日志目录（如 /data/logs/myproj），只采其中的普通文件；后缀可选 —— 目录里混着归档、锁文件、socket 时，写上后缀（如 log）就只收命中的文件。子目录、FIFO、socket、断链一律自动跳过。",
            "Point this host at a log directory (e.g. /data/logs/myproj) and only regular files in it are collected. Suffixes are optional: when the directory also holds archives, lock files and sockets, list the suffixes (e.g. log) and only matching files are taken. Sub-directories, FIFOs, sockets and broken symlinks are always skipped.",
          )}
        </p>
        <p>
          {t(
            "保存即授权：这条配置会立刻物化成 ApplicationLog 面的常驻工作并下发给 agent；删掉最后一条后该面转为「已撤销」。目录必须落在网关允许的 roots 内。",
            "Saving is granting: the entry is materialized into standing work for the ApplicationLog family and dispatched to the agent; deleting the last one revokes that work. The directory must live under the gateway's allowed roots.",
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
          {getAdminApiToken()
            ? t(
                "尚未取到配置，用右上角「刷新」重试。",
                "No configuration yet; retry with “Refresh” in the top-right corner.",
              )
            : t(
                "未设置 Admin Token：在右上角钥匙按钮里填入后才向管理面请求，这里不会显示数据。",
                "No Admin Token set: the admin plane is only queried once it is entered via the key button in the top bar, so no data is shown here.",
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
                  ? t("编辑采集目录", "Edit log directory")
                  : t("新增采集目录", "Add log directory")}
              </h2>
              <p className={styles.subtitle}>
                {t(
                  "source_id 只是这台机器内的稳定标识（小写字母 / 数字 / -），同 id 再保存即覆盖。",
                  "source_id is only a stable identifier within this host (lowercase letters / digits / -); saving the same id overwrites it.",
                )}
              </p>
            </header>

            {roots.length === 0 ? (
              <p className={styles.warningNote}>
                {t(
                  "网关没有给出 allowed_source_roots（采集目录空白），暂时无法新增目录。",
                  "The gateway reported no allowed_source_roots (empty collection config), so new directories cannot be added yet.",
                )}
              </p>
            ) : (
              <p className={styles.hint}>
                {t("允许的目录 roots：", "Allowed directory roots: ")}
                <code>{roots.join("  ")}</code>
              </p>
            )}

            <form className={styles.form} onSubmit={submit}>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span className={styles.label}>source_id</span>
                  <input
                    className={styles.input}
                    value={draft.sourceId}
                    readOnly={editingId !== null}
                    placeholder="myproj"
                    onChange={(event) => update({ sourceId: event.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>{t("目录", "Directory")}</span>
                  <input
                    className={styles.input}
                    value={draft.dir}
                    placeholder="/data/logs/myproj"
                    onChange={(event) => update({ dir: event.target.value })}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>
                    {t("后缀（可选，逗号分隔）", "Suffixes (optional, comma-separated)")}
                  </span>
                  <input
                    className={styles.input}
                    value={draft.suffixesText}
                    placeholder="log, txt"
                    onChange={(event) =>
                      update({ suffixesText: event.target.value })
                    }
                  />
                  <span className={styles.fieldHint}>
                    {t(
                      "大小写敏感、必须整段结尾：app.log.1 不命中 log。",
                      "Case-sensitive, full tail only: app.log.1 does not match log.",
                    )}
                  </span>
                </label>
                <label className={styles.field}>
                  <span className={styles.label}>{t("读法", "Multiline")}</span>
                  <select
                    className={styles.input}
                    value={draft.multiline}
                    onChange={(event) => update({ multiline: event.target.value })}
                  >
                    {CUSTOM_LOG_MULTILINE_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {multilineLabel(mode)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className={styles.field}>
                <span className={styles.label}>
                  {t(
                    "排除的绝对路径 glob（可选，一行一条）",
                    "Excluded absolute-path globs (optional, one per line)",
                  )}
                </span>
                <textarea
                  className={styles.textarea}
                  rows={2}
                  value={draft.excludeGlobsText}
                  placeholder="/data/logs/myproj/*.gz"
                  onChange={(event) =>
                    update({ excludeGlobsText: event.target.value })
                  }
                />
              </label>

              <label className={styles.field}>
                <span className={styles.label}>
                  {t(
                    "噪音行子串（可选，一行一条）",
                    "Noise substrings (optional, one per line)",
                  )}
                </span>
                <textarea
                  className={styles.textarea}
                  rows={2}
                  value={draft.dropIfContainsText}
                  placeholder="healthcheck"
                  onChange={(event) =>
                    update({ dropIfContainsText: event.target.value })
                  }
                />
              </label>

              <label className={styles.field}>
                <span className={styles.label}>{t("备注（可选）", "Note (optional)")}</span>
                <input
                  className={styles.input}
                  value={draft.detail}
                  placeholder={t("业务应用日志", "Business app logs")}
                  onChange={(event) => update({ detail: event.target.value })}
                />
              </label>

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
                  {editingId ? t("保存修改", "Save changes") : t("保存并下发", "Save & dispatch")}
                </button>
                {editingId ? (
                  <button type="button" className={styles.secondary} onClick={cancelEdit}>
                    {t("取消编辑", "Cancel edit")}
                  </button>
                ) : null}
              </div>
            </form>
          </section>

          <section className={styles.card}>
            <header className={styles.cardHeader}>
              <h2 className={styles.title}>{t("已配置的目录", "Configured directories")}</h2>
              <p className={styles.subtitle}>
                {t(
                  "该面工作状态：{status}。同一目录只读一次（symlink 与真实文件按 realpath 去重）。",
                  "Family work status: {status}. Each real file is read once (symlinks and their targets dedupe by realpath).",
                  { status: workStatusLabel(data.workStatus) },
                )}
              </p>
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
                  "还没有配置任何目录：该机器不会采 ApplicationLog 面。",
                  "No directory configured yet: this host collects nothing for the ApplicationLog family.",
                )}
              </p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">source_id</th>
                    <th scope="col">{t("目录", "Directory")}</th>
                    <th scope="col">{t("后缀", "Suffixes")}</th>
                    <th scope="col">{t("读法", "Multiline")}</th>
                    <th scope="col">{t("备注", "Note")}</th>
                    <th scope="col">{t("操作", "Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sources.map((source) => (
                    <tr key={source.sourceId}>
                      <td className={styles.mono}>{source.sourceId}</td>
                      <td className={styles.mono} title={source.dir}>
                        {source.dir}
                        {source.missingCapabilities.length > 0 ? (
                          <span className={styles.warningChip}>
                            {t("缺能力：", "missing: ")}
                            {source.missingCapabilities.join(", ")}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        {source.suffixes.length === 0 ? (
                          <span className={styles.muted}>
                            {t("全部普通文件", "all regular files")}
                          </span>
                        ) : (
                          <span className={styles.chips}>
                            {source.suffixes.map((suffix) => (
                              <code key={suffix} className={styles.chip}>
                                {suffix.startsWith(".") ? suffix : `.${suffix}`}
                              </code>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className={styles.mono}>{multilineLabel(source.multiline)}</td>
                      <td className={styles.detail} title={source.detail}>
                        {source.detail || <span className={styles.muted}>—</span>}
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
