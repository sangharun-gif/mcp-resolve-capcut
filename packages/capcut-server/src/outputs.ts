import { z } from "zod";

/**
 * Skema output 8 tool server CapCut.
 *
 * Bentuknya mengikuti output `capcut-cli` 0.39.1 yang terdokumentasi di
 * capcut-bridge.ts. Semua field yang tipenya belum benar-benar teramati
 * (`registration`, `dimension_source`, isi `media_probe`) sengaja memakai
 * `z.unknown()`: schema tetap menyebut field-nya untuk client, tetapi tidak
 * menggagalkan tool call karena bentuk yang tidak terduga.
 *
 * Objek bersarang memakai `passthrough()` agar JSON Schema yang dihasilkan
 * tidak mengunci client pada key yang sudah dikenal saja.
 */

/**
 * Field yang bentuk aslinya belum teramati persis (`registration`,
 * `dimension_source`, isi `media_probe`): schema tetap menyebut field-nya untuk
 * client, tetapi tipenya dibiarkan apa pun supaya nilai yang bentuknya tak
 * terduga tidak menggagalkan tool call yang sebenarnya berhasil.
 */
const opaqueField = z.unknown();

export const getDraftInfoOutput = {
  id: z.string(),
  name: z.string(),
  duration_us: z.number(),
  fps: z.number(),
  width: z.number(),
  height: z.number(),
  ratio: z.string(),
  tracks: z.number(),
  segments: z.number(),
  platform: z
    .string()
    .nullable()
    .describe("`CapCut <versi>`/`JianYing <versi>`, null bila draft tanpa platform."),
  material_types: z.number(),
  materials_with_items: z.number(),
  material_summary: z
    .array(z.object({ type: z.string(), count: z.number() }).passthrough())
    .describe("Nama grup material beserta jumlah item-nya."),
};

export const initDraftOutput = {
  ok: z.boolean(),
  name: z.string(),
  draft_path: z.string(),
  file_path: z.string(),
  registered: z.boolean(),
  canvas: z
    .object({ width: z.number(), height: z.number(), ratio: z.string() })
    .passthrough()
    .nullable()
    .describe("null bila canvas tidak diminta (template default 1920x1080)."),
  template: z
    .object({
      source: z.string(),
      path: z.string(),
      app_version: z.string(),
      skipped: z.array(z.string()),
      reset: z.array(z.string()),
      store: z
        .object({
          projects: z.number(),
          readable: z.number(),
          markerless: z.number(),
          encrypted: z.number(),
          unreadable: z.number(),
        })
        .passthrough(),
    })
    .passthrough(),
};

/** Output `add-video` dan `add-audio` (dokumentasi CLI sama). */
export const addClipOutput = {
  ok: z.boolean(),
  segment_id: z.string(),
  material_id: z.string(),
  track_id: z.string(),
  path: z.string(),
  start_us: z.number(),
  duration_us: z.number(),
  duration_source: z
    .enum(["argument", "ffprobe"])
    .describe("`argument` bila durasi dari parameter, `ffprobe` bila diprobe."),
  width: z.number().optional().describe("Hanya ada pada add-video."),
  height: z.number().optional().describe("Hanya ada pada add-video."),
  dimension_source: opaqueField,
  media_probe: opaqueField,
  registration: opaqueField,
};

export const addTextOutput = {
  ok: z.boolean(),
  segment_id: z.string(),
  material_id: z.string(),
  track_id: z.string(),
  text: z.string(),
  start_us: z.number(),
  duration_us: z.number(),
};

export const addTransitionOutput = {
  ok: z.boolean(),
  /** CLI mencetak camelCase untuk command ini. */
  segmentId: z.string(),
  transition_id: z.string(),
  name: z.string(),
  duration_us: z.number(),
};

export const setSpeedOutput = {
  ok: z.boolean(),
  id: z.string(),
  old_speed: z.number(),
  new_speed: z.number(),
};

export const setVolumeOutput = {
  ok: z.boolean(),
  id: z.string(),
  old_volume: z.number(),
  new_volume: z.number(),
};


export const doctorOutput = {
  ok: z.boolean(),
  binary: z.object({
    available: z.boolean(),
    path: z.string(),
    version: z.string().optional(),
    error: z.string().optional(),
  }),
  node: z.object({
    version: z.string(),
  }),
};
