// Start exactly what Codex resolves from the plugin, without a Codex install.
// In particular, Codex resolves cwd from the plugin root but doesn't expand
// Claude's ${CLAUDE_PLUGIN_ROOT} in args.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const plugin = JSON.parse(readFileSync(path.join(root, ".codex-plugin/plugin.json"), "utf8"));
const grill = plugin.mcpServers.grill;
assert.ok(existsSync(path.resolve(root, plugin.skills, "grill-popup/SKILL.md")));
assert.ok(grill.tool_timeout_sec > 3600, "Codex must wait past the default round timeout");

assert.equal(grill.command, "node");
const child = spawn(process.execPath, grill.args, {
  cwd: path.resolve(root, grill.cwd),
  stdio: ["pipe", "pipe", "inherit"],
  // Simulate a headless host: no browser launcher on PATH.
  env: {
    ...process.env, ...grill.env, PATH: "",
    GRILL_NO_OPEN: "0", GRILL_BROWSER: "grill-nonexistent-browser",
    GRILL_GRACE_MS: "100", GRILL_PORT: "0",
  },
});
const lines = createInterface({ input: child.stdout });
async function call(id, method, params) {
  const response = once(lines, "line", { signal: AbortSignal.timeout(5000) });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  const msg = JSON.parse((await response)[0]);
  assert.equal(msg.id, id);
  assert.ok(msg.result, JSON.stringify(msg.error));
  return msg.result;
}

try {
  const init = await call(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {} });
  assert.equal(init.serverInfo.version, plugin.version);
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const res = await call(2, "tools/call", {
    name: "grill_round", arguments: { questions: [{ id: "Q1", title: "Test" }] },
  });
  assert.match(res.content[0].text, /No answers: no browser connected.*in chat/);
  console.log("PASS  Codex plugin startup, timeout budget and headless fallback");
} finally {
  child.kill();
}
