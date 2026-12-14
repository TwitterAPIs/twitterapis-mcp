// Dev-only smoke test (not published). Spawns the stdio server, runs the MCP
// handshake, calls tools/list, and asserts the full read-tool catalog is
// advertised with valid schemas. No network/API call is made.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn("node", ["src/index.js"], {
  cwd: root,
  env: { ...process.env, TWITTERAPIS_KEY: "smoke-test-key" },
  stdio: ["pipe", "pipe", "inherit"],
});

const responses = [];
let buf = "";
child.stdout.on("data", (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (line) { try { responses.push(JSON.parse(line)); } catch {} }
  }
});

const send = (obj) => child.stdin.write(JSON.stringify(obj) + "\n");

send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "smoke", version: "0" } } });

// Wait for each reply instead of a fixed timer: on a loaded machine the server
// can take longer than the old 600 ms / 1800 ms windows to start, which failed
// the prepublish gate twice on 2026-12-14 while the same test passed alone.
// A server that never answers still fails, at REPLY_TIMEOUT_MS.
const REPLY_TIMEOUT_MS = 20000;
const waitFor = (id) => new Promise((resolve) => {
  const started = Date.now();
  const tick = () => {
    const r = responses.find((x) => x.id === id);
    if (r || Date.now() - started >= REPLY_TIMEOUT_MS) return resolve(r);
    setTimeout(tick, 25);
  };
  tick();
});

waitFor(1).then((first) => {
  if (first) {
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  }
  return first ? waitFor(2) : undefined;
}).then(() => {
  const init = responses.find((r) => r.id === 1);
  const list = responses.find((r) => r.id === 2);
  const tools = list?.result?.tools || [];
  const initOk = !!init?.result?.serverInfo;
  const schemasOk = tools.every((t) => t.name && t.description && t.inputSchema?.type === "object");
  console.log(`initialize: ${initOk ? "ok" : "FAILED"} (${init?.result?.serverInfo?.name})`);
  console.log(`tools/list: ${tools.length} tools`);
  console.log("names:", tools.map((t) => t.name).join(", "));

  // Version-drift gate. The handshake version was hardcoded and silently drifted
  // (package 0.5.0 was still announcing itself as 0.3.0 to every client), so
  // assert the advertised version against package.json rather than trusting it.
  const pkgVersion = createRequire(import.meta.url)("../package.json").version;
  const advertised = init?.result?.serverInfo?.version;
  const versionOk = advertised === pkgVersion;
  console.log(
    `version: advertised ${advertised} vs package.json ${pkgVersion} -> ${versionOk ? "match" : "DRIFT"}`,
  );

  const pass = initOk && versionOk && tools.length >= 15 && schemasOk;
  console.log(pass ? "SMOKE: PASS" : "SMOKE: FAIL");
  child.kill();
  process.exit(pass ? 0 : 1);
});
