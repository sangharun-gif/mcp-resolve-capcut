import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { test } from "node:test";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const servers = [
  { name: "resolve-mcp", package: "@mcp/resolve-server", expected: 24 },
  { name: "capcut-mcp", package: "@mcp/capcut-server", expected: 22 },
];

function handshake(binPath) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(binPath, [], { stdio: ["pipe", "pipe", "pipe"] });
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
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 2) {
          clearTimeout(timer);
          child.kill();
          resolvePromise(message.result?.tools ?? []);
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
        clientInfo: { name: "packed-bin-smoke", version: "0.0.0" },
      },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  });
}

function spawnProcess(command) {
  return spawn(command, [], { stdio: ["pipe", "pipe", "pipe"] });
}

test("packed bins expose the expected tools", async () => {
  const packDir = await mkdtemp(join(tmpdir(), "mcp-pack-"));
  const projectDir = await mkdtemp(join(tmpdir(), "mcp-install-"));
  try {
    for (const server of servers) {
      execFileSync(
        "npm",
        ["pack", "-w", server.package, "--pack-destination", packDir],
        { cwd: root, stdio: "pipe" },
      );
    }
    const tarballs = readdirSync(packDir).map((file) => join(packDir, file));
    execFileSync(
      "npm",
      ["install", ...tarballs, "--prefix", projectDir, "--no-save", "--ignore-scripts"],
      { stdio: "pipe" },
    );

    for (const server of servers) {
      const binPath = join(projectDir, "node_modules", ".bin", server.name);
      const tools = await handshake(binPath);
      assert.equal(
        tools.length,
        server.expected,
        `${server.name}: expected ${server.expected} tools, got ${tools.length}`,
      );
    }
  } finally {
    await rm(packDir, { recursive: true, force: true });
    await rm(projectDir, { recursive: true, force: true });
  }
});