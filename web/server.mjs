import http from "node:http";
import crypto from "node:crypto";
import { access, readFile } from "node:fs/promises";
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

const { createBridge: createResolveBridge } = await import(
  "../packages/resolve-server/dist/resolve-bridge.js"
);
const { createHandlers: createResolveHandlers } = await import(
  "../packages/resolve-server/dist/handlers.js"
);
const { createBridge: createCapCutBridge } = await import(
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

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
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

const fieldSpecs = {
  resolve: {
    resolveImportMedia: { paths: { type: "stringArray", required: true } },
    resolveAppendToTimeline: { clips: { type: "array", required: true } },
    resolveApplyLut: {
      lut_path: { type: "string", required: true },
      node_index: { type: "number", required: false },
    },
    resolveSetRenderJob: {
      format: { type: "string", required: true },
      codec: { type: "string", required: true },
      settings: { type: "object", required: false },
    },
    resolveStartRender: { job_ids: { type: "stringArray", required: false } },
    resolveGetCurrentProject: {},
    resolveListTimelines: {},
    resolveSetCurrentTimeline: {
      index: { type: "number", required: false },
      name: { type: "string", required: false },
    },
  },
  capcut: {
    capcutGetDraftInfo: { draft_path: { type: "string", required: true } },
    capcutInitDraft: {
      name: { type: "string", required: true },
      ratio: { type: "string", required: true },
      width: { type: "number", required: false },
      height: { type: "number", required: false },
    },
    capcutAddVideo: {
      draft_path: { type: "string", required: true },
      path: { type: "string", required: true },
      start_us: { type: "number", required: true },
      duration_us: { type: "number", required: true },
      width: { type: "number", required: false },
      height: { type: "number", required: false },
      track_name: { type: "string", required: false },
    },
    capcutAddAudio: {
      draft_path: { type: "string", required: true },
      path: { type: "string", required: true },
      start_us: { type: "number", required: true },
      duration_us: { type: "number", required: true },
      volume: { type: "number", required: false },
      track_name: { type: "string", required: false },
    },
    capcutAddText: {
      draft_path: { type: "string", required: true },
      text: { type: "string", required: true },
      start_us: { type: "number", required: true },
      duration_us: { type: "number", required: true },
      font_size: { type: "number", required: false },
      color: { type: "string", required: false },
      alignment: { type: "number", required: false },
      x: { type: "number", required: false },
      y: { type: "number", required: false },
      track_name: { type: "string", required: false },
    },
    capcutAddTransition: {
      draft_path: { type: "string", required: true },
      segment_id: { type: "string", required: true },
      slug: { type: "string", required: true },
      duration_us: { type: "number", required: false },
    },
    capcutSetSpeed: {
      draft_path: { type: "string", required: true },
      segment_id: { type: "string", required: true },
      multiplier: { type: "number", required: true },
    },
    capcutSetVolume: {
      draft_path: { type: "string", required: true },
      segment_id: { type: "string", required: true },
      volume: { type: "number", required: true },
    },
  },
};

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

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === "/" || req.url === "/index.html") {
      const html = await readFile(join(root, "index.html"), "utf8");
      const htmlWithToken = html.includes("</head>")
        ? html.replace("</head>", `<meta name="csrf-token" content="${csrfToken}"></head>`)
        : `<meta name="csrf-token" content="${csrfToken}">${html}`;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlWithToken);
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

    if (req.url === "/api/resolve-status" && req.method === "GET") {
      if (!requireCsrf(req, res)) return;
      if (inFlight.has("resolve")) {
        sendJson(res, 409, { ok: false, busy: true });
        return;
      }
      inFlight.add("resolve");
      try {
        await withTimeout(invokeHandler(resolveHandlers.resolveListProjects, {}), COMMAND_TIMEOUT_MS);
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
      const args = body?.args === undefined ? {} : body.args;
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
      if (inFlight.has(target)) {
        sendJson(res, 409, { ok: false, error: "Perintah lain sedang berjalan. Coba lagi." });
        return;
      }
      const handlers = target === "resolve" ? resolveHandlers : capcutHandlers;
      inFlight.add(target);
      try {
        const result = await withTimeout(invokeHandler(handlers[command], args), COMMAND_TIMEOUT_MS);
        sendJson(res, 200, { ok: true, result });
      } catch (error) {
        const status = statusForError(error);
        sendJson(res, status, {
          ok: false,
          error: error?.message || String(error),
          code: error?.code,
        });
      } finally {
        inFlight.delete(target);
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