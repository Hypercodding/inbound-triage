export type InboundMessage = {
  id: string;
  received_at: string;
  channel: string;
  from_name: string;
  from_org: string;
  subject: string;
  body: string;
};

export const CATEGORIES = [
  "prospect",
  "existing_client",
  "vendor_sales",
  "recruiting",
  "referral_partner",
  "newsletter_automated",
  "unusable",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type TriageResult = {
  category: Category;
  subcategory?: string;
  priority: Priority;
  summary: string;
  next_action: string;
  confidence: number;
};

export type TriageRecord = {
  id: string;
  result: TriageResult;
  source: "llm" | "preflight" | "fallback";
  model: string | null;
  triaged_at: string;
  error?: string;
};

export type TriageState =
  | { status: "ok"; record: TriageRecord }
  | { status: "error"; id: string; error: string };
