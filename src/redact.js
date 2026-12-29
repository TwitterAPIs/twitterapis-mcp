// Takes keys, tokens, cookies and proxy logins out of a feedback report.
//
// The tool text asks for identifiers only, but a report is written from a failing call, and
// a pasted command line brings its key, cookie or proxy login along. The value goes, the
// words around it stay. Every repetition is bounded, so a long text cannot make this slow.

const GONE = "[removed]";
const Q = String.raw`[\\"'\x60]{0,4}`; // a quote, escaped or not
// A value that looks made by a machine: long, or shorter with a digit in it. Plain words
// after a name ("ct0: missing") are what a report is about, so they stay.
const TOKEN = String.raw`(?:(?=[\w%.~+/|-]{0,300}\d)[\w%.~+/|-]{8,300}|[\w%.~+/|-]{20,300})[\w%.~+/=|-]{0,4000}`;
const NAMES = String.raw`(?:[\w-]{0,40}(?:api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|secret|twitterapis_key)|(?:x-)?ct0|kdt|twid|_twitter_sess)`;

const PATTERNS = [
  // scheme://user:pass@host, user:pass@host:port, host:port:user:pass
  [/\b([a-z][a-z0-9+.-]{1,20}:\/\/)(?!\[removed\])(?:[^\s\/:@"'`]{1,200}:[^\s"'`]{1,300}|[^\s\/@"'`]{1,300})@/gi, `$1${GONE}@`],
  [/(?<![\w.%+-])[\w.%+-]{1,200}:[^\s\/@"'`\[]{1,200}@(?=[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}:\d{2,5}\b)/g, `${GONE}@`],
  [/(?<![\w.-])([\w-]{1,63}(?:\.[\w-]{1,63}){1,8}:\d{2,5}:)(?=[^\s:]{0,200}[a-z])[^\s:@"'`\[]{1,200}:[^\s"'`]{1,300}/gi, `$1${GONE}`],
  // Cookie: a=b; c=d
  [new RegExp(String.raw`\b((?:set-)?cookies?${Q}\s{0,3}[:=]\s{0,3}${Q})[\w.-]{1,100}=[^\s;"'\x60\\]{1,4000}(?:;\s{0,3}[\w.-]{1,100}(?:=[^\s;"'\x60\\]{0,4000})?){0,60}`, "gi"), `$1${GONE}`],
  // Authorization: x, Bearer x, Basic x
  [new RegExp(String.raw`\b(authorization${Q}\s{0,3}[:=]\s{0,3}${Q}(?:(?:bearer|basic)\s{1,3})?)[\w%.~+/|-]{8,300}[\w%.~+/=|-]{0,4000}`, "gi"), `$1${GONE}`],
  [new RegExp(String.raw`\b((?:bearer|basic)\s{1,3}${Q})${TOKEN}`, "gi"), `$1${GONE}`],
  // name=value, "name": "value", {"name":"auth_token","value":"..."}, and "auth_token is <hex>"
  [new RegExp(String.raw`(?<![\w-])(${NAMES}${Q}(?:,\s{0,3}${Q}value${Q})?\s{0,3}(?:=>|[:=]|%3D)\s{0,3}${Q})${TOKEN}`, "gi"), `$1${GONE}`],
  [new RegExp(String.raw`(?<![\w-])(${NAMES}${Q}(?:\s{1,3}(?:cookie|value|is|was|of)){0,3}\s{1,3}${Q})[0-9a-f]{16,4000}\b`, "gi"), `$1${GONE}`],
  [/\b((?:password|passwd|pwd)[\\"'`]{0,4}\s{0,3}[:=]\s{0,3})(?!\\?["'`]?\[removed\])(?:\\?"[^"\n]{1,300}"|\\?'[^'\n]{1,300}'|[^\s"'`,;&\\]{3,300})/gi, `$1${GONE}`],
  // This API's own keys, webhook signing secrets, and a session cookie value on its own
  [/\b(?:twitterapis-[a-z0-9]{16,200}|whsec_[\w-]{8,200}|[0-9a-f]{40,4000})\b/gi, GONE],
];
const SECRET_KEY = new RegExp(`^(?:${NAMES}|(?:set-)?cookies?|authorization|password|passwd|pwd)$`, "i");

/** The text without credential values, and how many were taken out. */
export function stripSecrets(value) {
  let removed = 0;
  let text = String(value);
  for (const [re, to] of PATTERNS) {
    text = text.replace(re, (_all, before) => { removed++; return to.replace("$1", () => before); });
  }
  return { text, removed };
}

/** Every string in a value, and any value held under a credential's name. */
function stripDeep(value, count, key = "") {
  if (typeof value === "string") {
    if (value && value !== GONE && SECRET_KEY.test(key)) { count(1); return GONE; }
    const r = stripSecrets(value);
    count(r.removed);
    return r.text;
  }
  if (Array.isArray(value)) return value.map((v) => stripDeep(v, count, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripDeep(v, count, k)]));
  return value;
}

/** A draft with no credential in it. `removed` stays on the draft, so its send can say so. */
export function cleanDraft(draft) {
  let removed = Number(draft.removed) || 0;
  const out = { ...draft };
  for (const k of ["title", "details", "area", "evidence"]) {
    if (out[k] !== undefined) out[k] = stripDeep(out[k], (n) => { removed += n; });
  }
  if (removed) out.removed = removed;
  return out;
}
