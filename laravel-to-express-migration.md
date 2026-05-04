# Dokumentasi Migrasi Laravel ke Express.js

## 1. Tujuan Dokumen

Dokumen ini dibuat untuk memandu migrasi backend aplikasi dari Laravel ke Express.js dengan fokus utama:

- menjaga schema database PostgreSQL tetap sama,
- meminimalkan risiko putusnya flow API dan queue,
- memetakan modul Laravel yang ada ke modul Express.js,
- merinci flow, alur kerja, dan task implementasi agar bisa langsung dimasukkan ke backlog.

Konteks proyek saat ini:

- backend Laravel 12,
- database PostgreSQL,
- Redis dipakai untuk dedupe, debounce, dan queue,
- endpoint API publik utama saat ini adalah `POST /api/webhooks/polymarket`,
- sisanya mayoritas adalah dashboard internal dan endpoint administrasi,
- integrasi Polymarket sudah ada fondasinya tetapi problem terbesar masih berada di area auth, signing, request CLOB, dan sinkronisasi runtime.

## 2. Ringkasan Sistem Saat Ini

### Entry Point Utama

Backend saat ini memiliki dua kategori endpoint:

1. API publik:
   - `POST /api/webhooks/polymarket`

2. Endpoint web/admin:
   - dashboard,
   - wallets,
   - settings,
   - polymarket account management,
   - monitoring dan history.

### Flow Inti Saat Ini

Alur utama yang berjalan di Laravel:

1. Webhook masuk ke `WebhookController`.
2. Payload di-dedupe dengan Redis menggunakan `txHash` dan `logIndex`.
3. `ProcessWalletTradeJob` menyimpan trade dan membuat signal.
4. `AggregateSignalJob` menghitung `wallet_signal`.
5. `FusionDecisionJob` menggabungkan wallet signal + AI + risk.
6. `ExecuteTradeJob` mengirim order ke Polymarket.
7. `ExecutionLog` menyimpan jejak setiap tahap.

### Masalah yang Perlu Dijawab oleh Migrasi

Migrasi ke Express.js tidak otomatis menyelesaikan masalah integrasi API. Akar masalah yang terlihat dari implementasi saat ini justru ada pada:

- flow autentikasi Polymarket L1 dan L2,
- EIP-712 signing,
- HMAC signing untuk L2,
- sinkronisasi timestamp,
- TLS/certificate pada environment Windows,
- validasi balance/allowance,
- idempotency order,
- sinkronisasi status order dan fill.

Artinya, migrasi harus dirancang sebagai refactor arsitektur integrasi, bukan sekadar pindah framework HTTP.

## 3. Prinsip Migrasi

Migrasi harus mengikuti prinsip berikut:

1. Database-first, bukan framework-first.
2. Schema PostgreSQL tidak boleh berubah pada fase migrasi.
3. Kontrak endpoint yang sudah dipakai external caller harus dipertahankan terlebih dahulu.
4. Queue dan worker dipindahkan sebagai domain pipeline, bukan sebagai copy file per file.
5. Logging dan audit trail wajib dipertahankan sejak hari pertama migrasi.
6. Fase cutover harus memungkinkan Laravel dan Express berjalan paralel sementara waktu.

## 4. Keputusan Arsitektur yang Direkomendasikan

### Rekomendasi Utama

Migrasikan backend dalam 3 lapis:

1. `Express API Layer`
   - menerima webhook,
   - menyediakan endpoint admin/API baru,
   - validasi request,
   - auth internal jika diperlukan.

2. `Worker Layer`
   - memproses trade,
   - agregasi signal,
   - fusion,
   - eksekusi order,
   - sync order/fill,
   - monitor posisi.

3. `Infrastructure Layer`
   - PostgreSQL tetap dipakai,
   - Redis tetap dipakai,
   - Polymarket HTTP/WebSocket client dipisah sebagai adapter eksternal,
   - logging dan metrics dipusatkan.

### Rekomendasi Batas Migrasi

Agar risiko lebih rendah, lakukan migrasi backend secara bertahap:

1. Pindahkan API dan worker dulu ke Express.js.
2. Biarkan UI/dashboard Laravel tetap hidup sementara bila perlu.
3. Setelah API dan queue stabil, baru putuskan apakah dashboard ikut dipindah ke Node/React/Next.js atau tetap dipertahankan terpisah.

Alasan:

- masalah utama Anda ada di koneksi API dan pipeline trading, bukan di Blade/Livewire,
- memigrasikan UI bersamaan dengan worker akan memperbesar risiko tanpa memberi manfaat langsung ke integrasi Polymarket,
- schema database tetap lebih mudah dijaga jika fokus awal hanya ke domain backend.

## 5. Schema Database yang Harus Tetap Sama

### Aturan Keras

Saat migrasi ke Express.js:

- nama tabel tetap,
- nama kolom tetap,
- tipe data tetap,
- index tetap,
- foreign key tetap,
- unique constraint tetap,
- perilaku `on delete` dan `on update` tetap.

Jangan membuat migration baru pada fase awal kecuali benar-benar wajib. Pada fase pertama, Express harus menyesuaikan diri ke schema yang ada, bukan sebaliknya.

### Tabel Inti yang Wajib Dipertahankan

#### `wallets`
- fungsi: master wallet target
- kunci: `id`, `address`
- constraint penting:
  - unique `address`

#### `wallet_trades`
- fungsi: canonical trade event hasil ingestion
- foreign key:
  - `wallet_id -> wallets.id`
  - `market_ref_id -> markets.id`
- perilaku:
  - hapus wallet harus cascade ke `wallet_trades`
  - hapus market ref harus `set null`

#### `signals`
- fungsi: hasil normalisasi trade
- foreign key:
  - `wallet_id -> wallets.id`
  - `market_ref_id -> markets.id`

#### `markets`
- fungsi: market resmi Polymarket
- kunci domain:
  - `condition_id` unique

#### `market_tokens`
- fungsi: mapping token YES/NO per market
- foreign key:
  - `market_id -> markets.id`
- constraint penting:
  - unique `token_id`
  - unique `(market_id, outcome)`

#### `orders`
- fungsi: lifecycle order ke CLOB
- foreign key:
  - `position_id -> positions.id`
  - `market_id -> markets.id`
  - `polymarket_account_id -> polymarket_accounts.id`
- constraint penting:
  - unique `idempotency_key`

#### `positions`
- fungsi: posisi internal hasil order/fill
- foreign key:
  - `market_ref_id -> markets.id`
  - `order_id -> orders.id`

#### `polymarket_accounts`
- fungsi: akun trading dan pengaturan limit
- field kritikal:
  - `wallet_address`
  - `funder_address`
  - `signature_type`
  - `env_key_name`
  - `api_key`
  - `api_secret`
  - `api_passphrase`
  - `credential_status`
  - `last_balance_usd`

#### `polymarket_account_audit_logs`
- fungsi: audit aksi akun Polymarket
- foreign key:
  - `polymarket_account_id -> polymarket_accounts.id`

#### `execution_logs`
- fungsi: observability pipeline
- dipakai untuk:
  - tracking stage,
  - error analysis,
  - monitoring runtime,
  - dashboard/history.

#### `system_settings`
- fungsi: key-value runtime config internal

### Aturan Implementasi ORM

Ada dua pendekatan aman:

1. `Knex + pg`
   - paling aman jika target utama adalah menjaga SQL tetap identik,
   - cocok bila Anda ingin kontrol penuh terhadap query dan transaksi.

2. `Prisma db pull`
   - cocok jika ingin typed client,
   - gunakan introspection dari database existing,
   - jangan generate migration awal,
   - jangan rename tabel/kolom di database.

Untuk kasus Anda, pendekatan paling aman adalah:

- gunakan `Prisma db pull` hanya untuk membaca schema existing,
- gunakan `Prisma Client` atau `Knex` untuk query,
- nonaktifkan kebiasaan membuat migration otomatis di awal proyek Express.

## 6. Mapping Laravel ke Express.js

### Controller Mapping

| Laravel | Tanggung Jawab | Target Express |
|---|---|---|
| `WebhookController` | menerima webhook Polymarket/provider | `src/modules/webhooks/webhook.controller.ts` |
| `PolymarketAccountController` | CRUD account + validate/rotate/revoke/health | `src/modules/polymarket-accounts/*.controller.ts` |
| `SettingsController` | select account aktif + health summary | `src/modules/settings/settings.controller.ts` |
| `WalletController` | CRUD wallet target | `src/modules/wallets/wallet.controller.ts` |
| `HistoryController` | baca history log | `src/modules/history/history.controller.ts` |

### Job Mapping

| Laravel Job | Tanggung Jawab | Target Worker |
|---|---|---|
| `ProcessWalletTradeJob` | simpan trade + buat signal | `process-wallet-trade.worker.ts` |
| `AggregateSignalJob` | hitung wallet signal | `aggregate-signal.worker.ts` |
| `FusionDecisionJob` | AI + risk + decision | `fusion-decision.worker.ts` |
| `ExecuteTradeJob` | create order + submit | `execute-trade.worker.ts` |
| `SyncOpenOrdersJob` | sync order status | `sync-open-orders.worker.ts` |
| `MonitorPositionJob` | monitor posisi | `monitor-position.worker.ts` |

### Service Mapping

| Laravel Service | Tanggung Jawab | Target Express Service |
|---|---|---|
| `SignalNormalizerService` | trade -> signal | `signal-normalizer.service.ts` |
| `SignalAggregatorService` | aggregate signal | `signal-aggregator.service.ts` |
| `FusionEngineService` | final score | `fusion-engine.service.ts` |
| `RiskManagerService` | validasi risk | `risk-manager.service.ts` |
| `OrderExecutionService` | orchestration create order | `order-execution.service.ts` |
| `PolymarketAuthService` | header L1/L2 dan validasi credential | `polymarket-auth.service.ts` |
| `PolymarketService` | adapter HTTP ke CLOB/Data/Gamma | `polymarket-api.service.ts` |
| `PolymarketCredentialService` | bootstrap credential L2 | `polymarket-credential.service.ts` |
| `SigningService` | sign payload/order | `signing.service.ts` |
| `PolymarketAccountOrchestratorService` | pilih akun aktif | `polymarket-account-orchestrator.service.ts` |

## 7. Struktur Project Express yang Direkomendasikan

```text
src/
  app.ts
  server.ts
  config/
    env.ts
    logger.ts
    database.ts
    redis.ts
  modules/
    webhooks/
      webhook.controller.ts
      webhook.schema.ts
      webhook.service.ts
    wallets/
      wallet.controller.ts
      wallet.service.ts
      wallet.repository.ts
    signals/
      signal-normalizer.service.ts
      signal-aggregator.service.ts
    fusion/
      fusion-engine.service.ts
      fusion-decision.worker.ts
    risk/
      risk-manager.service.ts
    orders/
      order-execution.service.ts
      order-sync.service.ts
      execute-trade.worker.ts
    positions/
      position.service.ts
      monitor-position.worker.ts
    polymarket/
      polymarket-auth.service.ts
      polymarket-api.service.ts
      polymarket-credential.service.ts
      signing.service.ts
      balance.service.ts
    settings/
      settings.controller.ts
    history/
      history.controller.ts
    execution-logs/
      execution-log.service.ts
  infrastructure/
    queue/
      bullmq.ts
      queue-names.ts
      job-dispatcher.ts
    db/
      prisma/
      repositories/
    cache/
      redis-lock.ts
      idempotency.ts
    http/
      polymarket-http.ts
    ws/
      polymarket-market.ws.ts
      polymarket-user.ws.ts
```

## 8. Flow Target di Express.js

### Flow 1: Webhook Ingestion

```text
POST /api/webhooks/polymarket
  -> validate payload
  -> extract txHash + logIndex
  -> Redis SETNX dedupe
  -> tulis execution_logs(stage=webhook_received)
  -> enqueue process-wallet-trade
  -> return 202/200
```

### Flow 2: Process Wallet Trade

```text
worker process-wallet-trade
  -> mulai transaction
  -> upsert wallet
  -> sync/resolve market dari condition_id + token_id
  -> upsert wallet_trades
  -> buat signal
  -> commit
  -> debounce aggregation via Redis
  -> enqueue aggregate-signal
  -> tulis execution_logs
```

### Flow 3: Aggregate Signal

```text
worker aggregate-signal
  -> ambil signals 60 detik terakhir untuk market
  -> hitung score berbobot wallet
  -> normalisasi sigmoid
  -> enqueue fusion-decision
```

### Flow 4: Fusion Decision

```text
worker fusion-decision
  -> ambil feature market
  -> jalankan AI predictor
  -> hitung final score
  -> jalankan risk checks
  -> pilih polymarket account aktif
  -> hitung size
  -> enqueue execute-trade
  -> tulis execution_logs(stage=fusion_started, fusion_decision, risk_passed/risk_rejected)
```

### Flow 5: Execute Trade

```text
worker execute-trade
  -> resolve account + credential
  -> resolve market + token
  -> preflight balance/allowance
  -> buat idempotency key
  -> insert row orders(status=pending/submitting)
  -> sign payload order
  -> submit POST /order ke Polymarket
  -> update orders
  -> jika sukses, buat/update positions
  -> jika gagal, simpan raw_response dan log error
```

### Flow 6: Order Sync dan Reconciliation

```text
worker sync-open-orders
  -> GET order status / user feed
  -> update orders.status, filled_size, tx_hash
  -> update positions berdasarkan fill aktual
  -> tulis audit log dan execution log
```

## 9. Kontrak API yang Perlu Dipertahankan

### Endpoint Prioritas P0

Endpoint berikut harus tersedia lebih dulu di Express:

- `POST /api/webhooks/polymarket`
- `GET /settings/polymarket/accounts`
- `POST /settings/polymarket/accounts`
- `GET /settings/polymarket/accounts/:account`
- `PUT /settings/polymarket/accounts/:account`
- `POST /settings/polymarket/accounts/:account/validate`
- `POST /settings/polymarket/accounts/:account/rotate`
- `POST /settings/polymarket/accounts/:account/revoke`
- `POST /settings/polymarket/accounts/:account/enable-trading`
- `POST /settings/polymarket/accounts/:account/disable-trading`
- `GET /settings/polymarket/accounts/:account/health`
- `POST /settings/polymarket/select-account`

### Endpoint yang Bisa Menyusul

- wallets CRUD
- history
- signals list
- positions list
- dashboard summary

## 10. Komponen Kritis Polymarket yang Wajib Dirancang Ulang

### 10.1 Auth L1 dan L2

Migrasi ke Express wajib memisahkan dua jenis auth:

1. `L1`
   - dipakai untuk create/derive API credential,
   - menggunakan wallet signer,
   - terkait `wallet_address`, `funder_address`, `signature_type`.

2. `L2`
   - dipakai untuk request authenticated ke CLOB,
   - menggunakan `api_key`, `api_secret`, `api_passphrase`,
   - `POLY_SIGNATURE` pada level ini adalah HMAC signature.

Kesalahan paling sering:

- wallet signer tidak cocok dengan private key,
- `funder_address` dipakai salah,
- `signature_type` tidak cocok,
- timestamp request tidak sinkron,
- header path/method yang ditandatangani tidak sama dengan request aktual.

### 10.2 Signing Order

Pisahkan tanggung jawab:

- builder payload order,
- validator payload order,
- EIP-712 signer,
- L2 header signer,
- HTTP submitter.

Jangan gabungkan semuanya dalam satu service besar.

### 10.3 Balance dan Allowance

Salah satu error runtime yang sudah terlihat adalah:

- `not enough balance / allowance`

Artinya Express harus punya langkah preflight sebelum submit order:

1. cek saldo account tersimpan,
2. refresh balance dari endpoint/adapter yang valid,
3. cek allowance bila flow wallet memerlukannya,
4. tolak lebih awal sebelum submit order live jika notional tidak cukup.

### 10.4 TLS dan Koneksi Windows

Di implementasi sekarang sudah ada indikasi bahwa koneksi Polymarket bisa gagal karena CA bundle/TLS verify, terutama di Windows.

Karena itu, modul HTTP Express perlu mendukung:

- custom CA bundle path,
- toggle TLS verify untuk local debugging,
- timeout,
- retry terbatas,
- logging error koneksi yang eksplisit.

## 11. Strategi Menjaga Schema Tetap Sama

### Strategi Database

1. Bekukan schema saat ini.
2. Ambil dump schema PostgreSQL.
3. Generate model/client dari schema existing, bukan membuat schema baru.
4. Semua query Express harus diuji terhadap database existing.
5. Laravel dan Express membaca database yang sama selama fase transisi.

### Yang Tidak Boleh Dilakukan di Fase Awal

- rename tabel,
- rename kolom,
- ubah precision numerik,
- ubah default value,
- ubah foreign key action,
- pindahkan `json` ke `jsonb` tanpa kebutuhan yang jelas,
- ubah `varchar` ke enum database hanya karena lebih rapi.

### Guardrail SQL

Buat checklist verifikasi berikut sebelum cutover:

- jumlah tabel sama,
- jumlah index sama,
- unique constraint sama,
- foreign key sama,
- kolom nullable sama,
- default value sama,
- precision `numeric` sama.

## 12. Strategi Migrasi Bertahap

### Fase 0 - Discovery dan Freeze

Tujuan:

- finalisasi kontrak route,
- finalisasi schema snapshot,
- finalisasi daftar flow yang benar-benar dipakai.

Task:

- inventaris endpoint Laravel yang masih aktif,
- inventaris job queue yang masih aktif,
- ekspor schema PostgreSQL,
- dokumentasikan env variables aktif,
- definisikan path API Polymarket yang benar-benar dipakai.

### Fase 1 - Fondasi Express

Tujuan:

- bootstrap proyek Express,
- koneksi PostgreSQL,
- koneksi Redis,
- logging,
- env config.

Task:

- buat project Express + TypeScript,
- setup logger,
- setup DB client,
- setup Redis client,
- setup health endpoint,
- setup error handler global,
- setup request validation.

### Fase 2 - Database Compatibility Layer

Tujuan:

- memastikan Express membaca dan menulis schema existing tanpa perubahan.

Task:

- generate model/client dari database existing,
- buat repository untuk `wallets`,
- buat repository untuk `wallet_trades`,
- buat repository untuk `signals`,
- buat repository untuk `markets`,
- buat repository untuk `market_tokens`,
- buat repository untuk `orders`,
- buat repository untuk `positions`,
- buat repository untuk `polymarket_accounts`,
- buat repository untuk `execution_logs`,
- tambahkan integration test untuk CRUD dasar tiap tabel inti.

### Fase 3 - API Layer Migration

Tujuan:

- memindahkan endpoint paling penting terlebih dulu.

Task:

- implement `POST /api/webhooks/polymarket`,
- implement validasi payload webhook,
- implement Redis dedupe,
- implement logging ke `execution_logs`,
- implement endpoint polymarket account admin,
- implement endpoint select active account,
- buat contract test response Laravel vs Express.

### Fase 4 - Queue dan Worker Migration

Tujuan:

- memindahkan pipeline async ke BullMQ atau sistem queue setara.

Task:

- definisikan nama queue,
- implement producer enqueue dari webhook,
- implement worker `process-wallet-trade`,
- implement worker `aggregate-signal`,
- implement worker `fusion-decision`,
- implement worker `execute-trade`,
- implement worker `sync-open-orders`,
- implement retry policy,
- implement dead-letter/error handling.

### Fase 5 - Polymarket Adapter Migration

Tujuan:

- memindahkan integrasi API Polymarket dengan desain yang lebih jelas.

Task:

- implement Gamma API client,
- implement CLOB API client,
- implement Data API client,
- implement L1 auth builder,
- implement L2 auth builder,
- implement order signer,
- implement account credential bootstrap,
- implement account validation flow,
- implement balance refresh flow,
- implement order submit flow,
- implement order sync flow.

### Fase 6 - Parallel Run

Tujuan:

- Laravel dan Express berjalan bersamaan tanpa putus layanan.

Task:

- jalankan Express di jalur shadow atau subdomain internal,
- duplikasi webhook ke Laravel dan Express untuk compare hasil,
- bandingkan insert `wallet_trades`,
- bandingkan insert `signals`,
- bandingkan `execution_logs`,
- bandingkan submit order dry-run,
- validasi idempotency di dua sisi.

### Fase 7 - Cutover

Tujuan:

- Express menjadi backend utama untuk API dan worker.

Task:

- alihkan webhook ke Express,
- matikan worker Laravel secara bertahap,
- pertahankan Laravel hanya untuk dashboard bila perlu,
- monitor error rate,
- monitor queue lag,
- monitor response CLOB,
- siapkan rollback switch.

## 13. Backlog Task yang Siap Dipakai

### Epic A - Project Setup

- [ ] Buat project `express-api` dengan TypeScript
- [ ] Tambahkan konfigurasi `eslint`, `prettier`, dan logger
- [ ] Tambahkan koneksi PostgreSQL
- [ ] Tambahkan koneksi Redis
- [ ] Tambahkan environment loader
- [ ] Tambahkan health check endpoint

### Epic B - Database Compatibility

- [ ] Snapshot schema PostgreSQL existing
- [ ] Pilih ORM/query builder final
- [ ] Generate model dari schema existing
- [ ] Verifikasi semua tabel inti terbaca
- [ ] Verifikasi foreign key dan unique constraint tetap sama
- [ ] Buat repository layer untuk tabel inti

### Epic C - Webhook API

- [ ] Implement endpoint `POST /api/webhooks/polymarket`
- [ ] Tambahkan schema validation payload
- [ ] Tambahkan Redis dedupe `txHash|logIndex`
- [ ] Tambahkan enqueue `process-wallet-trade`
- [ ] Tambahkan `execution_logs` stage `webhook_received`
- [ ] Tambahkan test idempotency webhook

### Epic D - Trade Processing Worker

- [ ] Implement upsert wallet
- [ ] Implement resolve/sync market dari `condition_id`
- [ ] Implement upsert `wallet_trades`
- [ ] Implement normalisasi ke `signals`
- [ ] Implement debounce aggregation dengan Redis
- [ ] Tambahkan logging stage `trade_saved` dan `signal_normalized`

### Epic E - Signal Aggregation

- [ ] Implement query signal 60 detik
- [ ] Implement weighted score per wallet
- [ ] Implement sigmoid normalization
- [ ] Enqueue `fusion-decision`
- [ ] Tambahkan test hasil aggregation

### Epic F - Fusion dan Risk

- [ ] Port `FusionEngineService`
- [ ] Port `RiskManagerService`
- [ ] Port account selection logic
- [ ] Tambahkan feature builder minimal
- [ ] Tambahkan log `fusion_started`, `fusion_decision`, `risk_passed`, `risk_rejected`
- [ ] Tambahkan test happy path dan reject path

### Epic G - Polymarket Auth

- [ ] Implement private key resolver
- [ ] Implement L1 auth header builder
- [ ] Implement L2 HMAC signer
- [ ] Implement derive/create credential flow
- [ ] Implement validate credential flow
- [ ] Implement account audit logging
- [ ] Tambahkan test signature deterministik

### Epic H - Order Execution

- [ ] Implement preflight balance check
- [ ] Implement preflight allowance check
- [ ] Implement idempotency key builder
- [ ] Insert row `orders` sebelum submit
- [ ] Implement sign payload order
- [ ] Implement submit `POST /order`
- [ ] Update `orders.raw_request` dan `orders.raw_response`
- [ ] Buat/update `positions` hanya jika status order valid
- [ ] Tambahkan error mapping untuk 400/401/403/429

### Epic I - Order Sync

- [ ] Implement sync open orders
- [ ] Implement update `filled_size`
- [ ] Implement mapping status internal
- [ ] Implement update posisi dari fill aktual
- [ ] Tambahkan reconciliation job

### Epic J - Observability

- [ ] Port penulisan `execution_logs`
- [ ] Tambahkan correlation id per flow
- [ ] Tambahkan latency logging untuk request Polymarket
- [ ] Tambahkan auth failure metric
- [ ] Tambahkan rate limit metric
- [ ] Tambahkan dashboard/query pendukung bila UI tetap memakai Laravel

### Epic K - Parallel Run dan Cutover

- [ ] Jalankan Express berdampingan dengan Laravel
- [ ] Lakukan compare payload dan hasil insert
- [ ] Lakukan dry-run order submit
- [ ] Siapkan rollback plan
- [ ] Cutover webhook
- [ ] Cutover worker

## 14. Risiko Migrasi

### Risiko Teknis

1. Logic queue berpindah tetapi semantik job berubah.
2. Query numerik berubah presisi saat pindah dari Eloquent ke ORM Node.
3. Idempotency berubah dan menyebabkan duplikasi order/trade.
4. Mapping auth L1/L2 salah sehingga request tetap gagal walau framework sudah berganti.
5. Race condition pada Redis lock dan queue retry.

### Risiko Operasional

1. Webhook diproses dua kali saat masa paralel.
2. Worker Laravel dan Express sama-sama mengirim order live.
3. Audit log terpecah bila correlation id tidak konsisten.
4. Data `positions` menjadi tidak sinkron dengan `orders`.

### Mitigasi

- gunakan feature flag per flow,
- bedakan mode `read-only`, `dry-run`, dan `live`,
- aktifkan idempotency key lintas sistem,
- gunakan satu account live saja saat uji awal,
- siapkan rollback route level.

## 15. Testing yang Wajib Ada

### Contract Test

- payload webhook lama vs baru harus menghasilkan struktur internal yang sama,
- endpoint admin utama harus mengembalikan response shape yang sama atau kompatibel.

### Integration Test

- insert `wallet_trades` tidak mengubah schema,
- insert `signals` berhasil,
- insert `orders` dengan `idempotency_key` duplikat ditolak sesuai constraint,
- update `positions` sesuai foreign key existing.

### Runtime Test

- Redis dedupe bekerja,
- debounce aggregation bekerja,
- retry worker tidak membuat duplikasi order,
- auth error 401/403 tercatat,
- rate limit 429 tercatat,
- insufficient balance/allowance tercatat sebelum atau saat submit.

### Cutover Test

- shadow run Laravel vs Express,
- compare hasil DB per market event,
- compare `execution_logs`,
- dry-run ke endpoint Polymarket,
- satu live order uji pada account terbatas.

## 16. Checklist Cutover

- [ ] Schema PostgreSQL sudah disnapshot
- [ ] Tidak ada migration baru yang mengubah tabel inti
- [ ] Route webhook di Express sudah lolos test
- [ ] Worker Express sudah lolos test end-to-end
- [ ] Auth L1/L2 sudah tervalidasi
- [ ] Preflight balance/allowance sudah aktif
- [ ] Idempotency key sudah aktif
- [ ] Logging ke `execution_logs` sudah lengkap
- [ ] Dry-run order sudah sukses
- [ ] Rollback plan sudah terdokumentasi

## 17. Rekomendasi Implementasi Praktis

Jika target Anda adalah menyelesaikan masalah koneksi API secepat mungkin, urutan paling rasional adalah:

1. jangan migrasikan dashboard dulu,
2. bangun Express hanya untuk API + worker,
3. pertahankan PostgreSQL dan Redis yang sekarang,
4. pecah integrasi Polymarket menjadi modul kecil,
5. validasi auth L1/L2 dan preflight balance sebelum membahas optimasi lain,
6. lakukan parallel run sampai hasil DB dan log setara dengan Laravel.

## 18. Kesimpulan

Migrasi Laravel ke Express.js pada proyek ini layak dilakukan bila tujuannya:

- memisahkan API/worker dari web layer,
- membuat integrasi Polymarket lebih modular,
- memudahkan pengelolaan signing, queue, dan adapter eksternal.

Namun, kunci keberhasilan migrasi bukan ada pada Express-nya, melainkan pada disiplin berikut:

- schema PostgreSQL harus dipertahankan 1:1,
- kontrak webhook harus dipertahankan,
- job pipeline harus dipertahankan semantiknya,
- auth L1/L2 dan order execution harus didesain ulang dengan benar,
- Laravel dan Express harus dijalankan paralel sebelum cutover penuh.

Jika semua fase di atas diikuti, Anda akan punya jalur migrasi yang aman, terukur, dan bisa langsung diturunkan menjadi task engineering.
