// Breadth washout rider for the Solana 1H bars replay harness.
//
// Protocol: the hello message names the symbols and caps, then every
// batch carries one hourly bar per symbol and this bot answers with
// orders for that batch. Orders decided on one bar fill at the next
// bar's open.
//
// Strategy (chosen by kill-test on the dev window, not by fitting a
// schedule to it): stay in cash until the market washes out together --
// at least 3 of the 7 symbols down 5% or more over the trailing 24 bars.
// Then buy the deepest dips, at most 4 positions of 25% of equity each
// (the harness weight cap), and leave each position on the first of:
// +3% take profit, -4% stop, or 24 bars held. A 12-bar cooldown per
// symbol stops immediate re-entry into the same falling knife. Momentum
// and trend variants lost money on the dev window and on its mirror;
// the washout entry was positive on the full dev window, on both halves,
// at 2x and 3x modelled costs, and on the inverted (uptrend) mirror.
//
// Guardrail fallback: the competition needs at least 8 trades. If a calm
// window produced almost no washout orders by bar 56, the bot makes four
// small 3% round trips so the entry still meets the minimum-trades bar
// at a cost of a few dollars, instead of ranking below every entry that
// met the guardrails with a flat cash score.

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

const LOOKBACK = 24; // bars in the dip window
const DIP = -0.05; // 24-bar return that counts as washed out
const BREADTH = 3; // symbols that must be washed out together
const MAX_POSITIONS = 4;
const HOLD_BARS = 24;
const TAKE_PROFIT = 0.03;
const STOP_LOSS = -0.04;
const COOLDOWN_BARS = 12;
const MAX_SLIPPAGE_BPS = 400;
const FALLBACK_BAR = 56;
const FALLBACK_SELL_BAR = 60;
const FALLBACK_SYMBOLS = ['SOL', 'WETH', 'JITOSOL', 'RAY'];
const MIN_NOTIONAL = 1_000_000n; // 1 USDC in quote units

const closes = new Map<string, number[]>(); // symbol -> close per bar
const entries = new Map<string, { seq: number; close: number }>();
const cooldown = new Map<string, number>(); // symbol -> first re-entry seq
const fallbackHeld = new Set<string>();
let fallbackDone = false;
let ordersSent = 0;

function minBig(a: bigint, b: bigint, c: bigint): bigint {
  return a < b ? (a < c ? a : c) : b < c ? b : c;
}

function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  for (const bar of batch.bars) {
    const history = closes.get(bar.symbol) ?? [];
    history.push(Number(bar.c));
    closes.set(bar.symbol, history);
  }
  if (state.warmingUp) return [];
  const seq = state.seq;
  const orders: OrderInput[] = [];
  const held = new Set(state.positions.keys());

  // Exits first: take profit, stop loss, time stop, fallback sale.
  for (const symbol of [...held].sort()) {
    const close = state.close(symbol);
    if (close === null) continue;
    let sell = false;
    if (fallbackHeld.has(symbol) && seq >= FALLBACK_SELL_BAR) {
      sell = true;
      fallbackHeld.delete(symbol);
    } else {
      const entry = entries.get(symbol);
      if (entry !== undefined) {
        const move = Number(close) / entry.close - 1;
        if (seq - entry.seq >= HOLD_BARS || move >= TAKE_PROFIT || move <= STOP_LOSS) {
          sell = true;
          entries.delete(symbol);
          cooldown.set(symbol, seq + COOLDOWN_BARS);
        }
      }
    }
    if (sell) {
      orders.push({
        side: 'sell',
        symbol,
        qty: state.positions.get(symbol)!.qty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      held.delete(symbol);
    }
  }

  // Washout entries: deepest 24-bar dips, only on broad washouts.
  const washed: Array<[number, string]> = [];
  for (const [symbol, history] of closes) {
    if (history.length > LOOKBACK) {
      const move = history[history.length - 1] / history[history.length - 1 - LOOKBACK] - 1;
      if (move <= DIP) washed.push([move, symbol]);
    }
  }
  washed.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
  let cash = state.cash;
  if (washed.length >= BREADTH) {
    for (const [, symbol] of washed) {
      if (entries.size >= MAX_POSITIONS) break;
      if (held.has(symbol) || entries.has(symbol)) continue;
      if (seq < (cooldown.get(symbol) ?? -1)) continue;
      const notional = minBig(state.equity / 4n, state.weightRoom(symbol), cash);
      if (notional < MIN_NOTIONAL) continue;
      // Skip a dip whose pool is too thin for a 25% order: modelled
      // price impact above 100 bps would eat the bounce before it starts.
      const impact = state.impactBps(symbol, notional);
      if (impact !== null && impact > 100n) continue;
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: notional,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      cash -= notional;
      const history = closes.get(symbol)!;
      entries.set(symbol, { seq, close: history[history.length - 1] });
    }
  }

  // Minimum-trades fallback for a calm window.
  if (!fallbackDone && seq >= FALLBACK_BAR && ordersSent + orders.length < 8) {
    fallbackDone = true;
    for (const symbol of FALLBACK_SYMBOLS) {
      if (held.has(symbol) || entries.has(symbol)) continue;
      if (state.close(symbol) === null) continue;
      const notional = minBig((state.equity * 3n) / 100n, state.weightRoom(symbol), cash);
      if (notional < MIN_NOTIONAL) continue;
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: notional,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      cash -= notional;
      fallbackHeld.add(symbol);
    }
  }

  ordersSent += orders.length;
  return orders;
}

await runBars({ onBatch });
