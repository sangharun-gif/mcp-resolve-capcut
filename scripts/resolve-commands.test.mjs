#!/usr/bin/env node
/**
 * Regresi bridge TS Resolve -> helper Python.
 *
 * "Python" diganti skrip Node yang mencatat request JSON dari stdin dan
 * mengembalikan respons terverifikasi. Yang diuji: payload per tool (nama op
 * dan key yang dikirim), hasil yang diteruskan apa adanya, serta propagasi
 * error helper (stderr JSON) dan output non-JSON.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bridgePath = resolve(root, "packages/resolve-server/dist/resolve-bridge.js");

// Pengganti "python3": abaikan argumen, baca request JSON dari stdin, catat,
// lalu cetak respons dari file JSON (key = op). Respons `{error}` -> stderr.
const FAKE_PYTHON = `#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  appendFileSync(process.env.RESOLVE_TEST_REQUEST_LOG, raw + "\\n");
  const request = JSON.parse(raw);
  const responses = JSON.parse(readFileSync(process.env.RESOLVE_TEST_RESPONSES, "utf8"));
  const response = responses[request.op];
  if (response === undefined) {
    process.stderr.write(JSON.stringify({ error: "unexpected op: " + request.op }));
    process.exit(1);
  }
  if (response.error !== undefined) {
    process.stderr.write(JSON.stringify({
      error: response.error,
      ...(response.code === undefined ? {} : { code: response.code }),
    }));
    process.exit(1);
  }
  if (response.raw !== undefined) {
    process.stdout.write(response.raw);
    return;
  }
  process.stdout.write(JSON.stringify(response));
});
`;

const imported = [
  {
    media_pool_item_id: "mp-1",
    name: "Clip A",
    media_id: "media-mp-1",
    path: "/media/a.mov",
  },
];

const appended = [
  {
    timeline_item_id: "tl-mp-1",
    name: "Clip A",
    start_frame: 0,
    end_frame: 48,
    track_index: 1,
    media_type: "video",
  },
];

const responses = {
  list_projects: ["Project A"],
  import_media: imported,
  append_to_timeline: appended,
  import_timeline: { ok: true, name: "Imported Timeline" },
  apply_lut: {
    ok: true,
    lut_path: "/luts/x.cube",
    node_index: 1,
    clip_name: "Clip A",
  },
  set_render_job: {
    job_id: "job-1",
    format: "mp4",
    codec: "H.264",
    settings: { TargetDir: "/out" },
  },
  start_render: { ok: true, job_ids: ["job-1"] },
  get_current_project: { name: "Project A" },
  list_timelines: { timelines: [{ index: 1, name: "Main Timeline" }], count: 1 },
  set_current_timeline: { ok: true, name: "Main Timeline" },
  delete_timeline_item: { ok: true, item_id: "tl-1" },
  create_timeline: { ok: true, name: "New Timeline" },
  delete_timeline: { ok: true },
  duplicate_timeline: { ok: true, name: "Copy Timeline" },
  add_track: { ok: true, track_type: "video" },
  delete_track: { ok: true, track_type: "video", track_index: 2 },
  get_render_status: { ok: true, jobs: [{ job_id: "job-1", status: "Complete", completion_percentage: 100 }], count: 1, errors: [] },
  cancel_render: { ok: true, stopped: true },
  list_timeline_items: { ok: true, items: [{ item_id: "tl-1", name: "Clip A", track_type: "video", track_index: 1, start_frame: 0, end_frame: 48, duration: 48 }], count: 1 },
  get_timeline_item: { ok: true, item: { item_id: "tl-1", name: "Clip A", track_type: "video", track_index: 1, start_frame: 0, end_frame: 48, duration: 48 } },
  doctor: {
    python_version: "3.11.0",
    python_executable: "/usr/bin/python3",
    resolve_module: { available: true },
    resolve_running: { running: true },
    project_open: { open: true, name: "Project A" },
    paths: { resolve_script_api: "/api", modules_exists: true },
  },
  broken: { error: "Tidak ada timeline aktif di project." },
  garbage: { raw: "bukan json" },
};

const scenarios = [
  {
    name: "listProjects mengirim op list_projects",
    expected: ["Project A"],
    request: { op: "list_projects" },
    invoke: (bridge) => bridge.listProjects(),
  },
  {
    name: "importMedia meneruskan paths",
    expected: imported,
    request: { op: "import_media", paths: ["/media/a.mov"] },
    invoke: (bridge) => bridge.importMedia(["/media/a.mov"]),
  },
  {
    name: "appendToTimeline meneruskan spesifikasi clip apa adanya",
    expected: appended,
    request: {
      op: "append_to_timeline",
      clips: [
        {
          media_pool_item_id: "mp-1",
          start_frame: 0,
          end_frame: 48,
          track_index: 1,
          record_frame: 0,
          media_type: 1,
        },
      ],
    },
    invoke: (bridge) =>
      bridge.appendToTimeline([
        {
          media_pool_item_id: "mp-1",
          start_frame: 0,
          end_frame: 48,
          track_index: 1,
          record_frame: 0,
          media_type: 1,
        },
      ]),
  },
  {
    name: "importTimeline mengirim path dan importOptions camelCase",
    expected: responses.import_timeline,
    request: {
      op: "import_timeline",
      path: "/timelines/cut.fcpxml",
      timeline_name: "Cut",
      import_source_clips: true,
      source_clips_path: "/media",
      interlace_processing: false,
    },
    invoke: (bridge) =>
      bridge.importTimeline({
        path: "/timelines/cut.fcpxml",
        timeline_name: "Cut",
        import_source_clips: true,
        source_clips_path: "/media",
        interlace_processing: false,
      }),
  },
  {
    name: "applyLut mengirim lut_path dan node_index",
    expected: responses.apply_lut,
    request: { op: "apply_lut", lut_path: "/luts/x.cube", node_index: 1 },
    invoke: (bridge) => bridge.applyLut("/luts/x.cube", 1),
  },
  {
    name: "setRenderJob mengirim format, codec, dan settings",
    expected: responses.set_render_job,
    request: {
      op: "set_render_job",
      format: "mp4",
      codec: "H.264",
      settings: { TargetDir: "/out" },
    },
    invoke: (bridge) =>
      bridge.setRenderJob({
        format: "mp4",
        codec: "H.264",
        settings: { TargetDir: "/out" },
      }),
  },
  {
    name: "setRenderJob tanpa settings mengirim objek kosong",
    // Helper palsu menjawab per op, jadi hasilnya tetap respons `set_render_job`;
    // yang membuktikan payload kosong adalah pemeriksaan log request di bawah.
    expected: responses.set_render_job,
    request: { op: "set_render_job", format: "mp4", codec: "H.264", settings: {} },
    invoke: (bridge) => bridge.setRenderJob({ format: "mp4", codec: "H.264" }),
  },
  {
    name: "startRender dengan job_ids",
    expected: { ok: true, job_ids: ["job-1"] },
    request: { op: "start_render", job_ids: ["job-1"] },
    invoke: (bridge) => bridge.startRender(["job-1"]),
  },
  {
    name: "startRender tanpa job_ids mengirim array kosong",
    expected: responses.start_render,
    request: { op: "start_render", job_ids: [] },
    invoke: (bridge) => bridge.startRender(),
  },
  {
    name: "getCurrentProject mengirim op get_current_project",
    expected: responses.get_current_project,
    request: { op: "get_current_project" },
    invoke: (bridge) => bridge.getCurrentProject(),
  },
  {
    name: "listTimelines mengirim op list_timelines",
    expected: responses.list_timelines,
    request: { op: "list_timelines" },
    invoke: (bridge) => bridge.listTimelines(),
  },
  {
    name: "setCurrentTimeline dengan index mengirim index",
    expected: responses.set_current_timeline,
    request: { op: "set_current_timeline", index: 2 },
    invoke: (bridge) => bridge.setCurrentTimeline({ index: 2 }),
  },
  {
    name: "setCurrentTimeline dengan name mengirim name",
    expected: responses.set_current_timeline,
    request: { op: "set_current_timeline", name: "Main Timeline" },
    invoke: (bridge) => bridge.setCurrentTimeline({ name: "Main Timeline" }),
  },
  {
    name: "setCurrentTimeline tanpa argumen mengirim op saja",
    expected: responses.set_current_timeline,
    request: { op: "set_current_timeline" },
    invoke: (bridge) => bridge.setCurrentTimeline({}),
  },
  {
    name: "deleteTimelineItem mengirim payload",
    expected: responses.delete_timeline_item,
    request: { op: "delete_timeline_item", item_id: "tl-1" },
    invoke: (bridge) => bridge.deleteTimelineItem({ item_id: "tl-1" }),
  },
  {
    name: "createTimeline mengirim name",
    expected: responses.create_timeline,
    request: { op: "create_timeline", name: "New Timeline" },
    invoke: (bridge) => bridge.createTimeline("New Timeline"),
  },
  {
    name: "deleteTimeline dengan index mengirim index",
    expected: responses.delete_timeline,
    request: { op: "delete_timeline", index: 2 },
    invoke: (bridge) => bridge.deleteTimeline({ index: 2 }),
  },
  {
    name: "deleteTimeline dengan name mengirim name",
    expected: responses.delete_timeline,
    request: { op: "delete_timeline", name: "Old Timeline" },
    invoke: (bridge) => bridge.deleteTimeline({ name: "Old Timeline" }),
  },
  {
    name: "duplicateTimeline mengirim sumber dan new_name",
    expected: responses.duplicate_timeline,
    request: { op: "duplicate_timeline", index: 1, new_name: "Copy Timeline" },
    invoke: (bridge) => bridge.duplicateTimeline({ index: 1, new_name: "Copy Timeline" }),
  },
  {
    name: "addTrack mengirim track_type",
    expected: responses.add_track,
    request: { op: "add_track", track_type: "video" },
    invoke: (bridge) => bridge.addTrack("video"),
  },
  {
    name: "deleteTrack mengirim track_type dan track_index",
    expected: responses.delete_track,
    request: { op: "delete_track", track_type: "video", track_index: 2 },
    invoke: (bridge) => bridge.deleteTrack("video", 2),
  },
  {
    name: "getRenderStatus mengirim payload",
    expected: responses.get_render_status,
    request: { op: "get_render_status", job_ids: ["job-1"] },
    invoke: (bridge) => bridge.getRenderStatus(["job-1"]),
  },
  {
    name: "cancelRender mengirim payload",
    expected: responses.cancel_render,
    request: { op: "cancel_render" },
    invoke: (bridge) => bridge.cancelRender(),
  },
  {
    name: "listTimelineItems mengirim payload",
    expected: responses.list_timeline_items,
    request: { op: "list_timeline_items", track_type: "video", track_index: 1 },
    invoke: (bridge) => bridge.listTimelineItems("video", 1),
  },
  {
    name: "getTimelineItem mengirim payload",
    expected: responses.get_timeline_item,
    request: { op: "get_timeline_item", item_id: "tl-1" },
    invoke: (bridge) => bridge.getTimelineItem("tl-1"),
  },
  {
    name: "doctor mengirim payload",
    expected: responses.doctor,
    request: { op: "doctor" },
    invoke: (bridge) => bridge.doctor(),
  },
];

const dir = await mkdtemp(join(tmpdir(), "resolve-commands-"));
const fakePython = join(dir, "fake-python.mjs");
const requestLog = join(dir, "requests.jsonl");
const responsesPath = join(dir, "responses.json");

await writeFile(fakePython, FAKE_PYTHON);
await chmod(fakePython, 0o755);
await writeFile(responsesPath, JSON.stringify(responses));

process.env.RESOLVE_PYTHON = fakePython;
process.env.RESOLVE_BRIDGE_SCRIPT = join(dir, "resolve_bridge.py");
process.env.RESOLVE_TEST_REQUEST_LOG = requestLog;
process.env.RESOLVE_TEST_RESPONSES = responsesPath;

// Bridge membaca env saat modul dimuat, jadi import setelah env disiapkan.
const { createBridge } = await import(pathToFileURL(bridgePath).href);
const bridge = createBridge();

test("bridge Resolve memetakan setiap tool ke request helper Python", async (t) => {
  try {
    for (const scenario of scenarios) {
      await t.test(scenario.name, async () => {
        assert.deepEqual(await scenario.invoke(bridge), scenario.expected);
      });
    }

    await t.test("setiap panggilan mengirim payload yang diharapkan", async () => {
      const logged = (await readFile(requestLog, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.deepEqual(
        logged.slice(0, scenarios.length),
        scenarios.map((scenario) => scenario.request),
      );
    });

    // Respons palsu dibaca per panggilan, jadi bisa ditukar untuk satu skenario.
    const useResponses = async (patch) => {
      await writeFile(responsesPath, JSON.stringify({ ...responses, ...patch }));
    };

    await t.test("error helper (stderr JSON) jadi Error dengan pesan aslinya", async () => {
      await useResponses({ apply_lut: responses.broken });
      await assert.rejects(bridge.applyLut("/luts/x.cube", 1), {
        message: "Tidak ada timeline aktif di project.",
      });
    });

    await t.test("error helper dengan kode terdaftar diteruskan", async () => {
      await useResponses({
        cancel_render: { error: "StopRendering gagal", code: "resolve.render_failed" },
      });
      await assert.rejects(
        bridge.cancelRender(),
        (error) => error.code === "resolve.render_failed",
      );
    });

    await t.test("stdout non-JSON ditolak, bukan diteruskan", async () => {
      await useResponses({ start_render: responses.garbage });
      await assert.rejects(bridge.startRender(), /bukan JSON/);
    });

    await t.test("dry-run delete mengirim dry_run dan meneruskan respons", async () => {
      await useResponses({
        delete_timeline_item: { ok: true, item_id: "tl-1", dry_run: true },
      });
      const result = await bridge.deleteTimelineItem({ item_id: "tl-1", dry_run: true });
      assert.equal(result.dry_run, true);
      const logged = (await readFile(requestLog, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.equal(logged[logged.length - 1].dry_run, true);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
