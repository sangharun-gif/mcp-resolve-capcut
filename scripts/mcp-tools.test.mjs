#!/usr/bin/env node
/**
 * Regresi metadata tool MCP: anotasi (readOnlyHint/destructiveHint/
 * idempotentHint/openWorldHint) dan outputSchema yang dipakai client untuk
 * memutuskan apakah sebuah tool boleh dipanggil otomatis.
 *
 * Yang diperiksa lewat `tools/list` dari kedua server:
 * - setiap tool punya keempat hint bertipe boolean;
 * - hanya tool baca (info/list) yang `readOnlyHint: true`, dan tool baca tidak
 *   pernah `destructiveHint: true` (aturan spec MCP);
 * - setiap tool punya outputSchema objek.
 *
 * Lalu satu `tools/call` ke server CapCut memastikan hasil sukses membawa
 * `structuredContent` yang lolos validasi outputSchema, dan hasil error tetap
 * `isError` tanpa structuredContent.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  capcutServerPath,
  openMcpSession,
  resolveServerPath,
} from "./mcp-test-harness.mjs";

/** CLI palsu: sukses dengan JSON `set_volume`; volume 0 = jalur error. */
const FAKE_CLI = `#!/usr/bin/env node
const argv = process.argv.slice(2);
if (argv[argv.length - 1] === "0") {
  process.stderr.write(JSON.stringify({ error: "volume 0 ditolak" }));
  process.exit(1);
}
process.stdout.write(JSON.stringify({
  ok: true,
  id: "seg-1",
  segment_id: "seg-1",
  old_volume: 1,
  new_volume: 2,
}));
`;

/** ID segment harus ≥ 6 karakter (batas skema input CapCut). */
const SEG = "segment-1";

/**
 * Helper Python palsu: `import_timeline` sukses, `get_render_status`
 * mengembalikan partial failure untuk job "missing".
 */
const FAKE_RESOLVE_BRIDGE = `import json, sys
request = json.load(sys.stdin)
if request.get("op") == "import_timeline":
    print(json.dumps({"ok": True, "name": "Imported Timeline"}))
else:
    job_ids = request.get("job_ids") or ["job-1"]
    if job_ids[0] == "missing":
        print(json.dumps({
            "ok": False,
            "jobs": [{"job_id": "missing", "status": "Error", "error": "Job not found"}],
            "count": 1,
            "errors": [{"job_id": "missing", "error": "Job not found"}],
        }))
    else:
        print(json.dumps({
            "ok": True,
            "jobs": [{"job_id": "job-1", "status": "Complete", "completion_percentage": 100}],
            "count": 1,
            "errors": [],
        }))
`;

/**
 * Helper Python palsu untuk mode tunggu: poll pertama masih `Rendering`, poll
 * berikutnya `Complete`. Jumlah poll disimpan di file supaya tes membuktikan
 * server benar-benar memanggil ulang, bukan mengarang hasil akhir.
 */
const FAKE_WAIT_BRIDGE = `import json, os, sys
request = json.load(sys.stdin)
counter_path = os.environ["RESOLVE_TEST_COUNTER"]
try:
    polls = int(open(counter_path).read() or "0")
except (OSError, ValueError):
    polls = 0
open(counter_path, "w").write(str(polls + 1))
if polls == 0:
    job = {"job_id": "job-1", "status": "Rendering", "completion_percentage": 40, "estimated_time_remaining_ms": 5000}
else:
    job = {"job_id": "job-1", "status": "Complete", "completion_percentage": 100, "estimated_time_remaining_ms": 0}
print(json.dumps({"ok": True, "jobs": [job], "count": 1, "errors": []}))
`;

/** Tool baca: satu-satunya yang boleh `readOnlyHint: true`. */
const READ_ONLY_TOOLS = new Set([
  "capcut_get_draft_info",
  "resolve_list_projects",
  "resolve_get_current_project",
  "resolve_list_timelines",
  "resolve_get_render_status",
  "resolve_list_timeline_items",
  "resolve_list_media_pool_items",
  "resolve_get_timeline_item",
  "resolve_doctor",
  "capcut_doctor",
  "capcut_enums",
  "capcut_catalogue",
]);

test("resolve_get_render_status lolos outputSchema lewat tools/call", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-render-status-"));
  const bridgePath = join(dir, "fake_resolve_bridge.py");
  await writeFile(bridgePath, FAKE_RESOLVE_BRIDGE);
  const session = openMcpSession({
    scriptPath: resolveServerPath,
    clientName: "mcp-render-status-test",
    env: { RESOLVE_BRIDGE_SCRIPT: bridgePath },
  });
  const call = (id, jobIds) =>
    session.request(id, "tools/call", {
      name: "resolve_get_render_status",
      arguments: { job_ids: jobIds },
    });

  try {
    await session.initialize();

    const partial = (await call(2, ["missing"])).result;
    assert.equal(partial.isError, undefined);
    assert.equal(partial.structuredContent.ok, false);
    assert.deepEqual(partial.structuredContent.errors, [
      { job_id: "missing", error: "Job not found" },
    ]);
    assert.equal(JSON.parse(partial.content[0].text).ok, false);

    const success = (await call(3, ["job-1"])).result;
    assert.equal(success.isError, undefined);
    assert.equal(success.structuredContent.ok, true);
    assert.deepEqual(success.structuredContent.errors, []);
  } finally {
    session.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolve_import_timeline lolos outputSchema lewat tools/call", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-import-timeline-"));
  const bridgePath = join(dir, "fake_resolve_bridge.py");
  await writeFile(bridgePath, FAKE_RESOLVE_BRIDGE);
  const session = openMcpSession({
    scriptPath: resolveServerPath,
    clientName: "mcp-import-timeline-test",
    env: { RESOLVE_BRIDGE_SCRIPT: bridgePath },
  });

  try {
    await session.initialize();

    const { result } = await session.request(2, "tools/call", {
      name: "resolve_import_timeline",
      arguments: {
        path: "/timelines/cut.fcpxml",
        timeline_name: "Cut",
        import_source_clips: true,
      },
    });
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, { ok: true, name: "Imported Timeline" });
    assert.deepEqual(JSON.parse(result.content[0].text), {
      ok: true,
      name: "Imported Timeline",
    });
  } finally {
    session.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolve_get_render_status wait mem-polling dan lolos outputSchema", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-render-wait-"));
  const bridgePath = join(dir, "fake_wait_bridge.py");
  const counterPath = join(dir, "polls.txt");
  await writeFile(bridgePath, FAKE_WAIT_BRIDGE);
  const session = openMcpSession({
    scriptPath: resolveServerPath,
    clientName: "mcp-render-wait-test",
    env: {
      RESOLVE_BRIDGE_SCRIPT: bridgePath,
      RESOLVE_TEST_COUNTER: counterPath,
    },
  });

  try {
    await session.initialize();

    const { result } = await session.request(2, "tools/call", {
      name: "resolve_get_render_status",
      arguments: {
        job_ids: ["job-1"],
        wait: true,
        timeout_ms: 5000,
        poll_interval_ms: 100,
      },
    });
    assert.equal(result.isError, undefined);

    const payload = result.structuredContent;
    assert.equal(payload.wait.completed, true);
    assert.equal(payload.wait.timed_out, false);
    assert.equal(payload.wait.polls, 2);
    assert.equal(payload.wait.percent, 100);
    assert.equal(payload.wait.remaining_count, 0);
    assert.equal(payload.wait.eta_ms, 0);
    assert.equal(payload.jobs[0].status, "Complete");
    assert.deepEqual(JSON.parse(result.content[0].text), payload);

    // Dua proses helper sungguhan = dua polling; hasil akhir bukan karangan server.
    assert.equal((await readFile(counterPath, "utf8")).trim(), "2");
  } finally {
    session.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("tool MCP mengiklankan anotasi dan outputSchema", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mcp-tools-"));
  const cliPath = join(dir, "fake-capcut.mjs");
  await writeFile(cliPath, FAKE_CLI);
  await chmod(cliPath, 0o755);

  const capcutEnv = { CAPCUT_CLI: cliPath, CAPCUT_TIMEOUT_MS: "10000" };
  const servers = [
    { label: "CapCut", scriptPath: capcutServerPath, env: capcutEnv, tools: 22 },
    { label: "Resolve", scriptPath: resolveServerPath, env: {}, tools: 28 },
  ];

  try {
    for (const { label, scriptPath, env, tools } of servers) {
      await t.test(`${label}: hints dan outputSchema lengkap`, async () => {
        const session = openMcpSession({ scriptPath, clientName: "mcp-tools-test", env });
        try {
          await session.initialize();
          const { result } = await session.request(2, "tools/list");
          assert.equal(result.tools.length, tools);

          for (const tool of result.tools) {
            const hints = tool.annotations ?? {};
            for (const name of [
              "readOnlyHint",
              "destructiveHint",
              "idempotentHint",
              "openWorldHint",
            ]) {
              assert.equal(typeof hints[name], "boolean", `${tool.name}: ${name} bukan boolean`);
            }
            assert.equal(
              hints.readOnlyHint,
              READ_ONLY_TOOLS.has(tool.name),
              `${tool.name}: readOnlyHint tidak sesuai`,
            );
            if (hints.readOnlyHint) {
              assert.equal(hints.destructiveHint, false, `${tool.name}: tool baca tidak destructive`);
            }
            if (tool.name === "capcut_lint") {
              assert.equal(
                hints.destructiveHint,
                true,
                "capcut_lint: fix=true menulis draft, jadi destructive",
              );
            }
            assert.equal(tool.outputSchema?.type, "object", `${tool.name}: outputSchema bukan objek`);
            assert.ok(
              tool.outputSchema.properties && Object.keys(tool.outputSchema.properties).length > 0,
              `${tool.name}: outputSchema tanpa properti`,
            );
          }
        } finally {
          session.stop();
        }
      });
    }

    await t.test("hasil sukses membawa structuredContent, error tetap isError", async () => {
      const session = openMcpSession({
        scriptPath: capcutServerPath,
        clientName: "mcp-tools-test",
        env: capcutEnv,
      });
      const call = (id, volume) =>
        session.request(id, "tools/call", {
          name: "capcut_set_volume",
          arguments: { draft_path: "/tmp/draft/draft_content.json", segment_id: SEG, volume },
        });
      try {
        await session.initialize();

        const ok = (await call(2, 0.5)).result;
        assert.equal(ok.isError, undefined);
        assert.equal(ok.structuredContent.new_volume, 2);
        assert.equal(JSON.parse(ok.content[0].text).new_volume, 2);

        const failed = (await call(3, 0)).result;
        assert.equal(failed.isError, true);
        assert.equal(failed.structuredContent.code, "capcut.command_failed");
        assert.match(failed.content[0].text, /volume 0 ditolak/);
      } finally {
        session.stop();
      }
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
