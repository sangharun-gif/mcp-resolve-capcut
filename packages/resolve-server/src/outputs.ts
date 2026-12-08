import { z } from "zod";

/**
 * Skema output 6 tool server DaVinci Resolve.
 *
 * Bentuknya mengikuti hasil handler (handlers.ts) dan payload helper Python
 * yang terdokumentasi di resolve-bridge.ts. `key` yang dikembalikan apa adanya
 * dari Resolve (media pool item, timeline item) memakai `passthrough()` supaya
 * JSON Schema tidak mengunci client pada key yang sudah dikenal saja.
 */

export const listProjectsOutput = {
  ok: z.literal(true),
  projects: z.array(z.string()),
};

const importedClip = z
  .object({
    media_pool_item_id: z.string().describe("MediaPoolItem.GetUniqueId()."),
    name: z.string().describe("MediaPoolItem.GetName()."),
    media_id: z.string().describe("MediaPoolItem.GetMediaId()."),
    path: z.string().describe('MediaPoolItem.GetClipProperty("File Path").'),
  })
  .passthrough();

export const importMediaOutput = {
  ok: z.literal(true),
  imported: z.array(importedClip),
  count: z.number().int().min(0),
};

const appendedClip = z
  .object({
    timeline_item_id: z.string().describe("TimelineItem.GetUniqueId()."),
    name: z.string().describe("TimelineItem.GetName()."),
    start_frame: z.number().describe("TimelineItem.GetStart(False)."),
    end_frame: z.number().describe("TimelineItem.GetEnd(False)."),
    track_index: z.number().describe("TimelineItem.GetTrackTypeAndIndex()."),
    media_type: z.enum(["video", "audio"]),
  })
  .passthrough();

export const appendToTimelineOutput = {
  ok: z.literal(true),
  appended: z.array(appendedClip),
  count: z.number().int().min(0),
};

export const importTimelineOutput = {
  ok: z.literal(true),
  name: z.string().describe("Timeline.GetName() timeline yang baru dibuat."),
};

export const setCdlOutput = {
  ok: z.boolean(),
  node_index: z.number(),
  clip_name: z.string().nullable(),
};

export const applyGradeFromDrrxOutput = {
  ok: z.boolean(),
  path: z.string(),
  grade_mode: z.number(),
  clip_name: z.string().nullable(),
};

export const copyGradesOutput = {
  ok: z.boolean(),
  source_clip_name: z.string().nullable(),
  target_count: z.number(),
};

export const resetGradesOutput = {
  ok: z.boolean(),
  clip_name: z.string().nullable(),
};

export const applyLutOutput = {
  ok: z.boolean(),
  lut_path: z.string(),
  node_index: z.number(),
  clip_name: z.string().nullable().describe("Nama clip di playhead; null bila kosong."),
};

export const setRenderJobOutput = {
  ok: z.literal(true),
  job_id: z.string(),
  format: z.string(),
  codec: z.string(),
  settings: z.record(z.union([z.string(), z.number(), z.boolean()])),
};

export const startRenderOutput = {
  ok: z.boolean(),
  job_ids: z.array(z.string()),
};

export const getCurrentProjectOutput = {
  name: z.string(),
};

const timelineSummary = z
  .object({
    index: z.number().int().min(1),
    name: z.string(),
  })
  .passthrough();

export const listTimelinesOutput = {
  timelines: z.array(timelineSummary),
  count: z.number().int().min(0),
};

export const setCurrentTimelineOutput = {
  ok: z.boolean(),
  name: z.string(),
};

const timelineSnapshot = z
  .object({
    project: z.string(),
    timestamp: z.string(),
  })
  .passthrough();

export const deleteTimelineItemOutput = {
  ok: z.literal(true),
  item_id: z.string(),
  dry_run: z.boolean().optional(),
  snapshot: timelineSnapshot.optional(),
  snapshot_path: z.string().optional(),
};

const timelineItemSummary = z
  .object({
    item_id: z.string(),
    name: z.string(),
    track_type: z.string(),
    track_index: z.number().int().min(1),
    start_frame: z.number(),
    end_frame: z.number(),
    duration: z.number(),
    media_pool_item_id: z.string().optional(),
    enabled: z.boolean().optional(),
  })
  .passthrough();

const timelineItemDetail = timelineItemSummary.extend({
  color: z.string().optional(),
  clip_color: z.string().optional(),
  left_offset: z.number().optional(),
  right_offset: z.number().optional(),
});

export const listTimelineItemsOutput = {
  ok: z.literal(true),
  items: z.array(timelineItemSummary),
  count: z.number().int().min(0),
};

export const getTimelineItemOutput = {
  ok: z.literal(true),
  item: timelineItemDetail,
};

const renderJobStatus = z
  .object({
    job_id: z.string(),
    status: z.string(),
    completion_percentage: z.number().optional(),
    estimated_time_remaining_ms: z.number().optional(),
    time_taken_ms: z.number().optional(),
    error: z.string().optional(),
  })
  .passthrough();

const renderWaitInfo = z
  .object({
    completed: z.boolean().describe("Semua job terminal sebelum batas waktu."),
    timed_out: z.boolean().describe("Batas waktu habis; jobs berisi snapshot terakhir."),
    elapsed_ms: z.number().min(0),
    polls: z.number().int().min(1),
    percent: z.number().min(0).max(100).describe("Rata-rata CompletionPercentage."),
    remaining_count: z.number().int().min(0).describe("Job yang belum terminal."),
    eta_ms: z
      .number()
      .nullable()
      .describe("Jumlah estimasi sisa job berjalan; null bila ada yang belum punya estimasi."),
  })
  .passthrough();

export const getRenderStatusOutput = {
  ok: z.boolean(),
  jobs: z.array(renderJobStatus),
  count: z.number().int().min(0),
  errors: z.array(
    z.object({
      job_id: z.string(),
      error: z.string(),
    }),
  ),
  wait: renderWaitInfo
    .optional()
    .describe("Hanya ada bila wait = true."),
};

export const cancelRenderOutput = {
  ok: z.literal(true),
  stopped: z.boolean(),
};

export const doctorOutput = {
  ok: z.boolean(),
  python: z.object({
    available: z.boolean(),
    path: z.string(),
    version: z.string().optional(),
    error: z.string().optional(),
  }),
  resolve_module: z.object({
    available: z.boolean(),
    error: z.string().optional(),
    code: z.string().optional(),
  }),
  resolve_running: z.object({
    running: z.boolean(),
    error: z.string().optional(),
    code: z.string().optional(),
  }),
  project_open: z.object({
    open: z.boolean(),
    name: z.string().optional(),
    error: z.string().optional(),
    code: z.string().optional(),
  }),
  capcut_cli: z.object({
    available: z.boolean(),
    path: z.string(),
    version: z.string().optional(),
    error: z.string().optional(),
  }),
  paths: z
    .object({
      resolve_script_api: z.string(),
      modules_exists: z.boolean(),
    })
    .optional(),
};

export const createTimelineOutput = {
  ok: z.literal(true),
  name: z.string(),
};

export const deleteTimelineOutput = {
  ok: z.literal(true),
};

export const duplicateTimelineOutput = {
  ok: z.literal(true),
  name: z.string(),
};

export const addTrackOutput = {
  ok: z.literal(true),
  track_type: z.string(),
};

export const deleteTrackOutput = {
  ok: z.literal(true),
  track_type: z.string(),
  track_index: z.number().int().min(1),
};

export const listMediaPoolItemsOutput = {
  items: z.array(z.object({ media_pool_item_id: z.string(), name: z.string(), path: z.string() }).passthrough()),
  count: z.number(),
};

export const createBinOutput = {
  ok: z.boolean(),
  name: z.string(),
};

export const setMediaMetadataOutput = {
  ok: z.boolean(),
  item_id: z.string(),
  key: z.string(),
};
