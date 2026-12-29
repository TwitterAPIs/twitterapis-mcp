// tool-facts.test.mjs: what a tool's text says about its answer matches what the API does.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TOOLS } from "../src/tools.js";
import { INSTRUCTIONS, MAX_INSTRUCTIONS } from "../src/server.js";

let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };
const text = (name) => TOOLS.find((t) => t.name === name).description;
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const row = (name) => readme.split("\n").find((l) => l.startsWith(`| \`${name}\``));

for (const name of ["twitter_list_add_member", "twitter_list_remove_member"]) {
  const d = text(name);
  assert.doesNotMatch(d, /not-applied signal/, name);
  assert.doesNotMatch(d, /member_count confirms/, name);
  assert.match(d, /ok says whether the write applied/, name);
  assert.match(d, /member_count[^.]*can be null on a write that applied/, name);
}
assert.doesNotMatch(row("twitter_list_add_member"), /proof/);
assert.match(row("twitter_list_add_member"), /`ok` says whether/);
ok("a List write is judged by ok, and a null member_count is not called a failure");

{
  const d = text("twitter_monitor_webhook_list");
  for (const s of ["'active'", "'paused'", "'disabled'"]) assert.ok(d.includes(s), s);
  assert.match(d, /paused_reason/);
  assert.match(d, /'paused' \([^)]*a redrive of the webhook resumes it\)/);
  assert.match(text("twitter_monitor_webhook_redrive"), /paused webhook is active again after this call/);
  assert.match(text("twitter_monitor_webhook_redrive"), /resumed/);
  ok("the webhook list names all three statuses, and a redrive is said to resume a paused one");
}
console.log(`\ntool-facts: ${n} checks passed`);
