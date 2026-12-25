// openapi-parity.mjs — fail-closed drift gate between the MCP tools and the
// canonical openapi.json (the same spec that generates the docs). Ensures the
// MCP surface never drifts from the REST contract: every tool maps to a real
// endpoint, every public endpoint has a tool, and every tool arg is a real
// request param. Response-field prose is not machine-checkable here; the
// openapi<->live-API contract is enforced separately by the live-contract gate.
//
// Run: node test/openapi-parity.mjs   (wired into `npm test`)
// Source of truth: https://docs.twitterapis.com/openapi.json (falls back to the
// vendored copy at test/openapi.snapshot.json when the network is unavailable).
//
// This gate reads the LIVE spec, which is what makes it different from the build
// check. `npm run build:check` proves the catalog matches the VENDORED snapshot;
// this proves the catalog matches what the API publishes RIGHT NOW, so a route
// added or retired upstream shows up here as a failure whose fix is
// `npm run openapi:refresh` followed by `npm run build`. Because the two read
// different copies, the pair also catches a stale snapshot, which a single gate
// reading either copy alone cannot see.

import { TOOLS } from "../src/tools.js";
import { resolveParam } from "../scripts/gen-tools-endpoints.mjs";
import { LEAD_PATHS } from "../scripts/openapi-lead.mjs";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
// Overridable so the offline fallback path is testable. The default is the real
// published spec; nothing reads this variable in normal use.
const OPENAPI_URL = process.env.OPENAPI_URL || "https://docs.twitterapis.com/openapi.json";
const SNAPSHOT = resolve(HERE, "openapi.snapshot.json");

// openapi paths omit the /twitter prefix the MCP tool paths carry.
const norm = (p) => p.replace(/^\/twitter/, "");

// Every public openapi endpoint now has a first-class MCP tool (customer/session,
// user_login and media/upload used to be walled here; they are now real tools), so
// nothing is excluded from the "every endpoint has a tool" coverage check. Keep
// this empty: any path added here is EXCLUDED from that check and needs a reason.
// Entries are "METHOD /path", e.g. "DELETE /monitor/{id}".
const NO_TOOL_ALLOWLIST = new Set([]);

// Query params the API reads that the docs spec does not list yet, copied into the
// vendored snapshot by hand. Each is read from the snapshot until the docs spec carries
// it; from then on the entry does nothing and is reported here for removal.
const LEAD_PARAMS = {
  "GET /tweet/advanced_search": ["allow_incomplete"],
  "GET /user/mentions": ["allow_incomplete"],
};

// Tool args that map to request HEADERS or are universal pagination, so they are
// NOT expected to appear as openapi query/body params.
const NON_PARAM_ARGS = new Set([
  "auth_token", "ct0", "proxy_url", "user_agent", // -> x-* headers
]);

// A path can be served under more than one HTTP method (POST /monitor/{id} to
// update, DELETE /monitor/{id} to remove), and a method can be DELETE, not only
// get/post. So this index is keyed by (method, path), never by path alone, and
// a {name} URL-template segment is added to the endpoint's own param set (the
// spec here declares no formal `in: "path"` parameter for one) so a tool's
// pathParams arg passes the "is this a real request param" check below.
const key = (method, path) => `${method.toUpperCase()} ${path}`;
const templateParams = (p) => [...p.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);

async function loadOpenapi() {
  // OPENAPI_FILE: check against a docs BRANCH's spec, so a cross-repo batch is built
  // and tested before the docs deploy (same override as scripts/openapi-refresh.mjs).
  if (process.env.OPENAPI_FILE) return JSON.parse(readFileSync(process.env.OPENAPI_FILE, "utf8"));
  try {
    const res = await fetch(OPENAPI_URL, { signal: AbortSignal.timeout(15000) });
    if (res.ok) return await res.json();
    throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    if (existsSync(SNAPSHOT)) {
      console.warn(`  (network fetch failed: ${e.message}; using vendored snapshot)`);
      return JSON.parse(readFileSync(SNAPSHOT, "utf8"));
    }
    throw new Error(`cannot load openapi.json (network: ${e.message}; no snapshot at ${SNAPSHOT})`);
  }
}

function openapiIndex(oa) {
  const idx = {};
  for (const [p, ops] of Object.entries(oa.paths || {})) {
    const tParams = templateParams(p);
    for (const [method, op] of Object.entries(ops)) {
      if (method !== "get" && method !== "post" && method !== "delete") continue;
      // Shared params arrive as $ref (docs components.parameters, 2026-09-23);
      // the same resolver the generator uses, so the two gates cannot disagree
      // about what a param is called. Fail-closed on a ref the spec lacks.
      const params = new Set((op.parameters || []).map((x) => resolveParam(x, oa.components, `${method.toUpperCase()} ${p}`).name));
      for (const name of tParams) params.add(name);
      const rb = op.requestBody?.content?.["application/json"]?.schema?.properties || {};
      for (const k of Object.keys(rb)) params.add(k);
      idx[key(method, p)] = params;
    }
  }
  return idx;
}

async function main() {
  const oa = await loadOpenapi();
  // A route the docs spec has not published yet is read from the vendored snapshot,
  // and only a path named in LEAD_PATHS (scripts/openapi-lead.mjs). Any other gap
  // between the docs spec and the catalog stays a failure.
  const vendored = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
  const borrowed = [];
  for (const p of LEAD_PATHS) {
    if (oa.paths[p]) continue;
    if (!vendored.paths[p]) throw new Error(`LEAD_PATHS names ${p}, which the snapshot does not carry`);
    oa.paths[p] = vendored.paths[p];
    borrowed.push(p);
  }
  if (borrowed.length) console.log(`  openapi-parity: ${borrowed.length} lead path(s) read from the snapshot: ${borrowed.join(", ")}`);
  const oaIdx = openapiIndex(oa);
  const vendoredIdx = openapiIndex(vendored);
  for (const [k, names] of Object.entries(LEAD_PARAMS)) {
    for (const p of names) {
      if (!vendoredIdx[k]?.has(p)) throw new Error(`LEAD_PARAMS names ${p} on ${k}, which the snapshot does not carry`);
      if (oaIdx[k]?.has(p)) console.log(`  openapi-parity: the docs spec now lists ${p} on ${k}; remove it from LEAD_PARAMS`);
      else oaIdx[k]?.add(p);
    }
  }
  const oaKeys = new Set(Object.keys(oaIdx));
  const problems = [];

  // 1) every tool (method, path) exists in openapi
  const toolKeys = new Set();
  for (const t of TOOLS) {
    const np = norm(t.path);
    const k = key(t.method || "GET", np);
    toolKeys.add(k);
    if (!oaKeys.has(k)) {
      problems.push(`tool ${t.name} -> ${t.method || "GET"} ${t.path} has no matching openapi endpoint (${k})`);
    }
  }

  // 2) every public openapi endpoint has a tool (minus the allowlist)
  for (const k of oaKeys) {
    if (NO_TOOL_ALLOWLIST.has(k)) continue;
    if (!toolKeys.has(k)) {
      problems.push(`openapi endpoint ${k} has NO MCP tool (add a tool, or add to NO_TOOL_ALLOWLIST with a reason)`);
    }
  }

  // 3) every tool arg is a real request param (or {name} path-template segment)
  //    on that (method, path)
  for (const t of TOOLS) {
    const np = norm(t.path);
    const oaParams = oaIdx[key(t.method || "GET", np)];
    if (!oaParams) continue; // already reported in (1)
    // Args consumed by a local handler in this package (tools.js `localArgs`,
    // e.g. twitter_feedback_send's action/ids) never reach the API, so the
    // spec has no param for them by design.
    const localArgs = new Set(t.localArgs || []);
    for (const arg of Object.keys(t.shape || {})) {
      if (localArgs.has(arg)) continue;
      if (NON_PARAM_ARGS.has(arg)) continue;
      if (!oaParams.has(arg)) {
        problems.push(`tool ${t.name} arg "${arg}" is not a request param of ${t.method || "GET"} ${np} (openapi params: ${[...oaParams].join(", ") || "none"})`);
      }
    }
  }

  console.log(`  openapi-parity: ${TOOLS.length} tools, ${oaKeys.size} endpoints, ${NO_TOOL_ALLOWLIST.size} allowlisted`);
  if (problems.length) {
    console.error("");
    for (const p of problems) console.error(`  \x1b[31m✗ ${p}\x1b[0m`);
    console.error(`\n  \x1b[31m✗ openapi-parity: ${problems.length} drift(s) between MCP tools and openapi.json\x1b[0m`);
    process.exit(1);
  }
  console.log(`  \x1b[32m✓ openapi-parity: MCP tools ⇄ openapi.json in full sync\x1b[0m`);
}

main().catch((e) => {
  console.error(`  \x1b[31m✗ openapi-parity gate error: ${e.message}\x1b[0m`);
  process.exit(1);
});
