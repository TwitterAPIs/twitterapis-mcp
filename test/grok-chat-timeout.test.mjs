#!/usr/bin/env node
// grok-chat-timeout.test.mjs: the one-shot Grok chat waits for its documented ceiling (feedback f2f6d53a).
//
// twitter_grok_chat is buffered and its description says an answer can take up to 90 seconds.
// Under the 30s default the client gave up first. This proves, through the registered handler:
//   1. twitter_grok_chat waits at least 90s (GROK_CHAT_TIMEOUT_MS), not the 30s default;
//   2. its submit, result and config siblings keep the default;
//   3. TWITTERAPIS_TIMEOUT_MS above the budget still raises it, a smaller one cannot lower it;
//   4. a timeout names the submit-and-poll form.
// Run: node test/grok-chat-timeout.test.mjs   (wired into `npm test`)
import assert from "node:assert/strict";
// Namespace import, so against a server.js without the budget this fails on the behaviour, not a missing export.
import * as S from "../src/server.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };
const hangingFetch = (_url, init) => new Promise((_resolve, reject) => {
  init.signal.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; reject(e); }, { once: true });
});
async function recordDelays(fn) {
  const real = globalThis.setTimeout;
  const delays = [];
  globalThis.setTimeout = (cb, ms, ...rest) => { delays.push(ms); return real(cb, 5, ...rest); };
  try { return { result: await fn(), delays }; } finally { globalThis.setTimeout = real; }
}
const textOf = (r) => (r?.content || []).map((c) => c.text).join("");
const { createServer, DEFAULT_TIMEOUT_MS } = S;
const BUDGET = S.GROK_CHAT_TIMEOUT_MS ?? 120000;

const tools = createServer({ apiKey: "k", fetchImpl: hangingFetch, retryDelaysMs: [] }).server._registeredTools;

// 1 + 4.
{
  const { result, delays } = await recordDelays(() => tools.twitter_grok_chat.handler({ message: "q" }, {}));
  assert.equal(result.isError, true);
  const max = Math.max(...delays);
  assert.ok(max >= 90000, `twitter_grok_chat timed out at ${max}ms, below its documented 90s (default ${DEFAULT_TIMEOUT_MS}ms)`);
  assert.equal(max, BUDGET);
  assert.match(textOf(result), /twitter_grok_chat_submit/);
  ok(`twitter_grok_chat waits ${max}ms and a timeout points at submit-and-poll`);
}

// 2.
{
  let checked = 0;
  for (const [name, args] of [["twitter_grok_chat_submit", { message: "q" }], ["twitter_grok_chat_result", { job_id: "j" }], ["twitter_grok_config", {}]]) {
    if (!tools[name]) continue;
    checked++;
    const r = await recordDelays(() => tools[name].handler(args, {}));
    assert.equal(Math.max(...r.delays), DEFAULT_TIMEOUT_MS, `${name} did not keep the default: ${r.delays}`);
    assert.doesNotMatch(textOf(r.result), /do not hold one connection open/);
  }
  assert.ok(checked >= 2, `expected the Grok sibling tools to be registered, found ${checked}`);
  ok(`${checked} Grok sibling tools keep the ${DEFAULT_TIMEOUT_MS}ms default`);
}

// 3.
{
  const big = createServer({ apiKey: "k", timeoutMs: 200000, fetchImpl: hangingFetch, retryDelaysMs: [] }).server._registeredTools;
  assert.equal(Math.max(...(await recordDelays(() => big.twitter_grok_chat.handler({ message: "q" }, {}))).delays), 200000);
  const small = createServer({ apiKey: "k", timeoutMs: 1000, fetchImpl: hangingFetch, retryDelaysMs: [] }).server._registeredTools;
  assert.equal(Math.max(...(await recordDelays(() => small.twitter_grok_chat.handler({ message: "q" }, {}))).delays), BUDGET);
  ok("a larger TWITTERAPIS_TIMEOUT_MS raises the Grok budget; a smaller one cannot lower it");
}

console.log(`\ngrok-chat-timeout: ${n} passed`);
