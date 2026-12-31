import { useState, type FormEvent } from "react";
import { isRateLimitedError, type ResolvedGitHubRelease } from "../api";
import {
  useActivateBaselinePackage,
  useBaselinePackages,
  useBaselines,
  useBaselineStatuses,
  useBaselineTrustAnchor,
  useHubSession,
  useRecordBaselinePackage,
  useRecordBaselineTrustAnchor,
  useResolveCosPath,
  useResolveGitHubRelease,
  useResolveHubRelease,
} from "../hooks";
import { CopyButton } from "./CopyButton";
import { HubSessionConfig } from "./HubSessionConfig";
import { requestHubSessionConfigOpen } from "../lib/hubSession";
import { RateLimitNotice } from "./RateLimitNotice";
import { t } from "../i18n";
import { sha256Error } from "../sha256";
import {
  knowledgeActionErrorMessage,
  knowledgeLoadErrorMessage,
  knowledgeShaLabel,
  pickKnowledgeArtifact,
} from "./knowledgeContent";
import {
  parseHubResolveInput,
  resolveSourceErrorMessage,
  type ResolveSource,
} from "./agentPackageUi";
import type {
  BaselineEntryView,
  BaselinePackageView,
  BaselineStepView,
} from "../api";
import styles from "./SubsystemKnowledgePage.module.css";

const BASELINE_STATE_OPTIONS = [
  "in_sync",
  "drifted",
  "not_managed",
  "not_installed",
  "install_failed",
  "install_partial",
  "apply_failed",
  "rollback_failed",
  "pending_reboot",
  "permission_denied",
  "dependency_unsatisfied",
  "unsupported_install",
  "not_applicable",
  "unavailable",
] as const;

function baselineStateLabel(state: string): string {
  switch (state) {
    case "in_sync":
      return t("已同步", "In sync");
    case "drifted":
      return t("漂移", "Drifted");
    case "not_managed":
      return t("未受管", "Not managed");
    case "not_installed":
      return t("未安装", "Not installed");
    case "install_failed":
      return t("安装失败", "Install failed");
    case "install_partial":
      return t("安装不完整", "Install partial");
    case "apply_failed":
      return t("应用失败", "Apply failed");
    case "rollback_failed":
      return t("回滚失败", "Rollback failed");
    case "pending_reboot":
      return t("待重启", "Pending reboot");
    case "permission_denied":
      return t("权限不足", "Permission denied");
    case "dependency_unsatisfied":
      return t("依赖不满足", "Dependency unsatisfied");
    case "unsupported_install":
      return t("不支持安装", "Unsupported install");
    case "not_applicable":
      return t("不适用", "Not applicable");
    case "unavailable":
      return t("不可用", "Unavailable");
    default:
      return state;
  }
}

function baselineStateBadgeClass(state: string): string {
  const ok = state === "in_sync";
  const bad =
    state === "drifted" ||
    state.endsWith("_failed") ||
    state === "permission_denied" ||
    state === "dependency_unsatisfied" ||
    state === "unsupported_install" ||
    state === "unavailable";
  return ok
    ? `${styles.badge} ${styles.badgeActive}`
    : bad
      ? `${styles.badge} ${styles.badgeGone}`
      : `${styles.badge} ${styles.badgeStored}`;
}

function baselineStepSummary(steps: Record<string, BaselineStepView>): string {
  const entries = Object.entries(steps);
  if (entries.length === 0) return "—";
  return entries
    .map(
      ([name, step]) =>
        `${name}=${step.result}${step.reason ? `(${step.reason})` : ""}`,
    )
    .join(" · ");
}

function observedSummary(observed: Record<string, unknown>): string {
  const entries = Object.entries(observed);
  if (entries.length === 0) return "—";
  const joined = entries
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      const short = text.length > 24 ? `${text.slice(0, 21)}…` : text;
      return `${key}=${short}`;
    })
    .join(" · ");
  return joined.length > 120 ? `${joined.slice(0, 117)}…` : joined;
}

interface PendingBaselineAction {
  kind: "activate" | "rollback";
  packageId: string;
  label: string;
}

function timestampText(value: string | null): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return at.toLocaleString();
}

function baselinePackageLabel(pkg: BaselinePackageView): string {
  return pkg.packageVersion
    ? `v${pkg.packageVersion}`
    : t("未知版本", "Unknown version");
}

function artifactAvailability(entry: BaselineEntryView): {
  ready: number;
  total: number;
} {
  const total = entry.artifacts.length;
  const ready = entry.artifacts.filter((artifact) => artifact.available).length;
  return { ready, total };
}

/**
 * 「知识库 → 录入基线库」面板（嵌入 `SubsystemKnowledgePage`）。
 *
 * 入口与「录入知识库」并排：端点安全基线是**独立内容包**（`wist-baseline`），
 * 不复用知识库包里那五份策展数据；但两者在同一个管理页里「录入 → 生效 → 回滚」。
 *
 * 口径与知识库一致：
 * 1. 录入 ≠ 生效（除非勾上「立即激活」）；
 * 2. 未激活不是错误，给出原因和下一步；
 * 3. 激活 / 回滚切换全网关生效基线，两次确认。
 */
export function SubsystemBaselinePanel() {
  const baselines = useBaselines();
  const packages = useBaselinePackages();
  const anchor = useBaselineTrustAnchor();
  const record = useRecordBaselinePackage();
  const recordAnchor = useRecordBaselineTrustAnchor();
  const activate = useActivateBaselinePackage();
  const githubResolve = useResolveGitHubRelease();
  const cosResolve = useResolveCosPath();
  const hubResolve = useResolveHubRelease();
  const [statusBaselineFilter, setStatusBaselineFilter] = useState("");
  const [statusStateFilter, setStatusStateFilter] = useState("");
  const statuses = useBaselineStatuses({
    baselineId: statusBaselineFilter,
    state: statusStateFilter,
  });
  const statusRows = statuses.data?.statuses ?? [];
  const staleAfterMinutes = Math.max(
    1,
    Math.round((statuses.data?.staleAfterSeconds ?? 900) / 60),
  );

  const [anchorPem, setAnchorPem] = useState("");
  const [anchorFormError, setAnchorFormError] = useState<string | null>(null);

  const [source, setSource] = useState("");
  const [sha256, setSha256] = useState("");
  const [shaFormError, setShaFormError] = useState<string | null>(null);
  const [activateNow, setActivateNow] = useState(false);
  const [resolveSource, setResolveSource] = useState<ResolveSource>("github");
  const [resolveInput, setResolveInput] = useState("");
  // Hub 连接（地址 + 令牌）统一在登录会话里配置，四个录入页共用。
  const hub = useHubSession();
  const [resolveNote, setResolveNote] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingBaselineAction | null>(null);

  const resolve =
    resolveSource === "github"
      ? githubResolve
      : resolveSource === "cos"
        ? cosResolve
        : hubResolve;
  const view = baselines.data ?? null;
  const history = packages.data ?? [];

  // 回滚目标 = 最近一次切换的 from_package（与知识库页同一口径）。
  const latestActivation = view?.activations[0] ?? null;
  const rollbackPackageId = latestActivation?.fromPackage ?? null;
  const rollbackPkg = rollbackPackageId
    ? (history.find((pkg) => pkg.packageId === rollbackPackageId) ?? null)
    : null;
  const rollbackBlocked = !rollbackPackageId
    ? null
    : !rollbackPkg
      ? t(
          "上一版不在录入历史里（网关换过库，或记录被清）",
          "The previous version is not in the record history (the gateway switched stores, or records were cleared)",
        )
      : !rollbackPkg.available
        ? t(
            "上一版的副本已不在网关（包目录被手工清过，或备份还原不完整）",
            "The previous version's copy is no longer on the gateway (package dir cleared by hand, or an incomplete restore)",
          )
        : null;

  const canSubmit = source.trim().length > 0 && !record.isPending;

  function applyResolved(result: ResolvedGitHubRelease) {
    const artifact = pickKnowledgeArtifact(result.assets);
    if (!artifact) {
      setResolveNote(
        t(
          "解析结果里没有 .tar.gz 制品；请直接填写来源地址。",
          "The resolved assets contain no .tar.gz artifact; fill in the source URL manually.",
        ),
      );
      return;
    }
    setSource(artifact.artifactUrl);
    setSha256(artifact.sha256 ?? "");
    setShaFormError(null);
    setResolveNote(
      artifact.sha256
        ? t(
            "已按 {version} 填入来源与摘要。",
            "Filled the source and digest from {version}.",
            { version: result.version },
          )
        : t(
            "已按 {version} 填入来源；这次解析没有摘要（旧资产没有 digest），请在下方手动补。",
            "Filled the source from {version}; this resolve returned no digest (older assets have none), so fill it in below.",
            { version: result.version },
          ),
    );
  }

  function handleResolve() {
    const value = resolveInput.trim();
    if (!value) return;
    if (resolveSource === "hub") {
      const parsed = parseHubResolveInput(value);
      if (!parsed) {
        setResolveNote(
          t(
            "wist-hub 输入格式不对：填 组件[@版本][#target]，如 wist-baseline@v0.1.0-alpha。",
            "Invalid wist-hub input: use component[@version][#target], e.g. wist-baseline@v0.1.0-alpha.",
          ),
        );
        return;
      }
      const token = hub.config.token.trim();
      if (!token) {
        requestHubSessionConfigOpen();
        setResolveNote(
          t(
            "请先完成 wist-hub 连接配置（地址与访问令牌），保存后再点「解析并填充」。",
            "Finish the wist-hub connection config (base URL and access token), then click Resolve and fill again.",
          ),
        );
        return;
      }
      hubResolve.mutate(
        {
          ...parsed,
          token,
          baseUrl: hub.config.baseUrl.trim() || undefined,
        },
        { onSuccess: applyResolved },
      );
      return;
    }
    if (resolveSource === "github") {
      githubResolve.mutate(value, { onSuccess: applyResolved });
      return;
    }
    cosResolve.mutate(value, { onSuccess: applyResolved });
  }

  function selectResolveSource(next: ResolveSource) {
    if (next === resolveSource) return;
    setResolveSource(next);
    setResolveInput(next === "hub" ? "wist-baseline" : "");
    setResolveNote(null);
    githubResolve.reset();
    cosResolve.reset();
    hubResolve.reset();
  }

  function handleAnchorSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = anchorPem.trim();
    if (!value) {
      setAnchorFormError(
        t(
          "请粘贴 Ed25519 SPKI PEM 公钥。",
          "Paste an Ed25519 SPKI PEM public key.",
        ),
      );
      return;
    }
    setAnchorFormError(null);
    recordAnchor.mutate(value, {
      onSuccess: () => setAnchorPem(""),
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    const digest = sha256.trim();
    const error = sha256Error(digest);
    if (error) {
      setShaFormError(error);
      return;
    }
    setShaFormError(null);
    record.mutate(
      {
        source: source.trim(),
        sha256: digest,
        activate: activateNow,
        hubToken:
          resolveSource === "hub"
            ? hub.config.token.trim() || undefined
            : undefined,
        hubBaseUrl:
          resolveSource === "hub"
            ? hub.config.baseUrl.trim() || undefined
            : undefined,
      },
      {
        onSuccess: () => {
          setSource("");
          setSha256("");
          setShaFormError(null);
          setActivateNow(false);
          setResolveInput("");
          setResolveNote(null);
        },
      },
    );
  }

  function openConfirm(action: PendingBaselineAction) {
    activate.reset();
    setPending(action);
  }

  function closeConfirm() {
    if (activate.isPending) return;
    activate.reset();
    setPending(null);
  }

  function confirmAction() {
    if (!pending) return;
    activate.mutate(
      {
        packageId: pending.packageId,
        command: {
          reason: pending.kind === "rollback" ? "rollback" : "activate",
        },
      },
      {
        onSuccess: () => setPending(null),
      },
    );
  }

  return (
    <>
      {/* ① 当前生效基线 */}
      <section className={styles.card} aria-labelledby="baseline-current">
        <header className={styles.cardHead}>
          <h2 id="baseline-current">
            {t("当前生效基线", "Currently active baseline")}
          </h2>
          <p>
            {t(
              "端点安全基线（wist-baseline）：配置文件 + 相关服务的安装与开通（Windows Sysmon / Linux audit）。",
              "Endpoint security baseline (wist-baseline): configuration files plus installation and enablement of related services (Windows Sysmon / Linux audit).",
            )}
          </p>
        </header>

        {baselines.isLoading || baselines.isError ? (
          <div className={styles.noticeBlock}>
            {baselines.isLoading ? (
              <div className={styles.notice} role="status">
                {t("正在读取当前生效基线…", "Loading the active baseline…")}
              </div>
            ) : null}
            {baselines.isError ? (
              isRateLimitedError(baselines.error) ? (
                <RateLimitNotice error={baselines.error} />
              ) : (
                <div className={styles.noticeDanger} role="alert">
                  {knowledgeLoadErrorMessage(baselines.error)}
                </div>
              )
            ) : null}
          </div>
        ) : null}

        {view && !view.configured ? (
          <div className={styles.empty}>
            <strong>
              {t("尚未激活安全基线", "No baseline is active yet")}
            </strong>
            <span>
              {view.hint ??
                t(
                  "网关没有生效的基线包：未激活时 agentd 不会修改终端系统。录入并激活一个基线包即可。",
                  "The gateway has no active baseline package: agentd does not modify endpoints while nothing is active. Record and activate a baseline package to start.",
                )}
            </span>
          </div>
        ) : null}

        {view && view.configured ? (
          <div className={styles.currentBody}>
            <div className={styles.currentLine}>
              <span className={styles.currentLabel}>
                {view.packageVersion
                  ? `v${view.packageVersion}`
                  : (view.packageId ?? "—")}
              </span>
              <span className={styles.currentTime}>
                {view.active
                  ? `${timestampText(view.active.activatedAt)} · ${view.active.activatedBy}`
                  : "—"}
              </span>
            </div>
            <div className={styles.currentMeta}>
              <span className={`${styles.metaGroup} ${styles.metaGroupPkg}`}>
                <span className={styles.metaLabel}>
                  {t("包", "Package")}
                </span>
                <span
                  className={styles.metaValue}
                  title={view.packageId ?? ""}
                >
                  {view.packageId ?? "—"}
                </span>
                {view.packageId ? (
                  <CopyButton
                    text={view.packageId}
                    label={t("复制", "Copy")}
                    className={styles.inlineCopyButton}
                  />
                ) : null}
              </span>
              <span
                className={`${styles.metaGroup} ${styles.metaGroupVersions}`}
              >
                <span className={styles.metaLabel}>
                  {t("包版本", "Package version")}
                </span>
                <span className={styles.metaValue}>
                  {view.packageVersion ?? "—"}
                </span>
              </span>
              <span
                className={`${styles.metaGroup} ${styles.metaGroupGeneration}`}
              >
                <span className={styles.metaLabel}>
                  {t("世代", "Generation")}
                </span>
                <span className={styles.metaSha}>{view.generation}</span>
              </span>
            </div>

            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t("基线条目", "Baseline")}</th>
                    <th>{t("平台 / recipe", "Platform / recipe")}</th>
                    <th>{t("条目版本", "Entry version")}</th>
                    <th>{t("制品", "Artifacts")}</th>
                  </tr>
                </thead>
                <tbody>
                  {view.baselines.map((entry) => {
                    const { ready, total } = artifactAvailability(entry);
                    return (
                      <tr key={entry.id}>
                        <td>
                          <span className={styles.versionLabel}>
                            {entry.id}
                          </span>
                        </td>
                        <td className={styles.tdMuted}>
                          {entry.platform} / {entry.recipe}
                        </td>
                        <td className={styles.tdMuted}>
                          <span className={styles.versionLabel}>
                            {entry.version}
                          </span>
                        </td>
                        <td>
                          <span
                            className={
                              ready === total
                                ? `${styles.badge} ${styles.badgeActive}`
                                : `${styles.badge} ${styles.badgeGone}`
                            }
                            title={entry.artifacts
                              .map(
                                (artifact) =>
                                  `${artifact.role} (${artifact.source}): ${
                                    artifact.available
                                      ? t("已就绪", "available")
                                      : t("未就绪", "unavailable")
                                  }`,
                              )
                              .join("\n")}
                          >
                            {t(
                              "{ready}/{total} 制品就绪",
                              "{ready}/{total} artifacts ready",
                              { ready, total },
                            )}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {rollbackPackageId ? (
              <div className={styles.rollbackRow}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={rollbackBlocked !== null}
                  title={rollbackBlocked ?? undefined}
                  onClick={() =>
                    openConfirm({
                      kind: "rollback",
                      packageId: rollbackPackageId,
                      label: rollbackPkg
                        ? baselinePackageLabel(rollbackPkg)
                        : rollbackPackageId,
                    })
                  }
                >
                  {rollbackPkg
                    ? t(
                        "回滚到上一版（{version}）",
                        "Roll back to previous version ({version})",
                        { version: baselinePackageLabel(rollbackPkg) },
                      )
                    : t(
                        "回滚到上一版",
                        "Roll back to previous version",
                      )}
                </button>
                {rollbackBlocked ? (
                  <span className={styles.actionHint}>{rollbackBlocked}</span>
                ) : null}
              </div>
            ) : null}

            {view.activations.length > 0 ? (
              <div className={styles.switchLog}>
                <span className={styles.metaLabel}>
                  {t("最近切换", "Recent switches")}
                </span>
                <ul className={styles.switchLogList}>
                  {view.activations.slice(0, 5).map((entry, index) => (
                    <li
                      key={`${entry.generation}-${index}`}
                      className={styles.switchLogRow}
                    >
                      <span className={styles.switchLogText}>
                        {entry.reason} · {entry.fromPackage ?? "—"} →{" "}
                        {entry.toPackage}
                      </span>
                      <span className={styles.switchLogMeta}>
                        {timestampText(entry.createdAt)} · {entry.requestedBy}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* ② 基线验签公钥（信任锚） */}
      <section className={styles.card} aria-labelledby="baseline-trust-anchor">
        <header className={styles.cardHead}>
          <h2 id="baseline-trust-anchor">
            {t("基线验签公钥", "Baseline signing key")}
          </h2>
          <p>
            {t(
              "基线包强制验签；公钥来自 wist-baseline 仓，不需要改网关配置文件。直接在这里录入，或等待中心同步即可。",
              "Baseline packages always require a valid signature. The public key comes from the wist-baseline repository and is not a gateway config file entry: record it here, or wait for it to sync from the center.",
            )}
          </p>
        </header>

        {anchor.isLoading || anchor.isError ? (
          <div className={styles.noticeBlock}>
            {anchor.isLoading ? (
              <div className={styles.notice} role="status">
                {t("正在读取验签公钥…", "Loading the signing key…")}
              </div>
            ) : null}
            {anchor.isError ? (
              isRateLimitedError(anchor.error) ? (
                <RateLimitNotice error={anchor.error} />
              ) : (
                <div className={styles.noticeDanger} role="alert">
                  {knowledgeLoadErrorMessage(anchor.error)}
                </div>
              )
            ) : null}
          </div>
        ) : null}

        {anchor.data && !anchor.data.configured ? (
          <div className={styles.empty}>
            <strong>
              {t(
                "尚未录入基线验签公钥",
                "No baseline signing key recorded yet",
              )}
            </strong>
            <span>
              {t(
                "录入公钥后才能导入基线包（也可由中心同步）。贴入 wist-baseline 仓 keys/baseline-signing.pub.pem 的内容即可。",
                "Record a public key before importing baseline packages (or have the center sync it). Paste the contents of keys/baseline-signing.pub.pem from the wist-baseline repository.",
              )}
            </span>
          </div>
        ) : null}

        {anchor.data && anchor.data.configured ? (
          <div className={styles.currentBody}>
            <div className={styles.currentMeta}>
              <span className={styles.metaGroup}>
                <span className={styles.metaLabel}>
                  {t("公钥指纹", "Key fingerprint")}
                </span>
                <span className={styles.metaValue}>
                  {anchor.data.fingerprint ?? "—"}
                </span>
                {anchor.data.fingerprint ? (
                  <CopyButton
                    text={anchor.data.fingerprint}
                    label={t("复制", "Copy")}
                    className={styles.inlineCopyButton}
                  />
                ) : null}
              </span>
              <span className={styles.metaGroup}>
                <span className={styles.metaLabel}>
                  {t("来源", "Source")}
                </span>
                <span className={styles.metaValue}>
                  {anchor.data.source === "center"
                    ? t("中心同步", "Synced from center")
                    : anchor.data.source === "admin"
                      ? t("管理面录入", "Recorded in console")
                      : (anchor.data.source ?? "—")}
                  {anchor.data.sourceRef ? ` · ${anchor.data.sourceRef}` : ""}
                </span>
              </span>
              <span className={styles.metaGroup}>
                <span className={styles.metaLabel}>
                  {t("录入", "Recorded")}
                </span>
                <span className={styles.metaValue}>
                  {timestampText(anchor.data.addedAt)} ·{" "}
                  {anchor.data.addedBy ?? "—"}
                </span>
              </span>
            </div>
          </div>
        ) : null}

        <form className={styles.form} onSubmit={handleAnchorSubmit}>
          <label className={styles.field}>
            <span>
              {anchor.data?.configured
                ? t("更换验签公钥", "Replace signing key")
                : t("录入验签公钥", "Record signing key")}
            </span>
            <textarea
              value={anchorPem}
              onChange={(event) => {
                setAnchorPem(event.target.value);
                if (anchorFormError) setAnchorFormError(null);
              }}
              rows={4}
              placeholder="-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----"
              autoComplete="off"
              spellCheck={false}
            />
            <small>
              {t(
                "Ed25519 SPKI PEM（公开信息，不是私钥）。录入即覆盖当前公钥；历史包的验签指纹仍留在包记录里。",
                "Ed25519 SPKI PEM (public information, not a private key). Recording replaces the current key; the fingerprint each old package was verified with stays in its history row.",
              )}
            </small>
          </label>

          {anchorFormError ? (
            <div className={styles.errorBanner} role="alert">
              {anchorFormError}
            </div>
          ) : null}
          {recordAnchor.isError ? (
            <div className={styles.errorBanner} role="alert">
              {knowledgeActionErrorMessage(recordAnchor.error, "录入公钥")}
            </div>
          ) : null}
          {recordAnchor.isSuccess ? (
            <div className={styles.formNotice} role="status">
              {t(
                "已录入验签公钥（指纹 {fingerprint}）。",
                "Signing key recorded (fingerprint {fingerprint}).",
                { fingerprint: recordAnchor.data.fingerprint ?? "—" },
              )}
            </div>
          ) : null}

          <div className={styles.formActions}>
            <button
              type="submit"
              className={styles.primaryButton}
              disabled={!anchorPem.trim() || recordAnchor.isPending}
            >
              {recordAnchor.isPending
                ? t("正在保存…", "Saving…")
                : anchor.data?.configured
                  ? t("更换公钥", "Replace key")
                  : t("录入公钥", "Record key")}
            </button>
            <span className={styles.actionHint}>
              {t(
                "录入后网关会用这把公钥验证后续导入的基线包签名。",
                "Once recorded, the gateway uses this key to verify signatures of later baseline imports.",
              )}
            </span>
          </div>
        </form>
      </section>

      {/* ③ 录入基线库包 */}
      <section className={styles.card} aria-labelledby="baseline-record">
        <header className={styles.cardHead}>
          <h2 id="baseline-record">
            {t("录入基线库包", "Record baseline package")}
          </h2>
          <p>
            {t(
              "录入只落盘登记；除非勾上「立即激活」，否则不改变现状。基线包来自 wist-baseline 的 Release 附件，网关强制验签。",
              "Recording only writes a registration; unless “Activate immediately” is checked, nothing changes. Baseline packages come from wist-baseline Release assets and the gateway always verifies the signature.",
            )}
          </p>
        </header>

        <form className={styles.form} onSubmit={handleSubmit}>
          <div
            className={styles.sourceTabs}
            role="tablist"
            aria-label={t("解析来源", "Resolve source")}
          >
            {(["github", "cos", "hub"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={resolveSource === value}
                className={
                  resolveSource === value
                    ? `${styles.sourceTab} ${styles.sourceTabActive}`
                    : styles.sourceTab
                }
                onClick={() => selectResolveSource(value)}
              >
                {value === "github"
                  ? "GitHub Release"
                  : value === "cos"
                    ? t("COS 路径", "COS path")
                    : "Wist Hub"}
              </button>
            ))}
          </div>

          <div className={styles.resolveField}>
            <label
              className={styles.resolveLabel}
              htmlFor="baseline-source-input"
            >
              {resolveSource === "github"
                ? t(
                    "GitHub Release 地址（可选，一键填充）",
                    "GitHub Release URL (optional, one-click fill)",
                  )
                : resolveSource === "cos"
                  ? t(
                      "COS 路径（可选，一键填充）",
                      "COS path (optional, one-click fill)",
                    )
                  : t(
                      "wist-hub 组件（可选，一键填充）",
                      "wist-hub component (optional, one-click fill)",
                    )}
            </label>
            <div className={styles.resolveControls}>
              <input
                id="baseline-source-input"
                className={styles.resolveInput}
                type="text"
                value={resolveInput}
                onChange={(event) => {
                  setResolveInput(event.target.value);
                  if (resolveNote) setResolveNote(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleResolve();
                  }
                }}
                placeholder={
                  resolveSource === "github"
                    ? "https://github.com/dayu-sec/wist-baseline/releases/tag/<tag>"
                    : resolveSource === "cos"
                      ? t(
                          "桶/组件/版本，如 github-1347593047/wist-baseline/v0.1.0-alpha",
                          "bucket/component/version, e.g. github-1347593047/wist-baseline/v0.1.0-alpha",
                        )
                      : t(
                          "组件[@版本][#target]，如 wist-baseline@v0.1.0-alpha",
                          "component[@version][#target], e.g. wist-baseline@v0.1.0-alpha",
                        )
                }
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className={styles.resolveButton}
                onClick={handleResolve}
                disabled={resolve.isPending || !resolveInput.trim()}
              >
                {resolve.isPending
                  ? t("解析中…", "Resolving…")
                  : t("解析并填充", "Resolve and fill")}
              </button>
            </div>
            <small className={styles.resolveHint}>
              {resolveSource === "github"
                ? t(
                    "填 release 页面地址后点「解析并填充」：网关拉该 release 的制品，取其中的 .tar.gz 地址与摘要填到下面。",
                    "Enter the release page URL and click Resolve and fill: the gateway fetches the release's assets and fills in the .tar.gz URL and its digest below.",
                  )
                : resolveSource === "cos"
                  ? t(
                      "填 COS 路径后点「解析并填充」：网关按命名约定找到该前缀下的 .tar.gz，并读回对象元数据里的 sha256。",
                      "Enter a COS path and click Resolve and fill: the gateway finds the .tar.gz under that prefix and reads its sha256 from object metadata.",
                    )
                  : t(
                      "填 wist-hub 组件名后点「解析并填充」：网关调用 wist-hub 的组件下载清单（缺版本=最新），取其中的 .tar.gz 地址与摘要填到下面（签名 .sig 由网关在同一 Hub 上取回并验签）。",
                      "Enter a wist-hub component and click Resolve and fill: the gateway queries wist-hub's component downloads (omitting the version means latest) and fills in the .tar.gz URL and its digest below (the .sig is fetched from the same hub and verified by the gateway).",
                    )}
            </small>
          </div>
          {resolveSource === "hub" ? <HubSessionConfig /> : null}
          {resolve.error ? (
            <div className={styles.errorBanner} role="alert">
              {t("解析失败：{detail}", "Resolve failed: {detail}", {
                detail: resolveSourceErrorMessage(resolve.error, resolveSource),
              })}
            </div>
          ) : null}
          {resolveNote ? (
            <p className={styles.resolveNote}>{resolveNote}</p>
          ) : null}

          <div className={styles.recordFields}>
            <label className={styles.field}>
              <span>{t("来源地址", "Source URL")}</span>
              <input
                type="text"
                value={source}
                onChange={(event) => {
                  setSource(event.target.value);
                  if (resolveNote) setResolveNote(null);
                }}
                placeholder="https://github.com/dayu-sec/wist-baseline/releases/download/v0.1.0-alpha/wist-baseline-0.1.0-alpha.tar.gz"
                autoComplete="off"
                title={source || undefined}
                required
              />
              <small>
                {t(
                  "https:// 链接，或「网关容器内」的绝对路径。不支持明文 http。",
                  "An https:// link, or an absolute path inside the gateway container. Plain http is not supported.",
                )}
              </small>
            </label>
            <label className={styles.field}>
              <span>
                {t("期望摘要 sha256（必填）", "Expected digest sha256 (required)")}
              </span>
              <input
                type="text"
                value={sha256}
                onChange={(event) => {
                  setSha256(event.target.value);
                  if (shaFormError) setShaFormError(null);
                  if (resolveNote) setResolveNote(null);
                }}
                placeholder={t(
                  "64 位十六进制，可带 sha256: 前缀",
                  "64 hex characters, optionally prefixed with sha256:",
                )}
                autoComplete="off"
                spellCheck={false}
                title={sha256 || undefined}
                required
                aria-invalid={shaFormError ? true : undefined}
              />
              <small>
                {t(
                  "必填：填发布侧 *.sha256 里那串；网关先校验摘要、再验签，不符即拒绝。",
                  "Required: paste the value from the published *.sha256; the gateway verifies the digest and the signature, and rejects a mismatch.",
                )}
              </small>
            </label>
          </div>

          <label className={styles.checkboxField}>
            <input
              type="checkbox"
              checked={activateNow}
              onChange={(event) => setActivateNow(event.target.checked)}
            />
            <span>
              {t("立即激活", "Activate immediately")}
              <small>
                {t(
                  "录入成功后马上切到这一版；不勾则先登记，之后在历史里点「设为生效」。",
                  "Switch to this version as soon as recording succeeds; if unchecked, it is only registered and you can click “Set active” in the history later.",
                )}
              </small>
            </span>
          </label>

          {shaFormError ? (
            <div className={styles.errorBanner} role="alert">
              {shaFormError}
            </div>
          ) : null}
          {record.isError ? (
            <div className={styles.errorBanner} role="alert">
              {knowledgeActionErrorMessage(record.error, "录入")}
            </div>
          ) : null}
          {record.isSuccess ? (
            <div className={styles.formNotice} role="status">
              {record.data.active
                ? t(
                    "已录入 {version}（{id}），并已切换为生效基线。",
                    "Recorded {version} ({id}) and switched to it as the active baseline.",
                    {
                      version: baselinePackageLabel(record.data),
                      id: record.data.packageId,
                    },
                  )
                : t(
                    "已录入 {version}（{id}），尚未生效。",
                    "Recorded {version} ({id}); not active yet.",
                    {
                      version: baselinePackageLabel(record.data),
                      id: record.data.packageId,
                    },
                  )}
            </div>
          ) : null}

          <div className={styles.formActions}>
            <button
              type="submit"
              className={styles.primaryButton}
              disabled={!canSubmit}
            >
              {record.isPending
                ? t("正在录入…", "Recording…")
                : t("录入", "Record")}
            </button>
            <span className={styles.actionHint}>
              {t(
                "网关会先取包、校验摘要、强制验签，再校验 manifest 与内容（XML/审计规则/vendor 锁定），任一不过整次录入都不生效。",
                "The gateway fetches the package, verifies the digest and mandatory signature, then validates the manifest and content (XML / audit rules / vendor lock); if any step fails the whole recording has no effect.",
              )}
            </span>
          </div>
        </form>
      </section>

      {/* ④ 录入历史 */}
      <section className={styles.card} aria-labelledby="baseline-packages">
        <header className={styles.cardHead}>
          <h2 id="baseline-packages">
            {t("基线包记录", "Baseline package history")}
          </h2>
        </header>
        {packages.isLoading || packages.isError ? (
          <div className={styles.noticeBlock}>
            {packages.isLoading ? (
              <div className={styles.notice} role="status">
                {t("正在读取基线包记录…", "Loading baseline packages…")}
              </div>
            ) : null}
            {packages.isError ? (
              isRateLimitedError(packages.error) ? (
                <RateLimitNotice error={packages.error} />
              ) : (
                <div className={styles.noticeDanger} role="alert">
                  {knowledgeLoadErrorMessage(packages.error)}
                </div>
              )
            ) : null}
          </div>
        ) : null}
        {!packages.isLoading && !packages.isError && history.length === 0 ? (
          <div className={styles.empty}>
            <strong>
              {t("还没有录入过基线包", "No baseline package recorded yet")}
            </strong>
            <span>
              {t(
                "在上方「录入基线库包」填写来源与摘要即可；包来自 wist-baseline 的 Release 附件。",
                "Fill in the source and digest in Record baseline package above; packages come from wist-baseline Release assets.",
              )}
            </span>
          </div>
        ) : null}
        {history.length > 0 ? (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("版本", "Version")}</th>
                  <th>{t("摘要 / 验签", "Digest / signature")}</th>
                  <th>{t("录入", "Recorded")}</th>
                  <th>{t("状态", "Status")}</th>
                  <th className={styles.thAction}>{t("操作", "Action")}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((pkg) => (
                  <tr key={pkg.packageId}>
                    <td>
                      <div className={styles.tdVersion}>
                        <span className={styles.versionLabel}>
                          {baselinePackageLabel(pkg)}
                        </span>
                        <span
                          className={styles.versionMeta}
                          title={pkg.packageId}
                        >
                          {pkg.packageId}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={styles.shaValue}>
                        {knowledgeShaLabel(pkg.packageSha256)}
                      </span>
                      <span className={styles.signature}>
                        {pkg.signedBy
                          ? t("已验签 · {signer}…", "Signed · {signer}…", {
                              signer: pkg.signedBy.slice(0, 12),
                            })
                          : t("未验签", "Unsigned")}
                      </span>
                    </td>
                    <td>
                      <span className={styles.createdBy}>{pkg.createdBy}</span>
                      <span className={styles.createdAt}>
                        {timestampText(pkg.createdAt)}
                      </span>
                    </td>
                    <td>
                      {pkg.active ? (
                        <span
                          className={`${styles.badge} ${styles.badgeActive}`}
                        >
                          {t("生效中", "Active")}
                        </span>
                      ) : !pkg.available ? (
                        <span
                          className={`${styles.badge} ${styles.badgeGone}`}
                        >
                          {t("副本不可用", "Copy unavailable")}
                        </span>
                      ) : (
                        <span
                          className={`${styles.badge} ${styles.badgeStored}`}
                        >
                          {t("已登记", "Stored")}
                        </span>
                      )}
                    </td>
                    <td className={styles.tdAction}>
                      <button
                        type="button"
                        className={styles.activateButton}
                        disabled={pkg.active || !pkg.available}
                        title={
                          pkg.active
                            ? t("已经是生效版本", "This version is already active")
                            : !pkg.available
                              ? t(
                                  "副本已不在网关",
                                  "The copy is no longer on the gateway",
                                )
                              : t(
                                  "切到这一版（两次确认）",
                                  "Switch to this version (double confirmation)",
                                )
                        }
                        onClick={() =>
                          openConfirm({
                            kind: "activate",
                            packageId: pkg.packageId,
                            label: baselinePackageLabel(pkg),
                          })
                        }
                      >
                        {pkg.active
                          ? t("当前生效", "Active")
                          : t("设为生效", "Set active")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {/* ⑤ Agent 基线状态：agentd 上报的最新状态 / 分步结果 / 漂移与失败 */}
      <section className={styles.card} aria-labelledby="baseline-agent-status">
        <header className={styles.cardHead}>
          <h2 id="baseline-agent-status">
            {t("Agent 基线状态", "Agent baseline status")}
          </h2>
          <p>
            {t(
              "agentd 上报的最新状态、分步结果与观测值；可按基线或状态过滤。",
              "Latest status, step results and observations reported by agentd; filter by baseline or state.",
            )}
          </p>
        </header>

        <div className={styles.form}>
          <div className={styles.recordFields}>
            <label className={styles.field}>
              <span>{t("按基线过滤", "Filter by baseline")}</span>
              <input
                type="text"
                value={statusBaselineFilter}
                onChange={(event) => setStatusBaselineFilter(event.target.value)}
                placeholder="windows.sysmon / linux.audit"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className={styles.field}>
              <span>{t("按状态过滤", "Filter by state")}</span>
              <select
                className={styles.resolveInput}
                value={statusStateFilter}
                onChange={(event) => setStatusStateFilter(event.target.value)}
              >
                <option value="">{t("全部状态", "All states")}</option>
                {BASELINE_STATE_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {baselineStateLabel(value)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <span className={styles.actionHint}>
            {t(
              "每 15 秒自动刷新；超过 {minutes} 分钟未更新会标记为陈旧。",
              "Refreshes every 15 seconds; rows not updated for over {minutes} minutes are marked stale.",
              { minutes: staleAfterMinutes },
            )}
          </span>
        </div>

        {statuses.isLoading || statuses.isError ? (
          <div className={styles.noticeBlock}>
            {statuses.isLoading ? (
              <div className={styles.notice} role="status">
                {t("正在读取 Agent 基线状态…", "Loading agent baseline status…")}
              </div>
            ) : null}
            {statuses.isError ? (
              isRateLimitedError(statuses.error) ? (
                <RateLimitNotice error={statuses.error} />
              ) : (
                <div className={styles.noticeDanger} role="alert">
                  {knowledgeLoadErrorMessage(statuses.error)}
                </div>
              )
            ) : null}
          </div>
        ) : null}

        {!statuses.isLoading && !statuses.isError && statusRows.length === 0 ? (
          <div className={styles.empty}>
            <strong>
              {t(
                "尚无 Agent 上报基线状态",
                "No agent has reported baseline status yet",
              )}
            </strong>
            <span>
              {t(
                "激活基线后，agentd 会轮询并上报分步结果；当前过滤条件下没有记录。",
                "After a baseline is active, agentd polls and reports step results; there are no records under the current filters.",
              )}
            </span>
          </div>
        ) : null}

        {statusRows.length > 0 ? (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("Agent", "Agent")}</th>
                  <th>{t("基线 / 版本", "Baseline / version")}</th>
                  <th>{t("状态", "State")}</th>
                  <th>{t("分步结果", "Steps")}</th>
                  <th>{t("观测值", "Observed")}</th>
                  <th>{t("更新时间", "Updated")}</th>
                </tr>
              </thead>
              <tbody>
                {statusRows.map((row) => (
                  <tr key={`${row.agentId}:${row.baselineId}`}>
                    <td>
                      <span className={styles.versionLabel}>{row.agentId}</span>
                    </td>
                    <td>
                      <div className={styles.tdVersion}>
                        <span className={styles.versionLabel}>
                          {row.baselineId}
                        </span>
                        <span className={styles.versionMeta}>
                          {row.version || "—"}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={baselineStateBadgeClass(row.state)}>
                        {baselineStateLabel(row.state)}
                      </span>
                      {row.reason ? (
                        <span className={styles.versionMeta}>
                          {" "}
                          {row.reason}
                        </span>
                      ) : null}
                      {row.stale ? (
                        <span className={`${styles.badge} ${styles.badgeGone}`}>
                          {" "}
                          {t("陈旧", "Stale")}
                        </span>
                      ) : null}
                    </td>
                    <td className={styles.tdMuted}>
                      {baselineStepSummary(row.steps)}
                    </td>
                    <td
                      className={styles.tdMuted}
                      title={JSON.stringify(row.observed, null, 2)}
                    >
                      {observedSummary(row.observed)}
                    </td>
                    <td className={styles.tdMuted}>
                      {timestampText(row.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {pending ? (
        <div
          className={styles.backdrop}
          role="presentation"
          onClick={closeConfirm}
        >
          <div
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="baseline-confirm-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="baseline-confirm-title" className={styles.dialogTitle}>
              {pending.kind === "rollback"
                ? t(
                    "确认回滚到上一版基线？",
                    "Roll back to the previous baseline version?",
                  )
                : t(
                    "确认切换生效基线？",
                    "Switch the active baseline version?",
                  )}
            </h2>
            <p className={styles.dialogBody}>
              {t(
                "将把网关生效的安全基线切到 ",
                "This switches the gateway's active security baseline to ",
              )}
              <code className={styles.code}>{pending.label}</code>
              {pending.kind === "rollback"
                ? t("（上一版）", " (previous version)")
                : ""}
              {t("。", ". ")}
              <strong className={styles.dialogNote}>
                {t(
                  "激活后 agent 会按新基线收敛终端配置与服务",
                  "Once active, agents converge endpoint configuration and services to the new baseline",
                )}
              </strong>
              {t(
                "；停用不自动卸载，但仍需确认这次切换。",
                "; deactivating does not uninstall automatically, but this switch still needs confirmation.",
              )}
            </p>
            {activate.isError ? (
              <div className={styles.errorBanner} role="alert">
                {knowledgeActionErrorMessage(activate.error, "切换")}
              </div>
            ) : null}
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={closeConfirm}
                disabled={activate.isPending}
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={confirmAction}
                disabled={activate.isPending}
              >
                {activate.isPending
                  ? t("正在切换…", "Switching…")
                  : t("确认切换", "Confirm switch")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
