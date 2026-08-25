import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { getOpenAI, getModel } from "./openai";
import { preflight } from "./preflight";
import { TriageResultSchema, triageJsonSchema } from "./schema";
import { saveResult } from "./store";
import type { InboundMessage, TriageRecord, TriageResult } from "./types";

let cachedPrompt: string | null = null;

async function loadSystemPrompt(): Promise<string> {
  if (cachedPrompt) return cachedPrompt;
  const p = path.join(process.cwd(), "prompts", "triage.md");
  cachedPrompt = await fs.readFile(p, "utf-8");
  return cachedPrompt;
}

export async function triage(msg: InboundMessage): Promise<TriageRecord> {
  const now = () => new Date().toISOString();

  // 1. Cheap deterministic gate. Saves tokens and gives us a testable answer
  //    for the empty and garbled messages in the sample data.
  const gate = preflight(msg);
  if (!gate.usable) {
    const record: TriageRecord = {
      id: msg.id,
      result: {
        category: "unusable",
        priority: "low",
        summary: `Skipped by preflight: ${gate.reason}.`,
        next_action: "Manual review, insufficient content to route.",
        confidence: 1,
      },
      source: "preflight",
      model: null,
      triaged_at: now(),
    };
    await saveResult(record);
    return record;
  }

  // 2. LLM call with structured output constraint.
  try {
    const result = await callLLMWithRetry(msg);
    const record: TriageRecord = {
      id: msg.id,
      result,
      source: "llm",
      model: getModel(),
      triaged_at: now(),
    };
    await saveResult(record);
    return record;
  } catch (err) {
    // 3. Deterministic fallback. The tool must not crash on a single bad call.
    const errorMsg = err instanceof Error ? err.message : String(err);
    const record: TriageRecord = {
      id: msg.id,
      result: {
        category: "unusable",
        priority: "low",
        summary: "Automatic triage failed. Needs human review.",
        next_action: "Manual review. LLM triage error, retry or route by hand.",
        confidence: 0,
      },
      source: "fallback",
      model: getModel(),
      triaged_at: now(),
      error: truncate(errorMsg, 300),
    };
    await saveResult(record);
    return record;
  }
}

async function callLLMWithRetry(msg: InboundMessage): Promise<TriageResult> {
  const system = await loadSystemPrompt();
  const user = buildUserMessage(msg);

  // First attempt.
  const first = await callLLM(system, user);
  const parsed = TriageResultSchema.safeParse(first.parsed);
  if (parsed.success) return parsed.data;

  // One corrective retry that echoes back the validation error.
  const correction = [
    "Your previous response failed schema validation.",
    `Errors: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    "Reply again with a JSON object that satisfies the schema exactly.",
  ].join("\n");
  const retry = await callLLM(system, `${user}\n\n${correction}`);
  const reparsed = TriageResultSchema.safeParse(retry.parsed);
  if (reparsed.success) return reparsed.data;

  throw new Error(
    `Model output failed validation twice: ${reparsed.error.issues[0]?.message ?? "unknown error"}`
  );
}

async function callLLM(system: string, user: string): Promise<{ raw: string; parsed: unknown }> {
  const client = getOpenAI();
  const model = getModel();

  const completion = await client.chat.completions.create({
    model,
    temperature: 0.2,
    max_tokens: 400,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "triage_result",
        strict: true,
        schema: triageJsonSchema,
      },
    },
  });

  const raw = completion.choices[0]?.message?.content ?? "";
  if (!raw) throw new Error("Empty response from model.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Model returned non JSON content despite structured output request.");
  }

  return { raw, parsed };
}

function buildUserMessage(msg: InboundMessage): string {
  // Compact labeled representation. The model does better with named fields
  // than with a re-serialized JSON blob, which invites it to guess structure.
  const from = [msg.from_name || "(no name)", msg.from_org || "(no org)"]
    .filter(Boolean)
    .join(" | ");
  return [
    `Channel: ${msg.channel || "(unspecified)"}`,
    `Received: ${msg.received_at || "(unspecified)"}`,
    `From: ${from}`,
    `Subject: ${msg.subject?.trim() ? msg.subject : "(no subject)"}`,
    "",
    "Body:",
    (msg.body ?? "").trim() || "(empty)",
  ].join("\n");
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n)}…`;
}
