// createServer(): one McpServer per caller, holding that caller's key and last
// failure in its own closure.
//
// WHY A FACTORY: the key and the last-failed-call record used to be module
// globals. Under stdio there is one process per user, so that was harmless;
// served remotely, one process serves many users, and a module global would
// send one caller's requests with another caller's key and hand one caller's
// failure (path, request id) to another caller's feedback draft. Every piece
// of per-caller state now lives inside createServer, and nothing in this file
// reads process.env: the entry point (index.js for stdio) resolves config and
// passes it in.

import { createRequire } from "node:module";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema, GetPromptRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { TOOLS, buildQuery, resolvePathParams, MissingPathParamError } from "./tools.js";
import { dropBlank } from "./query.js";

// COUNTS ARE DERIVED FROM THE CATALOG, NEVER TYPED. A review found the paywall
// payload calling the key-only TOOL count a count of public READS: 65 key-only tools
// are 52 reads and 13 writes, and the sentence then listed those same 13 writes
// again as "the free account, monitoring and feedback tools". The buyer-facing
// number was overstated by 13 and its composition was wrong.
//
// The same review mutated the login price in two published strings from one cent
// to nine dollars and the whole suite stayed green, so a hand-typed number here
// is a number nobody is checking. Deriving them is the fix that holds: the prose
// cannot drift from the catalog because there is nothing left to drift.
const KEY_ONLY = TOOLS.filter((t) => !t.headerArgs || t.headerArgs.length === 0);
const KEY_ONLY_READS = KEY_ONLY.filter((t) => !t.write).length;
const KEY_ONLY_FREE_WRITES = KEY_ONLY.filter((t) => t.write).length;
const SESSION_TOOLS = TOOLS.filter((t) => (t.headerArgs || []).includes("auth_token")).length;
import { createFeedbackHandler } from "./feedback.js";
import { annotationsFor } from "./annotations.js";
import { incompleteNote } from "./answer-note.js";
import { inputProblem } from "./input-check.js";
import { PLAYBOOKS, PLAYBOOK_MIME, PROVENANCE_URI_TEMPLATE, provenanceFor } from "./playbooks.js";

// Single source of truth for the version. Previously this was a literal in two
// places and drifted: the package shipped 0.5.0 while the MCP handshake and the
// outbound user-agent both still advertised 0.3.0.
export const VERSION = createRequire(import.meta.url)("../package.json").version;

export const DEFAULT_BASE_URL = "https://api.twitterapis.com";
export const DEFAULT_TIMEOUT_MS = 30000;
// The API refuses a key's calls above 20 at once by default, so a client that fires a whole
// batch in parallel got most of it back as refusals. Later calls wait here for a place.
export const MAX_IN_FLIGHT = 10;

// WAITS THE API ASKS FOR, READS ONLY. A 503 no_capacity or a 429 names the seconds after
// which the same call can work. Handed straight on, an agent sends it again at once and is
// refused again. So a read waits here, when the wait leaves time for a real answer.
// One deadline covers the queue, every wait and every request of the call: the call's own
// timeout. No wait ends later than WAIT_END_MS, because a client stops waiting for a tool on
// its own (60 seconds is a common limit). When less than readNeedMs would be left, the
// refusal and its wait are handed over instead.
export const WAIT_END_MS = 45_000;
export const MAX_WAIT_RETRIES = 2;

// The time a read must still have after a wait. The API gives a search 27 seconds, a profile
// by id and a read as the account can take about as long, and a many-page read ends its walk
// after 20 to 26 seconds and then finishes the page it is on.
// ACCEPTED: any other read can take up to about 27 seconds in the worst case too, and gets
// 20. With 27, the default timeout of 30 would leave room for a wait of 1 second only, which
// is no wait at all in practice. So a rare slow answer after a wait of 5 to 9 seconds is
// still lost to the timeout, and the error then names the refusal that came first.
const MANY_PAGES = /(complete|\/batch|audience_summary)$/;
const NEARLY_ALL = /(info_by_id|search|\/quotes|\/mentions|list\/tweets|commentary_video)$/;
export const readNeedMs = (path, actsAsAccount) =>
  MANY_PAGES.test(path) ? 40_000 : NEARLY_ALL.test(path) || actsAsAccount ? 28_000 : 20_000;

// PER-TOOL TIMEOUTS, SIZED TO THE OPERATION'S REAL LATENCY.
//
// The password login drives a real browser session and runs up to 120s on the
// API's side. Under the 30s default the client gave up while the login was still
// running, reported a failure, and the natural next move (a retry) spent a SECOND
// real login attempt against the customer's X account: one of ten an hour, and
// repeated submits are what get an account locked. A timeout that is shorter
// than the operation it guards does not bound the wait, it converts a success
// into a retry.
//
// So a login tool waits for the larger of its own budget and the configured
// timeout (TWITTERAPIS_TIMEOUT_MS still raises it, never lowers it). 150s is the
// API's 120s ceiling plus headroom for the gateway and the network. A login tool
// is recognised by its REST path (/user_login, and any versioned /user_login_v2),
// not by a hand-kept name list, so a later login tool cannot silently inherit
// 30s. Every other tool keeps the configured timeout, default 30s.
// Proven by test/login-timeout.test.mjs.
export const LOGIN_TIMEOUT_MS = 150000;
const LOGIN_PATH = /\/user_login(?:_v\d+)?$/;
export function isLoginTool(tool) {
  return Boolean(tool && typeof tool.path === "string" && LOGIN_PATH.test(tool.path));
}
// The one-shot Grok chat is buffered, not streamed: its own description says a
// search-grounded answer can take up to 90 seconds. Under the 30s default the
// client gave up while the answer was still being written and reported a failure
// (feedback f2f6d53a), so it waits 120s: the documented 90s plus headroom for the
// gateway and the network. Only the exact one-shot path; submit, result and config
// return at once and keep the default.
export const GROK_CHAT_TIMEOUT_MS = 120000;
const GROK_CHAT_PATH = /^\/twitter\/grok\/chat$/;
export function isGrokChatTool(tool) {
  return Boolean(tool && typeof tool.path === "string" && GROK_CHAT_PATH.test(tool.path));
}
/** The per-tool call budget in ms, or undefined for the configured default. */
export function callTimeoutFor(tool) {
  if (isLoginTool(tool)) return LOGIN_TIMEOUT_MS;
  if (isGrokChatTool(tool)) return GROK_CHAT_TIMEOUT_MS;
  return undefined;
}

// After a client-side timeout on a login the outcome is unknown, not failed.
// After a client-side timeout on the one-shot chat, point at the form that does not hold a connection open.
const GROK_CHAT_TIMEOUT_HINT =
  ". Grok may still be answering: for a long question use twitter_grok_chat_submit, then twitter_grok_chat_result, which do not hold one connection open.";

const LOGIN_TIMEOUT_HINT =
  " The login may still have completed on the server: read twitter_customer_session_status before retrying, because each retry is another real login attempt against the account.";

// The 404 hint used to be a flat status-only ternary telling EVERY caller that
// "the user, tweet, or list may have been deleted or the id is wrong". For a
// feedback id that sentence is simply wrong, and it sends a customer chasing a
// report id off to look at a tweet. The feedback routes are the first mounted
// outside the /twitter surface, so they are the first place the assumption is
// plainly visible; /account/* would have been next.
//
// ONLY THE 404 VARIES. Every other status is about the KEY, the CREDIT
// balance, the caller's SESSION, or OUR service, and each of those reads
// identically on every endpoint. Adding per-path branches for them would be
// surface area with no reader.
const NOT_FOUND_HINTS = [
  [/^\/feedback/, " (not found. No feedback report with that id on this account, and an id from another account will not resolve here. Use the id returned by twitter_feedback_send action=send.)"],
  [/^\/account/, " (not found. That account resource does not exist for this key.)"],
  [/^\/twitter\/grok\/chat\/result/, " (not found. No Grok job with this job_id for this API key; a finished answer is kept for 15 minutes.)"],
];
const DEFAULT_NOT_FOUND_HINT =
  " (not found. The user, tweet, or list may have been deleted or the id is wrong)";

// AGENT-ACTIONABLE PAYWALL. A missing key, a rejected key, an empty balance and
// a missing X session are the moments a user decides whether to keep going, and
// they happen inside an agent's turn. The payload names the exact page (or tool)
// so the agent can say "top up here, then I will retry". It is appended to the
// text (every client reads that) and returned as structuredContent. Which
// failures ARE a paywall is decided from the API's own response BODY, not the
// status alone (the API's bodies, read 2026-09-29 from scraper/src/server/auth.ts
// and routes/actions.ts): 401 {"error":"unauthorized"}, 402
// {"error":"insufficient_credits"}, 409 {"error":"session_required"|"session_dead"}.
export const SIGNUP_URL = "https://www.twitterapis.com/signup?utm_source=mcp&utm_medium=tool_error";
export const API_KEYS_URL = "https://www.twitterapis.com/dashboard?utm_source=mcp&utm_medium=tool_error";
export const TOP_UP_URL = "https://www.twitterapis.com/dashboard/buy-credits?utm_source=mcp&utm_medium=tool_error";

// ONBOARDING IS A SEQUENCE, AND THE SEQUENCE BELONGS IN THE RESULT. Each payload
// below already named the one page or tool that clears the block. What it did not
// say was what comes after that, or how to tell two states apart that fail
// identically, so an agent handed a 409 could only guess between "never linked"
// and "linked and expired" and could only retry blind through a login whose
// server-side ceiling (120s) is four times the default call timeout (30s).
//
// So every payload now carries `steps`, an ordered list the agent can follow with
// tools this catalog already lists, and `unlocks`, which states what resolving
// the block makes available next. `playbook` points at the resource holding the
// long version, which costs nothing until a client reads it. None of this is a
// new capability: it is the sequence that was already implied, written down in
// the one place an agent is already reading.
export function paywallFor(kind) {
  if (kind === "no_key") {
    return {
      needs: "account",
      message:
        "Missing TWITTERAPIS_KEY: no API key is set. Sign up free at twitterapis.com (new accounts start " +
        "with free credit, no card), copy the key from the dashboard, set TWITTERAPIS_KEY in the MCP " +
        "client config, then retry this call.",
      action_url: SIGNUP_URL,
      api_keys_url: API_KEYS_URL,
      steps: [
        { step: 1, what: "sign up", where: SIGNUP_URL, note: "free, no card; the account starts with free credit" },
        { step: 2, what: "copy the key", where: API_KEYS_URL },
        { step: 3, what: "set TWITTERAPIS_KEY in the MCP client config and restart the client" },
        { step: 4, what: "retry this call" },
      ],
      unlocks: `the ${KEY_ONLY_READS} public reads (search, user lookups, followers, tweets, threads, trends, communities, spaces), plus ${KEY_ONLY_FREE_WRITES} free account, monitoring and feedback tools that need no X session. The ${SESSION_TOOLS} account tools additionally need a linked X session, and a priced read additionally needs credit.`,
      retry: "same call, after the key is set",
    };
  }
  if (kind === "bad_key") {
    return {
      needs: "valid_key",
      message:
        "The twitterapis.com credential was rejected (the API key is invalid, revoked or rotated, or the " +
        "connected app was disconnected). Copy a current key from the dashboard and set TWITTERAPIS_KEY, " +
        "or reconnect the app, then retry this call.",
      action_url: API_KEYS_URL,
      steps: [
        { step: 1, what: "open the dashboard and check whether the key still exists", where: API_KEYS_URL },
        { step: 2, what: "copy a current key, or reconnect the app if it was disconnected" },
        { step: 3, what: "set TWITTERAPIS_KEY in the MCP client config and restart the client" },
        { step: 4, what: "retry this call" },
      ],
      retry: "same call, after the key is replaced or the app reconnected",
    };
  }
  if (kind === "credits") {
    return {
      needs: "credits",
      message:
        "The twitterapis.com account is out of credits. Top up (pay as you go, no subscription), then " +
        "retry this call; nothing was charged for the failed request. twitter_account_me shows the balance.",
      action_url: TOP_UP_URL,
      steps: [
        { step: 1, what: "read the current balance", tool: "twitter_account_me", note: "free, and the balance it reports is the one the API bills against" },
        { step: 2, what: "top up", where: TOP_UP_URL, note: "pay as you go, no subscription" },
        { step: 3, what: "retry this call", note: "the failed request was not charged" },
      ],
      unlocks: "the priced read tools; account, monitoring and feedback tools stay free and work at a zero balance",
      history_tool: "twitter_account_payments",
      retry: "same call, after topping up",
    };
  }
  if (kind === "x_session") {
    return {
      needs: "x_session",
      message:
        "This action needs a working linked X account: writes and account-only reads act as the user's " +
        "own X session, and none is linked or the linked one has expired. Link or re-link it with the " +
        "twitter_user_login tool (or twitter_customer_session with auth_token and ct0), then retry this call.",
      next_tool: "twitter_user_login",
      // A dead session is filtered out of the lookup, so it fails exactly like a
      // session that never existed. The status read is the only thing that tells
      // them apart, which is why it is step 1 rather than a footnote.
      steps: [
        {
          step: 1,
          what: "read the current link state",
          tool: "twitter_customer_session_status",
          note: "free; the only way to tell a session that was never linked from one X has since rejected. registered false means never linked; status dead means re-link; status ok with an unexpected username means the wrong account is linked",
        },
        {
          step: 2,
          what: "link with cookies already held",
          tool: "twitter_customer_session",
          note: "free, returns in a normal request, and validates the cookies against X before storing them",
        },
        {
          // SAME STEP NUMBER, DELIBERATELY NOT. These two are ALTERNATIVES, and
          // sharing index 2 meant an agent walking `steps` in order could run
          // both: the password route costs a cent, burns one of ten hourly
          // attempts, and runs up to 120s (its own 150s call timeout). The
          // branch now lives in the structure, not only in the prose.
          step: 2,
          alternative_to: "twitter_customer_session",
          what: "OR, if no cookies are held, link with a username and password",
          tool: "twitter_user_login",
          note: "$0.01 billed on success only, capped at 10 attempts an hour, and takes up to 120s, so this server waits 150s for it instead of the 30s default call timeout; a two-factor account needs totp_secret in the same call, because no later code can be submitted",
        },
        {
          step: 3,
          what: "confirm the link",
          tool: "twitter_customer_session_status",
          note: "status ok with the expected username; after a client-side timeout check this before retrying, because the login may have completed server side",
        },
        { step: 4, what: "retry this call" },
      ],
      cannot_retry:
        "A locked, suspended or confirmation-pending account, or an emailed one-time code, has to be cleared on X itself; retrying here does not change those outcomes.",
      unlocks:
        `the ${SESSION_TOOLS} tools that act as the account: posting and deleting, liking, reposting, bookmarking and following with their inverses, pinning, DMs, drafts, scheduled posts, articles, communities, list creation and membership, profile, avatar and banner updates, media upload, the home timeline, the bookmark list, folders and bookmark search, the block and mute lists, Grok chat and config, and followers-you-know`,
      playbook: "playbook://link-x-account",
      retry: "same call, after an X session is linked",
    };
  }
  return null;
}

export function classifyPaywall(status, bodyText) {
  let body = null;
  try {
    body = JSON.parse(bodyText);
  } catch {
    body = null;
  }
  const err = body && typeof body.error === "string" ? body.error : "";
  // A dead X session is a 401 {"error":"session_dead"} (routes/actions.ts,
  // routes/customer.ts), NOT a bad API key: telling the user to rotate a working
  // key when their X cookies expired is the wrong fix. A 401 whose message is
  // about the internal headers is a server wiring fault, not the user's key.
  if (status === 401 && err === "session_dead") return "x_session";
  if (status === 401 && err === "unauthorized" && !/x-internal/i.test(String(body?.message || ""))) return "bad_key";
  if (status === 402 && err === "insufficient_credits") return "credits";
  // A key that kept calling with no credit: after 60 unpaid answers inside a minute the API
  // answers 429 {"error":"rate_limited", retry_after_seconds: 60, top_up_url} with Retry-After
  // 60 instead of 402 (payment-required.ts refuseUnpaid). Only that 429 carries top_up_url, so
  // it is the credits paywall; any other 429 stays an ordinary rate limit.
  if (status === 429 && err === "rate_limited" && typeof body?.top_up_url === "string") return "credits";
  if (status === 409 && err === "session_required") return "x_session";
  return null;
}

// ONE TOP-UP LINK PER RESULT (S-4 review LOW, 2026-10-29). Since the API's 402 body gained its own
// top_up_url (utm_source=api), echoing that body beside this payload's action_url handed the agent
// two different buy-credits links. The payload keeps ours (utm_source=mcp) and the echo drops theirs.
// The only thing carried over is the API's whole-dollar ?amount= prefill, and only from a link on
// the real buy-credits page, inside the page's own $10 to $5,000 picker: a host, path or URL from a
// response body is never copied into a link we hand out.
export function creditsTopUpUrl(bodyText) {
  try {
    const raw = JSON.parse(bodyText)?.top_up_url;
    if (typeof raw !== "string") return TOP_UP_URL;
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.hostname !== "www.twitterapis.com" || u.pathname !== "/dashboard/buy-credits") return TOP_UP_URL;
    const amount = u.searchParams.get("amount");
    if (!/^[0-9]{1,4}$/.test(amount || "")) return TOP_UP_URL;
    const n = Number(amount);
    return n >= 10 && n <= 5000 ? `${TOP_UP_URL}&amount=${n}` : TOP_UP_URL;
  } catch {
    return TOP_UP_URL;
  }
}

// The error body as echoed in the result text, without the API's own top-up link.
export function echoBody(bodyText) {
  try {
    const b = JSON.parse(bodyText);
    if (b && typeof b === "object" && !Array.isArray(b) && "top_up_url" in b) {
      const { top_up_url: _drop, ...rest } = b;
      return JSON.stringify(rest);
    }
  } catch {
    // not JSON: echoed as received
  }
  return bodyText;
}

// A refused DM or post echoes its text ahead of the reason and xchat_note, so a long one is
// shortened instead of pushing them past the cut.
function errorBody(bodyText) {
  if (bodyText.length <= 1200) return bodyText;
  const b = jsonObject(bodyText);
  return (typeof b?.text === "string" ? JSON.stringify({ ...b, text: `${b.text.slice(0, 100)}...` }) : bodyText).slice(0, 1200);
}

// The linking tools are writes. A server that loaded no writes names tools its caller does
// not have, so it says where they are.
const LINKING_NOT_LOADED =
  " The linking tools are not loaded here: they are in the `writes` group, so add it to TWITTERAPIS_TOOLS and restart the client.";

function paywallResult(kind, detail = "", topUpUrl, writesLoaded = true) {
  const p = paywallFor(kind);
  if (kind === "x_session" && !writesLoaded) p.message += LINKING_NOT_LOADED;
  if (kind === "credits" && topUpUrl && topUpUrl !== TOP_UP_URL) {
    p.action_url = topUpUrl;
    p.steps = p.steps.map((st) => (st.where === TOP_UP_URL ? { ...st, where: topUpUrl } : st));
  }
  return {
    isError: true,
    content: [{ type: "text", text: `${p.message}${detail ? ` (${detail})` : ""}\n\n${JSON.stringify(p)}` }],
    structuredContent: p,
  };
}

const jsonObject = (text) => {
  try {
    const b = JSON.parse(text);
    return b && typeof b === "object" && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
};

// How long the API asks the caller to wait, in whole seconds, or null when it does not say.
// "A few seconds" beside a 98 second wait sent callers straight back into a second refusal.
// The body's retry_after_seconds wins; the Retry-After header (seconds or a date) is the
// fallback for an answer whose body carries none. Above one day is not a usable wait.
const MAX_WAIT_SECONDS = 86_400;
export function waitSeconds(body, retryAfterHeader) {
  const usable = (n) => (typeof n === "number" && n > 0 && n <= MAX_WAIT_SECONDS ? Math.ceil(n) : null);
  const h = String(retryAfterHeader ?? "").trim();
  const at = /[a-z]{3}/i.test(h) ? Date.parse(h) : NaN;
  return usable(jsonObject(body)?.retry_after_seconds) ?? usable(/^\d+$/.test(h) ? Number(h) : (at - Date.now()) / 1000);
}

// The seconds a read waits before the same call can work, or null when waiting does not help:
// no credit or a used-up plan stays refused, and any other failure is not about time.
function retryWait(status, body, retryAfter) {
  const b = jsonObject(body);
  if (status === 503 ? b?.error !== "no_capacity" : status !== 429) return null;
  if (classifyPaywall(status, body) || (b && "top_up_url" in b) || /credit|quota|plan|payment/i.test(`${b?.error} ${b?.reason}`)) return null;
  return waitSeconds(body, retryAfter);
}

// Said only where the API's answer shows it: it had no room for the read, it refused the call
// at the key's own limits before running it, or it says so itself.
const notCharged = (status, b, write) =>
  !write && ((status === 503 && b?.error === "no_capacity") ||
    (status === 429 && !("top_up_url" in (b ?? {})) && (Number.isFinite(b?.limit_per_minute) || Number.isFinite(b?.limit_concurrent) || /not billed/i.test(b?.message))))
    ? ". This call was not charged" : "";

// A write that stopped without an answer may have been applied, and sending it again can post
// or message twice. Said on a timeout, a dropped connection, a cancel and a gateway failure.
export const WRITE_UNKNOWN_HINT =
  " This write may have gone through: check the account's current state before sending it again.";
// POSTs that change nothing on the account, so there is nothing to check before another try.
const CHANGES_NOTHING = /^\/twitter\/(grok\/chat(\/submit)?|media\/upload|webhook\/[^/]+\/test)$/;
// Failures that happen before a request leaves, so nothing can have been applied.
const NEVER_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_INVALID_ARG"]);
// An open connection can end with these too, after the call was sent, so only the connect step proves it was not
// (an AggregateError is that step too: every address of the host was tried and none connected).
const UNREACHABLE = new Set(["ENETUNREACH", "EHOSTUNREACH"]);
const neverSent = (err) => {
  const code = err?.cause?.code ?? err?.code;
  return NEVER_SENT.has(code) || (UNREACHABLE.has(code) && ((err?.cause ?? err).syscall === "connect" || err?.cause instanceof AggregateError));
};
const HEADER_ERROR =
  "A header value (the API key, auth_token, ct0, user_agent or proxy_url) has a character a header cannot carry, such as a line break. Nothing was sent.";
// The API's own account of a write X never answered; its message says what to do next.
const WRITE_OUTCOME_STATED = new Set(["connection_failed", "not_sent", "no_answer"]);

// 422: the API took the call and it was not applied (or, on an owner article read, nothing was
// read). Always free. These reasons, or the API's own not_applied message, mean for good.
const FINAL_REASONS = new Set([
  "tweet_not_found", "reply_target_not_found", "user_not_found", "not_authorized", "duplicate", "already_in_state",
  "no_op_declined", "article_published", "validation_failed", "invalid_lifecycle", "invalid_title",
]);
function hint422(path, body, write) {
  const b = jsonObject(body);
  // X answered neither yes nor a reason, so a post can be live all the same.
  if (write && b?.reason === "upstream_error") return " (not billed. X did not confirm it: check the account before sending it again)";
  const final =
    b?.retryable !== true &&
    (b?.retryable === false || FINAL_REASONS.has(b?.reason) || (b?.error === "not_applied" && typeof b?.message === "string") || path === "/twitter/article/get");
  return final
    ? " (refused, not billed. The same call will be refused again)"
    : ` (not applied, not billed. reason in the body names the cause; automated_block, rate_limited${write ? "" : ", upstream_error"} and media_not_ready can pass with time)`;
}

export function hintFor(status, path, body, { retryAfter, write = false } = {}) {
  if (status === 401) return " (invalid or missing API key, verify TWITTERAPIS_KEY at https://www.twitterapis.com/dashboard)";
  if (status === 402) return " (insufficient credits, top up at https://www.twitterapis.com/dashboard)";
  if (status === 403 && jsonObject(body)?.xchat_note) return " (X refused this message, not billed. xchat_note in the body gives a possible cause and how to go on)";
  if (status === 403) return " (access forbidden. The resource may be private or your plan does not include this endpoint)";
  if (status === 404) {
    for (const [re, h] of NOT_FOUND_HINTS) if (re.test(path || "")) return h;
    return DEFAULT_NOT_FOUND_HINT;
  }
  if (status === 409) {
    // Other 409s (already_member, not_member, join_requires_approval) are about the target,
    // and linking an account would not change them.
    const err = jsonObject(body)?.error;
    if (err === "join_requires_approval") return " (moderators approve who joins this community, and nothing was submitted. twitter_community_request_join asks them)";
    if (typeof err === "string" && err !== "session_required") return " (conflict with the current state. error in the body names the cause)";
    return " (no authenticated X session for this key. Write actions and account-only reads (likes, bookmarks, DMs, home timeline, follow, post) require linking an X account/session to your key first; see https://www.twitterapis.com/dashboard)";
  }
  if (status === 422) return hint422(path, body, write);
  const wait = status === 429 || status >= 500 ? waitSeconds(body, retryAfter) : null;
  const waitText = wait ? `Wait ${wait} second${wait === 1 ? "" : "s"} before retrying` : "";
  if (status === 429) {
    return wait
      ? ` (rate limited. ${waitText}; an earlier retry is likely to be refused too${notCharged(status, jsonObject(body), write)})`
      : " (rate limited. The API did not say how long to wait; pause before retrying and send fewer calls at once)";
  }
  if (status === 503) {
    // Not the API's own JSON, so the gateway spoke for it. It does that when the API is down,
    // and also when the API stopped after it had taken the call.
    const b = jsonObject(body);
    if (write && (!b || b.error === "gateway_restarting")) {
      return ` (temporarily unavailable. ${wait ? `Wait ${wait} second${wait === 1 ? "" : "s"}.` : "The API did not say how long to wait."}${WRITE_UNKNOWN_HINT})`;
    }
    return wait
      ? ` (temporarily unavailable. ${waitText}; an earlier retry is likely to be refused too${notCharged(status, b, write)})`
      : " (temporarily unavailable. The API did not say how long to wait; pause before retrying, and if it persists check https://www.twitterapis.com/status)";
  }
  if (status >= 500 && write) {
    return WRITE_OUTCOME_STATED.has(jsonObject(body)?.reason)
      ? " (upstream API error. message in the body says whether the write went through)"
      : ` (upstream API error.${WRITE_UNKNOWN_HINT})`;
  }
  if (status >= 500) return ` (upstream API error. ${waitText || "Retry in a moment"}; if persistent, check https://www.twitterapis.com/status)`;
  return "";
}

// These sent their arguments as a query string before, which leaves blank ones out. A client
// that fills every optional field sends "" for the ones it has nothing for, so blanks are
// left out of their body too. The other body tools always sent them, and some mean them.
const WAS_QUERY = /^\/twitter\/(dm\/send|tweet\/create|draft\/(create|edit)|scheduled\/create|list\/create|article\/(update_title|publish)|community\/request_join)$/;

// TOOL GROUPS. Every tool costs the model context, so a caller can load a part of the
// catalog. Each tool is in exactly one group; the feedback tools belong to none and are
// always there, because a report can be about any of them.
export const TOOL_GROUPS = ["reads", "writes", "monitoring"];
const isFeedbackTool = (tool) => tool.path.startsWith("/feedback");
const groupOf = (tool) => (/\/(monitor|webhook|x_user_stream)(\/|$)/.test(tool.path) ? "monitoring" : tool.write ? "writes" : "reads");

/** The groups a comma-separated setting names. Empty means all; anything unknown throws. */
export function parseToolGroups(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return TOOL_GROUPS;
  const asked = raw.toLowerCase().split(",").map((g) => g.trim()).filter(Boolean);
  if (!asked.length || asked.some((g) => !TOOL_GROUPS.includes(g))) {
    throw new Error(`[twitterapis-mcp] TWITTERAPIS_TOOLS=${JSON.stringify(raw)} is not a list of tool groups. Use one or more of ${TOOL_GROUPS.join(", ")}, separated by commas, or leave it unset for every tool.`);
  }
  return asked;
}

// Standing instructions the client hands its model alongside the tool list.
//
// THIS is where guidance lives, and only here. Tool and parameter descriptions state
// product facts (what a tool returns, takes and costs) and never name another tool or
// tell the model what to do: the Connectors Directory attestation requires it, and
// test/description-compliance.mjs enforces it on every description a client lists.
// Which tool to pick, how one tool's output feeds another, the feedback-drafting
// policy and the confirm-before-publishing rule therefore belong in this string,
// which the directory permits a server to use for guiding the model.
export const INSTRUCTIONS = [
  "twitterapis.com. Calls cost credits; account, monitoring and feedback tools are free.",
  // Feedback first: Claude Code keeps only the first 2048 chars of a server's instructions
  // (MAX_INSTRUCTIONS below), so the consent rule must sit well inside that window.
  "Feedback: if a call fails, other than 401/402/409/422/429, and the user has to work around it, no tool covers the ask, " +
    "a documented field is empty or wrong, or the user is frustrated, offer in one short sentence to draft a report. " +
    "Only after the user says yes, call twitter_feedback_send (action \"draft\"), one draft per issue. Details: three bullets (What happened, Repro, Evidence), never a quote; identifiers only, never payloads, keys or secrets. " +
    "Never send a draft unless the user names it after reviewing action \"list\"; send only the ids the user named.",
  "Before reporting that a parameter is IGNORED or a field EMPTY, re-run the call with a distinctive value that could only match if the parameter was honoured, and with the phrase quoted; " +
    "if either is on topic the issue is ranking or matching, so title it that way and say what the control showed.",
  // Acting as the user's X account.
  "Writes act as the X session linked with twitter_customer_session or twitter_user_login; never echo credential values. " +
    "Confirm with the user before twitter_article_publish: its public tweet survives twitter_article_unpublish; only twitter_article_delete removes it. " +
    "twitter_scheduled_create publishes on its own; twitter_draft_create never posts. X keeps no old avatar or banner: save it from twitter_user_info first. " +
    "DMs: xchat_status eligible means new messages may be only in X's own Chat; tell the user. Never ask for or pass an X Chat PIN or private key.",
  // Routing and chaining; the descriptions state the facts, this only links tools.
  "Routing: twitter_user_info gives user_id; twitter_user_status tells a ban from a typo; twitter_dm_list gives conversation_id; twitter_media_upload gives media_id; " +
    "twitter_tweet_quotes is search-backed (true count: quote_count in twitter_tweet_detail); twitter_list_tweets filters, twitter_list_timeline is X's feed; " +
    "long Grok: twitter_grok_chat_submit, then _result. Paging ends at has_more false.",
  // Look-alikes. The two v2 names are served by the same route as the plain ones; a
  // _complete call walks the pages itself and is priced as three (test/tool-facts.test.mjs).
  "Pairs: user_followers and user_following equal their _v2; " +
    "user_tweets and tweet_replies are one page, their _complete many (price of 3 pages).",
].join(" ");

// Claude Code truncates server instructions past this many characters (2.1.287), so
// test/description-compliance.mjs holds INSTRUCTIONS to it.
export const MAX_INSTRUCTIONS = 2048;

// The one sentence a description uses to offer per-call X cookies. A hosted server
// (createServer({ inlineCredentials: false })) hides those args, so it strips this
// sentence too; descriptions must use exactly this wording for the strip to work.
export const PER_CALL_CREDENTIALS_SENTENCE = " Per-call auth_token and ct0 are also accepted.";

/**
 * Build one server for one caller.
 *
 * @param {object} opts
 * @param {string|undefined} opts.apiKey   the caller's key; calls fail clearly without one
 * @param {string} [opts.baseUrl]          API origin, default https://api.twitterapis.com
 * @param {number} [opts.timeoutMs]        per-request timeout, must be > 0
 * @param {object} [opts.feedbackEnv]      env-shaped object for the feedback queue location
 *                                         (TWITTERAPIS_FEEDBACK_DIR); a remote host gives each
 *                                         caller its own directory
 * @param {typeof fetch} [opts.fetchImpl]  injectable for tests
 * @param {(ms:number)=>Promise<void>} [opts.sleepImpl] injectable for tests
 * @param {string} [opts.toolGroups]       which groups to register, "reads,writes,monitoring"; default all
 * @param {() => number} [opts.nowImpl] the clock in ms, injectable for tests
 * @param {number[]} [opts.retryDelaysMs] waits before each retry of a read that
 *        hit a gateway failure (deploy restart); default [3000, 8000]. An empty list also
 *        switches off the waits the API asks for, so every answer is handed over at once
 * @param {Record<string,string>} [opts.authHeaders]
 *        headers that authenticate each call INSTEAD of the API key. For a host
 *        that has already authenticated the caller some other way (an OAuth
 *        token resolved to an account) and forwards calls over its own trusted
 *        channel. When set, no API key is required or sent.
 * @param {number} [opts.maxInFlight]      calls this server sends at once, default 10 (also used
 *                                         for anything below 1); later ones wait their turn
 * @param {boolean} [opts.inlineCredentials=true]
 *        false hides the per-call X session args (each tool's headerArgs: auth_token,
 *        ct0, proxy_url, user_agent) from every tool schema and drops them from calls.
 *        For a hosted, directory-listed server: callers bind their session once with
 *        twitter_customer_session (whose own credential payload is NOT a headerArg),
 *        so raw cookies never pass through a model per call.
 */
export function createServer({
  apiKey,
  baseUrl = DEFAULT_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  feedbackEnv = process.env,
  fetchImpl = fetch,
  authHeaders = null,
  sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
  nowImpl = Date.now,
  toolGroups,
  retryDelaysMs = [3000, 8000],
  inlineCredentials = true,
  maxInFlight = MAX_IN_FLIGHT,
} = {}) {
  const BASE_URL = String(baseUrl).replace(/\/+$/, "");
  const REQUEST_TIMEOUT_MS = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

  const groups = parseToolGroups(toolGroups);

  // The last tool call that failed, so a feedback draft can carry the endpoint,
  // status and request id without the model retyping them. Set in callEndpoint's
  // error branch; the tool name is added by the registration wrapper below.
  // Per server, so one caller's failure never reaches another caller's draft.
  let lastError = null;

  // ── Calls in flight ────────────────────────────────────────────────────────
  // Per server, so per caller. Resolves true with a place, false when the call was
  // cancelled while it waited for one.
  const places = maxInFlight >= 1 ? maxInFlight : MAX_IN_FLIGHT;
  let inFlight = 0;
  const queue = [];
  // `back`: a call that had a place, gave it up to wait, and lines up again before the others.
  const takePlace = (signal, back = false) => {
    if (signal?.aborted) return Promise.resolve(false);
    if (inFlight < places) {
      inFlight++;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const start = () => { signal?.removeEventListener?.("abort", drop); resolve(true); };
      const drop = () => { queue.splice(queue.indexOf(start), 1); resolve(false); };
      if (back) queue.unshift(start); else queue.push(start);
      signal?.addEventListener?.("abort", drop, { once: true });
    });
  };
  const freePlace = () => {
    const next = queue.shift();
    if (next) next();
    else inFlight--;
  };
  async function callEndpoint(...call) {
    const startedAt = nowImpl();
    const signal = call[5]?.signal;
    let held = await takePlace(signal);
    if (!held) return { isError: true, content: [{ type: "text", text: "Request cancelled by the caller." }] };
    // A call that waits for the API sends nothing meanwhile, so another one takes its place.
    const withoutPlace = async (waiting) => {
      held = false;
      freePlace();
      await waiting();
      held = await takePlace(signal, true);
    };
    try {
      return await sendCall(startedAt, withoutPlace, ...call);
    } finally {
      if (held) freePlace();
    }
  }

  // ── REST call ──────────────────────────────────────────────────────────────
  // Most endpoints (GET reads and the simple POST writes alike) read their params
  // from the query string, so the same buildQuery path serves both and only the
  // HTTP method differs. A few POST endpoints (customer/session, user_login,
  // media/upload) instead read a JSON request body; those tools set jsonBody:true
  // and callEndpoint sends the args in the body rather than the query string. A
  // handful of monitoring endpoints (/monitor/{id}, /webhook/{id}, ...) carry a
  // REST path parameter instead: those tools set pathParams (the arg names to
  // substitute into the URL template) and callEndpoint splices them into path
  // before building the query string or body, so a pathParams arg never leaks
  // into either.
  async function sendCall(startedAt, withoutPlace, path, args, method = "GET", jsonBody = false, pathParams = [], { signal: callerSignal, timeoutMs: callTimeoutMs, timeoutHint = "", actsAsAccount = false } = {}) {
    if (!apiKey && !authHeaders) return paywallResult("no_key");
    // A per-tool budget (callTimeoutFor) can only RAISE the configured
    // timeout; an invalid one is ignored rather than aborting every call at once.
    const CALL_TIMEOUT_MS = Number.isFinite(callTimeoutMs) && callTimeoutMs > 0
      ? Math.max(callTimeoutMs, REQUEST_TIMEOUT_MS)
      : REQUEST_TIMEOUT_MS;
    // Fill {name} URL segments from args and strip those keys, so a pathParams arg
    // (e.g. a monitor/webhook id) never also leaks into the query string or JSON
    // body. A missing value fails loudly rather than shipping a request that still
    // contains the literal "{id}" against the API.
    let resolvedPath, all;
    try {
      ({ path: resolvedPath, args: all } = resolvePathParams(path, pathParams, args));
    } catch (err) {
      if (err instanceof MissingPathParamError) {
        return { isError: true, content: [{ type: "text", text: err.message }] };
      }
      throw err;
    }

    const headers = {
      ...(authHeaders
        ? { ...authHeaders }
        : {
            // The API accepts either header; send both for maximum compatibility.
            Authorization: `Bearer ${apiKey}`,
            "x-api-key": apiKey,
          }),
      accept: "application/json",
      "user-agent": `twitterapis-mcp/${VERSION}`,
    };

    let url;
    let reqBody;
    if (jsonBody) {
      // Endpoints whose handler reads a JSON request body (customer/session,
      // user_login, media/upload). Send every arg in the body: for customer/session
      // and user_login the credentials ARE the payload the handler reads from the
      // body, so they must NOT be diverted into x-* headers the way per-call inline
      // creds are on the query-string tools.
      url = `${BASE_URL}${resolvedPath}`;
      headers["content-type"] = "application/json";
      reqBody = JSON.stringify(WAS_QUERY.test(resolvedPath) ? dropBlank(all) : all);
    } else {
      // Pull per-call inline credentials out of args so they travel as request
      // headers, never the query string (the API reads x-auth-token / x-ct0; passing
      // them as query params would leak them into URLs and access logs). When
      // supplied, this one API key acts as that account; otherwise the key's linked
      // session is used. Lets a single key act as many accounts.
      const { auth_token, ct0, user_agent, proxy_url, ...rest } = all;
      const q = buildQuery(rest);
      url = `${BASE_URL}${resolvedPath}${q ? `?${q}` : ""}`;
      if (auth_token && ct0) {
        headers["x-auth-token"] = auth_token;
        headers["x-ct0"] = ct0;
        if (user_agent) headers["x-user-agent"] = user_agent;
      }
      // PROXY IS EGRESS, NOT A CREDENTIAL, so it is NOT gated on the cookie pair.
      //
      // It used to be. proxy_url was destructured off the args (so it could not
      // travel as a query param either) and the header was only set INSIDE the
      // `auth_token && ct0` branch, so a caller who sent proxy_url alone got a
      // normal 200 answered over the DEFAULT egress with nothing in the response
      // saying their proxy had been dropped. Reported as feedback b9bc1db5.
      //
      // The API honours it without a session on the paths that resolve caller
      // egress: readCallerProxy (session/write-egress.ts) reads `?proxy=`,
      // `x-proxy-url` and body `proxy`/`proxy_url` with no credential
      // precondition. The cookie pair governs WHOSE SESSION acts, which is a
      // separate question from WHICH EGRESS the call leaves by, and conflating
      // the two is what produced the silent drop.
      //
      // WHAT THE API DOES WITH IT, stated precisely because the first version of
      // this comment got it WRONG and a false generalization here is dangerous.
      //
      // It said "on a READ the header is sent and currently ignored upstream".
      // That is only true when the proxy travels ALONE. With the cookie pair:
      // inlineFromRequest returns `proxyUrl: h("x-proxy-url")` alongside the
      // credentials, buildEphemeralSession copies it onto the ephemeral session
      // as `proxyUrl`, and a READ then dials that session, which is precisely
      // why customer.ts guards `session.proxyUrl` with assertPublicProxy on the
      // read branch as well as the write one.
      //
      // Believing the old sentence would make that read-side guard look like
      // dead code, and removing it reopens the SSRF finding it was written for
      // (a customer pointing the box at 169.254.169.254 or 127.0.0.1 on every
      // private-data GET). So:
      //   proxy ALONE          -> honoured on WRITES (readCallerProxy), ignored on reads
      //   proxy + the pair     -> becomes the ephemeral session's egress, honoured on BOTH
      // Sending it unconditionally is right either way: the alternative is this
      // client deciding on the caller's behalf which of our endpoints care.
      if (proxy_url) headers["x-proxy-url"] = proxy_url;
    }

    // fetch names the value it cannot send, and these values are credentials, so they are
    // checked here and the value is never repeated. A session sent in the body is checked the
    // same way: the API acts with it as headers, so a broken value is stopped before a write.
    const session = jsonBody ? ["auth_token", "ct0", "user_agent", "proxy_url"].filter((k) => typeof all[k] === "string").map((k) => [k, all[k]]) : [];
    try {
      new Headers(headers);
      new Headers(session);
    } catch {
      lastError = { path: resolvedPath, method, status: null, error: HEADER_ERROR, ts: Date.now() };
      return { isError: true, content: [{ type: "text", text: `Request failed: ${HEADER_ERROR}` }] };
    }

    // A DEPLOY RESTART IS NOT AN ERROR THE USER SHOULD SEE. While the API
    // restarts (about 30 to 60 seconds, measured 2026-09-29) the gateway answers
    // an HTML 502/503 or refuses the connection. A READ is retried through
    // that window; the API's own JSON errors, timeouts and writes never are, so
    // a request the API may already have handled is never sent twice (a gateway
    // 504 is not retried for that reason). The exception is a refusal that names its
    // wait (retryWait above): the API did no work for it, so a read waits and asks again.
    const canRetry = method === "GET";
    const write = !canRetry && !CHANGES_NOTHING.test(resolvedPath);
    // Only a REFUSED connection is retried: the request never reached the API,
    // so it cannot have been handled or billed. A reset, a broken pipe or a
    // socket dropped mid-answer can all happen after the API did the work, and
    // "fetch failed" alone also covers DNS and TLS errors that retrying cannot fix.
    const RETRYABLE_NET = new Set(["ECONNREFUSED"]);
    // The gateway answers a restart two ways: nginx's stock HTML 502/503 page,
    // or (since 2026-09-29) its own JSON 503 whose error is "gateway_restarting".
    // Nginx sends that JSON in place of its own 502: the API could not be reached, or it
    // stopped before it answered. A read is safe to send again in both cases; a write is
    // not, so it is never retried and its error says it may have gone through. The API's
    // own JSON errors never use that code and are never retried.
    const gatewayFailure = (status, text) => {
      if ((status === 502 || status === 503) && /^\s*<(!doctype|html)/i.test(text)) return true;
      if (status !== 503) return false;
      try { return JSON.parse(text)?.error === "gateway_restarting"; } catch { return false; }
    };
    // The MCP caller's cancel (notifications/cancelled) aborts the request in
    // flight and any wait between retries, so a cancelled call stops at once.
    const cancelled = () => Boolean(callerSignal?.aborted);
    const pause = (ms) => cancelled() ? Promise.resolve() : new Promise((resolve) => {
      const done = () => { callerSignal?.removeEventListener?.("abort", done); resolve(); };
      Promise.resolve(sleepImpl(ms)).then(done, done);
      callerSignal?.addEventListener?.("abort", done, { once: true });
    });
    const transientNetwork = (err) =>
      !gotResponse && err?.name !== "AbortError" && RETRYABLE_NET.has(err?.cause?.code ?? err?.code);
    // Once a call has waited for the API, everything after it fits the one deadline.
    const deadline = startedAt + CALL_TIMEOUT_MS;
    const need = readNeedMs(resolvedPath, actsAsAccount);
    const fits = (ms) => nowImpl() + ms + need <= deadline;
    const waits = canRetry && retryDelaysMs.length > 0;
    let waited = ""; // what the API refused with, and how long this call has waited for it
    let waitedMs = 0;
    let limitMs = CALL_TIMEOUT_MS;
    let attempt = 0;
    let gotResponse = false;
    for (;;) {
    gotResponse = false;
    if (cancelled()) return { isError: true, content: [{ type: "text", text: "Request cancelled by the caller." }] };
    const ctrl = new AbortController();
    if (waited) limitMs = Math.max(1, Math.round(deadline - nowImpl()));
    const timer = setTimeout(() => ctrl.abort(), limitMs);
    const onCancel = () => ctrl.abort();
    callerSignal?.addEventListener?.("abort", onCancel, { once: true });
    try {
      const res = await fetchImpl(url, {
        method,
        headers,
        body: reqBody,
        signal: ctrl.signal,
      });
      gotResponse = true;
      const body = await res.text();
      if (canRetry && !cancelled() && attempt < retryDelaysMs.length && gatewayFailure(res.status, body) && (!waited || fits(retryDelaysMs[attempt]))) {
        clearTimeout(timer);
        callerSignal?.removeEventListener?.("abort", onCancel);
        await pause(retryDelaysMs[attempt++]);
        continue;
      }
      const wait = waits && !cancelled() && attempt < MAX_WAIT_RETRIES ? retryWait(res.status, body, res.headers.get("retry-after")) : null;
      // Calls refused together would otherwise all come back in the same instant.
      const spread = wait ? Math.max(1000, wait * 100) : 0;
      if (wait && fits(wait * 1000 + spread) && nowImpl() + wait * 1000 <= startedAt + WAIT_END_MS) {
        clearTimeout(timer);
        callerSignal?.removeEventListener?.("abort", onCancel);
        attempt++;
        const ms = wait * 1000 + Math.floor(Math.random() * spread);
        waitedMs += ms;
        waited = `The API first refused it with HTTP ${res.status} ${jsonObject(body)?.error ?? ""}`.trimEnd() + `, and this call waited ${Math.round(waitedMs / 1000)} seconds before it asked again`;
        await withoutPlace(() => pause(ms));
        // The line for a place can use up the time that was left: then the refusal stands.
        if (cancelled() || fits(0)) continue;
      }
      if (!res.ok) {
        const hint = hintFor(res.status, resolvedPath, body, { retryAfter: res.headers.get("retry-after"), write });
        // Printed so a failure can be reported by id; shape-checked because it is echoed.
        const requestId = res.headers.get("x-request-id") || undefined;
        const idText = /^[\w.:-]{1,100}$/.test(requestId || "") ? ` [request_id ${requestId}]` : "";
        lastError = {
          path: resolvedPath,
          method,
          status: res.status,
          requestId,
          ts: Date.now(),
        };
        // Credential, credit, session, rate-limit, refused-write and not-found failures
        // are the caller's situation (a 404 is almost always a wrong id) and a full
        // service (no_capacity) passes with its wait: none is a product defect. Everything
        // else may be one, and the model reads error bodies closely, so the pointer
        // lives here.
        const feedbackHint =
          res.status === 401 || res.status === 402 || res.status === 404 || res.status === 409 || res.status === 422 || res.status === 429 ||
          (res.status === 503 && jsonObject(body)?.error === "no_capacity")
            ? ""
            : " If this blocked the user's task and looks like a defect or a missing capability, offer in one short sentence to draft a report, and call twitter_feedback_send only after the user says yes.";
        const pw = classifyPaywall(res.status, body);
        if (pw) return paywallResult(pw, `HTTP ${res.status}${idText}: ${echoBody(body).slice(0, 1200)}`, pw === "credits" ? creditsTopUpUrl(body) : undefined, groups.includes("writes"));
        return { isError: true, content: [{ type: "text", text: `HTTP ${res.status}${hint}${idText}: ${errorBody(body)}${feedbackHint}` }] };
      }
      // A success clears the record so a later draft never inherits an old
      // failure's endpoint or request id (review 2026-09-04: a delete's draft
      // carried the previous update's 404).
      lastError = null;
      return { content: [{ type: "text", text: body }] };
    } catch (err) {
      if (canRetry && !cancelled() && attempt < retryDelaysMs.length && transientNetwork(err) && (!waited || fits(retryDelaysMs[attempt]))) {
        clearTimeout(timer);
        callerSignal?.removeEventListener?.("abort", onCancel);
        await pause(retryDelaysMs[attempt++]);
        continue;
      }
      const code = err?.cause?.code ?? err?.code;
      const unknown = write && !neverSent(err) ? WRITE_UNKNOWN_HINT : "";
      if (cancelled()) return { isError: true, content: [{ type: "text", text: `Request cancelled by the caller.${unknown}` }] };
      const timedOut = err?.name === "AbortError";
      const msg = timedOut
        ? `timed out after ${limitMs}ms`
        : `${err?.message || String(err)}${code ? ` (${code})` : ""}`;
      const earlier = waited ? `. ${waited}.` : "";
      lastError = { path: resolvedPath, method, status: null, error: msg.slice(0, 200), ts: Date.now() };
      return { isError: true, content: [{ type: "text", text: `Request failed: ${msg}${earlier}${(timedOut && timeoutHint) || (unknown && `.${unknown}`)}` }] };
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener?.("abort", onCancel);
    }
    }
  }

  const server = new McpServer({ name: "twitterapis", version: VERSION }, { instructions: INSTRUCTIONS });

  // ── Resources ──────────────────────────────────────────────────────────────
  // Playbooks (recipes run with the tools below) and row provenance. Resources,
  // not tools, because the generated catalog is bijective with the REST contract
  // and neither of these wraps an endpoint; src/playbooks.js has the reasoning.
  // Registering them declares the resources capability, which a server with no
  // resources does not advertise, so a client that lists none today starts
  // seeing resources/list and resources/read answered.
  for (const p of PLAYBOOKS) {
    server.registerResource(
      p.name,
      p.uri,
      { title: p.title, description: p.description, mimeType: PLAYBOOK_MIME },
      async (uri) => ({ contents: [{ uri: uri.href, mimeType: PLAYBOOK_MIME, text: p.text }] }),
    );
  }

  // ── Prompts ────────────────────────────────────────────────────────────────
  // One prompt per playbook (Tab sheet check 2026-10-19: a server with tools and
  // resources but no prompts gives a client nothing to offer as a slash command).
  // The prompt hands the playbook over as an embedded resource, so the recipe a
  // user picks is byte-for-byte the one resources/read serves, never a copy that
  // can drift. Its description is the playbook's, already held to the listed-text
  // rules in test/description-compliance.mjs. A playbook with a `prompt.arg` takes
  // that one optional argument; the rest take none.
  // `arguments` is optional on prompts/get (MCP spec), but the SDK validates a prompt
  // that declares arguments against a required object, so a client that leaves it out
  // gets -32602 for an argument it was told is optional. The SDK installs its
  // prompts/get handler through the low-level Server the first time a prompt is
  // registered; wrapping setRequestHandler here, before that, defaults a missing
  // `arguments` to {} and leaves every other request untouched.
  // tools/call goes through the same wrapper: the SDK strips an argument the schema does
  // not list before a handler can see it, so the check has to read the request itself.
  const acceptedArgs = new Map(); // tool name -> argument names offered; filled as tools register
  {
    const low = server.server;
    const setRequestHandler = low.setRequestHandler.bind(low);
    low.setRequestHandler = (schema, handler) =>
      setRequestHandler(
        schema,
        schema === GetPromptRequestSchema
          ? (request, extra) => handler({ ...request, params: { ...request.params, arguments: request.params?.arguments ?? {} } }, extra)
          : schema === CallToolRequestSchema
            ? (request, extra) => {
                const { name, arguments: args = {} } = request.params;
                const problem = acceptedArgs.has(name) ? inputProblem(name, acceptedArgs.get(name), args) : null;
                if (problem) return { isError: true, content: [{ type: "text", text: `${problem} Nothing was sent, so nothing was charged.` }] };
                return handler(request, extra);
              }
            : handler,
      );
  }
  for (const p of PLAYBOOKS) {
    // An X handle: 1 to 15 letters, digits or underscores, with an optional leading @.
    // Empty is allowed: a form that sends a blank optional field as "" gets the plain prompt.
    const argSchema = p.prompt
      ? { [p.prompt.arg]: z.string().regex(/^(@?[A-Za-z0-9_]{1,15})?$/, "an X handle: 1 to 15 letters, digits or underscores, or empty").optional().describe(p.prompt.describe) }
      : undefined;
    server.registerPrompt(
      p.name,
      { title: p.title, description: p.description, ...(argSchema ? { argsSchema: argSchema } : {}) },
      async (args = {}) => {
        const raw = p.prompt ? String(args[p.prompt.arg] ?? "").trim().replace(/^@/, "") : "";
        const ask = p.prompt && raw ? p.prompt.ask(raw) : "Run this playbook.";
        return {
          description: p.description,
          messages: [
            { role: "user", content: { type: "resource", resource: { uri: p.uri, mimeType: PLAYBOOK_MIME, text: p.text } } },
            { role: "user", content: { type: "text", text: ask } },
          ],
        };
      },
    );
  }

  // One template rather than 112 listed resources: a client asks for the
  // provenance of a tool it has actually called, and resources/list stays the
  // five playbooks. `list: undefined` keeps the template out of resources/list
  // while resources/templates/list still advertises its shape.
  server.registerResource(
    "tool-provenance",
    new ResourceTemplate(PROVENANCE_URI_TEMPLATE, { list: undefined }),
    {
      title: "Tool provenance",
      // Worded without the phrase "the tool", which the Connectors Directory gate
      // reads as a sibling-tool pointer (test/description-compliance.mjs
      // SIBLING_PATTERNS). The fact is the same; the phrasing names a catalog
      // entry rather than gesturing at one.
      description:
        "Provenance of a row this server returned, keyed by the catalog name that produced it: the REST endpoint and method behind it, whether it was a read or a write, whether the call acted as the caller's linked X account or on the API key alone, its per-call price, and its documentation URL.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const raw = variables?.tool_name;
      const toolName = Array.isArray(raw) ? raw[0] : raw;
      const record = provenanceFor(String(toolName || ""), TOOLS);
      if (!record) {
        throw new Error(
          `No tool named "${String(toolName).slice(0, 120)}" in this catalog, so there is no row it could have produced. The catalog holds ${TOOLS.length} tools; tools/list has the names.`,
        );
      }
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(record, null, 2) }],
      };
    },
  );

  // Handlers for tools that carry local: "<name>" in the catalog. A name the
  // catalog uses and this map lacks is a boot-time failure, never a silent
  // passthrough to the API with the local args attached.
  const LOCAL_HANDLERS = {
    feedback: createFeedbackHandler({
      callEndpoint,
      version: VERSION,
      getClientInfo: () => server.server.getClientVersion(),
      getLastError: () => lastError,
      env: feedbackEnv,
    }),
  };

  const tools = TOOLS.filter((tool) => isFeedbackTool(tool) || groups.includes(groupOf(tool)));
  for (const tool of tools) {
    const method = tool.method || "GET";
    // A human-readable title plus read/destructive/idempotent/open-world intent,
    // so MCP clients can label a tool and warn before a mutating call. The table
    // lives in src/annotations.js; a tool with no row there throws here.
    const annotations = annotationsFor(tool.name);
    const title = annotations.title;
    let handler;
    if (tool.local) {
      handler = LOCAL_HANDLERS[tool.local];
      if (!handler) throw new Error(`[twitterapis-mcp] tool ${tool.name} declares local handler "${tool.local}" but src/server.js has none`);
    } else {
      handler = async (args, extra) => {
        const result = await callEndpoint(tool.path, args, method, Boolean(tool.jsonBody), tool.pathParams || [], {
          signal: extra?.signal,
          timeoutMs: callTimeoutFor(tool),
          actsAsAccount: (tool.headerArgs || []).includes("auth_token"),
          timeoutHint: isLoginTool(tool) ? LOGIN_TIMEOUT_HINT : isGrokChatTool(tool) ? GROK_CHAT_TIMEOUT_HINT : "",
        });
        if (result?.isError && lastError) {
          let resolved = null;
          try { resolved = resolvePathParams(tool.path, tool.pathParams || [], args).path; } catch { resolved = null; }
          // Name the tool only when BOTH method and path match the recorded
          // failure; two tools share /monitor/{id} (POST update, DELETE remove).
          if (resolved === lastError.path && method === lastError.method) lastError.tool = tool.name;
        }
        const note = result?.isError ? null : incompleteNote(result?.content?.[0]?.text, { allowIncomplete: "allow_incomplete" in tool.shape, search: "query" in tool.shape });
        if (note) result.content.push({ type: "text", text: note });
        return result;
      };
    }
    let shape = tool.shape;
    let description = tool.description;
    let run = handler;
    if (!inlineCredentials && tool.headerArgs && tool.headerArgs.length) {
      const hidden = new Set(tool.headerArgs);
      shape = Object.fromEntries(Object.entries(tool.shape || {}).filter(([k]) => !hidden.has(k)));
      // Even a client that ignores the schema cannot smuggle cookies through.
      run = (args, extra) => handler(Object.fromEntries(Object.entries(args || {}).filter(([k]) => !hidden.has(k))), extra);
    }
    if (!inlineCredentials) {
      // Nothing in a hosted description may offer per-call cookies the schema no longer takes.
      description = description.split(PER_CALL_CREDENTIALS_SENTENCE).join("");
    }
    acceptedArgs.set(tool.name, Object.keys(shape || {}));
    server.registerTool(
      tool.name,
      { title, description, inputSchema: shape, annotations },
      run,
    );
  }

  return { server, callEndpoint, getLastError: () => lastError, baseUrl: BASE_URL, timeoutMs: REQUEST_TIMEOUT_MS, toolCount: tools.length };
}
