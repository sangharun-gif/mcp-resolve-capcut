#!/usr/bin/env node
/**
 * Regresi proses yatim pada bridge CapCut.
 *
 * Wrapper `sh` menspawn `sleep 30` (proses cucu) lalu menunggu selamanya. Saat
 * timeout, bridge harus membunuh seluruh process group, bukan hanya wrapper-nya.
 * Tanpa kill seluruh tree, `sleep` tetap hidup dengan PPID 1 dan tes ini gagal.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

import {
  capcutBridgePath,
  createHangingCli,
  skipOnWindows,
  teardown,
  waitForDeath,
  waitForPidfile,
} from "./mcp-test-harness.mjs";

test("timeout membunuh cucu wrapper, bukan hanya proses langsungnya", { skip: skipOnWindows }, async () => {
  const cli = await createHangingCli("capcut-tree-");
  let grandchildPid;

  try {
    // Bridge membaca env saat modul dimuat, jadi set sebelum import dinamis.
    process.env.CAPCUT_CLI = cli.wrapper;
    process.env.CAPCUT_TIMEOUT_MS = "1000";
    process.env.CAPCUT_TEST_PIDFILE = cli.grandchildPidfile;

    const { run } = await import(pathToFileURL(capcutBridgePath).href);

    // Hasil ditangkap langsung agar rejection yang datang sebelum kita selesai
    // membaca PID cucu tidak menjadi unhandled rejection.
    const outcome = run(["info", cli.draftPath]).then(
      () => ({ resolved: true }),
      (error) => ({ error }),
    );

    grandchildPid = await waitForPidfile(cli.grandchildPidfile, "PID cucu");

    const { error, resolved } = await outcome;
    assert.ok(!resolved, "CLI yang menggantung tidak boleh resolve");
    assert.match(
      error.message,
      /tidak selesai dalam 1 detik dan dihentikan beserta proses turunannya/,
    );

    assert.ok(
      await waitForDeath(grandchildPid),
      `proses cucu (pid ${grandchildPid}, "sleep 30") masih hidup setelah timeout — ` +
        `process tree tidak dibunuh`,
    );
  } finally {
    await teardown({ dir: cli.dir, pids: [grandchildPid] });
  }
});
