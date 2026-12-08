import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function callTool(serverPath, toolName, env) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [serverPath], {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buffer = "";
    let err = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1 && msg.result) {
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: toolName, arguments: {} } }) + "\n");
        } else if (msg.id === 2) {
          clearTimeout(timer);
          child.stdin.end();
          child.kill("SIGTERM");
          resolvePromise({ msg, err });
        }
      }
    });
    child.stderr.on("data", (chunk) => { err += chunk; });

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`timeout calling ${toolName}; stderr: ${err}; stdout: ${buffer}`));
    }, 20000);

    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "integration-test", version: "1" } } }) + "\n");

    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

function parseToolResult(msg) {
  const content = msg?.result?.content;
  assert.ok(Array.isArray(content) && content.length > 0, "missing content");
  const text = content[0]?.text;
  assert.ok(typeof text === "string" && text.length > 0, "missing text");
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  return parsed ?? text;
}

const hasResolve = Boolean(process.env.RESOLVE_PYTHON && process.env.RESOLVE_SCRIPT_API);
const hasCapCut = Boolean(process.env.CAPCUT_CLI);

test("integration: resolve_doctor returns structured result", { skip: !hasResolve }, async () => {
  const { msg } = await callTool(
    resolve(root, "packages/resolve-server/dist/index.js"),
    "resolve_doctor",
    { RESOLVE_PYTHON: process.env.RESOLVE_PYTHON, RESOLVE_SCRIPT_API: process.env.RESOLVE_SCRIPT_API },
  );
  const result = parseToolResult(msg);
  assert.equal(typeof result, "object");
  assert.ok("ok" in result, "doctor result missing ok");
});

test("integration: capcut_doctor returns structured result", { skip: !hasCapCut }, async () => {
  const { msg } = await callTool(
    resolve(root, "packages/capcut-server/dist/index.js"),
    "capcut_doctor",
    { CAPCUT_CLI: process.env.CAPCUT_CLI },
  );
  const result = parseToolResult(msg);
  assert.equal(typeof result, "object");
  assert.ok("ok" in result, "doctor result missing ok");
});
