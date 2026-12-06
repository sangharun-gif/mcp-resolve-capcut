import type {
  AddAudioInput,
  AddTextInput,
  AddTransitionInput,
  AddVideoInput,
  GetDraftInfoInput,
  InitDraftInput,
  SetSpeedInput,
  SetVolumeInput,
} from "./schemas.js";
import type { CapCutBridge } from "./capcut-bridge.js";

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
  };
}
