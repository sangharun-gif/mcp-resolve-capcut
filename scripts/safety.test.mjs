#!/usr/bin/env node
/**
 * Regresi audit keamanan input dan snapshot .bak atomik.
 *
 * CapCut: path traversal/karakter kontrol ditolak sebelum CLI dijalankan, dan
 * setiap mutasi membuat `draft_content.json.bak` dengan isi draft sebelum
 * mutasi (bahkan jika CLI menimpa draft).
 * Resolve: path traversal/karakter kontrol ditolak sebelum helper Python
 * dijalankan.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { capcutBridgePath } from "./mcp-test-harness.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const resolveBridgePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "packages/resolve-server/dist/resolve-bridge.js",
);

const SEG = "7e01a806-490a-4c86-b8b6-c3426331a16c";

const capcutDir = await mkdtemp(join(tmpdir(), "capcut-safety-"));
const draftPath = join(capcutDir, "draft_content.json");
const originalDraft = "ORIGINAL-DRAFT-CONTENT";
await writeFile(draftPath, originalDraft);

const cliPath = join(capcutDir, "fake-capcut.mjs");
const volumeOutput = { ok: true, id: SEG, old_volume: 1, new_volume: 0.42 };
await writeFile(
  cliPath,
  `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
const argv = process.argv.slice(2);
if (argv[0] === "volume") {
  // Simulasikan CLI yang menimpa draft setelah bridge membuat snapshot.
  writeFileSync(argv[1], "MUTATED-BY-CLI");
  process.stdout.write(JSON.stringify(${JSON.stringify(volumeOutput)}));
  process.exit(0);
}
process.stderr.write(JSON.stringify({ error: "unexpected command: " + argv.join(" ") }));
process.exit(1);
`,
);
await chmod(cliPath, 0o755);

process.env.CAPCUT_CLI = cliPath;
const { createBridge: createCapCutBridge } = await import(
  pathToFileURL(capcutBridgePath).href,
);
const capcutBridge = createCapCutBridge();

test("CapCut menolak path traversal/karakter kontrol sebelum CLI", async (t) => {
  await t.test("draft_path dengan ..", () => {
    assert.throws(
      () =>
        capcutBridge.addVideo({
          draft_path: "../evil",
          path: "/tmp/clip.mp4",
          start_us: 0,
          duration_us: 0,
          track_name: "video",
        }),
      (error) =>
        error?.code === "capcut.invalid_arguments" &&
        /traversal/.test(error.message),
    );
  });

  await t.test("media path dengan ..", () => {
    assert.throws(
      () =>
        capcutBridge.addVideo({
          draft_path: draftPath,
          path: "../evil.mp4",
          start_us: 0,
          duration_us: 0,
          track_name: "video",
        }),
      (error) =>
        error?.code === "capcut.invalid_arguments" &&
        /traversal/.test(error.message),
    );
  });

  await t.test("segment_id dengan ..", () => {
    assert.throws(
      () =>
        capcutBridge.setSpeed({
          draft_path: draftPath,
          segment_id: "../evil",
          multiplier: 1,
        }),
      (error) =>
        error?.code === "capcut.invalid_arguments" &&
        /traversal/.test(error.message),
    );
  });

  await t.test("segment_id remove dengan ..", () => {
    assert.throws(
      () =>
        capcutBridge.removeSegment({
          draft_path: draftPath,
          segment_id: "../evil",
        }),
      (error) =>
        error?.code === "capcut.invalid_arguments" &&
        /traversal/.test(error.message),
    );
  });

  await t.test("slug transisi yang diawali -", () => {
    assert.throws(
      () =>
        capcutBridge.addTransition({
          draft_path: draftPath,
          segment_id: SEG,
          slug: "-dissolve",
        }),
      (error) =>
        error?.code === "capcut.invalid_arguments" &&
        /diawali/.test(error.message),
    );
  });
});

test("CapCut membuat snapshot .bak atomik sebelum mutasi", async () => {
  const result = await capcutBridge.setVolume({
    draft_path: draftPath,
    segment_id: SEG,
    volume: 0.42,
  });

  assert.deepEqual(result, volumeOutput);
  assert.equal(await readFile(draftPath, "utf8"), "MUTATED-BY-CLI");
  assert.equal(await readFile(`${draftPath}.bak`, "utf8"), originalDraft);
});

const resolveDir = await mkdtemp(join(tmpdir(), "resolve-safety-"));
process.env.RESOLVE_PYTHON = "/definitely/not/python";
process.env.RESOLVE_BRIDGE_SCRIPT = join(resolveDir, "missing.py");
const { createBridge: createResolveBridge } = await import(
  pathToFileURL(resolveBridgePath).href,
);
const resolveBridge = createResolveBridge();

test("Resolve menolak path traversal/karakter kontrol sebelum helper", () => {
  assert.throws(
    () => resolveBridge.importMedia(["../evil.mov"]),
    (error) =>
      error?.code === "resolve.invalid_request" && /traversal/.test(error.message),
  );

  assert.throws(
    () => resolveBridge.applyLut("../evil.cube", 1),
    (error) =>
      error?.code === "resolve.invalid_request" && /traversal/.test(error.message),
  );

  assert.throws(
    () =>
      resolveBridge.setRenderJob({
        format: "mp4",
        codec: "H.264",
        settings: { TargetDir: "../evil" },
      }),
    (error) =>
      error?.code === "resolve.invalid_request" && /traversal/.test(error.message),
  );
});

process.on("exit", () => {
  // Cleanup best-effort; rm sync not needed for test correctness.
});