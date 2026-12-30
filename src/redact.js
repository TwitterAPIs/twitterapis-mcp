// Takes values that look like keys, tokens, cookies, passwords and proxy logins out of a
// feedback report.
//
// The tool text asks for identifiers only, but a report is written from a failing call, and
// a pasted command line brings its key, cookie or proxy login along. The value goes, the
// words around it stay. This is a check for known shapes, not a proof: the results say what
// went and ask for a look at the draft. Where a value could be either, it goes.
//
// Every search is bounded or moves forward only, so a long text cannot make this slow.

const GONE = "[removed]";

// ── Names ────────────────────────────────────────────────────────────────────
const TOKEN_NAME = String.raw`(?:(?:api|app|consumer|access|auth|authentication|refresh|session|bearer|oauth|csrf|xsrf|bot|login|private|secret|signing|webhook|encryption)[ _-]?(?:key|token|secret|cookie)s?|twitterapis_key|_twitter_sess|(?:totp|2fa|mfa|otp)(?:[ _-]?(?:secret|seed|key|code))?|secrets?|(?<![a-z0-9])(?:ct0|kdt|twid|jwt)|(?<![a-z0-9])(?<!(?:next|prev|previous|page|pagination|continuation|sync)[ _-]?)token)`;
const PASSWORD_NAME = String.raw`(?:pass(?:word|wd|phrase|code)s?|(?<![a-z0-9])(?:pwd|pw|pass))`;
const NAMED = new RegExp(String.raw`(?:(${TOKEN_NAME})|${PASSWORD_NAME})(?:[_-]?(?:value|header|hex|raw|old|new|\d))?(?![a-z0-9])`, "gi");
const SECRET_KEY = new RegExp(String.raw`^(?:[\w-]{0,40}(?:${TOKEN_NAME}|${PASSWORD_NAME})|(?:set-)?cookies?|(?:proxy-)?authorization)$`, "i");

// Between a name and its value: "=", ":", "=>", {"name": n, "value": v}, a tuple, a line
// break, a table cell, or a few plain words. The name may be in Markdown bold.
const ASSIGN = /(?:\\*["'`]|\*{1,2})?\]?(?:[\s,]{1,20}(?:\\*["'`])?(?:cookie|value|header|is|was)(?:\\*["'`])?){0,3}\s{0,20}(?:=>|->|:=|={1,3}|:\*{0,2})\s{0,40}/iy;
const TUPLE = /\\*["'`]\s{0,20},\s{0,20}(?=\\*["'`])/y;
const CELL = /\s{0,20}\|(?!\|)\s{0,20}/y;
const LOOSE = /(?:\\*["'`])?(?:\s{1,3}(?:cookie|value|header|is|was|of|as)){0,4}\s{1,40}/iy;
const OPEN = /[<({[]{0,3}\s{0,3}(?:(?:\\*["'`])?(?:value|raw)(?:\\*["'`])?\s{0,3}[:=]\s{0,3})?/iy;

// Words that say something about a credential and are not one.
const STATE = /^(?:missing|required|null|none|nil|undefined|empty|invalid|incorrect|wrong|expired|rejected|refused|ignored|dropped|failed|not|no|is|was|are|be|it|unset|set|true|false|yes|hidden|blank|optional|unknown|unchanged|changed|reset|sent|ok|valid|accepted|redacted|removed|omitted|absent|present|given|provided|supplied|and|or|but|the|a|an|by|in|on|to|if|when|then|for|with|without|from|see|string|text|value|field|param|parameter|argument|must|too|n\/a|x+|\*+|\.+|-+|user(?:name)?|login|email|name|id|proxy_url|user_agent)$/i;
const stateOnly = (v) => /^(?:must be|too) [\w ]+$/i.test(v) || v.split(/\s+/).every((w) => !w || STATE.test(w.replace(/[.,;:!?)\]}>]+$/, "")) || new RegExp(`^${NAMED.source}$`, "i").test(w));
// $PASSWORD, ${TOKEN} and $password stand for a value; $ecret99x is one.
const placeholder = (v) => /^(?:\$[{(]|%[sd]$|\{\{|<[a-zA-Z _-]*>?$|\$[A-Z_][A-Z0-9_]*\W*$)/.test(v) || (v[0] === "$" && SECRET_KEY.test(v.slice(1)));
// Made by a machine: long, or shorter with a digit in it, or a base32 seed.
const machine = (v) => v.length >= 20 || (v.length >= 8 && /\d/.test(v)) || /^[A-Z2-7]{16,}$/.test(v);

function at(re, text, i) {
  re.lastIndex = i;
  return re.exec(text)?.[0].length ?? -1;
}

/** Where the value that starts at `i` begins and ends, quotes left out. A quote inside a
 *  quoted value carries more backslashes than the quote that opened it. */
function valueAt(text, i) {
  const open = /(\\*)(["'`])/y;
  open.lastIndex = i;
  const q = open.exec(text);
  const from = q ? open.lastIndex : i;
  if (q) {
    const depth = q[1].length;
    const next = new RegExp(String.raw`(\\*)${q[2]}|\n`, "g");
    next.lastIndex = from;
    for (let m; (m = next.exec(text)); ) {
      if (m[0] === "\n") break;
      if (m[1].length % (2 * depth + 2) !== 2 * depth + 1) return { from, to: Math.max(from, next.lastIndex - 1 - Math.min(depth, m[1].length)), quoted: true };
    }
  }
  const run = /\S*/y;
  run.lastIndex = from;
  let v = run.exec(text)[0];
  // The next field, or the end of what the value sits in, is not part of it.
  const end = v.search(/[&,;](?:\\*["'`])?[\w.-]{1,40}(?:\\*["'`])?(?:=|:)|\\*["'`](?=[\])},;:\s]|$)|\\+[nrt]/);
  if (end >= 0) v = v.slice(0, end);
  return { from, to: from + v.replace(/[,;.)\]}>"'`\\]+$/, "").length, quoted: false };
}

/** Values that follow a credential's name. */
function stripNamed(text, count) {
  let out = "", done = 0;
  NAMED.lastIndex = 0;
  for (let m; (m = NAMED.exec(text)); ) {
    const password = !m[1];
    const after = NAMED.lastIndex;
    let kind = "assign";
    let len = at(ASSIGN, text, after);
    if (len < 0) { kind = "tuple"; len = at(TUPLE, text, after); }
    if (len < 0) { kind = "cell"; len = at(CELL, text, after); }
    if (len < 0) { kind = /(?:^|\s)--?[\w-]{0,40}$/.test(text.slice(Math.max(0, m.index - 42), m.index)) ? "flag" : "loose"; len = at(LOOSE, text, after); }
    if (len < 0) continue;
    // "pass: 12, fail: 0" is a test result.
    if (/^pass$/i.test(m[0]) && /^\W*\d{0,5}\b/.test(text.slice(after + len, after + len + 8)) && !/^\W*\d*[a-z]/i.test(text.slice(after + len, after + len + 8))) continue;
    let i = after + len;
    // A seed is often shown in groups of four.
    const seed = /^(?:totp|2fa|mfa|otp|secret)/i.test(m[0]) ? /^[\\"'`]{0,4}(?:(?:[a-z2-7]{4}[ -]){7}|(?:[a-z2-7]{4}[ -]){3})[a-z2-7]{4}\b/i.exec(text.slice(i, i + 90)) : null;
    if (seed && /\d/.test(seed[0])) {
      out += text.slice(done, i) + GONE; done = NAMED.lastIndex = i + seed[0].length; count(1);
      continue;
    }
    if (text.startsWith(GONE, i)) continue;
    if (kind !== "loose" && text[i] !== "<") i += Math.max(0, at(OPEN, text, i));
    else if (kind !== "loose" && !placeholder(text.slice(i, i + 60).split(/[\s,;"']/)[0])) i += 1;
    const { from, to, quoted } = valueAt(text, i);
    const v = text.slice(from, to);
    if (!v || v.includes(GONE) || placeholder(v) || stateOnly(v)) continue;
    const query = /[?&][\w-]{0,40}$/.test(text.slice(Math.max(0, m.index - 42), m.index));
    const newline = !quoted && /\n\s*$/.test(text.slice(after, from));
    let hit;
    if (kind === "loose") hit = /^[0-9a-f]{16,}$/i.test(v) || (/^[\w~+=-]{16,}$/.test(v) && /\d/.test(v) && /[a-z]/i.test(v)) || (password && /^(?=\S*\d)(?=\S*[a-z])\S{6,}$/i.test(v));
    else if (!password) hit = machine(v) || (query && v.length >= 4 && /\d/.test(v));
    // The cell beside "password" is often its description.
    else if (kind === "cell") hit = /\d/.test(v) && v.length >= 3;
    else hit = (quoted || v.length >= 3) && !(newline && (/^\W+$/.test(v) || text[to] === ":"));
    if (!hit) continue;
    out += text.slice(done, from) + GONE;
    done = NAMED.lastIndex = to;
    count(1);
  }
  return out + text.slice(done);
}

// ── Shapes ───────────────────────────────────────────────────────────────────
const METHOD = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i;
// "email:me@x.example" is an address with a label in front of it.
const LABEL = /^(?:.*[^a-z])?(?:mailto|e?-?mail|to|from|cc|bcc|contact|account|by|author|support|reply|sip|npm|git|ssh|https?)$/i;
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|json|py|go|rb|rs|java|php|kt|vue|sh|md|html?|css|ya?ml|log|txt)$/i;
const DOTTED = String.raw`(?:(?:[\w-]{1,63}\.){1,8}[\w-]{1,63}|localhost)`;
const HOST = String.raw`(?:[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}:\d{2,5}(?!\d)|(?:[\w-]{1,63}\.){1,8}[a-z]{2,24}(?![\w-])|\d{1,3}(?:\.\d{1,3}){3}(?!\d)|localhost\b)`;
const isPort = (s) => /^\d{1,5}(?:[/?#]|$)/.test(s);
// A 40-hex value that says it is a hash or an id. Without a word in front, a commit and an X
// auth_token look the same, so an unnamed one goes. So does one beside a credential's name
// ("auth_token id ..."), and one longer than any common hash.
const BESIDE_NAME = new RegExp(String.raw`(?:(?:${TOKEN_NAME})(?:[^a-z0-9]{1,5}[a-z0-9-]{1,10})?|(?:session|cookie)[^a-z0-9]{0,3}ids?)[^a-z0-9]{0,6}$`, "i");
const HASH_LABEL = /(?:(?<![a-z])(?:commit|show|checkout|sha-?\d{0,3}|hash|digest|checksum|rev(?:ision)?|ref|head|tree|parent|blob|object|merged?|etag|at|(?:[a-z]{1,30}[_-])?ids?)s?\\*["'`]?\s{0,3}[:=@#(/]{0,2}\s{0,3}\[?\\*["'`]?|@)$/i;

const SHAPES = [
  // Cookie: a=b; c=d
  [/\b((?:set-)?cookies?(?:\\*["'`])?\s{0,3}[:=\s]\s{0,3}(?:\\*["'`])?)((?:[\w.$!-]{1,100}=(?:"[^"\n]*"|[^\s;"'`\\]*)(?:;\s{0,3})?)(?:[\w.$!-]{1,100}(?:=(?:"[^"\n]*"|[^\s;"'`\\]*))?(?:;\s{0,3}|(?=[\s"'`\\]|$)))*)/gi,
    (_m, before) => before + GONE],
  // Authorization: x, then Bearer x and Basic x anywhere
  [/\b(authorization(?:\\*["'`])?\s{0,3}[:=]\s{0,3}(?:\\*["'`])?(?:(?:bearer|basic|token|apikey)\s{1,3})?)([\w%.~+/=|-]{8,})/gi,
    (m, before, v) => (STATE.test(v) || /^(?:bearer|basic)$/i.test(v) ? m : before + GONE)],
  [/\b((?:bearer|basic)\s{1,3}(?:\\*["'`])?)([\w%.~+/=|-]{8,})/gi, (m, before, v) => (machine(v) ? before + GONE : m)],
  // curl -u user:pass
  [/((?:^|\s)(?:-u|-U|--user|--proxy-user)(?:[\s=]{1,3}(?:\\*["'`])?|\\*["'`]))((?<=["'`])[^"'`\n]{1,1000}|[^\s"'`]{1,1000})/g,
    (m, before, v) => (/^[^:]+:./.test(v) && !placeholder(v.slice(v.indexOf(":") + 1)) && !/^\d+:\d+$/.test(v) ? before + GONE : m)],
  // scheme://user:pass@host, where the password may hold a "/" or a "?"
  [/((?<![a-z0-9+.-])[a-z][a-z0-9+.-]{1,20}:\/\/)((?:(?![a-z][a-z0-9+.-]{1,20}:\/\/)[^\s"'`])+)/gi, (m, scheme, rest) => {
    const authority = rest.split(/[/?#\\]/, 1)[0];
    let end = authority.lastIndexOf("@");
    const user = /^([^\s/:@?#]{1,200}):(.*)$/.exec(rest);
    if (user && !(isPort(user[2]) && /\.|^localhost$/.test(user[1]))) {
      const later = [...rest.slice(0, 2000).matchAll(/@(?=[\w-]{1,63}(?:\.[\w-]{1,63}){0,8}(:\d{2,5})?(?:[/?#),.;\]]|$))/g)].filter((x) => end < 0 || x[1]);
      if (later.length) end = Math.max(end, later.at(-1).index);
    }
    const login = rest.slice(0, Math.max(0, end));
    return !login || login === "git" || login === GONE ? m : `${scheme}${GONE}${rest.slice(end)}`;
  }],
  // user:pass@host, with or without a port
  [new RegExp(String.raw`(?<![\w.%+-])([\w.%+-]{1,200}):([^\s"'\x60]{1,1000})@(?=${HOST})`, "gi"), (m, user, pass, i, all) => {
    const inUrl = /[a-z][a-z0-9+.-]{1,20}:\/\/[^\s"'`]{0,400}$/i.test(all.slice(Math.max(0, i - 420), i));
    const port = /^[\w.-]{1,300}:\d/.test(all.slice(i + m.length, i + m.length + 310));
    // "host:443/path?q=a@b" is an address, "12:30@b" a time, "bob:12345@host:port" a login.
    const address = isPort(pass) && (/[/?#]/.test(pass) || (/^\d+$/.test(user) && !port));
    return (LABEL.test(user) && !port) || pass.includes(GONE) || pass[0] === "/" || address || (inUrl && !port) ? m : `${GONE}@`;
  }],
  // host:port:user:pass. "john.doe:12345:host:port" fits it too, so there both go.
  [new RegExp(String.raw`(?<![\w.-])(${DOTTED}):(\d{2,5}):([^\s:@"'\x60\[]{1,200}):([^\s"'\x60]{1,1000})`, "gi"), (m, host, port, user, pass) => {
    if (SOURCE_FILE.test(host) || (METHOD.test(user) && pass[0] === "/") || !(/[a-z]/i.test(user) || /^(?=.*[a-z]).{6,}/i.test(pass))) return m;
    return new RegExp(`^${DOTTED}$`, "i").test(user) && isPort(pass) ? GONE : `${host}:${port}:${GONE}`;
  }],
  // user:pass:host:port
  [new RegExp(String.raw`(?<![\w.%+-])([\w.%+-]{1,200}):([^\s:@"'\x60/\[]{1,300}):(?=${DOTTED}:\d{2,5}(?!\d))`, "gi"),
    (m, user, pass) => (METHOD.test(user) || SOURCE_FILE.test(user) || /^\d+:\d+$/.test(`${user}:${pass}`) || /^E[A-Z]{4,}$/.test(pass) ? m : `${GONE}:`)],
  // A JWT, this API's own keys and signing secrets, a TOTP seed, an X session value
  [/(?<![\w-])eyJ[\w-]{5,}(?:\.[\w-]*){1,4}/g, () => GONE],
  [/\b(?:twitterapis-[a-z0-9]{16,}|whsec_[\w-]{8,})/gi, () => GONE],
  [/(?<![\w-])(?=[A-Z2-7]*[2-7])(?=[A-Z2-7]*[A-Z])[A-Z2-7]{16,}(?![\w-])/g, () => GONE],
  [/(?<![0-9a-z])[0-9a-f]{40,}(?![0-9a-z])/gi, (m, i, all) => {
    const before = all.slice(Math.max(0, i - 60), i);
    return m.length <= 64 && !BESIDE_NAME.test(before) && (m.length === 64 || HASH_LABEL.test(before)) ? m : GONE;
  }],
];

function strip(value) {
  let removed = 0;
  let text = stripNamed(value, (n) => { removed += n; });
  for (const [re, to] of SHAPES) {
    text = text.replace(re, (...a) => { const r = to(...a); if (r !== a[0]) removed++; return r; });
  }
  return { text, removed };
}

// %3A and \u003a hide a separator. Each pass undoes one layer.
function decode(text) {
  for (let i = 0; i < 5; i++) {
    const next = text.replace(/(?:%|\\u00)(0[9ad]|[2-7][0-9a-f])/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
    if (next === text) break;
    text = next;
  }
  return text;
}

/** The text without the values that look like credentials, and how many were taken out. */
export function stripSecrets(value) {
  const plain = strip(String(value));
  const open = decode(plain.text);
  if (open === plain.text) return plain;
  // The encoded text is kept as it was when decoding it shows nothing.
  const hidden = strip(open);
  return hidden.removed ? { text: hidden.text, removed: plain.removed + hidden.removed } : plain;
}

/** Strings and keys anywhere in a value, and whatever is held under a credential's name. */
function stripDeep(value, count, key = "") {
  if (SECRET_KEY.test(key) && value !== null && value !== undefined && typeof value !== "boolean" && value !== "" && value !== GONE) {
    if (typeof value === "string" && stateOnly(value)) return value;
    count(1);
    return GONE;
  }
  const clean = (text) => { const r = stripSecrets(text); count(r.removed); return r.text; };
  if (typeof value === "string") return clean(value);
  if (Array.isArray(value)) return value.map((v, i) => stripDeep(v, count, value.length === 2 && i === 1 && typeof value[0] === "string" ? value[0] : ""));
  if (value && typeof value === "object") {
    const named = typeof value.name === "string" ? value.name : "";
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k), stripDeep(v, count, k === "value" && SECRET_KEY.test(named) ? named : k)]));
  }
  return value;
}

/** A draft with those values taken out. `removed` stays on the draft, so its send can say so. */
export function cleanDraft(draft) {
  let removed = Number(draft.removed) || 0;
  const out = { ...draft };
  for (const k of ["title", "details", "area", "evidence"]) {
    if (out[k] !== undefined) out[k] = stripDeep(out[k], (n) => { removed += n; });
  }
  if (removed) out.removed = removed;
  return out;
}
