// feedback-redact.test.mjs: a report never keeps or sends a credential, and says so when it
// took one out. Every value below is made up.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFeedbackHandler, queuePath, draftId } from "../src/feedback.js";
import { stripSecrets } from "../src/redact.js";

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
]) assert.deepEqual(stripSecrets(text), { text, removed: 0 }, text);
ok("ordinary report text is left alone");

{
  const t0 = Date.now();
  for (const c of ["a", "a:", "a=", "cookie: a=b;", "http://a:", "1.a", "Bearer ", "auth_token\\\""]) stripSecrets(c.repeat(8000 / c.length));
  assert.ok(Date.now() - t0 < 3000, "a hostile text makes the check slow");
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
  assert.equal(drafts()[0].id, draftId("bug", drafts()[0].title));
  const sent = await tool({ action: "send", ids: [drafts()[0].id] });
  const body = JSON.stringify(calls.at(-1));
  for (const v of [HEX40, HEX160.slice(0, 40), KEY]) assert.ok(!body.includes(v), "sent a credential");
  assert.match(said(sent), /credential value\(s\) (was|were) removed/);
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
  const r = await tool({ action: "send", ids: ["aaaaaaaa"] });
  const body = JSON.stringify(calls.at(-1));
  for (const v of [KEY, HEX40, HEX160]) assert.ok(!body.includes(v), "sent an old draft with its credential");
  assert.match(said(r), /aaaaaaaa/);
  assert.match(said(r), /credential value\(s\) were removed/);
  const clean = await tool({ action: "send", ids: ["bbbbbbbb"] });
  assert.doesNotMatch(said(clean), /credential/);
  assert.equal(calls.at(-1).details, "d");
  assert.doesNotMatch(said(await tool({ type: "idea", title: "clean too", details: "d" })), /credential/);
  ok("a draft an older version stored is cleaned when listed and sent; a clean one says nothing");
}
console.log(`\nfeedback-redact: ${n} checks passed`);
