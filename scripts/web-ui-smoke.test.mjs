import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("web UI health dan validasi request berfungsi", async () => {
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
    assert.equal(health.resolve.length, 6);
    assert.equal(health.capcut.length, 8);
    assert.ok(health.csrfToken);

    const htmlResponse = await fetch(baseUrl);
    const html = await htmlResponse.text();
    assert.match(html, /<meta name="csrf-token"/);

    const response = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": health.csrfToken,
      },
      body: JSON.stringify({
        server: "resolve",
        command: "perintah-tidak-ada",
        args: {},
      }),
    });
    const data = await response.json();
    assert.equal(response.status, 400);
    assert.equal(data.ok, false);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});