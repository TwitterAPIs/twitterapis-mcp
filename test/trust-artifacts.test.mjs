#!/usr/bin/env node
// trust-artifacts.test.mjs: the files registry scanners look for, held to what
// they must say (report 9aee2502, 2026-12-10: VerifyMCP's rubric names SECURITY.md
// and npm build provenance; both were missing).
//
//   1. SECURITY.md exists at the repo root and gives the tenant's published
//      disclosure contact (the same one www.twitterapis.com/.well-known/security.txt
//      lists), and every email address in it is a twitterapis.com address.
//      Cross-property names are test/firewall.mjs's job, which scans every
//      tracked file, this one included.
//   2. ci/publish-provenance.yml, the workflow to install as
//      .github/workflows/publish.yml, keeps the lines provenance depends on:
//      id-token: write, a GitHub-hosted runner, and npm publish --provenance.
//   3. package.json's repository is this repo, which provenance verification
//      matches against the workflow's origin.
//
// Run: node test/trust-artifacts.test.mjs   (wired into `npm test`)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(resolve(ROOT, p), "utf8");
let n = 0;
const ok = (m) => { n++; console.log(`  ok  ${m}`); };

// Pure checks, exported shape kept local so the red controls below exercise the same code.
function securityProblems(md) {
  const out = [];
  if (!/security@twitterapis\.com/.test(md)) out.push("no security@twitterapis.com contact");
  if (!/https:\/\/www\.twitterapis\.com\/contact/.test(md)) out.push("no www.twitterapis.com/contact fallback");
  if (!/^## Reporting a vulnerability/m.test(md)) out.push("no 'Reporting a vulnerability' section");
  if (!/^## Supported versions/m.test(md)) out.push("no 'Supported versions' section");
  for (const addr of md.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []) {
    if (!/@twitterapis\.com$/i.test(addr)) out.push(`non-tenant address ${addr}`);
  }
  return out;
}
function workflowProblems(yml) {
  const out = [];
  if (!/^\s*id-token:\s*write\s*$/m.test(yml)) out.push("no id-token: write permission");
  if (!/^\s*runs-on:\s*ubuntu-latest\s*$/m.test(yml)) out.push("not on a GitHub-hosted runner");
  if (/runs-on:\s*self-hosted/.test(yml)) out.push("self-hosted runner cannot produce provenance");
  if (!/^\s*- run: npm publish --provenance --access public\s*$/m.test(yml)) out.push("publish step lacks --provenance");
  return out;
}

const sec = read("SECURITY.md");
assert.deepEqual(securityProblems(sec), [], "SECURITY.md problems");
ok("SECURITY.md gives the tenant disclosure contact and names no other address");

const yml = read("ci/publish-provenance.yml");
assert.deepEqual(workflowProblems(yml), [], "publish workflow problems");
ok("ci/publish-provenance.yml: id-token write, GitHub-hosted runner, npm publish --provenance");

const pkg = JSON.parse(read("package.json"));
assert.equal(pkg.repository?.url, "git+https://github.com/TwitterAPIs/twitterapis-mcp.git", "package.json repository is not this repo");
ok("package.json repository is TwitterAPIs/twitterapis-mcp");
assert.ok(!pkg.files.includes("ci"), "the CI template leaked into the npm pack list");
ok("the CI template stays out of the npm package");

// Red controls: each check can fail.
assert.ok(securityProblems(sec.replace(/security@twitterapis\.com/g, "x")).length > 0);
assert.ok(securityProblems(sec + "\nsomeone@example.org\n").some((p) => p.includes("non-tenant")));
assert.ok(workflowProblems(yml.replace("--provenance ", "")).length > 0);
assert.ok(workflowProblems(yml.replace("ubuntu-latest", "self-hosted")).length > 0);
assert.ok(workflowProblems(yml.replace("id-token: write", "id-token: none")).length > 0);
ok("red controls: a missing contact, a foreign address, a dropped --provenance, a self-hosted runner and a missing id-token each fail");

console.log(`[trust-artifacts] PASS ${n} checks`);
