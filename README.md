# Polymarket JS (Express + Bun)

Backend Express.js untuk migrasi dari Laravel ke arsitektur:
- API Layer
- Worker Layer
- Infrastructure Layer

Project ini memakai Bun runtime, PostgreSQL, Redis, dan Polymarket CLOB SDK.

Runbook operasional cutover tersedia di `CUTOVER.md`.

## 1. Prasyarat

- Windows 11
- Bun terbaru
- PostgreSQL aktif
- Redis aktif

## 2. Install Dependency

```powershell
bun install
```

## 3. Konfigurasi Environment

Salin `.env.example` menjadi `.env`, lalu isi nilainya.

Minimal yang wajib:
- `DATABASE_URL`
- `REDIS_URL`
- `POLYMARKET_HOST`
- `POLYMARKET_CHAIN_ID`
- `PORT`

Untuk live trading:
- `POLYMARKET_API_KEY`
- `POLYMARKET_API_SECRET`
- `WALLET_PRIVATE_KEY`

Untuk simulasi:
- `DRY_RUN=true`

Untuk rollout/cutover yang lebih formal:
- `EXECUTION_MODE=read-only|dry-run|live`
- `ENABLE_TRADE_PROCESSING=true|false`
- `ENABLE_FUSION_PROCESSING=true|false`
- `ENABLE_EXECUTION_PROCESSING=true|false`
- `ENABLE_ORDER_SYNC=true|false`

## 4. Menjalankan Aplikasi

Jalankan API:

```powershell
bun run dev
```

Jalankan worker (terminal terpisah):

```powershell
bun run worker
```

Jalankan UI SvelteKit (terminal terpisah):

```powershell
cd ui
bun run dev
```

Halaman UI yang sudah tersedia:
- `http://localhost:5173/` (`Dashboard`)
- `http://localhost:5173/positions` (`Position`)
- `http://localhost:5173/markets` (`Market`)
- `http://localhost:5173/execution` (`System Status`)
- `http://localhost:5173/audit` (`Shadow Audit`)
- `http://localhost:5173/logs` (`Log Activity`)
- `http://localhost:5173/logs/{id}` (`Execution Log Detail`)
- `http://localhost:5173/rollout` (`Runtime Control`)
- `http://localhost:5173/accounts` (`Akun Setting`)

Jika API backend tidak berjalan di `http://localhost:3000`, set env UI:

```powershell
cd ui
$env:VITE_API_BASE_URL="http://localhost:3000"
bun run dev
```

Build:

```powershell
bun run build
```

Typecheck:

```powershell
bun run typecheck
```

Typecheck UI:

```powershell
cd ui
bun run check
```

## 5. Endpoint Penting

- Health: `GET /health`
- Readiness: `GET /health/ready`
- Cutover summary: `GET /internal/cutover-summary`
- Webhook: `POST /api/webhooks/polymarket`
- Metrics internal: `GET /internal/metrics`
- Markets internal: `GET /internal/markets`
- Positions internal: `GET /internal/positions`
- Execution logs internal: `GET /internal/execution-logs`
- Execution log detail internal: `GET /internal/execution-logs/:id`
- Shadow audit internal: `GET /internal/shadow-audit`
- Shadow audit snapshots: `GET /internal/shadow-audit/snapshots`
- Create shadow audit snapshot: `POST /internal/shadow-audit/snapshot`
- Status internal: `GET /internal/status`
- Rollout settings: `GET /settings/polymarket/rollout`
- Update rollout settings: `PUT /settings/polymarket/rollout`
- Reset rollout settings: `POST /settings/polymarket/rollout/reset`

Contoh URL lokal:
- `http://localhost:3000/health`
- `http://localhost:3000/health/ready`
- `http://localhost:3000/internal/cutover-summary`
- `http://localhost:3000/internal/metrics`
- `http://localhost:3000/internal/markets`
- `http://localhost:3000/internal/positions`
- `http://localhost:3000/internal/execution-logs`
- `http://localhost:3000/internal/shadow-audit`
- `http://localhost:3000/internal/shadow-audit/snapshots`
- `http://localhost:3000/internal/status`
- `http://localhost:3000/settings/polymarket/rollout`

## 6. Contoh Test Webhook

```powershell
curl -X POST "http://localhost:3000/api/webhooks/polymarket" -H "Content-Type: application/json" -d "{\"txHash\":\"0xabc\",\"logIndex\":\"1\",\"market\":\"condition_id\",\"side\":\"BUY\",\"size\":\"100\",\"price\":\"0.55\",\"timestamp\":1735689600}"
```

## 7. Mode Operasional

Mode yang tersedia:
- `EXECUTION_MODE=read-only`
  - pipeline webhook -> trade -> signal -> fusion tetap jalan
  - execute job tetap bisa dikonsumsi worker, tetapi submit ke Polymarket akan di-skip
  - cocok untuk shadow-run dan rollback-safe observability
- `EXECUTION_MODE=dry-run`
  - order dibuat secara simulasi
  - posisi dan execution log tetap tercatat untuk validasi flow end-to-end
- `EXECUTION_MODE=live`
  - order benar-benar dikirim ke Polymarket

Kompatibilitas lama:
- jika `EXECUTION_MODE` tidak diisi dan `DRY_RUN=true`, sistem otomatis memakai mode `dry-run`
- jika `EXECUTION_MODE` diisi, nilainya menjadi sumber utama dan akan override perilaku `DRY_RUN`

Jika mode aktif adalah `dry-run`:
- Worker tetap memproses queue seperti normal
- Validasi balance tetap jalan
- Order tidak dikirim ke Polymarket
- Sistem membuat log `ORDER_DRY_RUN`
- `orderId` simulasi dikembalikan (`dryrun-...`)

Jika mode aktif adalah `read-only`:
- Worker membuat log `EXECUTE_SKIPPED_READ_ONLY`
- Order tidak dikirim ke Polymarket
- Queue status tetap bisa dipantau untuk kebutuhan cutover

Override runtime:
- `system_settings` dapat override mode dan flag rollout tanpa restart proses
- override ini dibaca oleh API dan worker dengan cache singkat
- reset override akan mengembalikan perilaku ke nilai `.env`

## 8. Endpoint Rollout Admin

Lihat mode efektif saat ini:

```powershell
curl "http://localhost:3000/settings/polymarket/rollout"
```

Aktifkan shadow-run aman (`read-only`):

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"read-only\",\"tradeProcessingEnabled\":true,\"fusionProcessingEnabled\":true,\"executionProcessingEnabled\":true,\"orderSyncEnabled\":true}"
```

Aktifkan dry-run end-to-end:

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"dry-run\"}"
```

Aktifkan live penuh:

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"live\",\"tradeProcessingEnabled\":true,\"fusionProcessingEnabled\":true,\"executionProcessingEnabled\":true,\"orderSyncEnabled\":true}"
```

Rollback cepat ke mode aman:

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"read-only\"}"
```

Reset semua override ke `.env`:

```powershell
curl -X POST "http://localhost:3000/settings/polymarket/rollout/reset" -H "x-actor: ops"
```

## 9. Shadow Audit

Ringkasan compare hasil insert/log Express untuk parallel run:

```powershell
curl "http://localhost:3000/internal/shadow-audit"
```

Audit per market selama 120 menit terakhir:

```powershell
curl "http://localhost:3000/internal/shadow-audit?marketId=condition_id&minutes=120&recentLimit=30"
```

Simpan snapshot audit ke `execution_logs`:

```powershell
curl -X POST "http://localhost:3000/internal/shadow-audit/snapshot" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"marketId\":\"condition_id\",\"minutes\":120,\"recentLimit\":30,\"label\":\"parallel-run-check\",\"note\":\"Comparing Express against Laravel before cutover\"}"
```

Lihat histori snapshot audit:

```powershell
curl "http://localhost:3000/internal/shadow-audit/snapshots?marketId=condition_id&limit=20"
```

Respons audit mencakup:
- ringkasan `wallet_trades`, `signals`, `orders`, dan `execution_logs`
- breakdown stage `execution_logs`
- breakdown per market untuk window waktu yang dipilih
- sampel `recentExecutionLogs` untuk inspeksi payload/log terbaru
- snapshot tersimpan sebagai stage `SHADOW_AUDIT_SNAPSHOT` di `execution_logs`

## 10. Cutover Summary

Endpoint ringkasan operasional tunggal:

```powershell
curl "http://localhost:3000/internal/cutover-summary"
```

Ringkasan per market:

```powershell
curl "http://localhost:3000/internal/cutover-summary?marketId=condition_id&minutes=120&recentLimit=10"
```

Respons summary mencakup:
- health database dan Redis
- mode rollout efektif
- panjang queue dan DLQ
- snapshot metrics worker/request
- hasil `shadowAudit` realtime untuk window yang dipilih
- `latestSnapshot` audit terakhir sebagai bukti cutover/rollback

## 11. Alur Singkat

1. Webhook masuk ke API
2. Deduplikasi via Redis (`dedupe:{txHash}:{logIndex}`)
3. Job masuk ke `queue:trades`
4. Worker proses trade -> signal -> fusion
5. Jika eligible, job masuk `queue:execute`
6. Order dieksekusi (atau disimulasikan jika dry-run)
7. Status tersimpan di PostgreSQL (`orders`, `execution_logs`, dst.)

## 12. Runbook Cutover

1. Set mode `read-only`, lalu jalankan webhook dan worker Express paralel dengan Laravel.
2. Pantau `GET /internal/cutover-summary` sebagai layar utama operasional.
3. Bandingkan `execution_logs`, `orders`, `wallet_trades`, dan `signals` antara flow lama dan baru.
4. Gunakan `GET /internal/shadow-audit` per market/window untuk membandingkan hasil insert dan stage log Express.
5. Simpan hasil pembanding penting via `POST /internal/shadow-audit/snapshot` agar ada jejak audit cutover.
6. Pantau `GET /internal/status` untuk memastikan queue tidak menumpuk dan Redis sehat.
7. Pindah ke `dry-run` untuk validasi submit path end-to-end tanpa order live.
8. Jika hasil konsisten, ubah ke `live` saat cutover final.
9. Jika ada anomali, ubah cepat kembali ke `read-only` atau reset override.

## 13. Troubleshooting

- `health` degraded:
  - cek `DATABASE_URL`
  - cek `REDIS_URL`
  - pastikan service PostgreSQL/Redis aktif
- Worker tidak memproses:
  - pastikan `bun run worker` berjalan
  - cek `GET /internal/cutover-summary`
  - cek `queue` via `GET /internal/status`
  - verifikasi flag rollout `ENABLE_*`
- Hasil compare belum jelas:
  - panggil `GET /internal/shadow-audit?marketId=...&minutes=...`
  - cocokkan `summary`, `stageBreakdown`, dan `recentExecutionLogs` dengan jalur Laravel
- Mode rollout tidak berubah:
  - cek `GET /settings/polymarket/rollout`
  - pastikan tabel `system_settings` bisa ditulis
  - lihat `execution_logs` stage `ROLLOUT_SETTINGS_UPDATED`
- Gagal auth Polymarket:
  - verifikasi `POLYMARKET_API_KEY`, `POLYMARKET_API_SECRET`, `WALLET_PRIVATE_KEY`
