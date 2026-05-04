# Flow Worker `src/worker/index.ts`

Dokumen ini menjelaskan alur worker berdasarkan graph codebase dan implementasi di `src/worker/index.ts`.
Fokus utamanya adalah:

1. urutan proses worker end-to-end,
2. dependency yang disentuh worker,
3. payload/parameter tiap job dan method,
4. branch kondisi runtime, retry, dan sinkronisasi order.

## Ringkasan Graph

Berdasarkan `graphify-out/GRAPH_REPORT.md`, node `Worker` adalah salah satu hub utama dan menjadi jembatan antara:

- `RedisClient` untuk antrean job dan debounce key,
- `Database` untuk audit trail, wallet trades, signals, lookup market token, dan sync order,
- `FusionEngineService` untuk keputusan execute vs skip,
- `OrderExecutionService` untuk submit order dan sync status order ke Polymarket,
- `RuntimeRolloutService` untuk gate runtime per tahap,
- `MetricsCollector` untuk counter operasional worker.

Secara graf, worker adalah orkestrator pipeline, bukan tempat logika domain berat. Logika domain utama didistribusikan ke service lain, tetapi worker menentukan kapan dan dengan payload apa service-service tersebut dipanggil.

## Ringkasan Flow Terkini (Split by Stage)

### 1. Flow Ingest Wallet Monitor

1. Worker menjalankan `maybeMonitorWalletTrades()` secara periodik.
2. Worker mengambil daftar wallet dari tabel `wallets`.
3. Per wallet, worker memanggil endpoint trade Polymarket (`data-api`).
4. Worker menjaga checkpoint timestamp dan dedupe key di Redis.
5. Hanya trade baru yang valid di-enqueue ke `queue:trades`.
6. Worker menulis audit log `WALLET_MONITOR_POLLED` dan `WALLET_TRADE_DETECTED`.

### 2. Flow Ingest Webhook

1. API webhook menerima trade event dari external source.
2. Sistem melakukan dedupe event berbasis `txHash + logIndex`.
3. Payload webhook di-enqueue ke `queue:trades` dengan `source = webhook`.
4. Webhook tetap dipertahankan sebagai jalur ingest tambahan selain wallet monitor.

### 3. Flow Voting dan Fusion

1. Worker memproses trade job dari `queue:trades`.
2. Worker menormalkan payload, memvalidasi identitas wallet, lalu menolak job invalid (`TRADE_JOB_REJECTED`).
3. Trade valid ditulis ke `wallet_trades` dan diturunkan ke `signals`.
4. Job fusion di-debounce per market lalu masuk `queue:fusion`.
5. Fusion engine melakukan voting multi-wallet (jumlah wallet, bobot wallet, total strength, consensus ratio).
6. Jika voting tidak lolos, keputusan `SKIP`; jika lolos lanjut risk check dan perhitungan order.
7. Jalur LLM saat ini masih stub scorer, tetapi stage audit `LLM_DECISION_REQUESTED`, `LLM_DECISION_COMPLETED`, dan `LLM_DECISION_FALLBACK` sudah tersedia.

### 4. Flow Execute

1. Worker memproses `queue:execute`.
2. Pada mode read-only, execute job di-skip dengan log audit.
3. Pada mode normal, worker memanggil `orderExecutionService.executeOrder()`.
4. Job gagal akan retry sampai batas maksimum, lalu masuk DLQ.

### 5. Flow Sinkronisasi Market Internal

1. Endpoint summary market mengembalikan agregat market + daftar wallet trader per market.
2. Endpoint detail market:
   - `GET /api/internal/markets/:conditionId`
   - `GET /api/internal/markets/:conditionId/wallets`
3. Response detail sudah memuat market summary, signal summary, ringkasan order, ringkasan execution log, dan daftar wallet trader.

## Dependency Utama Worker

| Dependency              | Peran                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| `logger`                | Logging start/stop, debug, info, warning, error                                             |
| `redis`                 | Queue `rpop`, enqueue `lpush`, debounce `exists`/`set`, DLQ                                 |
| `db`                    | Execution logs, wallet trades, signals, market token lookup, raw SQL query, syncable orders |
| `fusionEngineService`   | Mengubah sekumpulan signal menjadi keputusan trading                                        |
| `orderExecutionService` | Eksekusi order ke Polymarket dan sync status order                                          |
| `metricsCollector`      | Mencatat counter worker dan sync                                                            |
| `runtimeRolloutService` | Mengontrol enable/disable trade, fusion, execute, sync secara runtime                       |
| `isMainEntrypoint`      | Menentukan apakah `main()` dijalankan langsung                                              |

## Kontrak Data

### 1. `TradeJob`

Payload yang diambil dari Redis queue `queue:trades`.

| Field       | Tipe              | Wajib | Keterangan                                                       |
| ----------- | ----------------- | ----- | ---------------------------------------------------------------- |
| `id`        | `string`          | Ya    | ID job trade                                                     |
| `txHash`    | `string`          | Ya    | Hash transaksi sumber webhook/trade                              |
| `logIndex`  | `string`          | Ya    | Index log event untuk dedupe/audit                               |
| `market`    | `string`          | Ya    | Market ID, dipakai juga sebagai `conditionId` di flow worker ini |
| `side`      | `'BUY' \| 'SELL'` | Ya    | Arah trade                                                       |
| `size`      | `string`          | Ya    | Ukuran trade mentah, nanti di-parse ke number                    |
| `price`     | `string`          | Ya    | Harga trade mentah, nanti di-parse ke number                     |
| `timestamp` | `number`          | Ya    | Timestamp sumber event                                           |
| `walletId`  | `number`          | Ya\*  | Wallet sumber trade. Job tanpa wallet valid ditolak worker       |
| `walletAddress` | `string`      | Tidak | Address wallet sumber trade                                      |
| `conditionId` | `string`        | Tidak | Condition ID domain market (diutamakan untuk join data)          |
| `tokenId`   | `string`          | Tidak | Token outcome jika tersedia dari sumber trade                    |
| `outcome`   | `string`          | Tidak | Label outcome sumber trade                                       |
| `source`    | `'webhook' \| 'wallet-monitor'` | Tidak | Sumber asal ingest trade |

### 2. `FusionJob`

Payload yang dimasukkan ke Redis queue `queue:fusion`.

| Field         | Tipe              | Wajib | Keterangan                                                  |
| ------------- | ----------------- | ----- | ----------------------------------------------------------- |
| `id`          | `string`          | Ya    | ID job fusion, biasanya format `fusion-${tradeJob.id}`      |
| `marketId`    | `string`          | Ya    | Market target                                               |
| `side`        | `'BUY' \| 'SELL'` | Ya    | Sisi order untuk lookup token dan execute                   |
| `conditionId` | `string`          | Ya    | Condition ID; pada implementasi ini diisi dari `job.market` |

### 3. `ExecuteJob`

Payload yang dimasukkan ke Redis queue `queue:execute`.

| Field         | Tipe              | Wajib | Keterangan                                                 |
| ------------- | ----------------- | ----- | ---------------------------------------------------------- |
| `id`          | `string`          | Ya    | ID job execute, biasanya format `exec-${fusionJob.id}`     |
| `marketId`    | `string`          | Ya    | Market target                                              |
| `conditionId` | `string`          | Ya    | Condition ID untuk lookup market / order execution         |
| `tokenId`     | `string`          | Ya    | Token outcome hasil lookup `getMarketTokenByConditionId()` |
| `side`        | `'BUY' \| 'SELL'` | Ya    | Sisi order                                                 |
| `size`        | `number`          | Ya    | Size final hasil fusion decision                           |
| `price`       | `number`          | Ya    | Price final hasil fusion decision                          |
| `attempts`    | `number`          | Tidak | Jumlah retry yang sudah pernah dilakukan                   |

### 4. `RuntimeRolloutSettings`

Worker membaca runtime settings saat start dan tiap loop.

| Field                                | Tipe                                 | Keterangan                                   |
| ------------------------------------ | ------------------------------------ | -------------------------------------------- |
| `executionMode`                      | `'read-only' \| 'dry-run' \| 'live'` | Mode eksekusi runtime                        |
| `dryRun`                             | `boolean`                            | Turunan dari `executionMode === 'dry-run'`   |
| `isReadOnly`                         | `boolean`                            | Turunan dari `executionMode === 'read-only'` |
| `rollout.tradeProcessingEnabled`     | `boolean`                            | Gate `processTradeJobs()`                    |
| `rollout.fusionProcessingEnabled`    | `boolean`                            | Gate `processFusionJobs()`                   |
| `rollout.executionProcessingEnabled` | `boolean`                            | Gate `processExecuteJobs()`                  |
| `rollout.orderSyncEnabled`           | `boolean`                            | Gate `maybeSyncOpenOrders()`                 |

## Graph Flow Utama

```mermaid
flowchart TD
    A["main()"] --> B["redis.connect()"]
    B --> C["worker.start()"]
    C --> D["runtimeRolloutService.getSettings({ forceRefresh: true })"]
    D --> E["runLoop()"]

    E --> F["getSettings()"]
    F --> G["processTradeJobs(rollout)"]
    G --> H["processFusionJobs(rollout)"]
    H --> I["processExecuteJobs(rollout)"]
    I --> J["maybeSyncOpenOrders(rollout)"]
    J --> K["sleep(500ms)"]
    K --> E

    G --> G1["redis.rpop('queue:trades')"]
    G1 -->|job ada| G2["createExecutionLog('WORKER_RECEIVED')"]
    G2 --> G3["processWalletTrade(job)"]
    G3 --> G4["aggregateSignal(job)"]
    G4 --> G5["scheduleFusionDebounce(job)"]
    G5 --> G6["createExecutionLog('WORKER_COMPLETED')"]

    H --> H1["redis.rpop('queue:fusion')"]
    H1 -->|job ada| H2["createExecutionLog('FUSION_STARTED')"]
    H2 --> H3["getRecentSignals(marketId)"]
    H3 --> H4["getWalletScores(marketId)"]
    H4 --> H5["fusionEngineService.makeDecision(request)"]
    H5 -->|skip atau data tidak lengkap| H6["stop tanpa enqueue execute"]
    H5 -->|execute| H7["db.getMarketTokenByConditionId(conditionId, side)"]
    H7 -->|token ditemukan| H8["enqueueExecuteTrade(job)"]
    H7 -->|token tidak ditemukan| H9["createExecutionLog('FUSION_SKIPPED')"]

    I --> I1["redis.rpop('queue:execute')"]
    I1 -->|job ada| I2{"rollout.isReadOnly?"}
    I2 -->|ya| I3["createExecutionLog('EXECUTE_SKIPPED_READ_ONLY')"]
    I2 -->|tidak| I4["orderExecutionService.executeOrder(request)"]
    I4 -->|success = false| I5["handleExecuteFailure(job, error)"]
    I4 -->|success = true| I6["metricsCollector.incrementWorkerCounter('processedExecution')"]

    J --> J1{"cukup interval 15 detik?"}
    J1 -->|ya| J2["db.getSyncableOrders(100)"]
    J2 --> J3["loop setiap order"]
    J3 --> J4["orderExecutionService.syncOrderStatus(polymarket_order_id)"]
    J4 -->|null atau gagal| J5["metricsCollector.incrementWorkerCounter('syncErrors')"]
```

## Lifecycle Worker

### 1. Entry Point

Saat file dieksekusi sebagai entrypoint utama:

1. `main()` dipanggil.
2. `logger.info('Starting worker process...')`.
3. `redis.connect()` membuka koneksi Redis.
4. `worker.start()` memulai loop worker.

Saat menerima `SIGINT` atau `SIGTERM`:

1. worker menulis log shutdown,
2. `worker.stop()` mengubah flag `running = false`,
3. `redis.close()` dipanggil,
4. `db.close()` dipanggil,
5. proses keluar dengan `process.exit(0)`.

### 2. State Internal Worker

| Properti             | Nilai Awal | Peran                                 |
| -------------------- | ---------- | ------------------------------------- |
| `running`            | `false`    | Menentukan apakah loop terus berjalan |
| `lastOrderSyncAt`    | `0`        | Menyimpan waktu terakhir sync order   |
| `loopIntervalMs`     | `500`      | Delay antar iterasi loop              |
| `syncIntervalMs`     | `15000`    | Minimal jarak antar sync open order   |
| `maxExecuteAttempts` | `3`        | Batas retry execute sebelum masuk DLQ |

## Urutan Loop Utama

Method `runLoop()` melakukan ini selama `running === true`:

1. Ambil `rollout` terbaru dengan `runtimeRolloutService.getSettings()`.
2. Jalankan `processTradeJobs(rollout)`.
3. Jalankan `processFusionJobs(rollout)`.
4. Jalankan `processExecuteJobs(rollout)`.
5. Jalankan `maybeSyncOpenOrders(rollout)`.
6. Jika ada error di salah satu tahap, error ditangkap di level loop dan dicatat dengan `logger.error('Worker loop error', { error })`.
7. Tunggu `sleep(500)` lalu ulangi.

Catatan penting:

- Worker memproses maksimal 1 item per queue per iterasi karena setiap tahap hanya melakukan 1 kali `rpop`.
- Kegagalan di satu tahap tidak menghentikan proses selanjutnya pada iterasi berikutnya.
- Rollout di-refresh setiap iterasi, jadi toggle runtime dapat aktif tanpa restart proses.

## Detail Tahap 1: `processTradeJobs(rollout)`

### Gate

Jika `rollout.rollout.tradeProcessingEnabled === false`, method langsung `return`.

### Input

- Parameter method: `rollout: RuntimeRolloutSettings`
- Sumber data: `redis.rpop('queue:trades')`
- Payload queue: `TradeJob`

### Urutan Detail

1. Ambil satu item dari `queue:trades`.
2. Jika queue kosong, `return`.
3. Parse JSON menjadi `job: TradeJob`.
4. Tulis log info `Processing trade job`.
5. Simpan `startTime = Date.now()`.
6. Tulis execution log:
   - `stage`: `'WORKER_RECEIVED'`
   - `marketId`: `job.market`
   - `walletAddress`: `null`
   - `action`: `'worker'`
   - `status`: `'pending'`
   - `message`: `null`
   - `context`: `{ jobId: job.id, txHash: job.txHash }`
   - `tradeExecuted`: `null`
7. Jalankan `processWalletTrade(job)`.
8. Jalankan `aggregateSignal(job)`.
9. Hitung `executionTime = Date.now() - startTime`.
10. Tulis execution log sukses:

- `stage`: `'WORKER_COMPLETED'`
- `marketId`: `job.market`
- `action`: `'worker'`
- `status`: `'success'`
- `context`: `{ jobId: job.id, executionTimeMs: executionTime }`
- `tradeExecuted`: `true`

1. Increment metric `processedTrades`.

### Jika Gagal

Jika ada error di tahap 6-10:

- log error `Job processing failed`,
- tulis execution log:
  - `stage`: `'WORKER_FAILED'`
  - `marketId`: `job.market`
  - `action`: `'worker'`
  - `status`: `'error'`
  - `message`: `String(error)`
  - `context`: `{ jobId: job.id, error: String(error) }`
  - `tradeExecuted`: `false`

## Detail Tahap 1A: `processWalletTrade(job)`

### Tujuan

Mengubah `TradeJob` menjadi row `wallet_trades`.

### Input

- Parameter method: `job: TradeJob`
- Fallback `walletId`: `job.walletId || 1`

### Transformasi

| Sumber       | Transformasi            | Tujuan           |
| ------------ | ----------------------- | ---------------- |
| `job.price`  | `parseFloat(job.price)` | `price` untuk DB |
| `job.size`   | `parseFloat(job.size)`  | `size` untuk DB  |
| `job.market` | langsung                | `marketId`       |
| `job.side`   | langsung                | `side`           |

### Pemanggilan DB

`db.createWalletTrade(...)` dipanggil dengan parameter:

1. `walletId: number`
2. `marketId: string`
3. `side: string`
4. `price: number`
5. `size: number`

Catatan:

- Method DB sebenarnya mendukung parameter tambahan `conditionId?` dan `tokenId?`, tetapi worker saat ini tidak mengirim dua field tersebut.

### Audit Log

Setelah insert wallet trade, worker menulis:

- `stage`: `'WALLET_TRADE_CREATED'`
- `marketId`: `job.market`
- `action`: `'wallet_trade'`
- `status`: `'success'`
- `context`: `{ txHash: job.txHash, walletId }`
- `tradeExecuted`: `true`

## Detail Tahap 1B: `aggregateSignal(job)`

### Tujuan

Mengubah trade menjadi signal teragregasi dan menjadwalkan fusion.

### Input

- Parameter method: `job: TradeJob`

### Perhitungan Internal

| Nilai       | Rumus                                          |        |     |
| ----------- | ---------------------------------------------- | ------ | --- |
| `direction` | `job.side === 'BUY' ? 1 : -1`                  |        |     |
| `strength`  | `parseFloat(job.size) * parseFloat(job.price)` |        |     |
| `walletId`  | \`job.walletId                                 | <br /> | 1\` |

### Pemanggilan DB

`db.createSignal(...)` dipanggil dengan parameter:

1. `marketId = job.market`
2. `direction = 1 atau -1`
3. `strength = size * price`
4. `walletId`

Catatan:

- Method DB mendukung `conditionId?` dan `tokenId?`, tetapi worker tidak mengirim dua field tersebut.

### Audit Log

Setelah signal dibuat:

- `stage`: `'SIGNAL_AGGREGATED'`
- `marketId`: `job.market`
- `action`: `'signal'`
- `status`: `'success'`
- `context`: `{ signalId: signal.id, direction, strength }`

### Menjadwalkan Fusion

Worker memanggil `scheduleFusionDebounce(...)` dengan payload:

```ts
{
  id: `fusion-${job.id}`,
  marketId: job.market,
  side: job.side,
  conditionId: job.market
}
```

Catatan penting:

- Implementasi saat ini mengasumsikan `job.market` dapat dipakai sebagai `conditionId`.
- Ini penting untuk dipahami saat market ID dan condition ID bukan field yang identik.

## Detail Tahap 1C: `scheduleFusionDebounce(job)`

### Tujuan

Mencegah fusion job yang terlalu sering untuk market yang sama.

### Input

- Parameter method: `job: FusionJob`

### Mekanisme

1. Bentuk key Redis: `debounce:fusion:${job.marketId}`.
2. Cek `redis.exists(debounceKey)`.
3. Jika key belum ada:
   - set key dengan `redis.set(debounceKey, Date.now().toString(), 60)`,
   - enqueue job ke `redis.lpush('queue:fusion', JSON.stringify(job))`,
   - log debug `Fusion debounced scheduled`.
4. Jika key sudah ada:
   - tidak enqueue,
   - log debug `Fusion already debounced, skipping`.

### Efek

- Satu market maksimal menghasilkan satu fusion enqueue per 60 detik selama debounce key masih hidup.

## Detail Tahap 2: `processFusionJobs(rollout)`

### Gate

Jika `rollout.rollout.fusionProcessingEnabled === false`, method langsung `return`.

### Input

- Parameter method: `rollout: RuntimeRolloutSettings`
- Sumber data: `redis.rpop('queue:fusion')`
- Payload queue: `FusionJob`

### Urutan Detail

1. Ambil satu item dari `queue:fusion`.
2. Jika queue kosong, `return`.
3. Parse JSON menjadi `job: FusionJob`.
4. Tulis execution log:
   - `stage`: `'FUSION_STARTED'`
   - `marketId`: `job.marketId`
   - `action`: `'fusion'`
   - `status`: `'pending'`
   - `context`: `{ fusionJobId: job.id, side: job.side }`
5. Ambil signal terbaru dengan `getRecentSignals(job.marketId)`.
6. Ambil bobot wallet dengan `getWalletScores(job.marketId)`.
7. Panggil `fusionEngineService.makeDecision(...)` dengan request:

```ts
{
  marketId: job.marketId,
  conditionId: job.conditionId,
  signals,
  walletScores
}
```

### `getRecentSignals(marketId, seconds = 60)`

Method ini menjalankan SQL:

- filter `market_id = $1`,
- filter `created_at > NOW() - INTERVAL '60 seconds'`,
- urut `created_at DESC`.

Parameter:

| Parameter  | Tipe     | Default |
| ---------- | -------- | ------- |
| `marketId` | `string` | wajib   |
| `seconds`  | `number` | `60`    |

Return:

- `Promise<Signal[]>`

### `getWalletScores(marketId)`

Method ini:

1. mencari wallet yang muncul pada signal di market tersebut,
2. mengambil `w.id` dan `w.weight`,
3. mengubah hasil query menjadi `Record<number, number>`.

Contoh hasil:

```ts
{
  1: 1.2,
  7: 0.8
}
```

### Bentuk Request ke Fusion Engine

`FusionRequest` yang diterima `fusionEngineService.makeDecision()`:

| Field          | Tipe                     | Keterangan                             |
| -------------- | ------------------------ | -------------------------------------- |
| `marketId`     | `string`                 | Market target                          |
| `conditionId`  | `string \| undefined`    | Condition ID                           |
| `tokenId`      | `string \| undefined`    | Tidak diisi oleh worker pada tahap ini |
| `signals`      | `Signal[]`               | Hasil `getRecentSignals()`             |
| `walletScores` | `Record<number, number>` | Bobot wallet per `wallet_id`           |

### Logika di `fusionEngineService.makeDecision()`

Service fusion melakukan:

1. `aggregateSignals(signals, walletScores)`,
2. `sigmoidNormalize(aggregatedScore)`,
3. `getAIScore(marketId, normalizedScore)` yang saat ini mengembalikan `normalizedScore`,
4. hitung `finalScore = normalizedScore * 0.4 + aiScore * 0.6`,
5. `runRiskCheck(marketId, finalScore)`,
6. jika lolos, `calculateOrderParams(marketId, finalScore)`.

Output service:

| Field            | Tipe                             | Keterangan               |
| ---------------- | -------------------------------- | ------------------------ |
| `decision`       | `'EXECUTE' \| 'SKIP' \| 'ERROR'` | Keputusan akhir          |
| `confidence`     | `number`                         | Score akhir              |
| `reason`         | `string`                         | Alasan                   |
| `suggestedSize`  | `number?`                        | Size order jika execute  |
| `suggestedPrice` | `number?`                        | Price order jika execute |

### Branch Setelah Keputusan Fusion

#### A. Jika bukan execute

Jika:

- `decision.decision !== 'EXECUTE'`, atau
- `decision.suggestedSize` kosong, atau
- `decision.suggestedPrice` kosong,

maka worker:

1. log info `Fusion skipped execution`,
2. increment metric `processedFusion`,
3. `return`.

Tidak ada enqueue ke `queue:execute`.

#### B. Jika execute

Worker melakukan lookup token:

```ts
db.getMarketTokenByConditionId(job.conditionId, job.side)
```

Parameter:

1. `conditionId: string`
2. `side: 'BUY' | 'SELL'`

Perilaku lookup:

- `BUY` diterjemahkan menjadi `is_yes = true`,
- `SELL` diterjemahkan menjadi `is_yes = false`.

Jika token tidak ditemukan:

- tulis execution log `FUSION_SKIPPED`,
- `status: 'error'`,
- `message: 'No market token found for condition + side'`,
- `context: { conditionId: job.conditionId, side: job.side }`,
- lalu `return`.

Jika token ditemukan:

worker memanggil `enqueueExecuteTrade(...)` dengan payload:

```ts
{
  id: `exec-${job.id}`,
  marketId: job.marketId,
  conditionId: job.conditionId,
  tokenId: marketToken.token_id,
  side: job.side,
  size: decision.suggestedSize,
  price: decision.suggestedPrice
}
```

Setelah enqueue sukses, metric `processedFusion` di-increment.

## Detail Tahap 2A: `enqueueExecuteTrade(job)`

### Tujuan

Mendorong execute job ke queue Redis.

### Input

- Parameter method: `job: ExecuteJob`

### Aksi

1. `redis.lpush('queue:execute', JSON.stringify(job))`
2. `logger.info('Execute trade enqueued', { executeJobId: job.id, marketId: job.marketId })`

## Detail Tahap 3: `processExecuteJobs(rollout)`

### Gate

Jika `rollout.rollout.executionProcessingEnabled === false`, method langsung `return`.

### Input

- Parameter method: `rollout: RuntimeRolloutSettings`
- Sumber data: `redis.rpop('queue:execute')`
- Payload queue: `ExecuteJob`

### Urutan Detail

1. Ambil satu item dari `queue:execute`.
2. Jika queue kosong, `return`.
3. Parse JSON menjadi `job: ExecuteJob`.
4. Log info `Processing execute job`.
5. Cek `rollout.isReadOnly`.

### Branch `read-only`

Jika `rollout.isReadOnly === true`, worker tidak memanggil `orderExecutionService.executeOrder()`.

Yang dilakukan:

1. tulis execution log:
   - `stage`: `'EXECUTE_SKIPPED_READ_ONLY'`
   - `marketId`: `job.marketId`
   - `action`: `'execute'`
   - `status`: `'success'`
   - `message`: `'Read-only mode enabled: execute job not submitted to Polymarket'`
   - `context`: `{ executeJobId: job.id, executionMode: rollout.executionMode, job }`
   - `tradeExecuted`: `false`
2. log info detail job,
3. increment metric `skippedExecution`,
4. `return`.

### Branch normal

Jika bukan read-only, worker memanggil:

```ts
orderExecutionService.executeOrder({
  marketId: job.marketId,
  conditionId: job.conditionId,
  tokenId: job.tokenId,
  side: job.side,
  size: job.size,
  price: job.price
})
```

### Bentuk `OrderRequest`

| Field         | Tipe              | Keterangan                                                         |
| ------------- | ----------------- | ------------------------------------------------------------------ |
| `marketId`    | `string`          | Market target                                                      |
| `conditionId` | `string`          | Condition ID                                                       |
| `tokenId`     | `string`          | Token outcome                                                      |
| `side`        | `'BUY' \| 'SELL'` | Arah order                                                         |
| `size`        | `number`          | Ukuran final                                                       |
| `price`       | `number`          | Harga final                                                        |
| `accountId`   | `number?`         | Tidak diisi oleh worker; service memilih account aktif jika kosong |

### Ringkasan Alur `orderExecutionService.executeOrder()`

Walau detail submit ada di service lain, parameter yang dikirim worker dipakai untuk langkah berikut:

1. buat execution log `ORDER_SUBMIT`,
2. cek balance melalui `checkBalance(request)`,
3. buat `idempotencyKey`,
4. pilih akun Polymarket aktif,
5. jalankan guard akun/risk,
6. bentuk payload order ke CLOB,
7. simpan row `orders`,
8. branch lagi berdasarkan rollout service internal:
   - `read-only`: order ditandai cancelled,
   - `dry-run`: order disimulasikan,
   - `live`: order benar-benar dikirim ke Polymarket.

Artinya:

- worker hanya melakukan gate `read-only` di level queue execute,
- tetapi service execution masih punya validasi mode tambahan agar aman.

### Hasil Pemanggilan Execute

Jika `result.success === false`:

1. worker memanggil `handleExecuteFailure(job, result.error || 'Unknown execute error')`,
2. proses selesai untuk iterasi ini.

Jika `result.success === true`:

1. increment metric `processedExecution`,
2. tidak ada retry.

Jika method melempar exception:

- worker tetap memanggil `handleExecuteFailure(job, String(error))`.

## Detail Tahap 3A: `handleExecuteFailure(job, errorMessage)`

### Tujuan

Retry execute job sampai batas maksimum, lalu pindah ke dead-letter queue.

### Input

| Parameter      | Tipe         | Keterangan          |
| -------------- | ------------ | ------------------- |
| `job`          | `ExecuteJob` | Job asli yang gagal |
| `errorMessage` | `string`     | Pesan error final   |

### Urutan

1. Hitung `attempts = (job.attempts || 0) + 1`.
2. Bentuk `retryJob = { ...job, attempts }`.
3. Tulis execution log:
   - `stage`: `'EXECUTE_FAILED'`
   - `marketId`: `job.marketId`
   - `action`: `'execute'`
   - `status`: `attempts >= 3 ? 'error' : 'pending'`
   - `message`: `errorMessage`
   - `context`: `{ executeJobId: job.id, attempts }`
   - `tradeExecuted`: `false`

### Branch Retry

Jika `attempts >= maxExecuteAttempts` yaitu `3`:

1. push ke `redis.lpush('queue:execute:dlq', JSON.stringify(retryJob))`
2. log error `Execute job moved to DLQ`
3. selesai

Jika `attempts < 3`:

1. push lagi ke `redis.lpush('queue:execute', JSON.stringify(retryJob))`
2. log warning `Execute job requeued`

## Detail Tahap 4: `maybeSyncOpenOrders(rollout)`

### Gate

Method ini akan `return` jika salah satu kondisi berikut terpenuhi:

1. `rollout.rollout.orderSyncEnabled === false`
2. `Date.now() - lastOrderSyncAt < syncIntervalMs`

### Input

- Parameter method: `rollout: RuntimeRolloutSettings`

### Urutan Detail

1. Ambil `now = Date.now()`.
2. Cek apakah selisih dari sync terakhir kurang dari `15000 ms`.
3. Jika ya, `return`.
4. Jika tidak, set `lastOrderSyncAt = now`.
5. Ambil order dengan `db.getSyncableOrders(100)`.

`getSyncableOrders(limit = 100)` hanya mengambil order dengan:

- `status IN ('pending', 'open')`
- `polymarket_order_id IS NOT NULL`
- urut `created_at DESC`
- `LIMIT 100`

1. Jika tidak ada order, `return`.
2. Increment metric `syncRuns`.
3. Loop tiap order:
   - jika `order.polymarket_order_id` kosong, skip,
   - jika ada, panggil `orderExecutionService.syncOrderStatus(order.polymarket_order_id)`.
4. Jika hasil sync falsy (`null`), increment metric `syncErrors`.

### Ringkasan `syncOrderStatus(orderId)`

Service sync melakukan:

1. fetch order dari Polymarket client,
2. mapping status eksternal ke internal:
   - `FILLED -> filled`
   - `CANCELLED -> cancelled`
   - `EXPIRED -> expired`
   - selain itu `pending`
3. cari order internal berdasarkan `polymarket_order_id`,
4. update status row order,
5. reconcile position,
6. tulis execution log `ORDER_SYNCED`.

## Peta Queue dan Redis Key

| Key                           | Tipe      | Dipakai Oleh                                      | Fungsi                          |
| ----------------------------- | --------- | ------------------------------------------------- | ------------------------------- |
| `queue:trades`                | List      | `processTradeJobs()`                              | Antrean trade mentah masuk      |
| `queue:fusion`                | List      | `scheduleFusionDebounce()`, `processFusionJobs()` | Antrean evaluasi fusion         |
| `queue:execute`               | List      | `enqueueExecuteTrade()`, `processExecuteJobs()`   | Antrean eksekusi order          |
| `queue:execute:dlq`           | List      | `handleExecuteFailure()`                          | Dead-letter queue execute gagal |
| `debounce:fusion:${marketId}` | Key biasa | `scheduleFusionDebounce()`                        | Guard debounce fusion 60 detik  |

## Peta Metrics Worker

| Counter              | Dinaikkan Saat                                               |
| -------------------- | ------------------------------------------------------------ |
| `processedTrades`    | Trade job berhasil diproses sampai selesai                   |
| `processedFusion`    | Fusion selesai diputuskan, baik execute maupun skip          |
| `processedExecution` | Execute order sukses                                         |
| `syncRuns`           | Sync open orders mulai berjalan dan ada order untuk diproses |
| `syncErrors`         | `syncOrderStatus()` mengembalikan hasil falsy                |
| `skippedExecution`   | Execute job dilewati karena mode `read-only`                 |

## Peta Audit Log Worker

| Stage                       | Lokasi                                  | Arti                                          |
| --------------------------- | --------------------------------------- | --------------------------------------------- |
| `WORKER_RECEIVED`           | `processTradeJobs()`                    | Worker menerima trade job                     |
| `WORKER_COMPLETED`          | `processTradeJobs()`                    | Trade job selesai diproses                    |
| `WORKER_FAILED`             | `processTradeJobs()`                    | Trade job gagal                               |
| `WALLET_TRADE_CREATED`      | `processWalletTrade()`                  | Wallet trade berhasil ditulis                 |
| `SIGNAL_AGGREGATED`         | `aggregateSignal()`                     | Signal berhasil dibuat                        |
| `FUSION_STARTED`            | `processFusionJobs()` dan fusion engine | Proses fusion dimulai                         |
| `FUSION_SKIPPED`            | `processFusionJobs()`                   | Lookup token gagal                            |
| `FUSION_DECISION`           | `FusionEngineService`                   | Fusion menghasilkan keputusan execute         |
| `FUSION_ERROR`              | `FusionEngineService`                   | Fusion error                                  |
| `RISK_REJECTED`             | `FusionEngineService`                   | Risk check menolak                            |
| `EXECUTE_SKIPPED_READ_ONLY` | `processExecuteJobs()`                  | Execute job tidak diteruskan karena read-only |
| `EXECUTE_FAILED`            | `handleExecuteFailure()`                | Execute gagal dan diretry / dikirim ke DLQ    |
| `ORDER_SUBMIT`              | `OrderExecutionService`                 | Submit order dimulai                          |
| `ORDER_REJECTED`            | `OrderExecutionService`                 | Order ditolak balance/guard                   |
| `ORDER_SKIPPED_READ_ONLY`   | `OrderExecutionService`                 | Service execution tetap mengamankan read-only |
| `ORDER_DRY_RUN`             | `OrderExecutionService`                 | Simulasi order tanpa submit live              |
| `ORDER_SYNCED`              | `syncOrderStatus()`                     | Sinkronisasi order berhasil                   |

## Ringkasan End-to-End

Secara sederhana, flow worker adalah:

1. ambil trade mentah dari Redis,
2. tulis `wallet_trades`,
3. turunkan signal,
4. debounce dan enqueue fusion,
5. fusion membaca signal + wallet score,
6. fusion memutuskan execute atau skip,
7. jika execute, lookup token outcome dan enqueue execute,
8. execute job dikirim ke service order,
9. jika gagal, retry maksimal 3 kali lalu masuk DLQ,
10. secara periodik order pending/open di-sync ke status Polymarket.

## Catatan Implementasi Penting

1. Worker memproses satu item per queue per loop; throughput sangat dipengaruhi `loopIntervalMs` dan kecepatan service downstream.
2. `job.market` dipakai juga sebagai `conditionId` saat menjadwalkan fusion; ini asumsi domain yang perlu dijaga konsisten.
3. `processExecuteJobs()` melakukan gate `read-only`, tetapi `OrderExecutionService` juga melakukan proteksi mode lagi.
4. Debounce fusion hanya berbasis `marketId`, bukan kombinasi market + side.
5. Retry execute hanya berlaku untuk tahap execute, bukan trade/fusion.
6. Sync order hanya menyentuh order dengan `status` internal `pending/open` dan yang sudah punya `polymarket_order_id`.
