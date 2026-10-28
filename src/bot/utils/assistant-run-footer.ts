import { getAgentDisplayName } from "../../agent/types.js";
import type { AssistantRunInfo, AssistantRunTokens } from "../assistant-run-state.js";

const LIMIT = 700;
const forbidden = /main|subagents|input|output|reasoning|cache|provider/gi;

function identifier(value: string): string {
  const result =
    value
      .trim()
      .replace(forbidden, "")
      .replace(/[^\p{L}\p{N}_.-]+/gu, "_")
      .replace(/^[_\.]+|[_\.]+$/g, "") || "unknown";
  return result.length > LIMIT / 2 ? "unknown" : result;
}

function compact(value: number): string {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}m`;
  if (value >= 1_000) return `${Number((value / 1_000).toFixed(1))}k`;
  return String(value);
}

function tokenSegment(tokens?: AssistantRunTokens): string {
  if (!tokens) return "👤—";
  const total = tokens.input + tokens.output + tokens.reasoning;
  return `👤Σ${compact(total)}(📥${compact(tokens.input)}·📤${compact(tokens.output)}·🧠${compact(tokens.reasoning)})·♻️${compact(tokens.cacheRead)}↓/${compact(tokens.cacheWrite)}↑`;
}

function budgetModels(models: string[], available: number): string {
  const items = models.map(identifier);
  if (!items.length) return "unknown";
  for (let count = items.length; count >= 0; count--) {
    const omitted = items.length - count;
    const suffix = omitted > 0 ? `+${omitted}` : "";
    const kept = items.slice(0, count);
    while (kept.length && [...kept, suffix].join("+").length > available) kept.pop();
    const actualOmitted = items.length - kept.length;
    const marker = actualOmitted ? `+${actualOmitted}` : "";
    const candidate = [...kept, marker].filter(Boolean).join("+");
    if (candidate.length <= available) return candidate;
  }
  return `+${items.length}`;
}

export function formatAssistantRunFooter(run: AssistantRunInfo, finishedAt = Date.now()): string {
  const agent = identifier(
    run.configuredAgent ? getAgentDisplayName(run.configuredAgent) : "Assistant",
  ).replace(/^🛠️?/, "");
  const firstPrefix = `🛠${agent}·🤖`;
  const firstSuffix = `·🕒${(Math.max(0, finishedAt - run.startedAt) / 1000).toFixed(1)}s`;
  const models = run.rootModelIDs?.length
    ? run.rootModelIDs
    : run.configuredModelID
      ? [run.configuredModelID]
      : [];
  const root = tokenSegment(run.rootTokens);
  const hasChildren = Boolean(run.childSessionIds?.length);
  const childPrefix = hasChildren ? `🧩${run.childSessionIds!.length}🤖` : "";
  const childSuffix = hasChildren ? `·${tokenSegment(run.childTokens).replace(/^👤/, "")}` : "";
  const fixedLine1 = firstPrefix.length + firstSuffix.length + 1 + root.length;
  const fixedChildren = hasChildren ? 1 + childPrefix.length + childSuffix.length : 0;
  const fixedLength = fixedLine1 + fixedChildren;
  const modelBudget = Math.max(2, LIMIT - fixedLength);
  const rootBudget = Math.ceil(modelBudget / 2);
  const childBudget = modelBudget - rootBudget;
  const rootList = budgetModels(models, rootBudget);
  const childList = hasChildren ? budgetModels(run.childModelIDs ?? [], childBudget) : "";
  const first = `${firstPrefix}${rootList}${firstSuffix}·${root}`;
  if (!hasChildren) {
    return first;
  }
  const second = `${childPrefix}${childList}${childSuffix}`;
  return `${first}\n${second}`;
}
