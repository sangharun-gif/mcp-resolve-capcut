/**
 * Jembatan ke DaVinci Resolve.
 *
 * Resolve tidak punya SDK Node: API-nya adalah modul Python `fusionscript`
 * yang hanya hidup di dalam proses Resolve (atau lewat remote scripting).
 * Bridge ini karena itu menjalankan helper Python
 * (`python/resolve_bridge.py`) yang memuat `DaVinciResolveScript`, lalu
 * bertukar satu objek JSON lewat stdin/stdout:
 *
 *   stdin : {"op": "<nama>", ...parameter}
 *   stdout: hasil JSON
 *   error : {"error": "..."} di stderr + exit code 1
 *
 * Helper itu memanggil API yang sudah diverifikasi terhadap `fusionscript.pyi`
 * dan README Resolve Scripting API:
 *   ProjectManager.GetProjectListInCurrentFolder()
 *   MediaPool.ImportMedia(items)
 *   MediaPool.GetRootFolder() + Folder.GetClipList()/GetSubFolderList()
 *     (mencari MediaPoolItem di seluruh pohon folder)
 *   MediaPool.AppendToTimeline(clipInfo)
 *   MediaPool.ImportTimelineFromFile(filePath, importOptions) -> Timeline
 *   Timeline.GetCurrentVideoItem() -> GetNodeGraph() -> Graph.SetLUT()
 *   Project.SetCurrentRenderFormatAndCodec / SetRenderSettings /
 *     AddRenderJob / StartRendering
 *
 * Resolve harus berjalan saat tool dipanggil; tanpa Resolve, helper
 * mengembalikan pesan error yang jelas, bukan hasil palsu.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ResolveError, isResolveErrorCode, type ResolveErrorCode } from "./errors.js";

/** Interpreter Python; override lewat env RESOLVE_PYTHON. */
const PYTHON = process.env.RESOLVE_PYTHON ?? "python3";

/** Helper fusionscript; override lewat env RESOLVE_BRIDGE_SCRIPT. */
const BRIDGE_SCRIPT =
  process.env.RESOLVE_BRIDGE_SCRIPT ??
  resolve(dirname(fileURLToPath(import.meta.url)), "../python/resolve_bridge.py");

/**
 * Batas waktu satu pemanggilan bridge (default 120 detik, lebih longgar dari
 * CapCut karena impor media bisa lama); override lewat env RESOLVE_TIMEOUT_MS.
 */
const RESOLVE_TIMEOUT_MS = (() => {
  const raw = Number(process.env.RESOLVE_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 120_000;
})();

/** Batas ukuran stdout/stderr sebelum proses dihentikan. */
const RESOLVE_MAX_BUFFER = 8 * 1024 * 1024;

/** Helper Python yang sedang berjalan; dipakai untuk pembersihan saat timeout/pembatalan. */
const activeChildren = new Set<ChildProcess>();

/** Hentikan semua helper yang masih berjalan beserta prosesnya. */
export function killActiveCommands(): number {
  let alive = 0;
  for (const child of activeChildren) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    alive += 1;
    try {
      child.kill("SIGKILL");
    } catch {
      // Sudah berhenti.
    }
  }
  activeChildren.clear();
  return alive;
}

export interface ResolveBridge {
  /** ProjectManager.GetProjectListInCurrentFolder() -> List[str] */
  listProjects(): Promise<string[]>;

  /** MediaPool.ImportMedia(items) -> List[MediaPoolItem] */
  importMedia(paths: string[]): Promise<ImportedClip[]>;

  /** MediaPool.AppendToTimeline(clipInfo) -> List[TimelineItem] */
  appendToTimeline(clips: TimelineClipSpec[]): Promise<AppendedClip[]>;

  /** Graph.SetLUT(nodeIndex, lutPath) -> bool */
  applyLut(lutPath: string, nodeIndex: number): Promise<LutResult>;

  /** TimelineItem.SetCDL(cdlMap) -> bool */
  setCdl(input: SetCdlInput): Promise<SetCdlResult>;

  /** Graph.ApplyGradeFromDRX(path, gradeMode) -> bool */
  applyGradeFromDrrx(input: ApplyGradeFromDrrxInput): Promise<ApplyGradeFromDrrxResult>;

  /** TimelineItem.CopyGrades(targets) -> bool */
  copyGrades(targetItemIds: string[]): Promise<CopyGradesResult>;

  /** Graph.ResetAllGrades() -> bool */
  resetGrades(): Promise<ResetGradesResult>;

  /** MediaPool.ImportTimelineFromFile(filePath, importOptions) -> Timeline */
  importTimeline(input: ImportTimelineInput): Promise<ImportTimelineResult>;

  /** SetCurrentRenderFormatAndCodec + SetRenderSettings + AddRenderJob -> str */
  setRenderJob(input: RenderJobSpec): Promise<RenderJobResult>;

  /** StartRendering(jobIds) -> bool */
  startRender(jobIds?: string[]): Promise<RenderStartResult>;

  /** Project.GetName() -> str */
  getCurrentProject(): Promise<CurrentProjectResult>;

  /** Project.GetTimelineCount() + GetTimelineByIndex() -> list */
  listTimelines(): Promise<ListTimelinesResult>;

  /** MediaPool: list items recursively. */
  listMediaPoolItems(): Promise<{ items: { media_pool_item_id: string; name: string; path: string }[]; count: number }>;

  /** MediaPool: create bin. */
  createBin(name: string): Promise<{ ok: true; name: string }>;

  /** MediaPoolItem.SetClipProperty(key, value). */
  setMediaMetadata(input: { item_id: string; key: string; value: unknown }): Promise<{ ok: true; item_id: string; key: string }>;

  /** Project.SetCurrentTimeline(timeline) -> bool */
  setCurrentTimeline(input: SetCurrentTimelineInput): Promise<SetCurrentTimelineResult>;

  /** Project.CreateTimeline(name) -> Timeline */
  createTimeline(name: string): Promise<{ ok: true; name: string }>;

  /** Project.DeleteTimeline(timeline) -> bool */
  deleteTimeline(input: { index?: number; name?: string }): Promise<{ ok: true }>;

  /** Project.DuplicateTimeline(timeline, name) -> Timeline */
  duplicateTimeline(input: {
    index?: number;
    name?: string;
    new_name: string;
  }): Promise<{ ok: true; name: string }>;

  /** Timeline.AddTrack(type) -> bool */
  addTrack(trackType: string): Promise<{ ok: true; track_type: string }>;

  /** Timeline.DeleteTrack(type, index) -> bool */
  deleteTrack(
    trackType: string,
    trackIndex: number,
  ): Promise<{ ok: true; track_type: string; track_index: number }>;

  /** Timeline edit: delete item. */
  deleteTimelineItem(input: DeleteTimelineItemInput): Promise<DeleteTimelineItemResult>;

  /** Render: status job. */
  getRenderStatus(jobIds?: string[]): Promise<GetRenderStatusResult>;

  /** Render: cancel. */
  cancelRender(): Promise<CancelRenderResult>;

  /** Timeline: list items. */
  listTimelineItems(
    trackType?: string,
    trackIndex?: number,
  ): Promise<ListTimelineItemsResult>;

  /** Timeline: get item. */
  getTimelineItem(itemId: string): Promise<GetTimelineItemResult>;

  /** Diagnostics read-only: Python, modul Resolve, Resolve berjalan, project terbuka. */
  doctor(): Promise<ResolveDoctorResult>;
}

export interface ImportedClip {
  /** MediaPoolItem.GetUniqueId() */
  media_pool_item_id: string;
  /** MediaPoolItem.GetName() */
  name: string;
  /** MediaPoolItem.GetMediaId() */
  media_id: string;
  /** MediaPoolItem.GetClipProperty("File Path") */
  path: string;
}

export interface TimelineClipSpec {
  media_pool_item_id: string;
  start_frame?: number;
  end_frame?: number;
  track_index?: number;
  record_frame?: number;
  media_type?: 1 | 2;
}

export interface AppendedClip {
  /** TimelineItem.GetUniqueId() */
  timeline_item_id: string;
  /** TimelineItem.GetName() */
  name: string;
  /** TimelineItem.GetStart(False) */
  start_frame: number;
  /** TimelineItem.GetEnd(False) */
  end_frame: number;
  /** TimelineItem.GetTrackTypeAndIndex() */
  track_index: number;
  /** Dari trackType TimelineItem: "audio" atau "video". */
  media_type: "video" | "audio";
}

export interface LutResult {
  ok: boolean;
  lut_path: string;
  node_index: number;
  /** TimelineItem.GetName() clip di playhead. */
  clip_name: string | null;
}

export interface SetCdlInput {
  node_index?: number;
  slope?: string;
  offset?: string;
  power?: string;
  saturation?: string;
}

export interface SetCdlResult {
  ok: boolean;
  node_index: number;
  clip_name: string | null;
}

export interface ApplyGradeFromDrrxInput {
  path: string;
  grade_mode?: number;
}

export interface ApplyGradeFromDrrxResult {
  ok: boolean;
  path: string;
  grade_mode: number;
  clip_name: string | null;
}

export interface CopyGradesResult {
  ok: boolean;
  source_clip_name: string | null;
  target_count: number;
}

export interface ResetGradesResult {
  ok: boolean;
  clip_name: string | null;
}

export interface ImportTimelineInput {
  path: string;
  timeline_name?: string;
  import_source_clips?: boolean;
  source_clips_path?: string;
  interlace_processing?: boolean;
}

export interface ImportTimelineResult {
  ok: true;
  /** Timeline.GetName() timeline yang baru dibuat. */
  name: string;
}

export interface RenderJobSpec {
  format: string;
  codec: string;
  settings?: Record<string, string | number | boolean>;
}

export interface RenderJobResult {
  job_id: string;
  format: string;
  codec: string;
  settings: Record<string, string | number | boolean>;
}

export interface RenderStartResult {
  ok: boolean;
  job_ids: string[];
}

export interface CurrentProjectResult {
  name: string;
}

export interface TimelineSummary {
  index: number;
  name: string;
}

export interface ListTimelinesResult {
  timelines: TimelineSummary[];
  count: number;
}

export interface SetCurrentTimelineInput {
  index?: number;
  name?: string;
}

export interface SetCurrentTimelineResult {
  ok: boolean;
  name: string;
}

export interface DeleteTimelineItemInput {
  item_id: string;
  dry_run?: boolean;
}

export interface DeleteTimelineItemResult {
  ok: true;
  item_id: string;
  dry_run?: boolean;
  snapshot?: { project: string; timestamp: string };
}

export interface RenderJobStatus {
  job_id: string;
  status: string;
  completion_percentage?: number;
  estimated_time_remaining_ms?: number;
  time_taken_ms?: number;
  error?: string;
}

export interface RenderStatusError {
  job_id: string;
  error: string;
}

export interface GetRenderStatusResult {
  ok: boolean;
  jobs: RenderJobStatus[];
  count: number;
  errors: RenderStatusError[];
}

export interface CancelRenderResult {
  ok: true;
  stopped: boolean;
}

export interface TimelineItemSummary {
  item_id: string;
  name: string;
  track_type: string;
  track_index: number;
  start_frame: number;
  end_frame: number;
  duration: number;
  media_pool_item_id?: string;
  enabled?: boolean;
}

export interface TimelineItemDetail extends TimelineItemSummary {
  color?: string;
  clip_color?: string;
  left_offset?: number;
  right_offset?: number;
}

export interface ListTimelineItemsResult {
  ok: true;
  items: TimelineItemSummary[];
  count: number;
}

export interface GetTimelineItemResult {
  ok: true;
  item: TimelineItemDetail;
}

export interface ResolveDoctorResult {
  python_version: string;
  python_executable: string;
  resolve_module: { available: boolean; error?: string; code?: string };
  resolve_running: { running: boolean; error?: string; code?: string };
  project_open: { open: boolean; name?: string; error?: string; code?: string };
  paths: { resolve_script_api: string; modules_exists: boolean };
}

type BridgeRequest = Record<string, unknown>;

/**
 * Error helper dari stderr `{"error": "...", "code": "..."}`.
 *
 * `code` hanya diterima bila termasuk kode yang dikenal, supaya helper versi
 * lain tidak bisa menyuntikkan kode sembarangan. Tanpa keduanya, `undefined`
 * (mis. traceback Python) dan pemanggil memakai teks mentahnya.
 */
function parseBridgeError(
  stderr: string,
): { message: string; code?: ResolveErrorCode } | undefined {
  try {
    const parsed = JSON.parse(stderr) as { error?: unknown; code?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return {
        message: parsed.error,
        ...(isResolveErrorCode(parsed.code) ? { code: parsed.code } : {}),
      };
    }
  } catch {
    // Bukan JSON (mis. traceback Python): pemanggil memakai teks mentahnya.
  }
  return undefined;
}

function timeoutError(): ResolveError {
  return new ResolveError(
    "resolve.timeout",
    `Bridge Resolve tidak selesai dalam ${RESOLVE_TIMEOUT_MS / 1000} detik dan ` +
      `dihentikan (script: ${BRIDGE_SCRIPT}). Naikkan batas waktu lewat env ` +
      `RESOLVE_TIMEOUT_MS.`,
    "Naikkan env RESOLVE_TIMEOUT_MS bila impor media memang lama.",
  );
}

function maxBufferError(): ResolveError {
  return new ResolveError(
    "resolve.output_too_large",
    `Output bridge Resolve melebihi ${RESOLVE_MAX_BUFFER / (1024 * 1024)} MB dan ` +
      `diproses berhenti (script: ${BRIDGE_SCRIPT}).`,
  );
}

function pythonError(error: NodeJS.ErrnoException): ResolveError {
  if (error.code === "ENOENT") {
    return new ResolveError(
      "resolve.python_missing",
      `Interpreter Python tidak ditemukan ("${PYTHON}"). Set env RESOLVE_PYTHON ` +
        `ke python3 yang bisa memuat DaVinciResolveScript.`,
      "Set env RESOLVE_PYTHON ke python3 yang bisa memuat DaVinciResolveScript.",
    );
  }
  return new ResolveError(
    "resolve.bridge_failed",
    error.message || "Bridge Resolve gagal dijalankan",
  );
}

function bridgeFailure(
  code: number | null,
  signal: NodeJS.Signals | null,
  stderr: string,
): ResolveError {
  const helperError = parseBridgeError(stderr);
  if (helperError) {
    return new ResolveError(helperError.code ?? "resolve.bridge_failed", helperError.message);
  }
  if (signal) {
    return new ResolveError(
      "resolve.killed",
      `Bridge Resolve dihentikan oleh sinyal ${signal} sebelum selesai` +
        (stderr ? `: ${stderr}` : "."),
    );
  }
  return new ResolveError(
    "resolve.bridge_failed",
    `Bridge Resolve keluar dengan kode ${code ?? "tidak diketahui"}` +
      (stderr ? `: ${stderr}` : "."),
  );
}

/** Jalankan helper Python: kirim satu request JSON, terima satu hasil JSON. */
function invoke<T>(request: BridgeRequest): Promise<T> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(PYTHON, [BRIDGE_SCRIPT], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    activeChildren.add(child);
    child.once("close", () => activeChildren.delete(child));
    child.once("error", () => activeChildren.delete(child));

    const stdout: { chunks: Buffer[]; bytes: number } = { chunks: [], bytes: 0 };
    const stderr: { chunks: Buffer[]; bytes: number } = { chunks: [], bytes: 0 };
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      settle();
    };

    const abort = (error: Error): void => {
      child.kill("SIGKILL");
      finish(() => reject(error));
    };

    const capture = (buffer: typeof stdout) => (chunk: Buffer) => {
      if (settled) return;
      buffer.bytes += chunk.length;
      if (buffer.bytes > RESOLVE_MAX_BUFFER) {
        abort(maxBufferError());
        return;
      }
      buffer.chunks.push(chunk);
    };

    timer = setTimeout(() => abort(timeoutError()), RESOLVE_TIMEOUT_MS);

    child.stdout?.on("data", capture(stdout));
    child.stderr?.on("data", capture(stderr));

    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(() => reject(pythonError(error)));
    });

    child.on("close", (code, signal) => {
      finish(() => {
        const trimmedStderr = Buffer.concat(stderr.chunks).toString("utf8").trim();
        if (code !== 0) {
          reject(bridgeFailure(code, signal, trimmedStderr));
          return;
        }
        const output = Buffer.concat(stdout.chunks).toString("utf8");
        try {
          resolvePromise(JSON.parse(output) as T);
        } catch {
          const preview = output.trim().slice(0, 200) || "<kosong>";
          reject(
            new ResolveError(
              "resolve.output_invalid",
              `Output bridge Resolve bukan JSON: ${preview}`,
            ),
          );
        }
      });
    });

    // Tulis request lalu tutup stdin; helper membaca sampai EOF.
    child.stdin?.on("error", (error: Error) => {
      finish(() => reject(error));
    });
    child.stdin?.end(JSON.stringify(request));
  });
}

/** Tolak path dengan traversal/karakter kontrol (audit input). */
function assertSafePath(value: string, label: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new ResolveError("resolve.invalid_request", `${label} tidak boleh kosong.`);
  }
  if (/[\x00-\x1f]/.test(value)) {
    throw new ResolveError(
      "resolve.invalid_request",
      `${label} mengandung karakter kontrol yang tidak valid.`,
    );
  }
  if (value.split(/[\\/]/).includes("..")) {
    throw new ResolveError(
      "resolve.invalid_request",
      `${label} tidak boleh mengandung traversal path ("..").`,
    );
  }
}

export function createBridge(): ResolveBridge {
  return {
    listProjects: () => invoke<string[]>({ op: "list_projects" }),

    importMedia: (paths) => {
      for (const path of paths) assertSafePath(path, "path");
      return invoke<ImportedClip[]>({ op: "import_media", paths });
    },

    appendToTimeline: (clips) =>
      invoke<AppendedClip[]>({ op: "append_to_timeline", clips }),

    applyLut: (lutPath, nodeIndex) => {
      assertSafePath(lutPath, "lut_path");
      return invoke<LutResult>({
        op: "apply_lut",
        lut_path: lutPath,
        node_index: nodeIndex,
      });
    },

    setCdl: (input) =>
      invoke<SetCdlResult>({
        op: "set_cdl",
        node_index: input.node_index ?? 1,
        ...(input.slope !== undefined ? { slope: input.slope } : {}),
        ...(input.offset !== undefined ? { offset: input.offset } : {}),
        ...(input.power !== undefined ? { power: input.power } : {}),
        ...(input.saturation !== undefined ? { saturation: input.saturation } : {}),
      }),

    applyGradeFromDrrx: (input) => {
      assertSafePath(input.path, "path");
      return invoke<ApplyGradeFromDrrxResult>({
        op: "apply_grade_from_drx",
        path: input.path,
        grade_mode: input.grade_mode ?? 0,
      });
    },

    copyGrades: (targetItemIds) =>
      invoke<CopyGradesResult>({
        op: "copy_grades",
        target_item_ids: targetItemIds,
      }),

    resetGrades: () => invoke<ResetGradesResult>({ op: "reset_grades" }),

    importTimeline: (input) => {
      assertSafePath(input.path, "path");
      if (input.source_clips_path !== undefined) {
        assertSafePath(input.source_clips_path, "source_clips_path");
      }
      return invoke<ImportTimelineResult>({
        op: "import_timeline",
        path: input.path,
        ...(input.timeline_name !== undefined
          ? { timeline_name: input.timeline_name }
          : {}),
        ...(input.import_source_clips !== undefined
          ? { import_source_clips: input.import_source_clips }
          : {}),
        ...(input.source_clips_path !== undefined
          ? { source_clips_path: input.source_clips_path }
          : {}),
        ...(input.interlace_processing !== undefined
          ? { interlace_processing: input.interlace_processing }
          : {}),
      });
    },

    setRenderJob: (input) => {
      if (input.settings) {
        for (const [key, value] of Object.entries(input.settings)) {
          if (typeof value === "string" && /dir|path/i.test(key)) {
            assertSafePath(value, key);
          }
        }
      }
      return invoke<RenderJobResult>({
        op: "set_render_job",
        format: input.format,
        codec: input.codec,
        settings: input.settings ?? {},
      });
    },

    startRender: (jobIds) =>
      invoke<RenderStartResult>({ op: "start_render", job_ids: jobIds ?? [] }),

    getCurrentProject: () =>
      invoke<CurrentProjectResult>({ op: "get_current_project" }),

    listTimelines: () => invoke<ListTimelinesResult>({ op: "list_timelines" }),

    listMediaPoolItems: () => invoke<{ items: { media_pool_item_id: string; name: string; path: string }[]; count: number }>({ op: "list_media_pool_items" }),

    createBin: (name) => invoke<{ ok: true; name: string }>({ op: "create_bin", name }),

    setMediaMetadata: (input) => invoke<{ ok: true; item_id: string; key: string }>({ op: "set_media_metadata", item_id: input.item_id, key: input.key, value: input.value }),

    setCurrentTimeline: (input) =>
      invoke<SetCurrentTimelineResult>({
        op: "set_current_timeline",
        ...(input.index !== undefined ? { index: input.index } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
      }),

    createTimeline: (name) => invoke<{ ok: true; name: string }>({ op: "create_timeline", name }),

    deleteTimeline: (input) =>
      invoke<{ ok: true }>({
        op: "delete_timeline",
        ...(input.index !== undefined ? { index: input.index } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
      }),

    duplicateTimeline: (input) =>
      invoke<{ ok: true; name: string }>({
        op: "duplicate_timeline",
        ...(input.index !== undefined ? { index: input.index } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        new_name: input.new_name,
      }),

    addTrack: (trackType) =>
      invoke<{ ok: true; track_type: string }>({ op: "add_track", track_type: trackType }),

    deleteTrack: (trackType, trackIndex) =>
      invoke<{ ok: true; track_type: string; track_index: number }>({
        op: "delete_track",
        track_type: trackType,
        track_index: trackIndex,
      }),

    deleteTimelineItem: (input) =>
      invoke<DeleteTimelineItemResult>({
        op: "delete_timeline_item",
        item_id: input.item_id,
        ...(input.dry_run !== undefined ? { dry_run: input.dry_run } : {}),
      }),

    getRenderStatus: (jobIds) =>
      invoke<GetRenderStatusResult>({
        op: "get_render_status",
        ...(jobIds !== undefined ? { job_ids: jobIds } : {}),
      }),

    cancelRender: () =>
      invoke<CancelRenderResult>({
        op: "cancel_render",
      }),

    listTimelineItems: (trackType, trackIndex) =>
      invoke<ListTimelineItemsResult>({
        op: "list_timeline_items",
        ...(trackType !== undefined ? { track_type: trackType } : {}),
        ...(trackIndex !== undefined ? { track_index: trackIndex } : {}),
      }),

    getTimelineItem: (itemId) =>
      invoke<GetTimelineItemResult>({
        op: "get_timeline_item",
        item_id: itemId,
      }),

    doctor: () => invoke<ResolveDoctorResult>({ op: "doctor" }),
  };
}
