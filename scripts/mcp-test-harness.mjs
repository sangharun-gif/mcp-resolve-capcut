#!/usr/bin/env node
/**
 * Helper bersama untuk tes yang menjalankan server MCP sungguhan lewat stdio.
 *
 * `openMcpSession` adalah satu-satunya tempat yang spawn server, mem-parse
 * balasan JSON-RPC, dan menyediakan `request`/`waitForExit`. Tes proses yatim
 * (SIGTERM/EOF) memakai pola yang sama: wrapper `sh` yang meninggalkan
 * `sleep 30` sebagai cucu, menunggu PID tercatat di file, lalu memastikan proses
 * benar-benar mati — bagian itu ada di sini supaya tidak disalin ke tiap tes.
 *
 *   npm test
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const capcutBridgePath = resolve(
  repoRoot,
  "packages/capcut-server/dist/capcut-bridge.js",
);
export const capcutServerPath = resolve(
  repoRoot,
  "packages/capcut-server/dist/index.js",
);
export const resolveServerPath = resolve(
  repoRoot,
  "packages/resolve-server/dist/index.js",
);

const PIDFILE_TIMEOUT_MS = 5000;
const DEATH_TIMEOUT_MS = 5000;
// Jauh di atas durasi tes: yang diuji jalur penghentian, bukan timeout CLI.
const CLI_TIMEOUT_MS = 600000;

/** Kill seluruh process group butuh POSIX; Windows belum diuji di sini. */
export const skipOnWindows =
  process.platform === "win32" ? "process group POSIX saja" : false;

/**
 * Wrapper yang meniru CLI menggantung (`sh`, `npm exec`, ...): mencatat PID-nya
 * sendiri (kalau env-nya diset) dan PID cucunya, lalu menunggu selamanya.
 */
const HANGING_WRAPPER = `#!/bin/sh
[ -n "$CAPCUT_TEST_WRAPPER_PIDFILE" ] && echo "$$" > "$CAPCUT_TEST_WRAPPER_PIDFILE"
sleep 30 &
echo "$!" > "$CAPCUT_TEST_PIDFILE"
wait
`;

/**
 * Buat direktori temp berisi wrapper penggantung beserta pidfile-nya.
 * Kembalikan `dir` supaya pemanggil bisa membersihkannya.
 */
export async function createHangingCli(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  const wrapper = join(dir, "wrapper.sh");
  await writeFile(wrapper, HANGING_WRAPPER);
  await chmod(wrapper, 0o755);
  return {
    dir,
    wrapper,
    grandchildPidfile: join(dir, "grandchild.pid"),
    wrapperPidfile: join(dir, "wrapper.pid"),
    draftPath: join(dir, "draft_content.json"),
  };
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: proses ada tetapi milik user lain.
    return error.code === "EPERM";
  }
}

export async function waitForDeath(pid) {
  const deadline = Date.now() + DEATH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (!isAlive(pid)) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return !isAlive(pid);
}

/** Tunggu proses mencatat PID-nya; tanpa ini tes bisa balapan dengan timeout. */
export async function waitForPidfile(path, label = "PID") {
  const deadline = Date.now() + PIDFILE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const pid = Number((await readFile(path, "utf8")).trim());
      if (Number.isInteger(pid) && pid > 1) return pid;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(
    `${label} tidak muncul di ${path} dalam ${PIDFILE_TIMEOUT_MS} ms`,
  );
}

/** Bunuh sisa proses dari tes yang gagal; aman untuk PID kosong/sudah mati. */
function killPids(pids) {
  for (const pid of pids) {
    if (!pid || !isAlive(pid)) continue;
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Sudah berhenti.
    }
  }
}

/** Bersihkan proses sisa dan direktori temp milik satu tes. */
export async function teardown({ dir, pids = [] } = {}) {
  killPids(pids);
  if (dir) await rm(dir, { recursive: true, force: true });
}

/**
 * Buka sesi stdio ke sebuah server MCP: spawn, parsing satu balasan JSON-RPC per
 * baris, lalu sediakan `send`/`request`/`initialize`/`stop`.
 *
 * Dipakai tes metadata tool (butuh balasan ber-id) dan skenario penghentian
 * (butuh `messages`, `waitForExit`, dan `server` untuk sinyal/EOF).
 */
export function openMcpSession({
  scriptPath,
  clientName = "mcp-test",
  env = {},
  requestTimeoutMs = 15_000,
}) {
  const server = spawn(process.execPath, [scriptPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });

  /** Balasan JSON-RPC yang sudah utuh, untuk memastikan server belum menjawab. */
  const messages = [];
  const waiters = new Map();
  let stderr = "";
  let buffer = "";

  server.stderr.setEncoding("utf8");
  server.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  server.stdout.setEncoding("utf8");
  server.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        // Baris parsial; diabaikan.
      }
      if (!message) continue;
      messages.push(message);
      const done = waiters.get(message.id);
      waiters.delete(message.id);
      done?.(message);
    }
  });

  const exit = new Promise((done, fail) => {
    server.once("exit", (code, signal) => done({ code, signal }));
    server.once("error", fail);
  });
  // Ditangani di waitForExit; jangan jadi unhandled rejection saat teardown.
  exit.catch(() => {});

  const send = (payload) => server.stdin.write(JSON.stringify(payload) + "\n");

  function stderrText() {
    return stderr.trim();
  }

  /** Kirim request dan tunggu balasan dengan id yang sama. */
  function request(id, method, params) {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => {
        waiters.delete(id);
        fail(
          new Error(
            `${method} tanpa balasan dalam ${requestTimeoutMs} ms ` +
              `(stderr: ${stderrText()})`,
          ),
        );
      }, requestTimeoutMs);
      waiters.set(id, (message) => {
        clearTimeout(timer);
        done(message);
      });
      send({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
    });
  }

  /** Handshake MCP; mengembalikan hasil `initialize`. */
  async function initialize() {
    const { result } = await request(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: clientName, version: "0.0.0" },
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return result;
  }

  /** Gagal bila server tidak keluar sendiri dalam `timeoutMs`. */
  async function waitForExit({ timeoutMs, reason }) {
    let timer;
    try {
      return await Promise.race([
        exit,
        new Promise((_, fail) => {
          timer = setTimeout(
            () => fail(new Error(`${reason} dalam ${timeoutMs} ms (stderr: ${stderrText()})`)),
            timeoutMs,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Hentikan server bila masih hidup (dipakai di blok finally). */
  function stop() {
    if (server.exitCode === null && server.signalCode === null) {
      try {
        server.kill("SIGKILL");
      } catch {
        // Sudah berhenti.
      }
    }
  }

  return { server, messages, send, request, initialize, waitForExit, stderrText, stop };
}

/**
 * Jalankan server MCP CapCut lewat stdio dengan `CAPCUT_CLI` menunjuk wrapper
 * yang menggantung, lalu sediakan helper untuk mengirim pesan dan menunggu
 * server keluar.
 */
function startMcpSession({ wrapper, grandchildPidfile, wrapperPidfile, clientName }) {
  const session = openMcpSession({
    scriptPath: capcutServerPath,
    clientName,
    env: {
      CAPCUT_CLI: wrapper,
      CAPCUT_TIMEOUT_MS: String(CLI_TIMEOUT_MS),
      CAPCUT_TEST_PIDFILE: grandchildPidfile,
      CAPCUT_TEST_WRAPPER_PIDFILE: wrapperPidfile,
    },
  });

  /** Handshake + satu tool call; mengembalikan id tool call tersebut. */
  function callTool(name, args, id = 2) {
    session.send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: clientName, version: "0.0.0" },
      },
    });
    session.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    session.send({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: args },
    });
    return id;
  }

  return { ...session, callTool };
}

/**
 * Skenario penghentian yang dipakai tes SIGTERM dan EOF stdin: satu tool call
 * sedang menunggu CLI penggantung, lalu `stop(session)` memicu server berhenti.
 * Server harus keluar sendiri (kode 0, bukan mati oleh sinyal) dan CLI beserta
 * cucunya harus mati — bukan jadi proses yatim.
 *
 * `cause` dipakai di pesan kegagalan, mis. "setelah SIGTERM".
 * `assertRunning` opsional untuk pemeriksaan tambahan selagi CLI masih hidup.
 */
export async function runHangingCliScenario({
  prefix,
  clientName,
  stop,
  reason,
  exitTimeoutMs,
  cause,
  assertRunning,
}) {
  const cli = await createHangingCli(prefix);
  let session;
  let wrapperPid;
  let grandchildPid;

  try {
    session = startMcpSession({ ...cli, clientName });
    session.callTool("capcut_get_draft_info", { draft_path: cli.draftPath });

    // PID tercatat = tool call sudah sampai ke bridge dan CLI sedang berjalan.
    wrapperPid = await waitForPidfile(cli.wrapperPidfile, "PID CLI");
    grandchildPid = await waitForPidfile(cli.grandchildPidfile, "PID cucu");
    assert.ok(isAlive(wrapperPid), `CLI (pid ${wrapperPid}) harus masih hidup`);
    assertRunning?.(session);

    stop(session);

    const { code, signal } = await session.waitForExit({
      timeoutMs: exitTimeoutMs,
      reason,
    });
    assert.equal(
      signal,
      null,
      `server harus keluar sendiri lewat handler, bukan mati oleh sinyal (stderr: ${session.stderrText()})`,
    );
    assert.equal(
      code,
      0,
      `exit code server: ${code} (stderr: ${session.stderrText()})`,
    );

    assert.ok(
      await waitForDeath(wrapperPid),
      `capcut-cli (pid ${wrapperPid}) masih hidup ${cause}`,
    );
    assert.ok(
      await waitForDeath(grandchildPid),
      `proses cucu (pid ${grandchildPid}, "sleep 30") masih hidup ${cause} — ` +
        `pembersihan saat exit tidak berjalan`,
    );
  } finally {
    session?.stop();
    await teardown({ dir: cli.dir, pids: [grandchildPid, wrapperPid] });
  }
}
