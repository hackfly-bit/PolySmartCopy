# Cutover Runbook

Runbook ini dipakai saat parallel run, cutover, dan rollback migrasi Laravel -> Express.

## 1. Tujuan

- Menjalankan Express paralel dengan Laravel.
- Membandingkan hasil insert dan log untuk memastikan parity.
- Melakukan cutover bertahap dengan rollback cepat bila ada anomali.

## 2. Prasyarat

- API Express aktif.
- Worker Express aktif.
- PostgreSQL dan Redis sehat.
- Endpoint internal dapat diakses.
- Kredensial Polymarket sudah tervalidasi.

## 3. Endpoint Operasional

- Health: `GET /health`
- Cutover summary: `GET /internal/cutover-summary`
- Status queue/runtime: `GET /internal/status`
- Shadow audit: `GET /internal/shadow-audit`
- Shadow audit snapshots: `GET /internal/shadow-audit/snapshots`
- Simpan snapshot audit: `POST /internal/shadow-audit/snapshot`
- Lihat rollout efektif: `GET /settings/polymarket/rollout`
- Ubah rollout runtime: `PUT /settings/polymarket/rollout`
- Reset override rollout: `POST /settings/polymarket/rollout/reset`

## 4. Baseline Check

1. Cek health:

```powershell
curl "http://localhost:3000/health"
```

2. Cek mode rollout efektif:

```powershell
curl "http://localhost:3000/settings/polymarket/rollout"
```

3. Cek ringkasan operasional:

```powershell
curl "http://localhost:3000/internal/cutover-summary"
```

Kondisi minimum:
- `database` = `up`
- `redis` = `up`
- `queue:execute:dlq` = `0`
- tidak ada error spike pada `metrics.worker.syncErrors`

## 5. Parallel Run

Target fase ini adalah parity hasil DB dan log dengan Laravel.

1. Set mode aman:

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"read-only\",\"tradeProcessingEnabled\":true,\"fusionProcessingEnabled\":true,\"executionProcessingEnabled\":true,\"orderSyncEnabled\":true}"
```

2. Duplikasi webhook ke Laravel dan Express.
3. Pantau summary umum:

```powershell
curl "http://localhost:3000/internal/cutover-summary"
```

4. Audit per market yang aktif:

```powershell
curl "http://localhost:3000/internal/shadow-audit?marketId=condition_id&minutes=120&recentLimit=30"
```

5. Bandingkan hasil Express terhadap Laravel untuk:
- `wallet_trades`
- `signals`
- `orders`
- `execution_logs`

6. Simpan snapshot bukti parity:

```powershell
curl -X POST "http://localhost:3000/internal/shadow-audit/snapshot" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"marketId\":\"condition_id\",\"minutes\":120,\"recentLimit\":30,\"label\":\"parallel-run-parity\",\"note\":\"Parity check before dry-run submit path\"}"
```

Lanjut hanya jika:
- jumlah insert dan stage log setara secara operasional
- queue tidak menumpuk
- DLQ tetap `0`

## 6. Dry-Run Validation

Target fase ini adalah memvalidasi jalur submit end-to-end tanpa order live.

1. Aktifkan dry-run:

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"dry-run\"}"
```

2. Kirim traffic uji atau webhook produksi terbatas.
3. Verifikasi:
- stage `ORDER_DRY_RUN` muncul
- `orders` tercatat
- `positions` simulasi terbentuk
- tidak ada error auth/rate-limit yang tak wajar

4. Simpan snapshot bukti dry-run:

```powershell
curl -X POST "http://localhost:3000/internal/shadow-audit/snapshot" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"minutes\":60,\"recentLimit\":20,\"label\":\"dry-run-validation\",\"note\":\"Dry-run submit path validated\"}"
```

## 7. Live Cutover

Lakukan hanya setelah parallel run dan dry-run stabil.

1. Pastikan snapshot parity dan dry-run sudah tersimpan.
2. Aktifkan mode live:

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"live\",\"tradeProcessingEnabled\":true,\"fusionProcessingEnabled\":true,\"executionProcessingEnabled\":true,\"orderSyncEnabled\":true}"
```

3. Cutover webhook/traffic ke Express.
4. Pantau intensif:

```powershell
curl "http://localhost:3000/internal/cutover-summary"
```

5. Fokus observasi:
- `queue:execute`
- `queue:execute:dlq`
- `metrics.worker.processedExecution`
- `metrics.worker.syncErrors`
- snapshot terbaru dan `recentExecutionLogs`

## 8. Rollback

Rollback dilakukan jika:
- DLQ mulai terisi
- sync error meningkat
- order gagal submit
- parity log/data menyimpang material

Langkah rollback cepat:

1. Ubah ke `read-only`:

```powershell
curl -X PUT "http://localhost:3000/settings/polymarket/rollout" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"executionMode\":\"read-only\"}"
```

2. Simpan snapshot audit kondisi insiden:

```powershell
curl -X POST "http://localhost:3000/internal/shadow-audit/snapshot" -H "Content-Type: application/json" -H "x-actor: ops" -d "{\"minutes\":30,\"recentLimit\":50,\"label\":\"rollback-incident\",\"note\":\"Rollback triggered due to operational anomaly\"}"
```

3. Alihkan traffic kembali ke Laravel bila perlu.
4. Jika override runtime ingin dibersihkan:

```powershell
curl -X POST "http://localhost:3000/settings/polymarket/rollout/reset" -H "x-actor: ops"
```

## 9. Bukti Yang Harus Tersimpan

- Snapshot parity parallel run
- Snapshot validasi dry-run
- Snapshot sebelum cutover live
- Snapshot saat rollback bila terjadi insiden

Semua snapshot akan tersimpan sebagai `SHADOW_AUDIT_SNAPSHOT` di `execution_logs`.

## 10. Keputusan Go/No-Go

`Go` jika:
- health hijau
- queue stabil
- DLQ kosong
- parity hasil DB/log dapat diterima
- dry-run tervalidasi

`No-Go` jika:
- ada anomali submit/sync
- evidence parity tidak cukup
- rollback belum siap
