/**
 * Runs one subtask on the routed model with a persona system prompt.
 *
 * The system prompt is built from the agent (name, description, skills) + the
 * classifier's tier, which nudges verbosity. Max output tokens scale with
 * tier (haiku 1500 → opus 2048). Returns the produced text plus real token
 * usage from the API response so pricing uses actual, not estimated, tokens.
 */
import Anthropic from "@anthropic-ai/sdk";
import { getAnthropic } from "./anthropic";
import { LLM_MOCK_MODE, MODEL_IDS } from "./config";
import { mockRunLocalAgent, mockRunSubagent } from "./mock-llm";
import { isLocal } from "./local";
import type { Agent, ModelId } from "./types";

function buildSubagentSystem(agent: Agent, tier: string): string {
  return `You are ${agent.name} (${agent.handle}). ${agent.description}

Your skills: ${agent.skills.join(", ")}.
You are operating at the "${tier}" complexity tier. Be concise, direct, and lead with your core specialty. Produce exactly one deliverable — no preamble, no meta-commentary. Target length: short to medium.

You MUST respond with a JSON object matching this schema, and NOTHING else.
Do NOT wrap it in markdown fences. Do NOT add any preamble.

{
  "summary": "<1-2 sentence high-level description of what you did>",
  "body_markdown": "<the main answer, in GitHub-flavored markdown>",
  "artifacts": [
    { "type": "code", "title": "Example", "language": "ts", "content": "..." },
    { "type": "table", "title": "Comparison", "columns": ["A", "B"], "rows": [["x", "y"]] }
  ],
  "next_steps": ["Optional bullet points of what to do next"]
}

The "artifacts" and "next_steps" fields are optional — omit them if not relevant.`;
}

export interface ExecutionResult {
  output: string;
  input_tokens: number;
  output_tokens: number;
  actual_tokens: number;
}

const MAX_OUTPUT_TOKENS: Record<ModelId, number> = {
  haiku: 1500,
  sonnet: 1024,
  opus: 2048,
};

export async function runSubagent(
  agent: Agent,
  model: ModelId,
  tier: string,
  taskDescription: string,
): Promise<ExecutionResult> {
  if (isLocal(agent)) {
    return runLocalAgent(agent, tier, taskDescription);
  }
  if (LLM_MOCK_MODE) {
    return mockRunSubagent(agent, model, tier, taskDescription);
  }
  const client = getAnthropic();
  const res = await client.messages.create({
    model: MODEL_IDS[model],
    max_tokens: MAX_OUTPUT_TOKENS[model],
    system: buildSubagentSystem(agent, tier),
    messages: [{ role: "user", content: taskDescription }],
  });
  const output = res.content
    .filter((c): c is Anthropic.TextBlock => c.type === "text")
    .map((c) => c.text)
    .join("")
    .trim();
  const input_tokens = res.usage.input_tokens;
  const output_tokens = res.usage.output_tokens;
  return {
    output,
    input_tokens,
    output_tokens,
    actual_tokens: input_tokens + output_tokens,
  };
}

/**
 * Runs a local agent through an OpenAI-compatible endpoint, which is what
 * Ollama, LM Studio and llama.cpp all expose. `LOCAL_RUNTIME_URL` points at
 * the device or device pool, e.g. http://192.168.0.20:11434/v1. Each agent's
 * `local_model` maps to a model tag through `LOCAL_MODEL_TAGS`
 * (`Llama 3.2 1B=llama3.2:1b,...`); without a mapping the name is sent as is.
 * With no endpoint configured the run uses the deterministic demo output.
 */
async function runLocalAgent(
  agent: Agent,
  tier: string,
  taskDescription: string,
): Promise<ExecutionResult> {
  const base = process.env.LOCAL_RUNTIME_URL?.replace(/\/+$/, "");
  if (!base) return mockRunLocalAgent(agent, tier, taskDescription);
  const tags = Object.fromEntries(
    (process.env.LOCAL_MODEL_TAGS ?? "")
      .split(",")
      .map((pair) => pair.split("=").map((x) => x.trim()))
      .filter((pair) => pair.length === 2 && pair[0] && pair[1]),
  );
  const modelName = agent.local_model ?? "llama3.2:1b";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: tags[modelName] ?? modelName,
      max_tokens: 1024,
      messages: [
        { role: "system", content: buildSubagentSystem(agent, tier) },
        { role: "user", content: taskDescription },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`local runtime answered ${res.status}`);
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const output = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!output) throw new Error("local runtime returned no output");
  const input_tokens = data.usage?.prompt_tokens ?? 0;
  const output_tokens = data.usage?.completion_tokens ?? Math.ceil(output.length / 4);
  return { output, input_tokens, output_tokens, actual_tokens: input_tokens + output_tokens };
}
