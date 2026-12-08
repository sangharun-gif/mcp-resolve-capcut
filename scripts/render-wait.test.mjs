#!/usr/bin/env node
/**
 * Regresi mode tunggu `resolve_get_render_status`.
 *
 * Yang diuji tanpa Resolve:
 * - klasifikasi status terminal (Complete/Failed/Cancelled/Error vs Ready/Queued/Rendering);
 * - ringkasan progress: rata-rata completion, ETA dijumlahkan hanya untuk job
 *   yang belum selesai, `null` bila ada job berjalan tanpa estimasi;
 * - batas waktu: selesai sebelum timeout, timeout dengan snapshot terakhir,
 *   queue kosong tidak menunggu, dan error bridge diteruskan;
 * - pemasangan di handler: `wait: false` tetap satu query tanpa field `wait`,
 *   `wait: true` mem-polling, dan argumen tidak valid ditolak.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = (name) =>
  pathToFileURL(resolve(root, "packages/resolve-server/dist", name)).href;

// Modul dibaca dari hasil build supaya tes memakai kode yang sama dengan bin.
const { isTerminalRenderStatus, summarizeRenderProgress, waitForRender } =
  await import(dist("render-wait.js"));
const { createHandlers } = await import(dist("handlers.js"));
const { getRenderStatusSchema } = await import(dist("schemas.js"));

const job = (status, extra = {}) => ({ job_id: "job-1", status, ...extra });

/** Jam palsu: `sleep` memajukan waktu, jadi tes timeout tidak menunggu nyata. */
function fakeClock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
    elapsed: () => time,
  };
}

function sequencedSource(snapshots, clock) {
  const calls = [];
  let index = 0;
  return {
    calls,
    async getRenderStatus(jobIds) {
      calls.push({ jobIds, at: clock.now() });
      const jobs = snapshots[Math.min(index, snapshots.length - 1)];
      index += 1;
      return { ok: true, jobs, count: jobs.length, errors: [] };
    },
  };
}

test("default mode tunggu 60 detik dan interval polling 2 detik", () => {
  assert.deepEqual(getRenderStatusSchema.parse({}), {
    wait: false,
    timeout_ms: 60_000,
    poll_interval_ms: 2_000,
  });
});

test("status terminal dikenali tanpa peduli huruf besar/kecil", () => {
  for (const status of ["Complete", "completed", "FAILED", "Cancelled", "canceled", "Error", "Stopped"]) {
    assert.equal(isTerminalRenderStatus(status), true, status);
  }
  for (const status of ["Ready", "Queued", "Rendering", "Cancelling", ""]) {
    assert.equal(isTerminalRenderStatus(status), false, status);
  }
});

test("progress merata-ratakan completion dan menjumlahkan ETA job berjalan", () => {
  const progress = summarizeRenderProgress([
    job("Rendering", { completion_percentage: 33.3, estimated_time_remaining_ms: 3000 }),
    job("Rendering", { completion_percentage: 66.7, estimated_time_remaining_ms: 1500 }),
    // Job terminal tidak menambah sisa waktu walau estimasinya masih terisi.
    job("Complete", { completion_percentage: 100, estimated_time_remaining_ms: 9999 }),
  ]);
  assert.deepEqual(progress, { percent: 66.7, remaining_count: 2, eta_ms: 4500 });
});

test("ETA null bila job berjalan belum punya estimasi, tanpa persen tetap dihitung", () => {
  assert.deepEqual(
    summarizeRenderProgress([
      job("Rendering", { completion_percentage: 10 }),
      job("Rendering", { completion_percentage: 50, estimated_time_remaining_ms: 2000 }),
    ]),
    { percent: 30, remaining_count: 2, eta_ms: null },
  );
  assert.deepEqual(summarizeRenderProgress([job("Queued")]), {
    percent: 0,
    remaining_count: 1,
    eta_ms: null,
  });
});

test("semua terminal: ETA 0 dan persen 100 walau percentage tidak dilaporkan", () => {
  assert.deepEqual(
    summarizeRenderProgress([job("Complete"), job("Failed", { error: "x" })]),
    { percent: 100, remaining_count: 0, eta_ms: 0 },
  );
  assert.deepEqual(summarizeRenderProgress([]), {
    percent: 0,
    remaining_count: 0,
    eta_ms: 0,
  });
});

test("waitForRender berhenti saat semua job terminal", async () => {
  const clock = fakeClock();
  const source = sequencedSource(
    [
      [job("Rendering", { completion_percentage: 0, estimated_time_remaining_ms: 8000 })],
      [job("Rendering", { completion_percentage: 50, estimated_time_remaining_ms: 4000 })],
      [job("Complete", { completion_percentage: 100 })],
    ],
    clock,
  );

  const result = await waitForRender(source, {
    jobIds: ["job-1"],
    timeoutMs: 60_000,
    pollIntervalMs: 2000,
    now: clock.now,
    sleep: clock.sleep,
  });

  assert.equal(result.wait.completed, true);
  assert.equal(result.wait.timed_out, false);
  assert.equal(result.wait.polls, 3);
  assert.equal(result.wait.percent, 100);
  assert.equal(result.wait.remaining_count, 0);
  assert.equal(result.wait.eta_ms, 0);
  assert.equal(result.wait.elapsed_ms, 4000);
  assert.equal(result.jobs[0].status, "Complete");
  assert.deepEqual(
    source.calls.map((call) => call.jobIds),
    [["job-1"], ["job-1"], ["job-1"]],
  );
});

test("waitForRender melaporkan progress/ETA terakhir saat timeout, bukan error", async () => {
  const clock = fakeClock();
  const source = sequencedSource(
    [[job("Rendering", { completion_percentage: 25, estimated_time_remaining_ms: 9000 })]],
    clock,
  );

  const result = await waitForRender(source, {
    timeoutMs: 3000,
    pollIntervalMs: 1000,
    now: clock.now,
    sleep: clock.sleep,
  });

  assert.equal(result.wait.completed, false);
  assert.equal(result.wait.timed_out, true);
  assert.equal(result.wait.polls, 4);
  assert.equal(result.wait.elapsed_ms, 3000);
  assert.equal(result.wait.percent, 25);
  assert.equal(result.wait.eta_ms, 9000);
  assert.equal(result.jobs[0].status, "Rendering");
});

test("waitForRender tidak memotong tidur melewati batas waktu", async () => {
  const clock = fakeClock();
  const source = sequencedSource([[job("Rendering", { completion_percentage: 10 })]], clock);

  await waitForRender(source, {
    timeoutMs: 1500,
    pollIntervalMs: 1000,
    now: clock.now,
    sleep: clock.sleep,
  });

  // Poll pada 0, 1000, lalu tidur 500 (bukan 1000) dan poll pada 1500.
  assert.deepEqual(
    source.calls.map((call) => call.at),
    [0, 1000, 1500],
  );
  assert.equal(clock.elapsed(), 1500);
});

test("queue kosong langsung completed tanpa menunggu", async () => {
  const clock = fakeClock();
  const source = sequencedSource([[]], clock);

  const result = await waitForRender(source, {
    timeoutMs: 60_000,
    pollIntervalMs: 2000,
    now: clock.now,
    sleep: clock.sleep,
  });

  assert.equal(result.wait.completed, true);
  assert.equal(result.wait.polls, 1);
  assert.equal(source.calls.length, 1);
  assert.equal(clock.elapsed(), 0);
});

test("error bridge diteruskan, bukan ditelan jadi timeout", async () => {
  const source = {
    async getRenderStatus() {
      throw Object.assign(new Error("Resolve tidak berjalan"), {
        code: "resolve.not_running",
      });
    },
  };
  await assert.rejects(
    waitForRender(source, { timeoutMs: 1000, pollIntervalMs: 100 }),
    (error) => error.code === "resolve.not_running",
  );
});

test("handler: wait false tetap satu query tanpa field wait", async () => {
  const clock = fakeClock();
  const source = sequencedSource([[job("Rendering", { completion_percentage: 50 })]], clock);
  const handlers = createHandlers(source);

  const result = await handlers.resolveGetRenderStatus({ wait: false });

  assert.equal(source.calls.length, 1);
  assert.equal("wait" in result, false);
  assert.equal(result.jobs[0].completion_percentage, 50);
});

test("handler: wait true mem-polling sampai selesai", async () => {
  const clock = fakeClock();
  const source = sequencedSource(
    [
      [job("Rendering", { completion_percentage: 50, estimated_time_remaining_ms: 1200 })],
      [job("Complete", { completion_percentage: 100 })],
    ],
    clock,
  );
  const handlers = createHandlers(source);

  // Interval minimum 100 ms: tes ini menunggu satu polling nyata.
  const result = await handlers.resolveGetRenderStatus({
    job_ids: ["job-1"],
    wait: true,
    timeout_ms: 5000,
    poll_interval_ms: 100,
  });

  assert.equal(result.wait.completed, true);
  assert.equal(result.wait.polls, 2);
  assert.equal(source.calls.length, 2);
  assert.deepEqual(source.calls[0].jobIds, ["job-1"]);
});

test("handler: argumen wait tidak valid ditolak dengan tool.invalid_arguments", async () => {
  const handlers = createHandlers({
    async getRenderStatus() {
      throw new Error("tidak boleh dipanggil");
    },
  });

  await assert.rejects(
    handlers.resolveGetRenderStatus({ wait: true, timeout_ms: 50 }),
    (error) => error.code === "tool.invalid_arguments",
  );
});
