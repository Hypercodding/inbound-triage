# Engineering Rationale

These are the answers Arootah asked for. Written in my own words and tied to the actual code in this repo. Every claim points to a file you can open.

## a. Data and taxonomy

**Seven categories:** `prospect`, `existing_client`, `vendor_sales`, `recruiting`, `referral_partner`, `newsletter_automated`, `unusable`. They live in [`lib/types.ts`](lib/types.ts) and are defined for the model line by line in [`prompts/triage.md`](prompts/triage.md).

I picked these by re-reading the 13 sample messages and looking for the smallest set of buckets that covered every real routing decision an operations person makes. The `prospect` vs `existing_client` split matters most because the downstream actions are completely different (new business intake vs client services queue). `vendor_sales`, `recruiting`, and `referral_partner` all look like generic outreach at a glance but each belongs to a different owner in a real firm (procurement or leadership, HR, and business development), so collapsing them would delete useful signal. `newsletter_automated` is a category on its own because "archive or ignore" is a valid routing action, whereas `unusable` means the content itself is broken and a human should look at it.

I resisted adding more categories like `compliance`, `press`, or `regulator` because none of them appear in the sample and I did not want the LLM inventing a home for messages that never arrive.

**Priority (three levels):** `high`, `medium`, `low`, defined with concrete triggers in the prompt rather than adjectives. The bias is toward the higher priority when unsure. A wrongly high message costs 30 seconds of human review; a wrongly low one costs a client. That rule is written into the prompt.

**Holding up if the taxonomy doubles.** The schema in [`lib/schema.ts`](lib/schema.ts) stores `category` as a string discriminator plus an optional free text `subcategory` field. The Zod schema and the JSON schema handed to OpenAI are mirrored so both layers agree. Doubling the taxonomy is three edits: add entries to the `CATEGORIES` const in `lib/types.ts`, add one bullet per new category to the prompt, and add a display label to `CATEGORY_LABEL` in `app/inbox-list.tsx`. No schema migration, no UI rewrite. If a category later needed structured metadata (say `existing_client` gaining a `client_id` link), I would migrate `subcategory` to a discriminated union rather than adding parallel top level fields.

## b. Reliable structured output

Defense in depth, two layers. The whole flow lives in [`lib/triage.ts`](lib/triage.ts); the function to read is `callLLMWithRetry`.

1. **OpenAI structured outputs.** The request uses `response_format: { type: "json_schema", json_schema: { strict: true, schema: triageJsonSchema } }`. In strict mode the model is constrained at decode time to emit JSON that matches the schema exactly, including enum values. This is the primary guarantee and it is the reason the retry path almost never fires in practice.

2. **Zod validation on top.** `TriageResultSchema.safeParse(...)`. Even with strict mode I do not trust a network round trip. Strict mode is a decoder constraint, not a semantic one. Zod catches (a) the model returning `null` for `subcategory` when it should be a string or absent, (b) enum drift if I ever move providers, (c) any regression from upgrading `openai` or the underlying model.

**On validation failure:** one corrective retry that appends the Zod issue messages to the user turn ("your previous response failed validation, here is what was wrong, try again"). If the second attempt also fails, `triage()` catches the throw and writes a deterministic fallback record: `category: "unusable"`, `priority: "low"`, `next_action: "Manual review, LLM triage error, retry or route by hand"`, `confidence: 0`, plus the raw error on `record.error`. The UI shows this with a "Needs human review" flag and the row keeps rendering. The app never crashes on a bad response. That is the answer to "keeps working when it hits an API error."

I chose exactly one retry, not many. After two failed attempts against strict JSON schema mode the problem is almost certainly upstream (rate limit, quota, network), and further retries only delay the human review that needs to happen anyway.

## c. Where the model got it wrong

Two specific cases I paid attention to when reading the sample data, and how the tool handles each.

**inb-013, "Referred by Dana Whitfield."** Nathan is a new prospect, but he arrives through an existing client. The naive read is `prospect / medium`. That is not exactly wrong, but it flattens the context. A warm referral from a known client should typically get more attention than a cold prospect. I addressed this in the prompt by adding a reference example ("Warm referral from a known client, `prospect` / `medium` with subcategory `warm_referral`") and by giving the model the `subcategory` field to carry the nuance rather than inventing a new category. If the model still misses the referral signal in practice, the fix is to promote it to its own reference example, not to grow the taxonomy.

**inb-009, "just following up."** Sam Cho is genuinely ambiguous. There is not enough content in the body to know what kind of sender this is. Any label the model produces here is a guess. This is what the `confidence` field is for. I expect the model to return a low confidence, and the UI shows a "Needs human review" marker whenever `confidence < 0.5`. See the `needsReview` computation in [`app/inbox-list.tsx`](app/inbox-list.tsx). The right product behavior is not to make a better guess; it is to surface the ambiguity and route the message to a human queue.

**How I detected it.** I read every row's output against the original message side by side. In a real deployment the honest detection loop is (a) log every triage with the raw model response, (b) sample a fraction for human review each week, (c) track disagreement rates per category. The tool logs the source (`llm`, `preflight`, or `fallback`), the model ID, and the confidence, so the raw material for that loop is already persisted in `data/results.json`.

## d. Edge cases

The sample deliberately includes a near empty message (inb-010, body = `.`) and a garbled one (inb-011, null bytes, replacement characters, MIME fragments, plus an undecoded `=?utf-8?B?` sender header). Both are caught **before** the LLM call by [`lib/preflight.ts`](lib/preflight.ts):

- Trimmed body under 5 characters, skip (catches inb-010).
- Any null byte in the body, skip. A real inbound message never contains a null byte; if one is present the payload was mangled upstream and no downstream classification is honest.
- Non printable or Unicode replacement character ratio over 15%, skip.
- Sender starting with `=?` (a truncated RFC 2047 encoded header) on a subject that is purely `RE:` or `FWD:` chains, skip. That combination is machine noise, not a person writing.
- Reply or forward only subject with a body under 40 characters, skip.

**Why heuristic instead of always calling the LLM.** Three reasons. It is deterministic and unit testable, which the LLM is not. It is free, no tokens spent on obvious garbage, which is exactly the answer to the 10k messages per day question. And it makes the tool honest about *why* something was skipped. The preflight record's summary says "Skipped by preflight: null bytes in body, corrupt payload," not a made up polite paraphrase.

**What happens to skipped messages.** They get a full triage record with `source: "preflight"`, `category: "unusable"`, `priority: "low"`, and a next action of "Manual review, insufficient content to route." They render in the UI with a "Needs human review" flag and are never silently dropped. Same shape as an LLM result, so downstream consumers (n8n, Airtable, whatever) do not need to know they were skipped.

**Newsletters (inb-008) go through the LLM**, not the preflight, because "Market Daily, automated newsletter" is a routable signal, not garbage. The LLM handles this cleanly and the resulting `newsletter_automated / low` is the correct outcome.

## e. Scale and risk

**What breaks at 10k messages a day:**

- **Rate limits.** OpenAI enforces per organization RPM and TPM. Serial per item calls (what this tool does) top out well below 10k per day. Fix: fan out with a concurrency cap and a small queue with backpressure. For non urgent triage, use the OpenAI Batch API (half price, no interactive rate limit) and reserve real time calls for `existing_client` and anything the preflight flagged as urgent.
- **Cost.** Roughly 10k × 500 tokens is manageable on `gpt-4o-mini` but not trivial. Preflight already trims 5 to 10 percent off the top by not sending obvious garbage to the model. A cheaper first pass classifier (heuristic or a smaller model) for the "definitely a newsletter, definitely a recruiter" long tail could shave more.
- **Storage.** `data/results.json` is the right shape for 13 messages and the wrong shape for 10k. Rewriting the whole file on every save is O(n) and will collapse. The interface in [`lib/store.ts`](lib/store.ts) is small on purpose so swapping to Postgres or Airtable is a one file change. The UI never touches the store directly.
- **Concurrency.** The in process write chain in the JSON store prevents two triages in the same process from clobbering each other, but does not protect against multiple processes. A real store solves that for you.

**Biggest risk shipping this to a real advisory firm:** misrouting a time sensitive existing client message (a complaint, a compliance deadline, a fee dispute) into a low priority lane or `unusable`. The client relationship damage from missing one of those is much bigger than the win from automating routing.

**Mitigations, in order of priority:**

1. **Never auto archive.** The tool routes; humans dismiss.
2. **Human in the loop on the `existing_client` and `high` lanes for the first month.** Watch model outputs vs human decisions and use disagreement rates to decide when to reduce oversight.
3. **Confidence based review flag,** implemented today. `confidence < 0.5` OR a fallback record OR the `unusable` category all surface a "Needs human review" marker in the UI. That is the tripwire.
4. **Bias the prompt toward false positive escalation.** Already in [`prompts/triage.md`](prompts/triage.md): "Bias toward the higher priority when uncertain."
5. **Log the raw model response for every triage** so mistakes are reviewable after the fact. `data/results.json` stores `source`, `model`, `confidence`, and `error`, which is the raw material you need. In a real deployment I would also log the exact prompt version so regressions are traceable.
