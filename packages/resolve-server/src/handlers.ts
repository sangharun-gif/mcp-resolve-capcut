import type {
  AppendToTimelineInput,
  ApplyLutInput,
  GetCurrentProjectInput,
  ImportMediaInput,
  ListTimelinesInput,
  SetCurrentTimelineInput,
  SetRenderJobInput,
  StartRenderInput,
} from "./schemas.js";
import type { ResolveBridge } from "./resolve-bridge.js";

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
      return bridge.setCurrentTimeline(input);
    },
  };
}
