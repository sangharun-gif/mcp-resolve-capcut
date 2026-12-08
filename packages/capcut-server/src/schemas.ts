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

/** capcut_render — `capcut render <project> [--out ...] [options]` (proxy preview) */
export const renderInput = {
  draft_path: draftPath(),
  output_path: z
    .string()
    .min(1)
    .optional()
    .describe("Path file preview output. Default <draftdir>/preview.mp4."),
  start_us: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Awal range preview (µs)."),
  end_us: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Akhir range preview (µs)."),
  scale: z.number().positive().optional().describe("Faktor skala proxy. Default 0.5."),
  fps: z.number().positive().optional().describe("FPS output."),
  encoder: z.string().min(1).optional().describe("Encoder video ffmpeg (-c:v)."),
  crf: z
    .number()
    .int()
    .min(0)
    .max(51)
    .optional()
    .describe("Nilai CRF 0..51 (default 28); mutually exclusive with video_bitrate."),
  video_bitrate: z
    .string()
    .regex(/^(?:0\.\d*[1-9]\d*|[1-9]\d*(?:\.\d+)?)[kKmM]?$/)
    .optional()
    .describe("Target bitrate video, mis. 2500k atau 4M."),
  audio_track: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Indeks stream audio 0-based."),
  audio_channel: z
    .enum(["left", "right", "mix"])
    .optional()
    .describe("Kanal audio yang dimainkan."),
  burn_captions: z.boolean().optional().describe("Bakar teks ke video."),
  soft_captions: z.boolean().optional().describe("Mux subtitle stream toggleable."),
  all_video_tracks: z.boolean().optional().describe("Composite semua track video."),
  strict: z.boolean().optional().describe("Tolak bila fidelity tidak faithful."),
  verify: z.boolean().optional().describe("Verifikasi durasi output."),
  dry_run: z.boolean().optional().describe("Bangun plan tanpa menjalankan ffmpeg."),
  ffmpeg_cmd: z.string().min(1).optional().describe("Binary ffmpeg."),
  ffprobe_cmd: z.string().min(1).optional().describe("Binary ffprobe."),
};

export type RenderInput = z.infer<z.ZodObject<typeof renderInput>>;

/** capcut_export_timeline — `capcut export-timeline <project> [--out ...] [--captions ...]` */
export const exportTimelineInput = {
  draft_path: draftPath(),
  output_path: z
    .string()
    .min(1)
    .describe("Path file .otio output (wajib agar MCP tidak mengembalikan OTIO besar ke stdout)."),
  captions: z
    .enum(["skip", "markers"])
    .optional()
    .describe("skip = abaikan caption (default); markers = tulis cue sebagai marker OTIO."),
};

export type ExportTimelineInput = z.infer<z.ZodObject<typeof exportTimelineInput>>;

/** capcut_lint — `capcut lint <project> [options]` */
export const lintInput = {
  draft_path: draftPath(),
  max_chars: z.number().int().positive().optional().describe("Maks karakter per baris caption."),
  max_cue_secs: z.number().positive().optional().describe("Maks durasi cue (detik)."),
  min_gap_ms: z.number().int().min(0).optional().describe("Gap minimum antar caption (ms)."),
  max_cps: z.number().min(0).optional().describe("Maks karakter per detik (0 = nonaktif)."),
  safe_area: z.number().min(0).max(1).optional().describe("Fraksi safe area vertikal (0 = nonaktif)."),
  safe_platform: z.string().min(1).optional().describe("Platform 9:16 untuk cek posisi."),
  no_check_paths: z.boolean().optional().describe("Lewati cek path media lokal."),
  fix: z.boolean().optional().describe("Perbaiki masalah yang bisa diperbaiki dan tulis draft."),
  frame_grid: z.boolean().optional().describe("Cek target range terhadap fps."),
  no_probe: z.boolean().optional().describe("Lewati cek media ffprobe."),
  max_still_secs: z.number().positive().optional().describe("Peringatan still terlalu lama (detik)."),
  max_shot_secs: z.number().positive().optional().describe("Peringatan shot terlalu lama (detik)."),
  min_silent_secs: z.number().positive().optional().describe("Peringatan rentang senyap (detik)."),
  pip: z.boolean().optional().describe("Validasi workflow PIP + mask lokal."),
  ffprobe_cmd: z.string().min(1).optional().describe("Binary ffprobe."),
};

export type LintInput = z.infer<z.ZodObject<typeof lintInput>>;

/** capcut_remove_segment — `capcut remove <project> <segment-id> [...]` */
export const removeSegmentInput = {
  draft_path: draftPath(),
  segment_id: z.string().min(6).describe("ID segment yang dihapus."),
  keep_track: z.boolean().optional().describe("Pertahankan track walau kosong."),
  keep_materials: z.boolean().optional().describe("Lewati sweep material yatim."),
  ripple: z.boolean().optional().describe("Tutup rentang waktu yang dihapus di semua track."),
  ripple_captions: z.boolean().optional().describe("Sesuaikan timing caption statis saat ripple."),
};

export type RemoveSegmentInput = z.infer<z.ZodObject<typeof removeSegmentInput>>;

/** capcut_import_timeline — `capcut import-timeline <file.otio> (--out ... | --into ...)` */
export const importTimelineInput = {
  otio_path: z.string().min(1).describe("Path file .otio yang diimpor."),
  output_path: z.string().min(1).optional().describe("Buat draft baru di path ini (mutually exclusive dengan into_path)."),
  into_path: z.string().min(1).optional().describe("Append ke draft existing di path ini."),
  template_path: z.string().min(1).optional().describe("Template directory untuk --out."),
};

export type ImportTimelineInput = z.infer<z.ZodObject<typeof importTimelineInput>>;


/** capcut_doctor — diagnostik read-only, tanpa parameter. */
export const doctorInput = {};
export const doctorSchema = z.object(doctorInput);
export type DoctorInput = z.infer<typeof doctorSchema>;

/** capcut_set_opacity */
export const setOpacityInput = {
  draft_path: z.string().min(1),
  segment_id: z.string().min(1),
  alpha: z.number().min(0).max(1),
};

export const setOpacitySchema = z.object(setOpacityInput);
export type SetOpacityInput = z.infer<typeof setOpacitySchema>;

/** capcut_keyframe */
export const keyframeInput = {
  draft_path: z.string().min(1),
  segment_id: z.string().min(1),
  property: z.string().min(1),
  time_us: z.number().int().min(0),
  value: z.number(),
  easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out", "hold"]).optional(),
};

export const keyframeSchema = z.object(keyframeInput);
export type KeyframeInput = z.infer<typeof keyframeSchema>;


/** capcut_set_position */
export const setPositionInput = {
  draft_path: z.string().min(1),
  segment_id: z.string().min(1),
  x: z.number(),
  y: z.number(),
  time_us: z.number().int().min(0).optional(),
  easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out", "hold"]).optional(),
};
export const setPositionSchema = z.object(setPositionInput);
export type SetPositionInput = z.infer<typeof setPositionSchema>;

/** capcut_set_scale */
export const setScaleInput = {
  draft_path: z.string().min(1),
  segment_id: z.string().min(1),
  scale: z.number(),
  time_us: z.number().int().min(0).optional(),
  easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out", "hold"]).optional(),
};
export const setScaleSchema = z.object(setScaleInput);
export type SetScaleInput = z.infer<typeof setScaleSchema>;

/** capcut_set_rotation */
export const setRotationInput = {
  draft_path: z.string().min(1),
  segment_id: z.string().min(1),
  degrees: z.number(),
  time_us: z.number().int().min(0).optional(),
  easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out", "hold"]).optional(),
};
export const setRotationSchema = z.object(setRotationInput);
export type SetRotationInput = z.infer<typeof setRotationSchema>;

export const enumsInput = {
  category: z
    .enum([
      "transitions",
      "masks",
      "image_intros",
      "image_outros",
      "image_combos",
      "text_intros",
      "text_outros",
      "text_loop_anims",
      "scene_effects",
      "character_effects",
      "audio_effects",
      "fonts",
      "filters",
      "bubbles",
    ])
    .describe("Kategori enum yang akan didaftar."),
  jianying: z.boolean().optional().describe("Gunakan namespace JianYing."),
};
export const enumsSchema = z.object(enumsInput);
export type EnumsInput = z.infer<typeof enumsSchema>;

export const catalogueInput = {
  query: z.string().min(1).describe("Kata kunci pencarian resource."),
  kind: z
    .enum([
      "transitions",
      "masks",
      "image_intros",
      "image_outros",
      "image_combos",
      "text_intros",
      "text_outros",
      "text_loop_anims",
      "scene_effects",
      "character_effects",
      "audio_effects",
      "fonts",
      "filters",
      "bubbles",
    ])
    .optional()
    .describe("Filter kategori (opsional)."),
  limit: z.number().int().min(1).optional().describe("Batas jumlah hasil."),
  jianying: z.boolean().optional().describe("Gunakan namespace JianYing."),
};
export const catalogueSchema = z.object(catalogueInput);
export type CatalogueInput = z.infer<typeof catalogueSchema>;

export const restoreInput = {
  draft_path: z.string().min(1).describe("Path draft."),
  step: z.number().int().min(1).optional().describe("Nomor snapshot yang dipulihkan."),
  list: z.boolean().optional().describe("Daftar snapshot tanpa mutasi."),
};
export const restoreSchema = z.object(restoreInput);
export type RestoreInput = z.infer<typeof restoreSchema>;
