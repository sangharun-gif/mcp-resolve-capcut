#!/usr/bin/env node
/**
 * Regresi pemetaan 8 tool CapCut -> argv capcut-cli 0.39.1.
 *
 * CLI palsu mencatat argv dan mengembalikan JSON yang sudah terverifikasi pada
 * draft sungguhan. Yang diuji di sini adalah kontrak bridge: urutan positional,
 * nama flag, konversi microsecond -> `ms` (CLI membaca angka polos sebagai
 * detik), positional durasi yang dihilangkan saat 0, dan propagasi error CLI.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { capcutBridgePath } from "./mcp-test-harness.mjs";

const DRAFT = "/tmp/draft_content.json";
const SEG = "7e01a806-490a-4c86-b8b6-c3426331a16c";

// CLI palsu: catat argv, lalu cetak respons dari file JSON (key = argv gabung
// spasi). Respons `{error}` ditulis ke stderr persis seperti capcut-cli.
const FAKE_CLI = `#!/usr/bin/env node
import { appendFileSync, readFileSync } from "node:fs";
const argv = process.argv.slice(2);
appendFileSync(process.env.CAPCUT_TEST_ARGV_LOG, JSON.stringify(argv) + "\\n");
const responses = JSON.parse(readFileSync(process.env.CAPCUT_TEST_RESPONSES, "utf8"));
const response = responses[argv.join(" ")];
if (response === undefined) {
  process.stderr.write(JSON.stringify({ error: "unexpected command: " + argv.join(" ") }));
  process.exit(1);
}
if (response.error !== undefined) {
  process.stderr.write(JSON.stringify({ error: response.error }));
  process.exit(1);
}
process.stdout.write(JSON.stringify(response));
`;

const initOutput = {
  ok: true,
  name: "Proj",
  draft_path: "/tmp/drafts/Proj",
  file_path: "/tmp/drafts/Proj/draft_content.json",
  registered: true,
  canvas: { width: 1080, height: 1920, ratio: "9:16" },
  template: {
    source: "path",
    path: "/tmp/templates/_init",
    app_version: "6.5.0",
    skipped: [],
    reset: [],
    store: { projects: 0, readable: 0, markerless: 0, encrypted: 0, unreadable: 0 },
  },
};

const addVideoOutput = {
  ok: true,
  segment_id: SEG,
  material_id: "1a5372ca-cd25-43b2-8e7f-9dbd16a0938c",
  track_id: "419887d2-a7a8-483d-8868-2930281752f7",
  path: "/tmp/clip.mp4",
  start_us: 1_500_000,
  duration_us: 2_500_000,
  duration_source: "argument",
  width: 320,
  height: 240,
  dimension_source: "flags",
  media_probe: null,
  registration: "draft_materials",
};

const addAudioOutput = {
  ok: true,
  segment_id: "7ed2b06a-4b0d-47f0-afec-e4fbb97b0a8e",
  material_id: "21a39ade-c09e-43ec-aef7-9cd4ec9d1dc6",
  track_id: "4a0dae00-11a4-4a50-bb8d-e2c5de0ff322",
  path: "/tmp/tone.m4a",
  start_us: 5_000_000,
  duration_us: 2_000_000,
  duration_source: "argument",
  media_probe: null,
  registration: "draft_materials",
};

const addTextOutput = {
  ok: true,
  segment_id: "e46534bb-f4a1-49a1-a12c-59f5ac579130",
  material_id: "7229a510-e922-426a-b506-1145e9dc59e9",
  track_id: "0779ea58-789b-49c3-8ed9-6e90415fd244",
  text: "Halo dunia",
  start_us: 1_500_000,
  duration_us: 2_500_000,
};

const transitionOutput = {
  ok: true,
  segmentId: SEG,
  transition_id: "ce942b85-1745-4b73-a701-ac480980b18d",
  name: "Dissolve",
  duration_us: 500_000,
};

const defaultTransitionOutput = { ...transitionOutput, duration_us: 466_666 };

const speedOutput = { ok: true, id: SEG, old_speed: 1, new_speed: 1.5 };

const volumeOutput = { ok: true, id: SEG, old_volume: 1, new_volume: 0.42 };

const scenarios = [
  {
    name: "initDraft memakai --ratio bila canvas tidak eksplisit",
    argv: ["init", "Proj", "--ratio", "9:16"],
    output: initOutput,
    invoke: (bridge) => bridge.initDraft({ name: "Proj", ratio: "9:16" }),
  },
  {
    name: "initDraft memakai --width/--height eksak",
    argv: ["init", "Proj", "--width", "1280", "--height", "720"],
    output: { ...initOutput, canvas: { width: 1280, height: 720, ratio: "16:9" } },
    invoke: (bridge) =>
      bridge.initDraft({ name: "Proj", ratio: "16:9", width: 1280, height: 720 }),
  },
  {
    name: "addVideo meneruskan waktu sebagai ms beserta dimensi dan track",
    argv: [
      "add-video",
      DRAFT,
      "/tmp/clip.mp4",
      "1500ms",
      "2500ms",
      "--width",
      "320",
      "--height",
      "240",
      "--track-name",
      "video",
    ],
    output: addVideoOutput,
    invoke: (bridge) =>
      bridge.addVideo({
        draft_path: DRAFT,
        path: "/tmp/clip.mp4",
        start_us: 1_500_000,
        duration_us: 2_500_000,
        width: 320,
        height: 240,
        track_name: "video",
      }),
  },
  {
    name: "addVideo menghilangkan positional durasi saat 0 (diprobe CLI)",
    argv: ["add-video", DRAFT, "/tmp/clip.mp4", "0ms", "--track-name", "video"],
    output: {
      ...addVideoOutput,
      start_us: 0,
      duration_us: 2_000_000,
      duration_source: "ffprobe",
    },
    invoke: (bridge) =>
      bridge.addVideo({
        draft_path: DRAFT,
        path: "/tmp/clip.mp4",
        start_us: 0,
        duration_us: 0,
        track_name: "video",
      }),
  },
  {
    name: "addAudio meneruskan durasi, volume, dan track",
    argv: [
      "add-audio",
      DRAFT,
      "/tmp/tone.m4a",
      "5000ms",
      "2000ms",
      "--volume",
      "0.8",
      "--track-name",
      "audio",
    ],
    output: addAudioOutput,
    invoke: (bridge) =>
      bridge.addAudio({
        draft_path: DRAFT,
        path: "/tmp/tone.m4a",
        start_us: 5_000_000,
        duration_us: 2_000_000,
        volume: 0.8,
        track_name: "audio",
      }),
  },
  {
    name: "addText meneruskan gaya, posisi, dan track",
    argv: [
      "add-text",
      DRAFT,
      "1500ms",
      "2500ms",
      "Halo dunia",
      "--font-size",
      "18",
      "--color",
      "#FF0000",
      "--align",
      "2",
      "--x",
      "0.25",
      "--y",
      "-0.5",
      "--track-name",
      "text",
    ],
    output: addTextOutput,
    invoke: (bridge) =>
      bridge.addText({
        draft_path: DRAFT,
        text: "Halo dunia",
        start_us: 1_500_000,
        duration_us: 2_500_000,
        font_size: 18,
        color: "#FF0000",
        alignment: 2,
        x: 0.25,
        y: -0.5,
        track_name: "text",
      }),
  },
  {
    name: "addTransition meneruskan slug dan durasi ms",
    argv: ["transition", DRAFT, SEG, "dissolve", "--duration", "500ms"],
    output: transitionOutput,
    invoke: (bridge) =>
      bridge.addTransition({
        draft_path: DRAFT,
        segment_id: SEG,
        slug: "dissolve",
        duration_us: 500_000,
      }),
  },
  {
    name: "addTransition tanpa durasi membiarkan CLI memakai durasi bawaan slug",
    argv: ["transition", DRAFT, SEG, "dissolve"],
    output: defaultTransitionOutput,
    invoke: (bridge) =>
      bridge.addTransition({ draft_path: DRAFT, segment_id: SEG, slug: "dissolve" }),
  },
  {
    name: "setSpeed meneruskan multiplier apa adanya",
    argv: ["speed", DRAFT, SEG, "1.5"],
    output: speedOutput,
    invoke: (bridge) =>
      bridge.setSpeed({ draft_path: DRAFT, segment_id: SEG, multiplier: 1.5 }),
  },
  {
    name: "setVolume tidak berubah",
    argv: ["volume", DRAFT, SEG, "0.42"],
    output: volumeOutput,
    invoke: (bridge) =>
      bridge.setVolume({ draft_path: DRAFT, segment_id: SEG, volume: 0.42 }),
  },
  {
    name: "error CLI diteruskan sebagai Error",
    argv: ["speed", DRAFT, SEG, "0"],
    error: "Speed must be a positive number",
    invoke: (bridge) =>
      bridge.setSpeed({ draft_path: DRAFT, segment_id: SEG, multiplier: 0 }),
  },
];

const dir = await mkdtemp(join(tmpdir(), "capcut-commands-"));
const cliPath = join(dir, "fake-capcut.mjs");
const argvLog = join(dir, "argv.jsonl");
const responsesPath = join(dir, "responses.json");

await writeFile(cliPath, FAKE_CLI);
await chmod(cliPath, 0o755);
await writeFile(
  responsesPath,
  JSON.stringify(
    Object.fromEntries(
      scenarios.map((scenario) => [
        scenario.argv.join(" "),
        scenario.output ?? { error: scenario.error },
      ]),
    ),
  ),
);

process.env.CAPCUT_CLI = cliPath;
process.env.CAPCUT_TEST_ARGV_LOG = argvLog;
process.env.CAPCUT_TEST_RESPONSES = responsesPath;

// Bridge membaca env saat modul dimuat, jadi import setelah env disiapkan.
const { createBridge } = await import(pathToFileURL(capcutBridgePath).href);
const bridge = createBridge();

test("bridge CapCut memetakan 8 tool ke argv capcut-cli", async (t) => {
  try {
    for (const scenario of scenarios) {
      await t.test(scenario.name, async () => {
        if (scenario.error !== undefined) {
          await assert.rejects(scenario.invoke(bridge), {
            message: scenario.error,
          });
          return;
        }
        assert.deepEqual(await scenario.invoke(bridge), scenario.output);
      });
    }

    await t.test("width tanpa height ditolak sebelum CLI dijalankan", () => {
      assert.throws(
        () => bridge.initDraft({ name: "Proj", ratio: "16:9", width: 1280 }),
        /width dan height harus diberikan bersama/,
      );
    });

    await t.test("setiap panggilan memakai argv yang diharapkan", async () => {
      const logged = (await readFile(argvLog, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.deepEqual(
        logged,
        scenarios.map((scenario) => scenario.argv),
      );
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
