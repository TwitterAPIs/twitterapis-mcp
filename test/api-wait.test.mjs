// api-wait.test.mjs: a read the API answers with "wait N seconds" is waited for and sent
// again when the wait fits in the time the call has, and handed over at once when it does
// not. A write, an empty balance and a cancelled call are never waited for.
// The bodies below are the shapes the API sends. The clock and the sleep are fakes.
import assert from "node:assert/strict";
import { createServer } from "../src/server.js";
import { TOOLS } from "../src/tools.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };

const noCapacity = (s) => [503, { error: "no_capacity", message: "Read capacity is temporarily unavailable. Retry after the given delay.", retry_after_seconds: s }, s];
const perMinute = (s) => [429, { error: "rate_limited", message: `Rate limit exceeded (120 requests/min per API key). Retry after ${s}s.`, retry_after_seconds: s, limit_per_minute: 120 }, s];
const concurrent = (s) => [429, { error: "rate_limited", message: `Too many concurrent requests for this API key (limit 20 in flight). Retry after ${s}s.`, retry_after_seconds: s, limit_concurrent: 20 }, s];
const share = (s) => [429, { error: "search_fair_share", message: "Search capacity is shared fairly while it is busy, and this key is over its share right now. Retry after the given delay; this response is not billed.", retry_after_seconds: s }, s];
const unpaid = [429, { error: "rate_limited", message: "Your credit balance is empty or too low for this call. Top up to continue, or retry after 1s.", retry_after_seconds: 1, limit_per_minute: 60, top_up_url: "https://www.twitterapis.com/dashboard/buy-credits" }, 1];
const good = [200, { user: { id: "1" } }];

/** A server on a fake clock: every answer takes `took` ms, every sleep moves the clock. */
function rig(answers, { took = 100, ...extra } = {}) {
  const clock = { now: 1_000_000 };
  const sent = [], slept = [];
  const s = createServer({
    apiKey: "k", baseUrl: "https://api.test",
    nowImpl: () => clock.now,
    sleepImpl: async (ms) => { slept.push(ms); clock.now += ms; },
    fetchImpl: async (url, init) => {
      const [status, body, retryAfter, ownTime] = answers[Math.min(sent.length, answers.length - 1)];
      sent.push({ url: String(url), method: init.method, at: clock.now, limit });
      const ms = ownTime ?? took;
      if (ms > limit) { clock.now += limit; throw Object.assign(new Error("aborted"), { name: "AbortError" }); }
      clock.now += ms;
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: retryAfter ? { "Retry-After": String(retryAfter) } : {} });
    },
    ...extra,
  });
  // The only timer the server sets itself is the request's limit, so the fake answers know it.
  let limit = Infinity;
  const call = async (name, args, ctx = {}) => {
    const real = globalThis.setTimeout;
    globalThis.setTimeout = (_fn, ms) => { limit = ms; return 0; };
    try { return await s.server._registeredTools[name].handler(args, ctx); } finally { globalThis.setTimeout = real; }
  };
  return { call, sent, slept, clock };
}
const textOf = (r) => r.content.map((c) => c.text).join("\n");
const READ = ["twitter_user_info", { username: "x" }];

for (const [label, shape] of [["no_capacity", noCapacity], ["per-minute", perMinute], ["concurrent", concurrent], ["fair share", share]]) {
  const t = rig([shape(5), good]);
  const r = await t.call(...READ);
  assert.ok(!r.isError, `${label}: ${textOf(r)}`);
  assert.equal(t.sent.length, 2, label);
  assert.equal(t.slept.length, 1, label);
  assert.ok(t.slept[0] >= 5000 && t.slept[0] <= 6000, `${label}: slept ${t.slept[0]}ms for a 5 second wait`);
}
ok("a read told to wait 5 seconds waits them, never less, and returns the answer");

{
  const seen = new Set();
  for (let i = 0; i < 40; i++) { const t = rig([noCapacity(5), good]); await t.call(...READ); seen.add(t.slept[0]); }
  assert.ok(seen.size > 5, "every client would come back in the same instant");
  ok("the wait is spread, so calls refused together do not return together");
}
{
  const t = rig([noCapacity(3)]);
  const r = await t.call(...READ);
  assert.equal(t.sent.length, 3);
  assert.equal(r.isError, true);
  assert.match(textOf(r), /Wait 3 seconds before retrying/);
  ok("at most two retries, then the refusal and its wait are handed over");
}
{
  const t = rig([noCapacity(45), good]);
  const r = await t.call(...READ);
  assert.equal(t.sent.length, 1);
  assert.deepEqual(t.slept, []);
  const line = textOf(r).split("\n")[0];
  assert.match(line, /Wait 45 seconds before retrying/);
  assert.match(line, /not charged/);
  for (const shape of [perMinute(60), share(60)]) assert.match(textOf(await rig([shape]).call(...READ)), /Wait 60 seconds.*not charged/);
  ok("a wait longer than the time left is not waited for: the seconds and the free call are said at once");
}
const total = (t) => t.clock.now - 1_000_000;
const slow = (ms) => [...good, undefined, ms];
{
  // Total time, waits and requests together, stays inside the call's own 30 second timeout,
  // and a request sent after a wait still has the 20 seconds an ordinary read can need.
  for (const [wait, took] of [[5, 100], [8, 100], [10, 100], [11, 100], [4, 5000], [1, 14_000], [9, 9000]]) {
    const t = rig([noCapacity(wait)], { took });
    await t.call(...READ);
    assert.ok(total(t) <= 30_000, `wait ${wait}s, ${took}ms answers: ${total(t)}ms`);
    assert.ok(t.sent.at(-1).at - 1_000_000 <= 10_000, "the last request leaves with 20 seconds in hand");
  }
  const lowered = rig([noCapacity(1), good], { timeoutMs: 8000 });
  assert.equal((await lowered.call(...READ)).isError, true);
  assert.equal(lowered.sent.length, 1);
  ok("one deadline covers every wait and request, and is the call's own timeout");
}
{
  // An answer that takes 18 seconds arrives after a wait, or there was no wait.
  for (let wait = 1; wait <= 12; wait++) {
    const t = rig([noCapacity(wait), slow(18_000)]);
    const said = textOf(await t.call(...READ));
    assert.doesNotMatch(said, /timed out/, `a ${wait} second wait cut an 18 second answer off`);
    if (t.sent.length === 1) assert.match(said, new RegExp(`HTTP 503.*Wait ${wait} second`));
  }
  ok("a slow answer after a wait is not cut off");
}
for (const [name, args] of [
  ["twitter_advanced_search", { query: "x" }], ["twitter_user_search", { query: "x" }], ["twitter_tweet_quotes", { id: "20" }],
  ["twitter_user_mentions", { username: "x" }], ["twitter_list_tweets", { list_id: "1" }], ["twitter_creator_commentary_video", { username: "x" }],
  ["twitter_bookmark_search", { query: "x" }], ["twitter_user_tweets_complete", { username: "x" }], ["twitter_tweet_replies_complete", { id: "20" }],
  ["twitter_audience_summary", { username: "x" }], ["twitter_user_about_batch", { usernames: "x,y" }], ["twitter_check_follow_relationship_batch", { source: "x", targets: "y" }],
  ["twitter_dm_list", {}], ["twitter_bookmarks", {}], ["twitter_user_info_by_id", { user_id: "20" }],
]) {
  const t = rig([noCapacity(2), slow(26_900)]);
  const r = await t.call(name, args);
  assert.equal(t.sent.length, 1, `${name} waited, and has too little time left for its answer`);
  assert.match(textOf(r), /HTTP 503.*Wait 2 seconds before retrying/);
  // With a longer timeout there is room, and the answer has all of what is left.
  const long = rig([noCapacity(2), slow(39_000)], { timeoutMs: 60_000 });
  assert.ok(!(await long.call(name, args)).isError, name);
  assert.equal(long.sent.length, 2, name);
}
ok("a search, a many-page read and a read as the account wait only when their whole answer still fits");
{
  const long = rig([noCapacity(30), slow(60_000)], { timeoutMs: 120_000 });
  assert.ok(!(await long.call(...READ)).isError, "a raised timeout was cut to 45 seconds");
  assert.ok(long.sent[1].limit > 80_000);
  const held = rig([noCapacity(60), good], { timeoutMs: 120_000 });
  assert.equal((await held.call(...READ)).isError, true, "one call holds on for a minute before it asks again");
  assert.equal(held.sent.length, 1);
  ok("a raised timeout keeps its length after a wait; no wait ends later than 45 seconds");
}
{
  const t = rig([noCapacity(5), slow(29_000)]);
  const said = textOf(await t.call(...READ));
  assert.match(said, /timed out after 2[34]\d\d\dms/);
  assert.match(said, /HTTP 503 no_capacity/, "the timeout hides why the call was late");
  assert.match(said, /waited [56] seconds/);
  assert.doesNotMatch(textOf(await rig([slow(31_000)]).call(...READ)), /waited|no_capacity/);
  ok("a timeout after a wait names the refusal that came first");
}
{
  const t = rig([noCapacity(1), good], { retryDelaysMs: [] });
  const r = await t.call(...READ);
  assert.equal(r.isError, true);
  assert.equal(t.sent.length, 1);
  assert.deepEqual(t.slept, []);
  assert.match(textOf(r), /Wait 1 second/);
  ok("retryDelaysMs: [] switches the waits off with the restart retries");
}
for (const [name, args] of [["twitter_create_tweet", { text: "hi" }], ["twitter_dm_send", { recipient_id: "1", text: "hi" }], ["twitter_favorite_tweet", { id: "20" }], ["twitter_monitor_delete", { id: "m1" }], ["twitter_community_request_join", { community_id: "12345" }], ["twitter_grok_chat", { message: "hi" }]]) {
  assert.ok(TOOLS.find((t) => t.name === name).method !== "GET");
  for (const a of [noCapacity(1), perMinute(1), concurrent(1)]) {
    const t = rig([a, good]);
    assert.equal((await t.call(name, args)).isError, true);
    assert.equal(t.sent.length, 1, `${name} was sent twice`);
    assert.deepEqual(t.slept, []);
  }
}
ok("a write is never waited for or sent again");
for (const [label, a] of [
  ["402", [402, { error: "insufficient_credits", message: "Top up.", top_up_url: "https://www.twitterapis.com/dashboard/buy-credits" }, 1]],
  ["429 for an empty balance", unpaid],
  ["429 for a used-up plan", [429, { error: "plan_limit_reached", message: "Plan used up.", retry_after_seconds: 1 }, 1]],
  ["429 for a used-up quota", [429, { error: "rate_limited", reason: "quota_exhausted", retry_after_seconds: 1 }, 1]],
  ["429 without a wait", [429, { error: "rate_limited", message: "Upstream throttled or blocked this request." }]],
  ["503 without a wait", [503, { error: "no_capacity" }]],
  ["another 503", [503, { error: "upstream_unavailable", retry_after_seconds: 1 }, 1]],
  ["502 with a wait", [502, { error: "error", retry_after_seconds: 2 }, 2]],
]) {
  const t = rig([a, good]);
  const r = await t.call(...READ);
  assert.equal(r.isError, true, label);
  assert.equal(t.sent.length, 1, `${label} was retried`);
}
assert.equal((await rig([unpaid]).call(...READ)).structuredContent?.needs, "credits");
ok("no credit, a used-up plan, a refusal without a wait and other failures are not retried");
{
  // The answer already says whether it was charged; nothing is claimed where it does not.
  assert.doesNotMatch(textOf(await rig([[429, { error: "rate_limited" }, 60]]).call(...READ)), /not charged/);
  assert.doesNotMatch(textOf(await rig([[503, "<p>busy</p>", 60]]).call(...READ)), /not charged/);
  ok("a refusal that does not come from the API's own limits claims nothing about the charge");
}
{
  // Real timers: a cancel in the middle of a wait ends the call at once.
  let sent = 0;
  const s = createServer({ apiKey: "k", baseUrl: "https://api.test", fetchImpl: async () => { sent++; return new Response(JSON.stringify(noCapacity(5)[1]), { status: 503 }); } });
  const ac = new AbortController();
  const t0 = Date.now();
  const p = s.server._registeredTools.twitter_user_info.handler({ username: "x" }, { signal: ac.signal });
  setTimeout(() => ac.abort(), 30);
  const r = await p;
  assert.ok(Date.now() - t0 < 4000, "the cancel did not end the wait");
  assert.match(textOf(r), /cancelled by the caller/);
  assert.equal(sent, 1);
  ok("a cancel stops the wait at once and nothing more is sent");
}
{
  // A restart page and a refusal in one call share the two retries and the deadline.
  const html = [502, "<html>502 Bad Gateway</html>"];
  const t = rig([html, noCapacity(2), html, good]);
  assert.equal((await t.call(...READ)).isError, true);
  assert.equal(t.sent.length, 3);
  const late = rig([noCapacity(5), html, good]);
  await late.call(...READ);
  assert.ok(total(late) <= 30_000);
  assert.equal(late.sent.length, 2, "an 8 second pause no longer fits after a 5 second wait");
  ok("gateway retries and waits count together");
}
{
  // Time spent queued for a place counts too.
  const clock = { now: 0 };
  let release;
  let sent = 0;
  const s = createServer({
    apiKey: "k", baseUrl: "https://api.test", maxInFlight: 1, nowImpl: () => clock.now, sleepImpl: async (ms) => { clock.now += ms; },
    fetchImpl: () => (sent++ === 0 ? new Promise((r) => { release = () => r(new Response("{}")); }) : Promise.resolve(new Response(JSON.stringify(noCapacity(5)[1]), { status: 503 }))),
  }).server._registeredTools.twitter_user_info;
  const first = s.handler({ username: "a" }, {});
  const second = s.handler({ username: "b" }, {});
  await new Promise((r) => setTimeout(r, 5));
  clock.now += 20_000;
  release();
  await first;
  assert.equal((await second).isError, true);
  assert.equal(sent, 2, "a call that queued for 20 seconds still waited");
  ok("time spent waiting for a place is part of the same deadline");
}
{
  // One place, two calls. The first is told to wait, and gives its place to the second.
  const waits = [], sent = [], answers = [];
  const clock = { now: 0 };
  const s = createServer({
    apiKey: "k", baseUrl: "https://api.test", maxInFlight: 1, nowImpl: () => clock.now,
    sleepImpl: () => new Promise((r) => waits.push(r)),
    fetchImpl: (url) => { sent.push(new URL(String(url)).searchParams.get("username")); return new Promise((r) => answers.push((a) => r(new Response(JSON.stringify(a[1]), { status: a[0] })))); },
  }).server._registeredTools.twitter_user_info;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const run = (username, signal) => s.handler({ username }, { signal });
  const a = run("a"), b = run("b");
  await tick();
  assert.deepEqual(sent, ["a"]);
  answers.shift()(noCapacity(5));
  await tick();
  assert.deepEqual(sent, ["a", "b"], "a call that only waits kept its place");
  // The wait is over while the place is taken: the call lines up again, first in line.
  const c = run("c");
  waits.shift()();
  await tick();
  assert.deepEqual(sent, ["a", "b"]);
  answers.shift()(good);
  await b; await tick();
  assert.deepEqual(sent, ["a", "b", "a"], "the call that waited went behind a later one");
  answers.shift()(good);
  assert.ok(!(await a).isError);
  await tick(); answers.shift()(good); await c;

  // Cancelled in that line: nothing is sent, and the place count is still right.
  const ac = new AbortController();
  const d = run("d", ac.signal);
  await tick(); answers.shift()(noCapacity(5)); await tick();
  const e = run("e");
  await tick(); waits.shift()(); await tick();
  ac.abort();
  assert.match(textOf(await d), /cancelled by the caller/);
  answers.shift()(good); await e;
  sent.length = 0;
  const f = run("f"), g = run("g");
  await tick();
  assert.deepEqual(sent, ["f"], "a cancelled call gave back a place it no longer had");
  answers.shift()(good); await f; await tick(); answers.shift()(good); await g;

  // Kept out of a place until too little time is left: the refusal, not a cut-off request.
  const h = run("h");
  await tick(); answers.shift()(noCapacity(5)); await tick();
  const i = run("i");
  await tick(); waits.shift()(); clock.now += 15_000; await tick();
  sent.length = 0;
  answers.shift()(good); await i;
  assert.match(textOf(await h), /HTTP 503.*no_capacity/);
  assert.deepEqual(sent, []);
  ok("a call that waits gives up its place, lines up again, and is refused when time ran out");
}
console.log(`\napi-wait: ${n} checks passed`);
