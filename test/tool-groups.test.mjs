// tool-groups.test.mjs: TWITTERAPIS_TOOLS loads only the chosen groups. Unset loads every
// tool; a value that names no group stops the server with a message.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "../src/server.js";
import { TOOLS } from "../src/tools.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };
const names = (toolGroups) => Object.keys(createServer({ apiKey: "k", toolGroups }).server._registeredTools);
const ALL = TOOLS.map((t) => t.name);
const FEEDBACK = ALL.filter((x) => x.startsWith("twitter_feedback_"));

for (const v of [undefined, null, "", "  ", "reads,writes,monitoring"]) assert.deepEqual(names(v), ALL, JSON.stringify(v));
ok("no setting, an empty one and all three groups load every tool");

const reads = names("reads"), writes = names("writes"), monitoring = names("monitoring");
{
  const isWrite = (x) => TOOLS.find((t) => t.name === x).write === true;
  const own = (list) => list.filter((x) => !FEEDBACK.includes(x));
  assert.equal(FEEDBACK.length, 3);
  for (const list of [reads, writes, monitoring]) for (const f of FEEDBACK) assert.ok(list.includes(f), f);
  assert.ok(own(reads).every((x) => !isWrite(x)), "reads loaded a write");
  assert.ok(own(writes).every(isWrite), "writes loaded a read");
  const watch = /^twitter_(monitor|x_user_stream)_/;
  assert.ok(own(monitoring).every((x) => watch.test(x)));
  assert.equal(own(monitoring).length, ALL.filter((x) => watch.test(x)).length);
  assert.ok(![...own(reads), ...own(writes)].some((x) => watch.test(x)));
  // Every tool is in exactly one group.
  assert.deepEqual([...own(reads), ...own(writes), ...own(monitoring), ...FEEDBACK].sort(), [...ALL].sort());
  assert.ok(reads.includes("twitter_advanced_search") && writes.includes("twitter_create_tweet") && monitoring.includes("twitter_monitor_webhook_list"));
  ok(`every tool is in one group: ${own(reads).length} reads, ${own(writes).length} writes, ${own(monitoring).length} monitoring, and 3 feedback tools in all`);
}
assert.deepEqual(names(" Monitoring , READS,"), ALL.filter((x) => reads.includes(x) || monitoring.includes(x)));
ok("groups combine, in any case and with spaces");

for (const v of ["read", "reads,write", "all", ",", "none"]) {
  assert.throws(() => names(v), (e) => /reads, writes, monitoring/.test(e.message) && /TWITTERAPIS_TOOLS/.test(e.message), v);
}
ok("a value that names no group is refused, with the three that exist");

{
  // The tools that link an X account are writes, so a server with only the reads names two
  // tools the caller cannot find.
  const refused = async (toolGroups) => (await createServer({ apiKey: "k", toolGroups, retryDelaysMs: [], fetchImpl: async () => new Response('{"error":"session_required"}', { status: 409 }) }).server._registeredTools.twitter_bookmarks.handler({}, {}));
  for (const v of ["reads", "reads,monitoring"]) {
    const r = await refused(v);
    assert.match(r.content[0].text, /not loaded here[^.]*`writes` group[^.]*TWITTERAPIS_TOOLS/, v);
    assert.match(r.structuredContent.message, /`writes` group/);
  }
  for (const v of [undefined, "reads,writes"]) assert.doesNotMatch((await refused(v)).content[0].text, /not loaded here/);
  ok("with only the reads loaded, the missing-session error says which group holds the linking tools");
}

const INDEX = fileURLToPath(new URL("../src/index.js", import.meta.url));
const start = (value) => spawnSync(process.execPath, [INDEX], { input: "", encoding: "utf8", timeout: 30_000, env: { PATH: process.env.PATH, TWITTERAPIS_KEY: "k", ...(value === undefined ? {} : { TWITTERAPIS_TOOLS: value }) } });
{
  const bad = start("read");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /TWITTERAPIS_TOOLS="read".*reads, writes, monitoring/);
  assert.doesNotMatch(bad.stderr, /ready|\n\s+at /, "a stack trace or a started server");
  assert.equal(bad.stdout, "");
  assert.match(start(undefined).stderr, new RegExp(`ready . ${ALL.length} tools`));
  assert.match(start("reads").stderr, new RegExp(`ready . ${reads.length} tools`));
  ok("the program stops with that message, and says how many tools it loaded otherwise");
}
console.log(`\ntool-groups: ${n} checks passed`);
