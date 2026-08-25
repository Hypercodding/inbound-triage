# Prompts

**Single system prompt** in [`triage.md`](triage.md), loaded once by [`lib/triage.ts`](../lib/triage.ts) and cached in memory. No chain of thought, no multi turn, no examples embedded in the user message. The model gets the taxonomy, the priority rubric, the output rules, and eight compact reference examples drawn from the sample data.

**Structure.** Role framing, then categories, then priority rubric, then output rules, then reference examples. The taxonomy and priority definitions are prose (they need to be understood), but the output shape is enforced by the JSON schema handed to OpenAI, not by prose in the prompt. I do not repeat the field list because the API is a stronger guarantee than "please".

**Parameters.** `model = gpt-4o-mini` (overridable via `OPENAI_MODEL`), `temperature = 0.2` (some flexibility on the summary and next_action wording, near deterministic on category and priority), `max_tokens = 400`, `response_format = { type: "json_schema", strict: true, schema: triageJsonSchema }`.

**Validation.** The API guarantees the JSON structure; Zod re-validates the parsed payload as defense in depth ([`lib/schema.ts`](../lib/schema.ts)). One corrective retry on Zod failure, then a deterministic fallback record. Full flow in [`lib/triage.ts`](../lib/triage.ts) (`callLLMWithRetry`).
