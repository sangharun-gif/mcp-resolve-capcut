import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { after, test } from "node:test";
import vm from "node:vm";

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
    assert.equal(health.resolve.length, 16);
    assert.equal(health.capcut.length, 14);
    assert.ok(health.csrfToken);

    const html = await (await fetch(baseUrl)).text();
    assert.match(html, /<meta name="csrf-token"/);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});

test("web UI diagnostic bundle endpoint", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const bundle = await (await fetch(`${baseUrl}/api/diagnostic-bundle`)).json();
    assert.ok(bundle.generated_at);
    assert.equal(bundle.tool_counts.resolve, 16);
    assert.equal(bundle.tool_counts.capcut, 14);
    assert.ok(Array.isArray(bundle.env_keys));
    assert.ok(bundle.resolve_doctor);
    assert.ok(bundle.capcut_doctor);
    const html = await (await fetch(baseUrl)).text();
    assert.match(html, /id="exportBundle"/);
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

test("web UI has command fallback", async () => {
  const { server, baseUrl } = await startServer();
  try {
    const html = await (await fetch(baseUrl)).text();
    assert.match(html, /window\.__COMMAND_CATALOG__/);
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

const smartFakeCliPath = path.join(os.tmpdir(), `capcut-web-smart-${process.pid}.mjs`);
const smartFakeCli = `#!/usr/bin/env node
const argv = process.argv.slice(2);
function out(value) { process.stdout.write(JSON.stringify(value)); process.exit(0); }
if (argv[0] === "info") {
  out({ id: "d", name: "Draft", duration_us: 4000000, fps: 24, width: 1080, height: 1920, ratio: "9:16", tracks: 2, segments: 3, platform: "CapCut", material_types: 1, materials_with_items: 1, material_summary: [] });
}
if (argv[0] === "render") {
  const fpsIndex = argv.indexOf("--fps");
  const fps = fpsIndex >= 0 ? Number(argv[fpsIndex + 1]) : 30;
  out({ ok: true, executed: true, output: argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : "/tmp/preview.mp4", width: 960, height: 540, fps, videoSegments: 1, audioSegments: 0, textOverlays: 0, overlaySegments: 0, skipped: [], quality: { mode: "crf", crf: 28 }, fidelity: { faithful: true, dropped: {}, checked: [] }, verification: { verified: true, within_tolerance: true } });
}
if (argv[0] === "add-video") {
  const widthIndex = argv.indexOf("--width");
  const heightIndex = argv.indexOf("--height");
  out({ ok: true, segment_id: "seg", material_id: "mat", track_id: "track", path: argv[2], start_us: 0, duration_us: 1000000, duration_source: "argument", width: widthIndex >= 0 ? Number(argv[widthIndex + 1]) : 640, height: heightIndex >= 0 ? Number(argv[heightIndex + 1]) : 480, media_probe: null, registration: "draft_materials" });
}
process.stderr.write(JSON.stringify({ error: "unexpected command: " + argv.join(" ") }));
process.exit(1);
`;
fs.writeFileSync(smartFakeCliPath, smartFakeCli);
fs.chmodSync(smartFakeCliPath, 0o755);

test("web UI applies smart defaults from draft metadata", async () => {
  const { server, baseUrl } = await startServer({ CAPCUT_CLI: smartFakeCliPath });
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    const csrfToken = health.csrfToken;
    async function run(command, args) {
      const resp = await fetch(`${baseUrl}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ server: "capcut", command, args }),
      });
      return { status: resp.status, body: await resp.json() };
    }

    const rendered = await run("capcutRender", { draft_path: "/tmp/draft", output_path: "/tmp/out.mp4" });
    assert.equal(rendered.status, 200);
    assert.equal(rendered.body.ok, true);
    assert.equal(rendered.body.result.fps, 24);

    const renderedExplicit = await run("capcutRender", { draft_path: "/tmp/draft", output_path: "/tmp/out.mp4", fps: 60 });
    assert.equal(renderedExplicit.status, 200);
    assert.equal(renderedExplicit.body.result.fps, 60);

    const added = await run("capcutAddVideo", {
      draft_path: "/tmp/draft",
      path: "/tmp/clip.mp4",
      start_us: 0,
      duration_us: 0,
    });
    assert.equal(added.status, 200);
    assert.equal(added.body.ok, true);
    // Hanya FPS yang diisi otomatis; dimensi tetap diprobe CLI.
    assert.equal(added.body.result.width, 640);
    assert.equal(added.body.result.height, 480);

    const addedExplicit = await run("capcutAddVideo", {
      draft_path: "/tmp/draft",
      path: "/tmp/clip.mp4",
      start_us: 0,
      duration_us: 0,
      width: 320,
      height: 240,
    });
    assert.equal(addedExplicit.status, 200);
    assert.equal(addedExplicit.body.result.width, 320);
    assert.equal(addedExplicit.body.result.height, 240);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
  }
});

const hangDir = fs.mkdtempSync(path.join(os.tmpdir(), "web-ui-timeout-"));
const hangScriptPath = path.join(hangDir, "hang.mjs");
const hangPidPath = path.join(hangDir, "hang.pid");
fs.writeFileSync(
  hangScriptPath,
  `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
writeFileSync(process.env.HANG_PID_FILE, String(process.pid));
setInterval(() => {}, 1000);
`,
);
fs.chmodSync(hangScriptPath, 0o755);

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

async function waitForPidFile(file, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(file)) {
      const pid = Number(fs.readFileSync(file, "utf8").trim());
      if (Number.isInteger(pid) && pid > 0) return pid;
    }
    await delay(50);
  }
  return null;
}

async function waitForProcessExit(pid, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processAlive(pid)) return true;
    await delay(50);
  }
  return false;
}

for (const scenario of [
  {
    name: "capcut-cli",
    env: () => ({ CAPCUT_CLI: hangScriptPath }),
    body: { server: "capcut", command: "capcutGetDraftInfo", args: { draft_path: "/tmp/draft" } },
  },
  {
    name: "helper Resolve",
    env: () => ({
      RESOLVE_PYTHON: hangScriptPath,
      RESOLVE_BRIDGE_SCRIPT: path.join(hangDir, "unused.py"),
    }),
    body: { server: "resolve", command: "resolveListProjects", args: {} },
  },
]) {
  test(`web UI timeout membunuh proses ${scenario.name}`, async () => {
    fs.rmSync(hangPidPath, { force: true });
    const { server, baseUrl } = await startServer({
      ...scenario.env(),
      HANG_PID_FILE: hangPidPath,
      WEB_UI_COMMAND_TIMEOUT_MS: "1000",
    });
    try {
      const health = await (await fetch(`${baseUrl}/api/health`)).json();
      const resp = await fetch(`${baseUrl}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": health.csrfToken },
        body: JSON.stringify(scenario.body),
      });
      assert.equal(resp.status, 504);

      const pid = await waitForPidFile(hangPidPath);
      assert.ok(pid, "proses tidak menulis PID");
      assert.equal(await waitForProcessExit(pid), true, `proses ${pid} masih hidup`);
    } finally {
      server.kill("SIGTERM");
      await new Promise((done) => server.on("exit", done));
    }
  });
}

test("web UI bisa membatalkan render Resolve saat command lain berjalan", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "web-ui-resolve-cancel-"));
  const fakePython = path.join(dir, "fake-python.mjs");
  fs.writeFileSync(
    fakePython,
    `#!/usr/bin/env node
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  const request = JSON.parse(raw);
  if (request.op === "list_projects") {
    process.stdout.write(JSON.stringify(["Project A"]));
    return;
  }
  if (request.op === "cancel_render") {
    process.stdout.write(JSON.stringify({ ok: true, stopped: false }));
    return;
  }
  process.stderr.write(JSON.stringify({ error: "unexpected op: " + request.op }));
  process.exit(1);
});
`,
  );
  fs.chmodSync(fakePython, 0o755);

  const { server, baseUrl } = await startServer({
    RESOLVE_PYTHON: fakePython,
    RESOLVE_BRIDGE_SCRIPT: path.join(dir, "unused.py"),
    WEB_UI_TEST_COMMAND_DELAY_MS: "300",
  });
  try {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    const run = (command) =>
      fetch(`${baseUrl}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": health.csrfToken },
        body: JSON.stringify({ server: "resolve", command, args: {} }),
      });

    const running = run("resolveListProjects");
    await delay(100);
    const cancelled = await run("resolveCancelRender");
    assert.equal(cancelled.status, 200);
    const body = await cancelled.json();
    assert.equal(body.ok, true);
    assert.equal(body.result.stopped, false);

    assert.equal((await running).status, 200);
  } finally {
    server.kill("SIGTERM");
    await new Promise((done) => server.on("exit", done));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("web UI run/cancel mempertahankan status dan mengabaikan cancel lama", async () => {
  const elements = new Map();
  const makeElement = (id = "") => ({
    id,
    value: "",
    textContent: "",
    innerHTML: "",
    className: "",
    style: {},
    disabled: false,
    children: [],
    listeners: {},
    appendChild(child) {
      this.children.push(child);
      if (this.id === "command" && !this.value) this.value = child.value;
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
  });
  const getElement = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  getElement("program").value = "resolve";
  getElement("command").value = "resolveListProjects";

  const catalog = {
    resolve: [
      { id: "resolveListProjects", label: "Daftar project", fields: [] },
      { id: "resolveCancelRender", label: "Batalkan render", fields: [] },
    ],
    capcut: [],
  };
  const originalRuns = [];
  const cancels = [];
  const jsonResponse = (body, status = 200) => ({
    status,
    ok: status < 400,
    json: async () => body,
  });

  const fetchMock = async (url, options = {}) => {
    if (url === "/api/commands") return jsonResponse(catalog);
    if (url === "/api/health") return jsonResponse({ ok: true, capcutCli: false });
    if (url === "/api/resolve-status") return jsonResponse({ ok: true });
    if (url === "/api/run") {
      const body = JSON.parse(options.body);
      let resolve;
      const promise = new Promise((done) => {
        resolve = done;
      });
      const deferred = { resolve, promise };
      if (body.command === "resolveCancelRender") cancels.push(deferred);
      else originalRuns.push(deferred);
      return promise;
    }
    throw new Error("unexpected fetch: " + url);
  };

  const context = vm.createContext({
    document: {
      getElementById: getElement,
      querySelector: (selector) => (selector.includes("csrf-token") ? { content: "token" } : null),
      createElement: () => makeElement(),
    },
    window: { __COMMAND_CATALOG__: catalog },
    fetch: fetchMock,
    AbortController,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });

  const html = fs.readFileSync(path.join(root, "web/index.html"), "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInContext(script, context);

  const runClick = getElement("run").listeners.click;
  const status = getElement("status");

  const run1 = runClick();
  await delay(0);
  assert.equal(status.textContent, "Menjalankan...");
  const cancel1 = getElement("cancel").onclick();
  await delay(0);
  cancels[0].resolve(jsonResponse({ ok: true, result: { stopped: false } }));
  await cancel1;
  assert.equal(status.textContent, "Resolve melaporkan render tidak berhenti.");
  originalRuns[0].resolve(jsonResponse({ ok: true, result: {} }));
  await run1;
  assert.equal(status.textContent, "Resolve melaporkan render tidak berhenti.");

  const run2 = runClick();
  await delay(0);
  const cancel2 = getElement("cancel").onclick();
  await delay(0);
  originalRuns[1].resolve(jsonResponse({ ok: true, result: {} }));
  await run2;

  const run3 = runClick();
  await delay(0);
  assert.equal(status.textContent, "Menjalankan...");
  cancels[1].resolve(jsonResponse({ ok: true, result: { stopped: false } }));
  await cancel2;
  assert.equal(status.textContent, "Menjalankan...");

  originalRuns[2].resolve(jsonResponse({ ok: true, result: {} }));
  await run3;
  assert.equal(status.textContent, "Berhasil.");
});

after(() => {
  fs.rmSync(hangDir, { recursive: true, force: true });
});
