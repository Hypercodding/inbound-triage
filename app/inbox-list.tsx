"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { resetResults, triageOne } from "./actions";
import type { InboundMessage, Priority, TriageRecord } from "@/lib/types";

// Client cache key. On Vercel the server is read only, so this is where fresh
// triage results actually live between page reloads during a demo. Locally,
// the server-side data/results.json is the source of truth and this cache
// just mirrors it.
const CLIENT_CACHE_KEY = "northwind:triage-results-v2";

function readCache(): Record<string, TriageRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CLIENT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, TriageRecord>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeCache(next: Record<string, TriageRecord>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CLIENT_CACHE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

function clearCache(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CLIENT_CACHE_KEY);
  } catch {
    // ignore
  }
}

type Props = {
  inbound: InboundMessage[];
  initialResults: Record<string, TriageRecord>;
};

type RowState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string };

type FilterKey = "all" | "high" | "medium" | "low" | "review" | "untriaged";

const PRIORITY_LABEL: Record<Priority, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

const CATEGORY_LABEL: Record<string, string> = {
  prospect: "Prospect",
  existing_client: "Existing client",
  vendor_sales: "Vendor / sales",
  recruiting: "Recruiting",
  referral_partner: "Referral partner",
  newsletter_automated: "Newsletter",
  unusable: "Unusable",
};

export function InboxList({ inbound, initialResults }: Props) {
  const [results, setResults] = useState(initialResults);
  const [rowState, setRowState] = useState<Record<string, RowState>>({});
  const [filter, setFilter] = useState<FilterKey>("all");
  const [bulkPending, startBulk] = useTransition();
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetPending, startReset] = useTransition();
  const [resetError, setResetError] = useState<string | null>(null);

  // Hydrate from localStorage on mount. Client-cached records take precedence
  // over the server-sent snapshot, because in production (Vercel) they are the
  // only place fresh triages actually persist.
  useEffect(() => {
    const cached = readCache();
    if (Object.keys(cached).length === 0) return;
    setResults((prev) => ({ ...prev, ...cached }));
  }, []);

  // Explicit setter that keeps localStorage in lock step with state. Using a
  // single write point avoids the race where a "results changed" effect fires
  // on the initial render and overwrites the cache with server-seeded data
  // before we have had a chance to merge the client cache in.
  const applyRecord = (id: string, record: TriageRecord) => {
    setResults((r) => {
      const next = { ...r, [id]: record };
      writeCache(next);
      return next;
    });
  };

  const runTriage = async (id: string) => {
    setRowState((s) => ({ ...s, [id]: { kind: "loading" } }));
    const out = await triageOne(id);
    if (out.status === "ok") {
      applyRecord(id, out.record);
      setRowState((s) => ({ ...s, [id]: { kind: "idle" } }));
    } else {
      setRowState((s) => ({ ...s, [id]: { kind: "error", message: out.error } }));
    }
  };

  const onTriageAll = () => {
    startBulk(async () => {
      const missing = inbound.filter((m) => !results[m.id]);
      for (const msg of missing) {
        setRowState((s) => ({ ...s, [msg.id]: { kind: "loading" } }));
        const out = await triageOne(msg.id);
        if (out.status === "ok") {
          applyRecord(msg.id, out.record);
          setRowState((s) => ({ ...s, [msg.id]: { kind: "idle" } }));
        } else {
          setRowState((s) => ({ ...s, [msg.id]: { kind: "error", message: out.error } }));
        }
      }
    });
  };

  const onConfirmReset = () => {
    startReset(async () => {
      setResetError(null);
      const out = await resetResults();
      if (out.ok) {
        clearCache();
        setResults({});
        setRowState({});
        setConfirmReset(false);
      } else {
        setResetError(out.error);
      }
    });
  };

  const counts = useMemo(() => {
    const c = { all: inbound.length, high: 0, medium: 0, low: 0, review: 0, untriaged: 0 };
    for (const m of inbound) {
      const r = results[m.id];
      if (!r) {
        c.untriaged++;
        continue;
      }
      c[r.result.priority]++;
      if (needsReview(r)) c.review++;
    }
    return c;
  }, [inbound, results]);

  const visible = useMemo(() => {
    if (filter === "all") return inbound;
    if (filter === "untriaged") return inbound.filter((m) => !results[m.id]);
    if (filter === "review") return inbound.filter((m) => results[m.id] && needsReview(results[m.id]!));
    return inbound.filter((m) => results[m.id]?.result.priority === filter);
  }, [filter, inbound, results]);

  return (
    <>
      <div className="stats" style={{ justifyContent: "flex-end" }}>
        <div className="stat"><b>{counts.high}</b>High priority</div>
        <div className="stat"><b>{counts.medium}</b>Medium</div>
        <div className="stat"><b>{counts.low}</b>Low</div>
        <div className="stat"><b>{counts.review}</b>Needs review</div>
      </div>

      <div className="toolbar">
        <div className="filters" role="tablist" aria-label="Filter by priority">
          <FilterTab active={filter === "all"} onClick={() => setFilter("all")} label="All" count={counts.all} />
          <FilterTab active={filter === "high"} onClick={() => setFilter("high")} label="High" count={counts.high} />
          <FilterTab active={filter === "medium"} onClick={() => setFilter("medium")} label="Medium" count={counts.medium} />
          <FilterTab active={filter === "low"} onClick={() => setFilter("low")} label="Low" count={counts.low} />
          <FilterTab active={filter === "review"} onClick={() => setFilter("review")} label="Needs review" count={counts.review} />
          <FilterTab active={filter === "untriaged"} onClick={() => setFilter("untriaged")} label="Untriaged" count={counts.untriaged} />
        </div>

        <div className="toolbar-right">
          <button
            className="link-btn subtle danger"
            onClick={() => { setResetError(null); setConfirmReset(true); }}
            disabled={counts.all - counts.untriaged === 0 || bulkPending || resetPending}
            title="Clear all saved triage decisions"
          >
            Reset triage
          </button>
          <button
            className="primary-btn"
            onClick={onTriageAll}
            disabled={bulkPending || resetPending || counts.untriaged === 0}
          >
            {bulkPending ? "Triaging queue" : counts.untriaged === 0 ? "All caught up" : `Triage ${counts.untriaged} untriaged`}
          </button>
        </div>
      </div>

      {confirmReset ? (
        <ResetBanner
          triagedCount={counts.all - counts.untriaged}
          pending={resetPending}
          error={resetError}
          onCancel={() => { setConfirmReset(false); setResetError(null); }}
          onConfirm={onConfirmReset}
        />
      ) : null}

      {visible.length === 0 ? (
        <div className="empty-state">No messages match this filter.</div>
      ) : (
        <div className="list">
          {visible.map((msg) => (
            <Card
              key={msg.id}
              msg={msg}
              record={results[msg.id]}
              state={rowState[msg.id] ?? { kind: "idle" }}
              onTriage={() => runTriage(msg.id)}
            />
          ))}
        </div>
      )}
    </>
  );
}

function ResetBanner({
  triagedCount,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  triagedCount: number;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="reset-banner" role="alertdialog" aria-labelledby="reset-title">
      <div className="reset-icon" aria-hidden>!</div>
      <div className="reset-body">
        <div id="reset-title" className="reset-title">Reset all triage results?</div>
        <div className="reset-message">
          This clears {triagedCount} saved {triagedCount === 1 ? "decision" : "decisions"} from{" "}
          <code>data/results.json</code> and returns every message to untriaged. This cannot be undone.
        </div>
        {error ? <div className="reset-error">Reset failed: {error}</div> : null}
      </div>
      <div className="reset-actions">
        <button className="link-btn subtle" onClick={onCancel} disabled={pending}>
          Cancel
        </button>
        <button className="primary-btn danger" onClick={onConfirm} disabled={pending}>
          {pending ? "Resetting" : "Yes, reset"}
        </button>
      </div>
    </div>
  );
}

function FilterTab({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button className={active ? "active" : ""} onClick={onClick} role="tab" aria-selected={active}>
      {label}
      <span className="count">{count}</span>
    </button>
  );
}

function Card({
  msg,
  record,
  state,
  onTriage,
}: {
  msg: InboundMessage;
  record: TriageRecord | undefined;
  state: RowState;
  onTriage: () => void;
}) {
  const priorityClass = record ? `priority-${record.result.priority}` : "";
  return (
    <div className={`card ${priorityClass}`}>
      <div className="col-msg">
        <div className="msg-head">
          <span className="id">{msg.id.toUpperCase()}</span>
          <span className="dot">•</span>
          <span className="channel">{msg.channel.replace(/-/g, " ")}</span>
          <span className="time">{formatDate(msg.received_at)}</span>
        </div>
        <div className="msg-from">
          <span className="name">{msg.from_name || "(no sender name)"}</span>
          {!isSentinel(msg.from_org) ? <span className="org">{msg.from_org}</span> : null}
        </div>
        <div className={`msg-subject${msg.subject?.trim() ? "" : " empty"}`}>
          {msg.subject?.trim() || "(no subject)"}
        </div>
        <div className="msg-body">{previewBody(msg.body)}</div>
      </div>

      <ResultCell record={record} state={state} onTriage={onTriage} />
    </div>
  );
}

function ResultCell({
  record,
  state,
  onTriage,
}: {
  record: TriageRecord | undefined;
  state: RowState;
  onTriage: () => void;
}) {
  if (state.kind === "loading") {
    return (
      <div className="col-result">
        <div className="placeholder">
          <span className="spinner" aria-hidden />
          Analyzing message
        </div>
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className="col-result">
        <div className="error-box">
          <div>Triage failed.</div>
          <div className="detail">{state.message}</div>
        </div>
        <div className="actions-inline">
          <button className="link-btn" onClick={onTriage}>Retry</button>
        </div>
      </div>
    );
  }

  if (!record) {
    return (
      <div className="col-result">
        <div className="placeholder">Not yet triaged.</div>
        <div className="actions-inline">
          <button className="link-btn" onClick={onTriage}>Run triage</button>
        </div>
      </div>
    );
  }

  const { result } = record;
  const flagReview = needsReview(record);

  return (
    <div className="col-result">
      <div className="result-head">
        <span className={`pill priority-${result.priority}`}>
          <span className="dot" aria-hidden />
          {PRIORITY_LABEL[result.priority]}
        </span>
        <span className="chip">{CATEGORY_LABEL[result.category] ?? result.category}</span>
        {result.subcategory ? <span className="chip muted">{result.subcategory}</span> : null}
      </div>

      <div className="summary">{result.summary}</div>

      <div className="action">
        <span className="arrow" aria-hidden>{"→"}</span>
        <span>{result.next_action}</span>
      </div>

      <div className="meta-row">
        <span className="source">{record.source}</span>
        {record.source === "llm" && record.model ? <span>{record.model}</span> : null}
        <span>conf {result.confidence.toFixed(2)}</span>
      </div>

      {record.source === "fallback" && record.error ? (
        <details className="fallback-detail">
          <summary>Error detail</summary>
          <code>{record.error}</code>
        </details>
      ) : null}

      {flagReview ? (
        <div className="review-flag">
          <span className="dot" aria-hidden />
          Needs human review
        </div>
      ) : null}

      <div className="actions-inline">
        <button className="link-btn subtle" onClick={onTriage}>Re-run triage</button>
      </div>
    </div>
  );
}

function needsReview(record: TriageRecord): boolean {
  return (
    record.result.confidence < 0.5 ||
    record.source === "fallback" ||
    record.result.category === "unusable"
  );
}

function previewBody(body: string): string {
  const cleaned = (body ?? "").replace(/\s+/g, " ").trim();
  if (cleaned.length <= 220) return cleaned || "(empty)";
  return `${cleaned.slice(0, 220)}${"…"}`;
}

// Deterministic formatter. Uses an explicit locale and timezone so the
// server render and the client hydration produce identical strings. The
// sample data is timestamped in ET, so we display in ET as well.
const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

function formatDate(iso: string): string {
  try {
    return dateFormatter.format(new Date(iso));
  } catch {
    return iso;
  }
}

function isSentinel(org: string): boolean {
  const s = (org ?? "").trim().toLowerCase();
  return s === "" || s === "(individual)" || s === "(unknown)";
}
