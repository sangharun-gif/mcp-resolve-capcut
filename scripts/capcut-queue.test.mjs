#!/usr/bin/env node
/**
 * Regresi serialisasi command CapCut per draft.
 *
 * `capcut-cli` membaca draft_content.json, mengubahnya, lalu menulisnya
 * kembali. Dua command bersamaan pada draft yang sama bisa saling menimpa,
 * jadi bridge harus menjalankannya berurutan — sementara draft berbeda tetap
 * boleh paralel.
 *
 * CLI palsu mencatat "+" saat mulai dan "-" saat selesai (dengan jeda 300 ms),
 * sehingga urutan baris log menunjukkan apakah dua command tumpang tindih.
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

// Jeda tiap CLI palsu: cukup lama agar dua command yang tidak diserialkan
// pasti tumpang tindih, cukup pendek agar tes tetap cepat.
const CLI_DELAY_MS = 300;

// CLI palsu: catat mulai/selesai ke log bersama, beri jeda, lalu cetak JSON.
// Argumen "fail" membuat command pertama gagal (untuk menguji antrean tetap
// jalan setelah error).
const FAKE_CLI = `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const mark = (sign) => appendFileSync(process.env.CAPCUT_TEST_QUEUE_LOG, sign + " " + argv.join(" ") + "\\n");
mark("+");
await new Promise((done) => setTimeout(done, ${CLI_DELAY_MS}));
mark("-");
if (argv.includes("fail")) {
  process.stderr.write(JSON.stringify({ error: "gagal disengaja" }));
  process.exit(1);
}
process.stdout.write(JSON.stringify({
  ok: true,
  id: "seg-1",
  segment_id: "seg-1",
  material_id: "mat-1",
  track_id: "trk-1",
  old_volume: 1,
  new_volume: 2,
  text: "teks",
  start_us: 0,
  duration_us: 1000,
}));
`;

const DRAFT_A = "/tmp/draft-a/draft_content.json";
const DRAFT_B = "/tmp/draft-b/draft_content.json";
const SEG = "seg-1";

const dir = await mkdtemp(join(tmpdir(), "capcut-queue-"));
const cliPath = join(dir, "fake-capcut.mjs");
const logPath = join(dir, "queue.log");

await writeFile(cliPath, FAKE_CLI);
await chmod(cliPath, 0o755);
await writeFile(logPath, "");

process.env.CAPCUT_CLI = cliPath;
process.env.CAPCUT_TEST_QUEUE_LOG = logPath;

// Bridge membaca env saat modul dimuat, jadi import setelah env disiapkan.
const { createBridge } = await import(pathToFileURL(capcutBridgePath).href);
const bridge = createBridge();

/** Penanda urutan dari log: "S" untuk mulai ("+"), "E" untuk selesai ("-"). */
async function marks() {
  const text = (await readFile(logPath, "utf8")).trim();
  return text ? text.split("\n").map((line) => (line.startsWith("+") ? "S" : "E")) : [];
}

const volume = (draft_path, level) =>
  bridge.setVolume({ draft_path, segment_id: SEG, volume: level });

test("bridge CapCut menyerialkan command per draft", async (t) => {
  try {
    await t.test("command pada draft yang sama berjalan berurutan", async () => {
      await writeFile(logPath, "");
      const [first, second] = await Promise.all([volume(DRAFT_A, 0.4), volume(DRAFT_A, 0.8)]);
      assert.equal(first.new_volume, 2);
      assert.equal(second.new_volume, 2);
      assert.deepEqual(await marks(), ["S", "E", "S", "E"]);
    });

    await t.test("draft berbeda tetap berjalan paralel", async () => {
      await writeFile(logPath, "");
      await Promise.all([volume(DRAFT_A, 0.4), volume(DRAFT_B, 0.8)]);
      // Keduanya mulai sebelum ada yang selesai.
      assert.deepEqual(await marks(), ["S", "S", "E", "E"]);
    });

    await t.test("tiga command pada draft yang sama tetap berurutan", async () => {
      await writeFile(logPath, "");
      await Promise.all([volume(DRAFT_A, 0.2), volume(DRAFT_A, 0.4), volume(DRAFT_A, 0.6)]);
      assert.deepEqual(await marks(), ["S", "E", "S", "E", "S", "E"]);
    });

    await t.test("info ikut menunggu command tulis pada draft yang sama", async () => {
      await writeFile(logPath, "");
      const [, info] = await Promise.all([
        volume(DRAFT_A, 0.4),
        bridge.getDraftInfo({ draft_path: DRAFT_A }),
      ]);
      assert.equal(info.ok, true);
      assert.deepEqual(await marks(), ["S", "E", "S", "E"]);
    });

    await t.test("path draft dinormalisasi sebelum jadi kunci antrean", async () => {
      await writeFile(logPath, "");
      await Promise.all([
        volume(DRAFT_A, 0.4),
        volume("/tmp/draft-a/./draft_content.json", 0.8),
      ]);
      assert.deepEqual(await marks(), ["S", "E", "S", "E"]);
    });

    await t.test("command yang gagal tidak memblokir antrean berikutnya", async () => {
      await writeFile(logPath, "");
      const results = await Promise.allSettled([
        bridge.addText({
          draft_path: DRAFT_A,
          text: "fail",
          start_us: 0,
          duration_us: 1_000_000,
          font_size: 15,
          color: "#FFFFFF",
          alignment: 1,
          track_name: "text",
        }),
        volume(DRAFT_A, 0.8),
      ]);

      assert.equal(results[0].status, "rejected");
      assert.match(results[0].reason.message, /gagal disengaja/);
      assert.equal(results[1].status, "fulfilled");
      assert.deepEqual(await marks(), ["S", "E", "S", "E"]);
    });

    await t.test("removeSegment ikut antrean draft yang sama", async () => {
      await writeFile(logPath, "");
      await Promise.all([
        volume(DRAFT_A, 0.4),
        bridge.removeSegment({ draft_path: DRAFT_A, segment_id: SEG }),
      ]);
      assert.deepEqual(await marks(), ["S", "E", "S", "E"]);
    });

    await t.test("importTimeline ke draft existing ikut antrean", async () => {
      await writeFile(logPath, "");
      await Promise.all([
        volume(DRAFT_A, 0.4),
        bridge.importTimeline({ otio_path: "/tmp/timeline.otio", into_path: DRAFT_A }),
      ]);
      assert.deepEqual(await marks(), ["S", "E", "S", "E"]);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
