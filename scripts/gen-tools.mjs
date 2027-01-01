#!/usr/bin/env node
// Build the tool catalog: src/tools.js is GENERATED, from
//
//   test/openapi.snapshot.json   the vendored REST contract (structure)
//   scripts/tools.overrides.mjs  the hand-authored agent-facing layer (prose)
//
// The split is the point. The spec knows which endpoints exist, which params each
// accepts, whether a param is required, and its base type; keeping that in a
// hand-maintained file is how a catalog silently drifts from the API it wraps.
// The spec does NOT know the tool descriptions a model reads to choose between
// two sibling tools, the cross-field rules ("provide exactly one of username or
// user_id"), the per-call credential headers, or which writes are destructive;
// regenerating those from the spec would replace tuned prose with endpoint
// documentation and quietly make every tool harder for a model to call
// correctly. So: structure is derived, prose is authored, and this script is the
// gate that keeps the two honest about each other.
//
// The OUTPUT IS COMMITTED and no part of it is fetched at runtime. A server that
// pulls its own tool manifest over the network at boot has handed its entire tool
// surface to whoever controls that hostname, and stops working the day the
// hostname stops answering. Generating at build time and committing the result
// means the published package is a fixed, reviewable artifact.
//
// Usage:
//   node scripts/gen-tools.mjs --write   regenerate src/tools.js   (npm run build)
//   node scripts/gen-tools.mjs --check   fail if src/tools.js differs from the
//                                        regenerated output, i.e. it was hand
//                                        edited or left stale (npm test)
//
// Fail-closed. The build REFUSES to emit when:
//   - an override names an endpoint the spec does not have
//   - the spec has an endpoint no override covers
//   - an override arg is not a real param of that endpoint (and is not a header)
//   - a spec param is neither exposed as an arg nor listed in omit with a reason
//   - two tools share a name or a (method, path) pair, or a group reference does not resolve
//   - an override targets a path the spec serves under more than one HTTP method
//     without saying which one (method: "..."), since the endpoint is then ambiguous
//
// METHODS + PATH PARAMS. A spec path can carry more than one HTTP method (e.g.
// POST /monitor/{id} to update, DELETE /monitor/{id} to remove) and a method can
// be "delete", not only get/post. So endpoints are keyed by (path, method), never
// by path alone, and an override that targets an ambiguous path must say
// method: "DELETE" (etc) to disambiguate; a path served under exactly one method
// still resolves without the override naming it, so every pre-existing override
// keeps working unchanged. A path segment written `{name}` (OpenAPI path-param
// syntax) is picked up even when the spec declares no formal `in: "path"`
// parameter for it (this API's spec does not), synthesized as a required string
// param, and threaded through as a resolved tool's `pathParams` so the runtime
// substitutes it into the URL instead of sending it as a query/body field.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ARG_GROUPS, TOOL_OVERRIDES } from "./tools.overrides.mjs";
import { buildEndpoints, pathParamNames, endpointKey } from "./gen-tools-endpoints.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const SNAPSHOT = resolve(ROOT, "test", "openapi.snapshot.json");
const OUT = resolve(ROOT, "src", "tools.js");

const MODE = process.argv.includes("--check") ? "check" : process.argv.includes("--write") ? "write" : null;
if (!MODE) {
  console.error("usage: node scripts/gen-tools.mjs --write | --check");
  process.exit(2);
}

const problems = [];
const bad = (msg) => problems.push(msg);

// ── 1. Read the vendored spec ────────────────────────────────────────────────
if (!existsSync(SNAPSHOT)) {
  console.error(`\x1b[31m✗ gen-tools: no vendored spec at ${relative(ROOT, SNAPSHOT)}. Run \`npm run openapi:refresh\`.\x1b[0m`);
  process.exit(1);
}
const spec = JSON.parse(readFileSync(SNAPSHOT, "utf8"));

// (path, method) -> { path, method, params: Map<name,{required,type,body,path}> },
// and path -> Set<METHOD> for the ambiguity check below. Built by
// gen-tools-endpoints.mjs, kept as its own module so this exact logic (a DELETE
// method, and two methods on one path) is unit-testable against a synthetic
// route table, see test/gen-tools-endpoints.mjs.
const { endpoints: ENDPOINTS, methodsByPath: METHODS_BY_PATH } = buildEndpoints(spec.paths, spec.components);

// ── 2. Resolve overrides against the spec ────────────────────────────────────
// The MCP tool path carries the /twitter prefix the spec omits, except for the
// billing reads which live at an un-prefixed /account/*, and the
// x_user_stream compat shim which lives at an un-prefixed /oapi/x_user_stream/*
// (task #87 -- same class of gap as account/*, first exposed because the spec's
// path-level `servers` override was never consulted here).
// /feedback and /feedback/{id} (2026-09-04) are un-prefixed for the same
// reason as /account/*: they administer the customer's twitterapis.com
// relationship, and the backend proxies them to billing transport-only.
const toolPathFor = (endpoint) =>
  endpoint.startsWith("/account/") || endpoint.startsWith("/oapi/x_user_stream/") || endpoint === "/feedback" || endpoint.startsWith("/feedback/")
    ? endpoint
    : `/twitter${endpoint}`;

function expandArgs(tool) {
  const out = [];
  for (const entry of tool.args || []) {
    if (typeof entry === "string") {
      const key = entry.startsWith("@") ? entry.slice(1) : entry;
      const group = ARG_GROUPS[key];
      if (!group) {
        bad(`tool ${tool.name} references arg group "${entry}" which does not exist in ARG_GROUPS`);
        continue;
      }
      out.push(...group);
    } else {
      out.push(entry);
    }
  }
  return out;
}

const seenNames = new Set();
const seenToolRoutes = new Set(); // MCP-facing (method, path) pairs
const seenEndpoints = new Set(); // spec-facing (path, method) keys, i.e. ENDPOINTS keys
const resolved = [];

for (const t of TOOL_OVERRIDES) {
  if (seenNames.has(t.name)) bad(`duplicate tool name ${t.name}`);
  seenNames.add(t.name);

  const methodsForPath = METHODS_BY_PATH.get(t.endpoint);
  if (!methodsForPath || methodsForPath.size === 0) {
    bad(
      `tool ${t.name} targets endpoint ${t.endpoint}, which the vendored spec does not have. ` +
        `Either the route was retired upstream (drop the tool) or the snapshot is stale (npm run openapi:refresh).`,
    );
    continue;
  }

  // A path served under one HTTP method resolves without the override naming it
  // (every pre-existing override keeps working). A path served under more than
  // one method (e.g. POST + DELETE /monitor/{id}) is ambiguous and the override
  // must say which one it targets via method: "DELETE" (etc).
  let epMethod = t.method;
  if (!epMethod) {
    if (methodsForPath.size === 1) {
      epMethod = [...methodsForPath][0];
    } else {
      bad(
        `tool ${t.name} targets endpoint ${t.endpoint}, which the spec serves under more than one ` +
          `method (${[...methodsForPath].join(", ")}); the override must set method: "..." to say which one.`,
      );
      continue;
    }
  } else if (!methodsForPath.has(epMethod)) {
    bad(`tool ${t.name} sets method: "${epMethod}" but ${t.endpoint} is not served under that method in the spec (spec has: ${[...methodsForPath].join(", ")})`);
    continue;
  }

  const ep = ENDPOINTS.get(endpointKey(t.endpoint, epMethod));
  seenEndpoints.add(endpointKey(t.endpoint, epMethod));

  const path = toolPathFor(t.endpoint);
  const routeKey = `${epMethod} ${path}`;
  if (seenToolRoutes.has(routeKey)) bad(`duplicate tool route ${routeKey}`);
  seenToolRoutes.add(routeKey);

  const args = expandArgs(t);
  const exposed = new Set();
  const finalArgs = [];

  for (const a of args) {
    if (exposed.has(a.name)) {
      bad(`tool ${t.name} declares arg "${a.name}" twice`);
      continue;
    }
    exposed.add(a.name);

    // An arg entry with a key this generator never reads is not caught anywhere
    // else: JS object literals silently accept unknown properties, so a typo'd
    // or wrong flag (e.g. `optional: true` where the render logic only ever
    // reads `a.required`) produces no error and no visible effect -- until the
    // ONE value it happened to coincide with (the spec's own default) changes
    // out from under it. Found 8 live instances of exactly that: every arg
    // using `optional: true` rendered `.optional()` in src/tools.js only
    // because the vendored spec's own required flag for that param already
    // happened to be false, so the key was doing nothing and nothing detected
    // it. Fail closed on any key outside this allowlist instead of accepting
    // it silently.
    const KNOWN_ARG_KEYS = new Set([
      "name", "describe", "required", "header", "type", "enum", "min", "max", "minLength", "nullable", "local",
    ]);
    for (const k of Object.keys(a)) {
      if (!KNOWN_ARG_KEYS.has(k)) {
        bad(`tool ${t.name} arg "${a.name}" sets unrecognized key "${k}" (never read by this generator; did you mean "required: false"?)`);
      }
    }

    const p = ep.params.get(a.name);

    // A local:true arg is consumed by a handler in this package (tool.local names
    // it) and never reaches the API, e.g. twitter_feedback_send's `action` and
    // `ids`. It is exempt from the spec-param check only on a tool that declares
    // a local handler, so a stray flag cannot smuggle an undocumented arg onto an
    // ordinary passthrough tool.
    if (a.local && !t.local) {
      bad(`tool ${t.name} arg "${a.name}" is local:true but the tool declares no local handler (set local: "<handler>" on the tool)`);
      continue;
    }
    if (a.type === "strings" && !a.local) {
      bad(`tool ${t.name} arg "${a.name}" is type:"strings" but not local:true; the API has no array-typed param, and buildQuery would send it as a comma-joined string`);
      continue;
    }
    if (p && a.local) {
      bad(`tool ${t.name} arg "${a.name}" is local:true but IS a real request param of ${t.endpoint}; drop the flag`);
      continue;
    }

    if (!p && !a.header && !a.local) {
      bad(
        `tool ${t.name} arg "${a.name}" is not a request param of ${t.endpoint} ` +
          `(spec params: ${[...ep.params.keys()].join(", ") || "none"}). ` +
          `Mark it header:true if it travels as an x-* request header, otherwise remove it.`,
      );
      continue;
    }
    if (p && a.header) {
      bad(`tool ${t.name} arg "${a.name}" is marked header:true but IS a real request param of ${t.endpoint}; drop the flag`);
      continue;
    }

    // Structure derived from the spec, deviations declared in the overrides.
    const required = a.required !== undefined ? a.required : p ? p.required : false;
    let type = a.type;
    if (!type) type = a.enum ? "enum" : p && p.type === "integer" ? "int" : p && p.type === "number" ? "number" : "string";
    if (a.enum) type = "enum";
    if (!a.describe || a.describe.length < 10) {
      bad(`tool ${t.name} arg "${a.name}" has no usable description; a model reads this to decide how to call the tool`);
    }
    if ((type === "json" || type === "json_array") && !t.jsonBody) {
      bad(
        `tool ${t.name} arg "${a.name}" is type:"${type}" but the tool is not jsonBody:true; a non-jsonBody ` +
          `tool sends args as query-string values, which cannot carry a real object.`,
      );
    }
    if (a.nullable && required) {
      bad(`tool ${t.name} arg "${a.name}" is nullable:true but required:true; nullable only makes sense on an optional arg`);
    }
    finalArgs.push({ name: a.name, type, enum: a.enum, min: a.min, max: a.max, minLength: a.minLength, required, nullable: a.nullable, describe: a.describe, local: Boolean(a.local) });
  }

  // Every spec param must be accounted for: exposed, or omitted with a reason.
  const omit = t.omit || {};
  for (const pname of ep.params.keys()) {
    if (exposed.has(pname)) continue;
    const reason = omit[pname];
    if (!reason || String(reason).trim().length < 20) {
      bad(
        `tool ${t.name} does not expose spec param "${pname}" of ${t.endpoint} and gives no reason. ` +
          `Add it to args, or add omit: { ${pname}: "why" }. A param added upstream must never be ignored silently.`,
      );
    }
  }
  for (const pname of Object.keys(omit)) {
    if (!ep.params.has(pname)) bad(`tool ${t.name} omits "${pname}", which is not a param of ${t.endpoint}; delete the stale entry`);
    if (exposed.has(pname)) bad(`tool ${t.name} both exposes and omits "${pname}"`);
  }

  if (!t.description || t.description.length < 40) bad(`tool ${t.name} has no usable description`);
  if (t.destructive && !t.write) bad(`tool ${t.name} is destructive but not write:true`);
  if (t.jsonBody && !t.write) bad(`tool ${t.name} sets jsonBody but is not a write`);

  const method = ep.method;
  // Reads are GET; writes are POST or DELETE (a DELETE mutates account state just
  // as much as a POST write does, so it must carry write:true the same way).
  if (Boolean(t.write) !== (method === "POST" || method === "DELETE")) {
    bad(
      `tool ${t.name}: the spec serves ${t.endpoint} as ${method} but the override marks it ` +
        `${t.write ? "write:true" : "a read"}. Reads are GET, writes are POST or DELETE.`,
    );
  }
  if (t.jsonBody && method === "DELETE") {
    bad(`tool ${t.name} sets jsonBody:true but is a DELETE; a DELETE route here takes no request body.`);
  }

  // Args that resolved against a path:true spec param travel in the URL, not the
  // query string or JSON body; the runtime substitutes them via pathParams.
  const pathParams = finalArgs.filter((a) => ep.params.get(a.name)?.path).map((a) => a.name);
  for (const name of pathParamNames(t.endpoint)) {
    if (!pathParams.includes(name)) {
      bad(`tool ${t.name} targets ${t.endpoint}, whose path carries {${name}}, but no arg named "${name}" was exposed to fill it`);
    }
  }

  // Every tool names its docs page, so a model (and a directory reviewer) can follow it to
  // the full reference. Derived from the spec, never hand-typed (feedback 538e90b5).
  if (!ep.operationId || !ep.tag) bad(`tool ${t.name}: spec endpoint ${t.endpoint} has no operationId or tag, so its docs page cannot be named`);
  const docsUrl = `https://docs.twitterapis.com/docs/reference/${String(ep.tag).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}/${ep.operationId}`;
  // Every tool also states its cost, read from the spec rather than typed: the operation's
  // x-cost-usd and the billing unit its own description names ("Cost: $0.0008 per call." or
  // "... per billed item."). The two must agree, so a price change upstream that updates one
  // and not the other fails the build instead of shipping a wrong number to a model.
  const op = (spec.paths[t.endpoint] || {})[epMethod.toLowerCase()] || {};
  const costMatches = String(op.description || "").match(/Cost: (?:Free per call|\$\d+(?:\.\d+)? per (?:call|billed item))\./g) || [];
  const costUsd = op["x-cost-usd"];
  let costSentence = null;
  if (costMatches.length !== 1 || typeof costUsd !== "number") {
    bad(`tool ${t.name}: spec ${epMethod} ${t.endpoint} needs exactly one "Cost: ..." sentence and a numeric x-cost-usd (found ${costMatches.length} sentence(s), x-cost-usd ${JSON.stringify(costUsd)})`);
  } else {
    costSentence = costMatches[0];
    const stated = costSentence.startsWith("Cost: Free") ? 0 : Number(costSentence.match(/\$(\d+(?:\.\d+)?)/)[1]);
    if (Math.abs(stated - costUsd) > 1e-9) bad(`tool ${t.name}: spec cost sentence "${costSentence}" disagrees with x-cost-usd ${costUsd}`);
  }
  if (/\bCost: /.test(t.description)) bad(`tool ${t.name}: the override description types its own "Cost:" sentence; the generator derives it from the spec`);
  const description = `${t.description}${costSentence ? ` ${costSentence}` : ""} Docs: ${docsUrl}`;
  // Per-call inline credentials (override args marked header:true: auth_token, ct0, ...).
  // Emitted so a host can hide them (createServer({ inlineCredentials: false })) without
  // touching a tool whose OWN payload is credentials, e.g. twitter_customer_session.
  const headerArgs = args.filter((a) => a && a.header).map((a) => a.name);
  resolved.push({ ...t, description, docsUrl, headerArgs, path, method, args: finalArgs, pathParams });
}

// Every spec endpoint needs a tool. This is the drift check that catches a route
// added upstream: it fails the BUILD, not just a test, so the catalog cannot ship
// half a step behind the API.
for (const p of ENDPOINTS.keys()) {
  if (!seenEndpoints.has(p)) {
    bad(`spec endpoint ${p} has NO tool. Add an entry to scripts/tools.overrides.mjs with a real description.`);
  }
}

if (problems.length) {
  console.error("");
  for (const p of problems) console.error(`  \x1b[31m✗ ${p}\x1b[0m`);
  console.error(`\n  \x1b[31m✗ gen-tools: ${problems.length} problem(s); src/tools.js NOT written\x1b[0m`);
  process.exit(1);
}

// ── 3. Render ────────────────────────────────────────────────────────────────
const q = (s) => JSON.stringify(s);

function zodExpr(a) {
  let e;
  if (a.type === "enum") e = `z.enum(${JSON.stringify(a.enum)})`;
  else if (a.type === "int") {
    e = "z.number().int()";
    if (a.min !== undefined) e += `.min(${a.min})`;
    if (a.max !== undefined) e += `.max(${a.max})`;
  } else if (a.type === "number") {
    e = "z.number()";
    if (a.min !== undefined) e += `.min(${a.min})`;
    if (a.max !== undefined) e += `.max(${a.max})`;
  } else if (a.type === "strings") {
    // A list of short strings (draft ids for twitter_feedback_send). Only ever
    // used on a local:true arg; the API itself has no array-typed param.
    e = "z.array(z.string())";
  } else if (a.type === "json") {
    // Arbitrary JSON object arg, for a param the handler reads as a real
    // parsed object rather than a string (e.g. article/update_content's
    // Draft.js content_state: { blocks, entityMap }). A plain z.string() here
    // would make the MCP client send a JSON-encoded STRING, which a
    // jsonBody:true tool then double-encodes into the request body, so the
    // handler receives `typeof body.x === "string"` where it expects an
    // object and rejects the call. Only valid on a jsonBody:true tool.
    e = "z.record(z.string(), z.unknown())";
  } else if (a.type === "json_array") {
    // An array of JSON objects, for a param the handler requires to be a real
    // array (grok/chat's messages: Array.isArray(body.messages)). Same reason as
    // "json": a string here reaches the handler as a string and is dropped.
    e = "z.array(z.record(z.string(), z.unknown()))";
  } else {
    e = "z.string()";
    if (a.minLength !== undefined) e += `.min(${a.minLength})`;
  }
  // Fixed 2026-08-16: a field whose own description promises "pass null to
  // clear" (domain_filter) needs to accept null -- without it, z.string().optional()
  // accepts only string|undefined, so an MCP client following the documented
  // contract and passing literal null gets a schema-validation rejection
  // before the request is even sent. Only meaningful combined with .optional()
  // (enforced above: nullable requires !required), since the two together are
  // what let a client omit the field (leave unchanged) OR pass null (clear) as
  // two distinct, both-valid states.
  // The description on the null side keeps the published schema an anyOf of two single types.
  // Without it zod writes "type": ["string", "null"], and a client that wants one type per
  // field may refuse the tool.
  if (a.nullable) e = `z.union([${e}, z.null().describe("Clears it")], { error: "Invalid input: expected text or null" })`;
  if (!a.required) e += ".optional()";
  return `${e}.describe(\n        ${q(a.describe)},\n      )`;
}

const body = resolved
  .map((t) => {
    const L = [];
    L.push("  {");
    L.push(`    name: ${q(t.name)},`);
    L.push(`    path: ${q(t.path)},`);
    if (t.method !== "GET") L.push(`    method: ${q(t.method)},`);
    if (t.write) L.push("    write: true,");
    if (t.destructive) L.push("    destructive: true,");
    if (t.jsonBody) L.push("    jsonBody: true,");
    if (t.pathParams && t.pathParams.length) L.push(`    pathParams: ${JSON.stringify(t.pathParams)},`);
    if (t.local) L.push(`    local: ${q(t.local)},`);
    const localArgs = t.args.filter((a) => a.local).map((a) => a.name);
    if (localArgs.length) L.push(`    localArgs: ${JSON.stringify(localArgs)},`);
    if (t.headerArgs && t.headerArgs.length) L.push(`    headerArgs: ${JSON.stringify(t.headerArgs)},`);
    L.push("    description:");
    L.push(`      ${q(t.description)},`);
    if (t.args.length === 0) {
      L.push("    shape: {},");
    } else {
      L.push("    shape: {");
      for (const a of t.args) L.push(`      ${a.name}: ${zodExpr(a)},`);
      L.push("    },");
    }
    L.push("  },");
    return L.join("\n");
  })
  .join("\n");

const counts = {
  tools: resolved.length,
  reads: resolved.filter((t) => !t.write).length,
  writes: resolved.filter((t) => t.write).length,
  jsonBody: resolved.filter((t) => t.jsonBody).length,
};

const rendered = `// GENERATED FILE. DO NOT EDIT BY HAND.
//
// Built by scripts/gen-tools.mjs from:
//   test/openapi.snapshot.json    the vendored REST contract (structure)
//   scripts/tools.overrides.mjs   the hand-authored agent-facing layer (prose)
//
// Edit one of those two, then run \`npm run build\`. \`npm test\` regenerates this
// file in memory and fails if it does not match what is committed, so a hand edit
// here is caught rather than shipped.
//
// Catalog: ${counts.tools} tools (${counts.reads} reads, ${counts.writes} writes).
//
// Each tool maps 1:1 to a REST endpoint at https://api.twitterapis.com. Tool arg
// names map 1:1 to endpoint query params (every endpoint, including the POST
// write actions, reads its params from the query string), except the per-call
// inline credentials, which travel as x-* request headers, the ${counts.jsonBody}
// jsonBody tools, whose fields travel in a JSON request body, and any arg listed
// in pathParams, which is substituted into the URL path (e.g. {id}) instead. A
// tool with \`method: "POST"\` or \`method: "DELETE"\` is a write that acts on
// behalf of the authenticated account behind your API key; reads are GET and
// default when \`method\` is omitted.
//
// write:true       -> action mutates account/Twitter state (readOnlyHint:false)
// destructive:true -> action removes/reverses state (delete, un-follow/like/RT/bookmark)
// local:"<name>"   -> src/index.js dispatches the call to a handler in this
//                     package instead of a plain passthrough (feedback's draft
//                     queue); args flagged local:true in the overrides are
//                     consumed there and never reach the API
// pathParams        -> arg names substituted into the URL template, not sent as
//                      query-string or body fields (e.g. ["id"] for /monitor/{id})
import { z } from "zod";

export const TOOLS = [
${body}
];

// The query-string builder and the path-param substitution helper are
// hand-written logic, not catalog data, so they live in their own module and
// are re-exported here to keep this file's one import path.
export { buildQuery, resolvePathParams, MissingPathParamError } from "./query.js";
`;

// ── 4. Write or check ────────────────────────────────────────────────────────
const onDisk = existsSync(OUT) ? readFileSync(OUT, "utf8") : null;

if (MODE === "check") {
  if (onDisk === rendered) {
    console.log(`  \x1b[32m✓ gen-tools: src/tools.js matches the generator (${counts.tools} tools)\x1b[0m`);
    process.exit(0);
  }
  console.error(
    `  \x1b[31m✗ gen-tools: src/tools.js does NOT match what the generator produces.\x1b[0m\n` +
      `    It was hand-edited, or an input changed and \`npm run build\` was not re-run.\n` +
      `    src/tools.js is generated; edit scripts/tools.overrides.mjs (or refresh the\n` +
      `    spec) and run \`npm run build\`. Do not edit src/tools.js.`,
  );
  if (onDisk !== null) {
    const a = onDisk.split("\n");
    const b = rendered.split("\n");
    let shown = 0;
    for (let i = 0; i < Math.max(a.length, b.length) && shown < 12; i++) {
      if (a[i] !== b[i]) {
        console.error(`    line ${i + 1}:`);
        console.error(`      committed: ${JSON.stringify((a[i] ?? "<eof>").slice(0, 140))}`);
        console.error(`      generated: ${JSON.stringify((b[i] ?? "<eof>").slice(0, 140))}`);
        shown++;
      }
    }
  }
  process.exit(1);
}

writeFileSync(OUT, rendered);
console.log(
  `  \x1b[32m✓ gen-tools: wrote src/tools.js, ${counts.tools} tools (${counts.reads} reads, ${counts.writes} writes)` +
    `${onDisk === rendered ? ", unchanged" : ", CHANGED"}\x1b[0m`,
);
