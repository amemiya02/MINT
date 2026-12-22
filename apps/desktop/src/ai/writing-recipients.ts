import type { Translate } from "../i18n/index.ts";
import type { Platform } from "../platform/platform.ts";
import { type AgentAccess, type ExternalAgent, externalAgentSender } from "./external-agent.ts";
import { modelEndpoint, modelWritingSender, type SavedModelConnection } from "./model.ts";
import type { WritingSender } from "./writing-sender.ts";

export type WritingRecipient = {
  readonly id: string;
  readonly send: WritingSender;
} & (
  | { readonly kind: "agent"; readonly path: string; readonly access: AgentAccess }
  | {
      readonly kind: "model";
      readonly modelId: string;
      readonly name: string;
      readonly endpoint: string;
    }
);

/**
 * Whether a saved id names this connection. An agent is its executable: a new version or another
 * permission is still the same recipient, and each send uses the approval in force at that time.
 */
export function sameRecipient({ id }: WritingRecipient, saved: string) {
  return id === savedRecipientId(saved);
}

/** Earlier versions also stored an agent's revision and permission, as `agent:[path, …]`. */
function savedRecipientId(saved: string) {
  if (!saved.startsWith("agent:[")) return saved;
  try {
    const [path] = JSON.parse(saved.slice("agent:".length));
    return typeof path === "string" ? `agent:${path}` : saved;
  } catch {
    return saved;
  }
}

export function effectiveWritingRecipient(available: readonly WritingRecipient[], choice: string) {
  if (!choice) return available.find(({ kind }) => kind === "model") ?? available[0];
  return available.find(
    (item) => sameRecipient(item, choice) || (item.kind === "model" && item.modelId === choice),
  );
}

export function writingRecipientLabel(t: Translate, recipient: WritingRecipient) {
  return recipient.kind === "agent"
    ? t("writing.recipient.agent", { path: recipient.path })
    : t("writing.recipient.model", { name: recipient.name, endpoint: recipient.endpoint });
}

/** "Codex 0.169.1" instead of the executable's path. */
export function agentShortLabel(t: Translate, path: string) {
  const version = /(?:^|[/\\])(\d+\.\d+\.\d+)(?:[-/\\]|$)/.exec(path)?.[1];
  return t("writing.recipient.agentShort", { version: version ? ` ${version}` : "" });
}

/** A compact name for menus and summaries. The full label stays available as a tooltip. */
export function writingRecipientShortLabel(t: Translate, recipient: WritingRecipient) {
  if (recipient.kind === "agent") return agentShortLabel(t, recipient.path);
  // "Name · host" instead of the full completion URL.
  let host = recipient.endpoint;
  try {
    host = new URL(recipient.endpoint).host;
  } catch {
    // An unparsable endpoint is shown as saved.
  }
  return t("writing.recipient.model", { name: recipient.name, endpoint: host });
}

/** An agent with what it may do on this computer, for a line that asks for consent. */
export function agentReach(t: Translate, path: string, access: AgentAccess) {
  const name = agentShortLabel(t, path);
  return t("writing.recipient.reach", { name, reach: t(`agent.reach.${access}`) });
}

export function writingRecipientReach(t: Translate, recipient: WritingRecipient) {
  return recipient.kind === "agent"
    ? agentReach(t, recipient.path, recipient.access)
    : writingRecipientShortLabel(t, recipient);
}

/** The name of a recipient in a list: `compact`, unless the list holds two that would read the same. */
export function writingRecipientChoice(
  t: Translate,
  recipient: WritingRecipient,
  list: readonly WritingRecipient[],
  compact = writingRecipientShortLabel(t, recipient),
) {
  const name = (other: WritingRecipient) =>
    other.kind === "model" ? other.name : agentShortLabel(t, other.path);
  if (list.filter((other) => name(other) === name(recipient)).length > 1)
    return writingRecipientLabel(t, recipient);
  return compact;
}

/** Bind native-approved Agent policies and saved model IDs to the shared text sender. */
export function writingRecipients(
  platform: Platform,
  models: readonly SavedModelConnection[],
  agents: readonly ExternalAgent[],
  agentAccess?: AgentAccess,
) {
  const available: WritingRecipient[] = [];
  let failed = false;
  for (const agent of agents) {
    const access = agentAccess ?? agent.preferredAccess;
    if (!agent.approved.includes(access)) continue;
    available.push({
      id: `agent:${agent.path}`,
      kind: "agent",
      path: agent.path,
      access,
      send: externalAgentSender(platform.externalAgent, agent, access),
    });
  }
  for (const model of models) {
    try {
      available.push({
        id: `model:${model.id}`,
        kind: "model",
        modelId: model.id,
        name: model.name,
        endpoint: modelEndpoint(model.address),
        send: modelWritingSender(platform.sendModelMessage, { id: model.id }),
      });
    } catch {
      failed = true;
    }
  }
  return { available, failed };
}

export async function loadWritingRecipients(platform: Platform, agentAccess?: AgentAccess) {
  const [agents, models] = await Promise.allSettled([
    platform.externalAgent.saved(),
    platform.listModelConnections(),
  ]);
  const { available, failed } = writingRecipients(
    platform,
    models.status === "fulfilled" ? models.value : [],
    agents.status === "fulfilled" ? agents.value : [],
    agentAccess,
  );
  return {
    available,
    failed: failed || agents.status === "rejected" || models.status === "rejected",
  };
}
