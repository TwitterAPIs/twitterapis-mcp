// One plain line beside an answer the API marks as not complete.
//
// The markers sit deep in a long JSON body, next to a 200, and a model that skims the
// body reads a part as the whole. The body itself is never touched: it stays the first
// content block, and this line is a second one, present only when a marker says so.

const REASONS = ["incomplete_reason", "stop_reason"];
// Codes only, so text inside an answer can never be repeated as if this server said it.
const CODE = /^[a-z0-9_]{1,40}$/i;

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

/** The line for this response body, or null when nothing marks it as not complete. */
export function incompleteNote(bodyText, { allowIncomplete = false } = {}) {
  let b;
  try { b = JSON.parse(bodyText); } catch { return null; }
  if (!b || typeof b !== "object" || Array.isArray(b)) return null;
  const why = MARKERS.filter(([k, hit]) => hit(b[k])).map(([k]) => `${k}: ${b[k]}`);
  if (Array.isArray(b.unfinished) && b.unfinished.length) why.push(`unfinished: ${b.unfinished.length} item(s)`);
  if (!why.length) return null;
  for (const k of REASONS) if (typeof b[k] === "string" && CODE.test(b[k])) why.push(`${k}: ${b[k]}`);
  let note = `Note: this answer is not complete (${why.join(", ")}). Results may be missing from it.`;
  if (b.incomplete_reason === "sample") note += " It is a sample of the matching posts, and some of their fields can be null.";
  if (typeof b.next_cursor === "string" && b.next_cursor) note += " next_cursor continues it.";
  if (allowIncomplete && b.incomplete === true) {
    note += " With allow_incomplete=false no page marked incomplete comes back: the call ends in an unbilled 503 with a wait instead. An empty page is still returned.";
  }
  return note;
}
