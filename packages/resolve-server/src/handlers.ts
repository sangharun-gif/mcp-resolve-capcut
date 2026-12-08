import { spawnSync } from "node:child_process";

import type {
  AppendToTimelineInput,
  ApplyLutInput,
  SetCdlInput,
  ApplyGradeFromDrrxInput,
  CopyGradesInput,
  ResetGradesInput,
  GetCurrentProjectInput,
  ImportMediaInput,
  ListTimelinesInput,
  SetCurrentTimelineInput,
  SetRenderJobInput,
  StartRenderInput,
  DeleteTimelineItemInput,
  GetRenderStatusInput,
  CancelRenderInput,
  ListTimelineItemsInput,
  GetTimelineItemInput,
  ImportTimelineInput,
  CreateTimelineInput,
  DeleteTimelineInput,
  DuplicateTimelineInput,
  AddTrackInput,
  DeleteTrackInput,
  ListMediaPoolItemsInput,
  CreateBinInput,
  SetMediaMetadataInput,
} from "./schemas.js";
import {
  setCurrentTimelineSchema,
  deleteTimelineItemSchema,
  getRenderStatusSchema,
  cancelRenderSchema,
  listTimelineItemsSchema,
  getTimelineItemSchema,
  importTimelineSchema,
  createTimelineSchema,
  deleteTimelineSchema,
  duplicateTimelineSchema,
  addTrackSchema,
  deleteTrackSchema,
} from "./schemas.js";
import { ResolveError } from "./errors.js";
import type { ResolveBridge } from "./resolve-bridge.js";
import { waitForRender } from "./render-wait.js";

/**
 * Handler tool. Setiap handler hanya menerjemahkan parameter tool ke
 * pemanggilan bridge; logika Resolve ada di bridge (helper Python fusionscript).
 */
function probeCapcutCli(capcutPath: string) {
  const result = spawnSync(capcutPath, ["--version"], {
    timeout: 5000,
    encoding: "utf8",
  });
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return {
        available: false,
        path: capcutPath,
        error: `Binary capcut tidak ditemukan ("${capcutPath}"). Set env CAPCUT_CLI.`,
      };
    }
    return { available: false, path: capcutPath, error: result.error.message };
  }
  const version = (result.stdout || result.stderr || "").trim().split(/\r?\n/)[0];
  if (result.status !== 0) {
    return {
      available: true,
      path: capcutPath,
      ...(version ? { version } : {}),
      error: `capcut keluar dengan kode ${result.status ?? "tidak diketahui"}.`,
    };
  }
  return { available: true, path: capcutPath, ...(version ? { version } : {}) };
}

export function createHandlers(bridge: ResolveBridge) {
  return {
    async resolveListProjects() {
      const projects = await bridge.listProjects();
      return { ok: true, projects };
    },

    async resolveImportMedia(input: ImportMediaInput) {
      const clips = await bridge.importMedia(input.paths);
      return { ok: true, imported: clips, count: clips.length };
    },

    async resolveAppendToTimeline(input: AppendToTimelineInput) {
      const clips = await bridge.appendToTimeline(input.clips);
      return { ok: true, appended: clips, count: clips.length };
    },

    async resolveApplyLut(input: ApplyLutInput) {
      return bridge.applyLut(input.lut_path, input.node_index);
    },

    async resolveSetCdl(input: SetCdlInput) {
      return bridge.setCdl(input);
    },

    async resolveApplyGradeFromDrrx(input: ApplyGradeFromDrrxInput) {
      return bridge.applyGradeFromDrrx(input);
    },

    async resolveCopyGrades(input: CopyGradesInput) {
      return bridge.copyGrades(input.target_item_ids);
    },

    async resolveResetGrades() {
      return bridge.resetGrades();
    },

    async resolveImportTimeline(input: ImportTimelineInput) {
      const parsed = importTimelineSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_import_timeline: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
          "Pesan menyebut path argumen yang tidak valid.",
        );
      }
      return bridge.importTimeline(parsed.data);
    },

    async resolveSetRenderJob(input: SetRenderJobInput) {
      const job = await bridge.setRenderJob({
        format: input.format,
        codec: input.codec,
        ...(input.settings ? { settings: input.settings } : {}),
      });
      return { ok: true, ...job };
    },

    async resolveStartRender(input: StartRenderInput) {
      return bridge.startRender(input.job_ids);
    },

    async resolveGetCurrentProject(_input: GetCurrentProjectInput) {
      return bridge.getCurrentProject();
    },

    async resolveListTimelines(_input: ListTimelinesInput) {
      return bridge.listTimelines();
    },

    async resolveListMediaPoolItems() {
      return bridge.listMediaPoolItems();
    },

    async resolveCreateBin(input: CreateBinInput) {
      return bridge.createBin(input.name);
    },

    async resolveSetMediaMetadata(input: SetMediaMetadataInput) {
      return bridge.setMediaMetadata({ item_id: input.item_id, key: input.key, value: input.value });
    },

    async resolveSetCurrentTimeline(input: SetCurrentTimelineInput) {
      const parsed = setCurrentTimelineSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_set_current_timeline: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
          "Pesan menyebut path argumen yang tidak valid.",
        );
      }
      return bridge.setCurrentTimeline(parsed.data);
    },

    async resolveDeleteTimelineItem(input: DeleteTimelineItemInput) {
      const parsed = deleteTimelineItemSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_delete_timeline_item: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.deleteTimelineItem(parsed.data as DeleteTimelineItemInput);
    },

    async resolveGetRenderStatus(input: GetRenderStatusInput) {
      const parsed = getRenderStatusSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_get_render_status: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      const { job_ids, wait, timeout_ms, poll_interval_ms } = parsed.data;
      if (!wait) return bridge.getRenderStatus(job_ids);
      return waitForRender(bridge, {
        jobIds: job_ids,
        timeoutMs: timeout_ms,
        pollIntervalMs: poll_interval_ms,
      });
    },

    async resolveCancelRender(input: CancelRenderInput) {
      const parsed = cancelRenderSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_cancel_render: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.cancelRender();
    },

    async resolveListTimelineItems(input: ListTimelineItemsInput) {
      const parsed = listTimelineItemsSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_list_timeline_items: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.listTimelineItems(parsed.data.track_type, parsed.data.track_index);
    },

    async resolveGetTimelineItem(input: GetTimelineItemInput) {
      const parsed = getTimelineItemSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_get_timeline_item: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.getTimelineItem(parsed.data.item_id);
    },

    async resolveCreateTimeline(input: CreateTimelineInput) {
      const parsed = createTimelineSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_create_timeline: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.createTimeline(parsed.data.name);
    },

    async resolveDeleteTimeline(input: DeleteTimelineInput) {
      const parsed = deleteTimelineSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_delete_timeline: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.deleteTimeline(parsed.data as DeleteTimelineInput);
    },

    async resolveDuplicateTimeline(input: DuplicateTimelineInput) {
      const parsed = duplicateTimelineSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_duplicate_timeline: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.duplicateTimeline(parsed.data as DuplicateTimelineInput);
    },

    async resolveAddTrack(input: AddTrackInput) {
      const parsed = addTrackSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_add_track: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.addTrack(parsed.data.track_type);
    },

    async resolveDeleteTrack(input: DeleteTrackInput) {
      const parsed = deleteTrackSchema.safeParse(input);
      if (!parsed.success) {
        throw new ResolveError(
          "tool.invalid_arguments",
          `Invalid arguments for tool resolve_delete_track: ${parsed.error.issues
            .map((issue) => issue.message)
            .join(", ")}`,
        );
      }
      return bridge.deleteTrack(parsed.data.track_type, parsed.data.track_index);
    },

    async resolveDoctor() {
      const capcutPath = process.env.CAPCUT_CLI ?? "capcut";
      const capcutProbe = probeCapcutCli(capcutPath);

      try {
        const r = await bridge.doctor();
        return {
          ok:
            r.resolve_module.available &&
            r.resolve_running.running &&
            r.project_open.open,
          python: {
            available: true,
            path: r.python_executable,
            version: r.python_version,
          },
          resolve_module: r.resolve_module,
          resolve_running: r.resolve_running,
          project_open: r.project_open,
          capcut_cli: capcutProbe,
          paths: r.paths,
        };
      } catch (error) {
        const shaped =
          error instanceof ResolveError
            ? error
            : new ResolveError(
                "resolve.internal_error",
                error instanceof Error ? error.message : String(error),
              );
        const pythonAvailable = shaped.code !== "resolve.python_missing";
        return {
          ok: false,
          python: {
            available: pythonAvailable,
            path: process.env.RESOLVE_PYTHON ?? "python3",
            error: shaped.message,
          },
          resolve_module: { available: false, error: shaped.message, code: shaped.code },
          resolve_running: { running: false, error: shaped.message, code: shaped.code },
          project_open: { open: false, error: shaped.message, code: shaped.code },
          capcut_cli: capcutProbe,
        };
      }
    },
  };
}
