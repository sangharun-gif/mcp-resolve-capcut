# Troubleshooting

## Environment variables

- `RESOLVE_PYTHON` — Python executable with DaVinciResolveScript module.
- `RESOLVE_SCRIPT_API` — path to Resolve scripting API.
- `CAPCUT_CLI` — path to capcut-cli binary.
- `COMMAND_TIMEOUT_MS` — per-command timeout (default 60000).

## Common issues

- "CLI tidak terdeteksi": run `capcut_doctor` / `resolve_doctor` to see missing paths.
- Render stuck: use `resolve_cancel_render`, then check `resolve_get_render_status`.
- Web UI port in use: set `PORT` env var.

## Self-test

Run `npm run selftest` (typecheck + tests + smoke).
