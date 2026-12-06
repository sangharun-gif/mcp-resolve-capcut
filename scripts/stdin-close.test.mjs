#!/usr/bin/env node
/**
 * Regresi pembersihan saat client MCP menutup stdin (EOF), bukan SIGTERM.
 *
 * Ini jalur berhenti yang normal di MCP: client menghilang, lalu menutup
 * stdin server. Kalau handler `exit` tidak dipicu, CLI `detached` yang sedang
 * menggantung tetap hidup sebagai proses yatim dan terus menulis ke draft.
 *
 *   npm test
 */
import { test } from "node:test";

import { runHangingCliScenario, skipOnWindows } from "./mcp-test-harness.mjs";

const EXIT_TIMEOUT_MS = 5000;

test(
  "client menutup stdin saat CLI menggantung: server keluar dan CLI beserta cucunya mati",
  { skip: skipOnWindows },
  async () => {
    await runHangingCliScenario({
      prefix: "capcut-stdin-close-",
      clientName: "stdin-close-test",
      // Client pergi: tutup stdin, tanpa mengirim sinyal apa pun.
      stop: (session) => session.server.stdin.end(),
      reason:
        "server tidak keluar setelah stdin ditutup — handler EOF tidak berjalan",
      exitTimeoutMs: EXIT_TIMEOUT_MS,
      cause: "setelah stdin ditutup",
    });
  },
);
