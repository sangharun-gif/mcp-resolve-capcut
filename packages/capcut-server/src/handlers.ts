import type {
  AddAudioInput,
  AddTextInput,
  AddTransitionInput,
  ExportTimelineInput,
  ImportTimelineInput,
  LintInput,
  RemoveSegmentInput,
  AddVideoInput,
  GetDraftInfoInput,
  InitDraftInput,
  RenderInput,
  SetSpeedInput,
  SetVolumeInput,
  SetOpacityInput,
  KeyframeInput,
  SetPositionInput,
  SetScaleInput,
  SetRotationInput,
  EnumsInput,
  CatalogueInput,
  RestoreInput,
} from "./schemas.js";
import type { CapCutBridge } from "./capcut-bridge.js";
import { spawnSync } from "node:child_process";

/**
 * Handler tool. Parameter tool sudah bertipe sama dengan spec bridge, jadi
 * tiap handler cukup meneruskannya.
 */
export function createHandlers(bridge: CapCutBridge) {
  return {
    async capcutGetDraftInfo(input: GetDraftInfoInput) {
      return bridge.getDraftInfo(input);
    },

    async capcutInitDraft(input: InitDraftInput) {
      return bridge.initDraft(input);
    },

    async capcutAddVideo(input: AddVideoInput) {
      return bridge.addVideo(input);
    },

    async capcutAddAudio(input: AddAudioInput) {
      return bridge.addAudio(input);
    },

    async capcutAddText(input: AddTextInput) {
      return bridge.addText(input);
    },

    async capcutAddTransition(input: AddTransitionInput) {
      return bridge.addTransition(input);
    },

    async capcutSetSpeed(input: SetSpeedInput) {
      return bridge.setSpeed(input);
    },

    async capcutSetVolume(input: SetVolumeInput) {
      return bridge.setVolume(input);
    },

    async capcutSetOpacity(input: SetOpacityInput) {
      return bridge.setOpacity(input);
    },

    async capcutKeyframe(input: KeyframeInput) {
      return bridge.keyframe(input);
    },

    async capcutSetPosition(input: SetPositionInput) {
      return bridge.setPosition({ draft_path: input.draft_path, segment_id: input.segment_id, x: input.x, y: input.y, time_us: input.time_us, easing: input.easing });
    },

    async capcutSetScale(input: SetScaleInput) {
      return bridge.setScale({ draft_path: input.draft_path, segment_id: input.segment_id, scale: input.scale, time_us: input.time_us, easing: input.easing });
    },

    async capcutSetRotation(input: SetRotationInput) {
      return bridge.setRotation({ draft_path: input.draft_path, segment_id: input.segment_id, degrees: input.degrees, time_us: input.time_us, easing: input.easing });
    },

    async capcutRender(input: RenderInput) {
      return bridge.render(input);
    },

    async capcutExportTimeline(input: ExportTimelineInput) {
      return bridge.exportTimeline(input);
    },

    async capcutLint(input: LintInput) {
      return bridge.lint(input);
    },

    async capcutRemoveSegment(input: RemoveSegmentInput) {
      return bridge.removeSegment(input);
    },

    async capcutImportTimeline(input: ImportTimelineInput) {
      return bridge.importTimeline(input);
    },

    async capcutEnums(input: EnumsInput) {
      return { items: await bridge.enums(input) };
    },

    async capcutCatalogue(input: CatalogueInput) {
      return { results: await bridge.catalogue(input) };
    },

    async capcutRestore(input: RestoreInput) {
      return bridge.restore(input);
    },

    async capcutDoctor() {
      const bin = process.env.CAPCUT_CLI ?? "capcut";
      const result = spawnSync(bin, ["--version"], { timeout: 5000, encoding: "utf8" });
      if (result.error) {
        const code = (result.error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          return {
            ok: false,
            binary: {
              available: false,
              path: bin,
              error: `Binary capcut tidak ditemukan ("${bin}"). Set env CAPCUT_CLI.`,
            },
            node: { version: process.version },
          };
        }
        return {
          ok: false,
          binary: { available: false, path: bin, error: result.error.message },
          node: { version: process.version },
        };
      }
      const version = (result.stdout || result.stderr || "").trim().split(/\r?\n/)[0];
      const ok = result.status === 0;
      return {
        ok,
        binary: {
          available: true,
          path: bin,
          ...(version ? { version } : {}),
          ...(ok ? {} : { error: `capcut keluar dengan kode ${result.status ?? "tidak diketahui"}.` }),
        },
        node: { version: process.version },
      };
    },
  };
}
