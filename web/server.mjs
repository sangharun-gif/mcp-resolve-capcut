import http from "node:http";
import { access, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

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
    console.error("[web-ui] Build output belum ada.");
    console.error("[web-ui] Jalankan dari root proyek: npm run build");
    console.error(`[web-ui] File yang dicari: ${relativePath}`);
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

const port = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 3000;
const host = process.env.HOST || "127.0.0.1";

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
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (req.url === "/api/health" && req.method === "GET") {
      sendJson(res, 200, { ok: true, resolve: Object.keys(resolveHandlers), capcut: Object.keys(capcutHandlers) });
      return;
    }

    if (req.url === "/api/run" && req.method === "POST") {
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
      const handlers = target === "resolve" ? resolveHandlers : capcutHandlers;
      try {
        const result = await handlers[command](args);
        sendJson(res, 200, { ok: true, result });
      } catch (error) {
        const status =
          typeof error?.code === "string" &&
          (error.code.endsWith("invalid_arguments") || error.code.endsWith("invalid_request"))
            ? 400
            : 500;
        sendJson(res, status, {
          ok: false,
          error: error?.message || String(error),
          code: error?.code,
        });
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

server.listen(port, host, () => {
  console.error(`[web-ui] http://${host}:${port}`);
});