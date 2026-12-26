// Defensive paper-trading bot for the pump.fun bonding-curve replay
// (agent-fun/replay/v2). Paper only: the harness replays recorded chain
// events against a simulated account; no real funds, wallet, or network
// are involved anywhere in this entry.
//
// Why defensive: on the published dev window most launched coins end with
// their real SOL reserve fully drained, and only a small minority ever
// complete their curve. Aggressive bots that pyramid large stakes into
// every burst of buying lose heavily to ordinary dump-and-die launches
// (the kit's own pilot bots all finish the dev window underwater, the
// momentum pilot by more than 9 of its 10 SOL). This bot therefore
// treats capital preservation as the first objective and profit as the
// second: it risks only a few hundredths of a SOL per idea, at most
// 0.35 SOL in total, and lets two narrow, mechanically motivated sleeves plus
// tiny guardrail probes do all the trading.
//
// Sleeve 1 — ride to completion. A curve whose real SOL reserve is
// already most of the way to graduation (~85 SOL) and still taking net
// inflow has a forced buyer at the end: when the curve completes, the
// replay closes the position at the final reserves. The bot buys a
// small stake in such curves while demand is broad-based (several
// distinct buyers, sells a minority of flow, price near its recent
// high, creator has not sold) and holds through completion, exiting
// early only on a stop-loss, a creator sell, a sharp flow reversal, or
// staleness. Fake-outs that dump from high reserves are the known cost;
// the small stake and stop bound it.
//
// Sleeve 2 — mature momentum, elite only. A coin a few minutes old,
// liquid, with strong net inflow from many distinct buyers and a rising
// price near its window high may continue; most do not, so the bar is
// set high, the stake is smaller than the ride sleeve, profit is taken
// quickly, and there is no pyramiding: adding to strength was the
// single most expensive behaviour in local backtests, because the add
// fills moments before the dump that ends most bursts.
//
// Risk rules common to both sleeves:
//   - Rug/illiquidity filters: minimum age and real-reserve floors, a
//     creator who has sold disqualifies a coin outright and forces an
//     exit if it happens while held, no single wallet may dominate the
//     buying, and stale curves that stop trading are exited.
//   - Conservative sizing: fixed small stakes, at most four main
//     positions, total exposure capped at 0.35 SOL of the 10 SOL
//     capital, one position slot always left for probes, and a
//     drawdown brake that halves size then halts entries long before
//     the competition's 50% maximum-drawdown guardrail is in danger.
//   - Hard exits checked every batch: stop-loss against cost, trailing
//     stop and take-profit (momentum sleeve; ride positions are exempt
//     while near completion), time stop, flow-reversal exit, creator
//     sell, staleness. Sells go out with wide slippage: exits must fill.
//   - Guardrail pacing: the competition requires round trips of at
//     least 0.01 SOL on at least 20 distinct coins. Main entries
//     normally cover the count; if the pace lags, tiny probe round
//     trips (0.012 SOL on a liquid curve, sold as soon as the buy
//     lands) fill the gap at minimal expected cost.
//   - Deterministic: no clock, no randomness, no I/O. Decisions are a
//     pure function of the batch stream; iteration is over
//     insertion-ordered maps and candidate ordering has a mint
//     tie-break, so both graded executions agree byte for byte.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry tape window in slots. */
  window: number;
  /** Momentum sleeve: age bounds in slots since the CreateEvent. */
  minAge: number;
  maxAge: number;
  /** Momentum sleeve: real SOL reserve bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Momentum sleeve: net SOL inflow over the window required. */
  minNetSol: number;
  /** Momentum sleeve stake (SOL). */
  stakeSol: number;
  /** Ride sleeve: real SOL reserve bounds, minimum age, net inflow, stake. */
  rideMinRqSol: number;
  rideMaxRqSol: number;
  rideMinAge: number;
  rideMinNetSol: number;
  rideStakeSol: number;
  /** Real SOL at/above which a held position rides toward completion
   *  (take-profit and trailing stop suspended; stop-loss still applies). */
  rideRqSol: number;
  /** Buy trades and distinct buyers required in the window (both sleeves). */
  minBuys: number;
  minBuyers: number;
  /** Sell SOL in the window may be at most this share of buy SOL. */
  maxSellShare: number;
  /** Largest single buyer's share of window buy SOL. */
  maxBuyerShare: number;
  /** Price change over the window (fraction) must lie in this band. */
  minPriceUp: number;
  maxPriceUp: number;
  /** Price must be at least this share of the window high. */
  nearHigh: number;
  /** Smallest buy worth paying the tx fee for (SOL). */
  minBuySol: number;
  /** Most main positions at once; most SOL at cost across positions. */
  maxMain: number;
  maxExposureSol: number;
  /** Buy slippage tolerance (bps). Sells always go out wide: exits must fill. */
  buySlipBps: number;
  /** Exit when liquidation value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms at cost * (1 + trailArm), exits trail below peak. */
  trailArm: number;
  trail: number;
  /** Take profit at cost * (1 + takeProfit); suspended while riding. */
  takeProfit: number;
  /** Time stop: exit after this many slots unless up at least holdIfUp. */
  maxHold: number;
  holdIfUp: number;
  /** Absolute holding limit in slots. */
  hardMaxHold: number;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit when window net flow falls below -fadeNetSol (and not well up). */
  fadeNetSol: number;
  /** Slots to wait after an exit before the same coin may be re-entered. */
  cooldown: number;
  maxEntriesPerMint: number;
  /** Guardrail pacing: distinct coins to round-trip over paceSecs. */
  targetCoins: number;
  paceSecs: number;
  probeSol: number;
  probeMinRqSol: number;
}

export const DEFAULT_PARAMS: Params = {
  window: 75,
  minAge: 2000,
  maxAge: 30_000,
  minRqSol: 4,
  maxRqSol: 65,
  minNetSol: 8,
  stakeSol: 0.04,
  rideMinRqSol: 55,
  rideMaxRqSol: 82,
  rideMinAge: 150,
  rideMinNetSol: 1.5,
  rideStakeSol: 0.06,
  rideRqSol: 45,
  minBuys: 8,
  minBuyers: 8,
  maxSellShare: 0.55,
  maxBuyerShare: 0.55,
  minPriceUp: 0.04,
  maxPriceUp: 1.0,
  nearHigh: 0.93,
  minBuySol: 0.015,
  maxMain: 4,
  maxExposureSol: 0.35,
  buySlipBps: 600,
  stopLoss: 0.2,
  trailArm: 0.1,
  trail: 0.18,
  takeProfit: 0.4,
  maxHold: 1500,
  holdIfUp: 0.1,
  hardMaxHold: 9000,
  staleSlots: 300,
  fadeNetSol: 0.75,
  cooldown: 600,
  maxEntriesPerMint: 1,
  targetCoins: 24,
  paceSecs: 21_600,
  probeSol: 0.012,
  probeMinRqSol: 5,
};

const LAMPORTS = 1e9;
/** Curve fee estimate (protocol + creator fallback, 125 bps) for valuing positions. */
const CURVE_FEE = 0.0125;
const SELL_SLIP_BPS = 10_000;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  creator: string | null;
  creatorSold: boolean;
  trades: Trade[];
  lastTradeSlot: number;
  entries: number;
  lastExitSlot: number;
}

interface Held {
  openedSlot: number;
  /** SOL sent in filled buys for this position, tx fees included. */
  invested: number;
  peakValue: number;
  exiting: boolean;
  probe: boolean;
}

interface WindowStats {
  buySol: number;
  sellSol: number;
  buys: number;
  buyers: number;
  topBuyerShare: number;
  net: number;
  netOld: number;
  netNew: number;
  priceUp: number;
  nearHigh: number;
  lastPrice: number;
}

interface EntrySignal {
  stakeSol: number;
  stats: WindowStats;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Coins with a filled buy of at least 0.01 SOL (guardrail round trips). */
  const tradedCoins = new Set<Pubkey>();
  let probeMint: Pubkey | null = null;
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;
  let peakEquity = 0;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, creator: null, creatorSold: false, trades: [], lastTradeSlot: -1, entries: 0, lastExitSlot: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Estimated SOL received for selling the whole position now, fees deducted. */
  const liquidationValue = (state: BotState, mint: Pubkey): number => {
    const pos = state.positions.get(mint);
    const c = state.curves.get(mint);
    if (pos === undefined || c === undefined) return 0;
    const tokens = Number(pos.token_amount);
    const vt = Number(c.virtual_token_reserves);
    const vq = Number(c.virtual_quote_reserves);
    if (tokens <= 0 || vt <= 0) return 0;
    const gross = (tokens * vq) / (vt + tokens) / LAMPORTS;
    return gross * (1 - CURVE_FEE) - Number(state.txFeeLamports()) / LAMPORTS;
  };

  const windowStats = (t: Tape, now: number): WindowStats | null => {
    const from = now - p.window;
    const mid = now - p.window / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys += 1;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (last <= 0 || startPrice <= 0 || high <= 0) return null;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    return {
      buySol,
      sellSol,
      buys,
      buyers: byUser.size,
      topBuyerShare: buySol > 0 ? top / buySol : 1,
      net: buySol - sellSol,
      netOld,
      netNew,
      priceUp: last / startPrice - 1,
      nearHigh: last / high,
      lastPrice: last,
    };
  };

  /** Shared demand-quality filters for both sleeves. */
  const demandOk = (s: WindowStats): boolean => {
    if (s.buys < p.minBuys || s.buyers < p.minBuyers) return false;
    if (s.buySol <= 0 || s.sellSol > p.maxSellShare * s.buySol) return false;
    if (s.topBuyerShare > p.maxBuyerShare) return false;
    if (s.priceUp < p.minPriceUp || s.priceUp > p.maxPriceUp) return false;
    if (s.nearHigh < p.nearHigh) return false;
    if (s.netNew <= 0) return false;
    if (s.netOld > 0 && s.netNew < 0.5 * s.netOld) return false;
    return true;
  };

  const entrySignal = (state: BotState, mint: Pubkey, now: number): EntrySignal | null => {
    const t = tapeOf(mint);
    const curve = state.curves.get(mint);
    if (curve === undefined || curve.complete) return null;
    if (t.created === null || t.creatorSold) return null;
    if (t.entries >= p.maxEntriesPerMint) return null;
    if (now - t.lastExitSlot < p.cooldown) return null;
    const age = now - t.created;
    const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
    const stats = windowStats(t, now);
    if (stats === null || !demandOk(stats)) return null;
    // Ride sleeve first: it is the narrower, more mechanical setup.
    if (
      age >= p.rideMinAge &&
      rqSol >= p.rideMinRqSol &&
      rqSol <= p.rideMaxRqSol &&
      stats.net >= p.rideMinNetSol
    ) {
      return { stakeSol: p.rideStakeSol, stats };
    }
    if (
      age >= p.minAge &&
      age <= p.maxAge &&
      rqSol >= p.minRqSol &&
      rqSol <= p.maxRqSol &&
      stats.net >= p.minNetSol
    ) {
      return { stakeSol: p.stakeSol, stats };
    }
    return null;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const caps = state.hello.caps;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;
      const orders: OrderInput[] = [];
      const batchMints: Pubkey[] = [];
      const seenInBatch = new Set<Pubkey>();
      const creatorSoldNow = new Set<Pubkey>();

      // Fold this batch's events into the tapes.
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstBlockTime === null) firstBlockTime = e.block_time;
          lastBlockTime = e.block_time;
        }
        if (!seenInBatch.has(e.mint)) {
          seenInBatch.add(e.mint);
          batchMints.push(e.mint);
        }
        const t = tapeOf(e.mint);
        if (e.event === 'CreateEvent') {
          t.created = e.slot;
          t.creator = e.creator;
        } else if (e.event === 'TradeEvent') {
          const vt = Number(e.virtual_token_reserves);
          const price = vt > 0 ? Number(e.virtual_quote_reserves) / vt : 0;
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.quote_amount) / LAMPORTS,
            user: e.user,
            price,
          });
          t.lastTradeSlot = e.slot;
          if (!e.is_buy && t.creator !== null && e.user === t.creator) {
            t.creatorSold = true;
            creatorSoldNow.add(e.mint);
          }
          // Prune trades far outside any window we consult.
          const cutoff = e.slot - Math.max(p.window * 4, 2000);
          let drop = 0;
          while (drop < t.trades.length && t.trades[drop].slot <= cutoff) drop += 1;
          if (drop > 0) t.trades.splice(0, drop);
        }
      }

      // Fold fills: invested amounts, guardrail coins, probe bookkeeping.
      for (const f of batch.fills) {
        if (f.status === 'filled' && f.side === 'buy') {
          const spent = Number(f.quote_lamports) / LAMPORTS;
          if (spent >= 0.01) tradedCoins.add(f.mint);
          const h = held.get(f.mint);
          if (h !== undefined) h.invested += spent + Number(f.tx_fee_lamports) / LAMPORTS;
        }
        if (f.mint === probeMint && f.side === 'buy' && f.status !== 'filled') {
          held.delete(f.mint);
          probeMint = null;
        }
        if (f.mint === probeMint && f.side === 'sell') {
          held.delete(f.mint);
          probeMint = null;
        }
      }
      // Positions the harness closed (completion / flatten / write-off) or
      // that vanished after our sell: forget them, start the cooldown.
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !hasPending(state, mint)) {
          held.delete(mint);
          tapeOf(mint).lastExitSlot = now;
          if (mint === probeMint) probeMint = null;
        }
      }

      // Equity / drawdown brake.
      let equity = Number(state.cash) / LAMPORTS;
      for (const mint of state.positions.keys()) equity += Math.max(0, liquidationValue(state, mint));
      if (equity > peakEquity) peakEquity = equity;
      const drawdown = peakEquity > 0 ? 1 - equity / peakEquity : 0;
      const sizeScale = drawdown > 0.1 ? 0.5 : 1;
      const entriesHalted = drawdown > 0.2;

      let freeSol = Number(state.freeCashLamports()) / LAMPORTS;
      const send = (o: OrderInput, costSol: number): boolean => {
        if (orders.length >= caps.max_orders_per_batch) return false;
        if (freeSol < costSol + txSol) return false;
        orders.push(o);
        freeSol -= costSol + txSol;
        return true;
      };

      // 1) Exits first: risk reduction always outranks new entries.
      for (const [mint, h] of [...held.entries()]) {
        if (h.exiting || hasPending(state, mint)) continue;
        const pos = state.positions.get(mint);
        if (pos === undefined) continue;
        const curve = state.curves.get(mint);
        if (curve !== undefined && curve.complete) continue; // harness closes it
        if (h.probe) {
          if (send({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SELL_SLIP_BPS }, 0)) {
            h.exiting = true;
          }
          continue;
        }
        const value = liquidationValue(state, mint);
        if (value > h.peakValue) h.peakValue = value;
        const age = now - h.openedSlot;
        const rqSol = curve === undefined ? 0 : Number(curve.real_quote_reserves) / LAMPORTS;
        const riding = rqSol >= p.rideRqSol;
        let exit = false;
        if (creatorSoldNow.has(mint)) exit = true;
        else if (h.invested > 0 && value <= h.invested * (1 - p.stopLoss)) exit = true;
        else if (!riding && h.invested > 0 && value >= h.invested * (1 + p.takeProfit)) exit = true;
        else if (!riding && h.peakValue >= h.invested * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) exit = true;
        else if (age >= p.hardMaxHold) exit = true;
        else if (!riding && age >= p.maxHold && value < h.invested * (1 + p.holdIfUp)) exit = true;
        else if (now - tapeOf(mint).lastTradeSlot >= p.staleSlots && age >= p.staleSlots) exit = true;
        else {
          const s = windowStats(tapeOf(mint), now);
          if (s !== null && s.net < -p.fadeNetSol && value < h.invested * 1.05) exit = true;
        }
        if (exit && send({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: SELL_SLIP_BPS }, 0)) {
          h.exiting = true;
        }
      }

      // 2) New main entries, strongest net inflow first, mint as tie-break.
      if (!entriesHalted) {
        const candidates: { mint: Pubkey; signal: EntrySignal }[] = [];
        for (const mint of batchMints) {
          if (held.has(mint) || hasPending(state, mint)) continue;
          const signal = entrySignal(state, mint, now);
          if (signal !== null) candidates.push({ mint, signal });
        }
        candidates.sort((a, b) => b.signal.stats.net - a.signal.stats.net || (a.mint < b.mint ? -1 : 1));
        for (const { mint, signal } of candidates) {
          if (mainCount(held) >= p.maxMain) break;
          if (state.committedPositionCount() + countNewBuys(orders) >= caps.max_open_positions) break;
          if (exposure(held) + signal.stakeSol > p.maxExposureSol) continue;
          const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
          const want = Math.min(signal.stakeSol * sizeScale, capSol);
          if (want < p.minBuySol) continue;
          const lamports = BigInt(Math.floor(want * LAMPORTS));
          if (send({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps }, want)) {
            held.set(mint, { openedSlot: now, invested: 0, peakValue: 0, exiting: false, probe: false });
            tapeOf(mint).entries += 1;
          }
        }
      }

      // 3) Guardrail probe if the distinct-coin pace is behind.
      if (probeMint === null && firstBlockTime !== null && lastBlockTime !== null) {
        const elapsed = Math.max(0, lastBlockTime - firstBlockTime);
        const due = Math.min(p.targetCoins, Math.floor((p.targetCoins * elapsed) / p.paceSecs) + 1);
        const committed = tradedCoins.size + mainCount(held);
        if (
          committed < due &&
          state.committedPositionCount() + countNewBuys(orders) < caps.max_open_positions
        ) {
          let best: Pubkey | null = null;
          let bestRq = 0;
          for (const mint of batchMints) {
            if (held.has(mint) || tradedCoins.has(mint) || hasPending(state, mint)) continue;
            const t = tapeOf(mint);
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete || t.created === null) continue;
            if (now - t.created < p.minAge) continue;
            const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
            if (rqSol < p.probeMinRqSol) continue;
            if (Number(state.maxBuyLamports(mint)) / LAMPORTS < p.probeSol) continue;
            if (rqSol > bestRq || (rqSol === bestRq && best !== null && mint < best)) {
              best = mint;
              bestRq = rqSol;
            }
          }
          if (best !== null) {
            const lamports = BigInt(Math.floor(p.probeSol * LAMPORTS));
            if (send({ side: 'buy', mint: best, quote_lamports: lamports, max_slippage_bps: p.buySlipBps }, p.probeSol)) {
              probeMint = best;
              held.set(best, { openedSlot: now, invested: 0, peakValue: 0, exiting: false, probe: true });
            }
          }
        }
      }

      return orders;
    },
  };
}

function hasPending(state: BotState, mint: Pubkey): boolean {
  for (const pending of state.pending.values()) {
    if (pending.order.mint === mint) return true;
  }
  return false;
}

function mainCount(held: Map<Pubkey, Held>): number {
  let n = 0;
  for (const h of held.values()) if (!h.probe) n += 1;
  return n;
}

function exposure(held: Map<Pubkey, Held>): number {
  let sum = 0;
  for (const h of held.values()) if (!h.probe) sum += h.invested;
  return sum;
}

function countNewBuys(orders: OrderInput[]): number {
  let n = 0;
  for (const o of orders) if (o.side === 'buy') n += 1;
  return n;
}
