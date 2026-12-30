// tool-facts.test.mjs: what a tool's text says about its answer matches what the API does.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TOOLS } from "../src/tools.js";
import { createServer, hintFor, INSTRUCTIONS, MAX_INSTRUCTIONS } from "../src/server.js";
import { annotationsFor } from "../src/annotations.js";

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
  // On follow lists and media the last page still carries a next_cursor.
  assert.ok(INSTRUCTIONS.includes("Paging ends at has_more false."));
  assert.ok(INSTRUCTIONS.includes("user_followers and user_following equal their _v2"));
  assert.ok(INSTRUCTIONS.includes("user_tweets and tweet_replies are one page, their _complete many"));
  // The short names in the instructions are real tools.
  for (const m of /Pairs: .*/.exec(INSTRUCTIONS)[0].matchAll(/\b(?:user|tweet)_[a-z0-9_]+/g)) assert.ok(TOOLS.some((t) => t.name === `twitter_${m[0]}`), m[0]);
  for (const pair of [["followers", "followers_v2"], ["following", "following_v2"], ["user_tweets", "user_tweets_complete"], ["tweet_replies", "tweet_replies_complete"]]) {
    assert.ok(readme.split("\n").some((l) => l.startsWith("- ") && pair.every((x) => l.includes(`${x}\``))), pair.join(" / "));
  }
  ok("each look-alike pair says which one to use, and the v2 names are not called richer");
}
{
  const t = TOOLS.find((x) => x.name === "twitter_community_request_join");
  assert.ok(t, "no tool asks to join a community that needs approval");
  assert.equal(t.path, "/twitter/community/request_join");
  assert.ok(t.method === "POST" && t.write && t.jsonBody && !t.destructive);
  assert.deepEqual(Object.keys(t.shape), ["community_id", "auth_token", "ct0", "proxy_url", "user_agent"]);
  assert.match(t.description, /'requested'[^.]*not membership/);
  assert.match(t.description, /moderator[^.]*(approves|decides)/);
  assert.match(t.description, /already_requested/);
  assert.match(t.description, /cannot be withdrawn through this API/);
  assert.match(t.description, /\$0\.0008 per call/);
  const a = annotationsFor(t.name);
  // A second request can be accepted and billed again.
  assert.deepEqual([a.readOnlyHint, a.destructiveHint, a.idempotentHint, a.openWorldHint], [false, false, false, true]);
  assert.match(t.description, /repeat usually[^.]*409 already_requested[^.]*billed again/);
  assert.ok(Object.hasOwn(createServer({ apiKey: "k", toolGroups: "writes" }).server._registeredTools, t.name));
  assert.ok(!Object.hasOwn(createServer({ apiKey: "k", toolGroups: "reads" }).server._registeredTools, t.name));

  // A description may not name another tool, so join's own text describes the separate call
  // and the refusal itself names the tool, at the moment it is needed.
  assert.match(text("twitter_community_join"), /join_requires_approval[^;]*separate call that asks to join/);
  assert.match(text("twitter_community_join"), /join_request_pending/);
  for (const name of ["twitter_community_join", "twitter_community_leave"]) {
    assert.doesNotMatch(text(name), /nothing read first/, name);
    assert.ok(text(name).includes(`action ('${name.replace("twitter_", "")}')`), `${name} states an action value the API does not send`);
  }
  assert.doesNotMatch(text("twitter_community_leave"), /cannot be rejoined/);
  assert.match(hintFor(409, "/twitter/community/join", JSON.stringify({ error: "join_requires_approval" }), { write: true }), /twitter_community_request_join/);
  for (const error of ["already_member", "join_request_pending", "already_requested"]) assert.doesNotMatch(hintFor(409, "/twitter/community/join", JSON.stringify({ error }), { write: true }), /twitter_community_request_join/, error);
  assert.ok(readme.includes("`twitter_community_request_join`"));
  ok("asking to join a community is its own tool, says it is not membership, and a refused join points at it");
}
{
  // X moves 1:1 chats to encrypted X Chat from 1 January 2027 UTC; the reads keep answering
  // 200, so only these fields say that messages can be missing.
  const list = text("twitter_dm_list"), conv = text("twitter_dm_conversation"), send = text("twitter_dm_send");
  for (const f of ["account_has_xchat", "xchat_status", "xchat_note"]) assert.ok(list.includes(f), `twitter_dm_list does not describe ${f}`);
  for (const f of ["xchat_status", "xchat_note"]) assert.ok(conv.includes(f), `twitter_dm_conversation does not describe ${f}`);
  // An ordinary read can still run out of time after a wait, so nothing promises a whole answer.
  const notes = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8").split(/^## /m).find((s) => s.startsWith("0.34.0 "));
  for (const t of [readme, notes]) {
    const said = t.split("\n").find((l) => /A read waits/.test(l));
    assert.doesNotMatch(said, /whole answer|never cut/i);
    assert.match(said, /can still (run out of time|time out) after a wait/);
  }
  // `compact` keeps the status on every chat.
  for (const t of [list, readme]) assert.doesNotMatch(t, /compact[^.]{0,20} drops/);
  for (const t of [list, conv]) {
    for (const v of ["eligible", "not_eligible", "unknown"]) assert.match(t, new RegExp(`(?<![_a-z])${v}\\b`), v);
    assert.match(t, /may have moved/);
    assert.match(t, /X's own Chat/);
  }
  assert.match(list, /account_has_xchat: true[^.]*false[^.]*null/);
  assert.match(send, /403[^.]*not_authorized/);
  assert.match(send, /xchat_note/);
  assert.match(send, /refused send is not billed/i);
  assert.match(send, /Takes no X Chat PIN or private key/);
  assert.match(INSTRUCTIONS, /xchat_status eligible[^.]*tell the user[^.]*\. Never ask for or pass an X Chat PIN or private key/);
  assert.ok(["account_has_xchat", "xchat_status", "xchat_note"].every((f) => readme.includes(`\`${f}\``)));
  assert.deepEqual(TOOLS.flatMap((t) => Object.keys(t.shape).filter((a) => /pin|private_?key/i.test(a))), []);

  // A refused send: the note is what says how to go on, so it is never cut off by a long
  // message echoed before it, and the hint does not blame the plan.
  const note = "Both accounts have X Chat set up, so X may have moved this chat to encrypted X Chat.";
  const refuse = async (status, body) => {
    const srv = createServer({ apiKey: "k", baseUrl: "https://api.test", retryDelaysMs: [], fetchImpl: async () => new Response(JSON.stringify(body), { status }) }).server;
    return (await srv._registeredTools.twitter_dm_send.handler({ recipient_id: "1", text: "x" }, {})).content[0].text;
  };
  const long = await refuse(422, { ok: false, text: "x".repeat(5000), error: "not_applied", reason: "upstream_error", xchat_status: "eligible", xchat_note: note });
  assert.ok(long.includes(note), "a long message pushes xchat_note out of the error");
  const no = await refuse(403, { error: "forbidden", message: "X does not let your account message this user.", reason: "not_authorized", xchat_status: "eligible", xchat_note: note });
  assert.ok(no.includes(note));
  assert.doesNotMatch(no, /your plan/);
  assert.match(no, /not billed/);
  ok("the DM tools say what the X Chat fields mean and what a refused send can mean");
}
{
  // When a list is finished. The API sends has_more on every paged read but these three; on
  // follow lists and media next_cursor stays set on the last page, so a text that calls a
  // null next_cursor the end is right only for these three and for tweets/complete, whose
  // walk clears it.
  const BY_CURSOR = ["twitter_article_list", "twitter_feedback_list", "twitter_trend_story", "twitter_user_tweets_complete"];
  const END_BY_CURSOR = /next_cursor (?:is |comes back )?(?:null|empty|non-null)|Absence of next_cursor|null next_cursor/i;
  let paged = 0;
  for (const t of TOOLS.filter((x) => "cursor" in x.shape)) {
    paged++;
    if (BY_CURSOR.includes(t.name)) continue;
    // replies-complete names a non-null cursor as the way on, beside its own complete flag.
    const all = [t.description, ...Object.values(t.shape).map((p) => p.description ?? "")].join(" ").replace("A non-null next_cursor passed back as cursor continues", "");
    assert.doesNotMatch(all, END_BY_CURSOR, t.name);
  }
  assert.ok(paged > 30, `only ${paged} paged tools were read`);
  for (const name of ["twitter_list_followers", "twitter_community_members"]) {
    assert.match(TOOLS.find((t) => t.name === name).shape.cursor.description, /The list ends when has_more is false/, name);
  }
  assert.match(readme, /A list has ended when `has_more` is `false`: `next_cursor` can stay set on the last page/);
  for (const name of BY_CURSOR.slice(0, 3)) assert.ok(readme.split("\n").some((l) => l.includes("send no `has_more`") && l.includes(`\`${name}\``)), name);
  ok("a list ends at has_more false, and a null cursor is the end only where no has_more is sent");
}
{
  const t = TOOLS.find((x) => x.name === "twitter_user_tweets");
  assert.match(t.description, /a page can hold the account's own posts only, at the same price/);
  assert.match(t.description, /coverage \"unknown\"/);
  assert.match(t.description, /next_cursor then goes on with older posts on this endpoint only/);
  assert.match(t.shape.allow_incomplete.description, /a page of own posts only/);
  assert.match(t.shape.allow_incomplete.description, /unbilled 503 or 429/);
  const part = readme.split("### ").find((p) => p.startsWith("Pages of own posts only"));
  assert.match(part, /`twitter_user_tweets`/);
  assert.match(part, /same price/);
  assert.match(part, /`allow_incomplete: "false"`/);
  ok("user_tweets says when a page holds own posts only, what its cursor does and how to never get one");
}
console.log(`\ntool-facts: ${n} checks passed`);
