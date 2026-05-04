# Task Penyesuaian Flow Copy Trade Multi Wallet

## Tujuan

Menyelaraskan implementasi sistem copy trade Polymarket agar sesuai flow target:

1. sistem memantau semua wallet yang terdaftar pada data `wallets`,
2. trade dari wallet yang dipantau masuk ke pipeline queue,
3. worker melakukan voting/fusion untuk menentukan market yang akan ditrade,
4. jika mode LLM aktif maka keputusan akhir dapat dipengaruhi LLM,
5. jika mode LLM nonaktif maka keputusan memakai rule/manual engine,
6. data market internal menampilkan wallet mana saja yang bertransaksi pada market tersebut.

## Gap Flow Saat Ini

### 1. Monitoring wallet terdaftar belum ada

- `src/api/routes/whale-wallets.ts` baru menangani CRUD wallet dan refresh statistik wallet.
- Belum ada scheduler/poller/stream consumer yang:
  - mengambil seluruh wallet dari tabel `wallets`,
  - memanggil endpoint trade Polymarket per wallet,
  - mendeteksi trade baru,
  - mengubah trade wallet menjadi job ke `queue:trades`.

### 2. Sumber `queue:trades` masih webhook generik

- `src/api/routes/webhooks.ts` masih menjadi satu-satunya producer `queue:trades`.
- Payload job trade belum membawa identitas wallet sumber yang lengkap.
- Saat ini `TradeJob.walletId` bersifat opsional dan webhook tidak mengisinya.

### 3. Worker belum benar-benar berbasis daftar wallet yang dipantau

- `src/worker/index.ts` memang memproses `queue:trades -> queue:fusion -> queue:execute`.
- Namun identitas wallet sumber tidak dijaga kuat dari hulu ke hilir.
- Fallback `walletId || 1` menyebabkan trade bisa tercatat ke wallet default walau wallet asli tidak diketahui.

### 4. Jalur keputusan LLM vs manual belum nyata

- `src/infrastructure/fusion/engine.ts` belum memiliki switch mode keputusan LLM/manual.
- Method `getAIScore()` saat ini hanya mengembalikan `normalizedScore`.
- Artinya belum ada:
  - flag enable/disable LLM,
  - adapter/provider LLM,
  - prompt/context market,
  - fallback eksplisit ke manual decision engine.

### 5. Endpoint market belum menampilkan daftar wallet trader

- `src/api/routes/internal/markets.ts` hanya mengembalikan ringkasan agregat:
  - jumlah posisi,
  - jumlah trade,
  - total volume,
  - jumlah signal,
  - rata-rata kekuatan signal.
- Endpoint ini belum mengembalikan:
  - daftar wallet yang trade pada market,
  - ringkasan side per wallet,
  - volume per wallet,
  - last trade per wallet.

### 6. Penyelarasan `marketId` vs `conditionId` belum kuat

- Worker saat ini memakai `job.market` sebagai `marketId` sekaligus `conditionId`.
- `createWalletTrade()` dan `createSignal()` sebenarnya mendukung `conditionId` dan `tokenId`, tetapi worker belum mengisinya.
- Ini berisiko membuat join ke tabel `markets` tidak konsisten jika `market_id` dan `condition_id` berbeda.

## Task Implementasi

## 1. Buat komponen monitor wallet

- Tambah service/worker baru, contoh:
  - `src/worker/wallet-monitor.ts`, atau
  - sub-loop baru di worker yang khusus memonitor wallet.
- Flow minimum:
  1. ambil semua wallet aktif dari tabel `wallets`,
  2. panggil trade history Polymarket per wallet,
  3. simpan checkpoint trade terakhir per wallet di Redis/DB,
  4. hanya enqueue trade baru,
  5. mapping trade sumber menjadi `TradeJob`.

### Acceptance criteria

- Semua wallet yang terdaftar dapat dipoll otomatis.
- Trade baru tidak diproses dua kali.
- Sistem tetap aman saat API Polymarket lambat atau gagal.

## 2. Perluas kontrak `TradeJob`

- Tambahkan field yang memastikan asal trade jelas, misalnya:
  - `walletId`,
  - `walletAddress`,
  - `conditionId`,
  - `tokenId`,
  - `outcome`,
  - `source` (`webhook` atau `wallet-monitor`).
- Pastikan producer `queue:trades` selalu mengisi identitas wallet.
- Hapus fallback diam-diam ke `walletId = 1` jika sumber wallet tidak valid.

### Acceptance criteria

- Setiap item di `queue:trades` dapat dilacak ke wallet sumber.
- Worker tidak lagi membuat trade/signal ke wallet default tanpa identitas valid.

## 3. Perbaiki pencatatan `wallet_trades` dan `signals`

- Update `processWalletTrade()` agar mengirim `conditionId` dan `tokenId` bila tersedia.
- Update `aggregateSignal()` agar `signals` juga menyimpan `conditionId` dan `tokenId`.
- Pastikan referensi market memakai key domain yang konsisten.

### Acceptance criteria

- `wallet_trades` dan `signals` bisa dijoin konsisten ke `markets.condition_id`.
- Data market, signal, dan eksekusi tidak tergantung asumsi `job.market === conditionId`.

## 4. Implementasi voting multi-wallet yang eksplisit

- Definisikan aturan voting market:
  - berdasarkan jumlah wallet yang masuk,
  - berdasarkan weight wallet,
  - berdasarkan total strength,
  - berdasarkan side consensus.
- Pastikan fusion membaca sinyal yang benar-benar berasal dari wallet terpantau.
- Dokumentasikan kapan market layak naik ke tahap execute.

### Acceptance criteria

- Market yang dipilih memang berasal dari agregasi trade wallet yang dipantau.
- Aturan voting bisa dijelaskan dan diaudit dari log/DB.

## 5. Tambah mode keputusan `LLM` vs `manual`

- Tambah konfigurasi runtime baru, misalnya:
  - `decisionMode: 'manual' | 'llm' | 'hybrid'`
- Pisahkan jalur keputusan:
  - `manual`: pure rule-based fusion,
  - `llm`: final decision dibantu provider LLM,
  - `hybrid`: rule-based menghasilkan kandidat lalu LLM memberi override/score tambahan.
- Ubah `getAIScore()` menjadi adapter nyata ke provider LLM, bukan stub.
- Tambahkan timeout, fallback, dan audit log untuk hasil LLM.

### Acceptance criteria

- Saat mode LLM nonaktif, keputusan tidak bergantung pada LLM.
- Saat mode LLM aktif, ada jejak alasan, input, dan output keputusan.
- Jika LLM gagal, sistem fallback ke manual tanpa menghentikan pipeline.

## 6. Perluas endpoint internal markets

- Ubah `src/api/routes/internal/markets.ts` agar tidak hanya menampilkan agregat market.
- Tambahkan informasi trader wallet per market, minimal:
  - `wallets: [{ walletId, walletName, walletAddress, tradeCount, totalVolume, lastTradedAt, buyCount, sellCount }]`
- Jika perlu, buat mode:
  - summary list untuk daftar market,
  - detail market untuk daftar wallet trader agar query tetap ringan.

### Acceptance criteria

- Data market dapat menjawab "wallet siapa saja yang trade di market ini".
- UI/internal consumer tidak perlu query manual ke beberapa endpoint untuk melihat wallet trader market.

## 7. Tambahkan endpoint/detail query pendukung

- Pertimbangkan endpoint baru:
  - `GET /api/internal/markets/:conditionId`
  - `GET /api/internal/markets/:conditionId/wallets`
- Sertakan:
  - market summary,
  - signal summary,
  - daftar wallet trader,
  - ringkasan order/result execution terkait market tersebut.

## 8. Audit log dan observability

- Tambahkan stage log baru bila perlu:
  - `WALLET_MONITOR_POLLED`
  - `WALLET_TRADE_DETECTED`
  - `TRADE_JOB_REJECTED`
  - `LLM_DECISION_REQUESTED`
  - `LLM_DECISION_COMPLETED`
  - `LLM_DECISION_FALLBACK`
- Tambahkan metrics untuk:
  - jumlah wallet yang dipoll,
  - jumlah trade baru terdeteksi,
  - jumlah keputusan manual vs LLM,
  - jumlah fallback LLM.

## 9. Update dokumentasi flow

- Revisi `flow.md` setelah implementasi selesai.
- Pisahkan dengan jelas:
  - flow ingest wallet monitor,
  - flow webhook jika masih dipakai,
  - flow voting/fusion,
  - flow execute,
  - flow sinkronisasi market internal.

## 10. Tambahkan test fokus

- Test minimum yang perlu ada:
  - monitor wallet hanya enqueue trade baru,
  - worker menolak trade job tanpa wallet source valid,
  - fusion manual vs LLM memilih jalur yang benar,
  - endpoint market mengembalikan daftar wallet trader yang benar.

## Urutan Kerja Rekomendasi

1. bangun wallet monitor,
2. perbaiki payload `TradeJob`,
3. perbaiki pencatatan `wallet_trades` dan `signals`,
4. implementasikan voting manual yang eksplisit,
5. tambahkan mode keputusan LLM/manual,
6. perbarui endpoint market agar menampilkan wallet trader,
7. tambahkan observability dan test,
8. revisi `flow.md`.

## Definisi Selesai

Task ini dianggap selesai jika:

- wallet yang terdaftar benar-benar menjadi sumber trade pipeline,
- setiap trade bisa ditelusuri ke wallet asal,
- worker memiliki jalur keputusan manual dan LLM yang eksplisit,
- endpoint market menampilkan wallet yang trade pada market tersebut,
- dokumentasi flow sesuai dengan implementasi aktual.
