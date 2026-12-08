import type {
  AppendToTimelineInput,
  ApplyLutInput,
  GetCurrentProjectInput,
  GetRenderStatusInput,
  ImportMediaInput,
  ListTimelinesInput,
  SetCurrentTimelineInput,
  SetRenderJobInput,
  StartRenderInput,
  ImportTimelineInput,
} from "./schemas.js";
import {
  getRenderStatusSchema,
  setCurrentTimelineSchema,
  importTimelineSchema,
} from "./schemas.js";
import { ResolveError } from "./errors.js";
import type { ResolveBridge } from "./resolve-bridge.js";
import { waitForRender } from "./render-wait.js";

/**
 * Handler tool. Setiap handler hanya menerjemahkan parameter tool ke
 * pemanggilan bridge; logika Resolve ada di bridge (helper Python fusionscript).
 */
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
        ...(job_ids !== undefined ? { jobIds: job_ids } : {}),
        timeoutMs: timeout_ms,
        pollIntervalMs: poll_interval_ms,
      });
    },
  };
}
