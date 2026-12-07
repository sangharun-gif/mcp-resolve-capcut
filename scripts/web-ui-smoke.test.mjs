import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = 3099;
const baseUrl = `http://127.0.0.1:${port}`;

async function waitForHealth(timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return response.json();
    } catch {
      // Server belum siap.
    }
    await delay(500);
  }
  throw new Error("Web UI tidak siap dalam batas waktu.");
}

test("web UI health dan command dasar berfungsi", async () => {
  const server = spawn(process.execPath, ["web/server.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      CAPCUT_CLI: process.env.CAPCUT_CLI || "/Users/mac/.npm-global/bin/capcut",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  server.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  try {
    const health = await waitForHealth();
    assert.equal(health.ok, true);
    assert.equal(health.resolve.length, 6);
    assert.equal(health.capcut.length, 8);

    const resolveResponse = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        server: "resolve",
        command: "resolveListProjects",
        args: {},
      }),
    });
    const resolveData = await resolveResponse.json();
    assert.equal(resolveData.ok, true);
    assert.ok(Array.isArray(resolveData.result.projects));

    const initResponse = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        server: "capcut",
        command: "capcutInitDraft",
        args: { name: `web-ui-smoke-${Date.now()}`, ratio: "16:9" },
      }),
    });
    const initData = await initResponse.json();
    assert.equal(initData.ok, true);
    assert.ok(initData.result.draft_path);

    const infoResponse = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        server: "capcut",
        command: "capcutGetDraftInfo",
        args: { draft_path: initData.result.draft_path },
      }),
    });
    const infoData = await infoResponse.json();
    assert.equal(infoData.ok, true);
    assert.equal(infoData.result.name.startsWith("web-ui-smoke-"), true);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
    if (stderr.trim()) {
      // Biarkan output tersedia saat debugging, tetapi tidak gagalkan tes.
    }
  }
});