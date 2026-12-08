/**
 * Mode tunggu untuk `resolve_get_render_status`.
 *
 * Polling dilakukan di sisi MCP, bukan di helper Python: setiap query tetap
 * satu pemanggilan `Project.GetRenderJobStatus()` yang singkat, dan batas waktu
 * diputuskan di sini (timeout bridge per pemanggilan tidak berubah).
 *
 * Progress dan ETA berasal dari nilai Resolve sendiri — `CompletionPercentage`
 * dan `EstimatedTimeRemainingInMs` yang sudah dibaca helper — bukan perkiraan
 * dari waktu berjalan.
 */

import type { GetRenderStatusResult, RenderJobStatus } from "./resolve-bridge.js";

/**
 * Status yang tidak akan berubah lagi tanpa aksi pengguna. Nama status mengikuti
 * `JobStatus` Resolve (Complete/Failed/Cancelled) ditambah varian yang muncul
 * dari jalur error helper.
 */
const TERMINAL_STATUSES = new Set([
  "complete",
  "completed",
  "failed",
  "cancelled",
  "canceled",
  "error",
  "stopped",
]);

/** Apakah `status` berarti job sudah berhenti (selesai, gagal, atau dibatalkan). */
export function isTerminalRenderStatus(status: string): boolean {
  return TERMINAL_STATUSES.has(String(status ?? "").trim().toLowerCase());
}

export interface RenderProgress {
  /** Rata-rata `completion_percentage` seluruh job, 0-100 (1 desimal). */
  percent: number;
  /** Jumlah job yang belum terminal. */
  remaining_count: number;
  /**
   * Jumlah `estimated_time_remaining_ms` job yang belum terminal; `null` bila
   * ada job berjalan yang belum punya estimasi (lebih jujur daripada menebak).
   */
  eta_ms: number | null;
}

/** Ringkas progress satu snapshot status render. */
export function summarizeRenderProgress(jobs: RenderJobStatus[]): RenderProgress {
  let totalPercent = 0;
  let remaining = 0;
  let eta = 0;
  let etaIncomplete = false;

  for (const job of jobs) {
    const terminal = isTerminalRenderStatus(job.status);
    const raw =
      typeof job.completion_percentage === "number" &&
      Number.isFinite(job.completion_percentage)
        ? job.completion_percentage
        : terminal
          ? 100
          : 0;
    totalPercent += Math.min(100, Math.max(0, raw));

    if (terminal) continue;
    remaining += 1;
    if (
      typeof job.estimated_time_remaining_ms === "number" &&
      Number.isFinite(job.estimated_time_remaining_ms)
    ) {
      eta += Math.max(0, job.estimated_time_remaining_ms);
    } else {
      etaIncomplete = true;
    }
  }

  return {
    percent:
      jobs.length === 0 ? 0 : Math.round((totalPercent / jobs.length) * 10) / 10,
    remaining_count: remaining,
    eta_ms: remaining === 0 ? 0 : etaIncomplete ? null : eta,
  };
}

export interface RenderStatusSource {
  getRenderStatus(jobIds?: string[]): Promise<GetRenderStatusResult>;
}

export interface WaitForRenderOptions {
  jobIds?: string[];
  timeoutMs: number;
  pollIntervalMs: number;
  /** Jam yang bisa diganti di tes. */
  now?: () => number;
  /** Tidur yang bisa diganti di tes. */
  sleep?: (ms: number) => Promise<void>;
}

export interface RenderWaitInfo extends RenderProgress {
  /** Semua job sudah terminal (atau queue kosong) sebelum batas waktu. */
  completed: boolean;
  /** Batas waktu habis; `jobs`/`wait` berisi snapshot terakhir. */
  timed_out: boolean;
  elapsed_ms: number;
  /** Jumlah polling, termasuk yang terakhir. */
  polls: number;
}

export interface WaitForRenderResult extends GetRenderStatusResult {
  wait: RenderWaitInfo;
}

/**
 * Poll status render sampai semua job terminal atau `timeoutMs` habis.
 *
 * Timeout bukan error: hasilnya snapshot terakhir dengan `timed_out: true` dan
 * `completed: false`, supaya client tetap bisa menampilkan progress. Job yang
 * gagal tetap dilaporkan lewat `ok`/`errors` snapshot tersebut.
 */
export async function waitForRender(
  source: RenderStatusSource,
  options: WaitForRenderOptions,
): Promise<WaitForRenderResult> {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const started = now();
  let polls = 0;

  for (;;) {
    const status = await source.getRenderStatus(options.jobIds);
    polls += 1;
    const progress = summarizeRenderProgress(status.jobs);
    const elapsed = now() - started;
    // Queue kosong bukan alasan menunggu sampai timeout.
    const finished = status.jobs.length === 0 || progress.remaining_count === 0;

    if (finished) {
      return {
        ...status,
        wait: {
          ...progress,
          completed: true,
          timed_out: false,
          elapsed_ms: elapsed,
          polls,
        },
      };
    }

    const remaining = options.timeoutMs - elapsed;
    if (remaining <= 0) {
      return {
        ...status,
        wait: {
          ...progress,
          completed: false,
          timed_out: true,
          elapsed_ms: elapsed,
          polls,
        },
      };
    }

    await sleep(Math.min(options.pollIntervalMs, remaining));
  }
}
