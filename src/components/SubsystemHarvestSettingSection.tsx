import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  cancelHarvestOneShot,
  dispatchHarvestOneShot,
  fetchHarvestRuns,
  fetchHarvestWorkers,
  fetchHarvestWorks,
  isRateLimitedError,
} from "../api";
import type { HarvestRun, HarvestWorker, HarvestWork } from "../api";
import { dateLocale, t } from "../i18n";
import { RateLimitNotice } from "./RateLimitNotice";
import styles from "./SubsystemHarvestSettingSection.module.css";

/**
 * 云资产采集（wist-harvest）的**工作授权**视图。
 *
 * 采集指令不再是一个共享的布尔开关：网关下发 `standing`（采什么 / 什么节奏 / 用哪个凭据引用），
 * 采集器每次 `work:poll` 拉一份、应用后 `ack`；页面上「漂移」= 采集器确认过的版本落后于期望。
 *
 * 本页**只管看与派活**：worker 状态、授权版本、一次性动作。接入（换证书）不在这里 ——
 * 它是 `harvest-bootstrap` 在栈启动时自动完成的（用管理面 token 现签一张券、当场换证书），
 * 页面上不需要、也没有“把券交给采集器”这个动作。云账号凭据同样不在页面里（只在宿主
 * `.wist/sec-value.yml`）。
 *
 * 设计：网关仓 `docs/design/harvest-work-grant.md`。
 */

const REFRESH_MS = 30_000;

function formatTime(value: string | null): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString(dateLocale(), { hour12: false });
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return t(
        "Admin Token 缺失或无效：请在右上角点钥匙按钮，粘贴 Admin Token 后点击“应用”。",
        'Admin Token missing or invalid: click the key button in the top bar, paste the Admin Token and click "Apply".',
      );
    }
    if (error.status === 404) {
      return t(
        "网关版本太旧：还没有 harvest 工作授权接口（需要 wist-gateway ≥ 0.48）。",
        "This gateway is too old: it has no harvest work-grant endpoint (requires wist-gateway ≥ 0.48).",
      );
    }
  }
  return error instanceof Error ? error.message : String(error);
}

function statusLabel(status: string): string {
  switch (status) {
    case "active":
      return t("已接入", "Active");
    case "pending":
      return t("待首次拉取", "Pending");
    case "revoked":
      return t("已吊销", "Revoked");
    case "paused":
      return t("已暂停", "Paused");
    default:
      return status || "—";
  }
}

function ackStateLabel(state: string): string {
  switch (state) {
    case "in_sync":
      return t("已同步", "In sync");
    case "awaiting_ack":
      return t("下发中", "Awaiting ack");
    case "drift":
      return t("漂移", "Drift");
    case "inactive":
      return t("未生效", "Inactive");
    default:
      return state || "—";
  }
}

function autoRunStatusLabel(status: string | null): string {
  switch (status) {
    case "succeeded":
      return t("成功", "Succeeded");
    case "failed":
      return t("失败", "Failed");
    default:
      return "—";
  }
}

function cadenceLabel(cadence: HarvestWork["spec"]["cadence"]): string {
  const mode = cadence.mode;
  if (mode === "daily") {
    return t(`每天 ${cadence.at ?? "—"}`, `Daily at ${cadence.at ?? "—"}`);
  }
  if (mode === "interval") {
    return t(`每 ${cadence.seconds ?? 0} 秒`, `Every ${cadence.seconds ?? 0}s`);
  }
  if (mode === "on_demand") {
    return t("仅手动触发", "On demand only");
  }
  return mode || "—";
}

function assetsLabel(assets: string[]): string {
  return assets.length > 0 ? assets.join(" / ") : t("（未选采集面）", "(no asset selected)");
}

function oneShotStatusLabel(status: string): string {
  switch (status) {
    case "dispatched":
      return t("已下发", "Dispatched");
    case "running":
      return t("运行中", "Running");
    case "succeeded":
      return t("成功", "Succeeded");
    case "failed":
      return t("失败", "Failed");
    case "timed_out":
      return t("超时", "Timed out");
    case "canceled":
      return t("已撤回", "Canceled");
    case "expired":
      return t("已过期", "Expired");
    default:
      return status || "—";
  }
}

function oneShotActionLabel(action: string): string {
  if (action === "inventory.rescan") return t("忽略缓存重扫", "Rescan (ignore cache)");
  if (action === "inventory.run") return t("立即采集", "Run now");
  return action || "—";
}

/** 时间线上这一条是什么：手动看动作，自动看是定时还是失败重试。 */
function runTitle(run: HarvestRun): string {
  if (run.trigger === "auto") {
    if (run.triggerDetail === "retry") return t("自动采集 · 失败重试", "Auto harvest · retry");
    if (run.triggerDetail === "scheduled") return t("自动采集 · 定时", "Auto harvest · scheduled");
    return t("自动采集", "Auto harvest");
  }
  return oneShotActionLabel(run.action);
}

/** 终态：不再变化，也只能读。 */
function runSettled(status: string): boolean {
  return ["succeeded", "failed", "timed_out", "canceled", "expired"].includes(status);
}

function runFailed(status: string): boolean {
  return ["failed", "timed_out", "expired"].includes(status);
}

function runOk(status: string): boolean {
  return status === "succeeded";
}

export function SubsystemHarvestSettingSection() {
  const [workers, setWorkers] = useState<HarvestWorker[] | null>(null);
  const [works, setWorks] = useState<HarvestWork[] | null>(null);
  const [runs, setRuns] = useState<HarvestRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [workerRows, workRows, runRows] = await Promise.all([
        fetchHarvestWorkers(),
        fetchHarvestWorks(),
        fetchHarvestRuns(),
      ]);
      setWorkers(workerRows);
      setWorks(workRows);
      // 网关已按开始时间倒序返回（自动 + 手动合并）。
      setRuns(runRows);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  /** 派一件一次性工作；`key` 让同一时刻只禁用被点的那颗按钮。 */
  const dispatch = useCallback(
    async (workerId: string, action: "inventory.run" | "inventory.rescan") => {
      setPendingAction(`${workerId}:${action}`);
      try {
        await dispatchHarvestOneShot(workerId, action);
        setError(null);
        await load();
      } catch (err) {
        setError(err);
      } finally {
        setPendingAction(null);
      }
    },
    [load],
  );

  const cancel = useCallback(
    async (workId: string) => {
      setPendingAction(workId);
      try {
        await cancelHarvestOneShot(workId);
        setError(null);
        await load();
      } catch (err) {
        setError(err);
      } finally {
        setPendingAction(null);
      }
    },
    [load],
  );

  const workByWorker = new Map((works ?? []).map((work) => [work.workerId, work]));
  const activeWorkers = (workers ?? []).filter((worker) => worker.status === "active").length;

  return (
    <div className={styles.sections}>
      <section className={styles.card} aria-labelledby="harvest-workers">
        <header className={styles.cardHead}>
          <div className={styles.cardTitleRow}>
            <h2 id="harvest-workers">
              {t("Worker 与采集计划", "Workers and plans")}
            </h2>
            <span className={styles.cardChip}>
              {loading
                ? t("读取中", "Loading")
                : t(`${activeWorkers} 个 worker`, `${activeWorkers} worker(s)`)}
            </span>
          </div>
        </header>

        <div className={styles.body}>
          {error ? (
            isRateLimitedError(error) ? (
              <RateLimitNotice error={error} />
            ) : (
              <div className={styles.noticeDanger} role="alert">
                {errorMessage(error)}
              </div>
            )
          ) : null}

          {(workers ?? []).length === 0 && !loading ? (
            <p className={styles.hint}>
              {t(
                "还没有 worker 接入。接入是自动的：栈起来时 harvest-bootstrap 会现签一张券、当场换成证书，十几秒内就该出现在这里。表一直是空的，看 docker logs wist-gateway-stack-harvest-bootstrap 的报错，不要手工往容器里投券。",
                "No worker enrolled yet. Enrollment is automatic: on stack start harvest-bootstrap mints a ticket and immediately exchanges it for a certificate, so the worker should appear here within seconds. If this table stays empty, read the errors in docker logs wist-gateway-stack-harvest-bootstrap — do not hand-deliver a ticket into the container.",
              )}
            </p>
          ) : (
            <div className={styles.workerGrid}>
              {(workers ?? []).map((worker) => {
                const work = workByWorker.get(worker.workerId);
                const lastAuto =
                  worker.lastAutoRunFinishedAt ?? worker.lastAutoRunStartedAt;
                return (
                  <article key={worker.workerId} className={styles.workerCard}>
                    <header className={styles.workerHead}>
                      <div className={styles.workerIdentity}>
                        <span className={styles.workerName}>
                          {worker.sourceCode}
                        </span>
                        <span className={styles.workerId}>
                          {worker.workerId}
                        </span>
                      </div>
                      <div className={styles.workerBadges}>
                        <span className={styles.badge}>
                          {statusLabel(worker.status)}
                        </span>
                        {work ? (
                          <span
                            className={
                              work.ackState === "drift"
                                ? `${styles.badge} ${styles.badgeWarn}`
                                : styles.badge
                            }
                          >
                            {ackStateLabel(work.ackState)}
                          </span>
                        ) : null}
                      </div>
                    </header>

                    <dl className={styles.workerMeta}>
                      <div>
                        <dt>{t("采集面", "Assets")}</dt>
                        <dd>
                          {work ? (
                            assetsLabel(work.spec.assets)
                          ) : (
                            <span className={styles.muted}>
                              {t("未授权", "Not granted")}
                            </span>
                          )}
                          {work && work.spec.assets.length === 0 ? (
                            <span className={styles.warnText}>
                              {t(
                                "⚠ 没有选采集面，这一轮什么也不会采",
                                "⚠ no asset selected — this grant collects nothing",
                              )}
                            </span>
                          ) : null}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("节奏", "Cadence")}</dt>
                        <dd>
                          {work
                            ? `${cadenceLabel(work.spec.cadence)} · ${
                                typeof work.spec.regions === "string"
                                  ? work.spec.regions
                                  : work.spec.regions.join(", ")
                              }${
                                work.spec.credentialRef
                                  ? ` · ${t("凭据", "credential")} ${work.spec.credentialRef}`
                                  : ""
                              }`
                            : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("自动采集", "Auto harvest")}</dt>
                        <dd>
                          {lastAuto ? (
                            <span className={styles.metaLine}>
                              <span>
                                {t("上次", "Last")} {formatTime(lastAuto)}
                              </span>
                              {worker.lastAutoRunStatus ? (
                                <span
                                  className={
                                    worker.lastAutoRunStatus === "failed"
                                      ? `${styles.badge} ${styles.badgeWarn}`
                                      : styles.badge
                                  }
                                >
                                  {autoRunStatusLabel(
                                    worker.lastAutoRunStatus,
                                  )}
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className={styles.muted}>
                              {t("上次 —", "Last —")}
                            </span>
                          )}
                          <span>
                            {t("下次", "Next")}{" "}
                            {worker.nextAutoRunAt
                              ? formatTime(worker.nextAutoRunAt)
                              : "—"}
                          </span>
                          {worker.lastAutoRunDetail ? (
                            <span className={styles.muted}>
                              {worker.lastAutoRunDetail}
                            </span>
                          ) : null}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("最近心跳", "Last seen")}</dt>
                        <dd>{formatTime(worker.lastSeenAt)}</dd>
                      </div>
                    </dl>

                    <footer className={styles.workerActions}>
                      {worker.status === "revoked" ? (
                        <span className={styles.muted}>
                          {t("已吊销", "Revoked")}
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={styles.toggleSecondary}
                            disabled={pendingAction !== null}
                            onClick={() =>
                              void dispatch(worker.workerId, "inventory.rescan")
                            }
                            title={t(
                              "忽略可续跑缓存，强制开新快照（下游按幂等键去重）",
                              "Ignore the resumable cache and start a fresh snapshot (downstream dedupes by key)",
                            )}
                          >
                            {pendingAction ===
                            `${worker.workerId}:inventory.rescan`
                              ? t("下发中…", "Dispatching…")
                              : t("忽略缓存重扫", "Rescan")}
                          </button>
                          <button
                            type="button"
                            className={styles.toggle}
                            disabled={pendingAction !== null}
                            onClick={() =>
                              void dispatch(worker.workerId, "inventory.run")
                            }
                            title={t(
                              "按当前授权跑一轮（增量，可续跑）",
                              "Run one round with the current grant (incremental, resumable)",
                            )}
                          >
                            {pendingAction ===
                            `${worker.workerId}:inventory.run`
                              ? t("下发中…", "Dispatching…")
                              : t("立即采集", "Run now")}
                          </button>
                        </>
                      )}
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className={styles.card} aria-labelledby="harvest-runs">
        <header className={styles.cardHead}>
          <div className={styles.cardTitleRow}>
            <h2 id="harvest-runs">{t("采集记录", "Harvest runs")}</h2>
            <span className={styles.cardChip}>
              {t(`${runs.length} 条`, `${runs.length} run(s)`)}
            </span>
          </div>
        </header>
        <div className={styles.body}>
          {runs.length === 0 ? (
            <p className={styles.hint}>
              {t(
                "还没有采集记录。自动定时采集跑完，或手动点「立即采集」后，都会按时间排在这里。",
                "No harvest runs yet. Scheduled runs and manual triggers both appear here in chronological order.",
              )}
            </p>
          ) : (
            <ol className={styles.timeline}>
              {runs.map((run) => {
                const manual = run.trigger === "manual";
                const settled = runSettled(run.status);
                const failed = runFailed(run.status);
                const dotClass = failed
                  ? `${styles.timelineDot} ${styles.timelineDotWarn}`
                  : runOk(run.status)
                    ? `${styles.timelineDot} ${styles.timelineDotOk}`
                    : `${styles.timelineDot} ${styles.timelineDotActive}`;
                const badgeClass = failed
                  ? `${styles.badge} ${styles.badgeWarn}`
                  : runOk(run.status)
                    ? `${styles.badge} ${styles.badgeOk}`
                    : styles.badge;
                return (
                  <li key={run.runId} className={styles.timelineItem}>
                    <span className={dotClass} aria-hidden="true" />
                    <div className={styles.timelineHead}>
                      <span
                        className={
                          manual
                            ? `${styles.triggerBadge} ${styles.triggerManual}`
                            : `${styles.triggerBadge} ${styles.triggerAuto}`
                        }
                      >
                        {manual ? t("手动", "Manual") : t("自动", "Auto")}
                      </span>
                      <span className={styles.timelineTitle}>
                        {runTitle(run)}
                      </span>
                      <span className={badgeClass}>
                        {oneShotStatusLabel(run.status)}
                      </span>
                      {manual && !settled ? (
                        <button
                          type="button"
                          className={styles.timelineCancel}
                          disabled={pendingAction !== null}
                          onClick={() => void cancel(run.runId)}
                        >
                          {pendingAction === run.runId
                            ? t("撤回中…", "Canceling…")
                            : t("撤回", "Cancel")}
                        </button>
                      ) : null}
                    </div>
                    <div className={styles.meta}>
                      {formatTime(run.startedAt)}
                      {run.finishedAt ? ` → ${formatTime(run.finishedAt)}` : ""}
                      {" · "}
                      {run.workerId}
                      {manual && run.issuedBy ? ` · ${run.issuedBy}` : ""}
                    </div>
                    {run.detail.trim() ? (
                      <div className={styles.timelineDetail}>{run.detail}</div>
                    ) : !settled ? (
                      <div className={styles.meta}>
                        {t("等待采集器上报", "Waiting for the collector")}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>
    </div>
  );
}
