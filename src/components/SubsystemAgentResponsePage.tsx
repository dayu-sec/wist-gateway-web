import { useParams } from "react-router-dom";
import { AgentPageHeader } from "./AgentPageHeader";
import { ResponseLaunchPanel } from "./ResponseLaunchPanel";

/**
 * 单机「处置」页：`/agents/:agentId/response`。
 *
 * 为什么在这一页也放一份（主机列表的「发起处置」已经有了）：处置的**起点是一台具体的机器** ——
 * 在「主机指标」看到盘满了，下一步就该在同一页头下点「处置」，而不是回列表再找回这台机器。
 * 两处共用同一个面板，参数与流程只有一套。
 */
export function SubsystemAgentResponsePage() {
  const { agentId = "" } = useParams();
  return (
    <>
      <AgentPageHeader agentId={agentId} active="response" />
      <ResponseLaunchPanel agentId={agentId} embedded />
    </>
  );
}
