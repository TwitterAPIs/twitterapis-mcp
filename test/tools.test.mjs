// Unit tests for the tool catalog + query builder. No network, no SDK server.
import { TOOLS, buildQuery, resolvePathParams, MissingPathParamError } from "../src/tools.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) { pass++; } else { fail++; console.error("  FAIL:", name); } };

const reads = TOOLS.filter((t) => !t.write);
const writes = TOOLS.filter((t) => t.write);

// Catalog shape (full parity: reads + writes).
//
// THESE THREE WERE RED ON MAIN FOR TWELVE DAYS. twitter_users_by_ids and
// twitter_media_status were merged on 2026-07-31 (49 tools, 35 reads) and these
// constants were left at the pre-merge 47/33. Because prepublishOnly runs
// `npm test`, that made the package UNPUBLISHABLE: the release everyone was
// waiting on would have failed at its first step, and the reason was never the
// npm credential. Nothing caught it because GitHub Actions is permanently off
// and nobody ran the suite locally after the merge.
//
// Keep the exact counts, they are what catches an accidentally DELETED tool,
// which no other gate here would notice. Bump them deliberately in the same
// commit that adds or removes a tool.
// Bumped 75 -> 76 on 2026-08-16 with twitter_user_status (GET /user/status), per
// the rule directly above: bump deliberately, in the same commit as the tool.
// Bumped 80 -> 86 on 2026-08-16 with the five community reads
// (twitter_community_info / _members / _moderators / _tweets / _memberships) and
// twitter_tweet_quotes, all GET reads, so writes are unchanged at 31.
// Bumped 86 -> 91 on 2026-08-17 with the X List operation family: two reads
// (twitter_list_tweets, twitter_list_timeline) and three writes
// (twitter_list_add_member, twitter_list_remove_member, twitter_list_create).
// Bumped 94 -> 95 on 2026-08-28 fixing the generator-drift: PR #39 added
// twitter_customer_session_status (GET, read) by hand-editing src/tools.js
// directly instead of going through scripts/tools.overrides.mjs, so this
// constant was never bumped and the generator never learned the endpoint
// existed. Backfilled into the override + refreshed the vendored spec so the
// tool is generated again, not hand-maintained; writes unchanged at 34.
// Bumped 95 -> 96 on 2026-08-31 with twitter_monitor_webhook_redrive (POST,
// write), which replays deliveries that dead-lettered while a customer endpoint
// was down. Writes 34 -> 35, reads unchanged at 61, so the MCP catalog is now at
// exact parity with the API: 96 endpoints, 61 reads and 35 writes.
// Bumped 96 -> 98 on 2026-09-04 with twitter_feedback_send (POST /feedback, a
// write with a local draft queue) and twitter_feedback_get (GET /feedback/{id},
// a read): 98 endpoints, 62 reads and 36 writes, still exact parity.
// Bumped 98 -> 99 on 2026-09-05 with twitter_feedback_list (GET /feedback), which
// the API shipped after 0.9.7 and which no tool covered: 99 endpoints, 63 reads
// and 36 writes, still exact parity.
// Bumped 99 -> 106 on 2026-09-13 with the seven compose tools (#123): five writes
// (draft create/edit/delete, scheduled create/delete) and two reads (draft/list,
// scheduled/list). The API had shipped them dark behind two env flags, verified
// them end to end against a real customer session, then published them and removed
// the flags. 106 endpoints, 65 reads and 41 writes, still exact parity.
// Bumped 106 -> 107 on 2026-09-13 with twitter_update_profile (#105), the one of
// the three profile writes that had been called end to end through the running
// service. Its two siblings stayed UNPUBLISHED because they need a real image
// upload, so their upstream host was an inference from update_profile's capture
// rather than an observation.
//
// Bumped 107 -> 109 later the same day (#142) with twitter_update_avatar and
// twitter_update_banner. The inference is now an OBSERVATION: both were called
// against a live account, both SUCCESS envelopes are captured in the API repo,
// and each write was confirmed applied by reading the profile back through
// GraphQL UserByScreenName. PROFILE_WRITES_ENABLED is deleted from the API
// entirely, so the note below about an unadvertised-but-reachable route no
// longer describes anything: there is no flag left to turn off, and all three
// paths are published on every surface.
//
// The note is kept rather than deleted because the SHAPE it records is the
// reusable part: UNPUBLISHED IS NOT THE SAME AS UNREACHABLE. A route absent
// from every published surface is still served by the router, so a caller who
// guesses the URL reaches it, and "we have not documented it" is not a control.
// An adversarial review of the 0.11.1 release caught exactly that gap. Whenever
// this package claims exact parity, the claim is about what is ADVERTISED; ask
// separately what the router still answers.
// 109 endpoints, 65 reads and 44 writes, still exact parity.
// 2026-10-01 (#45): twitter_user_about_batch, a read. 110 endpoints, 66 reads, 44 writes.
// 2026-10-01 (#45 parts 2-3): follow batch + audience summary, two reads. 112, 68, 44.
// 2026-10-15: twitter_tweet_replies_complete, one read. 113, 69, 44.
// 2026-10-20 (#206, backend #667): twitter_creator_commentary_video, a read, and
// twitter_community_join / twitter_community_leave, two writes. 116, 70, 46.
// 2026-11-05: twitter_pin_tweet and twitter_unpin_tweet, two writes. 120, 71, 49.
// 2026-11-20: twitter_trend_story, one read (trends/story). 121, 72, 49.
// 2026-12-26: twitter_community_memberships retired, one read. 120, 71, 49.
// 2026-12-29: twitter_community_request_join, one write. 121, 71, 50.
const EXPECTED_TOOLS = 121;
const EXPECTED_READS = 71;
const EXPECTED_WRITES = 50;
check(`${EXPECTED_TOOLS} tools (got ${TOOLS.length})`, TOOLS.length === EXPECTED_TOOLS);
check(`${EXPECTED_READS} reads (got ${reads.length})`, reads.length === EXPECTED_READS);
check(`${EXPECTED_WRITES} writes (got ${writes.length})`, writes.length === EXPECTED_WRITES);
// Arithmetic invariant, independent of the three constants above: every tool is
// either a read or a write. A partition that does not add up means `write` is
// missing or misspelled on some tool, which the three counts alone can miss when
// two errors cancel out.
check(
  `reads + writes == total (${reads.length} + ${writes.length} == ${TOOLS.length})`,
  reads.length + writes.length === TOOLS.length,
);
check("names unique", new Set(TOOLS.map((t) => t.name)).size === TOOLS.length);
// Path is NOT globally unique: the monitor/webhook family serves more than one
// HTTP method on the same REST path (POST update + DELETE remove both target
// /twitter/monitor/{id}), so the catalog's true routing key is (method, path).
check("(method, path) unique", new Set(TOOLS.map((t) => `${t.method || "GET"} ${t.path}`)).size === TOOLS.length);
check("all names twitter_*", TOOLS.every((t) => /^twitter_[a-z0-9_]+$/.test(t.name)));
check("all paths /twitter/* or /account/* or /oapi/x_user_stream/* or /feedback*", TOOLS.every((t) => t.path.startsWith("/twitter/") || t.path.startsWith("/account/") || t.path.startsWith("/oapi/x_user_stream/") || t.path === "/feedback" || t.path.startsWith("/feedback/")));
check("all have a real description", TOOLS.every((t) => typeof t.description === "string" && t.description.length > 20));
check("all have an object shape", TOOLS.every((t) => t.shape && typeof t.shape === "object" && !Array.isArray(t.shape)));

// Method discipline: reads are GET (no method or "GET"); writes are POST or
// DELETE (a DELETE mutates account state just as much as a POST write does).
check("reads have no POST/DELETE method", reads.every((t) => !t.method || t.method === "GET"));
check("writes are POST or DELETE", writes.every((t) => t.method === "POST" || t.method === "DELETE"));
check("only writes carry write:true", TOOLS.every((t) => Boolean(t.write) === (t.method === "POST" || t.method === "DELETE")));
// A tool whose path carries a {name} template must list it in pathParams, and
// nothing else may claim pathParams (it is meaningless without a template).
check("pathParams match {name} templates in path", TOOLS.every((t) => {
  const templated = [...(t.path.matchAll(/\{([^}]+)\}/g) || [])].map((m) => m[1]);
  const declared = t.pathParams || [];
  return JSON.stringify([...templated].sort()) === JSON.stringify([...declared].sort());
}));

// Previously-walled endpoints are now first-class tools: media/upload (base64
// image in a JSON body), customer/session and user_login (session bootstrap, JSON
// body). Each reads a JSON request body, so it sets jsonBody:true and is a POST
// write. dm/send is also live (below).
//
// Fixed 2026-08-16: the 5 monitor/webhook write tools below were shipped with
// jsonBody unset (defaulting to false, query-string args), but their backend
// handlers (createMonitorRoute, updateMonitorRoute, createWebhookRoute,
// addUserToMonitorTweetRoute, removeUserToMonitorTweetRoute) all read ONLY
// `await c.req.json()` with no query-string fallback -- unlike most write
// endpoints, which go through resolveBodyParam's dual-mode query-or-body
// resolution. Every call to any of these 5 tools failed with a 400 "Provide
// `handle`/`url`/... in the JSON body" error, live-reproduced against
// production before this fix (products/twitterapis-backend, monitor.ts /
// webhook.ts / the x_user_stream compat module).
const JSON_BODY_WRITES = [
  "twitter_feedback_send", // POST /feedback reads a JSON body (2026-09-04)
  "twitter_media_upload", "twitter_customer_session", "twitter_user_login", "twitter_article_update_content",
  "twitter_monitor_create", "twitter_monitor_update", "twitter_monitor_webhook_create",
  "twitter_x_user_stream_add_user", "twitter_x_user_stream_remove_user",
  // Added 2026-08-31 with the redrive tool. Its handler reads max_age_hours and
  // limit from the body only, so without jsonBody every call would go out as a
  // query string and 400, the same live failure the five tools above hit.
  "twitter_monitor_webhook_redrive",
  // Added 2026-09-13 (#105). The backend's route-body-modes.json classifies
  // updateProfileRoute "json-only", so body-mode-parity refuses the build unless
  // the tool sets jsonBody. That classification is CONSERVATIVE rather than
  // exact: the handler reads every field as `body.X ?? c.req.query("X")`, so a
  // query string would work too, but it uses a raw c.req.query() instead of the
  // param-compat helpers the classifier recognises. The error is in the safe
  // direction, since it forces the mode that always works.
  "twitter_update_profile",
  // Added 2026-09-13 (#142). Both are classified "json-only" in the backend's
  // route-body-modes.json like their update_profile sibling, but for these two
  // the classification is EXACT rather than conservative: the shared imageWrite
  // handler reads c.req.json() and nothing else, with no query fallback at all.
  // A query string genuinely cannot work here, so jsonBody is load-bearing
  // rather than merely safe.
  "twitter_update_avatar",
  "twitter_update_banner",
  // parseGrokChatRequest reads messages only from a parsed body
  // (Array.isArray(body.messages)), so the query string drops it silently.
  "twitter_grok_chat",
  "twitter_grok_chat_submit",
  // Their routes read the query or the body. The body is used because the text is
  // private or not yet public, and a URL ends up in access logs (body-text.test.mjs).
  "twitter_dm_send", "twitter_create_tweet", "twitter_draft_create", "twitter_draft_edit",
  "twitter_scheduled_create",
  "twitter_list_create", "twitter_article_update_title", "twitter_article_publish",
  "twitter_community_request_join",
];
check("json-body writes present: POST + write + jsonBody", JSON_BODY_WRITES.every((n) => {
  const t = TOOLS.find((x) => x.name === n);
  return t && t.method === "POST" && t.write === true && t.jsonBody === true;
}));
check("only the json-body tools set jsonBody", TOOLS.every((t) => !t.jsonBody || JSON_BODY_WRITES.includes(t.name)));
// New read tools (account/billing + trends) are read-only; account reads live on
// the un-prefixed /account/* path (billing proxy), not under /twitter/.
const NEW_READS = ["twitter_trends", "twitter_trends_locations", "twitter_account_me", "twitter_account_payments"];
check("new read tools present and read-only", NEW_READS.every((n) => { const t = TOOLS.find((x) => x.name === n); return t && !t.write; }));
check("account tools use /account/* path", ["twitter_account_me", "twitter_account_payments"].every((n) => TOOLS.find((t) => t.name === n)?.path.startsWith("/account/")));
check("dm_send present and is a write", TOOLS.find((t) => t.name === "twitter_dm_send")?.method === "POST" && TOOLS.find((t) => t.name === "twitter_dm_send")?.write === true);

// The destructive (reversing) writes are flagged for client warnings.
const DESTRUCTIVE = ["twitter_delete_tweet", "twitter_unfavorite_tweet", "twitter_unretweet", "twitter_unbookmark_tweet", "twitter_unfollow_user", "twitter_article_unpublish", "twitter_article_delete", "twitter_monitor_delete", "twitter_monitor_webhook_delete", "twitter_list_remove_member"];
check("destructive writes flagged", DESTRUCTIVE.every((n) => TOOLS.find((t) => t.name === n)?.destructive === true));

// The X List family (task #2251): two reads that look like two spellings of one
// capability and are not, plus three session-backed writes. The two reads must
// stay DIFFERENT in their parameter sets, which is the only thing that separates
// them: list/tweets is search-backed so it carries since/until/include_replies,
// list/timeline is X's native feed so it carries none of the three. A future
// edit that "harmonises" them would silently make one answer the other's
// question, so the difference is pinned here rather than left to prose.
check("list read family present and read-only", ["twitter_list_members", "twitter_list_tweets", "twitter_list_timeline"].every((n) => {
  const t = TOOLS.find((x) => x.name === n);
  return t && !t.write && !t.method;
}));
check("list/tweets is the filterable (search-backed) feed", (() => {
  const t = TOOLS.find((x) => x.name === "twitter_list_tweets");
  return t && ["list_id", "since", "until", "include_replies", "count", "cursor"].every((a) => a in t.shape);
})());
check("list/timeline takes NO search filters, only list_id + paging (+ the shared projection args and the paid_promotion response filter every tweet-list read carries)", (() => {
  const t = TOOLS.find((x) => x.name === "twitter_list_timeline");
  return t && JSON.stringify(Object.keys(t.shape)) === JSON.stringify(["list_id", "count", "cursor", "fields", "compact", "paid_promotion"]);
})());
check("list writes are POST writes on the customer's own session (inline creds exposed)", ["twitter_list_add_member", "twitter_list_remove_member", "twitter_list_create"].every((n) => {
  const t = TOOLS.find((x) => x.name === n);
  return t && t.method === "POST" && t.write === true && Boolean(t.jsonBody) === (n === "twitter_list_create") && t.shape.auth_token && t.shape.ct0;
}));
// Community join/leave (#206): POST writes on the customer's own session, the
// backend reads community_id query-or-body (route-body-modes "either"), and
// leave is the destructive half of the pair.
check("community join/leave are POST writes on the customer's own session (inline creds exposed, community_id only)", ["twitter_community_join", "twitter_community_leave"].every((n) => {
  const t = TOOLS.find((x) => x.name === n);
  return t && t.method === "POST" && t.write === true && !t.jsonBody && t.shape.auth_token && t.shape.ct0
    && JSON.stringify(Object.keys(t.shape)) === JSON.stringify(["community_id", "auth_token", "ct0", "proxy_url", "user_agent"])
    && Boolean(t.destructive) === (n === "twitter_community_leave");
}));
check("creator/commentary_video is a GET read: query required, product Top|Latest, count 1..20, no session args", (() => {
  const t = TOOLS.find((x) => x.name === "twitter_creator_commentary_video");
  if (!t || t.write || t.method || t.headerArgs) return false;
  const s = t.shape;
  return !s.query.isOptional() && s.query.safeParse("").success === false
    && s.product.safeParse("Latest").success && !s.product.safeParse("Media").success
    && s.count.safeParse(20).success && !s.count.safeParse(21).success
    && s.min_views.safeParse(0).success && !s.min_views.safeParse(-1).success;
})());

// Registry row 16282: the count maximum on every tool that takes a shared
// pagination group equals the clamp its backend route applies. Each of these
// routes clamps count to 1..100 before the upstream call (backend origin/main,
// scraper/src/...): twitter/advanced-search.ts buildSearchVariables (search,
// mentions); twitter/search-list.ts clampCount (user/search, list/members);
// twitter/user-extra.ts userMedia, userAffiliates; twitter/user-tweets.ts
// effectiveTweetCount (tweets, tweets_and_replies); twitter/parity.ts userLikes;
// twitter/user-connections.ts userConnections (followers, following, *_v2,
// verified_followers); twitter/tweet-engagement.ts fetchRetweetersPage;
// twitter/home-timeline-payload.ts buildHomeTimelineVariables;
// server/routes/customer-private.ts clampCount (followers_you_know, bookmarks,
// bookmark_search). A schema max above 100 tells an agent a count the API
// silently cuts; this pin fails if a group's max drifts back up.
const COUNT_MAX_100 = [
  "twitter_advanced_search", "twitter_user_mentions",
  "twitter_user_search", "twitter_list_members",
  "twitter_user_media", "twitter_user_affiliates",
  "twitter_user_tweets", "twitter_user_tweets_and_replies", "twitter_user_likes",
  "twitter_user_followers", "twitter_user_followers_v2", "twitter_user_following",
  "twitter_user_following_v2", "twitter_user_verified_followers",
  "twitter_tweet_retweeters", "twitter_home_timeline",
  "twitter_followers_you_know", "twitter_bookmarks", "twitter_bookmark_search",
];
for (const n of COUNT_MAX_100) {
  const c = TOOLS.find((x) => x.name === n)?.shape?.count;
  check(`${n} count max equals the backend clamp (100)`, Boolean(c)
    && c.safeParse(100).success && !c.safeParse(101).success && c.safeParse(1).success
    && !/capped at 200/.test(c.description ?? "")
    && !/(capped|max(imum)?) (at |of )?(?!100\b)\d{3}/i.test(c.description ?? ""));
}

// Monitoring family (task #14/#488): the first tools in this catalog that carry
// a REST path parameter (/monitor/{id}, /webhook/{id}, /webhook/{id}/test) and
// the first that serve more than one HTTP method on the very same path
// (/monitor/{id} is POST to update, DELETE to remove; /monitor and /webhook are
// each GET to list, POST to create).
const MONITORING = [
  "twitter_monitor_create", "twitter_monitor_list", "twitter_monitor_update",
  "twitter_monitor_delete", "twitter_monitor_health", "twitter_monitor_deliveries",
  "twitter_monitor_webhook_create", "twitter_monitor_webhook_list",
  "twitter_monitor_webhook_delete", "twitter_monitor_webhook_test",
];
check("all monitoring tools present", MONITORING.every((n) => TOOLS.some((t) => t.name === n)));
check("monitor DELETE tool present and is a real DELETE write", (() => {
  const t = TOOLS.find((x) => x.name === "twitter_monitor_delete");
  return t && t.method === "DELETE" && t.write === true && t.destructive === true;
})());
check("webhook DELETE tool present and is a real DELETE write", (() => {
  const t = TOOLS.find((x) => x.name === "twitter_monitor_webhook_delete");
  return t && t.method === "DELETE" && t.write === true && t.destructive === true;
})());
check("monitor update (POST) and monitor delete (DELETE) share one REST path but differ in method", (() => {
  const upd = TOOLS.find((x) => x.name === "twitter_monitor_update");
  const del = TOOLS.find((x) => x.name === "twitter_monitor_delete");
  return upd && del && upd.path === del.path && upd.method === "POST" && del.method === "DELETE";
})());
check("path-templated tools carry a matching pathParams entry", (() => {
  const templated = TOOLS.filter((t) => t.name === "twitter_monitor_update" || t.name === "twitter_monitor_delete" || t.name === "twitter_monitor_health" || t.name === "twitter_monitor_webhook_delete" || t.name === "twitter_monitor_webhook_test");
  return templated.length === 5 && templated.every((t) => Array.isArray(t.pathParams) && t.pathParams.includes("id") && t.shape.id);
})());

// Spot-check that the key new tools landed.
const EXPECTED_NEW = [
  "twitter_user_about", "twitter_user_affiliates", "twitter_check_follow_relationship",
  "twitter_user_tweets_complete", "twitter_user_likes", "twitter_followers_you_know",
  "twitter_home_timeline", "twitter_bookmarks", "twitter_bookmark_search",
  "twitter_dm_list", "twitter_dm_conversation",
  "twitter_create_tweet", "twitter_delete_tweet", "twitter_favorite_tweet",
  "twitter_retweet", "twitter_bookmark_tweet", "twitter_follow_user",
];
check("all expected new tools present", EXPECTED_NEW.every((n) => TOOLS.some((t) => t.name === n)));

check("required-arg tools declare a required field", ["twitter_advanced_search", "twitter_user_search", "twitter_user_info", "twitter_user_info_by_id", "twitter_list_members", "twitter_user_mentions", "twitter_create_tweet", "twitter_follow_user", "twitter_dm_conversation"].every((n) => {
  const t = TOOLS.find((x) => x.name === n);
  return t && Object.keys(t.shape).length > 0;
}));

// Query builder
check("buildQuery drops empty/null/undefined", buildQuery({ a: "", b: null, c: undefined, d: "x" }) === "d=x");
check("buildQuery url-encodes spaces", buildQuery({ query: "AI agents" }) === "query=AI+agents");
check("buildQuery encodes operators", buildQuery({ query: "from:openai min_faves:100" }).includes("from%3Aopenai"));
check("buildQuery empty object -> ''", buildQuery({}) === "");
check("buildQuery null arg -> ''", buildQuery(null) === "");
check("buildQuery keeps count + cursor", (() => { const q = buildQuery({ username: "x", count: 20, cursor: "abc" }); return q.includes("username=x") && q.includes("count=20") && q.includes("cursor=abc"); })());
check("buildQuery keeps tweet text for writes", buildQuery({ text: "gm world", reply_to: "123" }) === "text=gm+world&reply_to=123");
// count is zod .positive() upstream so 0 never reaches buildQuery; the builder itself
// keeps any non-empty stringified value (it is a dumb stringifier, not a validator).
check("buildQuery stringifies numeric 0 as count=0", buildQuery({ count: 0 }) === "count=0");

// Path-param substitution (backs the monitor/webhook {id} tools).
check("resolvePathParams substitutes {id} and strips it from args", (() => {
  const { path, args } = resolvePathParams("/twitter/monitor/{id}", ["id"], { id: "abc-123", status: "paused" });
  return path === "/twitter/monitor/abc-123" && !("id" in args) && args.status === "paused";
})());
check("resolvePathParams URL-encodes the substituted value", (() => {
  const { path } = resolvePathParams("/twitter/webhook/{id}", ["id"], { id: "a b/c" });
  return path === "/twitter/webhook/a%20b%2Fc";
})());
check("resolvePathParams with no pathParams is a no-op passthrough", (() => {
  const { path, args } = resolvePathParams("/twitter/monitor", [], { handle: "elonmusk" });
  return path === "/twitter/monitor" && args.handle === "elonmusk";
})());
check("resolvePathParams throws MissingPathParamError on a missing value", (() => {
  try {
    resolvePathParams("/twitter/monitor/{id}", ["id"], {});
    return false;
  } catch (e) {
    return e instanceof MissingPathParamError && e.paramName === "id";
  }
})());
check("resolvePathParams throws on an empty-string value too", (() => {
  try {
    resolvePathParams("/twitter/monitor/{id}", ["id"], { id: "" });
    return false;
  } catch (e) {
    return e instanceof MissingPathParamError;
  }
})());

// twitter_user_tweets_complete is cursor-paged and truncating. These guard the
// exact drift shipped in 0.5.0: no cursor arg, and a "default 800" that the
// backend had already dropped to 200. Verified live 2026-07-20.
// Every assertion below is crash-safe (optional chaining + "" fallbacks) so each
// one fails by ASSERTION against the pre-fix catalog rather than throwing and
// aborting the run before the later checks get to speak.
const COMPLETE = TOOLS.find((t) => t.name === "twitter_user_tweets_complete");
const C_DESC = COMPLETE?.description ?? "";
const C_MAX = COMPLETE?.shape?.max?.description ?? "";
check("tweets_complete exposes a cursor arg (resume path)", !!COMPLETE?.shape?.cursor);
check("tweets_complete cursor is optional (omitted on first call)", COMPLETE?.shape?.cursor?.isOptional?.() === true);
// NB: JSON.stringify on a zod schema does NOT expose .describe() text, so this
// must read the description strings directly or it silently passes forever.
check("tweets_complete no longer claims the removed 800 default", !/default 800/i.test(C_MAX + " " + C_DESC));
check("tweets_complete documents the real 200 default", /default(?:s to)? 200\b/i.test(C_MAX));
check("tweets_complete documents max as a minimum, not a cap", /minimum target/i.test(C_MAX));
check("tweets_complete documents next_cursor as the completion signal", /next_cursor/i.test(C_DESC) && /not count/i.test(C_DESC));
check("tweets_complete warns the response can be truncated", /truncat/i.test(C_DESC));
check("tweets_complete documents flat per-call billing", /per CALL/i.test(C_DESC));
check("no tool promises a full history in one call", !TOOLS.some((t) => /full back-catalogue in one call|near-complete/i.test(t.description || "")));

// The server instructions ask for a rare-term control before an "ignored
// parameter" report: a generic query on a score-ordered sort returns the global
// listing, which reads exactly like a dropped parameter and is not one.
// Checked on the exported value the server actually sends, not on a source
// file, so moving the text between files cannot fool it.
const { INSTRUCTIONS: INDEX_SRC } = await import("../src/server.js");
check("instructions ask for a distinctive-value control before an ignored-parameter report", /re-run the call with a distinctive value that could only match if the parameter was honoured/.test(INDEX_SRC));
check("instructions say to retitle the report by what the control showed", /title it that way and say what the control showed/.test(INDEX_SRC));

// Async Grok (live 2026-11-04). submit takes the body grok/chat takes, because the
// API parses both with one function; result is a key-scoped read with no session.
const GROK = TOOLS.find((t) => t.name === "twitter_grok_chat");
const GROK_SUBMIT = TOOLS.find((t) => t.name === "twitter_grok_chat_submit");
const GROK_RESULT = TOOLS.find((t) => t.name === "twitter_grok_chat_result");
check("grok submit is POST /twitter/grok/chat/submit", GROK_SUBMIT?.path === "/twitter/grok/chat/submit" && GROK_SUBMIT?.method === "POST");
check("grok submit takes exactly the grok chat arguments", JSON.stringify(Object.keys(GROK_SUBMIT?.shape || {})) === JSON.stringify(Object.keys(GROK?.shape || {})));
check("grok result is a GET read taking job_id and fields only", GROK_RESULT?.path === "/twitter/grok/chat/result" && !GROK_RESULT?.write && !GROK_RESULT?.method
  && JSON.stringify(Object.keys(GROK_RESULT?.shape || {})) === JSON.stringify(["job_id", "fields"]));
check("grok result requires job_id", GROK_RESULT?.shape?.job_id?.isOptional?.() === false);
check("both grok job calls are free and name the single delivery charge", [GROK_SUBMIT, GROK_RESULT].every((t) => /Cost: Free per call\./.test(t?.description || "") && /\$0\.004 Grok chat price is charged once/.test(t?.description || "")));
for (const t of [GROK, GROK_SUBMIT]) {
  check(`${t?.name} messages is a real array of turns`, t?.shape?.messages?.safeParse?.([{ role: "user", content: "hi" }]).success === true);
  check(`${t?.name} messages refuses a JSON-encoded string`, t?.shape?.messages?.safeParse?.("[]").success === false);
}
{
  const { createServer, hintFor } = await import("../src/server.js");
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url: String(url), init }); return new Response('{"job_id":"j","status":"pending"}', { status: 202 }); };
  const tools = createServer({ apiKey: "k", fetchImpl, retryDelaysMs: [] }).server._registeredTools;
  const turns = [{ role: "user", content: "first" }, { role: "assistant", content: "second" }, { role: "user", content: "third" }];
  const res = await tools.twitter_grok_chat_submit.handler({ messages: turns, mode: "fast" }, {});
  const body = JSON.parse(sent[0]?.init?.body || "{}");
  check("grok submit sends messages as an array in the JSON body, not the URL", sent.length === 1 && !sent[0].url.includes("?") && JSON.stringify(body.messages) === JSON.stringify(turns));
  check("a 202 pending job comes back as a result, not an error", !res?.isError && /pending/.test(res?.content?.[0]?.text || ""));
  check("an unknown grok job gets its own 404 hint", /job_id/.test(hintFor(404, "/twitter/grok/chat/result")));
}

// Every pinned spec path has to exist in the snapshot, or a refresh or a parity
// run dies on it. grok/config was pinned for its price: it has to stay free without the pin.
{
  const { LEAD_PATHS } = await import("../scripts/openapi-lead.mjs");
  const { readFileSync } = await import("node:fs");
  const snap = JSON.parse(readFileSync(new URL("./openapi.snapshot.json", import.meta.url), "utf8"));
  check("every LEAD_PATHS entry is in the snapshot", LEAD_PATHS.every((p) => snap.paths[p]));
  check("the snapshot keeps grok/config free", snap.paths["/grok/config"]?.get?.["x-cost-usd"] === 0);
}

console.log(`tools.test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
