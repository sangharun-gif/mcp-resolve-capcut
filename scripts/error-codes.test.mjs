#!/usr/bin/env node
/**
 * Regresi kode error stabil kedua server.
 *
 * Setiap kegagalan harus membawa `structuredContent` berisi
 * `{ code, message, hint? }` dengan `code` yang stabil, tanpa mengubah teks
 * `Error: ...` yang sudah dibaca client lama. Subtes di bawah memicu satu
 * kondisi per kode memakai CLI/helper palsu, plus kondisi yang dibentuk SDK
 * sendiri (validasi argumen, tool tidak dikenal).
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  capcutServerPath,
  openMcpSession,
  resolveServerPath,
  skipOnWindows,
} from "./mcp-test-harness.mjs";

const SEG = "segment-1";
const DRAFT = "/tmp/draft/draft_content.json";

/** CLI palsu: tulis apa yang diminta lalu keluar dengan kode tertentu. */
const fakeCli = ({ stdout = "", stderr = "", exit = 0 }) => `#!/usr/bin/env node
${stdout ? `process.stdout.write(${JSON.stringify(stdout)});` : ""}
${stderr ? `process.stderr.write(${JSON.stringify(stderr)});` : ""}
process.exit(${exit});
`;

/**
 * Helper "Python" palsu: baca request sampai EOF dulu (seperti helper asli),
 * baru tulis hasil/error. Tanpa itu bridge bisa kena EPIPE sebelum sempat
 * membaca stderr.
 */
const fakeBridge = ({ stdout = "", stderr = "", exit = 0 }) => `#!/usr/bin/env node
await new Promise((done) => process.stdin.on("end", done).on("data", () => {}));
${stdout ? `process.stdout.write(${JSON.stringify(stdout)});` : ""}
${stderr ? `process.stderr.write(${JSON.stringify(stderr)});` : ""}
process.exit(${exit});
`;

/** Panggil satu tool lalu kembalikan hasilnya (bukan `undefined`). */
async function callTool(session, id, name, args) {
  const { error, result } = await session.request(id, "tools/call", { name, arguments: args });
  assert.equal(error, undefined, `JSON-RPC error tak terduga: ${error?.message}`);
  return result;
}

/** Jalankan `run` dengan sesi server baru; sesi selalu ditutup. */
async function withServer({ scriptPath, env, run }) {
  const session = openMcpSession({
    scriptPath,
    clientName: "error-codes-test",
    env,
    requestTimeoutMs: 20_000,
  });
  try {
    await session.initialize();
    return await run(session);
  } finally {
    session.stop();
  }
}

/** Pastikan hasil error membawa kode yang diharapkan dan teks lama tetap ada. */
function expectError(result, code, { hint = false } = {}) {
  assert.equal(result.isError, true, `harus isError, dapat: ${result.content?.[0]?.text}`);
  assert.match(result.content[0].text, /^Error: /, "teks error lama harus tetap ada");
  assert.equal(result.structuredContent?.code, code);
  assert.equal(typeof result.structuredContent.message, "string");
  assert.ok(result.structuredContent.message.length > 0, "message kosong");
  assert.equal(
    result.structuredContent.hint === undefined,
    !hint,
    hint ? "hint hilang" : "hint tak terduga",
  );
}

const capcutTool = (session, name, args, id = 2) => callTool(session, id, name, args);
const resolveTool = (session, args, id = 2) => callTool(session, id, "resolve_list_projects", args);

test("error tool membawa kode stabil", { skip: skipOnWindows }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "error-codes-"));
  const script = async (name, source) => {
    const path = join(dir, name);
    await writeFile(path, source);
    await chmod(path, 0o755);
    return path;
  };

  const failing = await script("cli-fail.mjs", fakeCli({ stderr: '{"error":"Volume must be >= 0"}', exit: 1 }));
  // `setInterval` menjaga proses tetap hidup; top-level await yang tak pernah
  // selesai justru membuat Node keluar sendiri (kode 13) sebelum timeout.
  const hanging = await script("cli-hang.mjs", "#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n");
  const garbage = await script("cli-garbage.mjs", fakeCli({ stdout: "bukan json" }));
  // Tanpa `process.exit`: keluar sebelum stdout 9 MB ter-flush membuat hasilnya
  // terpotong dan salah dikira output non-JSON.
  const huge = await script(
    "cli-huge.mjs",
    '#!/usr/bin/env node\nprocess.stdout.write("x".repeat(9 * 1024 * 1024));\n',
  );

  const notRunning = await script(
    "bridge-not-running.mjs",
    fakeBridge({
      stderr: JSON.stringify({
        error: 'DaVinci Resolve tidak berjalan: scriptapp("Resolve") mengembalikan None.',
        code: "resolve.not_running",
      }),
      exit: 1,
    }),
  );
  const bridgeCrashed = await script(
    "bridge-crashed.mjs",
    fakeBridge({ stderr: "Traceback (most recent call last): ...", exit: 1 }),
  );
  const bridgeGarbage = await script(
    "bridge-garbage.mjs",
    fakeBridge({ stdout: "bukan json" }),
  );
  const bridgeOutputMismatch = await script(
    "bridge-output-mismatch.mjs",
    fakeBridge({ stdout: JSON.stringify({ projects: 123 }) }),
  );

  const capcut = (env, run) =>
    withServer({ scriptPath: capcutServerPath, env, run });
  const resolve = (env, run) =>
    withServer({ scriptPath: resolveServerPath, env, run });

  try {
    await t.test("capcut.binary_missing", async () => {
      const result = await capcut({ CAPCUT_CLI: join(dir, "tidak-ada") }, (session) =>
        capcutTool(session, "capcut_get_draft_info", { draft_path: DRAFT }),
      );
      expectError(result, "capcut.binary_missing", { hint: true });
      assert.match(result.structuredContent.message, /tidak ditemukan/);
    });

    await t.test("capcut.command_failed meneruskan pesan CLI", async () => {
      const result = await capcut({ CAPCUT_CLI: failing }, (session) =>
        capcutTool(session, "capcut_set_volume", { draft_path: DRAFT, segment_id: SEG, volume: 0 }),
      );
      expectError(result, "capcut.command_failed");
      assert.match(result.structuredContent.message, /Volume must be >= 0/);
    });

    await t.test("capcut.timeout", async () => {
      const result = await capcut({ CAPCUT_CLI: hanging, CAPCUT_TIMEOUT_MS: "200" }, (session) =>
        capcutTool(session, "capcut_get_draft_info", { draft_path: DRAFT }),
      );
      expectError(result, "capcut.timeout", { hint: true });
      assert.match(result.structuredContent.message, /tidak selesai dalam 0\.2 detik/);
    });

    await t.test("capcut.invalid_output", async () => {
      const result = await capcut({ CAPCUT_CLI: garbage }, (session) =>
        capcutTool(session, "capcut_get_draft_info", { draft_path: DRAFT }),
      );
      expectError(result, "capcut.invalid_output");
      assert.match(result.structuredContent.message, /bukan JSON/);
    });

    await t.test("capcut.output_too_large", async () => {
      const result = await capcut({ CAPCUT_CLI: huge }, (session) =>
        capcutTool(session, "capcut_get_draft_info", { draft_path: DRAFT }),
      );
      expectError(result, "capcut.output_too_large");
      assert.match(result.structuredContent.message, /melebihi 8 MB/);
    });

    await t.test("capcut.invalid_arguments dari validasi server", async () => {
      const result = await capcut({ CAPCUT_CLI: failing }, (session) =>
        capcutTool(session, "capcut_init_draft", { name: "proj", width: 1280 }),
      );
      expectError(result, "capcut.invalid_arguments", { hint: true });
      assert.match(result.structuredContent.message, /width dan height/);
    });

    await t.test("tool.invalid_arguments dari validasi skema SDK", async () => {
      const result = await capcut({ CAPCUT_CLI: failing }, (session) =>
        capcutTool(session, "capcut_set_volume", { draft_path: DRAFT, segment_id: "x", volume: 1 }),
      );
      expectError(result, "tool.invalid_arguments", { hint: true });
      assert.match(result.structuredContent.message, /segment_id/);
    });

    await t.test("tool.not_found", async () => {
      const result = await capcut({ CAPCUT_CLI: failing }, (session) =>
        capcutTool(session, "capcut_tidak_ada", {}),
      );
      expectError(result, "tool.not_found");
    });

    const outputMismatchCli = await script(
      "cli-output-mismatch.mjs",
      fakeCli({ stdout: JSON.stringify({ id: 123 }) }),
    );

    await t.test("tool.output_mismatch dari validasi output SDK", async () => {
      const result = await capcut({ CAPCUT_CLI: outputMismatchCli }, (session) =>
        capcutTool(session, "capcut_get_draft_info", { draft_path: DRAFT }),
      );
      expectError(result, "tool.output_mismatch", { hint: true });
      assert.match(result.structuredContent.message, /Output validation error/);
    });

    await t.test("resolve.python_missing", async () => {
      const result = await resolve({ RESOLVE_PYTHON: join(dir, "python-tidak-ada") }, (session) =>
        resolveTool(session, {}),
      );
      expectError(result, "resolve.python_missing", { hint: true });
      assert.match(result.structuredContent.message, /Interpreter Python tidak ditemukan/);
    });

    await t.test("resolve.not_running diteruskan dari helper", async () => {
      const result = await resolve(
        { RESOLVE_PYTHON: process.execPath, RESOLVE_BRIDGE_SCRIPT: notRunning },
        (session) => resolveTool(session, {}),
      );
      expectError(result, "resolve.not_running");
      assert.match(result.structuredContent.message, /tidak berjalan/);
    });

    await t.test("resolve.bridge_failed saat stderr bukan JSON", async () => {
      const result = await resolve(
        { RESOLVE_PYTHON: process.execPath, RESOLVE_BRIDGE_SCRIPT: bridgeCrashed },
        (session) => resolveTool(session, {}),
      );
      expectError(result, "resolve.bridge_failed");
      assert.match(result.structuredContent.message, /Traceback/);
    });

    await t.test("resolve.output_invalid saat stdout bukan JSON", async () => {
      const result = await resolve(
        { RESOLVE_PYTHON: process.execPath, RESOLVE_BRIDGE_SCRIPT: bridgeGarbage },
        (session) => resolveTool(session, {}),
      );
      expectError(result, "resolve.output_invalid");
    });

    await t.test("tool.invalid_arguments dari validasi skema SDK (Resolve)", async () => {
      const result = await resolve(
        { RESOLVE_PYTHON: process.execPath, RESOLVE_BRIDGE_SCRIPT: bridgeCrashed },
        (session) => callTool(session, 2, "resolve_import_media", {}),
      );
      expectError(result, "tool.invalid_arguments", { hint: true });
      assert.match(result.structuredContent.message, /paths/);
    });

    await t.test("tool.invalid_arguments dari validasi index/name (Resolve)", async () => {
      const result = await resolve(
        { RESOLVE_PYTHON: process.execPath, RESOLVE_BRIDGE_SCRIPT: bridgeCrashed },
        (session) => callTool(session, 2, "resolve_set_current_timeline", {}),
      );
      expectError(result, "tool.invalid_arguments", { hint: true });
      assert.match(result.structuredContent.message, /index atau name/);
    });

    await t.test("tool.not_found (Resolve)", async () => {
      const result = await resolve(
        { RESOLVE_PYTHON: process.execPath, RESOLVE_BRIDGE_SCRIPT: bridgeCrashed },
        (session) => callTool(session, 2, "resolve_tidak_ada", {}),
      );
      expectError(result, "tool.not_found");
    });

    await t.test("tool.output_mismatch dari validasi output SDK (Resolve)", async () => {
      const result = await resolve(
        { RESOLVE_PYTHON: process.execPath, RESOLVE_BRIDGE_SCRIPT: bridgeOutputMismatch },
        (session) => callTool(session, 2, "resolve_list_projects", {}),
      );
      expectError(result, "tool.output_mismatch", { hint: true });
      assert.match(result.structuredContent.message, /Output validation error/);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
