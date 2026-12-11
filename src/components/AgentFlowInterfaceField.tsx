import { useCallback, useEffect, useMemo, useState } from "react";
import { t } from "../i18n";
import styles from "./AgentFlowInterfaceField.module.css";
import {
  clearAgentFlowInterface,
  fetchAgentFlowInterface,
  fetchAgentPurpose,
  setAgentFlowInterface,
} from "../api/admin";
import { adminApiErrorMessage } from "./adminApiError";
import { interfaceNamesFromAddresses } from "../lib/flowInterface";

interface AgentFlowInterfaceFieldProps {
  agentId: string;
}

export function AgentFlowInterfaceField({
  agentId,
}: AgentFlowInterfaceFieldProps) {
  const [ifname, setIfname] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 候选网卡（来自这台机器上报的事实摘要）：只当输入提示，允许手工输入。
  const [candidates, setCandidates] = useState<string[]>([]);
  const listId = useMemo(
    () => `flow-iface-options-${Math.random().toString(36).slice(2, 8)}`,
    [],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const view = await fetchAgentFlowInterface(agentId);
      setIfname(view.ifname);
      setDraft(view.ifname ?? "");
    } catch (err) {
      setError(adminApiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    void fetchAgentPurpose(agentId)
      .then((view) => {
        if (!alive) return;
        setCandidates(
          interfaceNamesFromAddresses(view.factSummary?.networkAddresses ?? []),
        );
      })
      .catch(() => {
        // 候选只是提示：拿不到就退化成手工输入，不打扰运维（真实错误由保存时报）。
      });
    return () => {
      alive = false;
    };
  }, [agentId]);

  const submit = async (value: string) => {
    setPending(true);
    setError(null);
    try {
      const view =
        value.trim() === ""
          ? await clearAgentFlowInterface(agentId)
          : await setAgentFlowInterface(agentId, value.trim());
      setIfname(view.ifname);
      setDraft(view.ifname ?? "");
    } catch (err) {
      setError(adminApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <div className={styles.field}>
      <span className={styles.label}>
        {t("指定网卡（全流量面）", "Interface (full-traffic plane)")}
      </span>
      <span className={styles.hint}>
        {t(
          "目录只声明“在平台指定的网卡上采全流量”，具体是哪张由这里按主机指定；没配就不采这个面。",
          "The catalog only declares “collect full traffic on the platform-specified NIC”; the actual name is set here per host. Unset = the plane is not collected.",
        )}
      </span>
      <div className={styles.row}>
        <input
          className={styles.input}
          list={listId}
          value={draft}
          placeholder="wt0 / eth0"
          disabled={loading || pending}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void submit(draft);
            }
          }}
        />
        <datalist id={listId}>
          {candidates.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <button
          type="button"
          className={styles.primary}
          disabled={loading || pending || draft.trim() === (ifname ?? "")}
          onClick={() => void submit(draft)}
        >
          {pending ? t("保存中…", "Saving…") : t("保存", "Save")}
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={loading || pending || ifname === null}
          onClick={() => void submit("")}
        >
          {t("撤销", "Clear")}
        </button>
      </div>
      {candidates.length > 0 ? (
        <span className={styles.hint}>
          {t("本机上报的网卡：{list}", "Interfaces reported by this host: {list}", {
            list: candidates.join(" / "),
          })}
        </span>
      ) : null}
      <span className={styles.state}>
        {loading
          ? t("读取中…", "Loading…")
          : ifname === null
            ? t(
                "未配置：全流量面当前不派",
                "Not configured: the full-traffic plane is not dispatched",
              )
            : t("当前：{name}", "Current: {name}", { name: ifname })}
      </span>
      {error ? <span className={styles.error}>{error}</span> : null}
    </div>
  );
}

