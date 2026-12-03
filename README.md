# Agent Video Animasi → MP4 → Email + Dashboard (100% via browser)

Alur: Planner → Executor → Reviewer → Render MP4 (GitHub Actions) → kirim ke Email → catat ke dashboard.

## Setup (tanpa install di komputer)
1. Buat repo di github.com (PUBLIC, agar GitHub Pages gratis dan video bisa diputar).
2. Upload: `agent.mjs`, `render.mjs`, `README.md`, dan folder `docs/` (`index.html`, `data.json`).
3. Add file > Create new file: `.github/workflows/agent.yml`, tempel isinya, Commit.
4. Settings > Secrets and variables > Actions:
   - Secrets: `ANTHROPIC_API_KEY`, `RESEND_API_KEY` (daftar gratis di resend.com), `MAIL_TO` (email tujuan, pakai email yang sama dengan akun Resend)
   - Variables: `BRAND_NICHE`, `SCHEDULE_MODE` (`hour`/`day`), opsional `MAIL_FROM` (default `Agent Video <onboarding@resend.dev>`; pengirim ini hanya bisa mengirim ke email pemilik akun Resend, untuk email lain verifikasi domain dulu), opsional `TTS_VOICE` (default `id-ID-ArdiNeural`)
5. Settings > Actions > General > Workflow permissions: pilih **Read and write permissions**.
6. Settings > Pages: Source = Deploy from a branch, Branch = `main`, folder `/docs`.
7. Tes: tab Actions > wa-agent > Run workflow. Dashboard: `https://USERNAME.github.io/NAMA-REPO/`

## Catatan
- Gambar scene dibuat via Pollinations (gratis, tanpa API key, kualitas/kecepatan bisa bervariasi; jika gagal, scene memakai kartu warna). Suara: edge-tts. Video: ffmpeg, 720x1280, zoom pelan + subtitle.
- Satu run butuh sekitar 5-15 menit. Run per jam bisa menghabiskan kuota menit Actions di repo private; repo public gratis.
- MP4 disimpan sebagai GitHub Release (bukan di repo) dan dilampirkan ke email jika <= 25 MB; kalau lebih besar, email hanya berisi tautan unduh.
- Ini animasi gaya "gambar bergerak" (Ken Burns), bukan animasi frame-by-frame. Untuk gerak asli, ganti fungsi `image()` di `render.mjs` dengan API generator video.
