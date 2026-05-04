# TODO Flow Alignment Copy Trade Multi Wallet

## Prioritas 1

- [x] Buat komponen monitor wallet untuk mengambil semua wallet dari tabel `wallets`
- [x] Poll trade history Polymarket per wallet terdaftar
- [x] Simpan checkpoint trade terakhir per wallet di Redis atau database
- [x] Enqueue hanya trade baru ke `queue:trades`
- [x] Pastikan trade yang sama tidak diproses dua kali

## Prioritas 2

- [x] Perluas kontrak `TradeJob`
- [x] Tambahkan field `walletId`
- [x] Tambahkan field `walletAddress`
- [x] Tambahkan field `conditionId`
- [x] Tambahkan field `tokenId`
- [x] Tambahkan field `outcome`
- [x] Tambahkan field `source`
- [ ] Pastikan semua producer `queue:trades` mengisi identitas wallet sumber
- [x] Hapus fallback `walletId || 1` di worker
- [x] Tolak job trade yang tidak punya identitas wallet valid

## Prioritas 3

- [x] Update `processWalletTrade()` agar menyimpan `conditionId`
- [x] Update `processWalletTrade()` agar menyimpan `tokenId`
- [x] Update `aggregateSignal()` agar menyimpan `conditionId`
- [x] Update `aggregateSignal()` agar menyimpan `tokenId`
- [ ] Pastikan `wallet_trades` dan `signals` konsisten terhadap `markets.condition_id`
- [ ] Hilangkan asumsi bahwa `job.market` selalu sama dengan `conditionId`

## Prioritas 4

- [x] Definisikan aturan voting multi-wallet
- [x] Tentukan bobot keputusan berdasarkan jumlah wallet
- [x] Tentukan bobot keputusan berdasarkan `wallet.weight`
- [x] Tentukan bobot keputusan berdasarkan total `signal strength`
- [x] Tentukan aturan `side consensus`
- [x] Pastikan market yang naik ke execute berasal dari agregasi wallet terpantau
- [x] Simpan audit log agar alasan voting bisa ditelusuri

## Prioritas 5

- [x] Perluas `src/api/routes/internal/markets.ts`
- [x] Tambahkan daftar wallet trader per market
- [x] Tambahkan field `walletName`
- [x] Tambahkan field `walletAddress`
- [x] Tambahkan field `tradeCount`
- [x] Tambahkan field `totalVolume`
- [x] Tambahkan field `lastTradedAt`
- [x] Tambahkan field `buyCount`
- [x] Tambahkan field `sellCount`
- [x] Pastikan endpoint market bisa menjawab wallet siapa saja yang trade di market tersebut

## Prioritas 6

- [x] Tambahkan endpoint detail market
- [x] Tambahkan `GET /api/internal/markets/:conditionId`
- [x] Tambahkan `GET /api/internal/markets/:conditionId/wallets`
- [x] Tampilkan market summary
- [x] Tampilkan signal summary
- [x] Tampilkan daftar wallet trader
- [x] Tampilkan ringkasan order dan execution log terkait

## Prioritas 7

- [x] Tambahkan execution log `WALLET_MONITOR_POLLED`
- [x] Tambahkan execution log `WALLET_TRADE_DETECTED`
- [x] Tambahkan execution log `TRADE_JOB_REJECTED`
- [x] Tambahkan execution log `LLM_DECISION_REQUESTED`
- [x] Tambahkan execution log `LLM_DECISION_COMPLETED`
- [x] Tambahkan execution log `LLM_DECISION_FALLBACK`
- [x] Tambahkan metrics jumlah wallet yang dipoll
- [x] Tambahkan metrics jumlah trade baru terdeteksi
- [x] Tambahkan metrics jumlah keputusan manual
- [x] Tambahkan metrics jumlah keputusan LLM
- [x] Tambahkan metrics jumlah fallback LLM

## Prioritas 8

- [x] Revisi `flow.md`
- [x] Pisahkan flow wallet monitor
- [x] Pisahkan flow webhook
- [x] Pisahkan flow voting atau fusion
- [x] Pisahkan flow execute
- [x] Pisahkan flow sinkronisasi market internal
- [x] Pastikan dokumentasi sesuai implementasi aktual

## Prioritas 9

- [ ] Tambahkan test untuk wallet monitor hanya enqueue trade baru
- [ ] Tambahkan test untuk worker menolak trade job tanpa wallet source valid
- [ ] Tambahkan test untuk mode manual vs LLM
- [ ] Tambahkan test untuk endpoint market yang menampilkan daftar wallet trader

## Prioritas Paling Akhir

- [x] Tambah konfigurasi runtime untuk mode keputusan
- [x] Tambahkan `decisionMode: 'manual' | 'llm' | 'hybrid'`
- [x] Implementasikan jalur keputusan manual
- [x] Implementasikan jalur keputusan LLM
- [x] Implementasikan jalur keputusan hybrid
- [ ] Ubah `getAIScore()` menjadi adapter LLM yang nyata
- [ ] Tambahkan timeout untuk request LLM
- [x] Tambahkan fallback ke manual jika LLM gagal
- [x] Tambahkan audit log untuk request dan hasil LLM

## Done Criteria

- [ ] Wallet terdaftar benar-benar menjadi sumber trade pipeline
- [ ] Setiap trade dapat ditelusuri ke wallet asal
- [ ] Worker memiliki jalur keputusan manual dan LLM yang eksplisit
- [ ] Endpoint market menampilkan wallet yang trade pada market tersebut
- [ ] Dokumentasi flow sesuai implementasi aktual
