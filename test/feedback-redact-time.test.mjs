// feedback-redact-time.test.mjs: the credential check costs about as much as the text is long.
// A host runs it on its own thread, so one slow text would hold up every other caller.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFeedbackHandler, queuePath } from "../src/feedback.js";
import { cleanDraft, stripSecrets } from "../src/redact.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };
// CPU time, not wall time: on a busy machine this process waits for its turn, and the wait
// says nothing about the check. Measured 2027-01-01 at load 229: the dearest text below took
// 524 ms on the clock and 39 ms of CPU; before 0.34.1 a slow one took 13 s of CPU. The best
// of three is held to a limit far from both.
const LIMIT_MS = 250;
function best(fn) {
  let ms = Infinity;
  for (let i = 0; i < 3 && ms > LIMIT_MS; i++) {
    const t = process.cpuUsage();
    fn();
    const { user, system } = process.cpuUsage(t);
    ms = Math.min(ms, (user + system) / 1000);
  }
  return ms;
}
// Controls: waiting is not counted, and a check that reads the text again from every
// character is over the limit.
assert.ok(best(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2 * LIMIT_MS)) < LIMIT_MS, "a wait was counted as work");
assert.ok(best(() => /a*b/.test("a".repeat(40_000))) > LIMIT_MS, "a slow check was not caught");
ok("the limit ignores a busy machine and catches a slow check");

const r = (block, length) => block.repeat(Math.max(1, Math.floor(length / block.length)));

// The longest field is 8,000 characters. Most texts are eight times that: a cost that grows
// with the square of the length then stands out from one that grows with it.
const DETAILS = 8_000, LONG = 64_000;
const SLOW = {
  "names, then backslashes": r("pw=$(", 1_500) + r("\\", 5_000),
  "names, then backslashes to the limit": r("pw=$(", DETAILS * 0.2) + r("\\", DETAILS * 0.8),
  "encoded names, then backslashes": r("pw%3D%24%28", DETAILS * 0.3) + r("%5C", DETAILS * 0.7),
  "names before one long value": r("pw=$(", LONG * 0.5) + r("a", LONG * 0.5),
  "table cells with no digit": r("pw|", LONG),
  "values that hold the label": r("pw=a[removed]", LONG),
  "closing marks, then a letter": `pw='${r(")", LONG)}x'`,
  "signs, then a letter": `pw=${r("!", LONG)}x`,
  "an open quote before backslashes": `pw="${r("\\", LONG)}x`,
  "names, then closing marks": r("pw=$(", LONG * 0.2) + r(")", LONG * 0.8),
  "names, then quotes": r("pw=${", LONG * 0.2) + r("\"'", LONG * 0.8) + "x",
  "table cells before one long word": r("password|", LONG * 0.5) + r("a", LONG * 0.5),
};
for (const [label, text] of Object.entries(SLOW)) {
  const ms = best(() => stripSecrets(text));
  assert.ok(ms <= LIMIT_MS, `${label}: ${text.length} characters took ${Math.round(ms)} ms`);
}
ok(`${Object.keys(SLOW).length} texts that were slow are checked in time`);

// Bounded before as well, and held here so that they stay so.
for (const [label, text] of Object.entries({
  "addresses, then logins": r(r("http://", 226) + r("a:b@c.dd ", 173), LONG),
  "logins with no host": r("a:@", LONG),
  "logins with one far host": `${r("a:", LONG)}@c.dd`,
  "rows of user:pass:": r("a:b:", LONG),
  "encoded five times": `%2525252525${r("pw ", LONG)}`,
  "a cookie in a cookie": r("cookie: a=\"", LONG),
  "schemes": r("aa://", LONG),
})) {
  const ms = best(() => stripSecrets(text));
  assert.ok(ms <= LIMIT_MS, `${label}: ${text.length} characters took ${Math.round(ms)} ms`);
}
const evidence = { list: Array(400).fill("pw=$("), text: `${r("pw=$(", 400)}${r("\\", 1_500)}` };
assert.ok(best(() => cleanDraft({ title: "t", details: "d", evidence })) <= LIMIT_MS);
ok("logins, cookies, addresses and evidence are checked in time too");

{
  // However long a value is, all of it goes.
  for (const [text, stays] of [
    [`pw=${"Zz9".repeat(3_000)}TAIL9 end`, "end"], [`password: "${"Zz9 ".repeat(2_000)}TAIL9" end`, "end"],
    [`token=${"\\x".repeat(3_000)}TAIL9 end`, "end"], [`${r("pw=$(", 1_500)} pw=hunterTAIL9 end`, "end"],
  ]) {
    const out = stripSecrets(text);
    assert.ok(!out.text.includes("TAIL9") && out.text.endsWith(stays), `${text.slice(0, 20)}...: ${out.text.slice(-60)}`);
  }
  ok("a long value goes to its end, also behind a thousand names with no value");
}

{
  const env = { TWITTERAPIS_FEEDBACK_DIR: mkdtempSync(join(tmpdir(), "twapi-redact-time-")) };
  const tool = createFeedbackHandler({ callEndpoint: async () => ({ content: [{ type: "text", text: "{}" }] }), version: "9.9.9", env });
  const stored = () => JSON.parse(readFileSync(queuePath(env), "utf8"));
  await tool({ type: "bug", title: "one", details: "password: hunter2x used" });
  const { checked } = stored().drafts[0];
  assert.match(checked, /^[0-9a-f]{16}$/);
  // The first list notes that it showed the draft, and changes nothing else. After that a
  // checked draft is not checked again: its count and mark stay as they are ...
  const drafted = stored().drafts[0];
  await tool({ action: "list" });
  assert.deepEqual(stored().drafts[0], { ...drafted, shown: drafted.id });
  const before = readFileSync(queuePath(env), "utf8");
  const { mtimeNs } = statSync(queuePath(env), { bigint: true });
  await tool({ action: "list" });
  assert.equal(readFileSync(queuePath(env), "utf8"), before);
  assert.equal(statSync(queuePath(env), { bigint: true }).mtimeNs, mtimeNs, "a list wrote the queue again");
  // ... and one that was changed by hand is.
  const queue = stored();
  queue.drafts[0].details += "\napi_key=9f8e7d6c5b4a";
  writeFileSync(queuePath(env), JSON.stringify(queue));
  await tool({ action: "list" });
  assert.ok(!readFileSync(queuePath(env), "utf8").includes("9f8e7d6c5b4a"));
  assert.notEqual(stored().drafts[0].checked, checked);
  assert.equal(stored().drafts[0].removed, 2);
  ok("a stored draft is checked once, and again only when its text has changed");

  let deep = 1;
  for (let i = 0; i < 700; i++) deep = [deep];
  const refused = await tool({ type: "bug", title: "deep", details: "d", evidence: { deep } });
  assert.ok(refused.isError);
  assert.match(refused.content[0].text, /nested at most 20 levels/);
  const taken = await tool({ type: "bug", title: "flat", details: "d", evidence: { a: { b: { c: [1, { d: 2 }] } } } });
  assert.ok(!taken.isError);
  ok("evidence nested hundreds of levels deep is refused before it is stored");
}
console.log(`\nfeedback-redact-time: ${n} checks passed`);
