#!/usr/bin/env node
/**
 * Server MCP DaVinci Resolve — 12 tool berbasis tugas.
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
  importTimelineOutput,
  getCurrentProjectOutput,
  getRenderStatusOutput,
  doctorOutput,
  importMediaOutput,
  listProjectsOutput,
  listTimelinesOutput,
  setCurrentTimelineOutput,
  setRenderJobOutput,
  startRenderOutput,
} from "./outputs.js";
import {
  appendToTimelineInput,
  applyLutInput,
  importTimelineInput,
  getCurrentProjectInput,
  getRenderStatusInput,
  doctorInput,
  importMediaInput,
  listTimelinesInput,
  setCurrentTimelineInput,
  setRenderJobInput,
  startRenderInput,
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
      // Menambah item ke Media Pool; item yang sudah ada tidak diubah.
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
      // Menimpa LUT pada node; LUT sebelumnya tidak bisa dikembalikan.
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
      // Menimpa format/codec project dan menambah job baru tiap panggilan.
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
      // Memulai render: menghasilkan file, tidak menghapus data project.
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
console.error("[resolve-mcp] server siap (stdio), 12 tool terdaftar");
