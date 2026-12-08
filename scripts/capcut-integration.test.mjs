import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const CLI_SRC = "/tmp/capcut-cli-src/dist/index.js";
const enabled = process.env.CAPCUT_INTEGRATION === "1" && fs.existsSync(CLI_SRC);

if (!enabled) {
  test.skip("capcut integration (set CAPCUT_INTEGRATION=1 with capcut-cli available)", () => {});
} else {
  const cliWrapper = "/tmp/capcut-cli-wrapper.sh";
  fs.writeFileSync(cliWrapper, "#!/bin/sh\nexec node " + CLI_SRC + ' "$@"\n');
  fs.chmodSync(cliWrapper, 0o755);
  process.env.CAPCUT_CLI = cliWrapper;

  const { createBridge } = await import("../packages/capcut-server/dist/capcut-bridge.js");

  test("capcut integration", async () => {
    const bridge = createBridge();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "capcut-int-"));
    const mediaDir = path.join(tmp, "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const videoPath = path.join(mediaDir, "video.mp4");
    const audioPath = path.join(mediaDir, "audio.m4a");

    execFileSync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=30",
      "-f", "lavfi", "-i", "sine=frequency=1000:duration=2",
      "-shortest", "-c:v", "libx264", "-c:a", "aac", videoPath,
    ], { stdio: "ignore" });
    execFileSync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:a", "aac", audioPath,
    ], { stdio: "ignore" });

    const init = await bridge.initDraft({ name: `integration-${Date.now()}`, ratio: "16:9" });
    assert.equal(init.ok, true);
    const draftPath = init.draft_path;

    const video = await bridge.addVideo({
      draft_path: draftPath,
      path: videoPath,
      start_us: 0,
      duration_us: 0,
    });
    assert.equal(video.ok, true);

    const audio = await bridge.addAudio({
      draft_path: draftPath,
      path: audioPath,
      start_us: 0,
      duration_us: 0,
      volume: 0.8,
    });
    assert.equal(audio.ok, true);

    const text = await bridge.addText({
      draft_path: draftPath,
      text: "Hello",
      start_us: 0,
      duration_us: 1_000_000,
      font_size: 8,
      color: "#FFFFFF",
      alignment: 1,
    });
    assert.equal(text.ok, true);

    const speed = await bridge.setSpeed({
      draft_path: draftPath,
      segment_id: video.segment_id,
      multiplier: 1.5,
    });
    assert.equal(speed.ok, true);

    const volume = await bridge.setVolume({
      draft_path: draftPath,
      segment_id: audio.segment_id,
      volume: 0.5,
    });
    assert.equal(volume.ok, true);

    const removed = await bridge.removeSegment({
      draft_path: draftPath,
      segment_id: text.segment_id,
    });
    assert.equal(removed.ok, true);
    assert.equal(removed.removed_segment_id, text.segment_id);

    const lint = await bridge.lint({ draft_path: draftPath });
    assert.equal(typeof lint.ok, "boolean");
    assert.ok(lint.summary);

    const otioPath = path.join(tmp, "timeline.otio");
    const exported = await bridge.exportTimeline({
      draft_path: draftPath,
      output_path: otioPath,
      captions: "skip",
    });
    assert.equal(exported.ok, true);
    assert.ok(fs.existsSync(otioPath));

    const imported = await bridge.importTimeline({
      otio_path: otioPath,
      output_path: path.join(tmp, "imported-draft"),
    });
    assert.equal(imported.ok, true);
    assert.ok(fs.existsSync(imported.file_path));

    const rendered = await bridge.render({
      draft_path: draftPath,
      output_path: path.join(tmp, "preview.mp4"),
      dry_run: true,
    });
    assert.equal(rendered.ok, true);
  });
}