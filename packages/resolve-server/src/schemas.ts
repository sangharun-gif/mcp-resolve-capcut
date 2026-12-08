import { z } from "zod";

/**
 * Skema parameter 6 tool server DaVinci Resolve.
 * Semua nama field mengikuti signature yang terverifikasi di
 * fusionscript-stubs (fusionscript.pyi) dan README Resolve Scripting API.
 */

/** resolve_import_media — MediaPool.ImportMedia(items: List[str]) */
export const importMediaInput = {
  paths: z
    .array(z.string().min(1))
    .min(1)
    .describe("Daftar path absolut file media yang akan diimpor ke Media Pool."),
};

/**
 * resolve_append_to_timeline — MediaPool.AppendToTimeline(clipInfo: List[MediaPoolClipInfo])
 * Key per item: mediaPoolItem, startFrame, endFrame, trackIndex, recordFrame,
 * mediaType (1 = video, 2 = audio, opsional).
 */
export const appendToTimelineInput = {
  clips: z
    .array(
      z.object({
        media_pool_item_id: z
          .string()
          .min(1)
          .describe("UniqueId MediaPoolItem hasil resolve_import_media."),
        start_frame: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Frame awal di source clip (startFrame)."),
        end_frame: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Frame akhir di source clip (endFrame)."),
        track_index: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("Index track tujuan, 1-based (trackIndex)."),
        record_frame: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Frame posisi di timeline (recordFrame)."),
        media_type: z
          .union([z.literal(1), z.literal(2)])
          .optional()
          .describe("1 = video, 2 = audio. Opsional; Resolve menyimpulkan dari track."),
      }),
    )
    .min(1)
    .describe("Satu atau lebih clip yang ditempel ke timeline."),
};

/**
 * resolve_import_timeline — MediaPool.ImportTimelineFromFile(filePath, {importOptions})
 * -> Timeline. Mendukung AAF/EDL/XML/FCPXML/DRT/ADL/OTIO (OTIO tergantung versi Resolve).
 * `sourceClipsFolders` sengaja tidak diekspos: API-nya butuh objek Folder Media Pool,
 * bukan path.
 */
export const importTimelineInput = {
  path: z
    .string()
    .min(1)
    .describe("Path absolut file timeline (AAF/EDL/XML/FCPXML/OTIO)."),
  timeline_name: z
    .string()
    .min(1)
    .optional()
    .describe('Nama timeline yang dibuat ("timelineName").'),
  import_source_clips: z
    .boolean()
    .optional()
    .describe(
      'Impor source clip ke Media Pool ("importSourceClips"); default Resolve true.',
    ),
  source_clips_path: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Folder alternatif untuk mencari media yang path aslinya tidak terjangkau ("sourceClipsPath").',
    ),
  interlace_processing: z
    .boolean()
    .optional()
    .describe('Aktifkan interlace processing ("interlaceProcessing"); hanya untuk AAF.'),
};

export const importTimelineSchema = z.object(importTimelineInput);

export type ImportTimelineInput = z.infer<typeof importTimelineSchema>;

/**
 * resolve_apply_lut — clip di playhead: Timeline.GetCurrentVideoItem()
 * -> TimelineItem.GetNodeGraph() -> Graph.SetLUT(nodeIndex, lutPath)
 */
export const applyLutInput = {
  lut_path: z.string().min(1).describe("Path absolut file .cube LUT."),
  node_index: z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe("Index node pada Node Graph, 1-based (sejak Resolve 16.2.0)."),
};

/**
 * resolve_set_render_job — SetCurrentRenderFormatAndCodec(format, codec)
 * + SetRenderSettings({settings}) + AddRenderJob().
 * Tidak memulai render.
 */
export const setRenderJobInput = {
  format: z
    .string()
    .min(1)
    .describe('Format render, mis. "mp4", "mov", "dpx" (SetCurrentRenderFormatAndCodec).'),
  codec: z
    .string()
    .min(1)
    .describe('Codec render, mis. "H.264", "ProRes422HQ" (SetCurrentRenderFormatAndCodec).'),
  settings: z
    .record(z.union([z.string(), z.number(), z.boolean()]))
    .optional()
    .describe(
      "Key SetRenderSettings, mis. TargetDir, CustomName, VideoQuality, FrameRate. " +
        "Daftar key mengikuti README Resolve Scripting API.",
    ),
};

/** resolve_start_render — Project.StartRendering([jobIds...]) */
export const startRenderInput = {
  job_ids: z
    .array(z.string().min(1))
    .optional()
    .describe(
      "ID job dari resolve_set_render_job. Kosong = render semua job di queue.",
    ),
};

export type ImportMediaInput = z.infer<z.ZodObject<typeof importMediaInput>>;
export type AppendToTimelineInput = z.infer<z.ZodObject<typeof appendToTimelineInput>>;
export type ApplyLutInput = z.infer<z.ZodObject<typeof applyLutInput>>;
export type SetRenderJobInput = z.infer<z.ZodObject<typeof setRenderJobInput>>;
export type StartRenderInput = z.infer<z.ZodObject<typeof startRenderInput>>;

/** resolve_get_current_project — ProjectManager.GetCurrentProject() -> Project */
export const getCurrentProjectInput = {};

/** resolve_list_timelines — Project.GetTimelineCount() + GetTimelineByIndex() */
export const listTimelinesInput = {};

/** resolve_set_current_timeline — Project.SetCurrentTimeline(timeline) */
export const setCurrentTimelineInput = {
  index: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Nomor timeline, 1-based (Project.GetTimelineByIndex)."),
  name: z
    .string()
    .min(1)
    .optional()
    .describe("Nama timeline (dicocokkan persis)."),
};

/** Skema lengkap dengan validasi "minimal salah satu" (dipakai di handler). */
export const setCurrentTimelineSchema = z
  .object(setCurrentTimelineInput)
  .refine((value) => value.index !== undefined || value.name !== undefined, {
    message: "index atau name wajib diisi.",
  });

export type GetCurrentProjectInput = Record<string, never>;
export type ListTimelinesInput = Record<string, never>;
export type SetCurrentTimelineInput = z.infer<typeof setCurrentTimelineSchema>;

/** resolve_delete_timeline_item */
export const deleteTimelineItemInput = {
  item_id: z.string().min(1).describe("UniqueId TimelineItem yang akan dihapus dari timeline."),
  dry_run: z.boolean().optional().describe("Jika true, kembalikan rencana tanpa mutasi."),
};

export const deleteTimelineItemSchema = z.object(deleteTimelineItemInput);

export type DeleteTimelineItemInput = z.infer<typeof deleteTimelineItemSchema>;

/** resolve_list_timeline_items */
export const listTimelineItemsInput = {
  track_type: z
    .enum(["video", "audio", "subtitle", "all"])
    .optional()
    .describe("Filter track type. Default all."),
  track_index: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("1-based track index (use with a single track_type)."),
};

export const listTimelineItemsSchema = z.object(listTimelineItemsInput);

/** resolve_get_timeline_item */
export const getTimelineItemInput = {
  item_id: z.string().min(1).describe("TimelineItem unique id."),
};

export const getTimelineItemSchema = z.object(getTimelineItemInput);

export type ListTimelineItemsInput = z.infer<typeof listTimelineItemsSchema>;
export type GetTimelineItemInput = z.infer<typeof getTimelineItemSchema>;

/**
 * resolve_get_render_status — GetRenderJobStatus()/GetRenderJobList().
 * `wait` mem-polling di sisi MCP sampai semua job terminal; progress dan ETA
 * tetap berasal dari nilai Resolve.
 */
export const getRenderStatusInput = {
  job_ids: z
    .array(z.string().min(1))
    .optional()
    .describe("ID job render. Kosong = semua job di queue."),
  wait: z
    .boolean()
    .default(false)
    .describe(
      "Tunggu sampai semua job selesai/gagal sebelum mengembalikan hasil, bukan hanya satu snapshot.",
    ),
  timeout_ms: z
    .number()
    .int()
    .min(100)
    .max(3_600_000)
    .default(60_000)
    .describe(
      "Batas waktu mode tunggu dalam milidetik (hanya dipakai bila wait = true). " +
        "Default 60000 supaya selesai sebelum MCP client timeout, maksimum 3600000.",
    ),
  poll_interval_ms: z
    .number()
    .int()
    .min(100)
    .max(30_000)
    .default(2_000)
    .describe("Jarak antar polling status render dalam milidetik. Default 2000."),
};

export const getRenderStatusSchema = z.object(getRenderStatusInput);

/** resolve_cancel_render */
export const cancelRenderInput = {};

export const cancelRenderSchema = z.object(cancelRenderInput);

/** resolve_doctor — diagnostik read-only, tanpa parameter. */
export const doctorInput = {};
export const doctorSchema = z.object(doctorInput);
export type DoctorInput = z.infer<typeof doctorSchema>;

export type GetRenderStatusInput = z.infer<typeof getRenderStatusSchema>;
export type CancelRenderInput = z.infer<typeof cancelRenderSchema>;

/** resolve_create_timeline */
export const createTimelineInput = {
  name: z.string().min(1).describe("Nama timeline baru."),
};

export const createTimelineSchema = z.object(createTimelineInput);
export type CreateTimelineInput = z.infer<typeof createTimelineSchema>;

/** resolve_delete_timeline */
export const deleteTimelineInput = {
  index: z.number().int().min(1).optional().describe("Index timeline 1-based."),
  name: z.string().min(1).optional().describe("Nama timeline (cocok persis)."),
};

export const deleteTimelineSchema = z.object(deleteTimelineInput).refine(
  (v) => v.index !== undefined || v.name !== undefined,
  { message: "index atau name wajib diisi." },
);
export type DeleteTimelineInput = z.infer<typeof deleteTimelineSchema>;

/** resolve_duplicate_timeline */
export const duplicateTimelineInput = {
  index: z.number().int().min(1).optional().describe("Index timeline sumber."),
  name: z.string().min(1).optional().describe("Nama timeline sumber."),
  new_name: z.string().min(1).describe("Nama timeline hasil duplikasi."),
};

export const duplicateTimelineSchema = z
  .object(duplicateTimelineInput)
  .refine((v) => v.index !== undefined || v.name !== undefined, {
    message: "index atau name wajib diisi.",
  });
export type DuplicateTimelineInput = z.infer<typeof duplicateTimelineSchema>;

/** resolve_add_track */
export const addTrackInput = {
  track_type: z
    .enum(["video", "audio", "subtitle"])
    .default("video")
    .describe("Jenis track yang ditambahkan."),
};

export const addTrackSchema = z.object(addTrackInput);
export type AddTrackInput = z.infer<typeof addTrackSchema>;

/** resolve_delete_track */
export const deleteTrackInput = {
  track_type: z
    .enum(["video", "audio", "subtitle"])
    .default("video")
    .describe("Jenis track."),
  track_index: z.number().int().min(1).describe("Index track 1-based."),
};

export const deleteTrackSchema = z.object(deleteTrackInput);
export type DeleteTrackInput = z.infer<typeof deleteTrackSchema>;

/** resolve_list_media_pool_items */
export const listMediaPoolItemsInput = {};
export const listMediaPoolItemsSchema = z.object(listMediaPoolItemsInput);
export type ListMediaPoolItemsInput = z.infer<typeof listMediaPoolItemsSchema>;

/** resolve_create_bin */
export const createBinInput = { name: z.string().min(1) };
export const createBinSchema = z.object(createBinInput);
export type CreateBinInput = z.infer<typeof createBinSchema>;

/** resolve_set_media_metadata */
export const setMediaMetadataInput = {
  item_id: z.string().min(1),
  key: z.string().min(1),
  value: z.unknown(),
};
export const setMediaMetadataSchema = z.object(setMediaMetadataInput);
export type SetMediaMetadataInput = z.infer<typeof setMediaMetadataSchema>;

/** resolve_set_cdl */
export const setCdlInput = {
  node_index: z.number().int().min(1).optional(),
  slope: z.string().optional(),
  offset: z.string().optional(),
  power: z.string().optional(),
  saturation: z.string().optional(),
};
export const setCdlSchema = z
  .object(setCdlInput)
  .refine(
    (data) =>
      data.slope !== undefined ||
      data.offset !== undefined ||
      data.power !== undefined ||
      data.saturation !== undefined,
    {
      message: "Minimal satu dari slope, offset, power, atau saturation harus diisi.",
      path: ["slope"],
    },
  );
export type SetCdlInput = z.infer<typeof setCdlSchema>;

/** resolve_apply_grade_from_drx */
export const applyGradeFromDrrxInput = {
  path: z.string().min(1),
  grade_mode: z.number().int().min(0).max(2).optional(),
};
export const applyGradeFromDrrxSchema = z.object(applyGradeFromDrrxInput);
export type ApplyGradeFromDrrxInput = z.infer<typeof applyGradeFromDrrxSchema>;

/** resolve_copy_grades */
export const copyGradesInput = {
  target_item_ids: z.array(z.string().min(1)).min(1),
};
export const copyGradesSchema = z.object(copyGradesInput);
export type CopyGradesInput = z.infer<typeof copyGradesSchema>;

/** resolve_reset_grades */
export const resetGradesInput = {};
export const resetGradesSchema = z.object(resetGradesInput);
export type ResetGradesInput = z.infer<typeof resetGradesSchema>;
