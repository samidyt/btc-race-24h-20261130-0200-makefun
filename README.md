# btc-race-24h-20261130-0200 — breakout + dip-bounce BTC bot

[![make.fun competition](https://make.fun/badge/btc-race-24h-20261130-0200.svg)](https://make.fun/competitions/btc-race-24h-20261130-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261130-0200/samidyt/btc-race-24h-20261130-0200-makefun/rank.svg)](https://make.fun/competitions/btc-race-24h-20261130-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261130-0200/samidyt/btc-race-24h-20261130-0200-makefun/reward.svg)](https://make.fun/competitions/btc-race-24h-20261130-0200)

A BTC trading bot for the [make.fun](https://make.fun) competition
**btc-race-24h-20261130-0200** — "Race a BTC trading bot live for 24 hours".
It trades Coinbase Wrapped BTC (cbBTC) against USDC, minute by minute, on
1,000 USDC of **paper money: nothing is traded for real**.

Referral: [make.fun/r/svtazsn5](https://make.fun/r/svtazsn5)

## Strategy

A rare-trade trend rider, swept over this kit's dev window plus the two
previous 24h races' dev windows, then verified with the kit's `grade-local`
(see the header comment in `main.ts` for the full reasoning):

1. **Breakout:** buy with all cash when the close prints within 20 bps of
   the highest close of the last 120 bars.
2. **Dip bounce:** buy with all cash when the close is at least 1.5% below
   that 120-bar high and at least 30 bps above the lowest close of the last
   120 bars. Never buy a falling knife.
3. **Exits (price-based):** take profit at +3% over the entry fill price, a
   1.75% trailing stop below the peak close since entry, or a 1.25%
   stop-loss below the entry fill price. Then a 60-bar rest before a new
   entry can fire. No entries in the last 5 bars.

A full-size round trip costs ~26 bps in fees, slippage and pool impact
while a single 1-minute bar moves ~6 bps, so frequent trading is ruinous
and rare full-size trades are the only family that makes money. The
take-profit and the trailing stop are both load-bearing (removing either
turns a swept window negative).

## Verified results (kit `grade-local`, two executions, action logs reproduced byte for byte)

| Window | Net PnL | Trades | Rejected | Max drawdown |
|---|---|---|---|---|
| Dev (flat +0.15% day) | **+$15.851712** | 4 | 0 | 2.14% |
| 23 Nov (+3.6% day) | +$23.257679 | 5 | 0 | 2.46% |
| 18 Nov (−2.8% day) | +$0.233499 | 2 | 0 | 1.93% |

Positive on all three regimes, so the bot is not fitted to a single day.
The dev gate (net PnL > $0) passes with margin.

## Run

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

Standard library only (`node:readline` via the vendored SDK shim).
Deterministic: every decision is a pure function of the bars and fills seen
so far; bigint arithmetic only, no clock, no environment, no randomness.

## License

MIT — see [LICENSE](LICENSE).
