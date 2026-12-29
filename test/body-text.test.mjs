// body-text.test.mjs: the text a customer sends or saves, and the session it acts as,
// travel in the request body. A URL ends up in access logs along the way.
import assert from "node:assert/strict";
import { createServer } from "../src/server.js";
import { TOOLS } from "../src/tools.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };
const API = "https://api.test";

async function sent(name, args, opts = {}) {
  let got;
  const s = createServer({ apiKey: "test-key", baseUrl: API, fetchImpl: async (url, init) => { got = { url: String(url), init }; return new Response('{"ok":true}'); }, ...opts });
  const r = await s.server._registeredTools[name].handler(args, {});
  assert.ok(got, `${name} sent nothing: ${r.content[0].text}`);
  return got;
}

const TEXT = "private words & plans?";
const SESSION = { auth_token: "fake-session-value", ct0: "fake-ct0-value", user_agent: "Fake/1.0", proxy_url: "http://someone:fakepass@proxy.example:8080" };
const CASES = {
  twitter_dm_send: ["/twitter/dm/send", { recipient_id: "1899999999999999999", text: TEXT }],
  twitter_create_tweet: ["/twitter/tweet/create", { text: TEXT, reply_to: "1899999999999999998", quote: "1899999999999999997", media_ids: "1,2" }],
  twitter_draft_create: ["/twitter/draft/create", { text: TEXT, reply_to: "1899999999999999998", quote: "1899999999999999997", media_ids: "1,2" }],
  twitter_draft_edit: ["/twitter/draft/edit", { id: "1899999999999999996", text: TEXT, reply_to: "1899999999999999998", quote: "1899999999999999997", media_ids: "1,2" }],
  twitter_scheduled_create: ["/twitter/scheduled/create", { text: TEXT, execute_at: 1829752200, reply_to: "1899999999999999998", quote: "1899999999999999997", media_ids: "1,2" }],
  twitter_list_create: ["/twitter/list/create", { name: TEXT, description: "private notes", is_private: "true" }],
  twitter_article_update_title: ["/twitter/article/update_title", { id: "QXJ0aWNsZToxMjM=", title: TEXT }],
  twitter_article_publish: ["/twitter/article/publish", { id: "QXJ0aWNsZToxMjM=", audience: "Everyone", reply_control: "Everyone", caption: TEXT }],
  twitter_community_request_join: ["/twitter/community/request_join", { community_id: "1493446837214187523" }],
};

for (const [name, [path, args]] of Object.entries(CASES)) {
  const { url, init } = await sent(name, { ...args, ...SESSION });
  assert.equal(url, `${API}${path}`, `${name}: something is in the URL`);
  assert.equal(init.method, "POST");
  assert.equal(init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(init.body), { ...args, ...SESSION }, name);
  // Every argument the tool takes is covered here, so a new one cannot slip into a URL.
  assert.deepEqual(Object.keys(TOOLS.find((t) => t.name === name).shape).sort(), Object.keys({ ...args, ...SESSION }).sort(), name);
}
ok(`${Object.keys(CASES).length} write tools carry every field in the body and nothing in the URL`);

{
  // The sweep: a write either sends a body, or takes nothing but ids, handles, post URLs and
  // fixed choices. A new argument on a write that sends a query string fails here until it
  // is looked at.
  const NOT_TEXT = new Set(["id", "url", "user_id", "username", "list_id", "community_id", "media_id", "media_category", "lifecycle", "tweet_id", ...Object.keys(SESSION)]);
  const left = TOOLS.filter((t) => t.write && !t.jsonBody).flatMap((t) => Object.keys(t.shape).filter((a) => !NOT_TEXT.has(a)).map((a) => `${t.name}.${a}`));
  assert.deepEqual(left, [], "a write sends text in its URL");
  ok("no write tool sends text a person wrote in its URL");
}

for (const [name, [, args]] of Object.entries(CASES)) {
  const { init } = await sent(name, { ...args, proxy_url: SESSION.proxy_url });
  assert.equal(JSON.parse(init.body).proxy_url, SESSION.proxy_url, `${name} dropped a proxy sent without a session`);
}
ok("a proxy given without a session still reaches the API");

{
  // A client that fills every optional field sends "" for the ones it has nothing for. In a
  // query string those were left out, so they are left out of the body too.
  const id = "QXJ0aWNsZToxMjM=";
  assert.deepEqual(JSON.parse((await sent("twitter_article_publish", { id, audience: "", reply_control: "", caption: "hi" })).init.body), { id, caption: "hi" });
  assert.deepEqual(JSON.parse((await sent("twitter_dm_send", { recipient_id: "1", text: TEXT, ...SESSION, user_agent: "" })).init.body), { recipient_id: "1", text: TEXT, auth_token: SESSION.auth_token, ct0: SESSION.ct0, proxy_url: SESSION.proxy_url });
  for (const [name, [, args]] of Object.entries(CASES)) {
    const blank = Object.fromEntries(Object.keys({ ...args, ...SESSION }).map((k) => [k, ""]));
    assert.deepEqual(JSON.parse((await sent(name, blank)).init.body), {}, name);
  }
  // Not on a tool that always sent a body: there "" can mean "empty this field".
  assert.deepEqual(JSON.parse((await sent("twitter_update_profile", { description: "" })).init.body), { description: "" });
  ok("blank values are left out of the body of the tools that used to send a query string, and only there");
}

for (const [name, [, args]] of Object.entries(CASES)) {
  const { url, init } = await sent(name, { ...args, ...SESSION }, { inlineCredentials: false });
  for (const v of Object.values(SESSION)) assert.ok(!`${url}${init.body}${JSON.stringify(init.headers)}`.includes(v), `${name} sent a session value`);
  assert.deepEqual(JSON.parse(init.body), args);
}
ok("a server that takes no per-call session sends none");

// Whatever a tool does with the rest of its arguments, a session value is never in a URL.
let checked = 0;
for (const t of TOOLS.filter((x) => "auth_token" in x.shape || "proxy_url" in x.shape)) {
  let url;
  const probe = createServer({ apiKey: "k", baseUrl: API, fetchImpl: async (u) => { url = String(u); return new Response("{}"); } });
  await probe.callEndpoint(t.path, { ...SESSION }, t.method ?? "GET", Boolean(t.jsonBody), []);
  assert.ok(url, t.name);
  for (const v of ["fake-session-value", "fake-ct0-value", "fakepass", "Fake/1.0", "auth_token", "ct0", "proxy_url"]) assert.ok(!decodeURIComponent(url).includes(v), `${t.name}: ${v} is in the URL`);
  checked++;
}
assert.ok(checked > 40);
ok(`no tool puts a session value in a URL (${checked} tools)`);
console.log(`\nbody-text: ${n} checks passed`);
