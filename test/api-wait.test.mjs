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
      const [status, body, retryAfter] = answers[Math.min(sent.length, answers.length - 1)];
      sent.push({ url: String(url), method: init.method, at: clock.now });
      clock.now += took;
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: retryAfter ? { "Retry-After": String(retryAfter) } : {} });
    },
    ...extra,
  });
  const call = (name, args, ctx = {}) => s.server._registeredTools[name].handler(args, ctx);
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
{
  // Total time, waits and requests together, stays under the call's own 30 second timeout.
  for (const [wait, took] of [[5, 100], [8, 100], [10, 100], [11, 100], [4, 6000], [1, 14_000], [9, 9000]]) {
    const t = rig([noCapacity(wait)], { took });
    const start = t.clock.now;
    await t.call(...READ);
    const waited = t.slept.reduce((a, b) => a + b, 0);
    assert.ok(waited + took <= 30_000 - 15_000 + took, `wait ${wait}s, ${took}ms answers: slept ${waited}ms`);
    assert.ok(t.sent.at(-1).at - start <= 15_000, "the last request leaves with half of the call's time in hand");
  }
  const long = rig([noCapacity(30), good], { timeoutMs: 120_000 });
  assert.equal((await long.call(...READ)).isError, true, "a raised timeout never makes one call hold on for a minute");
  assert.equal(long.sent.length, 1);
  const raised = rig([noCapacity(20), good], { timeoutMs: 120_000 });
  assert.ok(!(await raised.call(...READ)).isError);
  const lowered = rig([noCapacity(5), good], { timeoutMs: 8000 });
  assert.equal((await lowered.call(...READ)).isError, true);
  assert.equal(lowered.sent.length, 1);
  ok("one deadline covers every wait and request, and stays under the call's own timeout");
}
{
  // A request sent after a wait gets only the time that is left.
  const real = createServer({
    apiKey: "k", baseUrl: "https://api.test", timeoutMs: 6000,
    sleepImpl: async () => {},
    fetchImpl: (() => { let i = 0; return (_u, init) => i++ === 0
      ? Promise.resolve(new Response(JSON.stringify(noCapacity(1)[1]), { status: 503 }))
      : new Promise((_r, rej) => init.signal.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))); })(),
  });
  const t0 = Date.now();
  const r = await real.server._registeredTools.twitter_user_info.handler({ username: "x" }, {});
  assert.match(textOf(r), /timed out after [45]\d\d\dms/);
  assert.ok(Date.now() - t0 < 6000);
  ok("a request sent after a wait is stopped at the total deadline");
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
  const s = createServer({ apiKey: "k", baseUrl: "https://api.test", fetchImpl: async () => { sent++; return new Response(JSON.stringify(noCapacity(9)[1]), { status: 503 }); } });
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
  const late = rig([noCapacity(9), html, good]);
  await late.call(...READ);
  assert.ok(late.clock.now - 1_000_000 <= 27_000);
  assert.equal(late.sent.length, 2, "an 8 second pause no longer fits after a 9 second wait");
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
console.log(`\napi-wait: ${n} checks passed`);
