// Checks on a call's arguments, made before anything is sent.
//
// The SDK validates types and drops any argument a tool does not list, so a misspelled
// name used to be ignored in silence and the answer read as if it had been honoured. And
// most ids and handles are plain strings in the schema, so garbage cost a round trip to
// be refused. This module refuses only what the API is certain to refuse or ignore:
//   - an argument name the tool does not take
//   - a call with none of an either-or pair (both together stay allowed: the API reads one)
//   - a value of the wrong shape in the ONE argument of a group the API would read
// Anything it cannot be sure of is left to the API. Values are never echoed.

import { TOOLS } from "./tools.js";

const blank = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

const everyPart = (re) => (v) => v.split(",").map((p) => p.trim()).filter(Boolean).every((p) => re.test(p));
const whole = (re) => (v) => re.test(v.trim());
const KINDS = {
  id: [whole(/^\d{1,25}$/), "a numeric id"],
  ids: [everyPart(/^\d{1,25}$/), "numeric ids separated by commas"],
  handle: [whole(/^@*[A-Za-z0-9_]{1,15}$/), "an X handle: 1 to 15 letters, digits or underscores"],
  handles: [everyPart(/^@*[A-Za-z0-9_]{1,15}$/), "X handles separated by commas, each 1 to 15 letters, digits or underscores"],
  community: [whole(/^[1-9]\d{4,24}$/), "a numeric community id"],
  // Read first by the API and in more than one form, so its value is the API's to judge.
  any: [() => true, ""],
  // The API reads a post id or a status URL from either argument.
  post: [(v) => /^\d{1,25}$/.test(v.trim()) || /status(?:es)?\/\d{1,25}/.test(v), "a numeric post id or a post URL (https://x.com/<handle>/status/<id>)"],
};

const BY_NAME = {
  user_id: "id", source_user_id: "id", target_user_id: "id", list_id: "id", recipient_id: "id",
  username: "handle", userName: "handle", source_username: "handle", target_username: "handle", handle: "handle", x_user_name: "handle",
  user_ids: "ids", source_user_ids: "ids", target_user_ids: "ids",
  usernames: "handles", source_usernames: "handles", target_usernames: "handles",
  community_id: "community",
};
// Arguments that name the same thing, in the order the API reads them: only the first one
// that is set is read, so only that one is checked.
const SAME_THING = [
  ["user_id", "username"], ["userName", "username"], ["user_ids", "usernames"], ["article_id", "id", "url"],
  ["source_user_id", "source_username"], ["target_user_id", "target_username"],
  ["source_user_ids", "source_usernames"], ["target_user_ids", "target_usernames"],
];
const isPostRef = (t) => /^\/twitter\/(tweet\/|article\/get$)/.test(t.path) && "id" in t.shape && "url" in t.shape;
// The login takes an email address too.
const isLogin = (t) => /\/user_login$/.test(t.path);

/** Tool name -> groups of { argument: kind }, each group in the order the API reads it. */
export const FORMATS = Object.fromEntries(TOOLS.map((t) => {
  const kindOf = (a) => (isPostRef(t) && (a === "id" || a === "url") ? "post" : isPostRef(t) && a === "article_id" ? "any" : isLogin(t) ? undefined : BY_NAME[a]);
  const left = new Set(Object.keys(t.shape).filter(kindOf));
  const groups = [];
  for (const set of SAME_THING) {
    const g = set.filter((a) => left.has(a));
    if (g.length < 2) continue;
    g.forEach((a) => left.delete(a));
    groups.push(g);
  }
  for (const a of left) groups.push([a]);
  return [t.name, groups.map((g) => Object.fromEntries(g.map((a) => [a, kindOf(a)])))];
}).filter(([, groups]) => groups.length));

/** Tool name -> groups of arguments of which at least one is needed. */
export const REQUIRE_ONE = Object.fromEntries(TOOLS.map((t) => {
  const s = t.shape;
  const has = (...names) => names.filter((a) => a in s);
  const groups = [];
  if ("article_id" in s && isPostRef(t)) groups.push(["id", "url", "article_id"]);
  else if (isPostRef(t)) groups.push(["id", "url"]);
  if (has("source_user_id", "target_user_id").length === 2) {
    for (const side of ["source", "target"]) {
      groups.push(has(`${side}_username`, `${side}_user_id`, `${side}_usernames`, `${side}_user_ids`));
    }
  }
  if (has("usernames", "user_ids").length === 2) groups.push(["usernames", "user_ids"]);
  if (has("username", "user_id").length === 2) groups.push(has("username", "user_id", "tweet_id"));
  if (has("username", "userName").length === 2) groups.push(["username", "userName"]);
  if (has("message", "messages").length === 2) groups.push(["message", "messages"]);
  return [t.name, groups];
}).filter(([, groups]) => groups.length));

const orList = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`);

/**
 * Why this call is refused, or null when it may be sent.
 * @param {string} name      tool name
 * @param {string[]} accepted argument names this server offers for the tool
 * @param {object} args      the arguments as the client sent them
 */
export function inputProblem(name, accepted, args) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return null; // the SDK reports it
  const known = new Set(accepted);
  const unknown = Object.keys(args).filter((k) => !known.has(k));
  if (unknown.length) {
    const shown = unknown.slice(0, 5).map((k) => JSON.stringify(k.slice(0, 40))).join(", ");
    return `${name} does not take ${shown}. ${accepted.length ? `It takes: ${accepted.join(", ")}.` : "It takes no arguments."}`;
  }
  for (const group of REQUIRE_ONE[name] || []) {
    if (group.every((a) => blank(args[a]))) return `${name} needs ${orList(group)}.`;
  }
  for (const group of FORMATS[name] || []) {
    const read = Object.keys(group).find((a) => !blank(args[a]));
    if (!read || typeof args[read] !== "string") continue;
    const [valid, what] = KINDS[group[read]];
    if (!valid(args[read])) return `${name}: ${read} is not ${what}.`;
  }
  return null;
}
