import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function startServer(env = {}) {
  const server = spawn(process.execPath, ["web/server.mjs"], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: "0", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  server.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const deadline = Date.now() + 120000;
  let baseUrl;
  while (Date.now() < deadline && !baseUrl) {
    const match = stderr.match(/http:\/\/127\.0\.0\.1:(\d+)/);
    if (match) baseUrl = `http://127.0.0.1:${match[1]}`;
    else await delay(250);
  }
  if (!baseUrl) {
    server.kill("SIGTERM");
    throw new Error(`Web UI tidak siap. stderr: ${stderr}`);
  }
  return { server, baseUrl };
}

test("web UI health dan meta CSRF", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.resolve.length, 10);
    assert.equal(health.capcut.length, 8);
    assert.ok(health.csrfToken);

    const html = await (await fetch(baseUrl)).text();
    assert.match(html, /<meta name="csrf-token"/);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});

test("web UI menegakkan CSRF token", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    const csrfToken = health.csrfToken;
    const body = JSON.stringify({ server: "resolve", command: "perintah-tidak-ada", args: {} });

    const missing = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    assert.equal(missing.status, 403);
    assert.equal((await missing.json()).ok, false);

    const wrong = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": "token-salah" },
      body,
    });
    assert.equal(wrong.status, 403);
    assert.equal((await wrong.json()).ok, false);

    const valid = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body,
    });
    assert.equal(valid.status, 400);
    assert.equal((await valid.json()).ok, false);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});
test("web UI concurrency guard", async () => {
  const { server, baseUrl } = await startServer({ WEB_UI_TEST_COMMAND_DELAY_MS: "300" });
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    const csrfToken = health.csrfToken;
    const body = JSON.stringify({ server: "resolve", command: "resolveListProjects", args: {} });

    const [first, second] = await Promise.all([
      fetch(`${baseUrl}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body,
      }),
      fetch(`${baseUrl}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body,
      }),
    ]);

    const statuses = [first.status, second.status].sort();
    assert.ok(statuses.includes(409), `expected a 409, got ${statuses}`);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});

test("web UI command timeout", async () => {
  const { server, baseUrl } = await startServer({
    WEB_UI_TEST_COMMAND_DELAY_MS: "200",
    WEB_UI_COMMAND_TIMEOUT_MS: "50",
  });
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    const csrfToken = health.csrfToken;
    const body = JSON.stringify({ server: "resolve", command: "resolveListProjects", args: {} });

    const resp = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body,
    });
    assert.equal(resp.status, 504);
    assert.equal((await resp.json()).ok, false);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});
