# Market comparison timeframes — BFF follow-up

Host (`cs_ng_app_client`) now requests `1H | 1D | 1W | 1M | 1Y` from
`GET /api/v1/markets/comparison?timeframe=…` and defaults the UI to `1W`.

Staging BFF currently rejects `1M` / `1Y`:

```text
timeframe must be one of the following values: 1H, 1D, 1W
```

## Required NestJS changes (`cs_nestjs_backend`)

1. `GetMarketComparisonQueryDto` / `MarketComparisonTimeframe` — add `1M`, `1Y`.
2. Hyperliquid lookback + interval (`markets.service.ts`):
   - `1M` → interval `4h`, lookback ~30 days
   - `1Y` → interval `1d`, lookback ~365 days
3. CoinGecko / GeckoTerminal history clients — extend `comparisonTimeframeMs` /
   `ohlcvRequestConfig` for the same windows (coarser aggregate for longer ranges).
4. Specs covering DTO validation and history helpers.

Until the BFF ships, host buttons for `1M` / `1Y` will show the existing
comparison error empty state.
