#!/usr/bin/env python3
"""
Bridge JSON untuk DaVinci Resolve.

Dipanggil oleh `resolve-bridge.ts` sebagai proses terpisah: satu objek JSON di
stdin, satu objek JSON di stdout. Error ditulis ke stderr dengan exit code 1
sebagai `{"error": "...", "code": "resolve.<...>"}`; kode itu sama dengan
`RESOLVE_ERROR_CODES` di `src/errors.ts`, jadi bridge cukup meneruskannya.

Semua pemanggilan API di bawah diverifikasi terhadap `fusionscript.pyi`
(fusionscript-stubs) dan README Resolve Scripting API:

  DaVinciResolveScript.scriptapp("Resolve")
  ProjectManager.GetProjectListInCurrentFolder() -> List[str]
  ProjectManager.GetCurrentProject() -> Project
  Project.GetMediaPool() -> MediaPool
  Project.GetCurrentTimeline() -> Timeline
  MediaPool.ImportMedia(items: List[str]) -> List[MediaPoolItem]
  MediaPool.AppendToTimeline(clipInfo: List[MediaPoolClipInfo]) -> List[TimelineItem]
    clipInfo: mediaPoolItem, startFrame, endFrame, mediaType?, trackIndex,
              recordFrame
  MediaPool.ImportTimelineFromFile(filePath, importOptions) -> Timeline
    importOptions: timelineName?, importSourceClips?, sourceClipsPath?,
                   sourceClipsFolders?, interlaceProcessing?
  MediaPool.GetRootFolder() -> Folder
  Folder.GetClipList() -> List[MediaPoolItem]
  Folder.GetSubFolderList() -> List[Folder]
  MediaPoolItem.GetUniqueId()/GetName()/GetMediaId()/GetClipProperty("File Path")
  Timeline.GetCurrentVideoItem() -> TimelineItem
  TimelineItem.GetNodeGraph() -> Graph; Graph.SetLUT(nodeIndex, lutPath) -> bool
  TimelineItem.GetStart(subframe_precision)/GetEnd(subframe_precision) -> int
  TimelineItem.GetTrackTypeAndIndex() -> (trackType, trackIndex)
  Project.SetCurrentRenderFormatAndCodec(format, codec) -> bool
  Project.SetRenderSettings(settings: dict) -> bool
  Project.AddRenderJob() -> str
  Project.StartRendering([jobIds]) -> bool

Memuat modul: `DaVinciResolveScript` dicari dulu di `PYTHONPATH`. Bila tidak
ada, bridge menambahkan folder `Modules` bawaan instalasi Resolve
(`RESOLVE_SCRIPT_API` bila diisi, selain itu path default per OS) dan mengisi
`RESOLVE_SCRIPT_LIB` bila belum ada. Resolve harus berjalan agar
`scriptapp("Resolve")` mengembalikan objek.
"""

import json
import os
import sys


class BridgeError(Exception):
    """Kesalahan yang aman ditampilkan apa adanya ke pemanggil MCP."""

    def __init__(self, message, code):
        super().__init__(message)
        self.code = code


def _platform_defaults():
    """(RESOLVE_SCRIPT_API, RESOLVE_SCRIPT_LIB) default per OS."""
    if sys.platform == "darwin":
        api = (
            "/Library/Application Support/Blackmagic Design/"
            "DaVinci Resolve/Developer/Scripting"
        )
        lib = (
            "/Applications/DaVinci Resolve/DaVinci Resolve.app/"
            "Contents/Libraries/Fusion/fusionscript.so"
        )
    elif sys.platform == "win32":
        program_data = os.environ.get("PROGRAMDATA", r"C:\ProgramData")
        program_files = os.environ.get("PROGRAMFILES", r"C:\Program Files")
        api = os.path.join(
            program_data,
            "Blackmagic Design",
            "DaVinci Resolve",
            "Support",
            "Developer",
            "Scripting",
        )
        lib = os.path.join(
            program_files, "Blackmagic Design", "DaVinci Resolve", "fusionscript.dll"
        )
    else:
        api = "/opt/resolve/Developer/Scripting"
        lib = "/opt/resolve/libs/Fusion/fusionscript.so"
    return api, lib


def _import_api():
    """Impor DaVinciResolveScript, menambahkan lokasi API bawaan bila perlu."""
    try:
        import DaVinciResolveScript as dvr_script

        return dvr_script
    except ImportError:
        pass

    api = os.environ.get("RESOLVE_SCRIPT_API") or _platform_defaults()[0]
    modules = os.path.join(api, "Modules")
    if modules not in sys.path:
        sys.path.insert(0, modules)
    if not os.environ.get("RESOLVE_SCRIPT_LIB"):
        os.environ["RESOLVE_SCRIPT_LIB"] = _platform_defaults()[1]

    try:
        import DaVinciResolveScript as dvr_script
    except ImportError as exc:
        raise BridgeError(
            "Modul DaVinciResolveScript tidak bisa diimpor (%s). Isi "
            "PYTHONPATH dengan $RESOLVE_SCRIPT_API/Modules atau set "
            "RESOLVE_SCRIPT_API (lihat README Resolve Scripting API)." % exc,
            "resolve.module_missing",
        )
    return dvr_script


_resolve_cache = None


def _resolve():
    global _resolve_cache
    if _resolve_cache is None:
        resolve = _import_api().scriptapp("Resolve")
        if resolve is None:
            raise BridgeError(
                'DaVinci Resolve tidak berjalan: scriptapp("Resolve") '
                "mengembalikan None. Jalankan Resolve (boleh dengan -nogui) "
                "lalu coba lagi.",
                "resolve.not_running",
            )
        _resolve_cache = resolve
    return _resolve_cache


def _project():
    project = _resolve().GetProjectManager().GetCurrentProject()
    if project is None:
        raise BridgeError(
            "Tidak ada project yang terbuka di DaVinci Resolve.",
            "resolve.project_not_open",
        )
    return project


def _list_projects(request):
    projects = _resolve().GetProjectManager().GetProjectListInCurrentFolder()
    return list(projects or [])


def _import_media(request):
    paths = [str(path) for path in (request.get("paths") or [])]
    if not paths:
        raise BridgeError("paths tidak boleh kosong.", "resolve.invalid_request")

    items = _project().GetMediaPool().ImportMedia(paths)
    if not items:
        raise BridgeError(
            "MediaPool.ImportMedia tidak mengembalikan MediaPoolItem untuk: %s"
            % ", ".join(paths),
            "resolve.import_failed",
        )

    return [
        {
            "media_pool_item_id": str(item.GetUniqueId()),
            "name": str(item.GetName()),
            "media_id": str(item.GetMediaId()),
            "path": str(item.GetClipProperty("File Path") or ""),
        }
        for item in items
    ]


_CLIP_INFO_KEYS = (
    ("start_frame", "startFrame"),
    ("end_frame", "endFrame"),
    ("track_index", "trackIndex"),
    ("record_frame", "recordFrame"),
    ("media_type", "mediaType"),
)


def _clip_info(spec, item):
    info = {"mediaPoolItem": item}
    for wire_key, api_key in _CLIP_INFO_KEYS:
        value = spec.get(wire_key)
        if value is not None:
            info[api_key] = value
    return info


def _iter_folder_items(folder):
    """Item di satu folder beserta seluruh subfoldernya (depth-first)."""
    if folder is None:
        return
    for item in folder.GetClipList() or []:
        yield item
    for subfolder in folder.GetSubFolderList() or []:
        yield from _iter_folder_items(subfolder)


def _media_pool_items_by_id(media_pool):
    """Semua MediaPoolItem di Media Pool, termasuk folder aktif dan subfolder.

    ImportMedia menaruh item di folder yang sedang aktif, yang tidak selalu
    root, sedangkan AppendToTimeline butuh objek item (bukan ID). Media Pool
    adalah satu pohon folder, jadi menelusuri root sudah mencakup folder aktif.
    """
    return {
        str(item.GetUniqueId()): item
        for item in _iter_folder_items(media_pool.GetRootFolder())
    }


def _append_to_timeline(request):
    specs = request.get("clips") or []
    if not specs:
        raise BridgeError("clips tidak boleh kosong.", "resolve.invalid_request")

    media_pool = _project().GetMediaPool()
    items_by_id = _media_pool_items_by_id(media_pool)

    clip_infos = []
    for spec in specs:
        item_id = str(spec.get("media_pool_item_id") or "")
        item = items_by_id.get(item_id)
        if item is None:
            raise BridgeError(
                "MediaPoolItem %r tidak ada di Media Pool project aktif "
                "(import dulu lewat resolve_import_media)." % item_id,
                "resolve.media_item_not_found",
            )
        clip_infos.append(_clip_info(spec, item))

    appended = media_pool.AppendToTimeline(clip_infos)
    if not appended:
        raise BridgeError(
            "MediaPool.AppendToTimeline tidak mengembalikan TimelineItem.",
            "resolve.append_failed",
        )

    result = []
    for item in appended:
        track_type, track_index = item.GetTrackTypeAndIndex()
        result.append(
            {
                "timeline_item_id": str(item.GetUniqueId()),
                "name": str(item.GetName()),
                "start_frame": int(item.GetStart(False)),
                "end_frame": int(item.GetEnd(False)),
                "track_index": int(track_index),
                "media_type": "audio" if track_type == "audio" else "video",
            }
        )
    return result


def _import_timeline(request):
    path = request.get("path")
    if not path:
        raise BridgeError("path tidak boleh kosong.", "resolve.invalid_request")

    media_pool = _project().GetMediaPool()
    if media_pool is None or not hasattr(media_pool, "ImportTimelineFromFile"):
        raise BridgeError(
            "Resolve versi ini tidak mendukung "
            "MediaPool.ImportTimelineFromFile().",
            "resolve.unsupported_api",
        )

    # Key importOptions memakai camelCase; key yang tidak diisi tidak dikirim
    # supaya default Resolve (importSourceClips = True) tetap berlaku.
    options = {}
    if request.get("timeline_name") is not None:
        options["timelineName"] = str(request["timeline_name"])
    if request.get("import_source_clips") is not None:
        options["importSourceClips"] = bool(request["import_source_clips"])
    if request.get("source_clips_path") is not None:
        options["sourceClipsPath"] = str(request["source_clips_path"])
    if request.get("interlace_processing") is not None:
        options["interlaceProcessing"] = bool(request["interlace_processing"])

    try:
        timeline = media_pool.ImportTimelineFromFile(str(path), options)
    except Exception as exc:
        raise BridgeError(
            "ImportTimelineFromFile gagal untuk %r: %s" % (str(path), exc),
            "resolve.timeline_import_failed",
        )
    if timeline is None:
        raise BridgeError(
            "Resolve tidak membuat timeline dari %r. Periksa format file "
            "(AAF/EDL/XML/FCPXML/OTIO), path, dan relink media lewat "
            "source_clips_path." % str(path),
            "resolve.timeline_import_failed",
        )

    name = timeline.GetName() if hasattr(timeline, "GetName") else None
    return {"ok": True, "name": str(name) if name is not None else ""}


def _apply_lut(request):
    lut_path = request.get("lut_path")
    if not lut_path:
        raise BridgeError("lut_path tidak boleh kosong.", "resolve.invalid_request")
    node_index = int(request.get("node_index") or 1)

    timeline = _project().GetCurrentTimeline()
    if timeline is None:
        raise BridgeError(
            "Tidak ada timeline aktif di project.",
            "resolve.timeline_missing",
        )
    item = timeline.GetCurrentVideoItem()
    if item is None:
        raise BridgeError(
            "Tidak ada clip video di playhead; pindahkan playhead ke clip video.",
            "resolve.playhead_clip_missing",
        )
    graph = item.GetNodeGraph()
    if graph is None:
        raise BridgeError(
            "Clip di playhead tidak punya Node Graph.",
            "resolve.node_graph_missing",
        )

    return {
        "ok": bool(graph.SetLUT(node_index, str(lut_path))),
        "lut_path": str(lut_path),
        "node_index": node_index,
        "clip_name": item.GetName() or None,
    }


def _set_cdl(request):
    node_index = int(request.get("node_index") or 1)
    slope = request.get("slope")
    offset = request.get("offset")
    power = request.get("power")
    saturation = request.get("saturation")

    timeline = _project().GetCurrentTimeline()
    if timeline is None:
        raise BridgeError(
            "Tidak ada timeline aktif di project.",
            "resolve.timeline_missing",
        )
    item = timeline.GetCurrentVideoItem()
    if item is None:
        raise BridgeError(
            "Tidak ada clip video di playhead; pindahkan playhead ke clip video.",
            "resolve.playhead_clip_missing",
        )

    cdl = {"NodeIndex": str(node_index)}
    if slope is not None:
        cdl["Slope"] = str(slope)
    if offset is not None:
        cdl["Offset"] = str(offset)
    if power is not None:
        cdl["Power"] = str(power)
    if saturation is not None:
        cdl["Saturation"] = str(saturation)
    if len(cdl) == 1:
        raise BridgeError(
            "Minimal satu dari slope, offset, power, atau saturation harus diisi.",
            "resolve.invalid_request",
        )

    result = item.SetCDL(cdl)
    if result is None:
        raise BridgeError(
            "TimelineItem.SetCDL mengembalikan %r pada Resolve ini; API "
            "tidak dapat diverifikasi/diterapkan lewat external scripting "
            "(kemungkinan membutuhkan Color page aktif atau konteks in-app)."
            % (result,),
            "resolve.unsupported_api",
        )

    return {
        "ok": bool(result),
        "node_index": node_index,
        "clip_name": item.GetName() or None,
    }


def _apply_grade_from_drx(request):
    path = request.get("path")
    if not path:
        raise BridgeError("path tidak boleh kosong.", "resolve.invalid_request")
    grade_mode = int(request.get("grade_mode") or 0)
    if grade_mode not in (0, 1, 2):
        raise BridgeError("grade_mode harus 0, 1, atau 2.", "resolve.invalid_request")

    timeline = _project().GetCurrentTimeline()
    if timeline is None:
        raise BridgeError(
            "Tidak ada timeline aktif di project.",
            "resolve.timeline_missing",
        )
    item = timeline.GetCurrentVideoItem()
    if item is None:
        raise BridgeError(
            "Tidak ada clip video di playhead; pindahkan playhead ke clip video.",
            "resolve.playhead_clip_missing",
        )
    graph = item.GetNodeGraph()
    if graph is None:
        raise BridgeError(
            "Clip di playhead tidak punya Node Graph.",
            "resolve.node_graph_missing",
        )

    result = graph.ApplyGradeFromDRX(str(path), grade_mode)
    if result is None:
        raise BridgeError(
            "Graph.ApplyGradeFromDRX mengembalikan %r pada Resolve ini; API "
            "tidak dapat diverifikasi/diterapkan lewat external scripting "
            "(ApplyGradeFromDRX hanya berfungsi di Color page aktif)."
            % (result,),
            "resolve.unsupported_api",
        )

    return {
        "ok": bool(result),
        "path": str(path),
        "grade_mode": grade_mode,
        "clip_name": item.GetName() or None,
    }


def _copy_grades(request):
    target_ids = request.get("target_item_ids") or []
    if not isinstance(target_ids, list) or not target_ids:
        raise BridgeError(
            "target_item_ids harus berupa array id yang tidak kosong.",
            "resolve.invalid_request",
        )

    timeline = _project().GetCurrentTimeline()
    if timeline is None:
        raise BridgeError(
            "Tidak ada timeline aktif di project.",
            "resolve.timeline_missing",
        )
    source = timeline.GetCurrentVideoItem()
    if source is None:
        raise BridgeError(
            "Tidak ada clip video di playhead; pindahkan playhead ke clip video.",
            "resolve.playhead_clip_missing",
        )

    targets = []
    for tid in target_ids:
        found = _find_timeline_item(timeline, str(tid))
        if found is None:
            raise BridgeError(
                "Timeline item %r tidak ditemukan." % str(tid),
                "resolve.invalid_request",
            )
        targets.append(found)

    return {
        "ok": bool(source.CopyGrades(targets)),
        "source_clip_name": source.GetName() or None,
        "target_count": len(targets),
    }


def _reset_grades(request):
    timeline = _project().GetCurrentTimeline()
    if timeline is None:
        raise BridgeError(
            "Tidak ada timeline aktif di project.",
            "resolve.timeline_missing",
        )
    item = timeline.GetCurrentVideoItem()
    if item is None:
        raise BridgeError(
            "Tidak ada clip video di playhead; pindahkan playhead ke clip video.",
            "resolve.playhead_clip_missing",
        )
    graph = item.GetNodeGraph()
    if graph is None:
        raise BridgeError(
            "Clip di playhead tidak punya Node Graph.",
            "resolve.node_graph_missing",
        )

    result = graph.ResetAllGrades()
    if result is None:
        raise BridgeError(
            "Graph.ResetAllGrades mengembalikan %r pada Resolve ini; API "
            "tidak dapat diverifikasi/diterapkan lewat external scripting "
            "(ResetAllGrades hanya berfungsi di Color page aktif)."
            % (result,),
            "resolve.unsupported_api",
        )

    return {
        "ok": bool(result),
        "clip_name": item.GetName() or None,
    }


def _set_render_job(request):
    render_format = request.get("format")
    codec = request.get("codec")
    settings = request.get("settings") or {}
    if not render_format or not codec:
        raise BridgeError("format dan codec wajib diisi.", "resolve.invalid_request")

    project = _project()
    if not project.SetCurrentRenderFormatAndCodec(str(render_format), str(codec)):
        raise BridgeError(
            "SetCurrentRenderFormatAndCodec menolak format %r + codec %r."
            % (render_format, codec),
            "resolve.render_format_rejected",
        )
    if settings and not project.SetRenderSettings(settings):
        raise BridgeError(
            "SetRenderSettings menolak settings: %s" % json.dumps(settings),
            "resolve.render_settings_rejected",
        )

    job_id = project.AddRenderJob()
    if not job_id:
        raise BridgeError(
            "AddRenderJob tidak mengembalikan job id.",
            "resolve.render_job_failed",
        )

    return {
        "job_id": str(job_id),
        "format": str(render_format),
        "codec": str(codec),
        "settings": settings,
    }


def _start_render(request):
    job_ids = [str(job_id) for job_id in (request.get("job_ids") or [])]
    project = _project()
    if job_ids:
        ok = project.StartRendering(job_ids)
    else:
        ok = project.StartRendering()
    return {"ok": bool(ok), "job_ids": job_ids}


def _get_current_project(request):
    project = _project()
    name = project.GetName()
    return {"name": str(name) if name is not None else ""}


def _find_timeline(project, index=None, name=None):
    """Cari timeline berdasarkan index 1-based atau nama (cocok persis)."""
    if index is not None:
        try:
            return project.GetTimelineByIndex(int(index))
        except (TypeError, ValueError):
            raise BridgeError("index timeline harus berupa angka.", "resolve.invalid_request")
    if name:
        count = int(project.GetTimelineCount() or 0)
        for i in range(1, count + 1):
            candidate = project.GetTimelineByIndex(i)
            if candidate is not None and str(candidate.GetName()) == str(name):
                return candidate
    return None


def _collect_media_pool_items(folder, acc):
    try:
        for item in (folder.GetClipList() or []):
            try:
                acc.append({
                    "media_pool_item_id": str(item.GetUniqueId()),
                    "name": str(item.GetName() if hasattr(item, "GetName") else ""),
                    "path": str(item.GetClipProperty("File Path") if hasattr(item, "GetClipProperty") else ""),
                })
            except Exception:
                pass
    except Exception:
        pass
    try:
        for sub in (folder.GetSubFolderList() or []):
            _collect_media_pool_items(sub, acc)
    except Exception:
        pass


def _list_media_pool_items(request):
    project = _project()
    mp = project.GetMediaPool()
    root = mp.GetRootFolder() if hasattr(mp, "GetRootFolder") else None
    if root is None:
        raise BridgeError("Media Pool root tidak tersedia.", "resolve.unsupported_api")
    acc = []
    _collect_media_pool_items(root, acc)
    return {"items": acc, "count": len(acc)}


def _create_bin(request):
    name = str(request.get("name") or "").strip()
    if not name:
        raise BridgeError("name bin wajib diisi.", "resolve.invalid_request")
    project = _project()
    mp = project.GetMediaPool()
    root = mp.GetRootFolder() if hasattr(mp, "GetRootFolder") else None
    if root is None:
        raise BridgeError("Media Pool root tidak tersedia.", "resolve.unsupported_api")
    folder = None
    if hasattr(mp, "CreateSubFolder"):
        folder = mp.CreateSubFolder(root, name)
    elif hasattr(root, "CreateSubFolder"):
        folder = root.CreateSubFolder(name)
    elif hasattr(mp, "AddSubFolder"):
        folder = mp.AddSubFolder(root, name)
    if folder is False or folder is None:
        raise BridgeError("Gagal membuat bin.", "resolve.create_bin_failed")
    return {"ok": True, "name": name}


def _set_media_metadata(request):
    item_id = str(request.get("item_id") or "")
    if not item_id:
        raise BridgeError("item_id wajib diisi.", "resolve.invalid_request")
    key = str(request.get("key") or "")
    if not key:
        raise BridgeError("key metadata wajib diisi.", "resolve.invalid_request")
    value = request.get("value")
    project = _project()
    mp = project.GetMediaPool()
    root = mp.GetRootFolder() if hasattr(mp, "GetRootFolder") else None
    if root is None:
        raise BridgeError("Media Pool root tidak tersedia.", "resolve.unsupported_api")
    acc = []
    _collect_media_pool_items(root, acc)
    target = None
    # need actual item object; re-traverse to find
    def _find(folder):
        nonlocal target
        try:
            for item in (folder.GetClipList() or []):
                if str(item.GetUniqueId()) == item_id:
                    target = item
                    return True
        except Exception:
            pass
        try:
            for sub in (folder.GetSubFolderList() or []):
                if _find(sub):
                    return True
        except Exception:
            pass
        return False
    _find(root)
    if target is None:
        raise BridgeError("MediaPoolItem tidak ditemukan.", "resolve.media_item_not_found")
    if not hasattr(target, "SetClipProperty"):
        raise BridgeError("Resolve tidak mendukung SetClipProperty().", "resolve.unsupported_api")
    if not target.SetClipProperty(key, value):
        raise BridgeError("SetClipProperty ditolak Resolve.", "resolve.set_metadata_failed")
    return {"ok": True, "item_id": item_id, "key": key}


def _list_timelines(request):
    project = _project()
    count = int(project.GetTimelineCount() or 0)
    timelines = []
    for index in range(1, count + 1):
        timeline = project.GetTimelineByIndex(index)
        if timeline is None:
            continue
        name = timeline.GetName()
        timelines.append(
            {
                "index": index,
                "name": str(name) if name is not None else "",
            }
        )
    return {"timelines": timelines, "count": len(timelines)}


def _set_current_timeline(request):
    project = _project()
    index = request.get("index")
    name = request.get("name")

    if index is None and not name:
        raise BridgeError("index atau name wajib diisi.", "resolve.invalid_request")
    timeline = _find_timeline(project, index, name)
    if timeline is None:
        raise BridgeError(
            "Timeline tidak ditemukan di project aktif.",
            "resolve.timeline_not_found",
        )

    if not project.SetCurrentTimeline(timeline):
        raise BridgeError(
            "SetCurrentTimeline ditolak Resolve.",
            "resolve.set_timeline_failed",
        )

    result_name = timeline.GetName()
    return {
        "ok": True,
        "name": str(result_name) if result_name is not None else "",
    }


def _timeline_items(timeline):
    items = []
    for track_type in ("video", "audio", "subtitle"):
        try:
            count = int(timeline.GetTrackCount(track_type) or 0)
        except Exception:
            count = 0
        for index in range(1, count + 1):
            try:
                track_items = timeline.GetItemsInTrack(track_type, index) or []
            except Exception:
                track_items = []
            if isinstance(track_items, dict):
                track_items = list(track_items.values())
            for item in track_items:
                items.append(item)
    return items


def _find_timeline_item(timeline, item_id):
    for item in _timeline_items(timeline):
        try:
            if str(item.GetUniqueId()) == str(item_id):
                return item
        except Exception:
            continue
    return None


def _create_timeline(request):
    name = str(request.get("name") or "").strip()
    if not name:
        raise BridgeError("name timeline wajib diisi.", "resolve.invalid_request")
    project = _project()
    if not callable(getattr(project, "CreateTimeline", None)):
        raise BridgeError("Resolve tidak mendukung CreateTimeline().", "resolve.unsupported_api")
    timeline = project.CreateTimeline(name)
    if timeline is None:
        raise BridgeError("CreateTimeline ditolak Resolve.", "resolve.create_timeline_failed")
    result_name = timeline.GetName() if hasattr(timeline, "GetName") else name
    return {"ok": True, "name": str(result_name) if result_name is not None else name}


def _delete_timeline(request):
    project = _project()
    index = request.get("index")
    name = request.get("name")
    if index is None and not name:
        raise BridgeError("index atau name wajib diisi.", "resolve.invalid_request")
    timeline = _find_timeline(project, index, name)
    if timeline is None:
        raise BridgeError("Timeline tidak ditemukan di project aktif.", "resolve.timeline_not_found")

    if not callable(getattr(project, "DeleteTimeline", None)):
        raise BridgeError("Resolve tidak mendukung DeleteTimeline().", "resolve.unsupported_api")
    if not project.DeleteTimeline(timeline):
        raise BridgeError("DeleteTimeline ditolak Resolve.", "resolve.delete_timeline_failed")
    return {"ok": True}


def _duplicate_timeline(request):
    project = _project()
    new_name = str(request.get("new_name") or "").strip()
    if not new_name:
        raise BridgeError("new_name wajib diisi.", "resolve.invalid_request")

    index = request.get("index")
    name = request.get("name")
    if index is None and not name:
        raise BridgeError("index atau name wajib diisi.", "resolve.invalid_request")
    source = _find_timeline(project, index, name)
    if source is None:
        raise BridgeError("Timeline sumber tidak ditemukan.", "resolve.timeline_not_found")

    if not hasattr(project, "DuplicateTimeline"):
        raise BridgeError("Resolve tidak mendukung DuplicateTimeline().", "resolve.unsupported_api")
    result = project.DuplicateTimeline(source, new_name)
    if result is False or result is None:
        raise BridgeError("DuplicateTimeline ditolak Resolve.", "resolve.duplicate_timeline_failed")
    result_name = result.GetName() if hasattr(result, "GetName") else new_name
    return {"ok": True, "name": str(result_name) if result_name is not None else new_name}


def _add_track(request):
    project = _project()
    timeline = project.GetCurrentTimeline()
    if timeline is None:
        raise BridgeError("Tidak ada timeline aktif di project.", "resolve.timeline_missing")
    track_type = str(request.get("track_type") or "video")
    if track_type not in ("video", "audio", "subtitle"):
        raise BridgeError("track_type harus video/audio/subtitle.", "resolve.invalid_request")
    if not hasattr(timeline, "AddTrack"):
        raise BridgeError("Resolve tidak mendukung Timeline.AddTrack().", "resolve.unsupported_api")
    if not timeline.AddTrack(track_type):
        raise BridgeError("AddTrack ditolak Resolve.", "resolve.add_track_failed")
    return {"ok": True, "track_type": track_type}


def _delete_track(request):
    project = _project()
    timeline = project.GetCurrentTimeline()
    if timeline is None:
        raise BridgeError("Tidak ada timeline aktif di project.", "resolve.timeline_missing")
    track_type = str(request.get("track_type") or "video")
    if track_type not in ("video", "audio", "subtitle"):
        raise BridgeError("track_type harus video/audio/subtitle.", "resolve.invalid_request")
    index = request.get("track_index")
    if index is None:
        raise BridgeError("track_index wajib diisi.", "resolve.invalid_request")
    try:
        idx = int(index)
    except (TypeError, ValueError):
        raise BridgeError("track_index harus angka.", "resolve.invalid_request")
    if not hasattr(timeline, "DeleteTrack"):
        raise BridgeError("Resolve tidak mendukung Timeline.DeleteTrack().", "resolve.unsupported_api")
    if not timeline.DeleteTrack(track_type, idx):
        raise BridgeError("DeleteTrack ditolak Resolve.", "resolve.delete_track_failed")
    return {"ok": True, "track_type": track_type, "track_index": idx}


def _delete_timeline_item(request):
    item_id = str(request.get("item_id") or "")
    if not item_id:
        raise BridgeError("item_id tidak boleh kosong.", "resolve.invalid_request")
    dry_run = bool(request.get("dry_run") or False)

    project = _project()
    timeline = project.GetCurrentTimeline()
    if timeline is None:
        raise BridgeError("Tidak ada timeline aktif di project.", "resolve.timeline_missing")

    item = _find_timeline_item(timeline, item_id)
    if item is None:
        raise BridgeError(
            "TimelineItem %r tidak ditemukan di timeline aktif." % item_id,
            "resolve.timeline_item_not_found",
        )

    if dry_run:
        return {"ok": True, "item_id": item_id, "dry_run": True}

    # Snapshot best-effort sebelum mutasi: simpan daftar item timeline ke file.
    snapshot_path = None
    try:
        import json as _json
        import os as _os
        import datetime as _dt
        _items = []
        for _it in _timeline_items(timeline):
            try:
                _items.append({
                    "item_id": str(_it.GetUniqueId()),
                    "name": str(_it.GetName()),
                })
            except Exception:
                pass
        _snap = {
            "project": str(project.GetName() if hasattr(project, "GetName") else ""),
            "timeline": str(timeline.GetName() if hasattr(timeline, "GetName") else ""),
            "timestamp": _dt.datetime.now(_dt.timezone.utc).isoformat(),
            "items": _items,
        }
        _dir = _os.path.join(_os.tempdir(), "resolve-snapshots")
        _os.makedirs(_dir, exist_ok=True)
        _path = _os.path.join(_dir, "snapshot-%s.json" % _dt.datetime.now(_dt.timezone.utc).strftime("%Y%m%dT%H%M%S%f"))
        with open(_path, "w", encoding="utf-8") as _f:
            _json.dump(_snap, _f, ensure_ascii=False, indent=2)
        snapshot_path = _path
    except Exception:
        snapshot_path = None

    if not hasattr(timeline, "DeleteClips"):
        raise BridgeError(
            "Resolve versi ini tidak mendukung Timeline.DeleteClips().",
            "resolve.unsupported_api",
        )

    try:
        ok = timeline.DeleteClips([item])
    except Exception as exc:
        raise BridgeError("Delete gagal: %s" % exc, "resolve.edit_failed")
    if ok is False:
        raise BridgeError("DeleteClips ditolak Resolve.", "resolve.edit_failed")

    return {
        "ok": True,
        "item_id": item_id,
        "snapshot": {
            "project": str(project.GetName() if hasattr(project, "GetName") else ""),
            "timestamp": __import__("datetime").datetime.now(
                __import__("datetime").timezone.utc
            ).isoformat(),
        },
        "snapshot_path": snapshot_path,
    }


def _get_render_status(request):
    project = _project()
    if not hasattr(project, "GetRenderJobStatus"):
        raise BridgeError(
            "Resolve versi ini tidak mendukung Project.GetRenderJobStatus().",
            "resolve.unsupported_api",
        )

    job_ids = request.get("job_ids") or []
    if not job_ids:
        if not hasattr(project, "GetRenderJobList"):
            raise BridgeError(
                "Resolve versi ini tidak mendukung Project.GetRenderJobList().",
                "resolve.unsupported_api",
            )
        try:
            listed = project.GetRenderJobList() or []
        except Exception as exc:
            raise BridgeError("GetRenderJobList gagal: %s" % exc, "resolve.render_failed")
        if isinstance(listed, dict):
            listed = list(listed.values())
        for entry in listed:
            if isinstance(entry, dict):
                jid = entry.get("JobId") or entry.get("JobID") or entry.get("id")
                if jid is not None and str(jid) not in job_ids:
                    job_ids.append(str(jid))

    jobs = []
    errors = []
    for jid in job_ids:
        try:
            result = project.GetRenderJobStatus(str(jid))
        except Exception as exc:
            result = str(exc)
        if isinstance(result, str):
            jobs.append({
                "job_id": str(jid),
                "status": "Error",
                "error": result,
            })
            errors.append({"job_id": str(jid), "error": result})
        elif isinstance(result, dict):
            job_id = str(result.get("JobId") or result.get("JobID") or jid)
            error = result.get("Error")
            job = {
                "job_id": job_id,
                "status": str(result.get("JobStatus") or result.get("Status") or ""),
                "completion_percentage": result.get("CompletionPercentage"),
                "estimated_time_remaining_ms": result.get("EstimatedTimeRemainingInMs"),
                "time_taken_ms": result.get("TimeTakenToRenderInMs"),
            }
            if error:
                job["error"] = str(error)
                errors.append({"job_id": job_id, "error": str(error)})
            jobs.append(job)
        else:
            jobs.append({"job_id": str(jid), "status": str(result)})

    return {"ok": not errors, "jobs": jobs, "count": len(jobs), "errors": errors}


def _cancel_render(request):
    project = _project()
    if not hasattr(project, "StopRendering"):
        raise BridgeError(
            "Resolve versi ini tidak mendukung Project.StopRendering().",
            "resolve.unsupported_api",
        )
    try:
        stopped = project.StopRendering()
    except Exception as exc:
        raise BridgeError("StopRendering gagal: %s" % exc, "resolve.render_failed")
    return {"ok": True, "stopped": bool(stopped)}


def _item_summary(item, track_type, track_index):
    summary = {
        "item_id": str(item.GetUniqueId() if hasattr(item, "GetUniqueId") else ""),
        "name": str(item.GetName() if hasattr(item, "GetName") else ""),
        "track_type": track_type,
        "track_index": int(track_index),
        "start_frame": int(item.GetStart() if hasattr(item, "GetStart") else 0),
        "end_frame": int(item.GetEnd() if hasattr(item, "GetEnd") else 0),
        "duration": int(item.GetDuration() if hasattr(item, "GetDuration") else 0),
    }
    try:
        mpi = item.GetMediaPoolItem()
        if mpi is not None and hasattr(mpi, "GetUniqueId"):
            summary["media_pool_item_id"] = str(mpi.GetUniqueId())
    except Exception:
        pass
    try:
        enabled = item.GetProperty("Enabled")
        if isinstance(enabled, bool):
            summary["enabled"] = enabled
        elif isinstance(enabled, str):
            summary["enabled"] = enabled.lower() in ("true", "1", "yes")
    except Exception:
        pass
    return summary


def _list_timeline_items(request):
    project = _project()
    timeline = project.GetCurrentTimeline() if hasattr(project, "GetCurrentTimeline") else None
    if timeline is None:
        raise BridgeError("Tidak ada timeline aktif di project.", "resolve.timeline_missing")
    if not (hasattr(timeline, "GetTrackCount") and hasattr(timeline, "GetItemsInTrack")):
        raise BridgeError(
            "Resolve versi ini tidak mendukung Timeline.GetTrackCount/GetItemsInTrack().",
            "resolve.unsupported_api",
        )

    track_type = str(request.get("track_type") or "all").lower()
    track_index = request.get("track_index")
    if track_type == "all":
        types = ["video", "audio", "subtitle"]
    else:
        types = [track_type]

    items = []
    for t in types:
        try:
            count = int(timeline.GetTrackCount(t) or 0)
        except Exception:
            count = 0
        for idx in range(1, count + 1):
            if track_index is not None and track_type != "all" and idx != int(track_index):
                continue
            try:
                track_items = timeline.GetItemsInTrack(t, idx) or []
            except Exception:
                track_items = []
            if isinstance(track_items, dict):
                track_items = list(track_items.values())
            for item in track_items:
                items.append(_item_summary(item, t, idx))

    return {"ok": True, "items": items, "count": len(items)}


def _get_timeline_item(request):
    item_id = str(request.get("item_id") or "")
    if not item_id:
        raise BridgeError("item_id tidak boleh kosong.", "resolve.invalid_request")

    project = _project()
    timeline = project.GetCurrentTimeline() if hasattr(project, "GetCurrentTimeline") else None
    if timeline is None:
        raise BridgeError("Tidak ada timeline aktif di project.", "resolve.timeline_missing")
    if not (hasattr(timeline, "GetTrackCount") and hasattr(timeline, "GetItemsInTrack")):
        raise BridgeError(
            "Resolve versi ini tidak mendukung Timeline.GetTrackCount/GetItemsInTrack().",
            "resolve.unsupported_api",
        )

    item = _find_timeline_item(timeline, item_id)
    if item is None:
        raise BridgeError(
            "TimelineItem %r tidak ditemukan di timeline aktif." % item_id,
            "resolve.timeline_item_not_found",
        )

    # find track info
    track_type = "video"
    track_index = 1
    try:
        ttype, tidx = item.GetTrackTypeAndIndex()
        track_type = str(ttype).lower() if ttype is not None else track_type
        track_index = int(tidx) if tidx is not None else track_index
    except Exception:
        pass

    detail = _item_summary(item, track_type, track_index)
    # best-effort extras
    for prop, key in (("Color", "color"), ("ClipColor", "clip_color")):
        try:
            val = item.GetProperty(prop)
            if val is not None:
                detail[key] = str(val)
        except Exception:
            pass
    for attr, key in (("GetLeftOffset", "left_offset"), ("GetRightOffset", "right_offset")):
        try:
            fn = getattr(item, attr, None)
            if callable(fn):
                detail[key] = int(fn())
        except Exception:
            pass

    return {"ok": True, "item": detail}


def _doctor(request):
    """Diagnostik read-only: Python, modul Resolve, Resolve berjalan, project terbuka.

    Tidak melempar BridgeError: setiap bagian dilaporkan sebagai status agar
    pemanggil bisa melihat mana yang belum siap.
    """
    import os
    import sys

    result = {
        "python_version": sys.version.split()[0],
        "python_executable": sys.executable,
        "resolve_module": {"available": False},
        "resolve_running": {"running": False},
        "project_open": {"open": False, "name": ""},
        "paths": {
            "resolve_script_api": os.environ.get("RESOLVE_SCRIPT_API")
            or _platform_defaults()[0],
        },
    }
    api = result["paths"]["resolve_script_api"]
    result["paths"]["modules_exists"] = os.path.isdir(
        os.path.join(api, "Modules")
    )

    try:
        _import_api()
    except BridgeError as exc:
        result["resolve_module"] = {
            "available": False,
            "error": str(exc),
            "code": exc.code,
        }
        return result
    result["resolve_module"] = {"available": True}

    try:
        _resolve()
    except BridgeError as exc:
        result["resolve_running"] = {
            "running": False,
            "error": str(exc),
            "code": exc.code,
        }
        return result
    result["resolve_running"] = {"running": True}

    try:
        project = _project()
    except BridgeError as exc:
        result["project_open"] = {
            "open": False,
            "error": str(exc),
            "code": exc.code,
        }
        return result
    name = project.GetName() if hasattr(project, "GetName") else None
    result["project_open"] = {
        "open": True,
        "name": str(name) if name is not None else "",
    }
    return result



def _probe_color_capabilities(request):
    """Probe CDL/DRX/reset support on a disposable clip, never on the caller's real clip."""
    project = _project()
    original_timeline = project.GetCurrentTimeline() if hasattr(project, "GetCurrentTimeline") else None
    created_timeline = None
    probe_timeline = None

    try:
        media_pool = project.GetMediaPool() if hasattr(project, "GetMediaPool") else None
        root = media_pool.GetRootFolder() if media_pool is not None and hasattr(media_pool, "GetRootFolder") else None
        item_for_probe = next(_iter_folder_items(root), None) if root is not None else None

        if (
            item_for_probe is not None
            and callable(getattr(project, "CreateTimeline", None))
            and media_pool is not None
            and callable(getattr(media_pool, "AppendToTimeline", None))
        ):
            created_timeline = project.CreateTimeline("__resolve_color_capability_probe__")
            if created_timeline is not None:
                start_frame = 0
                if hasattr(created_timeline, "GetStartFrame"):
                    try:
                        start_frame = int(created_timeline.GetStartFrame())
                    except Exception:
                        start_frame = 0
                if media_pool.AppendToTimeline(
                    [
                        {
                            "mediaPoolItem": item_for_probe,
                            "startFrame": 0,
                            "endFrame": 24,
                            "trackIndex": 1,
                            "recordFrame": start_frame,
                        }
                    ]
                ):
                    if hasattr(project, "SetCurrentTimeline"):
                        project.SetCurrentTimeline(created_timeline)
                    probe_timeline = created_timeline

        if probe_timeline is None:
            return {
                "ok": False,
                "set_cdl": None,
                "apply_grade_from_drx": None,
                "reset_grades": None,
            }

        clip = probe_timeline.GetCurrentVideoItem() if hasattr(probe_timeline, "GetCurrentVideoItem") else None
        graph = clip.GetNodeGraph() if clip is not None and hasattr(clip, "GetNodeGraph") else None

        drx_path = str(request.get("path") or "/grades/look.drx")
        drx_available = os.path.isfile(drx_path)

        cdl_result = None
        if clip is not None and hasattr(clip, "SetCDL"):
            try:
                cdl_result = clip.SetCDL(
                    {
                        "NodeIndex": "1",
                        "Slope": "1 1 1",
                        "Offset": "0 0 0",
                        "Power": "1 1 1",
                        "Saturation": "1.0",
                    }
                )
            except Exception:
                cdl_result = None

        drx_result = None
        if drx_available and graph is not None and hasattr(graph, "ApplyGradeFromDRX"):
            try:
                drx_result = graph.ApplyGradeFromDRX(drx_path, 0)
            except Exception:
                drx_result = None

        reset_result = None
        if graph is not None and hasattr(graph, "ResetAllGrades"):
            try:
                reset_result = graph.ResetAllGrades()
            except Exception:
                reset_result = None

        return {
            "ok": True,
            "set_cdl": bool(cdl_result) if cdl_result is not None else False,
            "apply_grade_from_drx": None if not drx_available else (bool(drx_result) if drx_result is not None else False),
            "reset_grades": bool(reset_result) if reset_result is not None else False,
        }
    except Exception:
        return {
            "ok": False,
            "set_cdl": None,
            "apply_grade_from_drx": None,
            "reset_grades": None,
        }
    finally:
        if probe_timeline is not None and original_timeline is not None and hasattr(project, "SetCurrentTimeline"):
            try:
                project.SetCurrentTimeline(original_timeline)
            except Exception:
                pass
        if created_timeline is not None and hasattr(project, "DeleteTimeline"):
            try:
                project.DeleteTimeline(created_timeline)
            except Exception:
                pass


OPERATIONS = {
    "list_projects": _list_projects,
    "import_media": _import_media,
    "append_to_timeline": _append_to_timeline,
    "import_timeline": _import_timeline,
    "apply_lut": _apply_lut,
    "set_cdl": _set_cdl,
    "apply_grade_from_drx": _apply_grade_from_drx,
    "copy_grades": _copy_grades,
    "reset_grades": _reset_grades,
    "probe_color_capabilities": _probe_color_capabilities,
    "set_render_job": _set_render_job,
    "start_render": _start_render,
    "get_current_project": _get_current_project,
    "list_timelines": _list_timelines,
    "list_media_pool_items": _list_media_pool_items,
    "create_bin": _create_bin,
    "set_media_metadata": _set_media_metadata,
    "set_current_timeline": _set_current_timeline,
    "create_timeline": _create_timeline,
    "delete_timeline": _delete_timeline,
    "duplicate_timeline": _duplicate_timeline,
    "add_track": _add_track,
    "delete_track": _delete_track,
    "delete_timeline_item": _delete_timeline_item,
    "get_render_status": _get_render_status,
    "cancel_render": _cancel_render,
    "list_timeline_items": _list_timeline_items,
    "get_timeline_item": _get_timeline_item,
    "doctor": _doctor,
}


def _fail(message, code):
    sys.stderr.write(json.dumps({"error": message, "code": code}))
    sys.stderr.flush()
    sys.exit(1)


def main():
    try:
        request = json.loads(sys.stdin.read() or "{}")
    except ValueError as exc:
        _fail("Request bridge bukan JSON: %s" % exc, "resolve.invalid_request")
    if not isinstance(request, dict):
        _fail("Request bridge harus berupa objek JSON.", "resolve.invalid_request")

    handler = OPERATIONS.get(request.get("op"))
    if handler is None:
        _fail(
            "Operasi bridge tidak dikenal: %r" % (request.get("op"),),
            "resolve.invalid_request",
        )

    try:
        result = handler(request)
    except BridgeError as exc:
        _fail(str(exc), exc.code)
        return

    sys.stdout.write(json.dumps(result))


if __name__ == "__main__":
    main()
