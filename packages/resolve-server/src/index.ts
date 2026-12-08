#!/usr/bin/env node
/**
 * Server MCP DaVinci Resolve — 28 tool berbasis tugas.
 *
 * Transport: stdio. Semua logika Resolve ada di resolve-bridge.ts; file ini
 * hanya mendaftarkan tool beserta skema parameternya.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { createHandlers } from "./handlers.js";
import {
  appendToTimelineOutput,
  applyLutOutput,
  setCdlOutput,
  applyGradeFromDrrxOutput,
  copyGradesOutput,
  resetGradesOutput,
  importTimelineOutput,
  getCurrentProjectOutput,
  importMediaOutput,
  listProjectsOutput,
  listTimelinesOutput,
  listMediaPoolItemsOutput,
  createBinOutput,
  setMediaMetadataOutput,
  setCurrentTimelineOutput,
  setRenderJobOutput,
  startRenderOutput,
  deleteTimelineItemOutput,
  getRenderStatusOutput,
  cancelRenderOutput,
  listTimelineItemsOutput,
  getTimelineItemOutput,
  doctorOutput,
  createTimelineOutput,
  deleteTimelineOutput,
  duplicateTimelineOutput,
  addTrackOutput,
  deleteTrackOutput,
} from "./outputs.js";
import {
  appendToTimelineInput,
  applyLutInput,
  setCdlSchema,
  applyGradeFromDrrxInput,
  copyGradesInput,
  resetGradesInput,
  importTimelineInput,
  getCurrentProjectInput,
  importMediaInput,
  listTimelinesInput,
  listMediaPoolItemsInput,
  createBinInput,
  setMediaMetadataInput,
  setCurrentTimelineInput,
  setRenderJobInput,
  startRenderInput,
  deleteTimelineItemInput,
  getRenderStatusInput,
  cancelRenderInput,
  listTimelineItemsInput,
  getTimelineItemInput,
  doctorInput,
  createTimelineInput,
  deleteTimelineInput,
  duplicateTimelineInput,
  addTrackInput,
  deleteTrackInput,
} from "./schemas.js";
import {
  ResolveError,
  formatToolError,
  installSdkToolErrorShim,
} from "./errors.js";
import { createBridge } from "./resolve-bridge.js";

const bridge = createBridge();
const handlers = createHandlers(bridge);

const server = new McpServer({
  name: "resolve-mcp",
  version: "0.1.0",
});

installSdkToolErrorShim(server);

/**
 * Bungkus hasil handler jadi hasil MCP: `structuredContent` (divalidasi SDK
 * terhadap outputSchema tool) plus teks JSON; error jadi isError, bukan crash.
 */
function reply(result: object) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
    structuredContent: result as Record<string, unknown>,
  };
}

/**
 * Bentuk hasil error: `structuredContent` membawa `code` stabil yang bisa
 * dipakai client untuk memutuskan langkah berikutnya, sedangkan teks
 * `Error: ...` tetap ada untuk client lama. Jalur sukses tidak berubah.
 */
function fail(error: unknown) {
  const shaped =
    error instanceof ResolveError
      ? error
      : new ResolveError(
          "resolve.internal_error",
          error instanceof Error ? error.message : String(error),
        );
  return formatToolError(shaped);
}

server.registerTool(
  "resolve_list_projects",
  {
    title: "List projects in current folder",
    description:
      "Mengembalikan nama project di folder Project Manager yang sedang dibuka. " +
      "Membungkus ProjectManager.GetProjectListInCurrentFolder().",
    inputSchema: {},
    outputSchema: listProjectsOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    try {
      return reply(await handlers.resolveListProjects());
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_import_media",
  {
    title: "Import media into Media Pool",
    description:
      "Mengimpor satu atau lebih file media ke Media Pool project aktif. " +
      "Membungkus MediaPool.ImportMedia(items).",
    inputSchema: importMediaInput,
    outputSchema: importMediaOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveImportMedia(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_append_to_timeline",
  {
    title: "Append clips to timeline",
    description:
      "Menempelkan satu atau lebih clip ke timeline aktif pada track dan frame " +
      "yang ditentukan. Membungkus MediaPool.AppendToTimeline(clipInfo).",
    inputSchema: appendToTimelineInput,
    outputSchema: appendToTimelineOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveAppendToTimeline(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_apply_lut",
  {
    title: "Apply LUT to clip at playhead",
    description:
      "Memasang LUT .cube ke node tertentu pada clip video di posisi playhead. " +
      "Membungkus Timeline.GetCurrentVideoItem() → GetNodeGraph() → Graph.SetLUT().",
    inputSchema: applyLutInput,
    outputSchema: applyLutOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveApplyLut(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_set_cdl",
  {
    title: "Apply CDL to clip at playhead",
    description: "Menerapkan CDL (slope/offset/power/saturation) ke node clip video di playhead. Membungkus TimelineItem.SetCDL().",
    inputSchema: setCdlSchema,
    outputSchema: setCdlOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveSetCdl(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_apply_grade_from_drx",
  {
    title: "Apply grade from DRX",
    description: "Menerapkan grade dari file .drx ke clip video di playhead. Membungkus Graph.ApplyGradeFromDRX().",
    inputSchema: applyGradeFromDrrxInput,
    outputSchema: applyGradeFromDrrxOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveApplyGradeFromDrrx(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_copy_grades",
  {
    title: "Copy grades to target clips",
    description: "Menyalin grade dari clip di playhead ke clip target. Membungkus TimelineItem.CopyGrades().",
    inputSchema: copyGradesInput,
    outputSchema: copyGradesOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveCopyGrades(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_reset_grades",
  {
    title: "Reset grades on clip at playhead",
    description: "Mereset semua grade pada clip video di playhead. Membungkus Graph.ResetAllGrades().",
    inputSchema: resetGradesInput,
    outputSchema: resetGradesOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveResetGrades()); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_import_timeline",
  {
    title: "Import a timeline from AAF/EDL/XML/FCPXML/OTIO",
    description:
      "Membuat timeline baru di project aktif dari file AAF/EDL/XML/FCPXML/OTIO. " +
      "Membungkus MediaPool.ImportTimelineFromFile().",
    inputSchema: importTimelineInput,
    outputSchema: importTimelineOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveImportTimeline(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_set_render_job",
  {
    title: "Configure a render job",
    description:
      "Mengatur format/codec, menerapkan render settings, lalu menambahkan job ke " +
      "Render Queue. Tidak memulai render. Membungkus " +
      "SetCurrentRenderFormatAndCodec(), SetRenderSettings(), AddRenderJob().",
    inputSchema: setRenderJobInput,
    outputSchema: setRenderJobOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveSetRenderJob(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_start_render",
  {
    title: "Start rendering queued jobs",
    description:
      "Memulai render untuk job tertentu, atau seluruh Render Queue bila job_ids " +
      "kosong. Membungkus Project.StartRendering(jobIds).",
    inputSchema: startRenderInput,
    outputSchema: startRenderOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveStartRender(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_get_current_project",
  {
    title: "Get current project",
    description:
      "Mengembalikan nama project yang sedang terbuka. " +
      "Membungkus ProjectManager.GetCurrentProject().GetName().",
    inputSchema: getCurrentProjectInput,
    outputSchema: getCurrentProjectOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    try {
      return reply(await handlers.resolveGetCurrentProject({}));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_list_timelines",
  {
    title: "List timelines in current project",
    description:
      "Mengembalikan daftar timeline (index 1-based + nama) di project aktif. " +
      "Membungkus Project.GetTimelineCount() + GetTimelineByIndex().",
    inputSchema: listTimelinesInput,
    outputSchema: listTimelinesOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    try {
      return reply(await handlers.resolveListTimelines({}));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_list_media_pool_items",
  {
    title: "List media pool items",
    description: "Mengembalikan daftar item Media Pool (rekursif).",
    inputSchema: listMediaPoolItemsInput,
    outputSchema: listMediaPoolItemsOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => {
    try { return reply(await handlers.resolveListMediaPoolItems()); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_create_bin",
  {
    title: "Create media pool bin",
    description: "Membuat bin baru di Media Pool root.",
    inputSchema: createBinInput,
    outputSchema: createBinOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveCreateBin(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_set_media_metadata",
  {
    title: "Set media metadata",
    description: "Set ClipProperty pada item Media Pool.",
    inputSchema: setMediaMetadataInput,
    outputSchema: setMediaMetadataOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveSetMediaMetadata(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_set_current_timeline",
  {
    title: "Set current timeline",
    description:
      "Menjadikan timeline (berdasarkan index 1-based atau nama) sebagai timeline " +
      "aktif. Membungkus Project.SetCurrentTimeline().",
    inputSchema: setCurrentTimelineInput,
    outputSchema: setCurrentTimelineOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveSetCurrentTimeline(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_delete_timeline_item",
  {
    title: "Delete a timeline item",
    description:
      "Menghapus TimelineItem dari timeline aktif. " +
      "Membungkus Timeline.DeleteClips(). Tidak ada API Resolve untuk move/trim/split in-place.",
    inputSchema: deleteTimelineItemInput,
    outputSchema: deleteTimelineItemOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveDeleteTimelineItem(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_get_render_status",
  {
    title: "Get render job status (with optional wait)",
    description:
      "Mengembalikan status render job tertentu, atau semua job di queue bila " +
      "job_ids kosong. Membungkus Project.GetRenderJobStatus() / GetRenderJobList(). " +
      "Dengan wait = true, tool mem-polling sampai semua job terminal atau " +
      "timeout_ms habis (default 60 detik), lalu menambah progress rata-rata dan ETA dari Resolve.",
    inputSchema: getRenderStatusInput,
    outputSchema: getRenderStatusOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveGetRenderStatus(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_cancel_render",
  {
    title: "Cancel rendering",
    description:
      "Menghentikan SEMUA render yang sedang berjalan (Project.StopRendering() " +
      "tidak menerima job id). Membungkus Project.StopRendering().",
    inputSchema: cancelRenderInput,
    outputSchema: cancelRenderOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveCancelRender(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_list_timeline_items",
  {
    title: "List timeline items",
    description:
      "Membaca item di timeline aktif (opsional filter track). " +
      "Membungkus Timeline.GetTrackCount() + GetItemsInTrack(). Read-only.",
    inputSchema: listTimelineItemsInput,
    outputSchema: listTimelineItemsOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveListTimelineItems(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_get_timeline_item",
  {
    title: "Get timeline item details",
    description:
      "Membaca detail satu TimelineItem berdasarkan item_id. Read-only.",
    inputSchema: getTimelineItemInput,
    outputSchema: getTimelineItemOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.resolveGetTimelineItem(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "resolve_create_timeline",
  {
    title: "Create a timeline",
    description: "Membuat timeline baru di project aktif. Membungkus Project.CreateTimeline().",
    inputSchema: createTimelineInput,
    outputSchema: createTimelineOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveCreateTimeline(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_delete_timeline",
  {
    title: "Delete a timeline",
    description: "Menghapus timeline (berdasarkan index/nama). Membungkus Project.DeleteTimeline().",
    inputSchema: deleteTimelineInput,
    outputSchema: deleteTimelineOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveDeleteTimeline(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_duplicate_timeline",
  {
    title: "Duplicate a timeline",
    description: "Menduplikasi timeline sumber dengan nama baru. Membungkus Project.DuplicateTimeline().",
    inputSchema: duplicateTimelineInput,
    outputSchema: duplicateTimelineOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveDuplicateTimeline(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_add_track",
  {
    title: "Add a track",
    description: "Menambah track (video/audio/subtitle) ke timeline aktif. Membungkus Timeline.AddTrack().",
    inputSchema: addTrackInput,
    outputSchema: addTrackOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveAddTrack(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_delete_track",
  {
    title: "Delete a track",
    description: "Menghapus track (type + index) dari timeline aktif. Membungkus Timeline.DeleteTrack().",
    inputSchema: deleteTrackInput,
    outputSchema: deleteTrackOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.resolveDeleteTrack(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "resolve_doctor",
  {
    title: "Diagnose setup (Python, Resolve, project, capcut-cli)",
    description:
      "Diagnostik read-only: interpreter Python, modul DaVinciResolveScript, " +
      "Resolve yang berjalan, project yang terbuka, dan binary capcut-cli. " +
      "Tidak mengubah state apa pun; dipakai untuk memeriksa kesiapan environment.",
    inputSchema: doctorInput,
    outputSchema: doctorOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async () => {
    try {
      return reply(await handlers.resolveDoctor());
    } catch (error) {
      return fail(error);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[resolve-mcp] server siap (stdio), 28 tool terdaftar");
