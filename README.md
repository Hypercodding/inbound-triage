# Inbound Triage Assistant

Small full stack tool that triages a shared advisory firm inbox with an LLM. Built for the Arootah AI Product Engineer take home.

![Inbound Triage Assistant, showing the queue with priority side bars, filter tabs, and LLM triage results](docs/screenshot.png)

The design decisions and their tradeoffs are documented in [`RATIONALE.md`](RATIONALE.md).

## Quick start

Requires Node 20 or newer and pnpm.

```bash
pnpm install
cp .env.example .env.local     # then paste your OpenAI key
pnpm dev
```

Open <http://localhost:3000>. All 13 rows are pre-populated from the committed `data/results.json` (11 LLM triages against `gpt-4o`, plus `inb-010` and `inb-011` rejected by the preflight heuristic without an LLM call). To see the tool run live against your own key, click **Reset triage** to wipe the seeded state, then **Triage untriaged** to re-run.

Model defaults to `gpt-4o-mini`. The committed `data/results.json` was generated against `gpt-4o` for slightly better handling of the ambiguous cases (notably inb-009). Override with `OPENAI_MODEL=...` in `.env.local` to try either. Any OpenAI chat model that supports `response_format=json_schema` will work.

The key is only ever read on the server, in [`lib/openai.ts`](lib/openai.ts). It never touches the browser.

## Deploying to Vercel

The repo deploys to Vercel with zero config. Set `OPENAI_API_KEY` (and optionally `OPENAI_MODEL`) in the project's environment variables, import from Git, and it builds as a standard Next.js app.

One production caveat worth flagging: Vercel's app bundle is read only, so [`lib/store.ts`](lib/store.ts) skips disk writes when it detects `VERCEL=1` and the client mirrors triage results in `localStorage` instead. That means new triages persist across page reloads for the current browser session, but do not sync back to the committed `data/results.json` in the repo. Anyone with a fresh browser sees the seeded run that was committed with the repo. For a real deployment I would swap the JSON store for Vercel Blob or a Marketplace Postgres, which is a one file change against the `readResults` / `saveResult` / `clearResults` interface.

## What is in here

```
app/
  page.tsx            server: reads inbound and persisted results, renders the list
  inbox-list.tsx      client: filters, per item triage, retry, error states
  actions.ts          server actions used by the client
  api/triage/route.ts thin HTTP wrapper for external automations (n8n, Zapier)
  globals.css         hand written CSS, no framework
lib/
  triage.ts           orchestrator: preflight, LLM, Zod, retry, fallback
  openai.ts           OpenAI client (server only)
  schema.ts           Zod and JSON schema, single source of truth
  preflight.ts        cheap deterministic gate for garbage input
  store.ts            data/results.json read and write with a serialized write chain
  types.ts            CATEGORIES, PRIORITIES, and shared types
prompts/
  triage.md           the system prompt
  README.md           notes on prompt design and parameters
data/
  inbound.json        the 13 sample messages (verbatim from the brief)
  results.json        persisted triage records (grows as you triage)
```

## Design choices, briefly

- **Local JSON store, not Airtable or SQLite.** 13 messages, single user tool, no infrastructure. The store sits behind a 20 line interface ([`lib/store.ts`](lib/store.ts)) so swapping to Airtable or Postgres is a one file change.
- **Server actions plus a thin API route.** Server actions carry the UI mutations because they are the idiomatic Next.js pattern and they avoid inventing a public HTTP shape prematurely. The `/api/triage` route exists so an n8n or Zapier workflow can call the same orchestrator without going through React. Same code path either way.
- **Preflight heuristic before the LLM.** Skipping obviously garbage input before spending tokens is (a) cheaper, (b) deterministic, (c) unit testable, (d) more honest. The resulting record says *why* it was skipped rather than laundering the reason through a paraphrase.
- **Structured outputs plus Zod, not prompt and hope.** Strict `response_format=json_schema` at the API layer, Zod validation on top for defense in depth. One corrective retry on validation failure, then a deterministic fallback record. Full details in [`RATIONALE.md`](RATIONALE.md) §b.
- **Card based list, priority as a colored side bar.** The row's left edge is a 3px band colored by priority so the queue is scannable in one glance. Filters at the top let you drop straight into High, Medium, Low, or Needs review.

## If we moved this to Airtable

Two tables:

- **Inbound** with fields `id` (primary), `received_at`, `channel`, `from_name`, `from_org`, `subject`, `body`.
- **Triage** with fields `category`, `subcategory`, `priority`, `summary`, `next_action`, `confidence`, `source`, `model`, `triaged_at`, `error`, plus a linked field `inbound` pointing back to `Inbound.id` (one to one).

`lib/store.ts` becomes `airtableStore.ts` implementing the same three functions (`readInbound`, `readResults`, `saveResult`). Nothing in the UI or the triage orchestrator changes.

## One n8n automation I would add

- **Trigger:** new row in Airtable `Inbound`, or in production a Gmail label or IMAP watcher.
- **Action 1:** HTTP POST to `/api/triage` with `{ id }`. The response is the same `TriageRecord` the UI shows.
- **Action 2:** write the result fields back to the linked `Triage` row in Airtable.
- **Action 3 (conditional):** if `priority === "high" && category === "existing_client"`, post a Slack DM to the on duty advisor with the summary and the next action. Anything under `confidence < 0.5` goes to a `#triage-review` channel instead of firing an escalation.

Same orchestrator, same schema. The UI and the automation are two clients of the same core.

## How I used AI

I used Claude Code to scaffold the initial file tree faster than I would have typed it, and to catch a subtle typing issue where OpenAI's strict schema `null` value for optional fields did not line up with a plain Zod `.optional()`. I fixed that by moving `subcategory` to a `union([string, null])` with a transform that normalizes to `undefined` downstream. See [`lib/schema.ts`](lib/schema.ts).

One place I explicitly overrode default model behavior: the prompt's uncertainty rule. Without an explicit "when in doubt, use `unusable` with `next_action: manual review`" instruction, the model tends to force-fit ambiguous messages into a plausible category with medium confidence, which is worse than admitting uncertainty because it hides the ambiguity from the human downstream. With the rule in place, inb-009 ("Hi, just following up on our conversation") comes back as `unusable / low` with confidence 0.40, and the UI surfaces it as a review flag via the `confidence < 0.5` gate in [`app/inbox-list.tsx`](app/inbox-list.tsx). That is a real, observed result in the committed `data/results.json`, not a design intent. The prompt line is in [`prompts/triage.md`](prompts/triage.md) under Priority rubric and Output rules.

## Reproducing from scratch

```bash
git clone <this repo>
cd inbound-triage
pnpm install
cp .env.example .env.local  # add OPENAI_API_KEY
pnpm dev
```

That is it. No database to seed, no auth to configure. `data/results.json` ships with a full triage run so the first-open experience shows real output on every row. Click **Reset triage** to wipe it and re-run against your own key.
