import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("web UI menolak CSRF token yang hilang atau salah", async () => {
  const server = spawn(process.execPath, ["web/server.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  server.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  try {
    const deadline = Date.now() + 120000;
    let baseUrl;
    while (Date.now() < deadline && !baseUrl) {
      const match = stderr.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) baseUrl = `http://127.0.0.1:${match[1]}`;
      else await delay(250);
    }
    if (!baseUrl) throw new Error(`Web UI tidak siap. stderr: ${stderr}`);

    const healthResponse = await fetch(`${baseUrl}/api/health`);
    const health = await healthResponse.json();
    assert.equal(health.ok, true);
    const csrfToken = health.csrfToken;
    assert.ok(csrfToken);

    const body = JSON.stringify({
      server: "resolve",
      command: "resolveListProjects",
      args: {},
    });

    const missingResponse = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    const missingData = await missingResponse.json();
    assert.equal(missingResponse.status, 403);
    assert.equal(missingData.ok, false);

    const wrongResponse = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": "token-salah",
      },
      body,
    });
    const wrongData = await wrongResponse.json();
    assert.equal(wrongResponse.status, 403);
    assert.equal(wrongData.ok, false);

    const validResponse = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body,
    });
    const validData = await validResponse.json();
    assert.equal(validResponse.status, 200);
    assert.equal(validData.ok, true);
    assert.ok(Array.isArray(validData.result.projects));
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});