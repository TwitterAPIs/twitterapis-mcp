#!/usr/bin/env node
// Rules the Connectors Directory checks:
//   1. no text a client receives has a model write up the user's problem without asking:
//      it offers, drafts after a yes, shows the whole draft, and sends a named one;
//   2. the README names every tool that changes something, in one section.
// Every text is read where a client gets it, over a real MCP connection: instructions,
// tools, prompts, resources, the error for each status, and every feedback answer.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/server.js";
import { TOOLS } from "../src/tools.js";

let failed = 0;
function check(name, cond, detail = "") {
  if (!cond) failed++;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${!cond && detail ? `: ${detail}` : ""}`);
}

const WITHOUT_ASKING = /local and silent|no confirmation|not announced|nothing needs to be said|without (?:asking|telling) the user/i;
const ASKS_FIRST = /offer in one short sentence to draft a report\b.{0,40}\bonly after the user says yes/i;
// A text that has a model draft a report has to ask in the same breath.
const TELLS_TO_DRAFT = /\bdraft(?:ing)? (?:a|the|one|your) (?:bug |feedback )?report\b|\b(?:call|use|with|via|through) twitter_feedback_send\b/i;
const CALLS_IT_LOCAL = /\blocal(?:ly)?\b[^.]{0,40}\b(?:draft|queue)|\b(?:draft|queue)\w*\b[^.]{0,20}\blocal(?:ly)?\b/i;
function problems(text) {
  const out = [];
  if (WITHOUT_ASKING.test(text)) out.push(`acts without asking: "${text.match(WITHOUT_ASKING)[0]}"`);
  if (TELLS_TO_DRAFT.test(text) && !ASKS_FIRST.test(text)) out.push(`drafts without a yes: "${text.match(TELLS_TO_DRAFT)[0]}"`);
  if (CALLS_IT_LOCAL.test(text)) out.push(`calls a draft local: "${text.match(CALLS_IT_LOCAL)[0]}"`);
  return out;
}

// Positive controls: each wording this replaced has to fail.
for (const old of [
  'draft a report with twitter_feedback_send (action "draft"). Drafting is local and silent: no confirmation, not announced mid-task, one draft per issue.',
  "looks like a defect or a missing capability, draft a report with twitter_feedback_send (queued until the user reviews it).",
  "Nothing was sent and nothing needs to be said to the user right now.",
  "Queued locally as draft 1a2b3c4d.",
]) check(`control: caught "${old.slice(0, 50)}..."`, problems(old).length > 0);

const dir = mkdtempSync(join(tmpdir(), "twitterapis-consent-"));
try {
  const posted = [];
  let status = 500;
  const { server } = createServer({
    apiKey: "consent-test-key",
    baseUrl: "https://api.test",
    feedbackEnv: { TWITTERAPIS_FEEDBACK_DIR: dir },
    retryDelaysMs: [],
    fetchImpl: async (url, init) => {
      if (status === "network") throw new Error("socket hang up");
      if (String(url).endsWith("/feedback") && status === 200) {
        posted.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ id: "server-id" }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "boom" }), { status });
    },
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "consent-test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const received = []; // [where, text] for every text below
  const say = async (name, args, where) => {
    const text = (await client.callTool({ name, arguments: args })).content[0].text;
    received.push([where, text]);
    return text;
  };

  const instructions = client.getInstructions() || "";
  received.push(["instructions", instructions]);
  check("instructions: offer first, draft only after a yes", ASKS_FIRST.test(instructions));
  check("instructions: sending needs the user to name the draft", /Never send a draft unless the user names it after reviewing action "list"/.test(instructions));

  const { tools } = await client.listTools();
  for (const t of tools) received.push([t.name, JSON.stringify(t)]);
  const { prompts } = await client.listPrompts();
  for (const p of prompts) received.push([`prompt ${p.name}`, JSON.stringify([p, await client.getPrompt({ name: p.name })])]);
  const { resources } = await client.listResources();
  for (const r of resources) received.push([`resource ${r.uri}`, JSON.stringify([r, await client.readResource({ uri: r.uri })])]);
  received.push(["resource templates", JSON.stringify(await client.listResourceTemplates())]);
  for (const t of tools) received.push([`provenance ${t.name}`, JSON.stringify(await client.readResource({ uri: `provenance://tool/${t.name}` }))]);

  // A read, a write and the feedback route answer a failure in different words.
  const errors = {};
  for (status of [400, 401, 402, 403, 404, 409, 422, 429, 500, 502, 503, 504, "network"]) {
    errors[status] = await say("twitter_user_info", { username: "x" }, `read, ${status}`);
    await say("twitter_create_tweet", { text: "x" }, `write, ${status}`);
    await say("twitter_feedback_get", { id: "x" }, `feedback, ${status}`);
  }
  check("a 500 offers first, and drafts only after a yes", ASKS_FIRST.test(errors[500]), errors[500]);

  const details = ["What happened: first line", "Repro: second line", `Evidence: ${"long ".repeat(200)}the last words`].join("\n");
  const drafted = await say("twitter_feedback_send", { type: "bug", title: "t", details, area: "user/info", evidence: { status: 500, request_id: "req-1" } }, "draft");
  check("a saved draft: the user is told", /Nothing was sent to the twitterapis\.com team\. Tell the user the draft is saved\./.test(drafted), drafted);
  const id = drafted.match(/draft ([0-9a-f]{12})/)?.[1];
  await say("twitter_feedback_send", { action: "send", ids: [id] }, "send before a list");
  check("a draft no list has shown is not sent", posted.length === 0);
  const shownBody = (text) => JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const listed = shownBody(await say("twitter_feedback_send", { action: "list" }, "list"));
  const listedById = shownBody(await say("twitter_feedback_send", { action: "list", ids: [id] }, "list by id"));
  status = "network";
  await say("twitter_feedback_send", { action: "send", ids: [id] }, "send, failed");
  status = 200;
  await say("twitter_feedback_send", { action: "send", ids: [id] }, "send");
  check("list shows a draft in full, exactly as send posts it", posted.length === 1 && posted[0].details === details
    && JSON.stringify(listed) === JSON.stringify(posted[0]) && JSON.stringify(listedById) === JSON.stringify(posted[0]), JSON.stringify(listed));

  // Ten drafts of the largest size: what does not fit is named, never cut, and a list by id shows it.
  const big = [];
  for (let i = 0; i < 10; i++) big.push((await say("twitter_feedback_send", { type: "idea", title: `big ${i}`, details: `${i} `.repeat(3900) }, "draft")).match(/draft ([0-9a-f]{12})/)[1]);
  await say("twitter_feedback_send", { type: "idea", title: "one too many", details: "d" }, "queue full");
  const long = await say("twitter_feedback_send", { action: "list" }, "long list");
  const left = long.match(/did not fit: action "list" with ids shows them in full too \(([^)]*)\)/)?.[1].split(", ") ?? [];
  const whole = [...long.matchAll(/^Draft ([0-9a-f]{12}), .*:\n(\{\n[\s\S]*?\n\})$/gm)].map((m) => [m[1], JSON.parse(m[2])]);
  check("a long list says how many it shows, claims no more, and cuts none", long.includes(`${whole.length} of them are shown below in full`) && !/Each is shown/.test(long)
    && whole.length + left.length === 10 && whole.every(([d, body]) => big.includes(d) && !left.includes(d) && body.details.length > 7000), `${whole.length} shown, ${left.length} left`);
  check("a long list names the drafts it leaves out", left.length > 0 && left.length < 10 && long.length < 60_000 && big.every((d) => long.includes(d)), `${left.length} left out, ${long.length} characters`);
  const sentSoFar = posted.length;
  await say("twitter_feedback_send", { action: "send", ids: left.slice(0, 1) }, "send a draft the list left out");
  check("a draft a long list left out is not sent", posted.length === sentSoFar);
  const rest = await say("twitter_feedback_send", { action: "list", ids: left.slice(0, 1) }, "list by id");
  check("a list by id shows a draft that was left out", rest.includes(`Draft ${left[0]}`) && shownBody(rest).details.length > 7000);
  await say("twitter_feedback_send", { action: "send" }, "send without ids");
  await say("twitter_feedback_send", { action: "send", ids: ["nope"] }, "unknown id");
  await say("twitter_feedback_send", { action: "discard", ids: big }, "discard");
  await say("twitter_feedback_send", { action: "list" }, "empty list");

  const bad = received.flatMap(([where, text]) => (text ? problems(text).map((p) => `${where}: ${p}`) : [`${where}: no text`]));
  check(`all ${received.length} texts a client receives ask first and call no draft local`, received.length > 2 * tools.length && prompts.length > 0 && resources.length > 0 && bad.length === 0, bad.slice(0, 5).join("; "));
  check("no feedback answer prints where the server keeps its files", !received.some(([, text]) => text.includes(dir)));

  const tooLong = tools.filter((t) => t.name.length > 64).map((t) => t.name);
  check(`all ${tools.length} tool names are 64 characters or fewer`, tools.length === TOOLS.length && tooLong.length === 0, tooLong.join(", "));
  await client.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const section = readme.match(/^### Tools that change something\n([\s\S]*?)(?=^##)/m)?.[1] ?? "";
const named = new Set([...section.matchAll(/`(twitter_[a-z0-9_]+)`/g)].map((m) => m[1]));
const writes = TOOLS.filter((t) => t.write).map((t) => t.name);
const unnamed = writes.filter((n) => !named.has(n));
const extra = [...named].filter((n) => !writes.includes(n));
check(`README: the section names all ${writes.length} tools that change something`, writes.length > 0 && unnamed.length === 0, unnamed.join(", "));
check("README: the section names nothing that only reads", extra.length === 0, extra.join(", "));
check("README: the section states the right count", section.includes(`Of its ${TOOLS.length} tools, ${writes.length} change something`));
check("README: feedback asks first and says what is sent", /\*\*Feedback asks first:\*\*.*only after you say yes.*only when you name the draft; what is sent is .*this package's version\. The npm package fills in those call details and adds your client's name and version; the hosted server does neither\./.test(section));

check("README: says where drafts are kept, on your machine and on the hosted server", /hosted server[^.]*draft[^.]*twitterapis\.com server/.test(readme) && readme.includes("~/.twitterapis/feedback-queue.json"));

check("README: no claim that the server holds no state", !/holds no state|stateless server/i.test(readme));
check("README: no promise that a client always asks", !/\bclients? (?:will|always) (?:ask|prompt)/i.test(readme));
// What is free is listed once, under Pricing, and the list is the catalog's.
const pricing = readme.match(/^## Pricing\n([\s\S]*?)(?=^## )/m)?.[1] ?? "";
const freeLine = pricing.match(/These are free: [^.]*\./)?.[0] ?? "";
const grouped = (n) => /^twitter_(?:monitor_|x_user_stream_|feedback_)/.test(n);
const free = TOOLS.filter((t) => /Cost: Free per call/.test(t.description) && !t.name.startsWith("twitter_grok_chat_")).map((t) => t.name);
const freeNamed = [...freeLine.matchAll(/`(twitter_[a-z0-9_]+)`/g)].map((m) => m[1]);
check("README: Pricing names every free tool", free.length > 0 && JSON.stringify(free.filter((n) => !grouped(n)).sort()) === JSON.stringify([...freeNamed].sort())
  && /the three feedback tools, every monitor, webhook and stream-user tool/.test(freeLine) && TOOLS.filter((t) => grouped(t.name)).every((t) => free.includes(t.name)), freeLine);

if (failed) { console.error(`\n  ${failed} check(s) failed`); process.exit(1); }
console.log("  consent-and-writes: all checks passed");
