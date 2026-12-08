#!/usr/bin/env node
/**
 * Server MCP CapCut — 8 tool berbasis tugas.
 *
 * Transport: stdio. Semua akses draft ada di capcut-bridge.ts; file ini hanya
 * mendaftarkan tool beserta skema parameternya.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createHandlers } from "./handlers.js";
import {
  addClipOutput,
  doctorOutput,
  addTextOutput,
  addTransitionOutput,
  getDraftInfoOutput,
  initDraftOutput,
  exportTimelineOutput,
  importTimelineOutput,
  lintOutput,
  removeSegmentOutput,
  renderOutput,
  setSpeedOutput,
  setVolumeOutput,
  setOpacityOutput,
  keyframeOutput,
  setPositionOutput,
  setScaleOutput,
  setRotationOutput,
  capcutEnumsOutput,
  capcutCatalogueOutput,
  capcutRestoreOutput,
} from "./outputs.js";
import {
  addAudioInput,
  doctorInput,
  addTextInput,
  addTransitionInput,
  addVideoInput,
  getDraftInfoInput,
  initDraftInput,
  exportTimelineInput,
  importTimelineInput,
  lintInput,
  removeSegmentInput,
  renderInput,
  setSpeedInput,
  setVolumeInput,
  setOpacityInput,
  keyframeInput,
  setPositionInput,
  setScaleInput,
  setRotationInput,
  enumsInput,
  catalogueInput,
  restoreInput,
} from "./schemas.js";
import { createBridge, killActiveCommands } from "./capcut-bridge.js";
import {
  CapCutError,
  formatToolError,
  installSdkToolErrorShim,
} from "./errors.js";

/**
 * Pembersihan saat server berhenti.
 *
 * `capcut-cli` dijalankan `detached` agar bisa dibunuh sebagai process group;
 * konsekuensinya proses itu tidak ikut mati bersama server. Tanpa handler ini,
 * SIGTERM/SIGINT (atau crash yang memicu `exit`) meninggalkan CLI beserta
 * turunannya sebagai proses yatim yang masih menulis ke draft.
 *
 * SIGKILL pada server tetap tidak bisa ditangani — batas OS, bukan celah kode.
 */
let shuttingDown = false;

function shutdown(code: number): void {
  if (shuttingDown) return;
  shuttingDown = true;
  killActiveCommands();
  process.exit(code);
}

process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
/**
 * Client menutup stdin = akhir sesi MCP.
 *
 * `StdioServerTransport` di SDK hanya mendengarkan `data` dan `error`, jadi EOF
 * tidak memicu apa pun — sementara anak `detached` menahan event loop, sehingga
 * server hidup terus sambil menemani CLI yang menggantung. Perlakukan EOF sama
 * seperti SIGTERM: bersihkan CLI lalu keluar.
 */
process.stdin.on("end", () => shutdown(0));
process.stdin.on("close", () => shutdown(0));
// Jalur crash/normal-exit: handler `exit` harus sinkron, jadi kill di sini harus
// sinkron juga (POSIX process group / taskkill sinkron di Windows).
process.on("exit", () => void killActiveCommands());

const bridge = createBridge();
const handlers = createHandlers(bridge);

const server = new McpServer({
  name: "capcut-mcp",
  version: "0.1.0",
});
installSdkToolErrorShim(server);

/**
 * Bungkus hasil handler: `structuredContent` (divalidasi SDK terhadap
 * outputSchema tool) plus teks JSON untuk client yang belum membacanya.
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
    error instanceof CapCutError
      ? error
      : new CapCutError(
          "capcut.internal_error",
          error instanceof Error ? error.message : String(error),
        );
  return formatToolError(shaped);
}

server.registerTool(
  "capcut_get_draft_info",
  {
    title: "Inspect a draft",
    description:
      "Membaca ringkasan draft: id, nama, durasi, fps, canvas, jumlah track dan " +
      "segment, platform, serta ringkasan material per tipe. Dipakai untuk " +
      "memeriksa hasil edit. Membungkus cmdInfo().",
    inputSchema: getDraftInfoInput,
    outputSchema: getDraftInfoOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutGetDraftInfo(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_init_draft",
  {
    title: "Create a new draft",
    description:
      "Membuat project/draft CapCut baru beserta canvas-nya. " +
      "Membungkus initDraft().",
    inputSchema: initDraftInput,
    outputSchema: initDraftOutput,
    annotations: {
      readOnlyHint: false,
      // Nama project yang sudah ada bisa ditimpa dan template store di-reset.
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutInitDraft(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_add_video",
  {
    title: "Add video or image clip",
    description:
      "Menambahkan clip video/gambar ke track pada posisi dan durasi tertentu. " +
      "Membungkus addVideo().",
    inputSchema: addVideoInput,
    outputSchema: addClipOutput,
    annotations: {
      readOnlyHint: false,
      // Menambah segment baru, tidak mengubah segment yang sudah ada.
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutAddVideo(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_add_audio",
  {
    title: "Add audio clip",
    description:
      "Menambahkan clip audio ke track pada posisi, durasi, dan volume tertentu. " +
      "Membungkus addAudio().",
    inputSchema: addAudioInput,
    outputSchema: addClipOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutAddAudio(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_add_text",
  {
    title: "Add a text segment",
    description:
      "Menambahkan teks ke timeline dengan ukuran font, warna, perataan, dan " +
      "posisi opsional. Membungkus addText().",
    inputSchema: addTextInput,
    outputSchema: addTextOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutAddText(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_add_transition",
  {
    title: "Add transition to a segment",
    description:
      "Memasang transisi (berdasarkan slug) pada segment target dengan durasi " +
      "opsional. Membungkus addTransition().",
    inputSchema: addTransitionInput,
    outputSchema: addTransitionOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutAddTransition(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_set_speed",
  {
    title: "Set segment speed",
    description:
      "Mengubah kecepatan segment dan menyelaraskan source_timerange serta " +
      "material speeds. Membungkus cmdSpeed().",
    inputSchema: setSpeedInput,
    outputSchema: setSpeedOutput,
    annotations: {
      readOnlyHint: false,
      // Menimpa kecepatan segment yang sudah diatur sebelumnya.
      destructiveHint: true,
      // Kecepatan yang sama menghasilkan state yang sama.
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutSetSpeed(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_set_volume",
  {
    title: "Set segment volume",
    description:
      "Mengatur level volume sebuah segment (nilai < 0 ditolak). Mengembalikan " +
      "volume lama dan baru. Membungkus cmdVolume().",
    inputSchema: setVolumeInput,
    outputSchema: setVolumeOutput,
    annotations: {
      readOnlyHint: false,
      // Menimpa level volume segment sebelumnya.
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutSetVolume(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_set_opacity",
  {
    title: "Set segment opacity",
    description: "Mengatur opacity segment (0.0-1.0). Membungkus `capcut opacity`.",
    inputSchema: setOpacityInput,
    outputSchema: setOpacityOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutSetOpacity(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_keyframe",
  {
    title: "Add a keyframe",
    description: "Menambah keyframe (position/scale/rotation/alpha/volume) pada segment. Membungkus `capcut keyframe`.",
    inputSchema: keyframeInput,
    outputSchema: keyframeOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutKeyframe(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_set_position",
  {
    title: "Set position",
    description: "Menambah keyframe position_x/position_y pada segment. Membungkus `capcut keyframe`.",
    inputSchema: setPositionInput,
    outputSchema: setPositionOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutSetPosition(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_set_scale",
  {
    title: "Set scale",
    description: "Menambah keyframe uniform_scale pada segment. Membungkus `capcut keyframe`.",
    inputSchema: setScaleInput,
    outputSchema: setScaleOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutSetScale(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_set_rotation",
  {
    title: "Set rotation",
    description: "Menambah keyframe rotation pada segment. Membungkus `capcut keyframe`.",
    inputSchema: setRotationInput,
    outputSchema: setRotationOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutSetRotation(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_render",
  {
    title: "Render a proxy preview",
    description:
      "Merender preview proxy (ffmpeg) dari draft untuk verifikasi edit tanpa " +
      "membuka CapCut. Membungkus `capcut render`. Draft tidak diubah; hanya " +
      "file preview yang ditulis.",
    inputSchema: renderInput,
    outputSchema: renderOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutRender(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_export_timeline",
  {
    title: "Export timeline to OTIO",
    description:
      "Mengekspor draft ke OpenTimelineIO (.otio) untuk handoff ke NLE/Resolve. " +
      "Membungkus `capcut export-timeline`. Draft tidak diubah.",
    inputSchema: exportTimelineInput,
    outputSchema: exportTimelineOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutExportTimeline(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_lint",
  {
    title: "Lint a draft",
    description:
      "Memeriksa draft (overlap, media hilang, gap, caption, dsb.) dan " +
      "mengembalikan ringkasan + isu. `fix` dapat memperbaiki otomatis. " +
      "Membungkus `capcut lint`.",
    inputSchema: lintInput,
    outputSchema: lintOutput,
    annotations: {
      readOnlyHint: false,
      // `fix: true` menulis draft, jadi tool ini tidak boleh dianggap aman.
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutLint(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_remove_segment",
  {
    title: "Remove a segment",
    description:
      "Menghapus segment dari draft (mutasi draft, dengan snapshot .bak). " +
      "Membungkus `capcut remove`.",
    inputSchema: removeSegmentInput,
    outputSchema: removeSegmentOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutRemoveSegment(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_import_timeline",
  {
    title: "Import an OTIO timeline",
    description:
      "Mengimpor file .otio menjadi draft baru (--out) atau append ke draft " +
      "existing (--into). Membungkus `capcut import-timeline`.",
    inputSchema: importTimelineInput,
    outputSchema: importTimelineOutput,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async (input) => {
    try {
      return reply(await handlers.capcutImportTimeline(input));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "capcut_enums",
  {
    title: "List enum slugs",
    description: "Mendaftar slug resource (transitions, masks, effects, fonts, filters, bubbles) berdasarkan kategori. Membungkus `capcut enums`.",
    inputSchema: enumsInput,
    outputSchema: capcutEnumsOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutEnums(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_catalogue",
  {
    title: "Search resource catalogue",
    description: "Mencari resource id berdasarkan nama di semua kategori. Membungkus `capcut catalogue`.",
    inputSchema: catalogueInput,
    outputSchema: capcutCatalogueOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutCatalogue(input)); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_restore",
  {
    title: "Restore a draft from snapshot",
    description: "Memulihkan draft dari snapshot .bak/history. Membungkus `capcut restore`.",
    inputSchema: restoreInput,
    outputSchema: capcutRestoreOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  async (input) => {
    try { return reply(await handlers.capcutRestore(input) as object); } catch (error) { return fail(error); }
  },
);

server.registerTool(
  "capcut_doctor",
  {
    title: "Diagnose setup (capcut-cli, Node)",
    description:
      "Diagnostik read-only: binary capcut-cli (path, versi), dan versi Node. " +
      "Tidak mengubah state apa pun.",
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
      return reply(await handlers.capcutDoctor());
    } catch (error) {
      return fail(error);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[capcut-mcp] server siap (stdio), 22 tool terdaftar");
