# Web UI Lokal

Panel web sederhana untuk menjalankan tool MCP Resolve dan CapCut.

## Menjalankan

Dari root proyek:

```bash
npm run build
PORT=3000 HOST=127.0.0.1 node web/server.mjs
```

Lalu buka:

```text
http://127.0.0.1:3000
```

## Catatan

- Server memeriksa `dist`; jika belum ada atau lebih lama dari `src`,
  `npm run build` dijalankan otomatis.
- Server hanya bind ke `127.0.0.1` (lokal, tidak publik).
- Untuk CapCut, pastikan `CAPCUT_CLI` tersedia atau set env saat menjalankan.
- Untuk Resolve, DaVinci Resolve harus berjalan.
- Jika `PORT` tidak diset, server memakai port 3000. `PORT=0` berarti port acak.