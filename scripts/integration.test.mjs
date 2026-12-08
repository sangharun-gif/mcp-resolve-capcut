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
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { err += c; });

    const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");

    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "integration-test", version: "1" } } });
    setTimeout(() => {
      send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: toolName, arguments: {} } });
    }, 200);

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`timeout calling ${toolName}; stderr: ${err}; stdout: ${out}`));
    }, 15000);

    child.stdout.on("data", () => {
      // check if we got the tool response
      const lines = out.trim().split("\n");
      for (const line of lines) {
        try {
          const msg = JSON.parse(line);
          if (msg.id === 2) {
            clearTimeout(timer);
            child.stdin.end();
            child.kill("SIGTERM");
            resolvePromise({ msg, err });
          }
        } catch {}
      }
    });
  });
}

const hasResolve = Boolean(process.env.RESOLVE_PYTHON && process.env.RESOLVE_SCRIPT_API);
const hasCapCut = Boolean(process.env.CAPCUT_CLI);

test("integration: resolve_doctor returns structured result", { skip: !hasResolve }, async () => {
  const { msg } = await callTool(
    resolve(root, "packages/resolve-server/dist/index.js"),
    "resolve_doctor",
    { RESOLVE_PYTHON: process.env.RESOLVE_PYTHON, RESOLVE_SCRIPT_API: process.env.RESOLVE_SCRIPT_API },
  );
  assert.ok(msg.result, `no result: ${JSON.stringify(msg)}`);
});

test("integration: capcut_doctor returns structured result", { skip: !hasCapCut }, async () => {
  const { msg } = await callTool(
    resolve(root, "packages/capcut-server/dist/index.js"),
    "capcut_doctor",
    { CAPCUT_CLI: process.env.CAPCUT_CLI },
  );
  assert.ok(msg.result, `no result: ${JSON.stringify(msg)}`);
});
