# HTML Animation to GIF App & Service

Aplikasi web sekaligus REST API service untuk mengonversi animasi HTML (CSS, SVG, Canvas, WebGL) menjadi file **GIF tajam** menggunakan **Playwright** dan **FFmpeg (2-pass palette)**. Mendukung auto-crop ke elemen tertentu (`selector`) dan otomatisasi klik sebelum perekaman (`actions`).

## Fitur Utama

- **Web Studio UI (`http://localhost:3000`)**: Upload atau tempel HTML, klik tombol **Pilih Area** langsung pada preview untuk mengisi CSS `selector` otomatis, atur durasi/FPS, lalu unduh GIF.
- **REST API (`POST /api/convert`)**: Siap dipakai sebagai microservice terpisah untuk aplikasi lain.
- **Auto-Crop Selector**: Hanya merekam bagian kartu/diagram tertentu tanpa header atau tombol kontrol di luarnya.
- **Pre-Record Actions**: Mendukung klik otomatis berdasarkan CSS selector (`click`), teks tombol (`clickText`), dan jeda (`wait`) sebelum rekaman dimulai.
- **FFmpeg 2-Pass Palette**: Menggunakan `palettegen` + `paletteuse` agar teks kecil dan garis diagram teknis tetap tajam.

## Cara Menjalankan

### Opsi 1: Docker Compose (Paling Praktis — Direkomendasikan)

Tidak perlu install Chromium atau FFmpeg secara manual:

```bash
docker compose up --build
```

Buka browser di `http://localhost:3000`.

### Opsi 2: Lokal Tanpa Docker (Node.js 18+ & FFmpeg)

Pastikan `ffmpeg` sudah terpasang di sistem (`ffmpeg -version`), lalu jalankan:

```bash
npm install
npx playwright install chromium
npm start
```

Buka browser di `http://localhost:3000`.

## Contoh Pemakaian REST API

```bash
curl -X POST http://localhost:3000/api/convert \
  -H "Content-Type: application/json" \
  -d '{
    "html": "<!DOCTYPE html>...",
    "selector": "#diagram-card",
    "viewport": { "width": 1280, "height": 900 },
    "actions": [
      { "clickText": "Jalankan Job Archive DB" },
      { "wait": 300 }
    ],
    "duration": 6,
    "fps": 15,
    "outputWidth": 1000
  }' \
  --output diagram.gif
```

### Parameter `POST /api/convert`

| Parameter | Tipe | Wajib | Keterangan |
| :--- | :--- | :--- | :--- |
| `html` | string | Ya | String HTML lengkap (*self-contained*). |
| `selector` | string | Tidak | CSS selector elemen yang ingin di-crop (contoh: `#diagram-card`). |
| `clip` | object | Tidak | Crop manual `{ x, y, width, height }` jika tidak memakai `selector`. |
| `viewport` | object | Tidak | Ukuran layar virtual `{ width, height }` (default `1280x900`). |
| `actions` | array | Tidak | Aksi sebelum rekam: `{ click }`, `{ clickText }`, `{ wait }`. |
| `duration` | number | Tidak | Durasi rekaman dalam detik (default `5`, maks `20`). |
| `fps` | number | Tidak | Frame per detik (default `15`, rentang `5–30`). |
| `outputWidth` | number | Tidak | Resize lebar GIF output dalam piksel (rasio aspek terjaga). |
| `waitBeforeRecord` | number | Tidak | Jeda (ms) setelah load/actions sebelum mulai merekam (default `300`). |
