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

    def ApplyGradeFromDRX(self, path, grade_mode):
        _log("Graph.ApplyGradeFromDRX", path, grade_mode)
        return True

    def ResetAllGrades(self):
        _log("Graph.ResetAllGrades")
        return True


class TimelineItem:
    def __init__(self, name, media_pool_item_id):
        self._name = name
        self._media_pool_item_id = media_pool_item_id

    def GetUniqueId(self):
        return "tl-" + self._media_pool_item_id

    def GetName(self):
        return self._name

    def GetStart(self, subframe_precision=False):
        _log("TimelineItem.GetStart", subframe_precision)
        return getattr(self, "_start", 0)

    def GetEnd(self, subframe_precision=False):
        _log("TimelineItem.GetEnd", subframe_precision)
        return getattr(self, "_end", 48)

    def GetDuration(self, subframe_precision=False):
        _log("TimelineItem.GetDuration", subframe_precision)
        return getattr(self, "_end", 48) - getattr(self, "_start", 0)

    def GetTrackTypeAndIndex(self):
        return ("video", 1)

    def GetMediaPoolItem(self):
        return MediaPoolItem(self._media_pool_item_id, self._name, "/tmp/clip.mp4")

    def GetProperty(self, prop):
        _log("TimelineItem.GetProperty", prop)
        if prop == "Enabled":
            return True
        return None

    def GetNodeGraph(self):
        return Graph()

    def SetCDL(self, cdl):
        _log("TimelineItem.SetCDL", cdl)
        return True

    def CopyGrades(self, targets):
        _log("TimelineItem.CopyGrades", [target.GetUniqueId() for target in targets])
        return True

    def SetStart(self, frame):
        _log("TimelineItem.SetStart", frame)
        self._start = frame

    def SetEnd(self, frame):
        _log("TimelineItem.SetEnd", frame)
        self._end = frame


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

    if os.environ.get("RESOLVE_TEST_NO_TIMELINE_IMPORT_API") != "1":
        def ImportTimelineFromFile(self, path, options=None):
            _log("MediaPool.ImportTimelineFromFile", path, options)
            if os.environ.get("RESOLVE_TEST_TIMELINE_IMPORT_RAISE") == "1":
                raise RuntimeError("format tidak didukung")
            if os.environ.get("RESOLVE_TEST_TIMELINE_IMPORT_NONE") == "1":
                return None
            name = (options or {}).get("timelineName") or "Imported Timeline"
            return Timeline(name)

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
    def __init__(self, name="Timeline"):
        self._name = name

    def GetName(self):
        return self._name

    if os.environ.get("RESOLVE_TEST_NO_INSPECT") != "1":
        def GetTrackCount(self, track_type):
            _log("Timeline.GetTrackCount", track_type)
            if track_type == "video":
                return 1
            return 0

        def GetItemsInTrack(self, track_type, track_index):
            _log("Timeline.GetItemsInTrack", track_type, track_index)
            if track_type == "video" and track_index == 1:
                return [TimelineItem("Clip A", "mp-1")]
            return []


    def MoveClips(self, items, track_index, record_frame):
        _log("Timeline.MoveClips", [i.GetUniqueId() for i in items], track_index, record_frame)
        return True

    def SplitClip(self, item, frame):
        _log("Timeline.SplitClip", item.GetUniqueId(), frame)
        return TimelineItem("Clip A split", "mp-1")

    def DeleteClips(self, items):
        _log("Timeline.DeleteClips", [i.GetUniqueId() for i in items])
        return True

    def GetCurrentVideoItem(self):
        if os.environ.get("RESOLVE_TEST_NO_CLIP") == "1":
            return None
        return TimelineItem("Clip A", "mp-1")


class Project:
    def GetMediaPool(self):
        return MediaPool()

    def GetName(self):
        _log("Project.GetName")
        return "Project A"

    def GetCurrentTimeline(self):
        return Timeline("Main Timeline")

    def GetTimelineCount(self):
        _log("Project.GetTimelineCount")
        if os.environ.get("RESOLVE_TEST_NO_TIMELINES") == "1":
            return 0
        return 2

    def GetTimelineByIndex(self, index):
        timelines = [None, Timeline("Main Timeline"), Timeline("Secondary")]
        if index < 1 or index >= len(timelines):
            return None
        return timelines[index]

    def SetCurrentTimeline(self, timeline):
        _log("Project.SetCurrentTimeline", timeline.GetName() if hasattr(timeline, "GetName") else None)
        if os.environ.get("RESOLVE_TEST_REJECT_SET_TIMELINE") == "1":
            return False
        return True

    if os.environ.get("RESOLVE_TEST_NO_CREATE_TIMELINE") != "1":
        def CreateTimeline(self, name):
            _log("Project.CreateTimeline", name)
            if os.environ.get("RESOLVE_TEST_CREATE_TIMELINE_NONE") == "1":
                return None
            if os.environ.get("RESOLVE_TEST_CREATE_TIMELINE_FAIL") == "1":
                raise RuntimeError("CreateTimeline gagal")
            return Timeline(name)

        def DeleteTimeline(self, timeline):
            _log("Project.DeleteTimeline", timeline.GetName() if hasattr(timeline, "GetName") else None)
            return True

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

    if os.environ.get("RESOLVE_TEST_NO_RENDER_LIST") != "1":
        def GetRenderJobList(self):
            _log("Project.GetRenderJobList")
            if os.environ.get("RESOLVE_TEST_RENDER_LIST_RAISE") == "1":
                raise RuntimeError("queue tidak bisa dibaca")
            return [{"JobId": "job-1"}]

    def GetRenderJobStatus(self, job_id):
        _log("Project.GetRenderJobStatus", job_id)
        if job_id == "missing":
            return "Job not found"
        return {
            "JobId": job_id,
            "JobStatus": "Complete",
            "CompletionPercentage": 100.0,
            "EstimatedTimeRemainingInMs": 0,
            "TimeTakenToRenderInMs": 1234,
            "Error": None,
        }

    def StopRendering(self):
        _log("Project.StopRendering")
        mode = os.environ.get("RESOLVE_TEST_STOP_RENDERING", "true")
        if mode == "false":
            return False
        if mode == "raise":
            raise RuntimeError("StopRendering gagal")
        return True


class ProjectManager:
    def GetProjectListInCurrentFolder(self):
        _log("ProjectManager.GetProjectListInCurrentFolder")
        return ["Project A", "Project B"]

    def GetCurrentProject(self):
        _log("ProjectManager.GetCurrentProject")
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

    await t.test("import_timeline memanggil ImportTimelineFromFile dengan importOptions", async () => {
      const run = await runBridge({
        op: "import_timeline",
        path: "/timelines/cut.fcpxml",
        timeline_name: "Cut",
        import_source_clips: false,
        source_clips_path: "/media",
        interlace_processing: true,
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), { ok: true, name: "Cut" });
      const call = run.calls.find(
        (entry) => entry.call === "MediaPool.ImportTimelineFromFile",
      );
      assert.deepEqual(call.args, [
        "/timelines/cut.fcpxml",
        {
          timelineName: "Cut",
          importSourceClips: false,
          sourceClipsPath: "/media",
          interlaceProcessing: true,
        },
      ]);
    });

    await t.test("import_timeline tanpa opsi mengirim objek kosong", async () => {
      const run = await runBridge({ op: "import_timeline", path: "/timelines/cut.otio" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), { ok: true, name: "Imported Timeline" });
      const call = run.calls.find(
        (entry) => entry.call === "MediaPool.ImportTimelineFromFile",
      );
      assert.deepEqual(call.args, ["/timelines/cut.otio", {}]);
    });

    await t.test("import_timeline tanpa timeline hasil memakai timeline_import_failed", async () => {
      const run = await runBridge(
        { op: "import_timeline", path: "/timelines/rusak.fcpxml" },
        { RESOLVE_TEST_TIMELINE_IMPORT_NONE: "1" },
      );
      assert.notEqual(run.status, 0);
      assert.equal(JSON.parse(run.stderr).code, "resolve.timeline_import_failed");
      assert.match(run.error(), /AAF\/EDL\/XML\/FCPXML\/OTIO/);
    });

    await t.test("import_timeline exception memakai timeline_import_failed", async () => {
      const run = await runBridge(
        { op: "import_timeline", path: "/timelines/rusak.fcpxml" },
        { RESOLVE_TEST_TIMELINE_IMPORT_RAISE: "1" },
      );
      assert.notEqual(run.status, 0);
      assert.equal(JSON.parse(run.stderr).code, "resolve.timeline_import_failed");
      assert.match(run.error(), /format tidak didukung/);
    });

    await t.test("import_timeline tanpa API memakai unsupported_api", async () => {
      const run = await runBridge(
        { op: "import_timeline", path: "/timelines/cut.fcpxml" },
        { RESOLVE_TEST_NO_TIMELINE_IMPORT_API: "1" },
      );
      assert.notEqual(run.status, 0);
      assert.equal(JSON.parse(run.stderr).code, "resolve.unsupported_api");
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

    await t.test("set_cdl memanggil TimelineItem.SetCDL", async () => {
      const run = await runBridge({
        op: "set_cdl",
        node_index: 2,
        slope: "0.5 0.4 0.2",
        offset: "0.1 0.1 0.1",
        power: "1 1 1",
        saturation: "0.8",
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: true,
        node_index: 2,
        clip_name: "Clip A",
      });
      const call = run.calls.find((entry) => entry.call === "TimelineItem.SetCDL");
      assert.equal(call.args[0].NodeIndex, "2");
      assert.equal(call.args[0].Slope, "0.5 0.4 0.2");
    });

    await t.test("apply_grade_from_drx memanggil Graph.ApplyGradeFromDRX", async () => {
      const run = await runBridge({
        op: "apply_grade_from_drx",
        path: "/grades/look.drx",
        grade_mode: 1,
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: true,
        path: "/grades/look.drx",
        grade_mode: 1,
        clip_name: "Clip A",
      });
      const call = run.calls.find((entry) => entry.call === "Graph.ApplyGradeFromDRX");
      assert.deepEqual(call.args, ["/grades/look.drx", 1]);
    });

    await t.test("copy_grades memanggil TimelineItem.CopyGrades", async () => {
      const run = await runBridge({
        op: "copy_grades",
        target_item_ids: ["tl-mp-1"],
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: true,
        source_clip_name: "Clip A",
        target_count: 1,
      });
      const call = run.calls.find((entry) => entry.call === "TimelineItem.CopyGrades");
      assert.deepEqual(call.args, [["tl-mp-1"]]);
    });

    await t.test("reset_grades memanggil Graph.ResetAllGrades", async () => {
      const run = await runBridge({ op: "reset_grades" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: true,
        clip_name: "Clip A",
      });
      const call = run.calls.find((entry) => entry.call === "Graph.ResetAllGrades");
      assert.deepEqual(call.args, []);
    });

    await t.test("probe_color_capabilities mengembalikan no_probe tanpa clip disposable", async () => {
      const run = await runBridge(
        { op: "probe_color_capabilities" },
        { RESOLVE_TEST_NO_CREATE_TIMELINE: "1" },
      );
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: false,
        set_cdl: null,
        apply_grade_from_drx: null,
        reset_grades: null,
      });
      assert.equal(
        run.calls.some((entry) => entry.call === "TimelineItem.SetCDL"),
        false,
      );
    });

    await t.test("probe_color_capabilities menandai DRX hilang dengan null", async () => {
      const missingDrx = join(dir, "missing-color-capability.drx");
      const run = await runBridge({
        op: "probe_color_capabilities",
        path: missingDrx,
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: true,
        set_cdl: true,
        apply_grade_from_drx: null,
        reset_grades: true,
      });
      assert.equal(
        run.calls.some((entry) => entry.call === "Graph.ApplyGradeFromDRX"),
        false,
      );
    });

    await t.test("probe_color_capabilities menandai DRX tersedia dengan true", async () => {
      const drxPath = join(dir, "color-capability.drx");
      await writeFile(drxPath, "grade");
      const run = await runBridge({
        op: "probe_color_capabilities",
        path: drxPath,
      });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        ok: true,
        set_cdl: true,
        apply_grade_from_drx: true,
        reset_grades: true,
      });
      const call = run.calls.find((entry) => entry.call === "Graph.ApplyGradeFromDRX");
      assert.deepEqual(call.args, [drxPath, 0]);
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
        run.calls.slice(2).map((call) => call.call),
        [
          "Project.SetCurrentRenderFormatAndCodec",
          "Project.SetRenderSettings",
          "Project.AddRenderJob",
        ],
      );
      assert.deepEqual(run.calls[2].args, ["mp4", "H.264"]);
      assert.deepEqual(run.calls[3].args, [{ TargetDir: "/out", CustomName: "render" }]);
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
        run.calls.slice(2).map((call) => call.call),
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

    await t.test("get_current_project mengembalikan nama project", async () => {
      const run = await runBridge({ op: "get_current_project" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), { name: "Project A" });
      assert.deepEqual(
        run.calls.map((call) => call.call),
        ["scriptapp", "ProjectManager.GetCurrentProject", "Project.GetName"],
      );
    });

    await t.test("list_timelines mengembalikan index 1-based + nama + count", async () => {
      const run = await runBridge({ op: "list_timelines" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), {
        timelines: [
          { index: 1, name: "Main Timeline" },
          { index: 2, name: "Secondary" },
        ],
        count: 2,
      });
      const calls = run.calls.map((call) => call.call);
      assert.ok(calls.includes("Project.GetTimelineCount"));
    });

    await t.test("list_timelines tanpa timeline mengembalikan list kosong", async () => {
      const run = await runBridge({ op: "list_timelines" }, { RESOLVE_TEST_NO_TIMELINES: "1" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), { timelines: [], count: 0 });
    });

    await t.test("set_current_timeline by index memanggil SetCurrentTimeline", async () => {
      const run = await runBridge({ op: "set_current_timeline", index: 2 });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), { ok: true, name: "Secondary" });
      const call = run.calls.find((entry) => entry.call === "Project.SetCurrentTimeline");
      assert.ok(call);
      assert.deepEqual(call.args, ["Secondary"]);
    });

    await t.test("set_current_timeline by name mencari timeline yang cocok", async () => {
      const run = await runBridge({ op: "set_current_timeline", name: "Main Timeline" });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(run.json(), { ok: true, name: "Main Timeline" });
    });

    await t.test("set_current_timeline index tak valid memberi error", async () => {
      const run = await runBridge({ op: "set_current_timeline", index: 99 });
      assert.equal(run.status, 1);
      assert.match(run.error(), /tidak ditemukan/i);
    });

    await t.test("set_current_timeline name tak cocok memberi error", async () => {
      const run = await runBridge({ op: "set_current_timeline", name: "Tidak Ada" });
      assert.equal(run.status, 1);
      assert.match(run.error(), /tidak ditemukan/i);
    });

    await t.test("set_current_timeline tanpa index/name memberi error", async () => {
      const run = await runBridge({ op: "set_current_timeline" });
      assert.equal(run.status, 1);
      assert.match(run.error(), /wajib diisi/);
    });

    await t.test("set_current_timeline ditolak Resolve memberi error", async () => {
      const run = await runBridge(
        { op: "set_current_timeline", index: 1 },
        { RESOLVE_TEST_REJECT_SET_TIMELINE: "1" },
      );
      assert.equal(run.status, 1);
      assert.match(run.error(), /ditolak/);
    });

    await t.test("delete_timeline_item memanggil DeleteClips", async () => {
      const run = await runBridge({ op: "delete_timeline_item", item_id: "tl-mp-1" });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.json().ok, true);
      const call = run.calls.find((entry) => entry.call === "Timeline.DeleteClips");
      assert.ok(call);
      assert.deepEqual(call.args, [["tl-mp-1"]]);
    });

    await t.test("delete_timeline_item dry_run tidak memanggil DeleteClips", async () => {
      const run = await runBridge({ op: "delete_timeline_item", item_id: "tl-mp-1", dry_run: true });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.json().dry_run, true);
      const call = run.calls.find((entry) => entry.call === "Timeline.DeleteClips");
      assert.equal(call, undefined);
    });

    await t.test("get_render_status memanggil GetRenderJobStatus", async () => {
      const run = await runBridge({ op: "get_render_status", job_ids: ["job-1"] });
      assert.equal(run.status, 0, run.stderr);
      const payload = run.json();
      assert.equal(payload.ok, true);
      assert.deepEqual(payload.errors, []);
      assert.equal(payload.count, 1);
      assert.equal(payload.jobs[0].job_id, "job-1");
      assert.equal(payload.jobs[0].status, "Complete");
      const call = run.calls.find((entry) => entry.call === "Project.GetRenderJobStatus");
      assert.ok(call);
    });

    await t.test("get_render_status tanpa job_ids memakai GetRenderJobList", async () => {
      const run = await runBridge({ op: "get_render_status" });
      assert.equal(run.status, 0, run.stderr);
      const payload = run.json();
      assert.equal(payload.ok, true);
      assert.deepEqual(payload.errors, []);
      assert.equal(payload.count, 1);
      const listCall = run.calls.find((entry) => entry.call === "Project.GetRenderJobList");
      assert.ok(listCall);
    });

    await t.test("get_render_status gagal membaca daftar job memakai render_failed", async () => {
      const run = await runBridge(
        { op: "get_render_status" },
        { RESOLVE_TEST_RENDER_LIST_RAISE: "1" },
      );
      assert.notEqual(run.status, 0);
      assert.equal(JSON.parse(run.stderr).code, "resolve.render_failed");
    });

    await t.test("get_render_status tanpa GetRenderJobList memakai unsupported_api", async () => {
      const run = await runBridge(
        { op: "get_render_status" },
        { RESOLVE_TEST_NO_RENDER_LIST: "1" },
      );
      assert.notEqual(run.status, 0);
      assert.equal(JSON.parse(run.stderr).code, "resolve.unsupported_api");
    });

    await t.test("get_render_status job tak ditemukan mengembalikan error string", async () => {
      const run = await runBridge({ op: "get_render_status", job_ids: ["missing"] });
      assert.equal(run.status, 0, run.stderr);
      const payload = run.json();
      assert.equal(payload.ok, false);
      assert.equal(payload.jobs[0].status, "Error");
      assert.match(payload.jobs[0].error, /Job not found/);
      assert.deepEqual(payload.errors, [{ job_id: "missing", error: "Job not found" }]);
    });

    await t.test("get_render_status partial failure tidak mengembalikan ok true", async () => {
      const run = await runBridge({ op: "get_render_status", job_ids: ["job-1", "missing"] });
      assert.equal(run.status, 0, run.stderr);
      const payload = run.json();
      assert.equal(payload.ok, false);
      assert.equal(payload.count, 2);
      assert.equal(payload.jobs[0].status, "Complete");
      assert.deepEqual(payload.errors, [{ job_id: "missing", error: "Job not found" }]);
    });

    await t.test("cancel_render mengembalikan stopped dari StopRendering", async () => {
      const started = await runBridge({ op: "cancel_render" });
      assert.equal(started.status, 0, started.stderr);
      assert.equal(started.json().stopped, true);
      const call = started.calls.find((entry) => entry.call === "Project.StopRendering");
      assert.ok(call);

      const rejected = await runBridge(
        { op: "cancel_render" },
        { RESOLVE_TEST_STOP_RENDERING: "false" },
      );
      assert.equal(rejected.status, 0, rejected.stderr);
      assert.equal(rejected.json().stopped, false);
    });

    await t.test("cancel_render gagal memakai kode render_failed", async () => {
      const run = await runBridge(
        { op: "cancel_render" },
        { RESOLVE_TEST_STOP_RENDERING: "raise" },
      );
      assert.notEqual(run.status, 0);
      assert.equal(JSON.parse(run.stderr).code, "resolve.render_failed");
    });

    await t.test("list_timeline_items mengembalikan item", async () => {
      const run = await runBridge({ op: "list_timeline_items" });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.json().count, 1);
      assert.equal(run.json().items[0].item_id, "tl-mp-1");
      const call = run.calls.find((entry) => entry.call === "Timeline.GetItemsInTrack");
      assert.ok(call);
    });

    await t.test("list_timeline_items filter track_type", async () => {
      const run = await runBridge({ op: "list_timeline_items", track_type: "video", track_index: 1 });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.json().count, 1);
    });

    await t.test("get_timeline_item mengembalikan detail", async () => {
      const run = await runBridge({ op: "get_timeline_item", item_id: "tl-mp-1" });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(run.json().item.item_id, "tl-mp-1");
      assert.equal(run.json().item.name, "Clip A");
    });

    await t.test("get_timeline_item item tak ditemukan memberi error", async () => {
      const run = await runBridge({ op: "get_timeline_item", item_id: "missing" });
      assert.equal(run.status, 1);
      assert.match(run.error(), /tidak ditemukan/i);
    });

    await t.test("list_timeline_items API tidak tersedia memberi unsupported_api", async () => {
      const run = await runBridge({ op: "list_timeline_items" }, { RESOLVE_TEST_NO_INSPECT: "1" });
      assert.equal(run.status, 1);
      assert.match(run.stderr, /unsupported_api|tidak mendukung/i);
    });

    await t.test("get_timeline_item API tidak tersedia memberi unsupported_api", async () => {
      const run = await runBridge({ op: "get_timeline_item", item_id: "tl-mp-1" }, { RESOLVE_TEST_NO_INSPECT: "1" });
      assert.equal(run.status, 1);
      assert.match(run.stderr, /unsupported_api|tidak mendukung/i);
    });

    await t.test("delete_timeline_item item tak ditemukan memberi error", async () => {
      const run = await runBridge({ op: "delete_timeline_item", item_id: "missing" });
      assert.equal(run.status, 1);
      assert.match(run.error(), /tidak ditemukan/i);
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
