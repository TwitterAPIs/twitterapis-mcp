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
{
  // followers_v2 and following_v2 are the same route as their plain names.
  for (const name of ["twitter_user_followers_v2", "twitter_user_following_v2"]) {
    assert.doesNotMatch(text(name), /richer|more reliable/, name);
    assert.match(text(name), /Same accounts, fields, cursor and price as/, name);
    assert.doesNotMatch(row(name), /richer|deeper/, name);
  }
  for (const name of ["twitter_user_tweets", "twitter_tweet_replies"]) assert.match(text(name), /One call returns one page/, name);
  const price = (name) => Number(/\$([\d.]+) per call/.exec(text(name))?.[1]);
  for (const [one, all] of [["twitter_user_followers", "twitter_user_followers_v2"], ["twitter_user_following", "twitter_user_following_v2"]]) assert.equal(price(one), price(all));
  for (const [one, all] of [["twitter_user_tweets", "twitter_user_tweets_complete"], ["twitter_tweet_replies", "twitter_tweet_replies_complete"]]) {
    assert.ok(Math.abs(price(all) / price(one) - 3) < 1e-9, `${all} no longer costs three pages; the guidance says so`);
  }
  assert.ok(INSTRUCTIONS.length <= MAX_INSTRUCTIONS);
  for (const pair of ["user_followers = user_followers_v2", "user_following = user_following_v2"]) assert.ok(INSTRUCTIONS.includes(pair), pair);
  for (const pair of ["user_tweets", "tweet_replies"]) assert.ok(INSTRUCTIONS.includes(`${pair} is one page, ${pair}_complete`), pair);
  // The short names in the instructions are real tools.
  for (const m of /Pairs: .*/.exec(INSTRUCTIONS)[0].matchAll(/\b(?:user|tweet)_[a-z0-9_]+/g)) assert.ok(TOOLS.some((t) => t.name === `twitter_${m[0]}`), m[0]);
  for (const pair of [["followers", "followers_v2"], ["following", "following_v2"], ["user_tweets", "user_tweets_complete"], ["tweet_replies", "tweet_replies_complete"]]) {
    assert.ok(readme.split("\n").some((l) => l.startsWith("- ") && pair.every((x) => l.includes(`${x}\``))), pair.join(" / "));
  }
  ok("each look-alike pair says which one to use, and the v2 names are not called richer");
}
console.log(`\ntool-facts: ${n} checks passed`);
