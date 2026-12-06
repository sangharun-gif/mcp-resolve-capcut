#!/usr/bin/env node
/**
 * Regresi pembersihan saat server MCP CapCut keluar.
 *
 * Server dijalankan dengan `CAPCUT_CLI` menunjuk wrapper `sh` yang menggantung
 * (`sleep 30` sebagai cucu). Saat sebuah tool call sedang menunggu CLI itu,
 * server dikirimi SIGTERM: server harus keluar dan membunuh CLI beserta
 * turunannya, bukan meninggalkan proses yatim yang menulis ke draft.
 *
 *   npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { runHangingCliScenario, skipOnWindows } from "./mcp-test-harness.mjs";

test(
  "SIGTERM ke server membunuh capcut-cli yang menggantung beserta cucunya",
  { skip: skipOnWindows },
  async () => {
    await runHangingCliScenario({
      prefix: "capcut-shutdown-",
      clientName: "shutdown-test",
      stop: (session) => session.server.kill("SIGTERM"),
      reason: "server tidak keluar setelah SIGTERM",
      exitTimeoutMs: 15000,
      cause: "setelah SIGTERM",
      assertRunning: (session) => {
        assert.ok(
          !session.messages.some((message) => message.id === 2),
          `server tidak boleh menjawab tool call sebelum CLI selesai: ${JSON.stringify(session.messages)}`,
        );
      },
    });
  },
);
