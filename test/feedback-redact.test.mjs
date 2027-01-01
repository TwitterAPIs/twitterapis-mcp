// feedback-redact.test.mjs: a report never keeps or sends a credential, and says so when it
// took one out. Every value below is made up.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFeedbackHandler, queuePath, draftId } from "../src/feedback.js";
import { cleanDraft, stripSecrets } from "../src/redact.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };
const env = { TWITTERAPIS_FEEDBACK_DIR: mkdtempSync(join(tmpdir(), "twapi-redact-")) };
const calls = [];
const tool = createFeedbackHandler({
  callEndpoint: async (path, args) => { calls.push(args); return { content: [{ type: "text", text: '{"id":"srv-1"}' }] }; },
  version: "9.9.9", env,
});
const said = (r) => r.content[0].text;
const file = () => readFileSync(queuePath(env), "utf8");
const drafts = () => JSON.parse(file()).drafts;

const HEX40 = "0123456789abcdef".repeat(3).slice(0, 40);
const HEX160 = "fedcba9876543210".repeat(10);
const KEY = `twitterapis-${"ab12cd34".repeat(6)}`;
// What the results say: what went, and that the reader still checks the draft.
const LOOKS_LIKE = /value\(s\) that look like credentials were removed[^]*[Cc]heck the draft/;
// [text, the part that must be gone, the part that must stay]
const SECRETS = [
  [`called with ${KEY} twice`, KEY, "twice"],
  [`TWITTERAPIS_KEY=${KEY}`, KEY, "TWITTERAPIS_KEY"],
  ["x-api-key: 9f8e7d6c5b4a", "9f8e7d6c5b4a", "x-api-key"],
  ['{"api_key":"9f8e7d6c5b4a","n":1}', "9f8e7d6c5b4a", '"n":1'],
  ["Authorization: Bearer abc.DEF-123_xyz then 401", "abc.DEF-123_xyz", "then 401"],
  ["used bearer qwertyuiopasdfghjklzxcvb here", "qwertyuiopasdfghjklzxcvb", "here"],
  ["Authorization: Basic dXNlcjpwYXNzMTIz", "dXNlcjpwYXNzMTIz", "Authorization"],
  [`auth_token=${HEX40}&ct0=${HEX160}&id=5`, HEX40, "&id=5"],
  [`auth_token=${HEX40}&ct0=${HEX160}&id=5`, HEX160, "ct0="],
  [`{"auth_token": "${HEX40}", "id": "5"}`, HEX40, '"id": "5"'],
  [`{\\"ct0\\":\\"${HEX160}\\"}`, HEX160, "ct0"],
  [`my auth_token is ${HEX40.slice(0, 24)} ok`, HEX40.slice(0, 24), "ok"],
  [`x-auth-token: ${HEX40}`, HEX40, "x-auth-token"],
  [`x-ct0: ${HEX160}`, HEX160, "x-ct0"],
  [`[{"name":"auth_token","value":"Zz9${"y".repeat(12)}"}]`, `Zz9${"y".repeat(12)}`, "name"],
  [`the value ${HEX40} was refused`, HEX40, "was refused"],
  ["Cookie: guest_id=v1abc; lang=en; kdt=Qq1Qq1Qq1Qq1", "v1abc", "Cookie"],
  ["Cookie: guest_id=v1abc; lang=en; kdt=Qq1Qq1Qq1Qq1", "Qq1Qq1Qq1Qq1", "Cookie"],
  ['"cookie": "guest_id=v1abc; lang=en"', "v1abc", "cookie"],
  ["proxy_url http://bob:s3cret@proxy.example:8080 failed", "bob:s3cret", "proxy.example:8080 failed"],
  ["socks5://bob:p@ss@proxy.example:1080", "p@ss", "proxy.example:1080"],
  ["proxy.example:8080:bob:s3cret timed out", "bob:s3cret", "timed out"],
  ["10.0.0.9:8080:bob:s3cret", "bob:s3cret", "10.0.0.9:8080"],
  ["bob:s3cret@proxy.example:8080", "bob:s3cret", "proxy.example:8080"],
  ['login with password: "correct horse"', "correct horse", "login with"],
  ["totp_secret=JBSWY3DPEHPK3PXP", "JBSWY3DPEHPK3PXP", "totp_secret"],
  // Percent-encoded, once and twice
  ["https://api.test/x?proxy=http%3A%2F%2Fbob%3As3cret%40proxy.example%3A8080&id=5", "s3cret", "&id=5"],
  ["https://api.test/x?proxy=http%3A%2F%2Fbob%3As3cret%40proxy.example%3A8080&id=5", "bob", "proxy.example"],
  [`auth_token%3A${HEX40} failed`, HEX40, "failed"],
  [`body auth_token%3D${HEX40}%26id%3D5`, HEX40, "id"],
  ["proxy%253Dbob%253As3cret%2540proxy.example%253A8080", "s3cret", "proxy.example"],
  [`{\\u0022ct0\\u0022:\\u0022${HEX40.slice(0, 32)}\\u0022}`, HEX40.slice(0, 32), "ct0"],
  // Quotes inside a quoted value, at each depth of escaping
  [String.raw`{"password":"ab\"cdef tail9","id":"5"}`, "cdef", '"id":"5"'],
  [String.raw`{"password":"ab\"cdef tail9","id":"5"}`, "tail9", '"id":"5"'],
  [String.raw`"{\"password\":\"ab\\\"cdef tail9\",\"id\":\"5\"}"`, "tail9", String.raw`\"id\":\"5\"`],
  [String.raw`{"password":"abc\\","id":"5"}`, "abc", '"id":"5"'],
  // Longer than any limit the check has
  [`Bearer ${"a1".repeat(2400)}ZZtail9 end`, "tail9", "end"],
  [`Authorization: Bearer ${"a1".repeat(2400)}ZZtail9 end`, "tail9", "end"],
  [`ct0=${"0f".repeat(2400)}e7e7 end`, "0f0f", "end"],
  [`ct0 is ${"0f".repeat(2400)}e7e7 end`, "e7e7", "end"],
  [`saw ${"0f".repeat(2400)}e7e7 end`, "e7e7", "end"],
  // A line break after the name
  [`auth_token:\n    ${HEX40}\nnext line`, HEX40, "next line"],
  [`auth_token\n${HEX40}\nnext line`, HEX40, "next line"],
  ["password:\n  Tr0ub4dor&3\nnext line", "Tr0ub4dor&3", "next line"],
  // Proxy logins and command lines
  ["curl -u bob:s3cret https://api.test/x", "bob:s3cret", "https://api.test/x"],
  ["curl --user 'bob:s3 cret' https://api.test/x", "s3 cret", "https://api.test/x"],
  ["curl --proxy-user=bob:s3cret -s", "bob:s3cret", "-s"],
  ["call --auth-token Abcdef123456 --id 5", "Abcdef123456", "--id 5"],
  ["login --password hunter2x --id 5", "hunter2x", "--id 5"],
  ["bob:s3cret@proxy.example refused", "bob:s3cret", "proxy.example refused"],
  ["bob:s3/cr@et@proxy.example:8080 refused", "s3/cr", "proxy.example:8080 refused"],
  ["http://bob:s3/cr?et@proxy.example:8080 refused", "s3/cr?et", "proxy.example:8080 refused"],
  ["bob:s3cret:proxy.example:8080 refused", "bob:s3cret", "proxy.example:8080 refused"],
  ["john.doe:12345:proxy.example:8080 refused", "12345", "refused"],
  ["proxy.example:8080:12345:s3cret refused", "s3cret", "refused"],
  ["localhost:8080:bob:s3cret refused", "bob:s3cret", "refused"],
  // Other ways to write name and value
  [`auth_token = ${HEX40}`, HEX40, "auth_token"],
  ["auth_token => 'Abcdef123456', id => 5", "Abcdef123456", "id => 5"],
  ["authToken: Abcdef123456, id: 5", "Abcdef123456", "id: 5"],
  ["api key: Abcdef123456 used", "Abcdef123456", "used"],
  ["secret_key=Abcdef123456 used", "Abcdef123456", "used"],
  ["('auth_token', 'Abcdef123456'), ('id', '5')", "Abcdef123456", "('id', '5')"],
  ['["password", "hunter2x"], ["id", "5"]', "hunter2x", '["id", "5"]'],
  ["token=Abcdef123456 used", "Abcdef123456", "used"],
  ["auth_token=<Abcdef123456> used", "Abcdef123456", "used"],
  ["auth_token: {value: 'Abcdef123456', id: 5}", "Abcdef123456", "id: 5"],
  ["name: auth_token\nvalue: Abcdef123456\nid: 5", "Abcdef123456", "id: 5"],
  ["saw eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl once", "eyJzdWIiOiIxMjMifQ", "once"],
  ["saw eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl once", "c2lnbmF0dXJl", "once"],
  ["otpauth://totp/X:bob?secret=ABCDEFGHIJKLMNOP&issuer=X", "ABCDEFGHIJKLMNOP", "issuer=X"],
  ["totp: JBSWY3DPEHPKABCD used", "JBSWY3DPEHPKABCD", "used"],
  ["2FA secret jbsw y3dp ehpk 3pxp used", "ehpk 3pxp", "used"],
  ["saw JBSWY3DPEHPK3PXP used", "JBSWY3DPEHPK3PXP", "used"],
  ['Cookie: personalization_id="v1_abc=="; lang=en', "v1_abc", "Cookie"],
  ["password: hunter, id: 5", "hunter", "id: 5"],
  // A numeric password, and a login name that is also a label
  ["bob:12345@proxy.example:8080 refused", "bob:12345", "proxy.example:8080 refused"],
  ["account:s3cretpw9@proxy.example:8080 refused", "s3cretpw9", "proxy.example:8080 refused"],
  ["support:s3cretpw9@1.2.3.4:8080 refused", "s3cretpw9", "1.2.3.4:8080 refused"],
  // "id" beside a credential's name is not an id
  [`ct0 id: ${HEX160} used`, HEX160, "used"],
  [`session id: ${HEX160} used`, HEX160, "used"],
  [`auth_token id ${HEX40} used`, HEX40, "used"],
  ["password=$ecret99x used", "$ecret99x", "used"],
  ["curl -u bob:$ecret99x https://api.test/x", "$ecret99x", "https://api.test/x"],
  // Markdown, a query string, a short name
  ["**password**: hunter2x used", "hunter2x", "used"],
  ["**api_key:** 9f8e7d6c5b4a11 used", "9f8e7d6c5b4a11", "used"],
  ["| password | hunter2x |", "hunter2x", "| password |"],
  ["https://api.test/x?api_key=abc123&id=5", "abc123", "&id=5"],
  ["pw: hunter2x used", "hunter2x", "used"],
];
for (const [text, gone, stays] of SECRETS) {
  const r = stripSecrets(text);
  assert.ok(!r.text.includes(gone), `kept a credential: ${r.text}`);
  assert.ok(r.text.includes(stays), `took out too much: ${r.text}`);
  assert.ok(r.removed > 0, text);
  const again = stripSecrets(r.text);
  assert.deepEqual(again, { text: r.text, removed: 0 }, "a cleaned text is cleaned again");
}
ok(`${SECRETS.length} shapes of keys, tokens, cookies and proxy logins are taken out, and the words around them stay`);

for (const text of [
  "auth_token is ignored on twitter_check_follow_relationship when ct0 is missing",
  "auth_token: expired, ct0: missing, api_key: null",
  "Bearer token accepted, Bearer authentication documented",
  "Authorization: Bearer <key>, x-api-key: $KEY",
  "cookie: not set. Cookies are stored with the session",
  "https://x.com/someone/status/1899999999999999999?s=20 and https://api.twitterapis.com/twitter/tweet/detail?id=20",
  "user_id=44196397 next_cursor=DAABCgABGabcdef12345 request 5f0c8a1e-3b7d-4c55-9f0e-1a2b3c4d5e6f",
  "at 12:30:15 @someone wrote to a@b.example, ratio 3:2",
  "https://x.com/@someone",
  "file.mjs:12:5 threw",
  "@twitterapis/mcp@0.33.0 twitterapis-mcp/0.33.0",
  // An @ that is not a login
  "https://api.test/search?q=me@example.com and https://api.test:8443/search?q=a:b@c.example",
  "https%3A%2F%2Fapi.test%2Fsearch%3Fq%3Dme%40example.com",
  "email:me@example.com, mailto:me@example.com, npm:pkg@1.2.3, ssh://git@code.example/x.git",
  // host:port:METHOD:/path, and a place in a file
  "api.example:443:GET:/twitter/user/info answered 502",
  "server.js:120:45:error at server.js:57:TypeError:bad",
  "10.0.0.9:8080:200:12 and 12:30:15:api.example",
  // A credential's name with no value
  "password: missing, auth_token: 'expired', password=\"not set\", token=<value>, secret: null",
  "password: <password>, password=$PASSWORD, curl -u $USER:$PASS, docker run -u 1000:1000",
  "fields: ['auth_token', 'ct0'], ['password', 'username']",
  "password=${TOKEN}, password: $password, password: must be 8 characters, password: too short",
  '{"password":"must be 8 characters"}, {"password":"too short"}',
  "| password | Account password | required |, **password**: missing, https://api.test/x?api_key=missing&id=5",
  "App.vue:120:45:error at Main.kt:57:TypeError:bad",
  // Hashes and ids that say what they are
  `commit ${HEX40}, sha256:${HEX160.slice(0, 64)}, plain ${HEX160.slice(0, 64)}`,
  `git show ${HEX40}`, `https://code.example/a/b/commit/${HEX40}`, `package@${HEX40}`,
  `{"id":"${HEX40}","request_id":"${HEX40}"} user_id=${HEX40}`,
  "next_token=DAABCgABGabcdef12345 max_tokens: 4096",
]) assert.deepEqual(stripSecrets(text), { text, removed: 0 }, text);
ok("ordinary report text is left alone");

{
  const t0 = process.cpuUsage(); // not wall time, which a busy machine stretches
  for (const c of ["a", "a:", "a=", "cookie: a=b;", "http://a:", "1.a", "Bearer ", "auth_token\\\"", "a:b:", "a.b:12:", "%25", "auth_token:", "password=\"", "eyJabcde.", "id ", "a@", "-u a:", "Aa2 "]) stripSecrets(c.repeat(8000 / c.length));
  const { user, system } = process.cpuUsage(t0);
  assert.ok((user + system) / 1000 < 3000, "a hostile text makes the check slow");
  ok("a long text is checked quickly");
}
{
  const r = await tool({
    type: "bug", title: `login fails with ct0=${HEX160.slice(0, 40)}`, area: `auth_token=${HEX40}`,
    details: `- What happened: 401\n- Repro: Cookie: auth_token=${HEX40}; ct0=${HEX160}\n- Evidence: ${KEY}`,
    evidence: { note: `Bearer ${KEY}`, auth_token: "short", headers: { Cookie: "a=b", list: [HEX40] }, status: 401 },
  });
  assert.ok(!r.isError, said(r));
  for (const v of [HEX40, HEX160.slice(0, 40), KEY, "short", "a=b"]) assert.ok(!file().includes(v), `on disk: ${v}`);
  assert.match(said(r), /removed/i);
  assert.match(said(r), /credential/);
  assert.equal(drafts()[0].evidence.status, 401);
  assert.equal(drafts()[0].id, draftId(drafts()[0]));
  await tool({ action: "list" });
  const sent = await tool({ action: "send", ids: [drafts()[0].id] });
  const body = JSON.stringify(calls.at(-1));
  for (const v of [HEX40, HEX160.slice(0, 40), KEY]) assert.ok(!body.includes(v), "sent a credential");
  assert.match(said(sent), LOOKS_LIKE);
  assert.match(said(r), LOOKS_LIKE);
  for (const t of [said(r), said(sent)]) assert.doesNotMatch(t, /never/i, "promises more than a check can");
  assert.deepEqual(Object.keys(calls.at(-1)).sort(), ["area", "client", "details", "evidence", "title", "type"]);
  ok("a draft is cleaned before it is stored, and both results say something was removed");
}
{
  // A queue written by an older version can still hold one.
  writeFileSync(queuePath(env), JSON.stringify({ version: 1, drafts: [
    { id: "aaaaaaaa", ts: "t", type: "bug", title: `old ${KEY}`, details: `auth_token=${HEX40}`, evidence: { x: `ct0=${HEX160}` }, client: "c" },
    { id: "bbbbbbbb", ts: "t", type: "bug", title: "clean", details: "d", evidence: {}, client: "c" },
  ] }));
  const listed = said(await tool({ action: "list" }));
  assert.ok(!listed.includes(KEY) && !listed.includes(HEX40));
  for (const v of [KEY, HEX40, HEX160]) assert.ok(!file().includes(v), "a listed draft kept its credential on disk");
  assert.equal(drafts().length, 2);
  assert.equal(said(await tool({ action: "list" })), listed, "the second list reads differently");
  const [oldId, cleanId] = drafts().map((d) => d.id);
  const r = await tool({ action: "send", ids: [oldId] });
  const body = JSON.stringify(calls.at(-1));
  for (const v of [KEY, HEX40, HEX160]) assert.ok(!body.includes(v), "sent an old draft with its credential");
  assert.ok(said(r).includes(oldId));
  assert.match(said(r), LOOKS_LIKE);
  const clean = await tool({ action: "send", ids: [cleanId] });
  assert.doesNotMatch(said(clean), /credential/);
  assert.equal(calls.at(-1).details, "d");
  assert.doesNotMatch(said(await tool({ type: "idea", title: "clean too", details: "d" })), /credential/);
  ok("a draft an older version stored is cleaned when listed and sent; a clean one says nothing");
}
{
  // The evidence object: numbers, nested values, and keys.
  const evidence = {
    password: 12345678, auth_token: { value: "short", at: [1] }, authToken: ["short"], ct0: null, secret: false, api_key: "missing",
    [`key ${KEY}`]: 1, pair: { name: "auth_token", value: "short" }, tuple: ["ct0", "short"], cookies: { short: "x" },
    tokens: 5, status: 401, id: 7, ids: ["7"], deep: { list: [{ pwd: 9 }] },
  };
  const e = cleanDraft({ evidence }).evidence;
  const all = JSON.stringify(e);
  for (const v of ["12345678", "short", KEY]) assert.ok(!all.includes(v), `evidence kept ${v}: ${all}`);
  assert.equal(e.deep.list[0].pwd, "[removed]");
  assert.deepEqual([e.ct0, e.secret, e.api_key, e.tokens, e.status, e.id, e.ids], [null, false, "missing", 5, 401, 7, ["7"]]);
  ok("evidence: numbers, nested values and keys under a credential's name are taken out, the rest stays");
}
console.log(`\nfeedback-redact: ${n} checks passed`);
