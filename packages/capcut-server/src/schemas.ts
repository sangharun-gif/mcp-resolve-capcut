import { z } from "zod";

/**
 * Skema parameter 8 tool server CapCut.
 * Semua waktu dalam microsecond (µs). Nama field mengikuti signature
 * capcut-cli (src/factory.ts, src/command-specs.ts, src/index.ts).
 */

/** Parameter yang sama di semua tool. */
const draftPath = () =>
  z.string().min(1).describe("Path absolut draft_content.json.");

/** ID segment; CLI menerima prefix ≥ 6 karakter. */
const segmentId = () =>
  z
    .string()
    .min(6)
    .describe("ID segment (prefix ≥ 6 karakter, seperti yang diterima CLI).");

/** capcut_get_draft_info — cmdInfo(draft, flags), JSON tanpa --human */
export const getDraftInfoInput = {
  draft_path: draftPath(),
};

/** capcut_init_draft — `capcut init <name> [--ratio <r> | --width --height]` */
export const initDraftInput = {
  name: z.string().min(1).describe("Nama project/draft."),
  ratio: z
    .enum(["16:9", "9:16", "1:1", "4:3", "3:4"])
    .default("16:9")
    .describe("Preset rasio kanvas. Default 16:9 (1920x1080)."),
  width: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Lebar kanvas eksak; wajib berpasangan dengan height (menimpa ratio)."),
  height: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Tinggi kanvas eksak; wajib berpasangan dengan width (menimpa ratio)."),
};

/** capcut_add_video — addVideo(draft, path, { path, start, duration, width?, height?, trackName? }) */
export const addVideoInput = {
  draft_path: draftPath(),
  path: z.string().min(1).describe("Path absolut file video/gambar."),
  start_us: z.number().int().min(0).describe("Posisi awal di timeline (µs)."),
  duration_us: z
    .number()
    .int()
    .min(0)
    .describe("Durasi di timeline (µs). 0 = diprobe dari file oleh CLI."),
  width: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Lebar source; default diprobe CLI (fallback 1920)."),
  height: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Tinggi source; default diprobe CLI (fallback 1080)."),
  track_name: z.string().min(1).default("video").describe("Nama track tujuan."),
};

/** capcut_add_audio — addAudio(draft, path, { path, start, duration, volume?, trackName? }) */
export const addAudioInput = {
  draft_path: draftPath(),
  path: z.string().min(1).describe("Path absolut file audio."),
  start_us: z.number().int().min(0).describe("Posisi awal di timeline (µs)."),
  duration_us: z
    .number()
    .int()
    .min(0)
    .describe("Durasi (µs). 0 = diprobe dari file oleh CLI."),
  volume: z.number().min(0).max(1).default(1).describe("Volume 0.0–1.0. Default 1.0."),
  track_name: z.string().min(1).default("audio").describe("Nama track audio."),
};

/** capcut_add_text — addText(draft, _, { text, start, duration, fontSize?, color?, alignment?, x?, y?, trackName? }) */
export const addTextInput = {
  draft_path: draftPath(),
  text: z.string().min(1).describe("Isi teks."),
  start_us: z.number().int().min(0).describe("Posisi awal (µs)."),
  duration_us: z.number().int().positive().describe("Durasi (µs)."),
  font_size: z.number().positive().default(15).describe("Ukuran font. Default 15."),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .default("#FFFFFF")
    .describe("Warna teks format #RRGGBB. Default #FFFFFF."),
  alignment: z
    .union([z.literal(0), z.literal(1), z.literal(2)])
    .default(1)
    .describe("0 = kiri, 1 = tengah, 2 = kanan. Default 1."),
  x: z.number().min(-1).max(1).optional().describe("Posisi horizontal, -1..1."),
  y: z.number().min(-1).max(1).optional().describe("Posisi vertikal, -1..1."),
  track_name: z.string().min(1).default("text").describe("Nama track teks."),
};

/** capcut_add_transition — addTransition(draft, segmentId, slug, durationUs?, namespace) */
export const addTransitionInput = {
  draft_path: draftPath(),
  segment_id: z.string().min(1).describe("ID segment target."),
  slug: z
    .string()
    .min(1)
    .describe("Slug transisi CapCut, mis. \"Dissolve\". Daftar: `capcut enums --transitions`."),
  duration_us: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Durasi transisi (µs). Default mengikuti durasi bawaan slug."),
};

/** capcut_set_speed — `capcut speed <project> <id> <multiplier>` (multiplier > 0) */
export const setSpeedInput = {
  draft_path: draftPath(),
  segment_id: segmentId(),
  multiplier: z.number().positive().describe("Faktor kecepatan; harus > 0."),
};

/**
 * capcut_set_volume — cmdVolume(draft, filePath, segId, level)
 * Terverifikasi di src/index.ts: validasi `level >= 0`,
 * output { ok, id, old_volume, new_volume }.
 */
export const setVolumeInput = {
  draft_path: draftPath(),
  segment_id: segmentId(),
  volume: z
    .number()
    .min(0)
    .describe("Level volume; CLI menolak nilai < 0. 1.0 = volume asli."),
};

export type GetDraftInfoInput = z.infer<z.ZodObject<typeof getDraftInfoInput>>;
export type InitDraftInput = z.infer<z.ZodObject<typeof initDraftInput>>;
export type AddVideoInput = z.infer<z.ZodObject<typeof addVideoInput>>;
export type AddAudioInput = z.infer<z.ZodObject<typeof addAudioInput>>;
export type AddTextInput = z.infer<z.ZodObject<typeof addTextInput>>;
export type AddTransitionInput = z.infer<z.ZodObject<typeof addTransitionInput>>;
export type SetSpeedInput = z.infer<z.ZodObject<typeof setSpeedInput>>;
export type SetVolumeInput = z.infer<z.ZodObject<typeof setVolumeInput>>;


/** capcut_doctor — diagnostik read-only, tanpa parameter. */
export const doctorInput = {};
export const doctorSchema = z.object(doctorInput);
export type DoctorInput = z.infer<typeof doctorSchema>;
