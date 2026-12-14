#!/usr/bin/env node
// login-timeout.test.mjs: the password login gets its own call timeout.
//
// The login runs up to 120s on the API's side. Under the 30s default the client
// gave up first, reported a failure, and a retry spent a second real login
// attempt against the customer's X account. This proves, through the registered
// tool handler (the path a client call takes), that:
//   1. twitter_user_login waits at least 130s, not the 30s default;
//   2. every other tool still uses the configured default;
//   3. a later versioned login endpoint (/user_login_v2) gets the same budget;
//   4. TWITTERAPIS_TIMEOUT_MS above the budget still raises it, never lowers it;
//   5. a login timeout says the outcome is unknown, so a blind retry is not the
//      obvious next move.
//
// Timers are not waited out: setTimeout is wrapped to record the requested delay
// and fire after a few ms, and the fake fetch hangs until it is aborted.
//
// Run: node test/login-timeout.test.mjs   (wired into `npm test`)
import assert from "node:assert/strict";
// Namespace import, so against a server.js without the per-tool budget this
// fails on the behaviour (the login's wait), not on a missing export.
import * as S from "../src/server.js";
import { TOOLS } from "../src/tools.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok   ${m}`); };

// A fetch that never answers on its own; it rejects only when its signal aborts.
const hangingFetch = (_url, init) => new Promise((_resolve, reject) => {
  init.signal.addEventListener("abort", () => {
    const e = new Error("aborted");
    e.name = "AbortError";
    reject(e);
  }, { once: true });
});

// Record every delay handed to setTimeout during one call, firing each quickly.
async function recordDelays(fn) {
  const real = globalThis.setTimeout;
  const delays = [];
  globalThis.setTimeout = (cb, ms, ...rest) => { delays.push(ms); return real(cb, 5, ...rest); };
  try {
    const result = await fn();
    return { result, delays };
  } finally {
    globalThis.setTimeout = real;
  }
}

const { createServer, DEFAULT_TIMEOUT_MS } = S;
const LOGIN_TIMEOUT_MS = S.LOGIN_TIMEOUT_MS ?? 150000;
const missing = (name) => () => { throw new Error(`src/server.js exports no ${name}`); };
const callTimeoutFor = S.callTimeoutFor ?? missing("callTimeoutFor");
const isLoginTool = S.isLoginTool ?? missing("isLoginTool");

const textOf = (r) => (r?.content || []).map((c) => c.text).join("");

// 1. The login tool, end to end through its registered handler.
{
  const tools = createServer({ apiKey: "k", fetchImpl: hangingFetch, retryDelaysMs: [] }).server._registeredTools;
  const { result, delays } = await recordDelays(() =>
    tools.twitter_user_login.handler({ username: "someone", password: "pw" }, {}));
  assert.equal(result.isError, true);
  const max = Math.max(...delays);
  assert.ok(max >= 130000, `twitter_user_login timed out at ${max}ms, expected at least 130000ms (the 30s default is ${DEFAULT_TIMEOUT_MS}ms)`);
  assert.notEqual(max, DEFAULT_TIMEOUT_MS);
  assert.match(textOf(result), new RegExp(`timed out after ${LOGIN_TIMEOUT_MS}ms`));
  ok(`twitter_user_login waits ${max}ms, not the ${DEFAULT_TIMEOUT_MS}ms default`);

  // 5. The timeout result names the unknown outcome and the cost of a retry.
  assert.match(textOf(result), /may still have completed/);
  assert.match(textOf(result), /twitter_customer_session_status/);
  ok("a login timeout says the login may have completed and points at the status read");

  // 2. A read and another write keep the default.
  for (const [name, args] of [["twitter_user_info", { username: "someone" }], ["twitter_customer_session", { auth_token: "a", ct0: "b" }]]) {
    const r = await recordDelays(() => tools[name].handler(args, {}));
    assert.ok(r.delays.includes(DEFAULT_TIMEOUT_MS), `${name} did not use the ${DEFAULT_TIMEOUT_MS}ms default: ${r.delays}`);
    assert.ok(Math.max(...r.delays) === DEFAULT_TIMEOUT_MS, `${name} waited longer than the default: ${r.delays}`);
    assert.doesNotMatch(textOf(r.result), /may still have completed/);
  }
  ok("twitter_user_info and twitter_customer_session keep the 30000ms default and no login hint");
}

// 2 (catalog-wide). Only login endpoints carry a budget.
{
  const login = TOOLS.filter(isLoginTool).map((t) => t.name);
  assert.ok(login.includes("twitter_user_login"), `login tools found: ${login}`);
  // The one-shot Grok chat carries its own budget (test/grok-chat-timeout.test.mjs).
  const others = TOOLS.filter((t) => !isLoginTool(t) && t.path !== "/twitter/grok/chat" && callTimeoutFor(t) !== undefined).map((t) => t.name);
  assert.deepEqual(others, [], "a tool other than login and the one-shot Grok chat picked up a per-tool timeout");
  for (const name of login) assert.ok(callTimeoutFor(TOOLS.find((t) => t.name === name)) >= 130000);
  ok(`of ${TOOLS.length} tools, only the login tools (${login.join(", ")}) and the one-shot Grok chat carry a per-tool timeout`);
}

// 3. A versioned login endpoint is recognised by path, with no name list to update.
{
  assert.ok(callTimeoutFor({ name: "twitter_user_login_v2", path: "/twitter/user/user_login_v2" }) >= 130000);
  assert.equal(callTimeoutFor({ name: "twitter_user_info", path: "/twitter/user/info" }), undefined);
  assert.equal(callTimeoutFor({ name: "x", path: "/twitter/user/user_login/extra" }), undefined);
  ok("a /user_login_v2 path gets the login budget; unrelated paths do not");
}

// 4. A configured timeout above the budget still wins; one below it cannot lower it.
{
  const big = createServer({ apiKey: "k", timeoutMs: 200000, fetchImpl: hangingFetch, retryDelaysMs: [] }).server._registeredTools;
  const r = await recordDelays(() => big.twitter_user_login.handler({ username: "u", password: "p" }, {}));
  assert.equal(Math.max(...r.delays), 200000);
  const small = createServer({ apiKey: "k", timeoutMs: 1000, fetchImpl: hangingFetch, retryDelaysMs: [] }).server._registeredTools;
  const r2 = await recordDelays(() => small.twitter_user_login.handler({ username: "u", password: "p" }, {}));
  assert.equal(Math.max(...r2.delays), LOGIN_TIMEOUT_MS);
  ok("TWITTERAPIS_TIMEOUT_MS above 150s raises the login timeout; a smaller one cannot lower it");
}

console.log(`\nlogin-timeout: ${n} passed`);
