# Alur Shorts dari Video Panjang

1. Import media (`resolve_import_media` / `capcut_add_video`).
2. Transkripsi (`capcut caption` atau whisper lokal).
3. Potong segmen (`capcut cut`, `capcut detect-scenes`).
4. Tambah caption (`capcut import-srt`).
5. Render preview (`capcut render` / `resolve_start_render`).
6. Export (`capcut export-timeline`, OTIO ke Resolve).
