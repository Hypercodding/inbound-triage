import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { InboundMessage, TriageRecord } from "./types";

const DATA_DIR = path.join(process.cwd(), "data");
const INBOUND_PATH = path.join(DATA_DIR, "inbound.json");
const RESULTS_PATH = path.join(DATA_DIR, "results.json");

// Vercel exposes `VERCEL=1` in every serverless invocation. The app bundle is
// read only in that environment, so disk writes will EROFS. Skip them silently
// and let the client mirror results in localStorage for the duration of the
// session. Any self-hosted Node deployment keeps real persistence.
const SKIP_DISK_WRITES = process.env.VERCEL === "1";

export async function readInbound(): Promise<InboundMessage[]> {
  const raw = await fs.readFile(INBOUND_PATH, "utf-8");
  return JSON.parse(raw) as InboundMessage[];
}

export async function readResults(): Promise<Record<string, TriageRecord>> {
  try {
    const raw = await fs.readFile(RESULTS_PATH, "utf-8");
    return JSON.parse(raw) as Record<string, TriageRecord>;
  } catch (err: unknown) {
    if (isMissing(err)) return {};
    throw err;
  }
}

// Serialize writes so two concurrent triages can't clobber each other.
// A file lock would be more robust; an in-process chain is enough for a
// single-user local tool and keeps the surface area small.
let writeChain: Promise<void> = Promise.resolve();

export function saveResult(record: TriageRecord): Promise<void> {
  if (SKIP_DISK_WRITES) return Promise.resolve();
  const next = writeChain.then(async () => {
    const current = await readResults();
    current[record.id] = record;
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(RESULTS_PATH, JSON.stringify(current, null, 2) + "\n", "utf-8");
  });
  // Swallow failures on the chain so one bad write doesn't poison the next.
  writeChain = next.catch(() => undefined);
  return next;
}

export function clearResults(): Promise<void> {
  if (SKIP_DISK_WRITES) return Promise.resolve();
  const next = writeChain.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(RESULTS_PATH, "{}\n", "utf-8");
  });
  writeChain = next.catch(() => undefined);
  return next;
}

function isMissing(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "ENOENT";
}
