import type { InboundMessage } from "./types";

export type PreflightVerdict =
  | { usable: true }
  | { usable: false; reason: string };

// Runs before we spend LLM tokens. Cheap deterministic checks for the obvious
// junk: empty bodies, mostly non printable payloads, subject only reply chains.
// Anything ambiguous passes through to the LLM.
export function preflight(msg: InboundMessage): PreflightVerdict {
  const body = (msg.body ?? "").trim();

  if (body.length < 5) {
    return { usable: false, reason: "empty or near empty body" };
  }

  // A real inbound message should never contain a null byte. If one is here,
  // the payload was corrupted upstream and any downstream classification is
  // going to be lipstick on a garbled string.
  if (body.includes("\u0000")) {
    return { usable: false, reason: "null bytes in body, corrupt payload" };
  }

  const nonPrintable = countNonPrintable(body);
  if (nonPrintable / body.length > 0.15) {
    return { usable: false, reason: "high ratio of non printable characters" };
  }

  // A sender field that starts with `=?` is a truncated RFC 2047 encoded
  // header. The mailer failed to decode it. Combined with a reply or forward
  // chain subject, this is machine noise, not a person writing to us.
  const fromName = (msg.from_name ?? "").trim();
  const subject = (msg.subject ?? "").trim();
  if (fromName.startsWith("=?") && isOnlyReplyChain(subject)) {
    return { usable: false, reason: "undecodable sender header on a reply chain" };
  }

  if (isOnlyReplyChain(subject) && body.length < 40) {
    return { usable: false, reason: "reply or forward chain with no substantive body" };
  }

  return { usable: true };
}

function countNonPrintable(s: string): number {
  let n = 0;
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    // Control chars (except tab, newline, carriage return), plus the Unicode
    // replacement char that shows up when bytes fail UTF-8 decoding.
    if (code === 0xfffd) n++;
    else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) n++;
    else if (code === 0x7f) n++;
  }
  return n;
}

function isOnlyReplyChain(subject: string): boolean {
  if (!subject) return false;
  const stripped = subject.replace(/\b(re|fwd?)\s*:\s*/gi, "").trim();
  return stripped.length === 0;
}
