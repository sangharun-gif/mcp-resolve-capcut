# MCP Resolve + CapCut (skeleton)

Dua server MCP terpisah, total **50 tool** berbasis tugas:

| Server | Entry | Tool |
| --- | --- | --- |
| DaVinci Resolve | `packages/resolve-server` | 28 |
| CapCut | `packages/capcut-server` | 22 |

Bridge Resolve **nyata untuk 28 tool**: setiap tool menjalankan helper Python
`packages/resolve-server/python/resolve_bridge.py` (interpreter lewat env
`RESOLVE_PYTHON`, default `python3`; path helper lewat `RESOLVE_BRIDGE_SCRIPT`)
yang memuat `DaVinciResolveScript`. Satu request JSON dikirim lewat stdin dan
satu hasil JSON dibaca dari stdout; error helper datang sebagai
`{"error": "..."}` di stderr. Resolve harus berjalan saat tool dipanggil —
tanpa Resolve, tool mengembalikan pesan error yang jelas, bukan hasil palsu.
Satu panggilan dibatasi 120 detik (`RESOLVE_TIMEOUT_MS`) dan output lebih dari
8 MB menghentikan proses.

Modul `DaVinciResolveScript` dicari di `PYTHONPATH` lebih dulu; bila tidak ada,
helper menambahkan folder `Modules` dari `RESOLVE_SCRIPT_API` (atau path default
per OS: macOS `/Library/Application Support/.../Developer/Scripting`, Windows
`%PROGRAMDATA%\...\Scripting`, Linux `/opt/resolve/Developer/Scripting`) dan
mengisi `RESOLVE_SCRIPT_LIB` bila belum diset.

Bridge CapCut **nyata untuk 22 tool**: semuanya menjalankan binary `capcut-cli`
(override lewat env `CAPCUT_CLI`) lalu mem-parse stdout JSON-nya. Nilai waktu MCP
dalam microsecond dikonversi ke `"<µs/1000>ms"`, karena positional waktu CLI
hanya menerima detik/`ms`/clock dan angka polos dibaca sebagai detik.

Karena `capcut-cli` membaca `draft_content.json`, mengubahnya, lalu menulisnya
kembali, command untuk **draft yang sama** dijalankan berurutan lewat antrean
per `draft_path` (path dinormalisasi lebih dulu) — dua tool call paralel tidak
bisa saling menimpa perubahan. Draft berbeda tetap berjalan paralel, dan
command yang gagal tidak menghalangi command berikutnya di antrean. `info` ikut
antre, karena membacanya saat command lain menulis bisa menghasilkan JSON
separuh jadi. `init` dikunci per nama draft (path draft barunya baru diketahui
dari hasil CLI), jadi jalankan `capcut_init_draft` lebih dulu sebelum tool lain
menyasar draft yang baru dibuat. Dua hal yang tidak ditangani: path yang sama
dengan huruf besar/kecil berbeda (filesystem macOS/Windows case-insensitive)
dianggap draft berbeda, dan relative path dinormalisasi terhadap direktori kerja
server.

Setiap pemanggilan `capcut-cli` dibatasi 60 detik (override lewat env
`CAPCUT_TIMEOUT_MS`, dalam milidetik). Bila CLI menggantung atau output-nya
melebihi 8 MB, **seluruh process tree** dihentikan — process group di POSIX
(anak di-spawn `detached`), `taskkill /PID <pid> /T /F` di Windows — sehingga
proses cucu dari wrapper (`sh`, `npm exec`, ...) tidak tertinggal. Pipe yang
diwarisi cucu juga ditutup agar `close` tidak menggantung. Tool
mengembalikan error yang menyebut command dan penyebabnya, bukan menunggu
selamanya.

Saat server MCP sendiri berhenti (SIGTERM, SIGINT, client menutup stdin, crash
yang memicu `exit`), CLI yang masih berjalan dibunuh beserta turunannya lewat
`killActiveCommands()`, sehingga anak `detached` tidak menjadi yatim yang terus
menulis draft. Transport stdio di SDK hanya mendengarkan `data`/`error`, jadi EOF
pada stdin ditangani sendiri oleh server dan diperlakukan seperti SIGTERM. Hanya
SIGKILL pada server yang tidak bisa ditangani (batas OS).

Regresi proses yatim dijaga oleh `npm test`:

- `scripts/process-tree.test.mjs` — wrapper `sh` meninggalkan `sleep 30`; cucu
  harus mati setelah timeout.
- `scripts/shutdown.test.mjs` — SIGTERM dikirim ke server saat sebuah tool call
  menunggu CLI yang menggantung; CLI dan cucunya harus mati.
- `scripts/stdin-close.test.mjs` — client menutup stdin (EOF, tanpa sinyal) saat
  CLI menggantung; server harus keluar sendiri dan CLI beserta cucunya mati.
- `scripts/capcut-queue.test.mjs` — command (dua dan tiga sekaligus) pada draft
yang sama berjalan berurutan, draft berbeda paralel, path dinormalisasi, `info`
ikut antre, dan error tidak memblokir antrean.
- `scripts/mcp-tools.test.mjs` — `tools/list` dari kedua server: setiap tool
  punya empat hint boolean dan `outputSchema` objek, hanya tool baca yang
  `readOnlyHint: true`; satu tool call nyata memastikan sukses membawa
  `structuredContent` dan error tetap `isError`.
- `scripts/capcut-commands.test.mjs` — pemetaan tool CapCut ke argv CLI (positional,
  flag, konversi µs→ms, durasi 0 dihilangkan) dan propagasi error CLI, memakai
  CLI palsu yang mengembalikan output terverifikasi.
- `scripts/resolve-commands.test.mjs` — pemetaan 24 tool Resolve ke payload JSON
  helper Python (nama op, key snake_case, `settings`/`job_ids` kosong bila tidak
  diisi) dan propagasi error helper, memakai "python" palsu.
- `scripts/resolve-python.test.mjs` — helper Python dijalankan dengan modul
  `DaVinciResolveScript` tiruan yang mencatat panggilan: urutan/argumen API
  (`Graph.SetLUT`, `AppendToTimeline` dengan key camelCase,
  `ImportTimelineFromFile` dengan importOptions camelCase, `SetRenderSettings`,
  `StartRendering`), bentuk output, serta error saat Resolve atau clip di
  playhead tidak ada. Dilewati bila `python3` tidak tersedia.
- `scripts/error-codes.test.mjs` — setiap kode error dipicu dengan CLI/helper
  palsu (binary hilang, CLI gagal/timeout/output rusak, Resolve tidak berjalan,
  argumen salah) dan hasilnya membawa `{ code, message, hint? }`.
- `scripts/live.test.mjs` — uji opt-in (lewat env) bentuk output **nyata**
  `capcut-cli` dan helper Resolve terhadap `outputSchema`; dilewati dengan pesan
  jelas bila aplikasinya tidak tersedia, dan tidak berjalan sama sekali tanpa env.

## Uji live (opt-in)

`scripts/live.test.mjs` memverifikasi bentuk output aplikasi sungguhan terhadap
`outputSchema` tool. Validasinya dilakukan SDK saat tool call, jadi tool call
sukses berarti CLI/helper mengembalikan bentuk yang sesuai kontrak — mismatch
tetap gagal. Tanpa env di bawah, seluruh berkas dilewati, jadi `npm test` tetap
cepat dan tidak butuh aplikasi apa pun.

| Env | Yang diuji |
| --- | --- |
| `CAPCUT_LIVE_DRAFT` | path `draft_content.json` yang sudah ada → `capcut_get_draft_info` (tidak mengubah draft) |
| `CAPCUT_LIVE_PROJECT` | nama project baru → `capcut_init_draft` (mendaftarkan project ke CapCut), lalu `capcut_add_text` |
| `CAPCUT_LIVE_MEDIA` | file video/gambar → `capcut_add_video`, lalu `add_transition`/`set_speed`/`set_volume` pada segment itu |
| `CAPCUT_LIVE_AUDIO` | file audio → `capcut_add_audio` |
| `RESOLVE_LIVE=1` | `resolve_list_projects` lewat helper Python sungguhan (`1`/`true`/`yes`) |
| `CAPCUT_INTEGRATION=1` | uji end-to-end `capcut-cli` sungguhan pada draft sementara (butuh source capcut-cli di `/tmp/capcut-cli-src`) |

```bash
CAPCUT_LIVE_DRAFT="$HOME/Movies/draft/draft_content.json" npm test
CAPCUT_LIVE_PROJECT=uji-live CAPCUT_LIVE_MEDIA=/path/klip.mp4 npm test
CAPCUT_INTEGRATION=1 npm test
RESOLVE_LIVE=1 npm test
```

Path env harus menunjuk file yang ada; path kosong, tidak ditemukan, atau berupa
direktori membuat subtes terkait dilewati dengan alasannya. Bila binary
`capcut-cli`/Python tidak ada atau Resolve tidak berjalan, subtes dilewati
dengan pesan dari aplikasinya; bentuk output yang menyimpang tetap gagal. `init` membuat project baru di CapCut, jadi pakai nama sekali-pakai.
Tool Resolve yang mengubah project (import, append, LUT, render) tidak
dijalankan otomatis oleh harness ini.

## Tool

### Server Resolve (24)

| Tool | Parameter | Output |
| --- | --- | --- |
| `resolve_list_projects` | – | `{ ok, projects: string[] }` |
| `resolve_import_media` | `paths: string[]` | `{ ok, imported: [{media_pool_item_id, name, media_id, path}], count }` |
| `resolve_append_to_timeline` | `clips: [{media_pool_item_id, start_frame?, end_frame?, track_index?, record_frame?, media_type?}]` | `{ ok, appended: [{timeline_item_id, name, start_frame, end_frame, track_index, media_type}], count }` |
| `resolve_import_timeline` | `path`, `timeline_name?`, `import_source_clips?`, `source_clips_path?`, `interlace_processing?` | `{ ok, name }` |
| `resolve_apply_lut` | `lut_path`, `node_index` (default 1) | `{ ok, lut_path, node_index, clip_name }` |
| `resolve_set_cdl` | `node_index?`, `slope?`, `offset?`, `power?`, `saturation?` | `{ ok, node_index, clip_name }` |
| `resolve_apply_grade_from_drx` | `path`, `grade_mode?` (0/1/2) | `{ ok, path, grade_mode, clip_name }` |
| `resolve_copy_grades` | `target_item_ids: string[]` | `{ ok, source_clip_name, target_count }` |
| `resolve_reset_grades` | – | `{ ok, clip_name }` |
| `resolve_set_render_job` | `format`, `codec`, `settings?` | `{ ok, job_id, format, codec, settings }` |
| `resolve_start_render` | `job_ids?: string[]` | `{ ok, job_ids }` |
| `resolve_get_current_project` | – | `{ name }` |
| `resolve_list_timelines` | – | `{ timelines: [{index, name}], count }` |
| `resolve_set_current_timeline` | `index?`, `name?` (minimal salah satu wajib) | `{ ok, name }` |
| `resolve_delete_timeline_item` | `item_id`, `dry_run?` | `{ ok, item_id, dry_run?, snapshot? }` |
| `resolve_get_render_status` | `job_ids?`, `wait?`, `timeout_ms?`, `poll_interval_ms?` | `{ ok, jobs, count, errors, wait? }` |
| `resolve_cancel_render` | (tanpa argumen) | `{ ok, stopped }` |
| `resolve_list_timeline_items` | `track_type?`, `track_index?` | `{ ok, items, count }` |
| `resolve_get_timeline_item` | `item_id` | `{ ok, item }` |
| `resolve_doctor` | – | `{ ok, python, resolve_module, resolve_running, project_open, capcut_cli, paths? }` |

`resolve_get_render_status` mengembalikan `ok: false` dan daftar `errors` bila
satu atau lebih job gagal; job yang berhasil tetap ada di `jobs`.

Dengan `wait: true` tool mem-polling `GetRenderJobStatus` sampai semua job
berstatus terminal (`Complete`, `Failed`, `Cancelled`, `Error`) atau
`timeout_ms` habis (default 60000 supaya selesai sebelum MCP client timeout,
maksimum 3600000; `poll_interval_ms` default 2000). Hasilnya menambah `wait: { completed, timed_out, elapsed_ms, polls,
percent, remaining_count, eta_ms }`. `percent` adalah rata-rata
`CompletionPercentage` dan `eta_ms` jumlah `EstimatedTimeRemainingInMs` job yang
belum selesai — keduanya nilai Resolve, bukan perkiraan dari waktu berjalan;
`eta_ms` bernilai `null` bila ada job berjalan yang belum punya estimasi, dan
`0` bila semua job sudah terminal. Timeout bukan error: hasilnya snapshot
terakhir dengan `completed: false` dan `timed_out: true`, sementara `ok` dan
`errors` tetap melaporkan job yang gagal.

`resolve_import_timeline` membuat timeline baru dari file AAF/EDL/XML/FCPXML/OTIO
(dukungan OTIO tergantung versi Resolve). `timeline_name` menjadi nama timeline;
`import_source_clips` dan `source_clips_path` mengatur impor/relink media
(`sourceClipsFolders` tidak diekspos karena API-nya butuh objek Folder Media
Pool, bukan path).

Dasar verifikasi: `fusionscript-stubs/fusionscript.pyi` —
`ProjectManager.GetProjectListInCurrentFolder()`, `MediaPool.ImportMedia(items)`,
`MediaPool.AppendToTimeline(clipInfo)`,
`MediaPool.ImportTimelineFromFile(filePath, importOptions)`, `Graph.SetLUT(nodeIndex, lutPath)`,
`SetCurrentRenderFormatAndCodec`, `SetRenderSettings`, `AddRenderJob`,
`StartRendering`.

### Server CapCut (22)

| Tool | Parameter | Output |
| --- | --- | --- |
| `capcut_get_draft_info` | `draft_path` | `{ id, name, duration_us, fps, width, height, ratio, tracks, segments, platform, material_types, materials_with_items, material_summary: [{type, count}] }` |
| `capcut_init_draft` | `name`, `ratio` (16:9/9:16/1:1/4:3/3:4), `width`+`height?` | `{ ok, name, draft_path, file_path, registered, canvas, template }` |
| `capcut_add_video` | `draft_path`, `path`, `start_us`, `duration_us`, `width?`, `height?`, `track_name` | `{ ok, segment_id, material_id, track_id, path, start_us, duration_us, duration_source, width, height, dimension_source, media_probe, registration }` |
| `capcut_add_audio` | `draft_path`, `path`, `start_us`, `duration_us`, `volume`, `track_name` | `{ ok, segment_id, material_id, track_id, path, start_us, duration_us, duration_source, media_probe, registration }` |
| `capcut_add_text` | `draft_path`, `text`, `start_us`, `duration_us`, `font_size`, `color`, `alignment`, `x?`, `y?`, `track_name` | `{ ok, segment_id, material_id, track_id, text, start_us, duration_us }` |
| `capcut_add_transition` | `draft_path`, `segment_id`, `slug`, `duration_us?` | `{ ok, segmentId, transition_id, name, duration_us }` |
| `capcut_set_speed` | `draft_path`, `segment_id` (≥6 char), `multiplier` (>0) | `{ ok, id, old_speed, new_speed }` |
| `capcut_set_volume` | `draft_path`, `segment_id` (≥6 char), `volume` (≥0) | `{ ok, id, old_volume, new_volume }` |
| `capcut_render` | `draft_path`, `output_path?`, `start_us?`, `end_us?`, `scale?`, `fps?`, `encoder?`, `crf?`, `video_bitrate?`, `audio_track?`, `audio_channel?`, `burn_captions?`, `soft_captions?`, `all_video_tracks?`, `strict?`, `verify?`, `dry_run?`, `ffmpeg_cmd?`, `ffprobe_cmd?` | `{ ok, executed, output, width, height, fps, videoSegments, audioSegments, textOverlays, overlaySegments, skipped, caption_fonts?, quality, fidelity, verification?, audio_sources?, source_range?, softCaptions? }` |
| `capcut_export_timeline` | `draft_path`, `output_path`, `captions?` (skip/markers) | `{ ok, out, tracks, clips, gaps, captions?, skipped }` |
| `capcut_lint` | `draft_path`, `max_chars?`, `max_cue_secs?`, `min_gap_ms?`, `max_cps?`, `safe_area?`, `safe_platform?`, `no_check_paths?`, `fix?`, `frame_grid?`, `no_probe?`, `max_still_secs?`, `max_shot_secs?`, `min_silent_secs?`, `pip?`, `ffprobe_cmd?` | `{ ok, fixed?, summary, issues, pip_report? }` |
| `capcut_remove_segment` | `draft_path`, `segment_id`, `keep_track?`, `keep_materials?`, `ripple?`, `ripple_captions?` | `{ ok, removed_segment_id, track_id, track_name, track_type, track_removed, materials_removed, materials_by_type, duration_before_us, duration_after_us, ripple_shifted?, ripple_captions? }` |
| `capcut_import_timeline` | `otio_path`, `output_path?`, `into_path?`, `template_path?` | `{ ok, mode, draft_path, file_path, tracks, clips, gaps, captions?, placeholders, duration_us, skipped, template? }` |
| `capcut_enums` | `category`, `jianying?` | `{ items }` |
| `capcut_catalogue` | `query`, `kind?`, `limit?`, `jianying?` | `{ results }` |
| `capcut_restore` | `draft_path`, `step?`, `list?` | `{ ... }` |

Nilai `volume` diteruskan apa adanya ke CLI: `capcut volume` hanya menolak nilai
< 0 (`Volume must be >= 0`); nilai > 1 diterima CLI (1.0 = volume asli).

`duration_us: 0` pada add-video/add-audio menghilangkan positional durasi, agar
CLI memprobe durasi file (`duration_source: "ffprobe"`). `width`/`height`
hanya dikirim bila diberikan; selain itu CLI memprobe dimensi. Inisialisasi
memakai `--width`+`--height` bila keduanya ada, selain itu `--ratio`.

Dasar verifikasi: `capcut-cli` 0.39.1, dijalankan pada draft nyata. Bentuk
output yang terverifikasi:

```
capcut init <name> [--ratio <r> | --width --height]
  -> {ok, name, draft_path, file_path, registered, canvas, template}
capcut info <project>
  -> {id, name, duration_us, fps, width, height, ratio, tracks, segments,
      platform, material_types, materials_with_items,
      material_summary: [{type, count}]}          # type = nama grup, mis. "audios"
capcut add-video <project> <file> <start> [duration] [--width --height]
  -> {ok, segment_id, material_id, track_id, path, start_us, duration_us,
      duration_source, width, height, dimension_source, media_probe,
      registration}
capcut add-audio <project> <file> <start> [duration] [--volume]
  -> {ok, segment_id, material_id, track_id, path, start_us, duration_us,
      duration_source, media_probe, registration}
capcut add-text <project> <start> <duration> <text> [--font-size --color
      --align --x --y]
  -> {ok, segment_id, material_id, track_id, text, start_us, duration_us}
capcut transition <project> <id> <slug> [--duration <time>]
  -> {ok, segmentId, transition_id, name, duration_us}
capcut speed <project> <id> <multiplier>
  -> {ok, id, old_speed, new_speed}              # multiplier > 0
capcut volume <project> <id> <level>
  -> {ok, id, old_volume, new_volume}            # level < 0 ditolak
```

Uji pada draft hasil `capcut init`: kedelapan command mengembalikan bentuk di
atas; `add-text 1500ms 2500ms` menghasilkan `start_us: 1500000, duration_us:
2500000`, `transition` tanpa `--duration` memakai durasi bawaan slug (mis.
466666 µs untuk `dissolve`), dan `speed 0` ditolak dengan `Speed must be a
positive number`.

## Anotasi dan output tool

Setiap tool mendaftarkan anotasi MCP (`readOnlyHint`, `destructiveHint`,
`idempotentHint`, `openWorldHint`) dan `outputSchema` zod, jadi client bisa
tahu tool mana yang aman dipanggil otomatis. Hasil sukses dikirim sebagai
`structuredContent` yang divalidasi SDK terhadap schema itu; teks JSON tetap
disertakan untuk client lama. Hasil error tetap `isError` tanpa
`structuredContent` (SDK tidak memvalidasi hasil error). `openWorldHint` selalu
`false` karena keduanya hanya menyentuh aplikasi lokal.

| Tool | readOnly | destructive | idempotent |
| --- | --- | --- | --- |
| `resolve_list_projects` | ✓ | – | ✓ |
| `resolve_import_media` | – | – | – |
| `resolve_append_to_timeline` | – | – | – |
| `resolve_import_timeline` | – | – | – |
| `resolve_apply_lut` | – | ✓ | ✓ |
| `resolve_set_render_job` | – | ✓ | – |
| `resolve_start_render` | – | – | – |
| `resolve_get_current_project` | ✓ | – | ✓ |
| `resolve_list_timelines` | ✓ | – | ✓ |
| `resolve_set_current_timeline` | – | – | ✓ |
| `capcut_get_draft_info` | ✓ | – | ✓ |
| `capcut_init_draft` | – | ✓ | – |
| `capcut_add_video` / `add_audio` / `add_text` / `add_transition` | – | – | – |
| `capcut_set_speed` | – | ✓ | ✓ |
| `capcut_set_volume` | – | ✓ | ✓ |

`destructive` berarti menimpa state yang sudah ada (speed/volume/LUT, render
settings, atau project dengan nama sama pada `init`), bukan menghapus data.
Field output yang bentuk aslinya belum teramati persis (`registration`,
`dimension_source`, isi `media_probe`) sengaja bertipe `unknown` di schema,
supaya bentuk yang tidak terduga tidak menggagalkan tool call.

## Kode error

Tool call yang gagal mengembalikan `isError: true` dengan teks `Error: <pesan>`
(untuk client lama) **dan** `structuredContent` berisi `{ code, message, hint? }`.
`code` stabil, jadi client bisa memutuskan langkah berikutnya tanpa mem-parse
teks; `hint` hanya ada bila ada saran perbaikan singkat. Jalur sukses tidak
berubah.

Umum (kedua server):

- `tool.invalid_arguments` — argumen ditolak schema tool; pesan menyebut path
  argumen yang salah.
- `tool.not_found` — nama tool tidak dikenal.
- `tool.output_mismatch` — output aplikasi tidak sesuai `outputSchema` tool
  (bug server, bukan input pengguna).

CapCut (`capcut.*`):

- `binary_missing`, `spawn_failed` — `capcut-cli` tidak bisa dijalankan; set
  env `CAPCUT_CLI`.
- `timeout`, `output_too_large`, `killed` — CLI dihentikan server (batas waktu,
  output > 8 MB, atau sinyal).
- `command_failed` — CLI keluar non-nol; `message` adalah pesan CLI.
- `invalid_output` — stdout CLI bukan JSON.
- `invalid_arguments` — argumen ditolak sebelum CLI dijalankan (mis. `width`
  tanpa `height`).
- `internal_error` — kesalahan tak terduga.

Resolve (`resolve.*`):

- `python_missing`, `bridge_failed`, `output_invalid` — helper Python tidak bisa
  dipakai atau hasilnya rusak.
- `module_missing`, `not_running`, `project_not_open`, `timeline_missing`,
  `playhead_clip_missing`, `node_graph_missing` — keadaan Resolve/project.
- `media_item_not_found`, `import_failed`, `append_failed`,
  `timeline_import_failed`, `render_format_rejected`, `render_settings_rejected`,
  `render_job_failed`,
  `render_failed` — isi project/render.
- `invalid_request`, `timeout`, `output_too_large`, `killed`, `internal_error`.

Helper Python mengirim kode yang sama di stderr (`{"error": ..., "code":
"resolve.<...>"}`) dan bridge meneruskannya apa adanya; kode yang tidak dikenal
jatuh ke `resolve.bridge_failed`. Daftar lengkap ada di
`packages/*/src/errors.ts`.

## Struktur

```
packages/resolve-server/
  src/index.ts        # registrasi 24 tool (stdio)
  src/schemas.ts      # skema parameter (zod)
  src/outputs.ts      # skema output / structuredContent (zod)
  src/handlers.ts     # handler -> bridge
  src/resolve-bridge.ts     # kontrak bertipe + pemanggilan helper Python
  python/resolve_bridge.py  # helper fusionscript (JSON stdin/stdout)
packages/capcut-server/src/
  index.ts            # registrasi 22 tool (stdio)
  schemas.ts          # skema parameter (zod)
  outputs.ts          # skema output / structuredContent (zod)
  handlers.ts         # handler -> bridge
  capcut-bridge.ts    # kontrak bertipe + pemanggilan `capcut` CLI
scripts/smoke.mjs     # handshake stdio, cek jumlah + nama tool
scripts/mcp-test-harness.mjs  # helper tes: sesi stdio (openMcpSession), CLI penggantung,
                              skenario penghentian, cleanup
```

## Menjalankan

```bash
npm install
npm run build
npm run smoke          # cek 24 + 22 tool teregistrasi
npm test               # regresi: process tree/SIGTERM/EOF stdin, command CapCut, bridge Resolve
```

Konfigurasi client MCP (contoh):

Pengembangan lokal (setelah `npm run build`):

```json
{
  "mcpServers": {
    "resolve": { "command": "node", "args": ["/path/ke/packages/resolve-server/dist/index.js"] },
    "capcut":  { "command": "node", "args": ["/path/ke/packages/capcut-server/dist/index.js"] }
  }
}
```

Dari npm (setelah paket dirilis):

```json
{
  "mcpServers": {
    "resolve": { "command": "npx", "args": ["-y", "@mcp/resolve-server"] },
    "capcut":  { "command": "npx", "args": ["-y", "@mcp/capcut-server"] }
  }
}
```

Atau instal global lalu panggil binary-nya:

```bash
npm install -g @mcp/resolve-server @mcp/capcut-server
```

```json
{
  "mcpServers": {
    "resolve": { "command": "resolve-mcp" },
    "capcut":  { "command": "capcut-mcp" }
  }
}
```

Environment variables (`CAPCUT_CLI`, `RESOLVE_PYTHON`, timeout, dan sebagainya) dapat
ditambahkan di field `env` sesuai kebutuhan client.

## Rilis (maintainer)

Paket dipublikasikan lewat GitHub Actions (`.github/workflows/release.yml`)
menggunakan **trusted publishing (OIDC)**, bukan token jangka panjang:

1. Samakan versi di `packages/resolve-server/package.json` dan
   `packages/capcut-server/package.json`.
2. Pastikan field `repository.url` pada kedua `package.json` cocok persis
   dengan repository GitHub yang menjalankan workflow.
3. Di npm, konfigurasikan Trusted Publisher untuk kedua paket ke workflow
   `.github/workflows/release.yml` pada repository ini.
4. Buat tag `vX.Y.Z` lalu push tag.
5. Workflow menjalankan `npm ci`, `npm run typecheck`, `npm test`, lalu
   `npm publish --provenance` untuk kedua paket dan membuat GitHub Release.

Workflow memakai permission `id-token: write`, Node.js 24, npm terbaru, dan
menonaktifkan cache paket pada release build. Tidak ada `NPM_TOKEN` yang
perlu disimpan di repository; npm memverifikasi publish melalui OIDC.

Untuk uji lokal tanpa publish:

```bash
npm run build
npm pack -w @mcp/resolve-server --dry-run
npm pack -w @mcp/capcut-server --dry-run
```

## Catatan Resolve

- `resolve_apply_lut` bekerja pada clip video di playhead. `Graph.SetLUT` hanya
  berhasil untuk LUT yang sudah dikenal Resolve (`Project.RefreshLUTList`), jadi
  LUT yang baru ditambahkan perlu di-refresh dulu dari sisi Resolve.
- `resolve_append_to_timeline` mencari `MediaPoolItem` dengan menelusuri pohon
  folder dari root (termasuk folder aktif dan subfolder), bukan hanya clip di
  root — `ImportMedia` menaruh item di folder yang sedang aktif.
- `resolve_delete_timeline_item` adalah satu-satunya operasi edit timeline yang
  didukung API Resolve scripting (`Timeline.DeleteClips`). Resolve tidak
  menyediakan API untuk move/trim/split item in-place; gunakan `append_to_timeline`
  dengan `record_frame`/`track_index` untuk menempatkan clip baru, atau edit di UI.
- `resolve_import_timeline` memanggil `MediaPool.ImportTimelineFromFile(filePath,
  importOptions)` dan mengembalikan nama timeline baru. Resolve mengembalikan
  `None` bila format file tidak didukung atau timeline tidak bisa dibuat; bridge
  melaporkannya sebagai `resolve.timeline_import_failed` (bukan `ok: true`),
  dan Resolve versi lama tanpa API itu sebagai `resolve.unsupported_api`.
- `resolve_start_render` meneruskan nilai balik `Project.StartRendering()` apa
  adanya; API mengembalikan `false` bila render tidak bisa dimulai.
- Belum ada tool status/progress render; keenam tool di atas hanya yang
  pemanggilan API-nya terverifikasi di `fusionscript.pyi`.
