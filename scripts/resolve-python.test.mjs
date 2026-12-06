#!/usr/bin/env node
/**
 * Regresi helper Python Resolve (`python/resolve_bridge.py`).
 *
 * Resolve tidak tersedia di mesin uji, jadi modul `DaVinciResolveScript`
 * diganti tiruan yang mencatat setiap pemanggilan API. Yang diuji: urutan dan
 * argumen pemanggilan fusionscript (`Graph.SetLUT`, `AppendToTimeline` dengan
 * key camelCase, pencarian item di subfolder/folder aktif, `SetRenderSettings`,
 * `StartRendering`, ...), bentuk JSON yang
 * dikembalikan, dan pesan error saat Resolve/clip tidak tersedia.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bridgePath = resolve(root, "packages/resolve-server/python/resolve_bridge.py");

const python = process.env.RESOLVE_PYTHON ?? "python3";
const pythonAvailable = spawnSync(python, ["-V"], { stdio: "ignore" }).status === 0;
const skip = pythonAvailable ? false : `${python} tidak tersedia di mesin ini`;

const FAKE_MODULE = `
import json
import os

_CALLS = os.environ["RESOLVE_TEST_CALLS"]


def _log(call, *args):
    with open(_CALLS, "a") as handle:
        handle.write(json.dumps({"call": call, "args": list(args)}) + "\\n")


class Graph:
    def SetLUT(self, node_index, lut_path):
        _log("Graph.SetLUT", node_index, lut_path)
        return True


class TimelineItem:
    def __init__(self, name, media_pool_item_id):
        self._name = name
        self._media_pool_item_id = media_pool_item_id

    def GetUniqueId(self):
        return "tl-" + self._media_pool_item_id

    def GetName(self):
        return self._name

    def GetStart(self, subframe_precision):
        _log("TimelineItem.GetStart", subframe_precision)
        return 0

    def GetEnd(self, subframe_precision):
        _log("TimelineItem.GetEnd", subframe_precision)
        return 48

    def GetTrackTypeAndIndex(self):
        return ("video", 1)

    def GetNodeGraph(self):
        return Graph()


class MediaPoolItem:
    def __init__(self, item_id, name, path):
        self._item_id = item_id
        self._name = name
        self._path = path

    def GetUniqueId(self):
        return self._item_id

    def GetName(self):
        return self._name

    def GetMediaId(self):
        return "media-" + self._item_id

    def GetClipProperty(self, property_name):
        return self._path if property_name == "File Path" else ""


class Folder:
    def __init__(self, clips, subfolders=()):
        self._clips = clips
        self._subfolders = list(subfolders)

    def GetClipList(self):
        return self._clips

    def GetSubFolderList(self):
        return self._subfolders


# Seperti Media Pool sungguhan: root kosong, mp-1 di subfolder bertingkat, dan
# mp-2 di folder aktif (anak root). Keduanya harus ditemukan lewat root.
_DEEP_SUBFOLDER = Folder([MediaPoolItem("mp-1", "Clip A", "/media/a.mov")])
_CURRENT_FOLDER = Folder([MediaPoolItem("mp-2", "Clip B", "/media/b.mov")])
_ROOT_FOLDER = Folder([], [Folder([], [_DEEP_SUBFOLDER]), _CURRENT_FOLDER])


class MediaPool:
    def ImportMedia(self, items):
        _log("MediaPool.ImportMedia", items)
        return [MediaPoolItem("mp-1", "Clip A", "/media/a.mov")]

    def GetRootFolder(self):
        return _ROOT_FOLDER

    def AppendToTimeline(self, clip_infos):
        _log("MediaPool.AppendToTimeline", [
            {
                key: (value.GetUniqueId() if key == "mediaPoolItem" else value)
                for key, value in info.items()
            }
            for info in clip_infos
        ])
        return [TimelineItem(info["mediaPoolItem"].GetName(),
                             info["mediaPoolItem"].GetUniqueId())
                for info in clip_infos]


class Timeline:
    def GetCurrentVideoItem(self):
        if os.environ.get("RESOLVE_TEST_NO_CLIP") == "1":
            return None
        return TimelineItem("Clip A", "mp-1")


class Project:
    def GetMediaPool(self):
        return MediaPool()

    def GetCurrentTimeline(self):
        return Timeline()

    def SetCurrentRenderFormatAndCodec(self, render_format, codec):
        _log("Project.SetCurrentRenderFormatAndCodec", render_format, codec)
        return True

    def SetRenderSettings(self, settings):
        _log("Project.SetRenderSettings", settings)
        return True

    def AddRenderJob(self):
        _log("Project.AddRenderJob")
        return "job-1"

    def StartRendering(self, job_ids=None):
        _log("Project.StartRendering", *([] if job_ids is None else [job_ids]))
        return True


class ProjectManager:
    def GetProjectListInCurrentFolder(self):
        _log("ProjectManager.GetProjectListInCurrentFolder")
        return ["Project A", "Project B"]

    def GetCurrentProject(self):
        return Project()


class Resolve:
    def GetProjectManager(self):
        return ProjectManager()


def scriptapp(name):
    _log("scriptapp", name)
    if os.environ.get("RESOLVE_TEST_NO_RESOLVE") == "1":
        return None
    return Resolve()
`;

const dir = await mkdtemp(join(tmpdir(), "resolve-python-"));
await writeFile(join(dir, "DaVinciResolveScript.py"), FAKE_MODULE);

let callFileCount = 0;

/** Jalankan helper dengan payload JSON; kembalikan hasil + API calls tercatat. */
async function runBridge(payload, env = {}) {
  callFileCount += 1;
  const callsPath = join(dir, `calls-${callFileCount}.jsonl`);
  const result = spawnSync(python, [bridgePath], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: {
      ...process.env,
      PYTHONPATH: dir,
      RESOLVE_TEST_CALLS: callsPath,
      ...env,
    },
  });

  let calls = [];
  try {
    calls = (await readFile(callsPath, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    calls,
    json() {
      return JSON.parse(result.stdout);
    },
    error() {
      return JSON.parse(result.stderr).error;
    },
  };
}

test("helper Python Resolve memanggil fusionscript yang terverifikasi", { skip }, async (t) => {
  try {
    await t.test("list_projects", async () => {
      const run = await runBridge({ op: "list_projects" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), ["Project A", "Project B"]);
      assert.deepEqual(
        run.calls.map((call) => call.call),
        ["scriptapp", "ProjectManager.GetProjectListInCurrentFolder"],
      );
      assert.deepEqual(run.calls[0].args, ["Resolve"]);
    });

    await t.test("import_media memakai ImportMedia dan GetClipProperty", async () => {
      const run = await runBridge({
        op: "import_media",
        paths: ["/media/a.mov", "/media/b.mov"],
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), [
        {
          media_pool_item_id: "mp-1",
          name: "Clip A",
          media_id: "media-mp-1",
          path: "/media/a.mov",
        },
      ]);
      const call = run.calls.find((entry) => entry.call === "MediaPool.ImportMedia");
      assert.deepEqual(call.args, [["/media/a.mov", "/media/b.mov"]]);
    });

    await t.test("append_to_timeline menemukan item di subfolder bertingkat", async () => {
      const run = await runBridge({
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
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), [
        {
          timeline_item_id: "tl-mp-1",
          name: "Clip A",
          start_frame: 0,
          end_frame: 48,
          track_index: 1,
          media_type: "video",
        },
      ]);
      const call = run.calls.find(
        (entry) => entry.call === "MediaPool.AppendToTimeline",
      );
      assert.deepEqual(call.args, [
        [
          {
            mediaPoolItem: "mp-1",
            startFrame: 0,
            endFrame: 48,
            trackIndex: 1,
            recordFrame: 0,
            mediaType: 1,
          },
        ],
      ]);
    });

    await t.test("append_to_timeline menemukan item di folder aktif (anak root)", async () => {
      const run = await runBridge({
        op: "append_to_timeline",
        clips: [{ media_pool_item_id: "mp-2" }],
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), [
        {
          timeline_item_id: "tl-mp-2",
          name: "Clip B",
          start_frame: 0,
          end_frame: 48,
          track_index: 1,
          media_type: "video",
        },
      ]);
      const call = run.calls.find(
        (entry) => entry.call === "MediaPool.AppendToTimeline",
      );
      assert.deepEqual(call.args, [[{ mediaPoolItem: "mp-2" }]]);
    });

    await t.test("media_pool_item_id tak dikenal ditolak", async () => {
      const run = await runBridge({
        op: "append_to_timeline",
        clips: [{ media_pool_item_id: "missing" }],
      });
      assert.equal(run.status, 1);
      assert.match(run.error(), /missing/);
      assert.match(run.error(), /resolve_import_media/);
    });

    await t.test("apply_lut memanggil Graph.SetLUT", async () => {
      const run = await runBridge({
        op: "apply_lut",
        lut_path: "/luts/x.cube",
        node_index: 2,
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: true,
        lut_path: "/luts/x.cube",
        node_index: 2,
        clip_name: "Clip A",
      });
      const call = run.calls.find((entry) => entry.call === "Graph.SetLUT");
      assert.deepEqual(call.args, [2, "/luts/x.cube"]);
    });

    await t.test("apply_lut tanpa clip di playhead memberi error", async () => {
      const run = await runBridge(
        { op: "apply_lut", lut_path: "/luts/x.cube", node_index: 1 },
        { RESOLVE_TEST_NO_CLIP: "1" },
      );
      assert.equal(run.status, 1);
      assert.match(run.error(), /playhead/);
    });

    await t.test("set_render_job: format/codec, settings, lalu AddRenderJob", async () => {
      const run = await runBridge({
        op: "set_render_job",
        format: "mp4",
        codec: "H.264",
        settings: { TargetDir: "/out", CustomName: "render" },
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        job_id: "job-1",
        format: "mp4",
        codec: "H.264",
        settings: { TargetDir: "/out", CustomName: "render" },
      });
      assert.deepEqual(
        run.calls.slice(1).map((call) => call.call),
        [
          "Project.SetCurrentRenderFormatAndCodec",
          "Project.SetRenderSettings",
          "Project.AddRenderJob",
        ],
      );
      assert.deepEqual(run.calls[1].args, ["mp4", "H.264"]);
      assert.deepEqual(run.calls[2].args, [{ TargetDir: "/out", CustomName: "render" }]);
    });

    await t.test("set_render_job tanpa settings tidak memanggil SetRenderSettings", async () => {
      const run = await runBridge({ op: "set_render_job", format: "mov", codec: "ProRes422HQ" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        job_id: "job-1",
        format: "mov",
        codec: "ProRes422HQ",
        settings: {},
      });
      assert.deepEqual(
        run.calls.slice(1).map((call) => call.call),
        ["Project.SetCurrentRenderFormatAndCodec", "Project.AddRenderJob"],
      );
    });

    await t.test("start_render meneruskan job id atau memanggil tanpa argumen", async () => {
      const withIds = await runBridge({ op: "start_render", job_ids: ["job-1", "job-2"] });
      assert.equal(withIds.status, 0, withIds.stderr);
      assert.deepEqual(withIds.json(), { ok: true, job_ids: ["job-1", "job-2"] });
      const startWithIds = withIds.calls.find((call) => call.call === "Project.StartRendering");
      assert.deepEqual(startWithIds.args, [["job-1", "job-2"]]);

      const all = await runBridge({ op: "start_render", job_ids: [] });
      assert.deepEqual(all.json(), { ok: true, job_ids: [] });
      const startAll = all.calls.find((call) => call.call === "Project.StartRendering");
      assert.deepEqual(startAll.args, []);
    });

    await t.test("Resolve tidak berjalan memberi error jelas", async () => {
      const run = await runBridge({ op: "list_projects" }, { RESOLVE_TEST_NO_RESOLVE: "1" });
      assert.equal(run.status, 1);
      assert.match(run.error(), /DaVinci Resolve tidak berjalan/);
    });

    await t.test("operasi tak dikenal ditolak", async () => {
      const run = await runBridge({ op: "quit_resolve" });
      assert.equal(run.status, 1);
      assert.match(run.error(), /tidak dikenal/);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
