#!/usr/bin/env node
/**
 * Smoke test: handshake MCP lewat stdio ke kedua server, lalu cetak
 * nama + jumlah tool yang benar-benar teregistrasi.
 *
 *   node scripts/smoke.mjs
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const servers = [
  {
    name: "resolve-mcp",
    entry: "packages/resolve-server/dist/index.js",
    expected: 24,
  },
  {
    name: "capcut-mcp",
    entry: "packages/capcut-server/dist/index.js",
    expected: 22,
  },
];

function handshake(entry, toolCall) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [resolve(root, entry)], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let buffer = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`timeout; stderr: ${stderr}`));
    }, 15000);

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id === 2 && !toolCall) {
          clearTimeout(timer);
          child.kill();
          resolvePromise({ tools: msg.result?.tools ?? [] });
          return;
        }
        if (msg.id === 2 && toolCall) {
          send({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: toolCall.name, arguments: toolCall.arguments },
          });
          return;
        }
        if (msg.id === 3) {
          clearTimeout(timer);
          child.kill();
          resolvePromise({ call: msg.result ?? { error: msg.error } });
        }
      }
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    const send = (payload) => child.stdin.write(JSON.stringify(payload) + "\n");

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "smoke", version: "0.0.0" },
      },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  });
}

let failed = false;

for (const server of servers) {
  try {
    const { tools } = await handshake(server.entry);
    const ok = tools.length === server.expected;
    if (!ok) failed = true;
    console.log(`${ok ? "OK  " : "FAIL"} ${server.name}: ${tools.length} tool (harap ${server.expected})`);
    for (const tool of tools) {
      console.log(`       - ${tool.name}`);
    }
  } catch (error) {
    failed = true;
    console.log(`FAIL ${server.name}: ${error instanceof Error ? error.message : error}`);
  }
}

process.exit(failed ? 1 : 0);
