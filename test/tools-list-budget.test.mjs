#!/usr/bin/env node
// tools-list-budget.test.mjs: the size of what a registry scanner captures, and
// proof that shrinking it changed no tool's parameters.
//
// WHY THIS EXISTS
// ---------------
// Report 9aee2502 (2026-12-10): run keyless, tools/list returned 121 tools in
// 322,292 bytes, 221,215 of them inputSchema. VerifyMCP said its capture was too
// large or partial, MCPgrade fetched no tool descriptions and MCP Rating detected
// no tools. Most of the bulk was the same long parameter text repeated on every
// tool (fields 61x, compact 60x, the four per-call session args 52x each). 0.31.0
// condensed those repeated fragments. This gate keeps them condensed.
//
// It asserts, through createServer plus an in-memory client (the bytes a client
// receives, after zod -> JSON Schema):
//   1. KEYLESS LISTING: a server built with no key answers tools/list in full, and
//      a tool call on it still fails with the no-key paywall result, so listing is
//      open and calling is not.
//   2. BUDGET: the serialised tools/list result stays at or under BUDGET_BYTES in
//      the default (stdio) mode and HOSTED_BUDGET_BYTES with inlineCredentials:
//      false. A change that grows it back fails here; raise the budget only with a
//      measured reason in the same commit.
//   3. PARAMETER SET UNCHANGED: every tool's inputSchema with each "description"
//      key removed (names, types, required, enums, bounds, additionalProperties)
//      equals test/param-set.baseline.json, in both modes. Prose may change;
//      what a tool accepts may not, unless the baseline is regenerated on purpose:
//        node test/tools-list-budget.test.mjs --update-baseline
//
// Run: node test/tools-list-budget.test.mjs   (wired into `npm test`)
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { TOOLS } from "../src/tools.js";

// Measured 2026-12-10 through this in-memory client: 322,258 bytes stdio and
// 259,401 hosted before the 0.31.0 condense, 262,243 and 223,982 after (review
// round 1 restored the fields array-prefix rule, the always-kept error keys and
// the paid_promotion retweet rule: +9,272 bytes, budgets raised 9,000 each).
// 0.32.0 (2026-12-16): the 61 `fields` texts say the paging, error and
// completeness keys are kept without listing them (the list lives once, in the
// README) and name fields_unmatched; seven tool descriptions gained their
// completeness fields, and three tweet tools their 404 rule. 264,311 stdio and
// 226,050 hosted, inside the same budgets.
// 0.33.0 (2026-12-26): allow_incomplete on two search tools and what an incomplete page
// means on both, the free final 422 on 26 write tools, and the List feed, replies, trends
// and article wording, less one retired tool: 265,342 stdio and 227,081 hosted, inside the
// same budgets.
// 0.34.0 (2026-12-29): page_limit and incomplete_hint on two search tools, ok and
// member_count on the List writes, the paused webhook status, and one page or many on the
// look-alike pairs: 265,951 stdio and 227,690 hosted. One new tool
// (twitter_community_request_join) and allow_incomplete on two more reads then took it to
// 269,036 and 230,041, so both budgets rise by 3,000. The X Chat texts of the three DM
// tools, tightened to fit, the repeat of a request to join and the user_tweets pages of own
// posts make it 269,966 and 230,971.
export const BUDGET_BYTES = 270_000;
export const HOSTED_BUDGET_BYTES = 231_000;

const HERE = dirname(fileURLToPath(import.meta.url));
const BASELINE = resolve(HERE, "param-set.baseline.json");
const UPDATE = process.argv.includes("--update-baseline");

let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };

async function connect(opts) {
  const { server } = createServer({ fetchImpl: async () => { throw new Error("no network in this test"); }, ...opts });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tools-list-budget", version: "0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return client;
}

/**
 * Deep copy with every schema-annotation "description" removed: the accepted
 * parameter set. Under "properties" the keys are PARAMETER NAMES, not schema
 * keywords, so they are all kept (twitter_list_create and twitter_update_profile
 * take a real parameter named "description"); only the schemas they map to are
 * stripped.
 */
export function stripDescriptions(v) {
  if (Array.isArray(v)) return v.map(stripDescriptions);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => k !== "description")
        .map(([k, x]) => [k, k === "properties" && x && typeof x === "object" && !Array.isArray(x)
          ? Object.fromEntries(Object.entries(x).map(([name, schema]) => [name, stripDescriptions(schema)]))
          : stripDescriptions(x)]),
    );
  }
  return v;
}

const modes = { stdio: {}, hosted: { inlineCredentials: false } };
const current = {};
const bytes = {};
for (const [mode, opts] of Object.entries(modes)) {
  const client = await connect(opts); // no apiKey, no authHeaders: keyless
  const res = await client.listTools();
  assert.equal(res.tools.length, TOOLS.length, `${mode}: keyless tools/list returned ${res.tools.length} of ${TOOLS.length} tools`);
  assert.equal(res.nextCursor, undefined, `${mode}: tools/list is not paginated, so one call captures the whole catalog`);
  bytes[mode] = Buffer.byteLength(JSON.stringify(res));
  current[mode] = Object.fromEntries(res.tools.map((t) => [t.name, stripDescriptions(t.inputSchema)]));
  if (mode === "stdio") {
    const call = await client.callTool({ name: "twitter_user_info", arguments: { username: "x" } });
    assert.equal(call.isError, true, "a keyless tool call did not fail");
    assert.match(JSON.stringify(call.content), /no_key|API key/i, "a keyless tool call failed without the no-key paywall result");
    ok("keyless: tools/list answers in full, tools/call still needs a key");
  }
  await client.close();
}

if (UPDATE) {
  writeFileSync(BASELINE, JSON.stringify(current, null, 1) + "\n");
  console.log(`[tools-list-budget] baseline written: ${BASELINE}`);
  process.exit(0);
}

console.log(`  tools/list bytes: stdio ${bytes.stdio} (budget ${BUDGET_BYTES}), hosted ${bytes.hosted} (budget ${HOSTED_BUDGET_BYTES})`);
assert.ok(bytes.stdio <= BUDGET_BYTES, `stdio tools/list is ${bytes.stdio} bytes, over the ${BUDGET_BYTES} budget`);
ok(`stdio tools/list within budget (${bytes.stdio} <= ${BUDGET_BYTES})`);
assert.ok(bytes.hosted <= HOSTED_BUDGET_BYTES, `hosted tools/list is ${bytes.hosted} bytes, over the ${HOSTED_BUDGET_BYTES} budget`);
ok(`hosted tools/list within budget (${bytes.hosted} <= ${HOSTED_BUDGET_BYTES})`);

const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
for (const mode of Object.keys(modes)) {
  const want = baseline[mode];
  const got = current[mode];
  assert.deepEqual(Object.keys(got), Object.keys(want), `${mode}: tool names or order changed`);
  for (const name of Object.keys(want)) {
    assert.deepEqual(got[name], want[name], `${mode}: ${name} accepts a different parameter set than the baseline`);
  }
  ok(`${mode}: all ${Object.keys(want).length} tools accept exactly the baseline parameter set`);
}

// Red control: the comparison can see a change. Drop one optional arg from a copy.
{
  const probe = structuredClone(current.stdio.twitter_advanced_search);
  delete probe.properties.cursor;
  assert.notDeepEqual(probe, baseline.stdio.twitter_advanced_search, "the parameter comparison cannot see a dropped arg");
  ok("red control: a dropped arg is seen by the parameter comparison");
}
// Red control: a parameter literally named "description" is part of the set.
{
  assert.ok(baseline.stdio.twitter_list_create?.properties?.description, "baseline lost twitter_list_create's description parameter");
  const probe = structuredClone(current.stdio.twitter_list_create);
  delete probe.properties.description;
  assert.notDeepEqual(probe, baseline.stdio.twitter_list_create, "the parameter comparison cannot see a dropped parameter named description");
  ok("red control: dropping twitter_list_create's description parameter is seen");
}

console.log(`[tools-list-budget] PASS ${n} checks`);
