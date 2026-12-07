/**
 * Jembatan ke capcut-cli.
 *
 * capcut-cli memodifikasi `draft_content.json` langsung, dan mencetak JSON ke
 * stdout untuk setiap command. Bridge ini menjalankan binary tersebut lalu
 * mem-parse stdout-nya.
 *
 * Semua pasangan parameter/output di bawah diverifikasi terhadap capcut-cli
 * 0.39.1 (clone capcut-cli di mesin ini), dengan menjalankan command-nya pada
 * draft sungguhan:
 *   capcut info <project>
 *     -> {id, name, duration_us, fps, width, height, ratio, tracks, segments,
 *         platform, material_types, materials_with_items, material_summary}
 *   capcut init <name> (--ratio <r> | --width <px> --height <px>)
 *     -> {ok, name, draft_path, file_path, registered, canvas, template}
 *   capcut add-video <project> <file> <start> [duration] [--width] [--height]
 *         [--track-name]
 *     -> {ok, segment_id, material_id, track_id, path, start_us, duration_us,
 *         duration_source, width, height, dimension_source, media_probe,
 *         registration}
 *   capcut add-audio <project> <file> <start> [duration] [--volume]
 *         [--track-name]
 *     -> {ok, segment_id, material_id, track_id, path, start_us, duration_us,
 *         duration_source, media_probe, registration}
 *   capcut add-text <project> <start> <duration> <text> [--font-size] [--color]
 *         [--align] [--x] [--y] [--track-name]
 *     -> {ok, segment_id, material_id, track_id, text, start_us, duration_us}
 *   capcut transition <project> <id> <slug> [--duration <time>]
 *     -> {ok, segmentId, transition_id, name, duration_us}
 *   capcut speed <project> <id> <multiplier>
 *     -> {ok, id, old_speed, new_speed}     (multiplier harus > 0)
 *   capcut volume <project> <id> <level>
 *     -> {ok, id, old_volume, new_volume}   (level < 0 ditolak)
 *
 * Waktu: command add-video, add-audio, add-text, dan transition memakai
 * positional waktu CLI, yang hanya menerima detik, `ms`, atau clock
 * ("1:02.5"). Nilai MCP dalam microsecond karena itu dikonversi ke
 * `"<µs/1000>ms"`, bukan diteruskan sebagai angka (angka polos dibaca CLI
 * sebagai detik).
 */

import { promises as fs } from "node:fs";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";

import { CapCutError } from "./errors.js";

/** Binary capcut-cli; override lewat env CAPCUT_CLI. */
const CAPCUT_CLI = process.env.CAPCUT_CLI ?? "capcut";

/** Batas ukuran stdout/stderr yang ditampung sebelum Node menghentikan CLI. */
const CAPCUT_MAX_BUFFER = 8 * 1024 * 1024;

/**
 * Batas waktu satu pemanggilan capcut-cli (default 60 detik); override lewat
 * env CAPCUT_TIMEOUT_MS. CLI yang menggantung dihentikan, bukan menahan tool
 * MCP selamanya.
 */
const CAPCUT_TIMEOUT_MS = (() => {
  const raw = Number(process.env.CAPCUT_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 60_000;
})();

export interface CapCutBridge {
  getDraftInfo(input: GetDraftInfoSpec): Promise<DraftInfoResult>;
  initDraft(input: InitDraftSpec): Promise<InitDraftResult>;
  addVideo(input: AddVideoSpec): Promise<AddClipResult>;
  addAudio(input: AddAudioSpec): Promise<AddClipResult>;
  addText(input: AddTextSpec): Promise<AddTextResult>;
  addTransition(input: AddTransitionSpec): Promise<AddTransitionResult>;
  setSpeed(input: SetSpeedSpec): Promise<SetSpeedResult>;
  setVolume(input: SetVolumeSpec): Promise<SetVolumeResult>;
}

export interface GetDraftInfoSpec {
  draft_path: string;
}

/** Output `capcut info` (JSON adalah default; `--human` untuk tabel). */
export interface DraftInfoResult {
  id: string;
  name: string;
  duration_us: number;
  fps: number;
  width: number;
  height: number;
  ratio: string;
  tracks: number;
  segments: number;
  /** `CapCut <versi>` atau `JianYing <versi>`; null bila draft tanpa platform. */
  platform: string | null;
  /** Jumlah tipe material yang dikenal draft, mis. 16. */
  material_types: number;
  /** Jumlah tipe material yang punya item, mis. 5. */
  materials_with_items: number;
  /** Nama grup material (`audios`, `speeds`, ...) beserta jumlah item-nya. */
  material_summary: { type: string; count: number }[];
}

export interface InitDraftSpec {
  name: string;
  ratio: string;
  width?: number;
  height?: number;
}

export interface InitDraftResult {
  ok: boolean;
  name: string;
  draft_path: string;
  /** Path `draft_content.json` di dalam draft_path. */
  file_path: string;
  /** Apakah draft terdaftar di project list CapCut. */
  registered: boolean;
  /** null bila canvas tidak diminta (template default 1920x1080). */
  canvas: { width: number; height: number; ratio: string } | null;
  template: {
    source: string;
    path: string;
    app_version: string;
    skipped: string[];
    reset: string[];
    store: {
      projects: number;
      readable: number;
      markerless: number;
      encrypted: number;
      unreadable: number;
    };
  };
}

/** Hasil ffprobe bila CLI memprobenya; null saat `--no-probe`/tidak diprobe. */
export interface MediaProbe {
  width: number | null;
  height: number | null;
  rotation: number;
  durationUs: number | null;
  videoDurationUs: number | null;
  fps: number | null;
  avgFps: number | null;
  baseFps: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  audioChannels: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
}

export interface AddClipResult {
  ok: boolean;
  segment_id: string;
  material_id: string;
  track_id: string;
  path: string;
  start_us: number;
  duration_us: number;
  /** `argument` bila durasi dari parameter, `ffprobe` bila diprobe. */
  duration_source: "argument" | "ffprobe";
  /** Hanya ada pada add-video. */
  width?: number;
  height?: number;
  dimension_source?: string;
  media_probe: MediaProbe | null;
  registration: string;
}

export interface AddVideoSpec {
  draft_path: string;
  path: string;
  start_us: number;
  duration_us: number;
  width?: number;
  height?: number;
  track_name: string;
}

export interface AddAudioSpec {
  draft_path: string;
  path: string;
  start_us: number;
  duration_us: number;
  volume: number;
  track_name: string;
}

export interface AddTextSpec {
  draft_path: string;
  text: string;
  start_us: number;
  duration_us: number;
  font_size: number;
  color: string;
  alignment: 0 | 1 | 2;
  x?: number;
  y?: number;
  track_name: string;
}

export interface AddTextResult {
  ok: boolean;
  segment_id: string;
  material_id: string;
  track_id: string;
  text: string;
  start_us: number;
  duration_us: number;
}

export interface AddTransitionSpec {
  draft_path: string;
  segment_id: string;
  slug: string;
  duration_us?: number;
}

export interface AddTransitionResult {
  ok: boolean;
  /** CLI mencetak camelCase `segmentId` untuk command ini. */
  segmentId: string;
  transition_id: string;
  name: string;
  duration_us: number;
}

export interface SetSpeedSpec {
  draft_path: string;
  segment_id: string;
  multiplier: number;
}

export interface SetSpeedResult {
  ok: boolean;
  id: string;
  old_speed: number;
  new_speed: number;
}

export interface SetVolumeSpec {
  draft_path: string;
  segment_id: string;
  volume: number;
}

export interface SetVolumeResult {
  ok: boolean;
  id: string;
  old_volume: number;
  new_volume: number;
}

const IS_WINDOWS = process.platform === "win32";

/** CLI yang sedang berjalan; dipakai untuk pembersihan saat server keluar. */
const activeChildren = new Set<ChildProcess>();

/**
 * Bunuh semua CLI yang masih berjalan beserta turunannya.
 *
 * Tanpa ini, anak `detached` bertahan setelah server MCP mati (crash, SIGTERM,
 * atau client menutup stdin) dan menjadi proses yatim yang tetap menulis draft.
 * Aman dipanggil berkali-kali dan dari handler `exit` (sinkron).
 *
 * @returns jumlah CLI yang masih hidup saat pembersihan.
 */
export function killActiveCommands(): number {
  let alive = 0;
  for (const child of activeChildren) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    alive += 1;
    killProcessTree(child, "SIGKILL");
  }
  activeChildren.clear();
  return alive;
}

function commandLabel(args: string[]): string {
  return `${CAPCUT_CLI} ${args.join(" ")}`;
}

/** Error CLI dari stderr `{"error": "..."}`; undefined bila stderr bukan JSON itu. */
function parseCliError(stderr: string): string | undefined {
  try {
    const parsed = JSON.parse(stderr) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // stderr bukan JSON (mis. crash CLI): pemanggil memakai teks mentahnya.
  }
  return undefined;
}

/**
 * Hentikan CLI beserta seluruh proses turunannya.
 *
 * CLI sering dijalankan lewat wrapper (script `#!/bin/sh`, `npm exec`, ...),
 * sehingga membunuh anak langsung saja meninggalkan proses cucu yang masih
 * bekerja dan tetap menulis ke disk. Di POSIX anak di-spawn `detached` dan
 * menjadi pemimpin process group, jadi PID negatif menyasar seluruh group.
 * Windows tidak punya process group; `taskkill /T` yang menelusuri pohon proses.
 */
function killProcessTree(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (!pid) return;

  if (IS_WINDOWS) {
    // /F perlu: /T tanpa /F hanya menutup aplikasi GUI, bukan proses konsol.
    // Sinkron supaya tetap berjalan di handler `exit` (async tidak akan sempat).
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      timeout: 5000,
    });
    return;
  }

  try {
    // PID negatif = seluruh process group anak (termasuk cucu).
    process.kill(-pid, signal);
  } catch {
    // Group tidak ada (anak bukan group leader / sudah reaped): setidaknya
    // hentikan proses langsungnya.
    try {
      child.kill(signal);
    } catch {
      // Sudah berhenti.
    }
  }
}

/**
 * Antrean per draft.
 *
 * `capcut-cli` membaca `draft_content.json`, mengubahnya, lalu menulisnya
 * kembali. Dua command yang berjalan bersamaan pada draft yang sama bisa
 * saling menimpa — perubahan satu command hilang tanpa error. Karena itu
 * command diserialkan per draft: yang datang belakangan menunggu yang sedang
 * berjalan. Draft berbeda tetap berjalan paralel.
 *
 * Nilai map adalah rantai yang tidak pernah reject, supaya command berikutnya
 * tetap jalan meski command sebelumnya gagal.
 */
const draftQueues = new Map<string, Promise<void>>();

const NOOP = (): void => {};

function serializeOnDraft<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = draftQueues.get(key) ?? Promise.resolve();
  const current = previous.then(task);
  // `tail` adalah rantai antrean: selalu resolve, apa pun hasil `task`.
  const tail = current.then(NOOP, NOOP);
  draftQueues.set(key, tail);
  // Hapus entri hanya bila tidak ada command lain yang mengantre di belakang,
  // supaya map tidak menumpuk untuk draft yang sudah tidak dipakai.
  void tail.then(() => {
    if (draftQueues.get(key) === tail) draftQueues.delete(key);
  });
  return current;
}

function timeoutError(args: string[]): CapCutError {
  return new CapCutError(
    "capcut.timeout",
    `capcut-cli tidak selesai dalam ${CAPCUT_TIMEOUT_MS / 1000} detik dan ` +
      `dihentikan beserta proses turunannya (command: ${commandLabel(args)}). ` +
      `Pastikan draft tidak sedang dikunci (mis. dibuka di CapCut) atau naikkan ` +
      `batas waktu lewat env CAPCUT_TIMEOUT_MS.`,
    "Tutup draft di CapCut bila sedang dibuka, atau naikkan env CAPCUT_TIMEOUT_MS.",
  );
}

function maxBufferError(args: string[]): CapCutError {
  return new CapCutError(
    "capcut.output_too_large",
    `Output capcut-cli melebihi ${CAPCUT_MAX_BUFFER / (1024 * 1024)} MB dan ` +
      `dihentikan beserta proses turunannya (command: ${commandLabel(args)}).`,
  );
}

/**
 * Jalankan CLI, tampung stdout, dan bunuh seluruh process tree saat timeout
 * atau output melebihi maxBuffer.
 */
function execCli(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(CAPCUT_CLI, args, {
      // stdin ditutup: CLI tidak membaca input, dan pipe terbuka bisa membuat
      // proses menunggu selamanya.
      stdio: ["ignore", "pipe", "pipe"],
      // Prasyarat killProcessTree di POSIX: anak menjadi pemimpin group baru.
      detached: !IS_WINDOWS,
      windowsHide: true,
    });

    const stdoutBuffer: { chunks: Buffer[]; bytes: number } = { chunks: [], bytes: 0 };
    const stderrBuffer: { chunks: Buffer[]; bytes: number } = { chunks: [], bytes: 0 };
    let overflowed = false;
    let timedOut = false;
    let settled = false;

    /**
     * Hentikan CLI beserta process tree-nya dan lepaskan pipe.
     *
     * Pipe ikut diwarisi proses cucu; selama masih ada yang memegangnya,
     * event `close` belum tentu datang meski CLI sudah mati, sehingga promise
     * bisa menggantung. Output sisa tidak dipakai lagi karena pemanggil menerima
     * error timeout/maxBuffer.
     */
    const stop = (reason: "timeout" | "maxBuffer"): void => {
      if (settled) return;
      if (reason === "timeout") {
        // Proses yang sudah keluar tidak boleh dibunuh lewat PID lama (PID bisa
        // sudah dipakai proses lain); `close` yang menentukan hasilnya.
        if (child.exitCode !== null || child.signalCode !== null) return;
        timedOut = true;
      } else {
        overflowed = true;
      }
      killProcessTree(child, "SIGKILL");
      child.stdout?.destroy();
      child.stderr?.destroy();
    };

    const timer = setTimeout(() => stop("timeout"), CAPCUT_TIMEOUT_MS);

    const capture =
      (buffer: typeof stdoutBuffer) => (chunk: Buffer) => {
        if (overflowed || timedOut) return;
        buffer.bytes += chunk.length;
        if (buffer.bytes > CAPCUT_MAX_BUFFER) {
          stop("maxBuffer");
          return;
        }
        buffer.chunks.push(chunk);
      };

    child.stdout?.on("data", capture(stdoutBuffer));
    child.stderr?.on("data", capture(stderrBuffer));

    activeChildren.add(child);
    const forget = () => activeChildren.delete(child);
    child.once("close", forget);
    child.once("error", forget);

    child.on("error", (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error.code === "ENOENT") {
        reject(
          new CapCutError(
            "capcut.binary_missing",
            `Binary capcut-cli tidak ditemukan ("${CAPCUT_CLI}"). ` +
              `Set env CAPCUT_CLI ke binary capcut-cli.`,
            "Set env CAPCUT_CLI ke path binary capcut-cli.",
          ),
        );
        return;
      }
      reject(
        new CapCutError(
          "capcut.spawn_failed",
          error.message || "capcut-cli gagal dijalankan",
        ),
      );
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      // Flag sendiri, bukan exit code: proses yang dibunuh timeout maupun
      // maxBuffer sama-sama berakhir dengan sinyal, tanpa exit code CLI.
      if (overflowed) {
        reject(maxBufferError(args));
        return;
      }
      if (timedOut) {
        reject(timeoutError(args));
        return;
      }

      const stderr = Buffer.concat(stderrBuffer.chunks).toString("utf8").trim();
      if (signal) {
        reject(
          new CapCutError(
            "capcut.killed",
            `capcut-cli dihentikan oleh sinyal ${signal} sebelum selesai ` +
              `(command: ${commandLabel(args)})` +
              (stderr ? `: ${parseCliError(stderr) ?? stderr}` : "."),
          ),
        );
        return;
      }
      if (code !== 0) {
        reject(
          new CapCutError(
            "capcut.command_failed",
            stderr
              ? (parseCliError(stderr) ?? stderr)
              : `capcut-cli keluar dengan kode ${code ?? "tidak diketahui"} ` +
                  `(command: ${commandLabel(args)}).`,
          ),
        );
        return;
      }

      resolve(Buffer.concat(stdoutBuffer.chunks).toString("utf8"));
    });
  });
}

/**
 * Jalankan `capcut` dan parse stdout JSON-nya.
 *
 * Saat command gagal, message error CLI diambil dari JSON `{"error": "..."}`
 * di stderr; fallback ke stderr mentah. Timeout, maxBuffer, sinyal, dan stdout
 * non-JSON masing-masing memberi pesan sendiri.
 */
export async function run<T>(args: string[]): Promise<T> {
  const stdout = await execCli(args);
  try {
    return JSON.parse(stdout) as T;
  } catch {
    const preview = stdout.trim().slice(0, 200) || "<kosong>";
    throw new CapCutError(
      "capcut.invalid_output",
      `Output capcut-cli bukan JSON (command: ${commandLabel(args)}): ${preview}`,
    );
  }
}

/** Microsecond MCP -> format waktu CLI (hanya detik/ms/clock yang diterima). */
function cliTime(microseconds: number): string {
  return `${microseconds / 1000}ms`;
}

/**
 * Tolak path yang bisa keluar dari direktori yang dimaksud (traversal) atau
 * disalahartikan sebagai opsi CLI (diawali `-`). Spawn memakai array argumen,
 * jadi tidak ada shell injection; risiko utama adalah path traversal.
 */
function assertSafePath(value: string, label: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new CapCutError("capcut.invalid_arguments", `${label} tidak boleh kosong.`);
  }
  if (/[\x00-\x1f]/.test(value)) {
    throw new CapCutError(
      "capcut.invalid_arguments",
      `${label} mengandung karakter kontrol yang tidak valid.`,
    );
  }
  if (value.split(/[\\/]/).includes("..")) {
    throw new CapCutError(
      "capcut.invalid_arguments",
      `${label} tidak boleh mengandung traversal path ("..").`,
    );
  }
  if (value.startsWith("-")) {
    throw new CapCutError(
      "capcut.invalid_arguments",
      `${label} tidak boleh diawali "-".`,
    );
  }
}

/** Validasi identifier (segment_id, slug, dsb.) yang bukan path. */
function assertSafeIdentifier(value: string, label: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new CapCutError("capcut.invalid_arguments", `${label} tidak boleh kosong.`);
  }
  if (/[\x00-\x1f]/.test(value)) {
    throw new CapCutError(
      "capcut.invalid_arguments",
      `${label} mengandung karakter kontrol yang tidak valid.`,
    );
  }
  if (/[\\/]/.test(value) || value.split(/[\\/]/).includes("..")) {
    throw new CapCutError(
      "capcut.invalid_arguments",
      `${label} tidak boleh mengandung path, separator, atau traversal.`,
    );
  }
  if (value.startsWith("-")) {
    throw new CapCutError(
      "capcut.invalid_arguments",
      `${label} tidak boleh diawali "-".`,
    );
  }
}

/** Validasi nama draft baru (tidak boleh path/separator/traversal). */
function assertSafeDraftName(value: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new CapCutError("capcut.invalid_arguments", "Nama draft tidak boleh kosong.");
  }
  if (/[\\/]/.test(value) || value.split(/[\\/]/).includes("..") || value === ".") {
    throw new CapCutError(
      "capcut.invalid_arguments",
      "Nama draft tidak boleh mengandung path, separator, atau traversal.",
    );
  }
  if (value.startsWith("-") || /[\x00-\x1f]/.test(value)) {
    throw new CapCutError(
      "capcut.invalid_arguments",
      "Nama draft mengandung karakter yang tidak valid.",
    );
  }
}

/**
 * Snapshot `draft_content.json` ke `draft_content.json.bak` secara atomik
 * (tulis ke file sementara lalu rename) sebelum mutasi. Tidak dilakukan bila
 * file draft belum ada (mis. init). Kegagalan snapshot menggagalkan mutasi.
 */
async function snapshotDraft(draftPath: string): Promise<void> {
  // Tentukan target dari stat: file disnapshot langsung, direktori (atau path
  // yang belum ada) dianggap berisi draft_content.json.
  const stat = await fs.stat(draftPath).catch(() => null);
  const target = stat?.isFile()
    ? draftPath
    : resolve(draftPath, "draft_content.json");
  let targetStat;
  try {
    targetStat = await fs.stat(target);
  } catch {
    return;
  }
  if (!targetStat.isFile()) return;

  const backup = `${target}.bak`;
  const temp = `${backup}.${process.pid}.${Date.now()}`;
  try {
    const data = await fs.readFile(target);
    await fs.writeFile(temp, data);
    await fs.rename(temp, backup);
  } catch (error) {
    try {
      await fs.unlink(temp);
    } catch {
      // Abaikan kegagalan cleanup file sementara.
    }
    throw new CapCutError(
      "capcut.internal_error",
      `Gagal membuat snapshot draft (${target}): ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** Snapshot draft lalu jalankan mutasi; serialisasi tetap di `onDraft`. */
async function mutateDraft<T>(
  draftPath: string,
  task: () => Promise<T>,
): Promise<T> {
  await snapshotDraft(draftPath);
  return task();
}

export function createBridge(): CapCutBridge {
  /** Jalankan command setelah command lain untuk draft yang sama selesai. */
  const onDraft = <T>(draftPath: string, task: () => Promise<T>): Promise<T> =>
    serializeOnDraft(`draft:${resolve(draftPath)}`, task);

  return {
    // `info` ikut diserialkan: membacanya saat command lain sedang menulis bisa
    // menghasilkan JSON separuh jadi.
    getDraftInfo: (input) => {
      assertSafePath(input.draft_path, "draft_path");
      return onDraft(input.draft_path, () =>
        run<DraftInfoResult>(["info", input.draft_path]),
      );
    },

    initDraft: (input) => {
      assertSafeDraftName(input.name);
      const args = ["init", input.name];
      if (input.width !== undefined || input.height !== undefined) {
        if (input.width === undefined || input.height === undefined) {
          throw new CapCutError(
            "capcut.invalid_arguments",
            "initDraft: width dan height harus diberikan bersama (atau pakai ratio).",
            "Kirim width dan height sekaligus, atau pakai ratio saja.",
          );
        }
        args.push("--width", String(input.width), "--height", String(input.height));
      } else {
        args.push("--ratio", input.ratio);
      }
      // Path draft baru ditentukan CLI dari nama, jadi kuncinya nama draft.
      // Command lain yang menyasar path itu tidak ikut menunggu: path-nya baru
      // diketahui dari hasil init. Jalankan tool ini sebelum tool lain pada
      // draft yang baru dibuat.
      return serializeOnDraft(`init:${input.name}`, () => run<InitDraftResult>(args));
    },

    addVideo: (input) => {
      assertSafePath(input.draft_path, "draft_path");
      assertSafePath(input.path, "media path");
      const args = ["add-video", input.draft_path, input.path, cliTime(input.start_us)];
      // 0 = pakai durasi file: positional dihilangkan agar CLI memprobe file.
      if (input.duration_us > 0) args.push(cliTime(input.duration_us));
      if (input.width !== undefined) args.push("--width", String(input.width));
      if (input.height !== undefined) args.push("--height", String(input.height));
      args.push("--track-name", input.track_name);
      return onDraft(input.draft_path, () =>
        mutateDraft(input.draft_path, () => run<AddClipResult>(args)),
      );
    },

    addAudio: (input) => {
      assertSafePath(input.draft_path, "draft_path");
      assertSafePath(input.path, "media path");
      const args = ["add-audio", input.draft_path, input.path, cliTime(input.start_us)];
      if (input.duration_us > 0) args.push(cliTime(input.duration_us));
      args.push("--volume", String(input.volume), "--track-name", input.track_name);
      return onDraft(input.draft_path, () =>
        mutateDraft(input.draft_path, () => run<AddClipResult>(args)),
      );
    },

    addText: (input) => {
      assertSafePath(input.draft_path, "draft_path");
      const args = [
        "add-text",
        input.draft_path,
        cliTime(input.start_us),
        cliTime(input.duration_us),
        input.text,
        "--font-size",
        String(input.font_size),
        "--color",
        input.color,
        "--align",
        String(input.alignment),
      ];
      if (input.x !== undefined) args.push("--x", String(input.x));
      if (input.y !== undefined) args.push("--y", String(input.y));
      args.push("--track-name", input.track_name);
      return onDraft(input.draft_path, () =>
        mutateDraft(input.draft_path, () => run<AddTextResult>(args)),
      );
    },

    addTransition: (input) => {
      assertSafePath(input.draft_path, "draft_path");
      assertSafeIdentifier(input.segment_id, "segment_id");
      const args = ["transition", input.draft_path, input.segment_id, input.slug];
      if (input.duration_us !== undefined) {
        args.push("--duration", cliTime(input.duration_us));
      }
      return onDraft(input.draft_path, () =>
        mutateDraft(input.draft_path, () => run<AddTransitionResult>(args)),
      );
    },

    setSpeed: (input) => {
      assertSafePath(input.draft_path, "draft_path");
      assertSafeIdentifier(input.segment_id, "segment_id");
      return onDraft(input.draft_path, () =>
        mutateDraft(input.draft_path, () =>
          run<SetSpeedResult>([
            "speed",
            input.draft_path,
            input.segment_id,
            String(input.multiplier),
          ]),
        ),
      );
    },

    setVolume: (input) => {
      assertSafePath(input.draft_path, "draft_path");
      assertSafeIdentifier(input.segment_id, "segment_id");
      return onDraft(input.draft_path, () =>
        mutateDraft(input.draft_path, () =>
          run<SetVolumeResult>([
            "volume",
            input.draft_path,
            input.segment_id,
            String(input.volume),
          ]),
        ),
      );
    },
  };
}
