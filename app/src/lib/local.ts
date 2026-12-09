/**
 * Local agents: open models that run on a phone, a laptop or a workstation
 * instead of a hosted Claude model.
 *
 * Each device class can only take work up to a certain tier, so a phone never
 * gets a complex task. Nothing streams between devices token by token: a
 * device receives a whole subtask and returns a whole result.
 */
import type { Agent, AgentRuntime, DeviceClass, Tier } from "./types";

export const DEVICE_LABEL: Record<DeviceClass, string> = {
  phone: "phone",
  laptop: "laptop",
  workstation: "workstation",
};

const TIER_RANK: Record<Tier, number> = { simple: 0, moderate: 1, complex: 2 };

/** Highest tier each device class is trusted with. */
export const DEVICE_MAX_TIER: Record<DeviceClass, Tier> = {
  phone: "simple",
  laptop: "moderate",
  workstation: "complex",
};

export function runtimeOf(agent: Agent): AgentRuntime {
  return agent.runtime ?? "cloud";
}

export function isLocal(agent: Agent): boolean {
  return runtimeOf(agent) === "local";
}

/** Whether a local agent's device can take a task of this tier. */
export function canHandleTier(agent: Agent, tier: Tier): boolean {
  if (!isLocal(agent)) return true;
  const device = agent.device_class ?? "laptop";
  return TIER_RANK[tier] <= TIER_RANK[DEVICE_MAX_TIER[device]];
}

/** Short label such as "on phone · Llama 3.2 1B". */
export function localLabel(agent: Agent): string {
  const device = DEVICE_LABEL[agent.device_class ?? "laptop"];
  return agent.local_model ? `on ${device} · ${agent.local_model}` : `on ${device}`;
}

/**
 * Classifies the current browser's device from what the browser reports.
 * Runs only in the browser.
 */
export function detectDeviceClass(info: {
  mobile: boolean;
  memoryGb?: number;
  cores?: number;
}): DeviceClass {
  if (info.mobile) return "phone";
  const mem = info.memoryGb ?? 8;
  const cores = info.cores ?? 4;
  // navigator.deviceMemory caps at 8, so 8 GB plus many cores is the best signal we get.
  if (mem >= 8 && cores >= 10) return "workstation";
  return "laptop";
}
