import { useState } from "react";
import { ApiError } from "../api";
import type { MachineClass } from "../types";
import { useClassifyAgentPurpose } from "../hooks";
import { t } from "../i18n";
import styles from "./AgentPurposeClassifyPanel.module.css";

const MACHINE_CLASS_OPTIONS: MachineClass[] = [
  "MacDaily",
  "MacDev",
  "LinuxHost",
  "LinuxCompute",
  "LinuxData",
];

interface AgentPurposeClassifyPanelProps {
  agentId: string;
  currentClass: MachineClass | null;
  suggestedClass: MachineClass | null;
  suggestionId: string | null;
  hasFacts: boolean;
  /** 已观测到的平台（`factSummary.os`）；`null` = 还没事实（此时表单本来就被挡住）。 */
  platform: string | null;
}

/**
 * 归档用途判定（模型 `AdminClassifyAgent`）。
 *
 * 判定是**采集范围的前置**：它决定取哪份模板、也就决定了能派哪些采集面。
 * 所以它紧贴在「派活被挡住」的地方（系统采集页的前置提示里），而不是自占一页。
 *
 * 两个必须说在前面的事：
 *   · 分类必须与该机器**已观测到的平台**一致（网关联没有事实时报 400，不默认放行）；
 *   · 改判就是改采集范围：**合规边界**，因此留判的人与时间。
 */
export function AgentPurposeClassifyPanel({
  agentId,
  currentClass,
  suggestedClass,
  suggestionId,
  hasFacts,
  platform,
}: AgentPurposeClassifyPanelProps) {
  const mutation = useClassifyAgentPurpose(agentId);
  const [selected, setSelected] = useState<MachineClass | "">(
    currentClass ?? suggestedClass ?? "",
  );
  const [note, setNote] = useState("");
  // 既无建议也无当前判定时的默认值要**按平台**给：网关只接受与已观测平台一致的类别，
  // 写死 MacDaily 会让 Linux 机器一点提交就 400（旧行为的坑）。
  const fallback: MachineClass = platform === "macos" ? "MacDaily" : "LinuxHost";
  const value = selected || suggestedClass || fallback;

  return (
    <section className={styles.classifyPanel} aria-labelledby="agent-purpose-classify">
      <header className={styles.classifyHeader}>
        <h2 className={styles.classifyTitle} id="agent-purpose-classify">
          {t("归档用途判定", "Archive purpose classification")}
        </h2>
        <span className={styles.classifyHint}>
          {t("判定是", "Classification is ")}
          <strong>{t("授权工作模板的前置", "a prerequisite for granting work templates")}</strong>
          {t(
            "（它决定取哪份模板、能派哪些采集面）；改判就是改采集范围，所以留判的人与时间",
            " (it selects the template and thus which collection families can be granted); reclassifying changes the collection scope, so who classified and when is recorded",
          )}
        </span>
      </header>

      {!hasFacts ? (
        <p className={styles.classifyBlocked}>
          {t(
            "这台机器还没上报过事实摘要：网关无法确认它的平台，因此",
            "This machine has not reported a fact summary yet: the gateway cannot confirm its platform, so it ",
          )}
          <strong>{t("拒绝", "refuses")}</strong>
          {t(
            "归档判定（不默认放行）。等它上报后再来。",
            " to archive a classification (it does not allow by default). Come back after it reports.",
          )}
        </p>
      ) : (
        <div className={styles.classifyForm}>
          <label className={styles.classifyField}>
            {t("机器类别", "Machine class")}
            <select
              className={styles.classifyInput}
              value={value}
              onChange={(event) =>
                setSelected(event.target.value as MachineClass)
              }
            >
              {MACHINE_CLASS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                  {option === suggestedClass
                    ? t("（网关建议）", " (gateway suggestion)")
                    : ""}
                  {option === currentClass
                    ? t("（当前判定）", " (current classification)")
                    : ""}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.classifyField}>
            {t("备注（可留空）", "Note (optional)")}
            <input
              className={styles.classifyInput}
              value={note}
              placeholder={t(
                "例如：这台是开发机，采纳网关建议",
                "For example: this is a development machine, take the gateway suggestion",
              )}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          <button
            type="button"
            className={styles.classifyButton}
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate({
                machineClass: value,
                // 与当前建议一致时记下「采纳了哪一次建议」，不一致就是改判/推翻。
                suggestionId: value === suggestedClass ? suggestionId ?? undefined : undefined,
                note: note.trim() ? note.trim() : undefined,
              })
            }
          >
            {mutation.isPending
              ? t("提交中…", "Submitting…")
              : t("归档判定", "Archive classification")}
          </button>
          {mutation.isError ? (
            <span className={styles.classifyError} role="alert">
              {classifyErrorMessage(mutation.error)}
            </span>
          ) : null}
          {mutation.isSuccess ? (
            <span className={styles.classifyOk} role="status">
              {t("已归档：{machineClass}", "Archived: {machineClass}", {
                machineClass: mutation.data.machineClass,
              })}
            </span>
          ) : null}
        </div>
      )}
    </section>
  );
}

function classifyErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    // 400 的两种原因（没事实 / 分类与平台不符）网关都写在正文里，原样透出。
    if (error.status === 400)
      return (
        error.detail ??
        t("请求不成立（HTTP 400）。", "The request is not valid (HTTP 400).")
      );
    if (error.status === 404)
      return t("未知 Agent（HTTP 404）。", "Unknown agent (HTTP 404).");
    return t(
      "归档失败（HTTP {status}）：{detail}",
      "Archiving failed (HTTP {status}): {detail}",
      {
        status: error.status,
        detail: error.detail ?? t("请检查网关日志。", "Check the gateway logs."),
      },
    );
  }
  return t(
    "归档失败：响应不符合当前契约。",
    "Archiving failed: the response does not match the current contract.",
  );
}
