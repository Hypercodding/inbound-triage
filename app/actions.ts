"use server";

import { revalidatePath } from "next/cache";
import { clearResults, readInbound } from "@/lib/store";
import { triage } from "@/lib/triage";
import type { TriageState } from "@/lib/types";

export async function triageOne(id: string): Promise<TriageState> {
  const inbound = await readInbound();
  const msg = inbound.find((m) => m.id === id);
  if (!msg) {
    return { status: "error", id, error: `No inbound message with id ${id}.` };
  }
  try {
    const record = await triage(msg);
    revalidatePath("/");
    return { status: "ok", record };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { status: "error", id, error: message };
  }
}

export async function triageAll(): Promise<TriageState[]> {
  const inbound = await readInbound();
  const out: TriageState[] = [];
  // Sequential on purpose: keeps the request rate polite for the local demo
  // and makes the UI show incremental progress after each revalidate.
  for (const msg of inbound) {
    try {
      const record = await triage(msg);
      out.push({ status: "ok", record });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      out.push({ status: "error", id: msg.id, error: message });
    }
  }
  revalidatePath("/");
  return out;
}

export async function resetResults(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await clearResults();
    revalidatePath("/");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
