import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { rmSync, statSync } from "node:fs";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function resolveCapCutCli() {
  if (process.env.CAPCUT_CLI) return process.env.CAPCUT_CLI;
  for (const directory of (process.env.PATH || "").split(pathDelimiter())) {
    const candidate = join(directory, "capcut");
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Tidak ada di direktori ini.
    }
  }
  return null;
}

function pathDelimiter() {
  return process.platform === "win32" ? ";" : ":";
}

const capcutCli = resolveCapCutCli();

test("web UI health dan command dasar berfungsi", async () => {
  const server = spawn(process.execPath, ["web/server.mjs"], {
    cwd: root,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      ...(capcutCli ? { CAPCUT_CLI: capcutCli } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  let draftPath = null;
  server.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  let baseUrl;
  try {
    const deadline = Date.now() + 120000;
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
    const csrfToken = health.csrfToken;
    assert.ok(csrfToken);

    const resolveResponse = await fetch(`${baseUrl}/api/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        server: "resolve",
        command: "resolveListProjects",
        args: {},
      }),
    });
    const resolveData = await resolveResponse.json();
    assert.equal(resolveData.ok, true);
    assert.ok(Array.isArray(resolveData.result.projects));

    if (capcutCli) {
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
      draftPath = initData.result.draft_path;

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
    }
  } finally {
    if (draftPath) {
      try {
        rmSync(draftPath, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup.
      }
    }
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});