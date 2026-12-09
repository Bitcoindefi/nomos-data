"use client";

// Devices: lets someone check what their phone or computer can host as a local
// agent, connect to the Ollama server on that machine, and run a test task.
// Nothing runs until the person presses a button, and closing the tab stops it.

import { useEffect, useState } from "react";
import type { Agent, DeviceClass } from "@/lib/types";
import { DEVICE_LABEL, DEVICE_MAX_TIER, detectDeviceClass, isLocal } from "@/lib/local";

const OLLAMA = "http://localhost:11434";
const RANK: Record<DeviceClass, number> = { phone: 0, laptop: 1, workstation: 2 };
const TEST_PROMPT =
  "Turn these notes into a 3-item checklist: buy domain, deploy to Vercel, post the launch thread.";

type Probe = {
  deviceClass: DeviceClass;
  mobile: boolean;
  memoryGb?: number;
  cores?: number;
  webgpu: boolean | null;
  charging: boolean | null;
};

type OllamaState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok"; models: string[] }
  | { status: "missing" };

export default function DevicesPage() {
  const [probe, setProbe] = useState<Probe | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [ollama, setOllama] = useState<OllamaState>({ status: "idle" });
  const [model, setModel] = useState("");
  const [lending, setLending] = useState(false);
  const [origin, setOrigin] = useState("https://your-nomos-site");
  const [test, setTest] = useState<{ running: boolean; output?: string; ms?: number; error?: string }>({
    running: false,
  });

  useEffect(() => {
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      userAgentData?: { mobile?: boolean };
      gpu?: { requestAdapter: () => Promise<unknown> };
      getBattery?: () => Promise<{ charging: boolean }>;
    };
    const mobile = nav.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(nav.userAgent);
    const base = {
      mobile,
      memoryGb: nav.deviceMemory,
      cores: nav.hardwareConcurrency,
    };
    const next: Probe = { ...base, deviceClass: detectDeviceClass(base), webgpu: null, charging: null };
    setProbe(next);
    setOrigin(window.location.origin);
    (async () => {
      let webgpu = false;
      try {
        webgpu = Boolean(nav.gpu && (await nav.gpu.requestAdapter()));
      } catch {
        webgpu = false;
      }
      let charging: boolean | null = null;
      try {
        charging = nav.getBattery ? (await nav.getBattery()).charging : null;
      } catch {
        charging = null;
      }
      setProbe((p) => (p ? { ...p, webgpu, charging } : p));
    })();
    fetch("/api/agents")
      .then((r) => r.json())
      .then((d: { data?: Agent[] }) => setAgents((d.data ?? []).filter(isLocal)))
      .catch(() => setAgents([]));
  }, []);

  async function checkOllama() {
    setOllama({ status: "checking" });
    try {
      const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { models?: { name: string }[] };
      const models = (data.models ?? []).map((m) => m.name);
      setOllama({ status: "ok", models });
      setModel((m) => m || models[0] || "");
    } catch {
      setOllama({ status: "missing" });
    }
  }

  async function runTest() {
    if (!model) return;
    setTest({ running: true });
    const t0 = performance.now();
    try {
      const res = await fetch(`${OLLAMA}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [{ role: "user", content: TEST_PROMPT }],
        }),
      });
      if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
      const data = (await res.json()) as { message?: { content?: string } };
      setTest({ running: false, output: data.message?.content?.trim() || "(empty answer)", ms: performance.now() - t0 });
    } catch (e) {
      setTest({ running: false, error: e instanceof Error ? e.message : "The test run failed." });
    }
  }

  const hostable = probe
    ? agents.filter((a) => RANK[a.device_class ?? "laptop"] <= RANK[probe.deviceClass])
    : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "28px", maxWidth: "860px", margin: "0 auto" }}>
      <header style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <span className="caps-mark">§ devices</span>
        <h1 className="font-display" style={{ fontSize: "clamp(2rem, 5vw, 3.25rem)", margin: 0, lineHeight: 1.1, color: "var(--ink)" }}>
          run a local agent on your device.
        </h1>
        <p style={{ margin: 0, color: "var(--text-dim)", lineHeight: 1.65, maxWidth: "640px" }}>
          Local agents are open models that run on a phone, a laptop or a workstation. A device receives a whole
          subtask and sends back a whole result, so nothing streams between devices word by word. Each device only
          gets tasks it can handle: phones take simple work, laptops take simple and moderate, workstations take
          anything.
        </p>
      </header>

      <section className="card" style={{ padding: "20px 22px", display: "flex", flexDirection: "column", gap: "14px" }}>
        <h2 className="font-display" style={{ margin: 0, fontSize: "1.375rem", color: "var(--ink)" }}>
          1. This device
        </h2>
        {probe ? (
          <>
            <p style={{ margin: 0, fontSize: "1rem", color: "var(--text)" }}>
              Looks like a <b>{DEVICE_LABEL[probe.deviceClass]}</b>. It can take{" "}
              <b>{DEVICE_MAX_TIER[probe.deviceClass]}</b> tasks
              {probe.deviceClass === "phone" ? " only" : probe.deviceClass === "laptop" ? " and below" : " and everything below"}.
            </p>
            <ul style={{ margin: 0, paddingLeft: "18px", color: "var(--text-dim)", fontSize: "0.875rem", lineHeight: 1.7 }}>
              <li>Memory reported by the browser: {probe.memoryGb ? `${probe.memoryGb} GB or more` : "not reported"}</li>
              <li>Processor threads: {probe.cores ?? "not reported"}</li>
              <li>
                WebGPU: {probe.webgpu === null ? "checking…" : probe.webgpu ? "available" : "not available in this browser"}
              </li>
              <li>
                Power: {probe.charging === null ? "not reported" : probe.charging ? "plugged in" : "on battery, plug it in before lending it"}
              </li>
            </ul>
            <div>
              <div className="caps-meta" style={{ marginBottom: "8px" }}>
                Local agents this device can host · {hostable.length}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                {hostable.map((a) => (
                  <a key={a.id} href={`/agents/${a.id}`} className="pill-neo" style={{ fontSize: "0.75rem", padding: "4px 10px", textDecoration: "none", color: "var(--ink)" }}>
                    {a.name} · {a.local_model}
                  </a>
                ))}
                {hostable.length === 0 && agents.length > 0 && (
                  <span style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>None yet for this class.</span>
                )}
              </div>
            </div>
          </>
        ) : (
          <p style={{ margin: 0, color: "var(--text-muted)" }}>Checking this device…</p>
        )}
      </section>

      <section className="card" style={{ padding: "20px 22px", display: "flex", flexDirection: "column", gap: "14px" }}>
        <h2 className="font-display" style={{ margin: 0, fontSize: "1.375rem", color: "var(--ink)" }}>
          2. Connect Ollama
        </h2>
        <p style={{ margin: 0, color: "var(--text-dim)", lineHeight: 1.65, fontSize: "0.9375rem" }}>
          Local agents run through <a href="https://ollama.com" style={{ color: "var(--ink)" }}>Ollama</a> on
          this machine. Start it so this page is allowed to talk to it, then pull a small model:
        </p>
        <pre
          style={{
            margin: 0,
            padding: "12px 14px",
            background: "var(--cream-2)",
            border: "1.5px solid var(--ink)",
            borderRadius: "10px",
            fontSize: "0.8125rem",
            overflowX: "auto",
          }}
        >{`OLLAMA_ORIGINS=${origin} ollama serve
ollama pull llama3.2:1b`}</pre>
        <div style={{ display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" className="btn-neo-ghost" onClick={checkOllama} disabled={ollama.status === "checking"}>
            {ollama.status === "checking" ? "Checking…" : "Check connection"}
          </button>
          {ollama.status === "ok" && (
            <span style={{ fontSize: "0.875rem", color: "var(--text)" }}>
              Connected. {ollama.models.length} model{ollama.models.length === 1 ? "" : "s"} installed.
            </span>
          )}
          {ollama.status === "missing" && (
            <span style={{ fontSize: "0.875rem", color: "var(--text)" }}>
              Couldn&apos;t reach Ollama at localhost:11434. Start it with the command above and check again.
            </span>
          )}
        </div>
      </section>

      <section className="card" style={{ padding: "20px 22px", display: "flex", flexDirection: "column", gap: "14px" }}>
        <h2 className="font-display" style={{ margin: 0, fontSize: "1.375rem", color: "var(--ink)" }}>
          3. Lend this device
        </h2>
        <p style={{ margin: 0, color: "var(--text-dim)", lineHeight: 1.65, fontSize: "0.9375rem" }}>
          Your device only works while you allow it and this tab stays open. Closing the tab stops everything.
        </p>
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
          <button
            type="button"
            className={lending ? "btn-neo-ghost" : "btn-neo"}
            onClick={() => setLending((v) => !v)}
            disabled={ollama.status !== "ok"}
            style={{ opacity: ollama.status === "ok" ? 1 : 0.45 }}
          >
            {lending ? "Pause" : "Lend this device"}
          </button>
          {ollama.status !== "ok" && (
            <span style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>Connect Ollama first.</span>
          )}
          {lending && <span style={{ fontSize: "0.875rem", color: "var(--text)" }}>Lending. Run a test task to see it work.</span>}
        </div>
        {lending && ollama.status === "ok" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <label style={{ display: "flex", gap: "10px", alignItems: "center", fontSize: "0.875rem" }}>
              Model
              <select value={model} onChange={(e) => setModel(e.target.value)} className="textarea-neo" style={{ minHeight: "unset", padding: "6px 10px", width: "auto" }}>
                {ollama.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--text-muted)" }}>Test task: {TEST_PROMPT}</p>
            <div>
              <button type="button" className="btn-neo" onClick={runTest} disabled={test.running || !model}>
                {test.running ? "Running on this device…" : "Run test task"}
              </button>
            </div>
            {test.output && (
              <div className="card" style={{ padding: "12px 14px", whiteSpace: "pre-wrap", fontSize: "0.875rem" }}>
                <div className="caps-meta" style={{ marginBottom: "6px" }}>
                  Done on this device in {((test.ms ?? 0) / 1000).toFixed(1)} s
                </div>
                {test.output}
              </div>
            )}
            {test.error && <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--text)" }}>{test.error}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
