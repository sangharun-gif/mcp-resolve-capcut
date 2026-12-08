# Web UI API (Panel Kontrol MCP)

Endpoint lokal (127.0.0.1):

- `GET /` — UI HTML + katalog perintah.
- `GET /api/commands` — katalog perintah Resolve/CapCut.
- `GET /api/health` — daftar handler dan status CSRF.
- `GET /api/diagnostic-bundle` — bundle diagnostik (env non-sensitif, doctor, audit).
- `POST /api/run` — menjalankan perintah (butuh CSRF).
- `GET /api/resolve-status` — cek Resolve siap.

Semua mutasi dilindungi CSRF dan audit log.
