// src/feedback.js, the draft queue behind twitter_feedback_send.
//
// The user is asked twice. The model offers to write a report and drafts it only
// after a yes, because a draft summarises what the user was doing. Nothing is
// submitted until the user has reviewed the queue and named the draft to send. The
// queue is on the user's machine for the npm package, on the host for a hosted server.
// Action "draft" appends to ~/.twitterapis/feedback-queue.json
// and sends nothing; "list" shows the drafts; "send" posts ONLY the ids the user
// named, and only drafts a list has shown in full, to POST /feedback (free, not metered);
// "discard" drops them.
//
// The SERVER INSTRUCTIONS (INSTRUCTIONS in src/server.js) name the trigger moments
// and the three-bullet format; the tool description states only what the tool does,
// because a directory-listed description may not instruct the model. This file enforces the same
// rules mechanically so a draft that reaches the server is well-formed, and it
// auto-attaches the evidence the server already holds (the last failing call,
// the client name from the MCP handshake, this package's version), so the model
// never has to type identifiers it might get wrong. A hosted server that builds one
// server per request holds only the version: it saw neither the call nor the handshake.
//
// STATE ON DISK, ON PURPOSE. The queue outlives the session: a user can review
// tomorrow what an agent drafted today. Writes are atomic (temp file + rename)
// because two MCP clients can share one home directory.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { CHECK_VERSION, cleanDraft } from "./redact.js";

export const QUEUE_CAP = 10;
export const TYPES = ["bug", "idea", "missing_capability"];
export const ACTIONS = ["draft", "list", "send", "discard"];
const MAX = { title: 120, details: 8000, area: 80 };
const EVIDENCE_MAX_BYTES = 4096;
// The queue file is indented, so 4 kB of brackets inside brackets would be written as 1 MB.
const EVIDENCE_MAX_DEPTH = 20;
const deeperThan = (levels, v) => Boolean(v) && typeof v === "object" && (levels === 0 || Object.values(v).some((x) => deeperThan(levels - 1, x)));

/** Where drafts live. TWITTERAPIS_FEEDBACK_DIR overrides the default ~/.twitterapis. */
export function queuePath(env = process.env) {
  const dir = env.TWITTERAPIS_FEEDBACK_DIR || join(homedir(), ".twitterapis");
  return join(dir, "feedback-queue.json");
}

/** A draft this module can act on. Anything else in the file (a hand edit, an
 * older shape, a null) is skipped rather than allowed to throw on every call. */
function isDraft(d) {
  return d && typeof d === "object" && !Array.isArray(d)
    && typeof d.id === "string" && typeof d.type === "string"
    && typeof d.title === "string" && typeof d.details === "string";
}

// A draft is cleaned once, not on every later list and draft. The mark covers the text, so a
// draft that was edited by hand, or cleaned by an older check, is cleaned again.
const checkMark = (d) => createHash("sha256").update(JSON.stringify([CHECK_VERSION, d.title, d.details, d.area, d.evidence])).digest("hex").slice(0, 16);
function cleaned(draft) {
  let d = draft;
  if (d.checked !== checkMark(d)) {
    d = cleanDraft(d);
    d = { ...d, checked: checkMark(d) };
  }
  // The stored id is never trusted: a draft an older version stored, or one changed in the
  // file since the user saw it, gets the id of what it says now.
  const id = draftId(d);
  return d.id === id ? d : { ...d, id };
}

export function readQueue(path) {
  return loadQueue(path).drafts;
}

function loadQueue(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    const stored = Array.isArray(parsed?.drafts) ? parsed.drafts.filter(isDraft) : [];
    const drafts = stored.map(cleaned);
    return { drafts, changed: drafts.some((d, i) => d !== stored[i]) };
  } catch {
    return { drafts: [], changed: false };
  }
}

// A draft an older version stored can still hold a credential on disk, so a read that cleaned
// one saves the result. Only under the lock.
function readAndSave(path) {
  const { drafts, changed } = loadQueue(path);
  if (changed) try { writeQueue(path, drafts); } catch { /* a file that cannot be written is still listed */ }
  return drafts;
}

function writeQueue(path, drafts) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, drafts }, null, 2) + "\n");
  renameSync(tmp, path);
}

// Two MCP servers can share one home directory, and temp+rename only keeps the
// file well-formed: without a lock a read-modify-write from each loses one
// side's drafts (measured 2026-09-04: two writers, five of ten drafts gone).
// mkdir is atomic on every platform node runs on, so a lock DIRECTORY is the
// mutex; a holder that died leaves it behind, so one older than STALE_MS is
// reclaimed.
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 3_000;
// TWITTERAPIS_FEEDBACK_LOCK_WAIT_MS raises the wait for a loaded machine (the
// concurrent-writer test sets it: on a busy CI host two node processes can
// hold the lock in turn for longer than 3 s). Capped below LOCK_STALE_MS, so a
// long waiter never reaches the stale-lock reclaim and removes a live lock.
function lockWaitMs() {
  const raw = Number(process.env.TWITTERAPIS_FEEDBACK_LOCK_WAIT_MS);
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, LOCK_STALE_MS - 1_000) : LOCK_WAIT_MS;
}
async function withLock(path, fn) {
  mkdirSync(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  const deadline = Date.now() + lockWaitMs();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) { rmSync(lock, { recursive: true, force: true }); continue; }
      } catch { /* vanished between checks; retry */ }
      if (Date.now() > deadline) throw new Error(`feedback queue is locked by another process; retry in a moment`);
      await new Promise((r) => setTimeout(r, 25 + Math.floor(Math.random() * 50)));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

// The one place that builds what POST /feedback receives, so a list shows exactly what a
// send would post.
function reportBody(d) {
  const body = { type: d.type, title: d.title, details: d.details, evidence: d.evidence, client: d.client };
  if (d.area) body.area = d.area;
  return body;
}

/** The id the user approves is a hash of everything a send posts, so a draft that changed
 * after they saw it has another id and the one they named no longer sends anything. */
export function draftId(draft) {
  return createHash("sha256").update(JSON.stringify(reportBody(draft))).digest("hex").slice(0, 12);
}

// The same type and title is the same issue: drafting it again replaces the draft.
const sameIssue = (a, b) => a.type === b.type && a.title.trim().toLowerCase() === b.title.trim().toLowerCase();

// The id under which a list last showed this draft in full. A redraft or an edit changes the
// id, so the text has to be shown again before it can be sent.
const wasShown = (d) => d.shown === d.id;
function markShown(path, all, shownIds) {
  if (!all.some((d) => shownIds.includes(d.id) && !wasShown(d))) return;
  try {
    writeQueue(path, all.map((d) => (shownIds.includes(d.id) ? { ...d, shown: d.id } : d)));
  } catch { /* still listed; without the mark a send is refused */ }
}

const notShown = (ids) => text(`Nothing was sent: the full text of draft(s) ${ids.join(", ")} has not been shown yet. Run action "list" with these ids, show the user each draft as it would be sent, and send only the ids they name after that.`, true);

const unknownIds = (ids) => text(`Unknown draft id(s): ${ids.join(", ")}. An id stands for the exact text it was shown with, so a draft that was changed, sent or discarded since has no such id. Nothing was done. Run action "list", show the user the current drafts, and use only the ids they name.`, true);

// A file error names a path on the machine the server runs on, which can be a host's.
const reason = (err) => (err?.code ? `the feedback drafts could not be read or saved (${err.code})` : err?.message || String(err));

const CLIENT_MAX = 120; // billing rejects longer; the model never types this field
function clientString(clientInfo, version) {
  const name = clientInfo?.name ? `${clientInfo.name}${clientInfo.version ? `/${clientInfo.version}` : ""}` : "unknown-client";
  return `${name} via @twitterapis/mcp@${version}`.slice(0, CLIENT_MAX);
}

// The last failing call is worth attaching only while it is plausibly the call
// the draft is about: recent, and not the feedback endpoint's own failure.
const LAST_ERROR_TTL_MS = 10 * 60 * 1000;
function usableLastError(last) {
  if (!last || typeof last !== "object") return null;
  if (typeof last.ts === "number" && Date.now() - last.ts > LAST_ERROR_TTL_MS) return null;
  if (last.path === "/feedback" || (typeof last.path === "string" && last.path.startsWith("/feedback/"))) return null;
  return last;
}

const text = (t, isError = false) => ({ isError, content: [{ type: "text", text: t }] });

const removedNote = (n) => `${n} value(s) that look like credentials were removed from it. Check the draft before sending: this knows the common shapes of keys, tokens, cookies, passwords and proxy logins, not every one.`;

// Ten long drafts are more than a client shows at once, so past this size a list names the
// rest, and a list with their ids shows them. A draft is shown whole or not at all.
const LIST_MAX_CHARS = 40_000;
function showDrafts(drafts, lead) {
  const shown = [];
  const shownIds = [];
  const rest = [];
  let size = 0;
  for (const d of drafts) {
    const body = JSON.stringify(reportBody(d), null, 2);
    size += body.length;
    if (shown.length && size > LIST_MAX_CHARS) { rest.push(d.id); continue; }
    shownIds.push(d.id);
    shown.push(`Draft ${d.id}, drafted ${d.ts}${d.removed ? `, ${d.removed} value(s) that look like credentials removed` : ""}:\n${body}`);
  }
  const how = rest.length
    ? `${shown.length} of them are shown below in full, exactly as they would be sent. The other ${rest.length} did not fit: action "list" with ids shows them in full too (${rest.join(", ")}).`
    : "Each is shown below in full, exactly as it would be sent.";
  return { shownIds, answer: text(`${lead} ${how} Show them to the user and send only the ids they name.\n\n${shown.join("\n\n")}`) };
}

/**
 * @param {object} deps
 * @param {(path:string, args:object, method:string, jsonBody:boolean)=>Promise<object>} deps.callEndpoint
 * @param {string} deps.version            this package's version
 * @param {() => ({name?:string, version?:string}|undefined)} [deps.getClientInfo]
 * @param {() => (object|null)} [deps.getLastError]   the last failing tool call, if any
 * @param {object} [deps.env]
 */
export function createFeedbackHandler({ callEndpoint, version, getClientInfo, getLastError, env = process.env }) {
  return async function feedbackTool(args = {}) {
    const action = args.action || "draft";
    if (!ACTIONS.includes(action)) return text(`action must be one of ${ACTIONS.join(", ")}.`, true);
    const path = queuePath(env);
    try {
      if (action === "send") return await send(args, path);
      return await withLock(path, () => run(action, args, path));
    } catch (err) {
      return text(reason(err), true);
    }
  };

  // send: NEVER hold the lock across a network call. LOCK_STALE_MS is 10s and a
  // request may take up to the client timeout (30s), so a send that held the lock
  // let a concurrent draft reclaim it as stale and then overwrote that draft with
  // the sender's pre-send snapshot (measured 2026-09-04: A sends with an 11.5s
  // upstream, B drafts at t=8.5s, B's draft is gone). Now: pick the drafts under
  // the lock, release, post each without it, and after every success re-take the
  // lock, RE-READ the queue and remove exactly that id. A draft added meanwhile
  // survives; a crash mid-batch still never resends a report the server holds.
  async function send(args, path) {
    const ids = [...new Set((Array.isArray(args.ids) ? args.ids : []).map(String))];
    if (ids.length === 0) return text(`action "send" needs ids: the draft ids the user named (from action "list").`, true);
    const picked = await withLock(path, () => {
      const drafts = readAndSave(path);
      const unknown = ids.filter((id) => !drafts.some((d) => d.id === id));
      if (unknown.length) return { unknown };
      const named = ids.map((id) => drafts.find((x) => x.id === id));
      const unseen = named.filter((d) => !wasShown(d)).map((d) => d.id);
      return unseen.length ? { unseen } : { drafts: named };
    });
    if (picked.unknown) return unknownIds(picked.unknown);
    if (picked.unseen) return notShown(picked.unseen);

    const sent = [];
    const failed = [];
    const stuck = [];
    for (const d of picked.drafts) {
      const res = await callEndpoint("/feedback", reportBody(d), "POST", true);
      const out = res?.content?.[0]?.text ?? "";
      if (res?.isError) {
        failed.push(`${d.id}: ${out.slice(0, 300)}`);
        continue;
      }
      let serverId = null;
      try { serverId = JSON.parse(out).id ?? null; } catch { /* body was not JSON; keep null */ }
      sent.push(`${d.id} -> ${serverId ?? "sent"}${d.removed ? `. ${removedNote(d.removed)}` : ""}`);
      // Persist after EACH success against the CURRENT queue, so a process that
      // dies mid-loop cannot re-send, and a draft another process added while
      // this one was on the network is kept. The server already holds this
      // report, so a lock that cannot be re-taken (a foreign holder past the
      // wait) must NOT turn into an error that hides the server id and leaves
      // the draft re-sendable: report it as posted and name the draft to discard.
      try {
        await withLock(path, () => writeQueue(path, readQueue(path).filter((x) => x.id !== d.id)));
      } catch (err) {
        stuck.push(`${d.id} (server id ${serverId ?? "unknown"}): ${reason(err)}`);
      }
    }
    let remaining;
    try { remaining = await withLock(path, () => readQueue(path).length); } catch { remaining = readQueue(path).length; }
    const lines = [];
    if (sent.length) lines.push(`Sent ${sent.length} report(s) to twitterapis.com (free, not metered):\n  ${sent.join("\n  ")}\nCheck one later with twitter_feedback_get using the server id.`);
    if (failed.length) lines.push(`${failed.length} draft(s) stayed in the queue because the send failed:\n  ${failed.join("\n  ")}`);
    if (stuck.length) lines.push(`${stuck.length} report(s) WERE posted but the draft could not be removed (the queue was locked). Do not send these ids again; remove them with action "discard":\n  ${stuck.join("\n  ")}`);
    lines.push(`${remaining} draft(s) still pending.`);
    return text(lines.join("\n\n"), sent.length === 0);
  }

  async function run(action, args, path) {
    if (action === "draft") {
      if (!TYPES.includes(args.type)) return text(`type is required for a draft and must be one of ${TYPES.join(", ")}.`, true);
      const title = String(args.title ?? "").trim();
      if (!title || title.length > MAX.title) return text(`title is required for a draft, at most ${MAX.title} characters.`, true);
      const details = String(args.details ?? "").trim();
      if (!details || details.length > MAX.details) return text(`details is required for a draft, at most ${MAX.details} characters. Use the three labelled bullets: What happened, Repro, Evidence.`, true);
      const area = args.area ? String(args.area).trim().slice(0, MAX.area) : undefined;

      const client = clientString(getClientInfo?.(), version);
      const evidence = { ...(args.evidence && typeof args.evidence === "object" && !Array.isArray(args.evidence) ? args.evidence : {}) };
      if (deeperThan(EVIDENCE_MAX_DEPTH, evidence)) return text(`evidence may be nested at most ${EVIDENCE_MAX_DEPTH} levels deep. Send identifiers (tool, endpoint, status, request id), never payloads.`, true);
      const last = usableLastError(getLastError?.());
      // Fill only what the model did not supply: its own evidence wins.
      if (last) {
        if (evidence.tool === undefined && last.tool) evidence.tool = last.tool;
        if (evidence.endpoint === undefined && last.path) evidence.endpoint = last.path;
        if (evidence.status === undefined && last.status) evidence.status = last.status;
        if (evidence.request_id === undefined && last.requestId) evidence.request_id = last.requestId;
      }
      evidence.mcp_version = version;
      evidence.client = client;
      if (Buffer.byteLength(JSON.stringify(evidence), "utf8") > EVIDENCE_MAX_BYTES) {
        return text(`evidence must serialize to ${EVIDENCE_MAX_BYTES} bytes or fewer. Send identifiers (tool, endpoint, status, request id), never payloads.`, true);
      }

      const drafts = readQueue(path);
      const draft = cleaned({ ts: new Date().toISOString(), type: args.type, title, details, area, evidence, client });
      // A label is longer than a very short value, so the limits are checked again.
      if (draft.title.length > MAX.title || draft.details.length > MAX.details) return text(`Without its credential values this report is over the limit (title ${MAX.title}, details ${MAX.details} characters). Shorten it and draft it again.`, true);
      const idx = drafts.findIndex((d) => sameIssue(d, draft));
      if (idx >= 0) {
        drafts[idx] = draft;
      } else {
        if (drafts.length >= QUEUE_CAP) {
          return text(`The feedback queue already holds ${QUEUE_CAP} drafts. Ask the user to review them (action "list", then "send" or "discard") before drafting more.`, true);
        }
        drafts.push(draft);
      }
      writeQueue(path, drafts);
      return text(
        `Saved as draft ${draft.id}${idx >= 0 ? " (replaced an earlier draft with the same title)" : ""}. ${drafts.length} draft(s) pending. ` +
          (draft.removed ? `${removedNote(draft.removed)} ` : "") +
          `Nothing was sent to the twitterapis.com team. Tell the user the draft is saved. Action "list" shows it in full for review, which has to come before a send; action "send" posts only the ids the user names, and "discard" drops them.`,
      );
    }

    const drafts = readAndSave(path);
    const show = (some, lead) => {
      const { shownIds, answer } = showDrafts(some, lead);
      markShown(path, drafts, shownIds);
      return answer;
    };

    const ids = [...new Set((Array.isArray(args.ids) ? args.ids : []).map(String))];
    if (action === "list" && ids.length === 0) {
      if (drafts.length === 0) return text("No feedback drafts pending.");
      return show(drafts, `${drafts.length} feedback draft(s) pending.`);
    }

    if (ids.length === 0) return text(`action "${action}" needs ids: the draft ids the user named (from action "list").`, true);
    const unknown = ids.filter((id) => !drafts.some((d) => d.id === id));
    if (unknown.length) return unknownIds(unknown);

    if (action === "list") return show(drafts.filter((d) => ids.includes(d.id)), `${ids.length} of ${drafts.length} pending feedback draft(s).`);

    if (action === "discard") {
      const kept = drafts.filter((d) => !ids.includes(d.id));
      writeQueue(path, kept);
      return text(`Discarded ${ids.length} draft(s): ${ids.join(", ")}. ${kept.length} still pending.`);
    }

    return text(`action "${action}" is not handled here.`, true);
  }
}
