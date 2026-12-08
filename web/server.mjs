import http from "node:http";
import crypto from "node:crypto";
import { access, appendFile, readFile } from "node:fs/promises";
import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = dirname(fileURLToPath(import.meta.url));
const projectRoot = dirname(root);

function collectFiles(directory) {
  try {
    return readdirSync(directory, { recursive: true })
      .map((entry) => join(directory, entry))
      .filter((file) => {
        try {
          return statSync(file).isFile();
        } catch {
          return false;
        }
      });
  } catch {
    return [];
  }
}

function latestMtime(files) {
  if (files.length === 0) return 0;
  return Math.max(...files.map((file) => statSync(file).mtimeMs));
}

const packages = ["resolve-server", "capcut-server"];
let needsBuild = false;
for (const packageName of packages) {
  const srcDir = join(projectRoot, "packages", packageName, "src");
  const distDir = join(projectRoot, "packages", packageName, "dist");
  const tsconfig = join(projectRoot, "packages", packageName, "tsconfig.json");
  let tsconfigFiles = [];
  try {
    statSync(tsconfig);
    tsconfigFiles = [tsconfig];
  } catch {
    tsconfigFiles = [];
  }
  const srcFiles = collectFiles(srcDir).concat(tsconfigFiles);
  const distFiles = collectFiles(distDir);
  if (distFiles.length === 0 || latestMtime(srcFiles) > latestMtime(distFiles)) {
    needsBuild = true;
    break;
  }
}

if (needsBuild) {
  console.error("[web-ui] Build output belum ada atau sudah usang. Menjalankan npm run build...");
  try {
    execSync("npm run build", { cwd: projectRoot, stdio: "inherit" });
  } catch (error) {
    console.error("[web-ui] Build gagal. Perbaiki error di atas, lalu jalankan npm run build manual.");
    process.exit(error.status || 1);
  }
}

const requiredBuildFiles = [
  "../packages/resolve-server/dist/resolve-bridge.js",
  "../packages/resolve-server/dist/handlers.js",
  "../packages/capcut-server/dist/capcut-bridge.js",
  "../packages/capcut-server/dist/handlers.js",
];

for (const relativePath of requiredBuildFiles) {
  try {
    await access(new URL(relativePath, import.meta.url));
  } catch {
    console.error("[web-ui] Build output masih belum ada setelah build.");
    console.error("[web-ui] Jalankan dari root proyek: npm run build");
    process.exit(1);
  }
}

const { createBridge: createResolveBridge, killActiveCommands: killActiveResolveCommands } = await import(
  "../packages/resolve-server/dist/resolve-bridge.js"
);
const { createHandlers: createResolveHandlers } = await import(
  "../packages/resolve-server/dist/handlers.js"
);
const { createBridge: createCapCutBridge, killActiveCommands } = await import(
  "../packages/capcut-server/dist/capcut-bridge.js"
);
const { createHandlers: createCapCutHandlers } = await import(
  "../packages/capcut-server/dist/handlers.js"
);

const resolveHandlers = createResolveHandlers(createResolveBridge());
const capcutHandlers = createCapCutHandlers(createCapCutBridge());

const csrfToken = crypto.randomBytes(32).toString("hex");
const inFlight = new Set();
const COMMAND_TIMEOUT_MS = Number(process.env.WEB_UI_COMMAND_TIMEOUT_MS || 30000);
const TEST_COMMAND_DELAY_MS = Number(process.env.WEB_UI_TEST_COMMAND_DELAY_MS || 0);

async function invokeHandler(handler, args) {
  if (TEST_COMMAND_DELAY_MS > 0) {
    await new Promise((resolve) => setTimeout(resolve, TEST_COMMAND_DELAY_MS));
  }
  return handler(args);
}

function killActiveTarget(target) {
  if (target === "capcut") killActiveCommands();
  else if (target === "resolve") killActiveResolveCommands();
}

function withTimeout(promise, ms, onTimeout) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (onTimeout) onTimeout();
      const error = new Error("Perintah melebihi batas waktu.");
      error.code = "request_timeout";
      reject(error);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function requireCsrf(req, res) {
  const suppliedToken = req.headers["x-csrf-token"];
  if (!csrfTokensEqual(suppliedToken, csrfToken)) {
    sendJson(res, 403, { ok: false, error: "Token CSRF tidak valid atau tidak ada." });
    return false;
  }
  return true;
}

function statusForError(error) {
  if (error?.code === "request_timeout") return 504;
  if (
    typeof error?.code === "string" &&
    (error.code.endsWith("invalid_arguments") || error.code.endsWith("invalid_request"))
  ) {
    return 400;
  }
  return 500;
}

function csrfTokensEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

const requestedHost = process.env.HOST;
const host = "127.0.0.1";
if (requestedHost && requestedHost !== host && requestedHost !== "localhost") {
  console.error(`[web-ui] HOST harus loopback. Mengabaikan nilai: ${requestedHost}`);
}

let cachedCapcutCli;
function resolveCapcutCli() {
  if (cachedCapcutCli !== undefined) return cachedCapcutCli;
  if (process.env.CAPCUT_CLI) {
    cachedCapcutCli = process.env.CAPCUT_CLI;
    return cachedCapcutCli;
  }
  const delimiter = process.platform === "win32" ? ";" : ":";
  for (const directory of (process.env.PATH || "").split(delimiter)) {
    const candidate = join(directory, process.platform === "win32" ? "capcut.exe" : "capcut");
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Tidak ada di direktori ini.
    }
  }
  cachedCapcutCli = null;
  return cachedCapcutCli;
}

const port = process.env.PORT === undefined ? 3000 : Number(process.env.PORT);

function sendJson(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

async function readBody(req) {
  let data = "";
  for await (const chunk of req) data += chunk;
  if (!data.trim()) return {};
  try {
    return JSON.parse(data);
  } catch {
    throw new Error("Body request bukan JSON yang valid.");
  }
}

const commandCatalog = {
  resolve: [
    { id: "resolveListProjects", label: "Daftar project", fields: [] },
    { id: "resolveImportMedia", label: "Import media", fields: [
      { name: "paths", label: "Path file (satu per baris)", type: "textarea", required: true }
    ]},
    { id: "resolveAppendToTimeline", label: "Append ke timeline", fields: [
      { name: "clips", label: "Data clip (JSON)", type: "textarea", required: true }
    ]},
    { id: "resolveImportTimeline", label: "Import timeline (AAF/EDL/XML/FCPXML/OTIO)", fields: [
      { name: "path", label: "Path file timeline", type: "text", required: true },
      { name: "timeline_name", label: "Nama timeline (opsional)", type: "text" },
      { name: "import_source_clips", label: "Impor source clip", type: "checkbox", default: true },
      { name: "source_clips_path", label: "Folder relink media (opsional)", type: "text" },
      { name: "interlace_processing", label: "Interlace processing (AAF)", type: "checkbox" }
    ]},
    { id: "resolveApplyLut", label: "Pasang LUT", fields: [
      { name: "lut_path", label: "Path file LUT", type: "text", required: true },
      { name: "node_index", label: "Nomor node", type: "number", default: 1 }
    ]},
    { id: "resolveSetRenderJob", label: "Atur render job", fields: [
      { name: "format", label: "Format", type: "text", required: true },
      { name: "codec", label: "Codec", type: "text", required: true },
      { name: "settings", label: "Settings (JSON, opsional)", type: "textarea" }
    ]},
    { id: "resolveStartRender", label: "Mulai render", fields: [
      { name: "job_ids", label: "Job ID (satu per baris, kosong = semua)", type: "textarea" }
    ]},
    { id: "resolveGetCurrentProject", label: "Project aktif", fields: [] },
    { id: "resolveListTimelines", label: "Daftar timeline", fields: [] },
    { id: "resolveListMediaPoolItems", label: "Daftar media pool", fields: [] },
    { id: "resolveCreateBin", label: "Buat bin", fields: [
      { name: "name", label: "Nama bin", type: "text", required: true }
    ]},
    { id: "resolveSetMediaMetadata", label: "Set metadata media", fields: [
      { name: "item_id", label: "ID item", type: "text", required: true },
      { name: "key", label: "Kunci", type: "text", required: true },
      { name: "value", label: "Nilai", type: "text", required: true }
    ]},
    { id: "resolveSetCurrentTimeline", label: "Set timeline aktif", fields: [
      { name: "index", label: "Nomor timeline", type: "number" },
      { name: "name", label: "Nama timeline", type: "text" }
    ]},
    { id: "resolveCreateTimeline", label: "Buat timeline", fields: [
      { name: "name", label: "Nama timeline", type: "text", required: true }
    ]},
    { id: "resolveDeleteTimeline", label: "Hapus timeline", fields: [
      { name: "index", label: "Nomor timeline", type: "number" },
      { name: "name", label: "Nama timeline", type: "text" }
    ]},
    { id: "resolveDuplicateTimeline", label: "Duplikasi timeline", fields: [
      { name: "index", label: "Nomor sumber", type: "number" },
      { name: "name", label: "Nama sumber", type: "text" },
      { name: "new_name", label: "Nama baru", type: "text", required: true }
    ]},
    { id: "resolveAddTrack", label: "Tambah track", fields: [
      { name: "track_type", label: "Tipe track", type: "select", options: ["video","audio","subtitle"], default: "video" }
    ]},
    { id: "resolveDeleteTrack", label: "Hapus track", fields: [
      { name: "track_type", label: "Tipe track", type: "select", options: ["video","audio","subtitle"], default: "video" },
      { name: "track_index", label: "Nomor track", type: "number", required: true }
    ]},
    { id: "resolveDeleteTimelineItem", label: "Hapus item timeline", fields: [
      { name: "item_id", label: "ID item", type: "text", required: true },
      { name: "dry_run", label: "Dry run", type: "checkbox" }
    ]},
    { id: "resolveListTimelineItems", label: "Daftar item timeline", fields: [
      { name: "track_type", label: "Tipe track", type: "select", options: ["all","video","audio","subtitle"], default: "all" },
      { name: "track_index", label: "Nomor track", type: "number" }
    ]},
    { id: "resolveGetTimelineItem", label: "Detail item timeline", fields: [
      { name: "item_id", label: "ID item", type: "text", required: true }
    ]},
    { id: "resolveGetRenderStatus", label: "Status render", fields: [
      { name: "job_ids", label: "Job ID (satu per baris, kosong = semua)", type: "textarea" }
    ]},
    { id: "resolveCancelRender", label: "Batalkan render", fields: [] },
    { id: "resolveDoctor", label: "Diagnostik environment", fields: [] },
  ],
  capcut: [
    { id: "capcutGetDraftInfo", label: "Info draft", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true }
    ]},
    { id: "capcutInitDraft", label: "Buat draft baru", fields: [
      { name: "name", label: "Nama project", type: "text", required: true },
      { name: "ratio", label: "Rasio", type: "select", options: ["16:9","9:16","1:1","4:3","3:4"], default: "16:9" },
      { name: "width", label: "Lebar (opsional)", type: "number" },
      { name: "height", label: "Tinggi (opsional)", type: "number" }
    ]},
    { id: "capcutAddVideo", label: "Tambah video/gambar", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "path", label: "Path media", type: "text", required: true },
      { name: "start_us", label: "Mulai (detik)", type: "number", seconds: true, required: true },
      { name: "duration_us", label: "Durasi (detik, 0 = auto)", type: "number", seconds: true, default: 0 },
      { name: "width", label: "Lebar (opsional)", type: "number" },
      { name: "height", label: "Tinggi (opsional)", type: "number" },
      { name: "track_name", label: "Nama track", type: "text", default: "video" }
    ]},
    { id: "capcutAddAudio", label: "Tambah audio", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "path", label: "Path audio", type: "text", required: true },
      { name: "start_us", label: "Mulai (detik)", type: "number", seconds: true, required: true },
      { name: "duration_us", label: "Durasi (detik, 0 = auto)", type: "number", seconds: true, default: 0 },
      { name: "volume", label: "Volume", type: "number", default: 1 },
      { name: "track_name", label: "Nama track", type: "text", default: "audio" }
    ]},
    { id: "capcutAddText", label: "Tambah teks", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "text", label: "Teks", type: "text", required: true },
      { name: "start_us", label: "Mulai (detik)", type: "number", seconds: true, required: true },
      { name: "duration_us", label: "Durasi (detik)", type: "number", seconds: true, required: true },
      { name: "font_size", label: "Ukuran font", type: "number", default: 8 },
      { name: "color", label: "Warna (#RRGGBB)", type: "text", default: "#FFFFFF" },
      { name: "alignment", label: "Perataan", type: "select", options: [0,1,2], default: 1, numeric: true },
      { name: "x", label: "X (opsional)", type: "number" },
      { name: "y", label: "Y (opsional)", type: "number" },
      { name: "track_name", label: "Nama track", type: "text", default: "text" }
    ]},
    { id: "capcutAddTransition", label: "Tambah transisi", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "slug", label: "Slug transisi", type: "text", required: true },
      { name: "duration_us", label: "Durasi (detik, opsional)", type: "number", seconds: true }
    ]},
    { id: "capcutSetSpeed", label: "Atur kecepatan", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "multiplier", label: "Pengali kecepatan", type: "number", default: 1 }
    ]},
    { id: "capcutSetVolume", label: "Atur volume", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "volume", label: "Volume", type: "number", default: 1 }
    ]},
    { id: "capcutSetOpacity", label: "Atur opacity", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "alpha", label: "Alpha", type: "number", required: true }
    ]},
    { id: "capcutKeyframe", label: "Tambah keyframe", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "property", label: "Properti", type: "text", required: true },
      { name: "time_us", label: "Waktu (µs)", type: "number", required: true },
      { name: "value", label: "Nilai", type: "number", required: true },
      { name: "easing", label: "Easing", type: "select", options: ["linear","ease-in","ease-out","ease-in-out","hold"] }
    ]},
    { id: "capcutSetPosition", label: "Set posisi", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "x", label: "X", type: "number", required: true },
      { name: "y", label: "Y", type: "number", required: true },
      { name: "time_us", label: "Waktu (µs)", type: "number" },
      { name: "easing", label: "Easing", type: "select", options: ["linear","ease-in","ease-out","ease-in-out","hold"] }
    ]},
    { id: "capcutSetScale", label: "Set skala", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "scale", label: "Skala", type: "number", required: true },
      { name: "time_us", label: "Waktu (µs)", type: "number" },
      { name: "easing", label: "Easing", type: "select", options: ["linear","ease-in","ease-out","ease-in-out","hold"] }
    ]},
    { id: "capcutSetRotation", label: "Set rotasi", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "degrees", label: "Derajat", type: "number", required: true },
      { name: "time_us", label: "Waktu (µs)", type: "number" },
      { name: "easing", label: "Easing", type: "select", options: ["linear","ease-in","ease-out","ease-in-out","hold"] }
    ]},

    { id: "capcutRender", label: "Render preview", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "output_path", label: "Output path", type: "text" },
      { name: "start_us", label: "Mulai (detik)", type: "number", seconds: true },
      { name: "end_us", label: "Selesai (detik)", type: "number", seconds: true },
      { name: "scale", label: "Scale", type: "number" },
      { name: "fps", label: "FPS", type: "number" },
      { name: "crf", label: "CRF", type: "number" },
      { name: "video_bitrate", label: "Video bitrate", type: "text" },
      { name: "burn_captions", label: "Burn captions", type: "checkbox" },
      { name: "verify", label: "Verify", type: "checkbox" },
      { name: "dry_run", label: "Dry run", type: "checkbox" }
    ]},
    { id: "capcutExportTimeline", label: "Export timeline (OTIO)", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "output_path", label: "Output path", type: "text", required: true },
      { name: "captions", label: "Captions", type: "select", options: ["skip","markers"], default: "skip" }
    ]},
    { id: "capcutLint", label: "Lint draft", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "max_chars", label: "Max chars/line", type: "number" },
      { name: "max_cue_secs", label: "Max cue (detik)", type: "number" },
      { name: "fix", label: "Fix otomatis", type: "checkbox" },
      { name: "pip", label: "Validasi PIP", type: "checkbox" }
    ]},
    { id: "capcutRemoveSegment", label: "Hapus segment", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "segment_id", label: "ID segment", type: "text", required: true },
      { name: "keep_track", label: "Pertahankan track", type: "checkbox" },
      { name: "keep_materials", label: "Pertahankan material", type: "checkbox" },
      { name: "ripple", label: "Ripple", type: "checkbox" },
      { name: "ripple_captions", label: "Ripple captions", type: "checkbox" }
    ]},
    { id: "capcutImportTimeline", label: "Import timeline (OTIO)", fields: [
      { name: "otio_path", label: "Path OTIO", type: "text", required: true },
      { name: "output_path", label: "Output path (baru)", type: "text" },
      { name: "into_path", label: "Into path (existing)", type: "text" },
      { name: "template_path", label: "Template path", type: "text" }
    ]},
    { id: "capcutDoctor", label: "Diagnostik environment", fields: [] },
    { id: "capcutEnums", label: "Daftar enum", fields: [
      { name: "category", label: "Kategori", type: "select", options: ["transitions","masks","image_intros","image_outros","image_combos","text_intros","text_outros","text_loop_anims","scene_effects","character_effects","audio_effects","fonts","filters","bubbles"], required: true },
      { name: "jianying", label: "JianYing", type: "checkbox" }
    ]},
    { id: "capcutCatalogue", label: "Cari resource", fields: [
      { name: "query", label: "Kata kunci", type: "text", required: true },
      { name: "kind", label: "Kategori (opsional)", type: "select", options: ["transitions","masks","image_intros","image_outros","image_combos","text_intros","text_outros","text_loop_anims","scene_effects","character_effects","audio_effects","fonts","filters","bubbles"] },
      { name: "limit", label: "Batas hasil", type: "number" },
      { name: "jianying", label: "JianYing", type: "checkbox" }
    ]},
    { id: "capcutRestore", label: "Pulihkan snapshot", fields: [
      { name: "draft_path", label: "Path draft", type: "text", required: true },
      { name: "step", label: "Nomor snapshot", type: "number" },
      { name: "list", label: "Daftar snapshot", type: "checkbox" }
    ]},
  ],
};

function buildFieldSpecs(catalog) {
  const out = { resolve: {}, capcut: {} };
  for (const prog of ["resolve", "capcut"]) {
    for (const cmd of catalog[prog]) {
      const spec = {};
      for (const f of cmd.fields) {
        let type = f.type;
        if (type === "textarea") {
          if (f.name === "paths" || f.name === "job_ids") type = "stringArray";
          else if (f.name === "clips") type = "array";
          else if (f.name === "settings") type = "object";
          else type = "string";
        } else if (type === "text") {
          type = "string";
        } else if (type === "select") {
          type = typeof f.options?.[0] === "number" ? "number" : "string";
        } else if (type === "checkbox") {
          type = "boolean";
        }
        spec[f.name] = { type, required: !!f.required };
      }
      out[prog][cmd.id] = spec;
    }
  }
  return out;
}

const fieldSpecs = buildFieldSpecs(commandCatalog);


function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function validateRequest(target, command, args) {
  const handlers = target === "resolve" ? resolveHandlers : target === "capcut" ? capcutHandlers : null;
  if (!handlers || typeof handlers[command] !== "function") {
    throw new Error("Perintah tidak dikenal.");
  }
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw new Error("Data perintah harus berupa objek.");
  }
  const specs = fieldSpecs[target]?.[command] || {};
  for (const [field, spec] of Object.entries(specs)) {
    const value = args[field];
    if (value === undefined) {
      if (spec.required) throw new Error(`${field} wajib diisi.`);
      continue;
    }
    if (spec.type === "string" && (typeof value !== "string" || value.trim() === "")) {
      throw new Error(`${field} harus berupa teks yang tidak kosong.`);
    }
    if (spec.type === "boolean" && typeof value !== "boolean") {
      throw new Error(`${field} harus berupa boolean.`);
    }
    if (spec.type === "number" && !isFiniteNumber(value)) {
      throw new Error(`${field} harus berupa angka yang valid.`);
    }
    if (spec.type === "array" && !Array.isArray(value)) {
      throw new Error(`${field} harus berupa daftar (array).`);
    }
    if (spec.type === "stringArray" && (!Array.isArray(value) || value.some((item) => typeof item !== "string"))) {
      throw new Error(`${field} harus berupa daftar teks.`);
    }
    if (spec.type === "object" && (typeof value !== "object" || value === null || Array.isArray(value))) {
      throw new Error(`${field} harus berupa objek JSON.`);
    }
  }
}

const SMART_DEFAULTS = {
  capcutRender: { fps: "fps" },
};

function applySmartDefaultsFromInfo(command, args, info) {
  const mapping = SMART_DEFAULTS[command];
  if (!mapping || !args || typeof args !== "object" || Array.isArray(args) || !info) return args;
  let next = args;
  for (const [field, infoKey] of Object.entries(mapping)) {
    if (next[field] === undefined && isFiniteNumber(info[infoKey])) {
      if (next === args) next = { ...args };
      next[field] = info[infoKey];
    }
  }
  return next;
}

async function applyCapCutSmartDefaults(command, args) {
  if (!SMART_DEFAULTS[command] || !args || typeof args !== "object" || Array.isArray(args) || typeof args.draft_path !== "string") {
    return args;
  }
  // Jangan fetch metadata bila semua default yang relevan sudah ada.
  if (command === "capcutRender" && args.fps !== undefined) return args;
  try {
    const info = await capcutHandlers.capcutGetDraftInfo({ draft_path: args.draft_path });
    return applySmartDefaultsFromInfo(command, args, info);
  } catch {
    // Metadata draft tidak tersedia: biarkan perintah berjalan dengan default CLI.
    return args;
  }
}

function isSensitiveEnvKey(key) {
  return /TOKEN|SECRET|PASSWORD|PASS|PWD|KEY|CREDENTIAL|AUTH|CERT/i.test(key);
}

const MUTATING_COMMANDS = new Set([
  "resolveAppendToTimeline",
  "resolveApplyLut",
  "resolveCancelRender",
  "resolveDeleteTimelineItem",
  "resolveCreateTimeline",
  "resolveDeleteTimeline",
  "resolveDuplicateTimeline",
  "resolveAddTrack",
  "resolveCreateBin",
  "resolveSetMediaMetadata",
  "resolveDeleteTrack",
  "resolveImportMedia",
  "resolveImportTimeline",
  "resolveSetCurrentTimeline",
  "resolveSetRenderJob",
  "resolveStartRender",
  "capcutAddAudio",
  "capcutAddText",
  "capcutAddTransition",
  "capcutAddVideo",
  "capcutExportTimeline",
  "capcutImportTimeline",
  "capcutInitDraft",
  "capcutRemoveSegment",
  "capcutRender",
  "capcutSetSpeed",
  "capcutSetVolume",
  "capcutSetOpacity",
  "capcutKeyframe",
  "capcutSetPosition",
  "capcutSetScale",
  "capcutSetRotation",
  "capcutRestore",
]);

async function auditLog(entry) {
  try {
    await appendFile(
      new URL("../.web-ui-audit.log", import.meta.url),
      JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n",
      "utf8",
    );
  } catch {
    // Audit log is best-effort; never fail a command because of it.
  }
}

const server = http.createServer(async (req, res) => {
  const requestId = crypto.randomUUID();
  res.setHeader("X-Request-Id", requestId);
  try {
    if (req.url === "/" || req.url === "/index.html") {
      const html = await readFile(join(root, "index.html"), "utf8");
      const catalogScript = `<script>window.__COMMAND_CATALOG__=${JSON.stringify(commandCatalog)};</script><script>window.__SMART_DEFAULTS__=${JSON.stringify(SMART_DEFAULTS)};</script>`;
      const htmlWithCatalog = html.includes("</head>")
        ? html.replace("</head>", `${catalogScript}</head>`)
        : `${catalogScript}${html}`;
      const htmlWithToken = htmlWithCatalog.includes("</head>")
        ? htmlWithCatalog.replace("</head>", `<meta name="csrf-token" content="${csrfToken}"></head>`)
        : `<meta name="csrf-token" content="${csrfToken}">${htmlWithCatalog}`;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlWithToken);
      return;
    }

    if (req.url === "/api/commands" && req.method === "GET") {
      sendJson(res, 200, commandCatalog);
      return;
    }

    if (req.url === "/api/health" && req.method === "GET") {
      sendJson(res, 200, {
        ok: true,
        resolve: Object.keys(resolveHandlers),
        capcut: Object.keys(capcutHandlers),
        capcutCli: Boolean(resolveCapcutCli()),
        csrfToken,
      });
      return;
    }

    if (req.url === "/api/diagnostic-bundle" && req.method === "GET") {
      const envKeys = Object.keys(process.env).filter((k) => !isSensitiveEnvKey(k)).sort();
      let resolveDoctor = null;
      let capcutDoctor = null;
      try { resolveDoctor = await resolveHandlers.resolveDoctor(); } catch (e) { resolveDoctor = { ok: false, error: String(e?.message || e) }; }
      try { capcutDoctor = await capcutHandlers.capcutDoctor(); } catch (e) { capcutDoctor = { ok: false, error: String(e?.message || e) }; }
      let recentAudit = [];
      try {
        const raw = await readFile(new URL("../.web-ui-audit.log", import.meta.url), "utf8");
        recentAudit = raw.trim().split("\n").slice(-50);
      } catch {
        recentAudit = [];
      }
      sendJson(res, 200, {
        generated_at: new Date().toISOString(),
        node: process.version,
        platform: process.platform,
        tool_counts: { resolve: Object.keys(resolveHandlers).length, capcut: Object.keys(capcutHandlers).length },
        env_keys: envKeys,
        resolve_doctor: resolveDoctor,
        capcut_doctor: capcutDoctor,
        recent_audit: recentAudit,
      });
      return;
    }

    if (req.url === "/api/resolve-status" && req.method === "GET") {
      if (!requireCsrf(req, res)) return;
      if (inFlight.has("resolve")) {
        sendJson(res, 409, { ok: false, busy: true });
        return;
      }
      inFlight.add("resolve");
      try {
        await withTimeout(
          invokeHandler(resolveHandlers.resolveListProjects, {}),
          COMMAND_TIMEOUT_MS,
          () => killActiveTarget("resolve"),
        );
        sendJson(res, 200, { ok: true });
      } catch {
        sendJson(res, 200, { ok: false });
      } finally {
        inFlight.delete("resolve");
      }
      return;
    }

    if (req.url === "/api/run" && req.method === "POST") {
      if (!requireCsrf(req, res)) return;
      let body;
      try {
        body = await readBody(req);
      } catch (error) {
        sendJson(res, 400, { ok: false, error: error.message });
        return;
      }
      const target = body?.server;
      const command = body?.command;
      let args = body?.args === undefined ? {} : body.args;

      // Smart defaults dari metadata draft untuk perintah CapCut: isi field
      // opsional yang kosong dari capcut_get_draft_info, tanpa menimpa input
      // pengguna.
      args = await applyCapCutSmartDefaults(command, args);
      if (target !== "resolve" && target !== "capcut") {
        sendJson(res, 400, { ok: false, error: "Program tidak valid." });
        return;
      }
      try {
        validateRequest(target, command, args);
      } catch (error) {
        sendJson(res, 400, { ok: false, error: error.message });
        return;
      }
      const isMutating = MUTATING_COMMANDS.has(command);
      if (process.env.WEB_UI_READ_ONLY === "1" && isMutating) {
        sendJson(res, 403, { ok: false, error: "Mode read-only: perintah mutasi dinonaktifkan." });
        return;
      }
      // Pembatalan render Resolve harus bisa berjalan saat command Resolve lain
      // masih menunggu, karena itulah saat render perlu dihentikan.
      const isResolveCancel = target === "resolve" && command === "resolveCancelRender";
      if (!isResolveCancel && inFlight.has(target)) {
        sendJson(res, 409, { ok: false, error: "Perintah lain sedang berjalan. Coba lagi." });
        return;
      }
      const handlers = target === "resolve" ? resolveHandlers : capcutHandlers;
      if (!isResolveCancel) inFlight.add(target);
      let cancelled = false;
      const abortHandler = () => {
        cancelled = true;
        killActiveTarget(target);
      };
      req.on("close", () => {
        if (!res.writableEnded) abortHandler();
      });
      try {
        const result = await withTimeout(
          invokeHandler(handlers[command], args),
          COMMAND_TIMEOUT_MS,
          () => killActiveTarget(target),
        );
        if (cancelled) return;
        await auditLog({ requestId, target, command, args, ok: true });
        sendJson(res, 200, { ok: true, result });
      } catch (error) {
        if (cancelled) return;
        const status = statusForError(error);
        await auditLog({ requestId, target, command, args, ok: false, error: error?.message || String(error) });
        sendJson(res, status, {
          ok: false,
          error: error?.message || String(error),
          code: error?.code,
        });
      } finally {
        if (!isResolveCancel) inFlight.delete(target);
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: "Tidak ditemukan." });
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: error?.message || String(error),
      code: error?.code,
    });
  }
});

server.on("error", (error) => {
  if (error?.code === "EADDRINUSE") {
    console.error(`[web-ui] Port ${port} sudah dipakai. Jalankan dengan PORT lain.`);
  } else {
    console.error("[web-ui] Gagal menjalankan server:", error?.message || error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  const actualPort = server.address()?.port ?? port;
  console.error(`[web-ui] http://${host}:${actualPort}`);
});