/**
 * Kode error stabil server Resolve.
 *
 * Client memakai `code` untuk memutuskan langkah berikutnya — membuka Resolve,
 * memilih timeline, memperbaiki argumen — tanpa mem-parse teks pesan yang bisa
 * berubah. Kode yang sudah ada jangan diganti namanya; cukup tambah yang baru.
 *
 * Helper Python (`python/resolve_bridge.py`) mengirim kode yang sama di stderr,
 * jadi bridge cukup meneruskannya alih-alih mencocokkan teks pesan.
 */
export const RESOLVE_ERROR_CODES = [
  // Lingkungan: Python/helper tidak bisa dipakai.
  "resolve.python_missing",
  "resolve.timeout",
  "resolve.output_too_large",
  "resolve.killed",
  "resolve.bridge_failed",
  "resolve.output_invalid",
  // Aplikasi Resolve / project.
  "resolve.module_missing",
  "resolve.not_running",
  "resolve.project_not_open",
  "resolve.timeline_missing",
  "resolve.timeline_not_found",
  "resolve.set_timeline_failed",
  "resolve.playhead_clip_missing",
  "resolve.node_graph_missing",
  // Isi project.
  "resolve.media_item_not_found",
  "resolve.import_failed",
  "resolve.append_failed",
  "resolve.render_format_rejected",
  "resolve.render_settings_rejected",
  "resolve.render_job_failed",
  "resolve.render_failed",
  // Editing timeline.
  "resolve.timeline_import_failed",
  "resolve.unsupported_api",
  "resolve.timeline_item_not_found",
  "resolve.edit_failed",
  // Argumen request.
  "resolve.invalid_request",
  // Kesalahan di luar dugaan.
  "resolve.internal_error",
  // Kesalahan yang dibentuk SDK (dipakai kedua server).
  "tool.invalid_arguments",
  "tool.output_mismatch",
  "tool.not_found",
] as const;

export type ResolveErrorCode = (typeof RESOLVE_ERROR_CODES)[number];

/** Apakah `value` kode error Resolve yang dikenal (mis. dari helper Python). */
export function isResolveErrorCode(value: unknown): value is ResolveErrorCode {
  return (
    typeof value === "string" &&
    (RESOLVE_ERROR_CODES as readonly string[]).includes(value)
  );
}

/** Error tool dengan kode stabil; `hint` berisi langkah perbaikan singkat. */
export class ResolveError extends Error {
  readonly code: ResolveErrorCode;
  readonly hint?: string;

  constructor(code: ResolveErrorCode, message: string, hint?: string) {
    super(message);
    this.name = "ResolveError";
    this.code = code;
    if (hint !== undefined) this.hint = hint;
  }
}

/**
 * Bentuk hasil MCP untuk sebuah error berkode: teks `Error: ...` untuk client
 * lama plus `structuredContent` berisi `{ code, message, hint? }`.
 */
export function formatToolError(error: ResolveError): {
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
 */
export function fromSdkMessage(message: string): ResolveError {
  if (/input validation error/i.test(message)) {
    return new ResolveError(
      "tool.invalid_arguments",
      message,
      "Pesan menyebut path argumen yang tidak valid.",
    );
  }
  if (/output validation error/i.test(message)) {
    return new ResolveError(
      "tool.output_mismatch",
      message,
      "Output helper Resolve tidak sesuai outputSchema tool; ini bug server, bukan input Anda.",
    );
  }
  if (/tool\b.*\bnot found/i.test(message)) {
    return new ResolveError("tool.not_found", message);
  }
  return new ResolveError("resolve.internal_error", message);
}

/**
 * Pasang shim pada `createToolError` privat SDK. Lihat capcut/errors.ts.
 */
export function installSdkToolErrorShim(server: unknown): void {
  const target = server as { createToolError?: (message: string) => unknown };
  target.createToolError = (message: string) =>
    formatToolError(fromSdkMessage(message));
}
