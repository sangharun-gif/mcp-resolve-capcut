import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("contract: resolve doctor output shape", async () => {
  const { doctorOutput } = await import(root + "/packages/resolve-server/dist/outputs.js");
  const z = await import("zod");
  const schema = z.z.object(doctorOutput);
  const sample = {
    ok: true,
    python: { available: true, path: "/usr/bin/python3", version: "3.11.0" },
    resolve_module: { available: true },
    resolve_running: { running: false },
    project_open: { open: false, name: "" },
    capcut_cli: { available: true, path: "/bin/capcut-cli", version: "0.39.0" },
    paths: { resolve_script_api: "/api", modules_exists: true },
  };
  const parsed = schema.parse(sample);
  assert.equal(parsed.ok, true);
});

test("contract: capcut doctor output shape", async () => {
  const { doctorOutput } = await import(root + "/packages/capcut-server/dist/outputs.js");
  const z = await import("zod");
  const schema = z.z.object(doctorOutput);
  const sample = {
    ok: true,
    binary: { available: true, path: "/bin/capcut-cli", version: "0.39.0" },
    node: { version: "v20.0.0" },
  };
  const parsed = schema.parse(sample);
  assert.equal(parsed.ok, true);
});
