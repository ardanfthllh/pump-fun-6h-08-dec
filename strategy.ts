// Pump.fun 6h paper bot: "trend rider".
//
// The idea, in one paragraph: most fresh pump.fun curves die fast, but the ones
// that keep climbing on real buy flow tend to keep climbing for a few more
// minutes. So this bot only buys a curve once it has already proved itself —
// old enough to have survived the launch dump, rising on several distinct
// buyers with net SOL flowing in and the price sitting near its recent high —
// then rides it with a tight stop loss and a trailing stop, and gets out fast
// on distribution (heavy net selling or one big whale sell). It never chases
// a coin that already mooned inside one window, never averages down, and
// never holds a loser hoping it comes back.
//
// Sizing respects the harness caps: at most 1% of a curve's real SOL reserve
// per reply, at most 5 open positions, 10 SOL of paper capital. The first buy
// of a position is small (0.05 SOL); while the trend still holds and the price
// has moved a step above the last buy, it pyramids up to 0.6 SOL per coin in at
// most 3 adds of 0.15 SOL. Fees are ~1.25% of size per side on the curve plus
// a flat tx fee, so a round trip needs roughly a 3% move to break even — the
// entry filter (8%+ rise inside the window, 0.7 SOL+ net inflow, 4+ distinct
// buyers) and the exits are tuned around that. Curves whose very first trade
// is a whale buy (>= 3 SOL) are skipped outright: a bundled launch where the
// creator pre-bought a huge chunk is the classic setup for a cliff dump, and
// no stop loss is fast enough once that dump starts.
//
// A light probe mode keeps the run above the 20-coin guardrail: when few coins
// have been traded and the window is well under way, it takes tiny 0.02 SOL
// round trips on the most liquid fresh curves and exits them quickly.
//
// Deterministic by construction: no clock, no environment, no randomness.
// Every decision is a pure function of the batches seen so far, iterated in
// insertion order, so two runs on the same window send byte-identical orders.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface TrendParams {
  /** Trades kept per curve tape (newest last). */
  tapeLen: number;
  /** Trades of the entry window (newest last). */
  windowTrades: number;
  /** Minimum net SOL inflow (buys minus sells) over the entry window. */
  minNetSol: number;
  /** Minimum buy trades in the entry window. */
  minBuys: number;
  /** Minimum distinct buying wallets in the entry window. */
  minBuyers: number;
  /** Minimum price rise over the entry window, as a fraction. */
  minPriceUp: number;
  /** Maximum price rise over the entry window (skip already-mooned coins). */
  maxPriceUp: number;
  /** Price now must be at least this share of the window high. */
  nearHigh: number;
  /** Real SOL reserve band at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since CreateEvent before an entry is allowed. */
  minAgeSlots: number;
  /** Skip curves whose very first trade is a whale-sized buy (SOL): a
      bundled launch where the creator pre-bought a huge chunk, the classic
      setup for a cliff dump onto later buyers. */
  maxFirstBuySol: number;
  /** Slots after the last trade of a curve before it stops being a candidate. */
  staleSlots: number;
  /** Total SOL staked in one position at most. */
  stakeSol: number;
  /** First buy of a position (SOL). */
  initialSol: number;
  /** Each pyramid add-on buy (SOL). */
  addSol: number;
  /** Add only once the price is this much above the last buy's price. */
  addStep: number;
  /** Most pyramid adds per position. */
  maxAdds: number;
  /** Net SOL inflow still required over the window to pyramid. */
  addNetSol: number;
  /** Smallest buy worth sending (SOL); also the guardrail round-trip floor. */
  minBuySol: number;
  /** Slippage allowed on buys (bps); sells always go out wide open. */
  buySlipBps: number;
  /** Sell when the position value falls this far below cost. */
  stopLoss: number;
  /** Arm the trailing stop once value reaches cost * (1 + trailArm). */
  trailArm: number;
  /** Sell when value falls this far below its peak. */
  trailGiveback: number;
  /** Net SOL over the last fadeTrades trades that triggers a fade exit. */
  fadeNetSol: number;
  /** Trades of the fade window. */
  fadeTrades: number;
  /** One single sell of at least this many SOL triggers an exit. */
  bigSellSol: number;
  /** Slots held before the time exit fires (unless the runner rule holds). */
  maxHoldSlots: number;
  /** Value must be up at least this much for the time exit to wait. */
  runnerUp: number;
  /** Hard cap on slots held, even for runners. */
  maxHoldRunnerSlots: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldownSlots: number;
  /** Most entries per curve over the whole run. */
  maxEntries: number;
  /** Most main positions open at once. */
  maxMain: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Probe buy size (SOL) for the guardrail pacer. */
  probeSol: number;
  /** Slots after the first batch before probes may start. */
  probeAfterSlots: number;
  /** Probe exits after this many slots held. */
  probeHoldSlots: number;
  /** Probe takes profit at this gain; stops out at this loss. */
  probeTake: number;
  probeStop: number;
}

export const DEFAULT_PARAMS: TrendParams = {
  tapeLen: 48,
  windowTrades: 24,
  minNetSol: 0.7,
  minBuys: 4,
  minBuyers: 4,
  minPriceUp: 0.08,
  maxPriceUp: 1.5,
  nearHigh: 0.95,
  minRqSol: 3,
  maxRqSol: 80,
  minAgeSlots: 400,
  maxFirstBuySol: 3,
  staleSlots: 300,
  stakeSol: 0.6,
  initialSol: 0.05,
  addSol: 0.15,
  addStep: 0.05,
  maxAdds: 3,
  addNetSol: 0.1,
  minBuySol: 0.01,
  buySlipBps: 1500,
  stopLoss: 0.15,
  trailArm: 0.1,
  trailGiveback: 0.2,
  fadeNetSol: -0.5,
  fadeTrades: 10,
  bigSellSol: 1,
  maxHoldSlots: 1200,
  runnerUp: 0.5,
  maxHoldRunnerSlots: 3000,
  cooldownSlots: 300,
  maxEntries: 2,
  maxMain: 5,
  maxExposureSol: 6,
  probeSol: 0.02,
  probeAfterSlots: 2000,
  probeHoldSlots: 150,
  probeTake: 0.08,
  probeStop: 0.08,
};

const LAMPORTS_PER_SOL = 1_000_000_000;

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface CurveTape {
  createdSlot: number | null;
  trades: TapeTrade[];
  entries: number;
  lastExitSlot: number;
  lastTradeSlot: number;
  /** Size of the very first trade seen on this curve (SOL), buys only. */
  firstBuySol: number;
  firstTradeSeen: boolean;
}

interface HeldMeta {
  openedSlot: number;
  investedSol: number;
  peakSol: number;
  lastBuyPrice: number;
  adds: number;
  probe: boolean;
}

interface WindowStats {
  trades: number;
  buys: number;
  buyers: number;
  netSol: number;
  priceStart: number;
  priceNow: number;
  priceHigh: number;
}

/** SOL per token from a curve's virtual reserves; 0 when unpriced. */
function priceOf(curve: { virtual_token_reserves: bigint; virtual_quote_reserves: bigint } | undefined): number {
  if (curve === undefined || curve.virtual_token_reserves === 0n) return 0;
  return Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
}

/** Mark-to-market value of a token balance at a price, in SOL. */
function valueSol(tokens: bigint, price: number): number {
  return (Number(tokens) * price) / LAMPORTS_PER_SOL;
}

function windowStats(tape: CurveTape, n: number): WindowStats {
  const w = tape.trades.slice(-n);
  const buyers = new Set<string>();
  let buys = 0;
  let netSol = 0;
  let high = 0;
  for (const t of w) {
    if (t.buy) {
      buys += 1;
      buyers.add(t.user);
      netSol += t.sol;
    } else {
      netSol -= t.sol;
    }
    if (t.price > high) high = t.price;
  }
  return {
    trades: w.length,
    buys,
    buyers: buyers.size,
    netSol,
    priceStart: w.length > 0 ? w[0].price : 0,
    priceNow: w.length > 0 ? w[w.length - 1].price : 0,
    priceHigh: high,
  };
}

export function createPumpTrendBot(params: TrendParams = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, CurveTape>();
  const metas = new Map<Pubkey, HeldMeta>();
  const probeMints = new Set<Pubkey>();
  const coinsTraded = new Set<Pubkey>();
  const diag = { entryBuys: 0, addBuys: 0, probeBuys: 0, sells: 0 };
  const probedMints = new Set<Pubkey>();
  let lastProbeSlot = -1_000_000;
  let firstSlot = -1;

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      if (firstSlot === -1) firstSlot = batch.slot;
      const slot = batch.slot;
      const p = params;
      const txFeeSol = Number(state.txFeeLamports()) / LAMPORTS_PER_SOL;
      const orders: OrderInput[] = [];
      let plannedSpendSol = 0;

      // --- fold this batch's fills into the books -------------------------
      for (const f of batch.fills) {
        if (f.status !== 'filled') continue;
        if (f.side === 'buy') {
          coinsTraded.add(f.mint);
          const tape = tapes.get(f.mint);
          if (tape !== undefined) tape.entries += 1;
          const meta = metas.get(f.mint);
          if (meta !== undefined && Number(f.token_amount) > 0) {
            meta.lastBuyPrice = Number(f.quote_lamports) / Number(f.token_amount);
            meta.adds += 1;
          }
          if (probeMints.has(f.mint)) {
            probeMints.delete(f.mint);
            if (meta !== undefined) meta.probe = true;
          }
        }
      }

      // --- fold this batch's events into the tapes ------------------------
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const tape = tapes.get(e.mint) ?? {
            createdSlot: null,
            trades: [],
            entries: 0,
            lastExitSlot: -1_000_000,
            lastTradeSlot: -1,
            firstBuySol: 0,
            firstTradeSeen: false,
          };
          tape.createdSlot = e.slot;
          tapes.set(e.mint, tape);
        } else if (e.event === 'TradeEvent') {
          const tape = tapes.get(e.mint) ?? {
            createdSlot: null,
            trades: [],
            entries: 0,
            lastExitSlot: -1_000_000,
            lastTradeSlot: -1,
            firstBuySol: 0,
            firstTradeSeen: false,
          };
          if (!tape.firstTradeSeen) {
            tape.firstTradeSeen = true;
            tape.firstBuySol = e.is_buy ? Number(e.sol_amount) / LAMPORTS_PER_SOL : 0;
          }
          const price = Number(e.virtual_sol_reserves) / Number(e.virtual_token_reserves);
          tape.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS_PER_SOL,
            user: e.user,
            price,
          });
          if (tape.trades.length > p.tapeLen) tape.trades.splice(0, tape.trades.length - p.tapeLen);
          tape.lastTradeSlot = e.slot;
          tapes.set(e.mint, tape);
        } else if (e.event === 'CompleteEvent') {
          tapes.delete(e.mint);
        }
      }

      // --- reconcile held metas with the account (positions the harness
      //     closed — sold, completed or flattened — drop out here) ---------
      for (const mint of [...metas.keys()]) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          const tape = tapes.get(mint);
          if (tape !== undefined) tape.lastExitSlot = slot;
          metas.delete(mint);
        }
      }
      for (const [mint, pos] of state.positions) {
        const curve = state.curves.get(mint);
        const price = priceOf(curve);
        const value = valueSol(pos.token_amount, price);
        const meta = metas.get(mint);
        if (meta === undefined) {
          metas.set(mint, {
            openedSlot: slot,
            investedSol: Number(pos.cost_lamports) / LAMPORTS_PER_SOL,
            peakSol: value,
            lastBuyPrice: price,
            adds: 0,
            probe: probeMints.has(mint),
          });
        } else {
          meta.investedSol = Number(pos.cost_lamports) / LAMPORTS_PER_SOL;
          if (value > meta.peakSol) meta.peakSol = value;
        }
      }

      const maxOrders = state.hello.caps.max_orders_per_batch;
      const canOrder = (): boolean => orders.length < maxOrders;

      // --- exits first: sell every position whose exit rule fired ---------
      // A sell already in flight covers the position: sending another one
      // would just be rejected for insufficient tokens. Likewise a buy
      // already in flight covers a fresh entry or an add: sending another
      // one would double the intended size before the first fill lands.
      const sellPending = new Set<Pubkey>();
      const buyPending = new Set<Pubkey>();
      for (const pend of state.pending.values()) {
        if (pend.order.side === 'sell') sellPending.add(pend.order.mint);
        else buyPending.add(pend.order.mint);
      }
      for (const [mint, meta] of metas) {
        if (!canOrder()) break;
        if (sellPending.has(mint)) continue;
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined || curve.complete) continue;
        const price = priceOf(curve);
        if (price <= 0) continue;
        const value = valueSol(pos.token_amount, price);
        const cost = meta.investedSol;
        if (cost <= 0) continue;
        const heldSlots = slot - meta.openedSlot;
        let exit = false;

        if (value <= cost * (1 - p.stopLoss)) exit = true; // stop loss
        if (!exit && meta.peakSol >= cost * (1 + p.trailArm) && value <= meta.peakSol * (1 - p.trailGiveback)) {
          exit = true; // trailing stop gave back too much
        }
        if (!exit && heldSlots >= p.maxHoldSlots && value < cost * (1 + p.runnerUp)) exit = true; // time exit
        if (!exit && heldSlots >= p.maxHoldRunnerSlots) exit = true; // hard time cap
        if (!exit && meta.probe) {
          if (heldSlots >= p.probeHoldSlots || value >= cost * (1 + p.probeTake) || value <= cost * (1 - p.probeStop)) {
            exit = true; // probe round trip done
          }
        }
        if (!exit) {
          const tape = tapes.get(mint);
          if (tape !== undefined) {
            const fade = windowStats(tape, p.fadeTrades);
            if (fade.trades >= p.fadeTrades && fade.netSol <= p.fadeNetSol) exit = true; // distribution
            if (!exit) {
              for (const t of tape.trades) {
                if (!t.buy && t.sol >= p.bigSellSol) {
                  exit = true; // one whale sold
                  break;
                }
              }
            }
          }
        }
        if (exit) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
          diag.sells += 1;
        }
      }

      // --- entries: fresh momentum, small first, pyramid into strength ----
      const freeSol = (): number =>
        Number(state.freeCashLamports()) / LAMPORTS_PER_SOL - plannedSpendSol;
      let exposureSol = 0;
      for (const meta of metas.values()) exposureSol += meta.investedSol;

      // Pyramid adds on positions already held: only into strength, only
      // once the price moved a step above the last buy, at most maxAdds
      // times, and only in chunks worth the fees (tiny cap-limited adds are
      // skipped until the reserve — and the cap — grows).
      for (const [mint, meta] of metas) {
        if (!canOrder() || meta.probe) continue;
        if (meta.adds >= p.maxAdds) continue;
        if (buyPending.has(mint)) continue;
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined || curve.complete) continue;
        const price = priceOf(curve);
        if (price <= 0 || price < meta.lastBuyPrice * (1 + p.addStep)) continue;
        if (meta.investedSol >= p.stakeSol) continue;
        const tape = tapes.get(mint);
        if (tape === undefined) continue;
        const w = windowStats(tape, p.windowTrades);
        if (w.netSol < p.addNetSol) continue;
        const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS_PER_SOL;
        const add = Math.min(p.addSol, p.stakeSol - meta.investedSol, capSol);
        if (add < 0.05) continue;
        if (freeSol() < add + txFeeSol) continue;
        if (exposureSol + add > p.maxExposureSol) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(add * LAMPORTS_PER_SOL)), max_slippage_bps: p.buySlipBps });
        diag.addBuys += 1;
        plannedSpendSol += add + txFeeSol;
        exposureSol += add;
      }

      // Fresh entries, in first-seen tape order (deterministic).
      if (state.committedPositionCount() < p.maxMain) {
        for (const [mint, tape] of tapes) {
          if (!canOrder()) break;
          if (metas.has(mint)) continue;
          if (buyPending.has(mint)) continue;
          if (tape.entries >= p.maxEntries) continue;
          if (slot - tape.lastExitSlot < p.cooldownSlots) continue;
          if (slot - tape.lastTradeSlot > p.staleSlots) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (tape.createdSlot !== null && slot - tape.createdSlot < p.minAgeSlots) continue;
          if (tape.firstBuySol >= p.maxFirstBuySol) continue; // bundled launch
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL;
          if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
          const w = windowStats(tape, p.windowTrades);
          if (w.trades < 8 || w.buys < p.minBuys || w.buyers < p.minBuyers) continue;
          if (w.netSol < p.minNetSol) continue;
          if (w.priceStart <= 0 || w.priceNow <= 0) continue;
          const rise = w.priceNow / w.priceStart - 1;
          if (rise < p.minPriceUp || rise > p.maxPriceUp) continue;
          if (w.priceNow < w.priceHigh * p.nearHigh) continue;
          const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS_PER_SOL;
          const amount = Math.min(p.initialSol, capSol);
          if (amount < p.minBuySol) continue;
          if (state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length >= p.maxMain) break;
          if (freeSol() < amount + txFeeSol) continue;
          if (exposureSol + amount > p.maxExposureSol) continue;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS_PER_SOL)), max_slippage_bps: p.buySlipBps });
          diag.entryBuys += 1;
          plannedSpendSol += amount + txFeeSol;
          exposureSol += amount;
        }
      }

      // --- guardrail pacer: tiny probe round trips while coins traded lag --
      // Each mint is probed at most once and only while no probe is open or
      // in flight, so probes can only add new coins — never churn the same
      // liquid curve over and over while the coin count stands still.
      if (
        coinsTraded.size < 20 &&
        slot - firstSlot > p.probeAfterSlots &&
        probeMints.size === 0 &&
        slot - lastProbeSlot >= 300 &&
        ![...metas.values()].some((m) => m.probe) &&
        state.committedPositionCount() < p.maxMain &&
        canOrder()
      ) {
        let bestMint: Pubkey | null = null;
        let bestTrades = 0;
        for (const [mint, tape] of tapes) {
          if (metas.has(mint)) continue;
          if (probedMints.has(mint)) continue;
          if (coinsTraded.has(mint)) continue;
          if (slot - tape.lastTradeSlot > p.staleSlots) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS_PER_SOL;
          if (rqSol < 2 || rqSol > 100) continue;
          if (tape.createdSlot !== null && slot - tape.createdSlot < p.minAgeSlots) continue;
          if (tape.trades.length > bestTrades) {
            bestTrades = tape.trades.length;
            bestMint = mint;
          }
        }
        if (bestMint !== null) {
          const capSol = Number(state.maxBuyLamports(bestMint)) / LAMPORTS_PER_SOL;
          const amount = Math.min(p.probeSol, capSol);
          if (amount >= p.minBuySol && freeSol() >= amount + txFeeSol) {
            probeMints.add(bestMint);
            probedMints.add(bestMint);
            lastProbeSlot = slot;
            orders.push({ side: 'buy', mint: bestMint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS_PER_SOL)), max_slippage_bps: p.buySlipBps });
            diag.probeBuys += 1;
            plannedSpendSol += amount + txFeeSol;
          }
        }
      }

      return orders;
    },

    onDone(state: BotState): void {
      const cashSol = Number(state.cash) / LAMPORTS_PER_SOL;
      console.error(
        `[pump-trend] done after ${state.seq + 1} batches: cash ${cashSol.toFixed(4)} SOL, ` +
          `coins traded ${coinsTraded.size}, positions left ${state.positions.size}, ` +
          `entryBuys ${diag.entryBuys}, addBuys ${diag.addBuys}, probeBuys ${diag.probeBuys}, sells ${diag.sells}`,
      );
    },
  };
}
