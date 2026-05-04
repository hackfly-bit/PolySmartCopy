# Graph Report - polymarket-js  (2026-05-03)

## Corpus Check
- 63 files · ~66,846 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 309 nodes · 514 edges · 16 communities detected
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 11 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]
- [[_COMMUNITY_Community 9|Community 9]]
- [[_COMMUNITY_Community 10|Community 10]]
- [[_COMMUNITY_Community 11|Community 11]]
- [[_COMMUNITY_Community 12|Community 12]]
- [[_COMMUNITY_Community 13|Community 13]]
- [[_COMMUNITY_Community 14|Community 14]]
- [[_COMMUNITY_Community 15|Community 15]]

## God Nodes (most connected - your core abstractions)
1. `Database` - 46 edges
2. `Worker` - 30 edges
3. `OrderExecutionService` - 23 edges
4. `RedisClient` - 19 edges
5. `getActor()` - 13 edges
6. `getClobClient()` - 13 edges
7. `FusionEngineService` - 12 edges
8. `getAccountOr404()` - 11 edges
9. `syncMarketCatalog()` - 10 edges
10. `PolymarketAdapter` - 9 edges

## Surprising Connections (you probably didn't know these)
- `getCutoverSummary()` --calls--> `buildShadowAudit()`  [INFERRED]
  src\api\routes\internal\cutover-summary.ts → src\api\routes\internal\shadow-audit.ts
- `syncMarketsCatalog()` --calls--> `syncMarketCatalog()`  [INFERRED]
  src\api\routes\internal\markets.ts → src\infrastructure\polymarket\market-catalog-sync.ts
- `main()` --calls--> `startServer()`  [INFERRED]
  src\index.ts → src\api\server.ts
- `fetchJson()` --calls--> `if()`  [INFERRED]
  ui\src\lib\api.ts → ui\src\routes\accounts\+page.svelte

## Communities

### Community 0 - "Community 0"
Cohesion: 0.05
Nodes (1): Database

### Community 1 - "Community 1"
Cohesion: 0.09
Nodes (2): startServer(), main()

### Community 2 - "Community 2"
Cohesion: 0.13
Nodes (2): main(), Worker

### Community 3 - "Community 3"
Cohesion: 0.18
Nodes (23): createPolymarketAccount(), deletePolymarketAccount(), disableTrading(), enableTrading(), getAccountOr404(), getAccountPolymarketClient(), getActor(), getBaseClientWithSigner() (+15 more)

### Community 4 - "Community 4"
Cohesion: 0.2
Nodes (2): resetClobClient(), OrderExecutionService

### Community 5 - "Community 5"
Cohesion: 0.19
Nodes (17): buildMarketsSummary(), getMarketDetail(), getMarketExecutionSummary(), getMarketOrderSummary(), getMarketOrNull(), getMarketSignalSummary(), getMarketsSummary(), getMarketWallets() (+9 more)

### Community 6 - "Community 6"
Cohesion: 0.11
Nodes (1): RedisClient

### Community 7 - "Community 7"
Cohesion: 0.24
Nodes (6): deleteWhaleWallet(), getPolymarketWalletStats(), getWhaleWallet(), parseWalletId(), refreshWhaleWallet(), updateWhaleWallet()

### Community 8 - "Community 8"
Cohesion: 0.32
Nodes (1): FusionEngineService

### Community 9 - "Community 9"
Cohesion: 0.27
Nodes (2): getClobClient(), PolymarketAdapter

### Community 10 - "Community 10"
Cohesion: 0.39
Nodes (6): getCutoverSummary(), buildShadowAudit(), createShadowAuditSnapshot(), getActor(), getShadowAudit(), toNumber()

### Community 11 - "Community 11"
Cohesion: 0.5
Nodes (1): RuntimeRolloutService

### Community 12 - "Community 12"
Cohesion: 0.52
Nodes (6): calcSafeSize(), extractMarketInfo(), isValidTokenId(), main(), parseClobTokenIds(), parseOutcomePrices()

### Community 13 - "Community 13"
Cohesion: 0.29
Nodes (1): PolymarketAuthService

### Community 14 - "Community 14"
Cohesion: 0.33
Nodes (1): MetricsCollector

### Community 15 - "Community 15"
Cohesion: 0.5
Nodes (2): if(), fetchJson()

## Knowledge Gaps
- **Thin community `Community 0`** (46 nodes): `Database`, `.attachPolymarketOrderId()`, `.close()`, `.constructor()`, `.createExecutionLog()`, `.createOrder()`, `.createPolymarketAccount()`, `.createSignal()`, `.createWallet()`, `.createWalletTrade()`, `.deletePolymarketAccountBySlug()`, `.deleteSystemSetting()`, `.deleteWalletById()`, `.ensureObservedMarket()`, `.ensureObservedMarketToken()`, `.getActivePolymarketAccounts()`, `.getClient()`, `.getExecutionLogsByMarketId()`, `.getMarketByConditionId()`, `.getMarketById()`, `.getMarketTokenByConditionId()`, `.getMarketTokenByTokenId()`, `.getOrdersByStatus()`, `.getPolymarketAccountById()`, `.getPolymarketAccountBySlug()`, `.getPolymarketAccountRiskSnapshot()`, `.getPositionByOrderId()`, `.getRecentSignals()`, `.getSyncableOrders()`, `.getSystemSetting()`, `.getSystemSettings()`, `.getWalletByAddress()`, `.getWalletById()`, `.getWalletTradesByWalletId()`, `.listPolymarketAccounts()`, `.listWallets()`, `.ping()`, `.query()`, `.setActivePolymarketAccount()`, `.setSystemSetting()`, `.transaction()`, `.updateOrderStatus()`, `.updatePolymarketAccountBySlug()`, `.updateWalletById()`, `.upsertPositionFromOrder()`, `.writePolymarketAccountAuditLog()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 1`** (46 nodes): `startServer()`, `booleanFromString()`, `getExecutionLogById()`, `getExecutionLogs()`, `getMetrics()`, `getPositions()`, `getInternalStatus()`, `requestContextMiddleware()`, `getHealth()`, `handlePolymarketWebhook()`, `request-context.ts`, `health-router.ts`, `health.ts`, `cutover-summary-router.ts`, `cutover-summary.ts`, `execution-logs-router.ts`, `execution-logs.ts`, `markets-router.ts`, `metrics-router.ts`, `metrics.ts`, `positions-router.ts`, `positions.ts`, `shadow-audit-router.ts`, `status-router.ts`, `status.ts`, `polymarket-accounts-router.ts`, `webhooks-router.ts`, `webhooks.ts`, `server.ts`, `index.ts`, `main()`, `index.ts`, `index.ts`, `engine.ts`, `index.ts`, `metrics.ts`, `auth.ts`, `client.ts`, `order-execution.ts`, `index.ts`, `rollout-settings.ts`, `database.ts`, `runtime-mode.test.ts`, `runtime-mode.ts`, `index.ts`, `isMainEntrypoint()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 2`** (31 nodes): `main()`, `Worker`, `.aggregateSignal()`, `.enqueueExecuteTrade()`, `.ensureTradeMarketPrerequisites()`, `.extractTradesPayload()`, `.getRecentSignals()`, `.getWalletScores()`, `.handleExecuteFailure()`, `.mapWalletTradeToJob()`, `.maybeMonitorWalletTrades()`, `.maybeSyncMarketCatalog()`, `.maybeSyncOpenOrders()`, `.normalizeSignalStrength()`, `.normalizeTradeJob()`, `.parseBooleanLike()`, `.parseEpochLike()`, `.parseTradeNumber()`, `.parseTradeSide()`, `.parseTradeTimestamp()`, `.pickString()`, `.pollWalletTrades()`, `.processExecuteJobs()`, `.processFusionJobs()`, `.processTradeJobs()`, `.processWalletTrade()`, `.runLoop()`, `.scheduleFusionDebounce()`, `.sleep()`, `.start()`, `.stop()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 4`** (22 nodes): `resetClobClient()`, `OrderExecutionService`, `.capturePolymarketErrorMetric()`, `.checkBalance()`, `.executeOrder()`, `.extractApiErrorDetails()`, `.extractOrderId()`, `.extractResponseStatus()`, `.extractSubmitError()`, `.getOpenOrders()`, `.hasLimit()`, `.isInvalidSignatureError()`, `.isUnauthorizedApiError()`, `.realignSignatureContext()`, `.reconcilePositionForOrder()`, `.recoverCredentialsForAccount()`, `.scrubApiErrorBody()`, `.submitLimitOrderOnce()`, `.syncOrderStatus()`, `.toNumber()`, `.toRecord()`, `.validateAccountGuards()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 6`** (19 nodes): `RedisClient`, `.close()`, `.connect()`, `.constructor()`, `.del()`, `.exists()`, `.expire()`, `.get()`, `.getListLengths()`, `.getStatus()`, `.hget()`, `.hgetall()`, `.hset()`, `.incr()`, `.llen()`, `.lpush()`, `.ping()`, `.rpop()`, `.set()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 8`** (12 nodes): `FusionEngineService`, `.aggregateSignals()`, `.asRecord()`, `.buildVotingContext()`, `.calculateOrderParams()`, `.getAIScore()`, `.makeDecision()`, `.normalizePrice()`, `.parsePriceLike()`, `.resolveMarketPrice()`, `.runRiskCheck()`, `.sigmoidNormalize()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 9`** (12 nodes): `getClobClient()`, `PolymarketAdapter`, `.cancelOrder()`, `.cancelOrders()`, `.createOrder()`, `.getMarkets()`, `.getOrder()`, `.getOrderBook()`, `.getServerTime()`, `.getTrades()`, `.cancelOrder()`, `.constructor()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 11`** (8 nodes): `RuntimeRolloutService`, `.getSettings()`, `.parseBoolean()`, `.parseDecisionMode()`, `.parseExecutionMode()`, `.resetSettings()`, `.seedDefaults()`, `.updateSettings()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 13`** (7 nodes): `PolymarketAuthService`, `.buildL1Headers()`, `.buildL2Headers()`, `.constructor()`, `.getAddress()`, `.isConfigured()`, `.signOrder()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 14`** (6 nodes): `MetricsCollector`, `.incrementPolymarketCounter()`, `.incrementWorkerCounter()`, `.requestFinished()`, `.requestStarted()`, `.snapshot()`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.
- **Thin community `Community 15`** (4 nodes): `if()`, `fetchJson()`, `api.ts`, `+page.svelte`
  Too small to be a meaningful cluster - may be noise or needs more connections extracted.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Database` connect `Community 0` to `Community 1`?**
  _High betweenness centrality (0.245) - this node is a cross-community bridge._
- **Why does `Worker` connect `Community 2` to `Community 1`?**
  _High betweenness centrality (0.153) - this node is a cross-community bridge._
- **Why does `OrderExecutionService` connect `Community 4` to `Community 1`, `Community 9`?**
  _High betweenness centrality (0.108) - this node is a cross-community bridge._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.05 - nodes in this community are weakly interconnected._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.09 - nodes in this community are weakly interconnected._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.13 - nodes in this community are weakly interconnected._
- **Should `Community 6` be split into smaller, more focused modules?**
  _Cohesion score 0.11 - nodes in this community are weakly interconnected._