import type { LaunchInvestigationInput } from "../api/admin";
import type { InvestigationTopic } from "./investigationTopics";

export interface InvestigationLaunchForm {
  topic: InvestigationTopic;
  path: string;
  top: string;
  source: string;
  since: string;
}

function parseInteger(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 按题面构造下发参数。
 *
 * 网关（wist-contracts 题面注册表）按题面校验参数：跨题参数直接 400
 * `investigation_bad_params`（例如 `load` 不接受 `top` / `path`）。
 * 所以页面只发送当前题面允许的参数，不能把表单里的默认值一股脑带上。
 */
export function buildInvestigationLaunchInput(
  form: InvestigationLaunchForm,
): LaunchInvestigationInput {
  const input: LaunchInvestigationInput = { topic: form.topic };

  if (form.topic === "disk") {
    const path = form.path.trim();
    if (path !== "") input.path = path;
    const top = parseInteger(form.top);
    if (top !== undefined) input.top = top;
    return input;
  }

  if (form.topic === "logins") {
    const limit = parseInteger(form.top);
    if (limit !== undefined) input.limit = limit;
    const source = form.source.trim();
    if (source !== "") input.source = source;
    const since = parseInteger(form.since);
    if (since !== undefined) input.since = since;
    return input;
  }

  // load / accounts / persistence / exposure / telemetry-health / weak-passwords 不接受参数。
  return input;
}
