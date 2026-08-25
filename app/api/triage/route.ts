import { NextResponse } from "next/server";
import { readInbound } from "@/lib/store";
import { triage } from "@/lib/triage";

// Thin HTTP surface so an n8n / Zapier / Airtable automation can call this
// without going through the React UI. See README for a concrete workflow.
export async function POST(req: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const id = extractId(body);
  if (!id) {
    return NextResponse.json(
      { error: "Provide an `id` matching an entry in data/inbound.json." },
      { status: 400 }
    );
  }

  const inbound = await readInbound();
  const msg = inbound.find((m) => m.id === id);
  if (!msg) {
    return NextResponse.json({ error: `No inbound message with id ${id}.` }, { status: 404 });
  }

  const record = await triage(msg);
  return NextResponse.json(record);
}

function extractId(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const id = (body as { id?: unknown }).id;
  return typeof id === "string" && id.length > 0 ? id : null;
}
