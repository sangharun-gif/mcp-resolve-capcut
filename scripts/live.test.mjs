#!/usr/bin/env node
/**
 * Uji live: memverifikasi bentuk output **nyata** `capcut-cli` dan helper
 * Resolve terhadap `outputSchema` yang didaftarkan tool.
 *
 * Validasinya lewat server MCP sungguhan, bukan salinan schema: SDK menolak
 * hasil yang tidak cocok dengan outputSchema, jadi tool call sukses berarti
 * bentuk output aplikasi asli sudah sesuai kontrak.
 *
 * Semua uji di sini **opt-in** — tanpa env di bawah, seluruh berkas dilewati:
 *
 *   CAPCUT_LIVE_DRAFT     path draft_content.json yang sudah ada; diuji baca
 *                         (`capcut_get_draft_info`) tanpa mengubah draft.
 *   CAPCUT_LIVE_PROJECT   nama project BARU; harness menjalankan `init`
 *                         (mendaftarkan project ke CapCut), lalu menambah teks.
 *   CAPCUT_LIVE_MEDIA     opsional, file video/gambar; mengaktifkan add-video
 *                         beserta transition/speed/volume pada segment itu.
 *   CAPCUT_LIVE_AUDIO     opsional, file audio; mengaktifkan add-audio.
 *   RESOLVE_LIVE=1        menguji `resolve_list_projects` lewat helper Python
 *                         sungguhan (Resolve harus berjalan).
 *
 * Bila aplikasinya tidak tersedia (binary capcut-cli/Python tidak ada, Resolve
 * tidak berjalan), subtes dilewati dengan pesan dari aplikasinya — bukan
 * dianggap gagal. Mismatch bentuk output tetap gagal.
 *
 *   CAPCUT_LIVE_DRAFT=/path/draft_content.json npm test
 *   RESOLVE_LIVE=1 npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";

import {
  capcutServerPath,
  openMcpSession,
  resolveServerPath,
} from "./mcp-test-harness.mjs";

/** Env path: string kosong/spasi dianggap tidak diset. */
const envPath = (name) => process.env[name]?.trim() || undefined;

/** Nilai env dianggap mengaktifkan bila `1`, `true`, atau `yes`. */
const enabled = (name) => /^(1|true|yes)$/i.test(process.env[name] ?? "");

const CAPCUT_DRAFT = envPath("CAPCUT_LIVE_DRAFT");
const CAPCUT_PROJECT = envPath("CAPCUT_LIVE_PROJECT");
const CAPCUT_MEDIA = envPath("CAPCUT_LIVE_MEDIA");
const CAPCUT_AUDIO = envPath("CAPCUT_LIVE_AUDIO");
const RESOLVE_LIVE = enabled("RESOLVE_LIVE");

/** CLI/impor bisa lambat (probe media, membuka project), jadi batasnya longgar. */
const LIVE_TIMEOUT_MS = 120_000;

/**
 * Kode error yang berarti "aplikasinya tidak tersedia": subtes dilewati, bukan
 * digagalkan. Kode ini stabil, jadi tidak perlu mencocokkan teks pesan.
 */
const UNAVAILABLE_CODES = new Set([
  "capcut.binary_missing",
  "capcut.spawn_failed",
  "resolve.python_missing",
  "resolve.module_missing",
  "resolve.not_running",
]);

const capcutSkip =
  CAPCUT_DRAFT || CAPCUT_PROJECT
    ? false
    : "set CAPCUT_LIVE_DRAFT (uji baca) atau CAPCUT_LIVE_PROJECT (buat draft baru lalu uji tulis)";
const resolveSkip = RESOLVE_LIVE ? false : "set RESOLVE_LIVE=1 untuk menguji helper Resolve sungguhan";

/** Alasan skip pertama yang terisi; `false` bila tidak ada yang menghalangi. */
const blocked = (...reasons) => reasons.find(Boolean) ?? false;

/**
 * Alasan skip bila path env tidak menunjuk file yang ada; `false` bila env
 * tidak diset (subtes memang tidak relevan) atau file-nya ada.
 *
 * Tanpa ini, env yang salah ketik berujung pada error CLI yang membingungkan.
 */
function fileError(variable, path) {
  if (!path) return false;
  try {
    // Direktori juga lolos `existsSync`, padahal CLI butuh file draft/media.
    return statSync(path).isFile() ? false : `${variable} bukan file: ${path}`;
  } catch {
    return `${variable} tidak ditemukan: ${path}`;
  }
}

/**
 * Panggil tool lewat server dan kembalikan `structuredContent`-nya.
 *
 * Hasil error karena aplikasi tidak tersedia melewati subtes dengan pesan
 * aplikasinya; error lain dianggap kegagalan (pesan CLI diteruskan apa adanya).
 */
async function callTool(session, t, name, args, id) {
  const { error, result } = await session.request(id, "tools/call", {
    name,
    arguments: args,
  });
  if (error) throw new Error(`${name}: ${error.message}`);
  if (!result.isError) return result.structuredContent;

  const { code, message } = result.structuredContent ?? {};
  if (UNAVAILABLE_CODES.has(code)) {
    t.skip(`aplikasi tidak tersedia (${code}): ${message}`);
    return undefined;
  }
  throw new Error(`${name} gagal (${code ?? "tanpa kode"}): ${message ?? "tanpa pesan"}`);
}

test("bentuk output nyata CapCut cocok dengan outputSchema", { skip: capcutSkip }, async (t) => {
  const session = openMcpSession({
    scriptPath: capcutServerPath,
    clientName: "live-capcut",
    requestTimeoutMs: LIVE_TIMEOUT_MS,
  });
  let id = 2;
  const call = (sub, name, args) => callTool(session, sub, name, args, id++);

  let draftPath;
  let videoSegment;

  try {
    await session.initialize();

    if (CAPCUT_DRAFT) {
      await t.test(
        "capcut_get_draft_info",
        { skip: fileError("CAPCUT_LIVE_DRAFT", CAPCUT_DRAFT) },
        async (sub) => {
          const info = await call(sub, "capcut_get_draft_info", { draft_path: CAPCUT_DRAFT });
          if (!info) return;
          assert.equal(typeof info.id, "string", "id draft bukan string");
          assert.equal(typeof info.segments, "number", "segments bukan number");
          assert.ok(Array.isArray(info.material_summary), "material_summary bukan array");
        },
      );
    }

    if (CAPCUT_PROJECT) {
      await t.test("capcut_init_draft", async (sub) => {
        const init = await call(sub, "capcut_init_draft", { name: CAPCUT_PROJECT });
        if (!init) return;
        assert.equal(typeof init.draft_path, "string", "draft_path inisialisasi aneh");
        assert.match(init.file_path, /draft_content\.json$/, "file_path inisialisasi aneh");
        draftPath = init.draft_path;
      });

      const initReason =
        draftPath === undefined
          ? "capcut_init_draft belum berhasil (lihat subtes di atas)"
          : false;

      await t.test("capcut_add_text", { skip: initReason }, async (sub) => {
        const text = await call(sub, "capcut_add_text", {
          draft_path: draftPath,
          text: "live-test",
          start_us: 0,
          duration_us: 1_000_000,
        });
        if (!text) return;
        assert.ok(text.segment_id, "add-text tidak mengembalikan segment_id");
      });

      const mediaSkip = CAPCUT_MEDIA
        ? fileError("CAPCUT_LIVE_MEDIA", CAPCUT_MEDIA)
        : "set CAPCUT_LIVE_MEDIA ke file video/gambar";

      await t.test("capcut_add_video", { skip: blocked(initReason, mediaSkip) }, async (sub) => {
        const clip = await call(sub, "capcut_add_video", {
          draft_path: draftPath,
          path: CAPCUT_MEDIA,
          start_us: 0,
          duration_us: 0, // 0 = CLI memprobe durasi file
        });
        if (clip) videoSegment = clip.segment_id;
      });

      // Tool yang butuh segment video hasil add-video; parameter berbeda per tool.
      const noVideo = videoSegment
        ? false
        : blocked(initReason, mediaSkip, "add-video tidak menghasilkan segment_id");

      for (const [name, extra] of [
        ["capcut_add_transition", { slug: "Dissolve" }],
        ["capcut_set_speed", { multiplier: 1.5 }],
        ["capcut_set_volume", { volume: 0.5 }],
      ]) {
        await t.test(name, { skip: noVideo }, async (sub) => {
          await call(sub, name, {
            draft_path: draftPath,
            segment_id: videoSegment,
            ...extra,
          });
        });
      }

      const audioSkip = CAPCUT_AUDIO
        ? fileError("CAPCUT_LIVE_AUDIO", CAPCUT_AUDIO)
        : "set CAPCUT_LIVE_AUDIO ke file audio";

      await t.test("capcut_add_audio", { skip: blocked(initReason, audioSkip) }, async (sub) => {
        await call(sub, "capcut_add_audio", {
          draft_path: draftPath,
          path: CAPCUT_AUDIO,
          start_us: 0,
          duration_us: 0,
        });
      });
    }
  } finally {
    session.stop();
  }
});

test("bentuk output nyata helper Resolve cocok dengan outputSchema", { skip: resolveSkip }, async (t) => {
  const session = openMcpSession({
    scriptPath: resolveServerPath,
    clientName: "live-resolve",
    requestTimeoutMs: LIVE_TIMEOUT_MS,
  });

  try {
    await session.initialize();
    const projects = await callTool(session, t, "resolve_list_projects", {}, 2);
    if (!projects) return;
    assert.ok(Array.isArray(projects.projects), "projects bukan array");
  } finally {
    session.stop();
  }
});
