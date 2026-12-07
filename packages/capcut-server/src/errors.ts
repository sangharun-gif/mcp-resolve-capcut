/**
 * Kode error stabil server CapCut.
 *
 * Client memakai `code` untuk memutuskan langkah berikutnya — memasang
 * `capcut-cli`, memperbaiki argumen, atau mengulang nanti — tanpa mem-parse
 * teks pesan yang bisa berubah. Kode yang sudah ada jangan diganti namanya;
 * cukup tambah yang baru.
 */
export type CapCutErrorCode =
  // Lingkungan: binary/CLI tidak bisa dipakai.
  | "capcut.binary_missing"
  | "capcut.spawn_failed"
  | "capcut.timeout"
  | "capcut.output_too_large"
  | "capcut.killed"
  // Hasil CLI.
  | "capcut.command_failed"
  | "capcut.invalid_output"
  // Argumen yang ditolak sebelum CLI dijalankan.
  | "capcut.invalid_arguments"
  // Kesalahan di luar dugaan.
  | "capcut.internal_error"
  // Kesalahan yang dibentuk SDK (dipakai kedua server).
  | "tool.invalid_arguments"
  | "tool.output_mismatch"
  | "tool.not_found";

/** Error tool dengan kode stabil; `hint` berisi langkah perbaikan singkat. */
export class CapCutError extends Error {
  readonly code: CapCutErrorCode;
  readonly hint?: string;

  constructor(code: CapCutErrorCode, message: string, hint?: string) {
    super(message);
    this.name = "CapCutError";
    this.code = code;
    if (hint !== undefined) this.hint = hint;
  }
}

/**
 * Bentuk hasil MCP untuk sebuah error berkode: teks `Error: ...` untuk client
 * lama plus `structuredContent` berisi `{ code, message, hint? }`.
 *
 * Dipakai baik oleh `fail()` di index.ts maupun oleh shim SDK, supaya bentuknya
 * tidak berbeda antara jalur handler dan jalur validasi SDK.
 */
export function formatToolError(error: CapCutError): {
  isError: true;
  content: [{ type: "text"; text: string }];
  structuredContent: { code: string; message: string; hint?: string };
} {
  return {
    isError: true,
    content: [{ type: "text", text: `Error: ${error.message}` }],
    structuredContent: {
      code: error.code,
      message: error.message,
      ...(error.hint === undefined ? {} : { hint: error.hint }),
    },
  };
}

/**
 * Terjemahkan pesan error buatan SDK jadi kode stabil.
 *
 * SDK membentuk sendiri hasil error untuk validasi argumen/output dan tool yang
 * tidak dikenal. Pencocokan dibuat case-insensitive dan longgar agar tetap
 * berfungsi bila SDK sedikit mengubah format pesannya; bila tidak cocok, kode
 * jatuh ke `capcut.internal_error` (fail-safe, tidak pernah menggagalkan call
 * yang berhasil).
 */
export function fromSdkMessage(message: string): CapCutError {
  if (/input validation error/i.test(message)) {
    return new CapCutError(
      "tool.invalid_arguments",
      message,
      "Pesan menyebut path argumen yang tidak valid.",
    );
  }
  if (/output validation error/i.test(message)) {
    return new CapCutError(
      "tool.output_mismatch",
      message,
      "Output capcut-cli tidak sesuai outputSchema tool; ini bug server, bukan input Anda.",
    );
  }
  if (/tool\b.*\bnot found/i.test(message)) {
    return new CapCutError("tool.not_found", message);
  }
  return new CapCutError("capcut.internal_error", message);
}

/**
 * Pasang shim pada `createToolError` privat SDK supaya hasil error yang dibentuk
 * SDK sendiri (validasi argumen/output, tool tidak dikenal) juga membawa kode
 * stabil di `structuredContent`.
 *
 * Ini satu-satunya titik integrasi dengan metode privat SDK 1.32.x. Bila SDK
 * berubah dan metode itu hilang, assignment ini tetap aman (tidak mematikan
 * server); regresi terdeteksi oleh `scripts/error-codes.test.mjs`.
 */
export function installSdkToolErrorShim(
  server: unknown,
  mapMessage: (message: string) => CapCutError = fromSdkMessage,
): void {
  const target = server as { createToolError?: (message: string) => unknown };
  target.createToolError = (message: string) =>
    formatToolError(mapMessage(message));
}
