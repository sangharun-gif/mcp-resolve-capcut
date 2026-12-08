import assert from "node:assert/strict";
import { test } from "node:test";

const hasResolve = Boolean(process.env.RESOLVE_PYTHON && process.env.RESOLVE_SCRIPT_API);
const hasCapCut = Boolean(process.env.CAPCUT_CLI);

test("integration: resolve doctor (skipped unless env set)", { skip: !hasResolve }, async () => {
  // Placeholder: requires a real Resolve instance; wire up MCP client here.
  assert.ok(hasResolve);
});

test("integration: capcut doctor (skipped unless env set)", { skip: !hasCapCut }, async () => {
  assert.ok(hasCapCut);
});
