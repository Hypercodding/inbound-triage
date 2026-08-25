import { z } from "zod";
import { CATEGORIES, PRIORITIES } from "./types";

export const TriageResultSchema = z.object({
  category: z.enum(CATEGORIES),
  subcategory: z
    .union([z.string().max(60), z.null()])
    .optional()
    .transform((v) => (v == null ? undefined : v)),
  priority: z.enum(PRIORITIES),
  summary: z.string().min(1).max(240),
  next_action: z.string().min(1).max(200),
  confidence: z.number().min(0).max(1),
});

// The JSON schema handed to OpenAI's response_format=json_schema (strict mode).
// Strict mode requires: all properties in `required`, additionalProperties=false,
// and no format keywords. We mirror the Zod schema exactly so both layers agree.
export const triageJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["category", "subcategory", "priority", "summary", "next_action", "confidence"],
  properties: {
    category: {
      type: "string",
      enum: [...CATEGORIES],
      description: "Best-fit routing category for this message.",
    },
    subcategory: {
      type: ["string", "null"],
      description:
        "Optional short tag inside the category (e.g., 'complaint', 'scheduling'). Null if none applies.",
    },
    priority: {
      type: "string",
      enum: [...PRIORITIES],
      description: "How urgently this needs human attention.",
    },
    summary: {
      type: "string",
      description: "One sentence, plain English, max ~30 words. Do not repeat the sender's name.",
    },
    next_action: {
      type: "string",
      description:
        "Concrete next step for a human, imperative voice (e.g., 'Route to client services; send updated statement by Friday').",
    },
    confidence: {
      type: "number",
      description:
        "Self assessed confidence in the category and priority call, from 0 to 1. A value below 0.5 signals the message should be reviewed by a human.",
    },
  },
} as const;
