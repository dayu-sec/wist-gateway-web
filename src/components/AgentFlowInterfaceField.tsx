import { useCallback, useEffect, useState } from "react";
import { t } from "../i18n";
import styles from "./AgentFlowInterfaceField.module.css";
import {
  clearAgentFlowInterface,
  fetchAgentFlowInterface,
  setAgentFlowInterface,
} from "../api/admin";
import { adminApiErrorMessage } from "./adminApiError";

interface AgentFlowInterfaceFieldProps {
  agentId: string;
}

/**
 * 「指定网卡」（全流量面 `InterfaceFlow`）。
 *
 * 为什么按主机配：采集目录是全网一份，而网卡名是每台机器的局部事实
 * （NetBird 的覆盖网接口可能是 `wt0` / `wt1` / `enp1s0`）。目录里只声明
 * “在平台指定的网卡上采”，具体名字由这里指定；网关派活前把它落实成
 * `iface:<name>`，没配就不派（「待配置」，不是失败）。
 */
export function AgentFlowInterfaceField({
  agentId,
}: AgentFlowInterfaceFieldProps) {
  const [ifname, setIfname] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

