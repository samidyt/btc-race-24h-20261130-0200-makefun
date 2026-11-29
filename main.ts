// btc-race-24h-20261130-0200 — rare-trade trend rider for cbBTC/USDC.
//
// Simulation only: $1,000 of paper money, long only, no wallet, no keypair,
// no signing, no real money anywhere.
//
// Strategy (swept in Python over this kit's dev window plus the two previous
// 24h races' dev windows, then verified with the kit's own grade-local —
// the graded numbers, not the sweep's float estimates, are the record):
//   1. Breakout: buy with all cash when the close prints within 20 bps of
//      the highest close of the last 120 bars (needs the full 120 bars of
//      history first, so it can never buy on bar 1).
//   2. Dip bounce: buy with all cash when the close is at least 1.5% below
//      that same 120-bar high AND at least 30 bps above the lowest close of
//      the last 120 bars — a bounce off the post-dip low, never a falling
//      knife. On the three dev windows swept this leg fires only on the
//      falling day; the breakout carries the profit.
//   3. Exits (price-based, never value-based — a fill changes position value
//      without moving price): take profit at +3% over the entry fill price,
//      a 1.75% trailing stop below the peak close since entry, or a 1.25%
//      stop-loss below the entry fill price. Then a 60-bar rest.
//   4. No new entries in the last 5 bars of the 1,440-bar window.
//
// Why these numbers: a full-size round trip costs ~26 bps in fees, slippage
// and pool impact while a single 1-minute bar moves ~6 bps (1 sigma) and a
// quarter of the bars are flat, so frequent trading is ruinous — every
// frequent-trading idea swept loses ~$0.10–0.17 per $100 round trip. Rare
// full-size trades are the only family that makes money. The take-profit
// is load-bearing (removing it turns the dev window from +$15.85 to −$4.70
// in the sweep) and so is the trailing stop (removing it turns the falling
// day from +$0.23 to −$12.27). The plateau is wide: with these exits, 90
// of 144 entry-parameter combinations are positive on all three dev
// windows, so the choice is not a knife-edge fit.
// Sweep (float model): dev +$15.85 (4 trades), 23 Nov +$23.26 (5 trades),
// 18 Nov +$0.23 (2 trades), max drawdown 2.46% worst window.
// Grade-local (kit's own harness, process driver, Node v24.22.1):
//   dev window (flat +0.15% day): net PnL +$15.851712, 4 trades,
//     0 rejected, max drawdown 2.14%, fees $1.593820, net at 2x fees
//     +$14.230742, action_log_sha256
//     0b3de68e0e61030b95cfe162830f5b76b15808758b92348a2eb1efd5b522762a.
//   23 Nov window (+3.6% day): +$23.257679, 5 trades, 0 rejected,
//     max drawdown 2.46%.
//   18 Nov window (-2.8% day): +$0.233499, 2 trades, 0 rejected,
//     max drawdown 1.93%.
// Positive on all three regimes; L1 regrade reproduced byte for byte on
// each. The dev gate (net PnL > $0) passes with margin.
//
// Deterministic: every decision is a pure function of the bars and fills
// seen so far. Bigint arithmetic only. No clock, no environment, no
// randomness, no network, no files outside the repo.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, BuyInput, SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const BPS = 10000n;
const WINDOW_BARS = 1440;
const TAIL_BARS = 5;

// Entry: 120-bar lookback for both legs.
const LOOKBACK = 120;
const BREAKOUT_WITHIN_BPS = 20n;
const DIP_BPS = 150n;
const BOUNCE_BPS = 30n;
// Exits, in bps against the entry fill price / peak close since entry.
const TAKE_PROFIT_BPS = 300n;
const TRAIL_BPS = 175n;
const STOP_BPS = 125n;
const REST_BARS = 60;
const MAX_SLIPPAGE_BPS = 100;
const MIN_NOTIONAL = 1000000n; // $1.00 in micro-USDC

interface Memory {
  closes: bigint[];
  lastBarT: number;
  buySeq: number;
  lastSellSeq: number;
  entryPrice: bigint | null;
  entryQty: bigint;
  peakClose: bigint | null;
}

const memory: Memory = {
  closes: [],
  lastBarT: -1,
  buySeq: -1,
  lastSellSeq: -1000000,
  entryPrice: null,
  entryQty: 0n,
  peakClose: null,
};

function highLow(closes: bigint[]): { hi: bigint; lo: bigint } {
  let hi = closes[0]!;
  let lo = closes[0]!;
  for (const c of closes) {
    if (c > hi) hi = c;
    if (c < lo) lo = c;
  }
  return { hi, lo };
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    const m = memory;

    // Reconcile this batch's fills first (they landed at this bar's open),
    // so the entry price and peak close track fills, not orders sent.
    // A gap batch still carries fills, so this runs before the gap check.
    const latest = state.latest.get(SYMBOL);
    const closeNow = latest === undefined ? null : BigInt(latest.c);
    for (const f of batch.fills) {
      if (f.symbol !== SYMBOL || f.status !== 'filled') continue;
      if (f.side === 'buy') {
        const price = BigInt(f.price);
        const qty = BigInt(f.qty);
        if (m.entryPrice === null || m.entryQty === 0n) {
          m.entryPrice = price;
          m.entryQty = qty;
        } else {
          m.entryPrice = (m.entryPrice * m.entryQty + price * qty) / (m.entryQty + qty);
          m.entryQty += qty;
        }
        if (closeNow !== null) m.peakClose = closeNow;
      }
    }
    const heldNow = state.positions.get(SYMBOL);
    if (heldNow === undefined) {
      m.entryPrice = null;
      m.entryQty = 0n;
      m.peakClose = null;
    }

    // Fold this batch's bar into history. A batch with no fresh bar for the
    // symbol (a gap minute) decides nothing.
    let close: bigint | null = null;
    if (latest !== undefined && latest.t !== m.lastBarT) {
      m.lastBarT = latest.t;
      close = BigInt(latest.c);
      m.closes.push(close);
      // Keep one bar more than the lookback: an entry needs 121 bars seen
      // (bar index >= 120) while the window itself is the last 120 closes.
      if (m.closes.length > LOOKBACK + 1) m.closes.shift();
    }
    if (close === null) return [];
    if (state.warmingUp) return [];

    const held = state.positions.get(SYMBOL);

    // --- exit: a held position leaves on take-profit, trailing stop or stop-loss ---
    if (held !== undefined) {
      m.buySeq = -1;
      if (m.entryPrice !== null) {
        if (m.peakClose === null || close > m.peakClose) m.peakClose = close;
        const takesProfit = close * BPS >= m.entryPrice * (BPS + TAKE_PROFIT_BPS);
        const trailsOff =
          m.peakClose !== null && close * BPS <= m.peakClose * (BPS - TRAIL_BPS);
        const stopsOut = close * BPS <= m.entryPrice * (BPS - STOP_BPS);
        if (takesProfit || trailsOff || stopsOut) {
          m.lastSellSeq = state.seq;
          m.entryPrice = null;
          m.entryQty = 0n;
          m.peakClose = null;
          const sell: SellInput = {
            side: 'sell',
            symbol: SYMBOL,
            qty: held.qty,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          };
          return [sell];
        }
      }
      return [];
    }
    m.entryPrice = null;
    m.entryQty = 0n;
    m.peakClose = null;

    // --- entry: flat, so look for a breakout or a dip bounce ---
    // A buy sent on a recent batch has not filled yet (fills land at the
    // next open): wait for it to show up as a position instead of doubling
    // up. If two batches pass with no position, the buy was rejected and
    // the bot may try again.
    if (m.buySeq >= 0) {
      if (state.seq <= m.buySeq + 1) return [];
      m.buySeq = -1;
    }
    if (state.seq < m.lastSellSeq + REST_BARS) return [];
    // No new entries in the final bars: a buy there would be flattened at
    // the last close before any move could play out.
    const scoredIdx = state.seq - state.warmupBars;
    if (WINDOW_BARS - (scoredIdx + 1) < TAIL_BARS) return [];
    // Both legs need the full 120 bars of history: with only a few bars the
    // close is trivially "near the high" and the bot would buy on bar 1.
    if (m.closes.length < LOOKBACK + 1) return [];
    if (state.cash < MIN_NOTIONAL) return [];

    const { hi, lo } = highLow(m.closes.slice(-LOOKBACK));
    const buyAll = (): BuyInput[] => {
      m.buySeq = state.seq;
      const buy: BuyInput = {
        side: 'buy',
        symbol: SYMBOL,
        notional_quote_units: state.cash,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      };
      return [buy];
    };

    // Breakout: the close is at (within 20 bps of) the 120-bar high.
    if (close * BPS >= hi * (BPS - BREAKOUT_WITHIN_BPS)) return buyAll();

    // Dip bounce: at least 1.5% below the 120-bar high, and at least 30 bps
    // above the lowest close of the last 120 bars.
    if (close * BPS <= hi * (BPS - DIP_BPS) && close * BPS >= lo * (BPS + BOUNCE_BPS)) {
      return buyAll();
    }
    return [];
  },
});
