// One plain line beside an answer the API marks as not finished.
//
// The markers sit deep in a long JSON body, next to a 200, and a model that skims the
// body reads a part as the whole. The body itself is never touched: it stays the first
// content block, and this line is a second one, present only when a marker says so.
// The line says what the answer holds and how to get the rest. It says nothing about how
// good the rows are: a page that stops early holds real rows, just not every one.

const REASONS = ["incomplete_reason", "stop_reason"];
// Codes only, so text inside an answer can never be repeated as if this server said it.
const CODE = /^[a-z0-9_]{1,40}$/i;
// The page ended at its limit. "sample" is the older name for the same thing.
const PAGE_LIMIT = new Set(["page_limit", "sample"]);
const HINT_MAX = 200;
// How the API's hint starts on a user/tweets page that holds the account's own posts only.
const OWN_POSTS = /^This page holds the account's own posts\./;

const MARKERS = [
  ["incomplete", (v) => v === true],
  ["partial", (v) => v === true],
  ["is_partial", (v) => v === true],
  ["complete", (v) => v === false],
  ["is_complete", (v) => v === false],
  ["coverage", (v) => v === "unknown" || v === "partial"],
  ["members_truncated", (v) => v === true],
  ["moderators_truncated", (v) => v === true],
];

/** The API's own hint as one short line of quoted data, or null. */
function hintText(v) {
  if (typeof v !== "string") return null;
  const line = v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return line ? JSON.stringify(line.length > HINT_MAX ? `${line.slice(0, HINT_MAX)}...` : line) : null;
}

/** True when the answer's list is there and holds nothing. */
function noRows(b) {
  const lists = Object.entries(b).filter(([k, v]) => Array.isArray(v) && k !== "unfinished");
  return lists.length > 0 && lists.every(([, v]) => v.length === 0);
}

/**
 * The line for this response body, or null when nothing marks it as not finished.
 * @param {object} [opts]
 * @param {boolean} [opts.allowIncomplete] the tool takes allow_incomplete
 * @param {boolean} [opts.search]          the tool takes a search query, which can be split
 */
export function incompleteNote(bodyText, { allowIncomplete = false, search = false } = {}) {
  let b;
  try { b = JSON.parse(bodyText); } catch { return null; }
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const why = MARKERS.filter(([k, hit]) => hit(b[k])).map(([k]) => `${k}: ${b[k]}`);
  const unfinished = Array.isArray(b.unfinished) ? b.unfinished.length : 0;
  if (unfinished) why.push(`unfinished: ${unfinished}`);
  if (!why.length) return null;

  const pageLimit = b.incomplete === true && PAGE_LIMIT.has(b.incomplete_reason);
  for (const k of REASONS) if (typeof b[k] === "string" && CODE.test(b[k]) && !PAGE_LIMIT.has(b[k])) why.push(`${k}: ${b[k]}`);

  const empty = noRows(b);
  // A list has ended when has_more is false: next_cursor can stay set on its last page.
  const more = typeof b.next_cursor === "string" && b.next_cursor && b.has_more !== false;
  const ownPosts = b.incomplete !== true && OWN_POSTS.test(b.coverage_hint);
  const holds = ownPosts
    ? empty && !more ? "this list of the account's own posts ends here" : "this page holds the account's own posts"
    : empty ? "this answer has no rows and is marked unfinished, which is not that there are none"
    : pageLimit ? `this page holds part of the ${search ? "matching posts" : "posts"}` : "this answer holds part of the results";
  const next = [];
  if (unfinished) next.push(`Send the ${unfinished === 1 ? "entry" : `${unfinished} entries`} in unfinished again.`);
  if (more) next.push(ownPosts ? "For older posts, continue with next_cursor." : "Continue with next_cursor.");
  else if (empty && /error|budget/.test(b.stop_reason)) next.push("Ask again in a moment.");
  const hint = hintText(b.incomplete_hint);
  if (hint) next.push(`The API adds: ${hint}`);
  else if (search && b.incomplete === true) next.push("For more posts, split the search into shorter time windows.");
  if (typeof b.coverage_hint === "string" && b.coverage_hint) next.push("coverage_hint in the answer says more.");
  if (allowIncomplete && (b.incomplete === true || (ownPosts && !empty))) {
    next.push("With allow_incomplete=false the call ends in an unbilled error with a wait instead of such a page.");
  }
  return [`Note: ${holds} (${why.join(", ")}).`, ...next].join(" ");
}
